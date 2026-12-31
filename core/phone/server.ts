// The server your phone talks to. It is separate from the one the Mac's window
// uses: that one has no login and can open files, start sessions and stop
// services, so it must never be reachable from another device. This one gives a
// paired phone the same view, and lets it answer prompts, reply and stop a turn, nothing else.
//
// It listens on this Mac only. Tailscale brings the phone's requests to it.

import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { constants, createBrotliCompress } from "node:zlib";
import type { Snapshot } from "../types.ts";
import { isFreeText } from "../outbox.ts";
import { readSubscription } from "./alerts.ts";
import type { Pages } from "./build.ts";
import type { Device, Devices } from "./devices.ts";
import { type Opener, openPorts, servicePort } from "./open.ts";

/** The part of the watcher a phone may use. */
export interface PhoneActions {
  diff(key: string, path: string): Promise<unknown>; // of a file in that session's changes
  standup(): Promise<unknown>;
  refreshPrs(): void;
  snapshot(): Snapshot;
  subscribe(listener: (s: Snapshot) => void): () => void;
  choose(key: string, index: number, seen: string): void;
  typeAnswer(key: string, text: string, seen: string): void; // your own words, for the open prompt
  answer(key: string, kind: "ok" | "reply", text: string, seen: string): void;
  undo(key: string, id: string): void;
  sendNow(key: string, id: string): Promise<void>;
  notNow(key: string, seen: string): Promise<void>;
  interrupt(key: string): Promise<void>; // stops the turn, like Esc
  answerQuestion(key: string, id: string, text: string, force?: boolean): void;
  reopenQuestion(key: string, id: string): void;
  dismissQuestion(key: string, id: string): void;
}

const DATA = /^\/(api\/|me$|pair$|alerts$)/; // these never need the page to be built
const COOKIE = "__Host-ward";
const YEAR = 365 * 86_400;

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function cookie(req: IncomingMessage) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE) return value;
  }
  return undefined;
}

async function readBody(req: IncomingMessage): Promise<any> {
  // A page of another site cannot send this type without asking first, and the answer is no.
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new Refused(415, "Send JSON.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 100_000) throw new Refused(413, "The message is too long.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Refused(400, "The request is not valid JSON.");
  }
}

/** Runs one action from a phone. Every action that is not here is refused: no close, run or merge. */
async function act(actions: PhoneActions, key: string, body: any) {
  const { action, seen, id, index, kind, text } = body ?? {};
  if (action === "choose" && Number.isInteger(index) && typeof seen === "string") {
    const label = actions.snapshot().sessions.find((s) => s.key === key)?.menu?.options[index]?.label;
    if (label && isFreeText(label)) throw new Error("Type the answer.");
    return actions.choose(key, index, seen);
  }
  if (action === "type" && typeof text === "string" && typeof seen === "string") return actions.typeAnswer(key, text.slice(0, 20_000), seen);
  if (action === "answer" && kind === "ok" && typeof seen === "string") return actions.answer(key, "ok", "yes", seen);
  if (action === "answer" && kind === "reply" && typeof text === "string" && typeof seen === "string") return actions.answer(key, "reply", text.slice(0, 20_000), seen);
  if (action === "undo" && typeof id === "string") return actions.undo(key, id);
  if (action === "sendNow" && typeof id === "string") return actions.sendNow(key, id);
  if (action === "answerQuestion" && typeof id === "string" && typeof text === "string") return actions.answerQuestion(key, id, text.slice(0, 20_000), body.force === true);
  if (action === "reopenQuestion" && typeof id === "string") return actions.reopenQuestion(key, id);
  if (action === "dismissQuestion" && typeof id === "string") return actions.dismissQuestion(key, id);
  if (action === "notNow" && typeof seen === "string") return actions.notNow(key, seen);
  if (action === "stop") return actions.interrupt(key);
  throw new Refused(400, "A phone cannot do that.");
}

export function phoneServer({ devices, actions, pages, services }: {
  devices: Devices;
  actions: PhoneActions;
  pages: () => Promise<Pages>;
  services: { opener: Opener; pagePort: number; ward: number[] }; // ward: the ports of Ward's own servers
}) {
  const streams = new Map<ServerResponse, string>(); // open connection → device id
  devices.onRemove = (id) => {
    for (const [res, device] of streams) if (device === id) res.destroy();
    services.opener.forget(id);
  };

  const setKey = (res: ServerResponse, key: string) =>
    res.setHeader("Set-Cookie", `${COOKIE}=${key}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`);
  const json = (res: ServerResponse, data: unknown) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };

  /** The snapshot as it changes, at most once a second. Compressed over all of them: each one is mostly the one before. */
  function stream(req: IncomingMessage, res: ServerResponse, device: Device) {
    const br = /\bbr\b/.test(String(req.headers["accept-encoding"] ?? ""))
      ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 21 } })
      : undefined;
    res.writeHead(200, { "Content-Type": "text/event-stream", ...(br && { "Content-Encoding": "br" }) });
    br?.pipe(res);
    const write = (text: string) => {
      if (!br) return void res.write(text);
      br.write(text);
      br.flush();
    };
    let last = "";
    let next: Snapshot | undefined = actions.snapshot();
    const send = () => {
      // A phone that stopped reading gets the newest state once it reads again.
      if (!next || res.writableLength + (br?.writableLength ?? 0) > 1_000_000) return;
      const { now, sound: _sound, notify: _notify, caps: _caps, update: _update, connection: _connection, ...all } = next; // the Mac's own settings stay there
      next = undefined;
      const rest = { ...all, services: (all.services ?? []).map((s) => ({ ...s, phonePorts: openPorts(s, services.ward) })) };
      const shape = JSON.stringify(rest);
      if (shape === last) return;
      last = shape;
      write(`data: ${JSON.stringify({ now, ...rest })}\n\n`);
    };
    send();
    const off = actions.subscribe((snap) => (next = snap));
    const tick = setInterval(send, 1000);
    const ping = setInterval(() => write(": ping\n\n"), 15_000);
    streams.set(res, device.id);
    res.on("close", () => {
      off();
      clearInterval(tick);
      clearInterval(ping);
      br?.destroy();
      streams.delete(res);
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Tailscale adds who asks, and removes the header when a client sends it. Without
    // it, the request came from the internet (Funnel) or from another program here.
    if (!req.headers["tailscale-user-login"]) throw new Refused(403, "Open Ward through your Tailscale address.");
    const site = req.headers["sec-fetch-site"];
    const { pathname, searchParams } = new URL(req.url ?? "/", "http://x");

    const page = req.method === "GET" && !DATA.test(pathname) ? (await pages()).get(pathname) : undefined;
    if (page) {
      res.setHeader("Content-Type", page.type);
      if (pathname.startsWith("/assets/")) res.setHeader("Cache-Control", "private, max-age=31536000, immutable"); // a change gets a new name
      const br = page.br && /\bbr\b/.test(String(req.headers["accept-encoding"] ?? ""));
      if (br) res.setHeader("Content-Encoding", "br");
      return void res.end(br ? page.br : page.body);
    }
    if (site && site !== "same-origin") throw new Refused(403, "Another site cannot use Ward.");

    if (req.method === "POST" && pathname === "/pair") {
      const body = await readBody(req);
      const { key } = await devices.pair(String(body?.code ?? ""), String(body?.name ?? ""));
      setKey(res, key);
      return json(res, { ok: true });
    }

    const key = cookie(req);
    const device = devices.find(key);
    if (!device) throw new Refused(401, "This phone is not paired.");

    if (req.method === "GET" && pathname === "/me") {
      setKey(res, key!); // a visit keeps the phone paired for another year
      return json(res, { alerts: !!device.push, publicKey: (await devices.vapid()).publicKey });
    }
    if (req.method === "GET" && pathname === "/api/stream") return stream(req, res, device);
    if (req.method === "GET" && pathname === "/api/diff") return json(res, await actions.diff(searchParams.get("key") ?? "", searchParams.get("path") ?? ""));
    if (req.method === "GET" && pathname === "/api/standup") return json(res, await actions.standup());
    if (req.method === "POST" && pathname === "/api/prs/refresh") {
      actions.refreshPrs();
      return json(res, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/act") {
      await act(actions, searchParams.get("key") ?? "", await readBody(req));
      return json(res, { ok: true });
    }
    if (req.method === "POST" && pathname === "/api/open-service") {
      const port = (await readBody(req))?.port;
      if (!Number.isInteger(port)) throw new Refused(400, "Name the port.");
      return json(res, { url: await services.opener.open(port, device.id) });
    }
    if (req.method === "POST" && pathname === "/alerts") {
      const body = await readBody(req);
      await devices.setPush(device.id, body?.subscription ? readSubscription(body.subscription) : undefined);
      return json(res, { ok: true });
    }
    throw new Refused(404, "Not found.");
  }

  const server = http.createServer((req, res) => {
    const port = servicePort(req.headers.host, services.pagePort);
    if (port && req.headers["tailscale-user-login"]) return services.opener.handle(req, res, port);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    handle(req, res).catch((error: Error) => {
      if (res.headersSent) return void res.destroy();
      res.statusCode = error instanceof Refused ? error.status : 409;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(error.message);
    });
  });
  server.on("upgrade", (req, socket, head) => {
    const port = servicePort(req.headers.host, services.pagePort);
    if (port && req.headers["tailscale-user-login"]) services.opener.upgrade(req, socket, head, port);
    else socket.destroy();
  });
  server.requestTimeout = 30_000;
  return server;
}

/** Opens the server on this Mac only. After a restart, the old one can hold the port for a moment. */
export function listen(server: http.Server, port: number) {
  let tries = 0;
  let closed = false;
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE" && ++tries < 25 && !closed) return void setTimeout(() => !closed && server.listen(port, "127.0.0.1"), 200);
    console.warn(`[ward] answers from your phone are off: port ${port} is not free (${error.code}).`);
  });
  server.listen(port, "127.0.0.1");
  return () => {
    closed = true;
    server.close();
    server.closeAllConnections();
  };
}
