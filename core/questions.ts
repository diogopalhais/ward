// Questions that can wait. Claude asks one with the report tool, says what it
// assumes, and continues. You answer when you like, and Ward gives the answer
// to the session the next time it is idle. The questions themselves come from
// the transcript (core/reports.ts); this file keeps what you did with each.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Question, Report } from "./types.ts";

interface Saved {
  state: "open" | "queued" | "done"; // open: you took the answer back; done: sent, copied or dismissed
  text?: string; // your answer
}

const KEEP = 500; // questions remembered

export class QuestionStore {
  private saved = new Map<string, Saved>();
  private writing: Promise<void> = Promise.resolve();
  private path?: string;

  constructor(path?: string) {
    this.path = path;
  }

  async load() {
    if (!this.path) return;
    try {
      this.saved = new Map(Object.entries(JSON.parse(await readFile(this.path, "utf8"))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[ward] could not read the answered questions", error);
    }
  }

  set(id: string, value: Saved) {
    this.saved.delete(id); // goes to the end: the oldest are dropped first
    this.saved.set(id, value);
    for (const old of this.saved.keys()) {
      if (this.saved.size <= KEEP) break;
      this.saved.delete(old);
    }
    const { path } = this;
    if (!path) return;
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.${process.pid}`, JSON.stringify(Object.fromEntries(this.saved), null, 2), { mode: 0o600 });
      await rename(`${path}.${process.pid}`, path);
    }).catch((error) => console.warn("[ward] could not save the answered questions", error));
  }

  /** The questions in these reports that still need something, oldest first. */
  open(reports: Report[]): Question[] {
    return reports
      .filter((r) => r.kind === "question")
      .map((r) => ({ r, saved: this.saved.get(r.id) }))
      .filter(({ saved }) => saved?.state !== "done")
      .map(({ r, saved }) => ({ id: r.id, title: r.title, detail: r.detail, choices: r.choices, time: r.time, queued: saved?.state === "queued", answer: saved?.text }))
      .sort((a, b) => a.time - b.time);
  }
}

/** The message that gives Claude the answers. It quotes each question: Claude asked it some time ago. */
export function answerMessage(questions: Pick<Question, "title" | "answer">[]) {
  return [
    questions.length === 1 ? "My answer to a question you left for later:" : "My answers to questions you left for later:",
    ...questions.map((q) => `You asked: ${q.title}\nMy answer: ${q.answer}`),
    "Change your work where this differs from what you assumed. It answers nothing else that you asked me.",
  ].join("\n\n");
}
