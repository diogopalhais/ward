// Gives the phone page an https address that only your own devices can open,
// through Tailscale. Ward needs no Tailscale app on the Mac: it runs a small
// Tailscale node of its own, with no password and no VPN. When the Mac is
// already connected to Tailscale, Ward uses that instead.
//
// Without a VPN, a node passes every port that another device asks for on to
// this Mac, also those of servers that were never shared. Ward's main server
// has no login, so the node runs in a macOS sandbox that lets it reach the
// phone page's port and no other. It never runs without that sandbox.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const APP = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const DIRS = ["/opt/homebrew/bin", "/usr/local/bin"];
/** Where the Mac's own tailscaled listens, when Homebrew or you run one. */
const SYSTEM_SOCKET = "/var/run/tailscaled.socket";
const SANDBOX = "/usr/bin/sandbox-exec";
const WAIT_MS = 15 * 60_000; // how long the setup waits for you to sign in or allow https

/** What you do next: start, wait, open Tailscale's page to sign in, approve or allow https, or nothing more. */
export type NodeStep = "start" | "busy" | "signIn" | "approve" | "https" | "on";

/** Your phone in the network: "off" when it signed in before, but Tailscale is not on there now. */
export type PhoneLink = "on" | "off";

export interface NodeState {
  step: NodeStep;
  doing?: string; // with "busy": what Ward does now
  link?: string; // the page to open for this step
  error?: string;
  account?: string; // who is signed in: the phone needs the same account
  phone?: PhoneLink;
  url?: string; // the phone page's address
  public?: boolean; // Funnel puts the address on the internet: Ward refuses those requests
  canInstall: boolean; // Homebrew or Tailscale is here, so Ward can do the rest itself
}

interface Status {
  state: string; // Tailscale's own word: NeedsLogin, NeedsMachineAuth, Starting, Running, Stopped …
  link?: string;
  account?: string;
  phone?: PhoneLink;
}

/** Reads `tailscale status --json`. */
export function readStatus(json: string): Status | undefined {
  try {
    const s = JSON.parse(json);
    if (typeof s?.BackendState !== "string") return undefined;
    const me = s.Self?.UserID;
    // Only your own: a company's network lists the phones of others too.
    const phones = Object.values<any>(s.Peer ?? {}).filter((p) => p?.UserID === me && /^(ios|android)$/i.test(p?.OS ?? ""));
    return {
      state: s.BackendState,
      link: /^https:\/\//.test(s.AuthURL ?? "") ? s.AuthURL : undefined,
      account: s.User?.[me]?.LoginName,
      phone: phones.some((p) => p.Online) ? "on" : phones.length ? "off" : undefined,
    };
  } catch {
    return undefined;
  }
}

/** Finds the address that leads to this port in `tailscale serve status --json`. */
export function servedAt(json: string, port: number): Pick<NodeState, "url" | "public"> {
  let config: any;
  try {
    config = JSON.parse(json);
  } catch {
    return {};
  }
  for (const [host, site] of Object.entries<any>(config?.Web ?? {})) {
    if (!new RegExp(`:(443|${port})$`).test(host)) continue; // a service's address leads here too
    if (site?.Handlers?.["/"]?.Proxy === `http://127.0.0.1:${port}`) {
      return { url: `https://${host.replace(/:443$/, "")}/`, public: config.AllowFunnel?.[host] === true || undefined };
    }
  }
  return {};
}

/** The https ports, in `tailscale serve status --json`, that lead to this local port, and those that lead elsewhere. */
export function servedPorts(json: string, port: number): { ours: number[]; others: number[] } {
  const ours = new Set<number>();
  const others = new Set<number>();
  try {
    const config = JSON.parse(json);
    for (const p of Object.keys(config?.TCP ?? {})) others.add(Number(p));
    for (const [host, site] of Object.entries<any>(config?.Web ?? {})) {
      if (site?.Handlers?.["/"]?.Proxy === `http://127.0.0.1:${port}`) ours.add(Number(/:(\d+)$/.exec(host)?.[1] ?? 443));
    }
  } catch {
    // nothing is served
  }
  return { ours: [...ours], others: [...others].filter((p) => !ours.has(p)) };
}

/** The sandbox: of this Mac's own ports, the node may connect to the phone page's only. */
export const sandboxRules = (port: number) =>
  `(version 1)(allow default)(deny network-outbound (remote ip "localhost:*"))(allow network-outbound (remote ip "localhost:${port}"))`;

function run(bin: string, args: string[], timeout = 5000): Promise<{ ok: boolean; out: string; stdout: string }> {
  return new Promise((resolve) =>
    execFile(bin, args, { timeout, env: { ...process.env, TAILSCALE_BE_CLI: "1" } }, (error, stdout, stderr) =>
      resolve({ ok: !error, stdout, out: `${stdout}\n${stderr}`.trim() }),
    ),
  );
}
const lastLine = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1);

interface Cli {
  bin: string;
  args: string[]; // before every command: which node it talks to
  own: boolean;
}

export class PhoneNode {
  private port: number;
  private dir: string;
  private name: string;
  private dirs: string[]; // where the programs are
  private job?: { doing: string; link?: string; child?: ChildProcess; stopped?: boolean };
  private error?: string;
  private timer?: NodeJS.Timeout;

  /** `dir` keeps the node's sign-in; `name` is its name in your network. */
  constructor(port: number, dir: string, name: string, dirs = DIRS) {
    this.dirs = dirs;
    this.port = port;
    this.dir = dir;
    this.name = name;
  }

  private program(name: string) {
    return this.dirs.map((d) => join(d, name)).find((p) => existsSync(p));
  }
  private get socket() {
    return join(this.dir, "node.sock");
  }
  /** This file exists while you want the phone page on: the node then starts with Ward. */
  private get marker() {
    return join(this.dir, "on");
  }

  /** Runs the node again after Ward restarts, and if it stops. */
  start() {
    const keep = () => {
      if (existsSync(this.marker) && !this.job) void this.runNode().catch((error: Error) => console.warn(`[ward] the phone page is off: ${error.message}`));
    };
    keep();
    this.timer = setInterval(keep, 30_000);
  }

  /** Ward's server stops or restarts. The node keeps running for the next one. */
  close() {
    clearInterval(this.timer);
    this.halt();
  }

  async state(): Promise<NodeState> {
    const cli = await this.cli();
    const canInstall = !!cli || !!this.program("tailscaled") || !!this.program("brew");
    const [status, served] = cli
      ? await Promise.all([this.status(cli), run(cli.bin, [...cli.args, "serve", "status", "--json"]).then((r) => servedAt(r.stdout, this.port))])
      : [undefined, {} as Pick<NodeState, "url" | "public">];
    const base = { canInstall, error: this.error, account: status?.account, phone: status?.phone };
    if (status?.state === "NeedsMachineAuth") return { ...base, step: "approve", link: "https://login.tailscale.com/admin/machines" };
    if (this.job) {
      if (status?.state === "NeedsLogin" && status.link) return { ...base, step: "signIn", link: status.link };
      if (this.job.link) return { ...base, step: "https", link: this.job.link };
      return { ...base, step: "busy", doing: this.job.doing };
    }
    if (status?.state === "Running" && served.url) return { ...base, step: "on", ...served };
    return { ...base, step: "start" };
  }

  /** Does every step that Ward can do, and waits at those that need you. It continues where an earlier setup stopped. */
  setup() {
    if (this.job) return;
    const job: NonNullable<PhoneNode["job"]> = { doing: "Looking for Tailscale" };
    this.job = job;
    this.error = undefined;
    this.steps(job).then(
      () => undefined,
      (error: Error) => {
        if (!job.stopped) this.error = error.message;
      },
    ).finally(() => {
      if (this.job === job) this.job = undefined;
    });
  }

  private async steps(job: NonNullable<PhoneNode["job"]>) {
    let cli = await this.cli();
    if (!cli || cli.own) {
      if (!this.program("tailscaled")) {
        const brew = this.program("brew");
        if (!brew) throw new Error("Ward needs Homebrew to install Tailscale. Or install the Tailscale app, sign in, and come back here.");
        job.doing = "Installing Tailscale with Homebrew";
        const { code, out } = await this.child(job, brew, ["install", "tailscale"], { NONINTERACTIVE: "1", HOMEBREW_NO_ENV_HINTS: "1" });
        if (code !== 0) throw new Error(`Homebrew could not install Tailscale: ${lastLine(out) ?? "it gave no reason"}`);
      }
      job.doing = "Starting Tailscale";
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await writeFile(this.marker, "");
      await this.runNode();
      cli = this.ownCli();
    }
    if ((await this.status(cli))?.state !== "Running") {
      job.doing = "Connecting";
      // It gives a page to sign in on, which `status` shows, and ends once the node is connected.
      const { code, out } = await this.child(job, cli.bin, [...cli.args, "up", ...(cli.own ? [`--hostname=${this.name}`, "--accept-dns=false"] : [])]);
      if (code !== 0) throw new Error(`Tailscale did not connect: ${lastLine(out) ?? "try again"}`);
    }
    job.doing = "Turning on the phone page";
    // Without https in your network, it gives a page to allow it on, and ends once you did.
    const { code, out } = await this.child(job, cli.bin, [...cli.args, "serve", "--bg", `--https=${this.httpsPort(cli)}`, `http://127.0.0.1:${this.port}`], {}, (text) => {
      job.link = /https:\/\/(?:login|console)\.tailscale\.com\/\S+/.exec(text)?.[0];
    });
    if (code !== 0) throw new Error(job.link ? "https is not allowed yet. Continue, and allow it on Tailscale's page." : `Tailscale refused: ${lastLine(out) ?? "it gave no reason"}`);
  }

  /** Gives up a setup that waits. A node that never connected goes too. */
  async cancel() {
    this.halt();
    if (!existsSync(this.marker) || (await this.status(this.ownCli()))?.state === "Running") return;
    await rm(this.marker, { force: true });
    await this.stopNode();
  }

  private halt() {
    const { job } = this;
    if (!job) return;
    job.stopped = true;
    job.child?.kill();
    this.job = undefined;
  }

  /** Gives a service's port an https address that leads to the phone's server, which decides who gets through. */
  async publish(port: number): Promise<string> {
    const cli = await this.cli();
    const json = cli && (await run(cli.bin, [...cli.args, "serve", "status", "--json"])).stdout;
    const page = json && servedAt(json, this.port).url;
    if (!cli || !json || !page) throw new Error("The phone page is off on your Mac.");
    const { ours, others } = servedPorts(json, this.port);
    if (others.includes(port)) throw new Error(`Tailscale on your Mac already uses port ${port} for something else.`);
    if (!ours.includes(port)) {
      const { ok, out } = await run(cli.bin, [...cli.args, "serve", "--bg", `--https=${port}`, `http://127.0.0.1:${this.port}`], 10_000);
      if (!ok) throw new Error(`Tailscale could not open port ${port}: ${lastLine(out) ?? "it gave no reason"}`);
    }
    return `https://${new URL(page).hostname}:${port}/`;
  }

  async unpublish(port: number) {
    const cli = await this.cli();
    if (cli) await run(cli.bin, [...cli.args, "serve", `--https=${port}`, "off"], 10_000);
  }

  /** The services' ports that have an address now. */
  async published(): Promise<number[]> {
    const cli = await this.cli();
    if (!cli) return [];
    const { ours } = servedPorts((await run(cli.bin, [...cli.args, "serve", "status", "--json"])).stdout, this.port);
    return ours.filter((p) => p !== this.httpsPort(cli));
  }

  /** Turns the phone page off. The sign-in stays, so turning it on again takes one click. */
  async off() {
    this.halt();
    this.error = undefined;
    const cli = await this.cli();
    if (!cli) return;
    for (const port of await this.published()) await this.unpublish(port);
    const { ok, out } = await run(cli.bin, [...cli.args, "serve", `--https=${this.httpsPort(cli)}`, `http://127.0.0.1:${this.port}`, "off"], 10_000);
    if (cli.own) {
      await rm(this.marker, { force: true });
      await this.stopNode();
    } else if (!ok) throw new Error(`Tailscale could not turn it off: ${lastLine(out) ?? "it gave no reason"}`);
  }

  // Its own node has no other site, so it takes the normal https port and a short address.
  private httpsPort = (cli: Cli) => (cli.own ? 443 : this.port);

  private ownCli(): Cli {
    return { bin: this.program("tailscale")!, args: [`--socket=${this.socket}`], own: true };
  }

  /** The node to use: Ward's own once it is set up, else the Mac's when it is connected. */
  private async cli(): Promise<Cli | undefined> {
    if (existsSync(this.marker) && this.program("tailscale")) return this.ownCli();
    // Without its service, the command waits 5 seconds for it when any other tailscaled runs, such as another Ward's.
    for (const bin of [APP, existsSync(SYSTEM_SOCKET) ? this.program("tailscale") : undefined]) {
      if (!bin || !existsSync(bin)) continue;
      const cli = { bin, args: [], own: false };
      if ((await this.status(cli))?.state === "Running") return cli;
    }
    return undefined;
  }

  private async status(cli: Cli) {
    return readStatus((await run(cli.bin, [...cli.args, "status", "--json"])).stdout);
  }

  /** Runs one step of the setup, which can wait for you. */
  private child(job: NonNullable<PhoneNode["job"]>, bin: string, args: string[], env: Record<string, string> = {}, onText?: (all: string) => void) {
    return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
      if (job.stopped) return reject(new Error("Stopped."));
      const child = spawn(bin, args, { env: { ...process.env, TAILSCALE_BE_CLI: "1", ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: WAIT_MS });
      job.child = child;
      let out = "";
      const take = (chunk: Buffer) => {
        out = (out + chunk).slice(-20_000);
        onText?.(out);
      };
      child.stdout.on("data", take);
      child.stderr.on("data", take);
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, out }));
    });
  }

  private async runNode() {
    const bin = this.program("tailscaled");
    if (!bin) throw new Error("Tailscale is not installed any more. Set up the phone page again.");
    if (await this.status(this.ownCli())) return; // it runs already
    if (!existsSync(SANDBOX)) throw new Error("This macOS has no sandbox, so Ward cannot run Tailscale safely. Use the Tailscale app instead.");
    const log = openSync(join(this.dir, "node.log"), "w", 0o600);
    const child = spawn(
      SANDBOX,
      ["-p", sandboxRules(this.port), bin, "--tun=userspace-networking", `--statedir=${this.dir}`, `--socket=${this.socket}`, "--port=0", "--no-logs-no-support"],
      { stdio: ["ignore", log, log] },
    );
    closeSync(log);
    child.on("error", () => {});
    child.unref();
    if (child.pid) await writeFile(join(this.dir, "node.pid"), String(child.pid));
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await this.status(this.ownCli())) return;
      if (child.exitCode !== null) break;
    }
    throw new Error(`Tailscale did not start. Its log is ${join(this.dir, "node.log")}`);
  }

  private async stopNode() {
    const pid = Number(await readFile(join(this.dir, "node.pid"), "utf8").catch(() => ""));
    if (!pid) return;
    // The number can belong to another program by now.
    const { stdout } = await run("/bin/ps", ["-o", "command=", "-p", String(pid)]);
    if (stdout.includes(this.socket)) process.kill(pid);
    await rm(join(this.dir, "node.pid"), { force: true });
  }
}
