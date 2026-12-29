// Run: pnpm test. Checks who may use the phone page, what they may do and what they see.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile, readFile, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createBrotliDecompress } from "node:zlib";
import { turnId } from "../core/outbox.ts";
import { Alerts, ALERT_AFTER_MS, alertText, readSubscription } from "../core/phone/alerts.ts";
import { CODE_MS, Devices } from "../core/phone/devices.ts";
import { phoneServer } from "../core/phone/server.ts";
import { PhoneNode, readStatus, sandboxRules, servedAt } from "../core/phone/node.ts";
import type { Session, Snapshot } from "../core/types.ts";

const session = (over: Partial<Session> = {}) =>
  ({ key: "a", sessionId: "s", kind: "interactive", state: "idle", stateSince: 1, title: "Fix it", projectName: "site", cwd: "/Users/me/secret-folder", terminal: "iTerm", waits: [], ...over }) as Session;
const waiting = (over: Partial<Session> = {}) =>
  session({
    state: "waiting",
    waiting: { kind: "permission", text: "rm -rf build", since: 1 },
    menu: { question: "Do you want to proceed?", selected: 0, options: [{ label: "Yes" }, { label: "Type something" }, { label: "No" }] },
    ...over,
  });
const snap = (...sessions: Session[]) => ({ now: 5, sessions }) as Snapshot;

test("a code pairs one phone, once, however it is typed; only the key's hash is kept", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ward-phone-")), "phone.json");
  const devices = new Devices(path);
  const code = devices.newCode().text;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const { key, device } = await devices.pair(code.toLowerCase().replace("-", " "), "iPhone");
  assert.equal(devices.find(key)?.id, device.id);
  assert.equal(devices.find("wrong"), undefined);
  await assert.rejects(devices.pair(code, "Second"), /expired/);
  assert.ok(!(await readFile(path, "utf8")).includes(key));
  assert.equal((await stat(path)).mode & 0o777, 0o600);

  const again = new Devices(path);
  await again.load();
  assert.equal(again.find(key)?.name, "iPhone", "stays paired after a restart");
  await again.remove(device.id);
  assert.equal(again.find(key), undefined);
});

test("a code stops after 10 minutes, and after 5 wrong tries", async () => {
  const devices = new Devices();
  const old = devices.newCode(0).text;
  await assert.rejects(devices.pair(old, "x", CODE_MS), /expired/);
  const code = devices.newCode().text;
  for (let i = 0; i < 4; i++) await assert.rejects(devices.pair("AAAA-AAAA", "x"), /not right/);
  await assert.rejects(devices.pair("AAAA-AAAA", "x"), /Too many/);
  await assert.rejects(devices.pair(code, "x"), /expired/);
});

test("alerts keep the question private unless you ask for it", () => {
  assert.deepEqual(alertText(waiting(), false), { key: "a", title: "site", body: "A session needs you" });
  assert.deepEqual(alertText(waiting(), true), { key: "a", title: "site: Fix it", body: "rm -rf build" });
});

test("an alert goes out only when the session still waits after 10 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const devices = new Devices();
  const { device } = await devices.pair(devices.newCode().text, "iPhone");
  let now: Session | undefined = waiting();
  const alerts = new Alerts(devices, () => now);
  const sent: string[] = [];
  alerts.send = async (m) => sent.push(m.title);
  const wait = (then?: Session) => {
    now = waiting();
    alerts.waiting(now);
    now = then ?? now;
    t.mock.timers.tick(ALERT_AFTER_MS);
  };
  wait();
  assert.deepEqual(sent, [], "no phone has alerts on");
  await devices.setPush(device.id, { endpoint: "https://web.push.apple.com/x", keys: { p256dh: "a", auth: "b" } });
  wait(session());
  wait(waiting({ outgoing: { id: "1", kind: "choice", text: "Yes", state: "held", until: 0 } }));
  assert.deepEqual(sent, [], "answered in time");
  wait();
  assert.deepEqual(sent, ["site"]);
});

test("Ward sends alerts to known push services only", () => {
  const keys = { p256dh: "a", auth: "b" };
  assert.equal(readSubscription({ endpoint: "https://web.push.apple.com/abc", keys, extra: 1 }).endpoint, "https://web.push.apple.com/abc");
  for (const endpoint of ["http://web.push.apple.com/x", "https://127.0.0.1/x", "https://evilpush.apple.com.example.com/x", "https://xpush.apple.com/x", "https://web.push.apple.com:8443/x", "nope", undefined]) {
    assert.throws(() => readSubscription({ endpoint, keys }), /not one that Ward knows/, String(endpoint));
  }
});

test("the address is found in Tailscale's serve state by its port", () => {
  const config = { Web: { "mac.x.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } }, "mac.x.ts.net:29276": { Handlers: { "/": { Proxy: "http://127.0.0.1:29276" } } } } };
  assert.deepEqual(servedAt(JSON.stringify(config), 29276), { url: "https://mac.x.ts.net:29276/", public: undefined });
  assert.equal(servedAt(JSON.stringify(config), 3000).url, "https://mac.x.ts.net/");
  assert.equal(servedAt(JSON.stringify({ ...config, AllowFunnel: { "mac.x.ts.net:29276": true } }), 29276).public, true);
  assert.deepEqual(servedAt("{}", 29276), {});
  assert.deepEqual(servedAt("no config", 29276), {});
});

test("Tailscale's status: the page to sign in on, the account, and only your own phones", () => {
  assert.deepEqual(readStatus('{"BackendState":"NeedsLogin","AuthURL":"https://login.tailscale.com/a/x","Self":{}}'), { state: "NeedsLogin", link: "https://login.tailscale.com/a/x", account: undefined, phone: undefined });
  const status = (peer: object) => readStatus(JSON.stringify({ BackendState: "Running", AuthURL: "", Self: { UserID: 1 }, User: { 1: { LoginName: "me@example.com" } }, Peer: { k: peer } }));
  assert.deepEqual(status({ OS: "iOS", UserID: 1, Online: true }), { state: "Running", link: undefined, account: "me@example.com", phone: "on" });
  assert.equal(status({ OS: "iOS", UserID: 1, Online: false })!.phone, "off", "signed in, but Tailscale is off on it");
  assert.equal(status({ OS: "iOS", UserID: 2, Online: true })!.phone, undefined);
  assert.equal(status({ OS: "macOS", UserID: 1, Online: true })!.phone, undefined);
  assert.equal(readStatus("failed to connect"), undefined);
});

test("the node's sandbox reaches the phone page and no other port of this Mac", { skip: process.platform !== "darwin" }, async () => {
  const open = async () => {
    const s = http.createServer((_q, r) => r.end("reached"));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return { port: (s.address() as AddressInfo).port, close: () => (s.close(), s.closeAllConnections()) };
  };
  const [phone, main] = [await open(), await open()];
  const get = (port: number) =>
    new Promise<string>((r) => execFile("/usr/bin/sandbox-exec", ["-p", sandboxRules(phone.port), "/usr/bin/curl", "-s", "-m", "3", `http://127.0.0.1:${port}/`], (_e, out) => r(out)));
  assert.equal(await get(phone.port), "reached");
  assert.equal(await get(main.port), "");
  phone.close();
  main.close();
});

test("without a Tailscale service on this Mac, its command is not asked: it would wait 5 seconds", { skip: existsSync("/var/run/tailscaled.socket") || existsSync("/Applications/Tailscale.app") }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "ward-node-"));
  await writeFile(join(dir, "tailscale"), `#!/bin/sh\ntouch "${dir}/asked"\n`, { mode: 0o755 });
  assert.equal((await new PhoneNode(1, join(dir, "data"), "ward", [dir]).state()).step, "start");
  assert.ok(!existsSync(join(dir, "asked")));
});

// The server itself, as a phone reaches it.
const calls: unknown[][] = [];
const devices = new Devices();
let current = snap(waiting(), session({ key: "i" }));
const record = (name: string) => (...args: unknown[]) => void calls.push([name, ...args]);
const server = phoneServer({
  devices,
  pages: async () => new Map([["/", { type: "text/html", body: Buffer.from("page") }]]),
  actions: { snapshot: () => current, diff: async (...a) => (record("diff")(...a), [{ title: "d" }]), standup: async () => ({ projects: [] }), refreshPrs: record("refreshPrs"), subscribe: () => () => {}, choose: record("choose"), answer: record("answer"), undo: record("undo"), interrupt: async (...a) => record("interrupt")(...a), sendNow: async (...a) => record("sendNow")(...a), answerQuestion: record("answerQuestion"), reopenQuestion: record("reopenQuestion"), dismissQuestion: record("dismissQuestion") },
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
after(() => {
  server.close();
  server.closeAllConnections();
});

function ask(path: string, { body, headers = {}, type = "application/json" }: { body?: unknown; headers?: Record<string, string>; type?: string } = {}) {
  return new Promise<{ status: number; text: string; cookie?: string; res: http.IncomingMessage }>((resolve, reject) => {
    const req = http.request(
      { port: (server.address() as AddressInfo).port, host: "127.0.0.1", path, method: body === undefined ? "GET" : "POST", headers: { "Tailscale-User-Login": "me@example.com", ...(body !== undefined && { "Content-Type": type }), ...headers } },
      (res) => {
        let text = "";
        const done = () => resolve({ status: res.statusCode!, text, cookie: res.headers["set-cookie"]?.[0], res });
        res.on("data", (c) => {
          text += c;
          if (res.headers["content-type"] === "text/event-stream") done();
        });
        res.on("end", done);
      },
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const pair = async () => {
  const { cookie } = await ask("/pair", { body: { code: devices.newCode().text, name: "iPhone" } });
  return { Cookie: cookie!.split(";")[0]! };
};

test("without Tailscale's header, or without a paired phone, nothing is served or done", async () => {
  assert.equal((await ask("/", { headers: { "Tailscale-User-Login": "" } })).status, 403);
  assert.equal((await ask("/")).status, 200, "the page itself, to pair on");
  for (const path of ["/me", "/api/stream", "/api/act", "/api/standup", "/api/diff?key=a&path=x"]) assert.equal((await ask(path)).status, 401, path);
  assert.equal((await ask("/api/act?key=a", { body: { action: "choose", index: 0, seen: "x" } })).status, 401);
  assert.equal((await ask("/api/act?key=a", { body: {}, headers: { Cookie: "__Host-ward=guess" } })).status, 401);
  assert.deepEqual(calls, []);
});

test("a paired phone answers, replies and undoes; everything else is refused", async () => {
  const headers = await pair();
  const send = async ({ key = "a", ...body }: { key?: string; [more: string]: unknown }) => (await ask(`/api/act?key=${key}`, { body: { seen: "x", ...body }, headers })).status;
  calls.length = 0;
  assert.equal(await send({ action: "choose", index: 0 }), 200);
  assert.equal(await send({ key: "i", action: "answer", kind: "ok", text: "delete all", seen: turnId(session()) }), 200);
  assert.equal(await send({ key: "i", action: "answer", kind: "reply", text: "Go on" }), 200);
  assert.equal(await send({ action: "undo", id: "1" }), 200);
  assert.equal(await send({ action: "sendNow", id: "1" }), 200);
  assert.equal(await send({ action: "answerQuestion", id: "q", text: "Yes" }), 200);
  assert.deepEqual(calls.pop(), ["answerQuestion", "a", "q", "Yes", false]);
  assert.deepEqual(calls.map((c) => c[0]), ["choose", "answer", "answer", "undo", "sendNow"]);
  assert.deepEqual(calls[1], ["answer", "i", "ok", "yes", turnId(session())]);
  assert.equal(await send({ action: "stop" }), 200);
  assert.deepEqual(calls.pop(), ["interrupt", "a"]);
  calls.length = 0;
  assert.equal(await send({ action: "choose", index: 1 }), 409, "an option to type in");
  for (const action of ["close", "run", "compact", "startPlan", "hidePlan", "openPlan", "openFile", "reply", "toString"]) assert.equal(await send({ action }), 400, action);
  for (const path of ["/api/open?id=x", "/api/new-session", "/api/setup", "/api/phone", "/api/dev", "/api/service/stop", "/api/open-url", "/api/dismiss?key=a", "/@fs/etc/passwd", "/../package.json", "/constructor"]) assert.notEqual((await ask(path, { headers })).status, 200, path);
  assert.deepEqual(calls, []);
});

test("another site cannot act for a paired phone", async () => {
  const headers = await pair();
  const body = { key: "a", action: "choose", index: 0, seen: "x" };
  calls.length = 0;
  assert.equal((await ask("/api/act?key=a", { body, headers, type: "text/plain" })).status, 415);
  assert.equal((await ask("/api/act?key=a", { body, headers: { ...headers, "Sec-Fetch-Site": "same-site" } })).status, 403);
  assert.deepEqual(calls, []);
  const { cookie } = await ask("/pair", { body: { code: devices.newCode().text } });
  for (const part of ["HttpOnly", "Secure", "SameSite=Strict"]) assert.ok(cookie!.includes(part), part);
});

test("removing a phone closes its open page at once", async () => {
  const headers = await pair();
  const id = devices.list.at(-1)!.id;
  const { res, text } = await ask("/api/stream", { headers });
  assert.match(text, /^data: \{"now":5/);
  const closed = new Promise((r) => res.on("close", r));
  res.on("error", () => {});
  await devices.remove(id);
  await closed;
  assert.equal((await ask("/me", { headers })).status, 401);
});

test("the stream: compressed as one text, without the Mac's settings", async () => {
  const headers = { ...(await pair()), "Accept-Encoding": "br" };
  current = { ...current, sound: true, connection: { state: "secret" } } as never;
  const text = await new Promise<string>((resolve, reject) => {
    const req = http.get({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", path: "/api/stream", headers: { "Tailscale-User-Login": "me", ...headers } }, (res) => {
      assert.equal(res.headers["content-encoding"], "br");
      res.pipe(createBrotliDecompress()).once("data", (c) => (resolve(String(c)), req.destroy())).on("error", () => {});
    });
    req.on("error", reject);
  });
  const seen = JSON.parse(text.slice("data: ".length));
  assert.equal(seen.sessions[0].title, "Fix it");
  assert.ok(!("sound" in seen) && !("connection" in seen));
});

test("a paired phone reads a session's diff and the standup", async () => {
  const headers = await pair();
  calls.length = 0;
  assert.deepEqual(JSON.parse((await ask("/api/diff?key=a&path=%2Fx", { headers })).text), [{ title: "d" }]);
  assert.deepEqual(calls, [["diff", "a", "/x"]]);
  assert.equal((await ask("/api/standup", { headers })).status, 200);
});
