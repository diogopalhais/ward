// The built page that the main server gives out. It is built from the code on
// disk when the server starts, unless this commit has one already. The page in
// use then changes only with an update or a restart, not with each file.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const DIR = "dist/app";
const stampOf = (root: string) => join(root, DIR, "build.json");

export interface Stamp {
  commit: string;
  at: number;
}

export const pageStamp = (root: string): Promise<Stamp | undefined> =>
  readFile(stampOf(root), "utf8").then((text) => JSON.parse(text) as Stamp, () => undefined);

/** Builds beside the page in use, then swaps the two: a build that fails changes nothing. */
export async function buildPage(root: string, commit: string) {
  const next = join(root, `${DIR}.next`);
  await run(
    process.execPath,
    [join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", next, "--emptyOutDir", "--logLevel", "error"],
    { cwd: root, timeout: 120_000, env: { ...process.env, NODE_ENV: "production" } },
  );
  await writeFile(join(next, "build.json"), JSON.stringify({ commit, at: Date.now() } satisfies Stamp));
  const old = join(root, `${DIR}.old`);
  await rm(old, { recursive: true, force: true });
  if (existsSync(join(root, DIR))) await rename(join(root, DIR), old);
  await rename(next, join(root, DIR));
  await rm(old, { recursive: true, force: true });
}

/** Makes sure there is a page for the code on disk. An older page is better than none. */
export async function ensurePage(root: string, build = buildPage) {
  const git = (...args: string[]) => run("git", args, { cwd: root, timeout: 10_000 }).then((r) => r.stdout.trim(), () => undefined);
  const [commit, changed, stamp] = await Promise.all([git("rev-parse", "HEAD"), git("status", "--porcelain"), pageStamp(root)]);
  if (commit && stamp?.commit === commit && changed === "") return;
  try {
    await build(root, changed === "" && commit ? commit : "local");
  } catch (error) {
    if (!stamp) throw error;
    console.warn(`[ward] the page did not build, so the one before stays: ${(error as { stderr?: string }).stderr?.trim() || (error as Error).message}`);
  }
}
