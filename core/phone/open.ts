// Opens this Mac's dev servers on your phone. They answer to "localhost" only and
// have no login, so Ward stands in front: Tailscale brings the phone's request for
// https://<this Mac>:5174 to the phone's server, and it passes the request on to
// localhost:5174 only when it comes from a browser that a paired phone opened.
//
// A tap in Ward makes a link that works once. The page opens in a browser that does
// not share the Home Screen app's cookies, so that link gives it a key of its own.

import { randomBytes } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { Service } from "../types.ts";

const LINK_MS = 60_000;
const OPEN_MS = 12 * 3600_000;
const PARAM = "ward-open";
const DEBUG_PORTS = [9229, 9230]; // Node's inspector: it runs any code it is sent

/** What the node does for a port of its own: see core/phone/node.ts. */
export interface Publisher {
  publish(port: number): Promise<string>; // gives the address
  unpublish(port: number): Promise<void>;
  published(): Promise<number[]>;
}

/** The ports of a service that a phone may open: never Ward's own servers, nor a debugger. */
export function openPorts(service: Service, ward: number[]): number[] {
  return service.ports.some((p) => ward.includes(p)) ? [] : service.ports.filter((p) => !DEBUG_PORTS.includes(p));
}

/** The port in a Host header, when the request is for a service and not for Ward's page. */
export function servicePort(host: string | undefined, pagePort: number): number | undefined {
  const port = Number(/:(\d+)$/.exec(host ?? "")?.[1]);
  return port && port !== 443 && port !== pagePort ? port : undefined;
}

const cookieName = (port: number) => `__Host-ward-${port}`;
const isWardCookie = (cookie: string) => /^\s*__Host-ward(-\d+)?=/i.test(cookie);

export class Opener {
  private node: Publisher;
  private allowed: () => number[];
  private links = new Map<string, { port: number; device: string; until: number }>();
  private keys = new Map<string, { port: number; device: string; until: number }>();
  private live = new Map<Duplex, string>(); // open connection → key
  private tidied = false;

  /** `allowed` lists the ports a phone may open now. */
  constructor(node: Publisher, allowed: () => number[]) {
    this.node = node;
    this.allowed = allowed;
  }

  /** A paired phone taps a service: gives the link that opens it. */
  async open(port: number, device: string): Promise<string> {
    if (!this.allowed().includes(port)) throw new Error("That service does not run any more, or a phone cannot open it.");
    const url = await this.node.publish(port);
    const link = randomBytes(32).toString("base64url");
    this.links.set(link, { port, device, until: Date.now() + LINK_MS });
    return `${url}?${PARAM}=${link}`;
  }

  /** A phone is removed: what it opened closes at once. */
  forget(device: string) {
    for (const map of [this.links, this.keys]) for (const [id, v] of map) if (v.device === device) map.delete(id);
    for (const [socket, key] of this.live) if (!this.keys.has(key)) socket.destroy();
  }

  /** Closes the addresses that nothing uses: the service stopped, or no phone has it open. */
  async tidy() {
    const now = Date.now();
    for (const map of [this.links, this.keys]) for (const [id, v] of map) if (v.until < now) map.delete(id);
    if (this.tidied && !this.links.size && !this.keys.size) return;
    const allowed = this.allowed();
    const used = new Set([...this.links.values(), ...this.keys.values()].map((v) => v.port));
    for (const port of await this.node.published()) if (!used.has(port) || !allowed.includes(port)) await this.node.unpublish(port);
    this.tidied = !used.size;
  }

  private key(req: IncomingMessage, port: number) {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const [name, value] = part.trim().split("=");
      if (name !== cookieName(port) || !value) continue;
      const found = this.keys.get(value);
      if (found && found.port === port && found.until > Date.now() && this.allowed().includes(port)) return value;
    }
    return undefined;
  }

  /** Answers a request for a service's address. */
  handle(req: IncomingMessage, res: ServerResponse, port: number) {
    const url = new URL(req.url ?? "/", "http://x");
    const link = url.searchParams.get(PARAM);
    if (link) {
      const found = this.links.get(link);
      this.links.delete(link);
      if (found && found.port === port && found.until > Date.now()) {
        const key = randomBytes(32).toString("base64url");
        this.keys.set(key, { port, device: found.device, until: Date.now() + OPEN_MS });
        url.searchParams.delete(PARAM);
        // Relative to this host whatever the path says: "//other.site" would leave it.
        res.writeHead(302, {
          Location: url.pathname.replace(/^\/+/, "/") + url.search,
          "Set-Cookie": `${cookieName(port)}=${key}; Path=/; Max-Age=${OPEN_MS / 1000}; HttpOnly; Secure; SameSite=Lax`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        });
        return void res.end();
      }
    }
    const key = this.key(req, port);
    if (!key) return refuse(res, 401, "Open this from Ward on your phone: tap the service there again.");
    this.track(req.socket, key);
    const up = http.request({ host: "localhost", port, method: req.method, path: req.url, headers: forward(req, port), agent: false }, (from) => {
      res.writeHead(from.statusCode ?? 502, back(from, port));
      from.pipe(res);
      from.on("error", () => res.destroy());
    });
    up.on("error", () => (res.headersSent ? res.destroy() : refuse(res, 502, `Nothing answers on port ${port} of your Mac.`)));
    res.on("close", () => up.destroy());
    req.pipe(up);
  }

  /** The same for a WebSocket, which dev servers use to reload the page. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, port: number) {
    const key = this.key(req, port);
    if (!key) return void socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    this.track(socket, key);
    const up = net.connect({ host: "localhost", port }, () => {
      const lines = Object.entries(forward(req, port)).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((v) => `${name}: ${v}`));
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
    socket.on("close", () => up.destroy());
    up.on("close", () => socket.destroy());
  }

  private track(socket: Duplex, key: string) {
    if (!this.live.has(socket)) socket.once("close", () => this.live.delete(socket));
    this.live.set(socket, key);
  }
}

function refuse(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  res.end(message);
}

/** The request as the service would get it from a browser on this Mac. Ward's cookies stay here. */
function forward(req: IncomingMessage, port: number): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const outside = `https://${req.headers.host}`;
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || /^(tailscale-|x-forwarded-|forwarded$)/.test(name)) continue;
    out[name] = value;
  }
  out.host = `localhost:${port}`;
  if (req.headers.origin === outside) out.origin = `http://localhost:${port}`;
  if (req.headers.referer?.startsWith(`${outside}/`)) out.referer = `http://localhost:${port}${req.headers.referer.slice(outside.length)}`;
  const cookies = (req.headers.cookie ?? "").split(";").filter((c) => c.trim() && !isWardCookie(c));
  if (cookies.length) out.cookie = cookies.join(";").trim();
  else delete out.cookie;
  return out;
}

/** The answer: redirects to localhost stay on this address, and a service cannot set Ward's cookies. */
function back(from: IncomingMessage, port: number) {
  const headers = { ...from.headers };
  if (headers.location) headers.location = headers.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=/|$)`), "") || "/";
  const cookies = headers["set-cookie"]?.filter((c) => !isWardCookie(c));
  if (cookies?.length) headers["set-cookie"] = cookies;
  else delete headers["set-cookie"];
  for (const name of ["connection", "keep-alive", "transfer-encoding"]) delete headers[name];
  return headers;
}
