// Opens an ended agent again: `claude --resume <id>` in a new iTerm tab, in the
// folder it started in. Claude Code looks for a conversation only in the
// folder's own list, so another folder would not find it.

import { open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { runInTab, tail } from "./launch.ts";

const PROJECTS = join(homedir(), ".claude", "projects");
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PART = 1024 * 1024;

/** The name Claude Code gives a folder's list of conversations. */
export const listName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

/** The folder in a transcript whose list it is in: an agent can move to other folders later. */
export function startFolder(text: string, list: string): string | undefined {
  for (const line of text.split("\n")) {
    if (!line.includes('"cwd"')) continue;
    try {
      const { cwd } = JSON.parse(line);
      if (typeof cwd === "string" && listName(cwd) === list) return cwd;
    } catch {
      // a cut line
    }
  }
  return undefined;
}

async function head(path: string, bytes: number) {
  const file = await open(path, "r");
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(bytes), 0, bytes, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

export async function resume(id: string, { projects = PROJECTS, run = runInTab } = {}) {
  if (!ID.test(id)) throw new Error("This agent cannot be resumed.");
  for (const list of await readdir(projects).catch(() => [])) {
    const path = join(projects, list, `${id}.jsonl`);
    const start = await head(path, PART).catch(() => undefined);
    if (start === undefined) continue;
    const cwd = startFolder(start, list) ?? startFolder(await tail(path, PART), list);
    if (cwd) return run(cwd, `claude --resume ${id}`);
  }
  throw new Error("Claude Code no longer has this conversation.");
}
