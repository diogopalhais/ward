// Updates Ward itself: looks for new commits on GitHub's main, and on your
// click gets them, builds the page and restarts the server. When a step fails,
// the code goes back to the version before, which still runs.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildPage } from "./page.ts";
import type { UpdateState } from "./types.ts";

const run = promisify(execFile);
const LABEL = "dev.ward.server"; // the login agent scripts/install.sh makes
const EVERY = 30 * 60_000;
const SHOW = 12;
const APP = join(homedir(), "Applications", "Ward.app");
const LOCK = "pnpm-lock.yaml";
const APP_FILES = ["core/mac/window.swift", "scripts/install-app.sh"];

export interface Steps {
  install(root: string): Promise<unknown>;
  build(root: string, commit: string): Promise<unknown>;
  app(root: string): Promise<unknown>;
  hasApp(): boolean;
  restart(root: string): Promise<unknown>;
}

const STEPS: Steps = {
  install: (root) => run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--silent"], { cwd: root, timeout: 180_000, env: { ...process.env, CI: "1" } }),
  build: buildPage,
  app: (root) => run("/bin/zsh", [join(root, "scripts", "install-app.sh")], { cwd: root, timeout: 120_000 }),
  hasApp: () => existsSync(APP),
  restart: async (root) => {
    const service = `gui/${process.getuid!()}/${LABEL}`;
    const agent = await run("launchctl", ["print", service], { timeout: 5000 }).then((r) => r.stdout.includes(`pid = ${process.pid}\n`), () => false);
    // On its own, because it ends this process.
    const [command, args] = agent ? ["launchctl", ["kickstart", "-k", service]] : ["/bin/zsh", ["-c", 'sleep 1; exec "$0" start', join(root, "bin", "ward")]];
    spawn(command as string, args as string[], { detached: true, stdio: "ignore" }).unref();
    if (!agent) setTimeout(() => process.exit(0), 300);
  },
};

export class Updater {
  state?: UpdateState;
  private root: string;
  private changed: () => void;
  private steps: Steps;
  private running?: string; // the commit this server started from
  private timer?: NodeJS.Timeout;
  private checked = 0;
  private checking?: Promise<void>;
  private busy = false;

  constructor(root: string, changed: () => void, steps: Partial<Steps> = {}) {
    this.root = root;
    this.changed = changed;
    this.steps = { ...STEPS, ...steps };
  }

  async start() {
    this.running = await this.git("rev-parse", "HEAD").catch(() => undefined);
    this.timer = setInterval(() => void this.check(), EVERY);
    await this.check();
  }

  stop() {
    clearInterval(this.timer);
  }

  /** You came back to the window: look again, at most twice a minute. */
  look() {
    if (Date.now() - this.checked > 30_000) void this.check();
  }

  check(): Promise<void> {
    if (this.busy) return Promise.resolve();
    return (this.checking ??= this.read()
      .then((state) => this.set(state && { ...state, error: this.state?.error }))
      .catch(() => {}) // offline, or no git: keep what is known
      .finally(() => (this.checking = undefined)));
  }

  /** Starts the update. The steps go on after this returns; `state` follows them. */
  async update(): Promise<Promise<void>[]> {
    if (this.busy) throw new Error("Ward is updating now.");
    await this.check();
    if (!this.state || !this.state.changes.length) throw new Error("Ward is up to date.");
    if (this.state.blocked) throw new Error(this.state.blocked);
    this.busy = true;
    return [this.go()]; // in a list, so that awaiting this function does not wait for the steps
  }

  private async go() {
    const { root, steps } = this;
    const step = (text: string) => this.set({ ...this.state!, step: text, error: undefined });
    const old = await this.git("rev-parse", "HEAD");
    let packages = false;
    try {
      step("Getting the new version…");
      await this.git("merge", "--ff-only", "--quiet", "origin/main");
      const commit = await this.git("rev-parse", "HEAD");
      const files = (await this.git("diff", "--name-only", this.running!, commit)).split("\n");
      packages = files.includes(LOCK);
      if (packages) {
        step("Installing packages…");
        await steps.install(root);
      }
      step("Building…");
      await steps.build(root, commit);
      // The app is only the window: Ward works with the old one, so a failure here stops nothing.
      if (this.state?.app) await steps.app(root).catch((e: Error) => console.warn(`[ward] Ward.app was not updated: ${e.message}`));
      step("Restarting…");
      await steps.restart(root);
    } catch (error) {
      const e = error as Error & { stderr?: string };
      const at = (this.state?.step ?? "Starting").replace("…", "");
      console.warn(`[ward] the update failed at "${at}": ${e.stderr?.trim() || e.message}`);
      await this.git("reset", "--keep", old).catch(() => {});
      if (packages) await steps.install(root).catch(() => {});
      this.busy = false;
      this.set({ ...this.state!, step: undefined, error: `It stopped at “${at}”. The log, ~/Library/Logs/ward.log, says why.` });
    }
  }

  private async read(): Promise<UpdateState | undefined> {
    this.checked = Date.now();
    const { git, running } = this;
    if (!running || (await git("branch", "--show-current")) !== "main") return undefined;
    await git("fetch", "--quiet", "origin", "main");
    const log = await git("log", "--first-parent", "--format=%s%x1f%b%x1e", `${running}..origin/main`);
    if (!log) return undefined;
    const titles = log.split("\x1e").map((r) => r.trim()).filter(Boolean).map(changeTitle);
    const [dirty, ahead, files] = await Promise.all([
      git("status", "--porcelain", "--untracked-files=no"),
      git("rev-list", "--count", "origin/main..HEAD"),
      git("diff", "--name-only", running, "origin/main"),
    ]);
    return {
      changes: titles.slice(0, SHOW),
      more: Math.max(0, titles.length - SHOW),
      app: this.steps.hasApp() && files.split("\n").some((f) => APP_FILES.includes(f)),
      blocked: dirty
        ? "Ward's folder has changes that are not committed. Commit them first."
        : ahead !== "0"
          ? "Ward's folder has commits that are not on GitHub. Push them first."
          : undefined,
    };
  }

  private set(state: UpdateState | undefined) {
    if (JSON.stringify(state) === JSON.stringify(this.state)) return;
    this.state = state;
    this.changed();
  }

  private git = async (...args: string[]) => {
    // Never ask for a password: nobody sees the question.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -oBatchMode=yes" };
    return (await run("git", args, { cwd: this.root, timeout: 60_000, env, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
  };
}

/** A merged pull request has its title in the body; other commits have it in the subject. */
export function changeTitle(record: string) {
  const [subject = "", body = ""] = record.split("\x1f");
  return (/^Merge pull request #/.test(subject) && body.trim().split("\n")[0]) || subject;
}
