import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { turnId } from "./outbox.ts";
import type { Session } from "./types.ts";

/** The questions you set aside with "Not now". Kept across restarts; the next reply is a new question. */
export class SetAside {
  private path: string;
  private turns: string[] = [];

  constructor(path: string) {
    this.path = path;
  }

  async load() {
    try {
      const saved: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (Array.isArray(saved)) this.turns = [...saved.filter((t): t is string => typeof t === "string"), ...this.turns];
    } catch {
      // nothing set aside yet
    }
  }

  has = (s: Pick<Session, "sessionId" | "outcomeAt">) => this.turns.includes(turnId(s));

  async add(turn: string) {
    if (this.turns.includes(turn)) return;
    this.turns = [...this.turns, turn].slice(-200);
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, JSON.stringify(this.turns));
  }
}
