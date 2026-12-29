// The files of the phone page: Ward's own interface, built for the phone. It is
// built when a phone first asks for it, and again after its code changes.

import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

export interface PageFile {
  type: string;
  body: Buffer;
  br?: Buffer; // the same, compressed
}
export type Pages = Map<string, PageFile>; // by path, such as "/assets/index-x.js"

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

export class PhoneBuild {
  private root: string;
  private made?: Promise<Pages>;
  private last: Pages = new Map();

  constructor(root: string) {
    this.root = root;
  }

  /** A file changed: the next phone that opens the page gets a new build. */
  changed(path: string) {
    if (/^(src|core|phone)[/\\]/.test(relative(this.root, path))) this.made = undefined;
  }

  pages = (): Promise<Pages> => {
    this.made ??= this.build().catch((error: Error) => {
      this.made = undefined;
      console.warn(`[ward] the phone page did not build: ${error.message}`);
      if (this.last.size) return this.last; // the one before still works
      throw new Error("Ward could not build the phone page. Its log on your Mac says why.");
    });
    return this.made;
  };

  private async build(): Promise<Pages> {
    // Vite refuses a second build at the same time, such as the one a restart just started: wait for it.
    for (let tries = 1; ; tries++) {
      try {
        await this.vite();
        break;
      } catch (error) {
        if (tries === 8 || !/another Vite build/i.test((error as Error).message)) throw error;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    const dir = join(this.root, "dist/phone");
    // An open page may still ask for a part of the build before this one.
    const pages: Pages = new Map([...this.last].filter(([path]) => path.startsWith("/assets/")));
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      const type = TYPES[extname(entry.name)];
      if (!entry.isFile() || !type) continue;
      const file = join(entry.parentPath, entry.name);
      const path = `/${relative(dir, file).split(sep).join("/")}`;
      const body = await readFile(file);
      const br = /^text|json/.test(type) ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : undefined;
      pages.set(path === "/phone/index.html" ? "/" : path, { type, body, br });
    }
    if (!pages.has("/")) throw new Error("the build has no page");
    this.last = pages;
    return pages;
  }

  /** A process of its own: this one runs in development mode, and React would too. */
  private vite() {
    return new Promise<void>((resolve, reject) =>
      execFile(
        process.execPath,
        [join(this.root, "node_modules/vite/bin/vite.js"), "build", "--config", "vite.phone.config.ts", "--logLevel", "error"],
        { cwd: this.root, timeout: 60_000, env: { ...process.env, NODE_ENV: "production" } },
        (error, _out, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve()),
      ),
    );
  }
}
