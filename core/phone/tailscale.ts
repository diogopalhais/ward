// Makes the phone page reachable from your own devices, and only those, through
// Tailscale: `tailscale serve` gives it an https address in your private network.

import { execFile } from "node:child_process";
import { access } from "node:fs/promises";

const BINS = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
];

export interface TailscaleState {
  installed: boolean;
  running: boolean; // signed in and connected
  url?: string; // the phone page's address, while Tailscale serves it
  public?: boolean; // Funnel puts the address on the internet: Ward refuses those requests
}

async function find() {
  for (const bin of BINS) {
    try {
      await access(bin);
      return bin;
    } catch {
      // next
    }
  }
  return undefined;
}

function run(bin: string, args: string[], timeout = 5000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) =>
    execFile(bin, args, { timeout, env: { ...process.env, TAILSCALE_BE_CLI: "1" } }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: `${stdout}\n${stderr}`.trim() }),
    ),
  );
}

/** Finds the address that leads to this port in `tailscale serve status --json`. */
export function servedAt(json: string, port: number): Pick<TailscaleState, "url" | "public"> {
  let config: any;
  try {
    config = JSON.parse(json);
  } catch {
    return {};
  }
  for (const [host, site] of Object.entries<any>(config?.Web ?? {})) {
    if (site?.Handlers?.["/"]?.Proxy === `http://127.0.0.1:${port}`) {
      return { url: `https://${host.replace(/:443$/, "")}/`, public: config.AllowFunnel?.[host] === true || undefined };
    }
  }
  return {};
}

export async function tailscaleState(port: number): Promise<TailscaleState> {
  const bin = await find();
  if (!bin) return { installed: false, running: false };
  const [status, serve] = await Promise.all([run(bin, ["status", "--json"]), run(bin, ["serve", "status", "--json"])]);
  let running = false;
  try {
    running = JSON.parse(status.out).BackendState === "Running";
  } catch {
    // not running
  }
  return { installed: true, running, ...servedAt(serve.out, port) };
}

/** Serves the phone page to your tailnet, also after a restart, or stops that. */
export async function serve(port: number, on: boolean) {
  const bin = await find();
  if (!bin) throw new Error("Tailscale is not installed on this Mac.");
  const target = `http://127.0.0.1:${port}`;
  const { ok, out } = await run(bin, on ? ["serve", "--bg", `--https=${port}`, target] : ["serve", `--https=${port}`, target, "off"], 15_000);
  if (ok) return;
  // Without https in your tailnet, the command prints a page to allow it on, and waits.
  const page = /https:\/\/login\.tailscale\.com\/\S+/.exec(out)?.[0];
  if (page) throw new Error(`Your tailnet does not allow https yet. Allow it at ${page} and try again.`);
  throw new Error(`Tailscale refused: ${out.split("\n").filter(Boolean).slice(-1)[0] ?? "it gave no reason"}`);
}
