// The server your phone talks to. It is separate from the one the Mac's window
// uses: that one has no login and can open files, start sessions and stop
// services, so it must never be reachable from another device. This one serves
// one page and lets a paired phone answer prompts and reply, nothing else.
//
// It listens on this Mac only. Tailscale brings the phone's requests to it.

import { readFile } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { Snapshot } from "../types.ts";
import { isFreeText } from "../outbox.ts";
import { readSubscription } from "./alerts.ts";
import type { Device, Devices } from "./devices.ts";
import { phoneView } from "./view.ts";

/** The part of the watcher a phone may use. */
export interface PhoneActions {
  snapshot(): Snapshot;
  subscribe(listener: (s: Snapshot) => void): () => void;
  choose(key: string, index: number, seen: string): void;
  answer(key: string, kind: "ok" | "reply", text: string, seen: string): void;
  undo(key: string, id: string): void;
  sendNow(key: string, id: string): Promise<void>;
  answerQuestion(key: string, id: string, text: string, force?: boolean): void;
  reopenQuestion(key: string, id: string): void;
  dismissQuestion(key: string, id: string): void;
}

const FILES: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css",
  "/sw.js": "sw.js",
  "/manifest.webmanifest": "manifest.webmanifest",
  "/icon-180.png": "icon-180.png",
  "/icon-512.png": "icon-512.png",
};
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
};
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

/** Runs one action from a phone. Every action that is not here is refused: no stop, close, run or merge. */
async function act(actions: PhoneActions, body: any) {
  const { key, action, seen, id, index, kind, text } = body ?? {};
  if (typeof key !== "string") throw new Refused(400, "Name the session.");
  if (action === "choose" && Number.isInteger(index) && typeof seen === "string") {
    const label = actions.snapshot().sessions.find((s) => s.key === key)?.menu?.options[index]?.label;
    if (label && isFreeText(label)) throw new Error("Answer this one on your Mac.");
    return actions.choose(key, index, seen);
  }
  if (action === "ok" && typeof seen === "string") return actions.answer(key, "ok", "yes", seen);
  if (action === "reply" && typeof text === "string" && typeof seen === "string") return actions.answer(key, "reply", text.slice(0, 20_000), seen);
  if (action === "undo" && typeof id === "string") return actions.undo(key, id);
  if (action === "sendNow" && typeof id === "string") return actions.sendNow(key, id);
  if (action === "answerQuestion" && typeof id === "string" && typeof text === "string") return actions.answerQuestion(key, id, text.slice(0, 20_000), body.force === true);
  if (action === "reopenQuestion" && typeof id === "string") return actions.reopenQuestion(key, id);
  if (action === "dismissQuestion" && typeof id === "string") return actions.dismissQuestion(key, id);
  throw new Refused(400, "A phone cannot do that.");
}

export function phoneServer({ devices, actions, dir }: { devices: Devices; actions: PhoneActions; dir: string }) {
  const streams = new Map<ServerResponse, string>(); // open connection → device id
  devices.onRemove = (id) => {
    for (const [res, device] of streams) if (device === id) res.destroy();
  };

  const setKey = (res: ServerResponse, key: string) =>
    res.setHeader("Set-Cookie", `${COOKIE}=${key}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`);
  const json = (res: ServerResponse, data: unknown) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };

  function stream(req: IncomingMessage, res: ServerResponse, device: Device) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    let last = "";
    const send = (snap: Snapshot) => {
      const view = phoneView(snap);
      const shape = JSON.stringify([view.sessions, view.questions]);
      if (shape === last) return; // something changed that the phone does not show
      last = shape;
      res.write(`data: ${JSON.stringify(view)}\n\n`);
    };
    send(actions.snapshot());
    const off = actions.subscribe(send);
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    streams.set(res, device.id);
    res.on("close", () => {
      off();
      clearInterval(ping);
      streams.delete(res);
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Tailscale adds who asks, and removes the header when a client sends it. Without
    // it, the request came from the internet (Funnel) or from another program here.
    if (!req.headers["tailscale-user-login"]) throw new Refused(403, "Open Ward through your Tailscale address.");
    const site = req.headers["sec-fetch-site"];
    const { pathname } = new URL(req.url ?? "/", "http://x");

    if (req.method === "GET" && Object.hasOwn(FILES, pathname)) {
      const file = FILES[pathname]!;
      res.setHeader("Content-Type", TYPES[extname(file)]!);
      return void res.end(await readFile(join(dir, file)));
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
    if (req.method === "GET" && pathname === "/stream") return stream(req, res, device);
    if (req.method === "POST" && pathname === "/act") {
      await act(actions, await readBody(req));
      return json(res, { ok: true });
    }
    if (req.method === "POST" && pathname === "/alerts") {
      const body = await readBody(req);
      await devices.setPush(device.id, body?.subscription ? readSubscription(body.subscription) : undefined);
      return json(res, { ok: true });
    }
    throw new Refused(404, "Not found.");
  }

  const server = http.createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    handle(req, res).catch((error: Error) => {
      if (res.headersSent) return void res.destroy();
      res.statusCode = error instanceof Refused ? error.status : 409;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(error.message);
    });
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
