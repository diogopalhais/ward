// Notifications on this Mac. Ward compiles a small app for them the first time
// you turn them on: only an app can ask macOS for permission, show its own name
// and know which notification you clicked.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const SOURCE = fileURLToPath(new URL("./notify.swift", import.meta.url));
const ICON = fileURLToPath(new URL("../../phone/public/icon-512.png", import.meta.url));

const INFO = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.ward.notifier</string>
<key>CFBundleName</key><string>Ward</string>
<key>CFBundleExecutable</key><string>ward-notify</string>
<key>CFBundleIconFile</key><string>ward</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
`;

export class Notifier {
  private dir: string;
  private building?: Promise<string>;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** Asks macOS for permission. Waits for your answer, and throws with what to do when it is no. */
  async allow() {
    if ((await this.open(["allow"], 90_000)) !== "allowed") {
      throw new Error("macOS does not let Ward show notifications. Allow them in System Settings › Notifications › Ward, then try again.");
    }
  }

  async show(title: string, text: string, url: string) {
    const result = await this.open(["show", title, text, url], 90_000);
    if (result === "denied") throw new Error("macOS does not let Ward show notifications. Allow them in System Settings › Notifications › Ward.");
    if (result !== "shown") throw new Error("macOS did not show the notification.");
  }

  /** Runs the app and returns what it printed. It must start through `open`: started directly, macOS denies it. */
  private async open(args: string[], timeout: number) {
    const app = await (this.building ??= this.build().finally(() => (this.building = undefined)));
    const dir = await mkdtemp(join(tmpdir(), "ward-notify-"));
    try {
      const out = join(dir, "out");
      await writeFile(out, "");
      await run("open", ["-n", "-g", "-W", "--stdout", out, app, "--args", ...args], { timeout }).catch((e) => {
        throw new Error(e.killed ? "macOS waits for your answer: allow notifications from Ward, then try again." : `Ward's notification app did not start: ${e.stderr || e.message}`);
      });
      return (await readFile(out, "utf8")).trim();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The app, compiled again only when its source changed. */
  private async build() {
    const version = createHash("sha256").update(await readFile(SOURCE)).update(await readFile(ICON)).update(INFO).digest("hex");
    const app = join(this.dir, "Ward.app");
    const stamp = join(this.dir, "version");
    if ((await readFile(stamp, "utf8").catch(() => "")) === version) return app;
    // macOS shows an install dialog when swiftc is missing, so look for the tools first.
    await run("xcode-select", ["-p"]).catch(() => {
      throw new Error("Notifications need Apple's command line tools. Run xcode-select --install in a terminal, then try again.");
    });
    const next = join(this.dir, `next-${process.pid}`, "Ward.app");
    try {
      await mkdir(join(next, "Contents/MacOS"), { recursive: true });
      await mkdir(join(next, "Contents/Resources"), { recursive: true });
      await writeFile(join(next, "Contents/Info.plist"), INFO);
      await Promise.all([
        run("swiftc", ["-O", "-swift-version", "5", "-o", join(next, "Contents/MacOS/ward-notify"), SOURCE], { timeout: 120_000 }),
        run("sips", ["-s", "format", "icns", ICON, "--out", join(next, "Contents/Resources/ward.icns")], { timeout: 20_000 }),
      ]);
      await run("codesign", ["--force", "-s", "-", next], { timeout: 20_000 });
      await rm(app, { recursive: true, force: true });
      await rename(next, app);
      await writeFile(stamp, version);
    } finally {
      await rm(join(this.dir, `next-${process.pid}`), { recursive: true, force: true });
    }
    return app;
  }
}
