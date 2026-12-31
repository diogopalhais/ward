import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ensurePage } from "../core/page.ts";
import { changeTitle, Updater, type Steps } from "../core/update.ts";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "ward-update-"));
  const at = (name: string) => (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: join(dir, name), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  mkdirSync(join(dir, "origin"));
  const origin = at("origin");
  origin("init", "-q", "-b", "main");
  const commit = (file: string, text: string, message: string) => {
    writeFileSync(join(dir, "origin", file), text);
    origin("add", "-A");
    origin("commit", "-q", "-m", message);
  };
  commit("a.txt", "1", "First");
  execFileSync("git", ["clone", "-q", join(dir, "origin"), join(dir, "ward")], { stdio: "ignore" });
  const did: string[] = [];
  const steps: Steps = {
    install: async () => void did.push("install"),
    build: async () => void did.push("build"),
    app: async () => void did.push("app"),
    hasApp: () => true,
    restart: async () => void did.push("restart"),
  };
  return { root: join(dir, "ward"), ward: at("ward"), commit, did, steps };
}

async function started(root: string, steps: Steps) {
  const u = new Updater(root, () => {}, steps);
  await u.start();
  u.stop();
  return u;
}

test("nothing new: no update; a new commit: its title, then the steps in order", async () => {
  const { root, ward, commit, did, steps } = setup();
  const u = await started(root, steps);
  assert.equal(u.state, undefined);
  await assert.rejects(u.update(), /up to date/);
  commit("a.txt", "2", "Second");
  await u.check();
  assert.deepEqual(u.state, { changes: ["Second"], more: 0, app: false, blocked: undefined, error: undefined });
  await Promise.all(await u.update());
  assert.deepEqual(did, ["build", "restart"]);
  assert.equal(ward("log", "-1", "--format=%s"), "Second");
  assert.equal(u.state?.step, "Restarting…");
});

test("new packages are installed, and Ward.app is rebuilt when its code changed", async () => {
  const { root, commit, did, steps } = setup();
  const u = await started(root, steps);
  commit("pnpm-lock.yaml", "x", "Packages");
  mkdirSync(join(root, "../origin/scripts"));
  commit("scripts/install-app.sh", "x", "App");
  await Promise.all(await u.update());
  assert.deepEqual(did, ["install", "build", "app", "restart"]);
});

test("a build that fails puts the old version back and says why", async () => {
  const { root, ward, commit, did, steps } = setup();
  const u = await started(root, { ...steps, build: async () => Promise.reject(new Error("no build")) });
  commit("pnpm-lock.yaml", "x", "Broken");
  await Promise.all(await u.update());
  assert.equal(ward("log", "-1", "--format=%s"), "First");
  assert.equal(ward("status", "--porcelain"), "");
  assert.deepEqual(did, ["install", "install"]);
  assert.match(u.state?.error ?? "", /stopped at “Building”/);
  assert.equal(u.state?.step, undefined);
  assert.deepEqual(u.state?.changes, ["Broken"]); // you can try again
});

test("your own changes are never overwritten", async () => {
  const { root, ward, commit, did, steps } = setup();
  const u = await started(root, steps);
  commit("a.txt", "2", "Second");
  writeFileSync(join(root, "a.txt"), "mine");
  await assert.rejects(u.update(), /not committed/);
  ward("commit", "-qam", "Mine");
  await assert.rejects(u.update(), /not on GitHub/);
  ward("switch", "-q", "-c", "work");
  await u.check();
  assert.equal(u.state, undefined);
  assert.deepEqual(did, []);
  assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "mine");
});

test("code that was pulled by hand still needs the restart", async () => {
  const { root, ward, commit, did, steps } = setup();
  const u = await started(root, steps);
  commit("a.txt", "2", "Second");
  ward("pull", "-q", "--ff-only");
  await u.check();
  assert.deepEqual(u.state?.changes, ["Second"]);
  await Promise.all(await u.update());
  assert.deepEqual(did, ["build", "restart"]);
});

test("a merged pull request shows with its own title", () => {
  assert.equal(changeTitle("Merge pull request #17 from me/tabs\x1fTabs in their own row\n\nMore"), "Tabs in their own row");
  assert.equal(changeTitle("Fix it\x1fbody"), "Fix it");
});

test("the page is built once for each commit, and an old page survives a failed build", async () => {
  const { root, ward } = setup();
  let built = 0;
  const build = async (r: string, commit: string) => {
    built++;
    mkdirSync(join(r, "dist/app"), { recursive: true });
    writeFileSync(join(r, "dist/app/build.json"), JSON.stringify({ commit, at: 1 }));
  };
  writeFileSync(join(root, ".gitignore"), "dist\n");
  ward("add", "-A");
  ward("commit", "-qm", "Ignore");
  await ensurePage(root, build);
  await ensurePage(root, build);
  assert.equal(built, 1);
  writeFileSync(join(root, "a.txt"), "changed");
  await ensurePage(root, async () => Promise.reject(new Error("broken")));
  assert.ok(existsSync(join(root, "dist/app/build.json")));
  await ensurePage(root, build);
  assert.equal(built, 2);
});
