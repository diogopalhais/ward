import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import net from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import { devState, switchDev } from "./core/dev-branch.ts";
import { connect } from "./core/connect.ts";
import { DATA_DIR } from "./core/data-dir.ts";
import { MacAlerts } from "./core/mac/alerts.ts";
import { Notifier } from "./core/mac/notifier.ts";
import { capText, readCaps } from "./core/caps.ts";
import { Alerts, alertTitle } from "./core/phone/alerts.ts";
import { Devices } from "./core/phone/devices.ts";
import { PhoneBuild } from "./core/phone/build.ts";
import { listen, phoneServer } from "./core/phone/server.ts";
import { PhoneNode } from "./core/phone/node.ts";
import { Opener, openPorts } from "./core/phone/open.ts";
import { pickEditor } from "./core/editor.ts";
import { loadPorts } from "./core/ports.ts";
import { githubAccounts } from "./core/repo.ts";
import { newSession, recentFolders } from "./core/launch.ts";
import { loadSettings, saveSettings } from "./core/settings.ts";
import { standup } from "./core/standup.ts";
import { pageStamp } from "./core/page.ts";
import { Updater } from "./core/update.ts";
import { Watcher } from "./core/watcher.ts";

/** Reads a JSON body of at most 1 MB. */
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

/** From ports.env. Main: the Ward in use every day, which the Toolbelt, hooks and status line use. Dev: a branch in progress, from scripts/dev.sh. */
const PORTS = loadPorts();
const { main: MAIN_PORT, dev: DEV_PORT, phone, devPhone, door } = PORTS;
/** This server's port: the main one, unless scripts/dev.sh starts this as the dev server. */
const PORT = Number(process.env.WARD_PORT) || MAIN_PORT;
const IS_MAIN = PORT === MAIN_PORT;
const PHONE_PORT = IS_MAIN ? phone : devPhone;
/** Where port 80 arrives, when scripts/install-domain.sh is installed. Only the main server opens it. */
const DOOR_PORT = IS_MAIN && existsSync("/etc/pf.anchors/dev.ward") ? door : 0;

const NO_DEV_SERVER = [
  "HTTP/1.1 503 Service Unavailable",
  "Content-Type: text/plain; charset=utf-8",
  "Connection: close",
  "",
  "No dev server is running for dev.ward.localhost.",
  "Start one from ~/projects/ward with: scripts/dev.sh <branch>",
  "",
].join("\r\n");

/**
 * Passes one connection on by the name it asks for: dev.ward.localhost to the dev
 * server, every other name to the main one. It reads the Host line of the first request
 * only: a browser never reuses a connection for another name.
 */
function route(client: net.Socket) {
  client.once("data", (first: Buffer) => {
    const host = /^host:[ \t]*([^\s:]+)/im.exec(first.toString("latin1"))?.[1]?.toLowerCase() ?? "";
    const dev = host.startsWith("dev.");
    const upstream = net.connect(dev ? DEV_PORT : MAIN_PORT, "127.0.0.1");
    let connected = false;
    upstream.once("connect", () => (connected = true));
    upstream.on("error", () => {
      client.unpipe(upstream);
      if (dev && !connected) client.end(NO_DEV_SERVER);
      else client.destroy();
    });
    client.on("error", () => upstream.destroy());
    upstream.write(first);
    client.pipe(upstream).pipe(client);
  });
}

/**
 * The door for http://ward.localhost and http://dev.ward.localhost. It needs a port
 * of its own, because pf drops direct connections to the port it forwards to, and the
 * Toolbelt, hooks and status line use the main port.
 *
 * One door for the whole process: when this file changes, Vite restarts the server in
 * place and runs this again before the old server closes, so a second door would find
 * the port taken. The door calls the route through globalThis, so each restart swaps in
 * the new route without a new door.
 */
function openDoor() {
  const shared = globalThis as { wardDoor?: net.Server; wardRoute?: (client: net.Socket) => void; wardRoutes?: boolean };
  shared.wardRoute = route;
  if (!DOOR_PORT || (shared.wardDoor && shared.wardRoutes)) return;
  // A door from before routing passes everything to one server: close it and open one that routes.
  shared.wardDoor?.close();
  const door = net.createServer((client) => shared.wardRoute?.(client));
  let tries = 0;
  door.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE" && ++tries < 10) return void setTimeout(() => door.listen(DOOR_PORT, "127.0.0.1"), 200);
    console.warn(`ward.localhost is off: port ${DOOR_PORT} is not free (${error.code}).`);
    shared.wardDoor = undefined; // try again at the next restart
  });
  door.listen(DOOR_PORT, "127.0.0.1");
  shared.wardDoor = door;
  shared.wardRoutes = true;
}

/** The branch this server runs, for the "dev" marker in the header. */
function currentBranch(root: string): Promise<string> {
  return new Promise((resolve) =>
    execFile("git", ["branch", "--show-current"], { cwd: root, timeout: 3000 }, (error, out) => resolve(error ? "" : out.trim())),
  );
}

// Runs the watcher inside the server and streams snapshots to the window
// with server-sent events. The browser, iTerm's Toolbelt and Ward's own app (core/mac/window.swift) show the same page.
function ward(): Plugin {
  return {
    name: "ward-api",
    configureServer: serve, // the dev server, and `pnpm dev`: the page follows the files
    configurePreviewServer: serve, // the main server: the built page, see bin/ward-server.mjs
  };

  function serve(server: ViteDevServer | PreviewServer) {
      const watcher = new Watcher();
      void loadSettings().then((settings) => {
        watcher.setSound(settings.sound);
        watcher.setCaps(settings.caps);
        watcher.setNotify((macAlerts.on = settings.notify));
      });
      // Notifications on this Mac, from the main server only, as the sound is.
      const notifier = new Notifier(join(DATA_DIR, "notifier"));
      const page = `http://${IS_MAIN ? "ward" : "dev.ward"}.localhost:${PORT}/`;
      const macAlerts = new MacAlerts(
        (key) => watcher.snapshot().sessions.find((s) => s.key === key),
        (session, title, text) => void notifier.show(title, text, `${page}#s=${encodeURIComponent(session.key)}`).catch((e) => console.warn(`[ward] a notification was not shown: ${e.message}`)),
      );
      // A limit you set for each agent. This is a warning, so it shows although the other notifications are off.
      watcher.onCap = (session, what) => {
        if (!IS_MAIN) return;
        const title = alertTitle(session, capText(what, watcher.caps));
        void notifier.show(title, session.projectName, `${page}#s=${encodeURIComponent(session.key)}`).catch((e) => console.warn(`[ward] a notification was not shown: ${e.message}`));
        void alerts.send({ key: session.key, title, body: session.projectName });
      };
      watcher.onFinish = (session, worked) => IS_MAIN && macAlerts.finished(session, worked);
      // A short system sound when a session starts waiting on you. Only the main server
      // plays it, so a dev server running beside it does not play it twice.
      watcher.onAlert = (session) => {
        if (IS_MAIN) alerts.waiting(session);
        if (IS_MAIN) macAlerts.waiting(session);
        if (IS_MAIN && watcher.sound) execFile("afplay", ["-v", "0.6", "/System/Library/Sounds/Tink.aiff"], { timeout: 3000 }, () => {});
      };
      watcher.start();

      // The page for your phone, on a port of its own: see core/phone/server.ts.
      const devices = new Devices(join(DATA_DIR, IS_MAIN ? "phone.json" : "phone-dev.json"));
      const alerts = new Alerts(devices, (key) => watcher.snapshot().sessions.find((s) => s.key === key));
      const build = new PhoneBuild(server.config.root);
      if ("watcher" in server) server.watcher.on("all", (_event, path) => build.changed(path));
      else void pageStamp(server.config.root).then((stamp) => (watcher.build = stamp && `${stamp.commit}-${stamp.at}`));

      // New versions of Ward, for the main server only: scripts/dev.sh changes what the dev one runs.
      const updater = new Updater(server.config.root, () => watcher.setUpdate(updater.state));
      if (IS_MAIN) void updater.start();
      const node = new PhoneNode(PHONE_PORT, join(DATA_DIR, IS_MAIN ? "tailscale" : "tailscale-dev"), IS_MAIN ? "ward" : "ward-dev");
      node.start();
      const wardPorts = Object.values(PORTS);
      const opener = new Opener(node, () => watcher.snapshot().services.flatMap((s) => openPorts(s, wardPorts)));
      const tidy = setInterval(() => void opener.tidy().catch(() => {}), 60_000);
      const phones = phoneServer({
        devices,
        services: { opener, pagePort: PHONE_PORT, ward: wardPorts },
        pages: build.pages,
        actions: {
          snapshot: () => watcher.snapshot(),
          subscribe: (listener) => watcher.subscribe(listener),
          diff: (key, path) => watcher.diff(key, path),
          standup: () => standup(),
          refreshPrs: () => {
            void watcher.github.refresh(true);
            void watcher.branchPrs.refresh(true);
          },
          choose: (...a) => watcher.choose(...a),
          typeAnswer: (...a) => watcher.typeAnswer(...a),
          answer: (...a) => watcher.answer(...a),
          undo: (...a) => watcher.undo(...a),
          sendNow: (...a) => watcher.sendNow(...a),
          interrupt: (key) => watcher.interrupt(key),
          notNow: (...a) => watcher.notNow(...a),
          answerQuestion: (...a) => watcher.answerQuestion(...a),
          reopenQuestion: (...a) => watcher.reopenQuestion(...a),
          dismissQuestion: (...a) => watcher.dismissQuestion(...a),
        },
      });
      let closePhones = () => {};
      let closed = false;
      void devices.load().then(() => {
        if (closed) return;
        closePhones = listen(phones, PHONE_PORT);
        if (devices.list.length) void build.pages().catch(() => {}); // ready before you open it
      });
      server.httpServer?.once("close", () => {
        closed = true;
        updater.stop();
        watcher.stop();
        alerts.stop();
        clearInterval(tidy);
        node.close();
        closePhones();
      });

      openDoor();

      // Which server this page talks to: the dev one shows "dev" and its branch in the header.
      server.middlewares.use("/api/instance", (_req, res) => {
        void currentBranch(server.config.root).then((branch) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ app: "ward", dev: !IS_MAIN, branch, pid: process.pid }));
        });
      });

      server.middlewares.use("/api/stream", (req, res) => {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        const send = (snap: unknown) => res.write(`data: ${JSON.stringify(snap)}\n\n`);
        send(watcher.snapshot());
        const off = watcher.subscribe(send);
        const ping = setInterval(() => res.write(": ping\n\n"), 15000);
        req.on("close", () => {
          off();
          clearInterval(ping);
        });
      });

      // Only this page may call the actions: a POST from another site's page
      // carries that site's Origin.
      const allowed = (req: import("node:http").IncomingMessage) =>
        req.method === "POST" && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`);

      server.middlewares.use("/api/jump", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const key = new URL(req.url ?? "", "http://x").searchParams.get("key") ?? "";
        watcher.jump(key).then(
          () => {
            res.statusCode = 204;
            res.end();
          },
          (error: Error) => {
            res.statusCode = 409;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(error.message);
          },
        );
      });

      // From bin/ward-hook and bin/ward-statusline. Answer at once; the
      // scripts never wait for Ward.
      for (const [path, take] of [
        ["/api/hook", (body: unknown) => watcher.hook(body)],
        ["/api/statusline", (body: unknown) => watcher.statusLine(body)],
      ] as const) {
        server.middlewares.use(path, (req, res) => {
          if (!allowed(req)) {
            res.statusCode = 403;
            return res.end();
          }
          readJson(req).then((body) => {
            take(body);
            // The scripts only send to the main server: pass a copy to a dev server, if one runs, so its
            // cards show prompts and cost too. Nothing waits on it.
            if (IS_MAIN) {
              fetch(`http://127.0.0.1:${DEV_PORT}${path}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(1000),
              }).catch(() => {});
            }
          }, () => {});
          res.statusCode = 204;
          res.end();
        });
      }

      // How this Mac tells you: { sound }, { needsYou } or { finished } turns one on or off; { caps } sets the limits for each agent; { test } shows a notification.
      server.middlewares.use("/api/alerts", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const change = async (body: any) => {
          if (body?.test === true) return notifier.show("Ward", "Notifications work on this Mac", page);
          const settings = await loadSettings();
          if (body?.caps) {
            const caps = readCaps(body.caps);
            await saveSettings({ ...settings, caps });
            watcher.setCaps(caps);
            if (caps.cost ?? caps.minutes) await notifier.allow();
            return;
          }
          if (typeof body?.sound === "boolean") {
            await saveSettings({ ...settings, sound: body.sound });
            return watcher.setSound(body.sound);
          }
          const what = (["needsYou", "finished"] as const).find((k) => typeof body?.[k] === "boolean");
          if (!what) throw new Error("Unknown setting.");
          if (body[what]) await notifier.allow();
          const notify = { ...(await loadSettings()).notify, [what]: body[what] };
          await saveSettings({ ...(await loadSettings()), notify });
          watcher.setNotify((macAlerts.on = notify));
        };
        readJson(req).then(change).then(
          () => {
            res.statusCode = 204;
            res.end();
          },
          (error) => {
            res.statusCode = 409;
            res.end((error as Error).message);
          },
        );
      });

      // Setup files and skills, read when the window asks (they change rarely).
      server.middlewares.use("/api/setup", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          return res.end();
        }
        watcher.setup().then(
          (data) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(data));
          },
          (error: Error) => {
            res.statusCode = 500;
            res.end(error.message);
          },
        );
      });

      // The last two days, and the diff of one changed file: both read when the window asks.
      for (const [path, read] of [
        ["/api/standup", () => standup()],
        ["/api/diff", (q: URLSearchParams) => watcher.diff(q.get("key") ?? "", q.get("path") ?? "")],
      ] as const) {
        server.middlewares.use(path, (req, res) => {
          if (req.method !== "GET") {
            res.statusCode = 405;
            return res.end();
          }
          read(new URL(req.url ?? "", "http://x").searchParams).then(
            (data) => {
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify(data));
            },
            (error: Error) => {
              res.statusCode = 409;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(error.message);
            },
          );
        });
      }

      // Opens a web link in your default browser. iTerm's Toolbelt drops links that open a new window.
      server.middlewares.use("/api/open-url", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        readJson(req).then((body) => {
          const url = String((body as { url?: unknown })?.url ?? "");
          if (!/^https?:\/\/[^\s]+$/.test(url)) {
            res.statusCode = 400;
            return res.end("Only web links open from Ward.");
          }
          execFile("open", [url], { timeout: 5000 }, (error) => {
            res.statusCode = error ? 500 : 204;
            res.end(error ? "Could not open the link." : undefined);
          });
        }, () => {
          res.statusCode = 400;
          res.end();
        });
      });

      // A new Claude Code session in a folder, in a new iTerm tab.
      server.middlewares.use("/api/new-session", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        readJson(req)
          .then((body) => newSession(String((body as { cwd?: unknown })?.cwd ?? "")))
          .then(
            () => {
              res.statusCode = 204;
              res.end();
            },
            (error: Error) => {
              res.statusCode = 409;
              res.end(error.message);
            },
          );
      });

      // An agent that has ended, opened again in a new iTerm tab.
      server.middlewares.use("/api/resume", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        readJson(req)
          .then((body) => watcher.resume(String((body as { sessionId?: unknown })?.sessionId ?? "")))
          .then(
            () => {
              res.statusCode = 204;
              res.end();
            },
            (error: Error) => {
              res.statusCode = 409;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(error.message);
            },
          );
      });

      // The folders you used Claude Code in lately, for the header's "New session" list.
      server.middlewares.use("/api/recent-folders", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          return res.end();
        }
        void recentFolders().then((folders) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(folders));
        });
      });

      // Your GitHub login and organisations, for the "Publish to GitHub" helper.
      server.middlewares.use("/api/github/accounts", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          return res.end();
        }
        void githubAccounts().then((accounts) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(accounts));
        });
      });

      // The dev server's branch: GET lists what it can run, POST { branch } switches it.
      server.middlewares.use("/api/dev", (req, res) => {
        const busy = (root: string) =>
          watcher.snapshot().sessions.find((s) => s.state === "working" && (s.cwd === root || s.cwd.startsWith(`${root}/`) || s.work?.some((w) => w.root === root)))?.title;
        const fail = (error: Error) => {
          res.statusCode = 409;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(error.message);
        };
        if (req.method === "GET") {
          return void devState(DEV_PORT, busy).then((state) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(state ?? null));
          }, fail);
        }
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        readJson(req)
          .then((body) => switchDev(String((body as { branch?: unknown })?.branch ?? ""), DEV_PORT, busy))
          .then(() => {
            res.statusCode = 202; // the switch restarts the server, so it runs after this answer
            res.end();
          }, fail);
      });

      // Updates Ward and restarts it. The page follows the steps in the stream.
      server.middlewares.use("/api/update", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        (IS_MAIN ? updater.update() : Promise.reject(new Error("Only the main Ward updates itself."))).then(
          () => {
            res.statusCode = 202;
            res.end();
          },
          (error: Error) => {
            res.statusCode = 409;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(error.message);
          },
        );
      });

      // Adds Ward's hooks and status line to Claude Code's settings, from the notice's button.
      server.middlewares.use("/api/connect", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        connect().then(
          () => {
            res.statusCode = 204;
            res.end();
          },
          (error: Error) => {
            res.statusCode = 409;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(error.message);
          },
        );
      });

      // The phone panel in the window: GET says how far the setup is, POST changes one part of it.
      server.middlewares.use("/api/phone", (req, res) => {
        const state = async () => ({
          node: await node.state(),
          code: devices.currentCode(),
          details: devices.details,
          devices: devices.list.map(({ id, name, addedAt, seenAt, push }) => ({ id, name, addedAt, seenAt, alerts: !!push })),
        });
        const change = async (body: any) => {
          if (body?.action === "setup") return node.setup();
          if (body?.action === "cancel") return node.cancel();
          if (body?.action === "off") return node.off();
          if (body?.action === "pair") return void devices.newCode();
          if (body?.action === "remove" && typeof body.id === "string") return devices.remove(body.id);
          if (body?.action === "details" && typeof body.on === "boolean") return devices.setDetails(body.on);
          if (body?.action === "test") {
            if (!(await alerts.send({ title: "Ward", body: "Alerts work on this phone" }))) throw new Error("No phone took the alert. Turn alerts on in Ward on your phone.");
            return;
          }
          throw new Error("Unknown action.");
        };
        if (req.method !== "GET" && !allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        (req.method === "GET" ? state() : readJson(req).then(change).then(state)).then(
          (data) => {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(data));
          },
          (error: Error) => {
            res.statusCode = 409;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(error.message);
          },
        );
      });

      // The editor that opens files from the Setup and Skills lists.
      server.middlewares.use("/api/editor", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const id = new URL(req.url ?? "", "http://x").searchParams.get("id") ?? "";
        pickEditor(id).then(
          () => {
            res.statusCode = 204;
            res.end();
          },
          (error: Error) => {
            res.statusCode = 400;
            res.end(error.message);
          },
        );
      });

      server.middlewares.use("/api/open", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const id = new URL(req.url ?? "", "http://x").searchParams.get("id") ?? "";
        watcher.open(id).then(
          () => {
            res.statusCode = 204;
            res.end();
          },
          (error: Error) => {
            res.statusCode = 409;
            res.end(error.message);
          },
        );
      });

      // The window asks for fresh PRs when it gains focus.
      server.middlewares.use("/api/prs/refresh", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        void watcher.github.refresh(true);
        void watcher.branchPrs.refresh(true);
        if (IS_MAIN) updater.look();
        res.statusCode = 204;
        res.end();
      });

      // Actions on a session: pick a menu option, answer, undo that answer, send a next step, stop the turn, compact, or close the session.
      server.middlewares.use("/api/act", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const key = new URL(req.url ?? "", "http://x").searchParams.get("key") ?? "";
        readJson(req)
          .then((body: any) => {
            if (body?.action === "choose" && Number.isInteger(body.index) && typeof body.seen === "string") {
              return watcher.choose(key, body.index, body.seen);
            }
            if (body?.action === "answer" && (body.kind === "ok" || body.kind === "reply") && typeof body.text === "string" && typeof body.seen === "string") {
              return watcher.answer(key, body.kind, body.text.slice(0, 20_000), body.seen);
            }
            if (body?.action === "type" && typeof body.text === "string" && typeof body.seen === "string") return watcher.typeAnswer(key, body.text.slice(0, 20_000), body.seen);
            if (body?.action === "undo" && typeof body.id === "string") return watcher.undo(key, body.id);
            if (body?.action === "sendNow" && typeof body.id === "string") return watcher.sendNow(key, body.id);
            if (body?.action === "reply" && typeof body.text === "string") return watcher.reply(key, body.text.slice(0, 20_000));
            if (body?.action === "answerQuestion" && typeof body.id === "string" && typeof body.text === "string") {
              return watcher.answerQuestion(key, body.id, body.text.slice(0, 20_000), body.force === true);
            }
            if (body?.action === "reopenQuestion" && typeof body.id === "string") return watcher.reopenQuestion(key, body.id);
            if (body?.action === "dismissQuestion" && typeof body.id === "string") return watcher.dismissQuestion(key, body.id);
            if (body?.action === "notNow" && typeof body.seen === "string") return watcher.notNow(key, body.seen);
            if (body?.action === "stop") return watcher.interrupt(key);
            if (body?.action === "compact") return watcher.compact(key);
            if (body?.action === "startPlan" && typeof body.updatedAt === "number") return watcher.startPlan(key, body.updatedAt);
            if (body?.action === "hidePlan") return watcher.hidePlan(key);
            if (body?.action === "openPlan") return watcher.openPlan(key);
            if (body?.action === "close") return watcher.close(key);
            if (body?.action === "openFile" && typeof body.path === "string") return watcher.openChanged(key, body.path);
            if (body?.action === "run") return watcher.runLocal(key);
            throw new Error("Unknown action.");
          })
          .then(
            () => {
              res.statusCode = 204;
              res.end();
            },
            (error: unknown) => {
              res.statusCode = 409;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(error instanceof Error ? error.message : String(error));
            },
          );
      });

      // Stops services from the Services list: for each, the process tree that listens on the port. Body: { ids: [...] }.
      server.middlewares.use("/api/service/stop", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        readJson(req)
          .then((body) => {
            const ids = (body as { ids?: unknown })?.ids;
            if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every((id) => typeof id === "string")) {
              throw new Error("Name the services to stop.");
            }
            return watcher.stopServices(ids);
          })
          .then(
            () => {
              res.statusCode = 204;
              res.end();
            },
            (error: unknown) => {
              res.statusCode = 409;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(error instanceof Error ? error.message : String(error));
            },
          );
      });

      server.middlewares.use("/api/dismiss", (req, res) => {
        if (!allowed(req)) {
          res.statusCode = 403;
          return res.end();
        }
        const key = new URL(req.url ?? "", "http://x").searchParams.get("key");
        if (key) watcher.dismiss(key);
        res.statusCode = 204;
        res.end();
      });
  }
}

const listenOn = {
  port: PORT,
  strictPort: true,
  host: "127.0.0.1",
  // Vite lets every page on localhost read its answers. Here they hold your sessions, diffs and pairing codes.
  cors: false,
};

export default defineConfig({
  plugins: [react(), tailwindcss(), ward()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // A fixed port: the Toolbelt, the hooks and the status line all look for the one in ports.env, so a busy
  // port must fail, not move. scripts/dev.sh runs a second server on the dev port (WARD_PORT).
  server: listenOn,
  preview: listenOn,
  build: { outDir: "dist/app", chunkSizeWarningLimit: 2000 },
});
