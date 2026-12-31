// Holds an answer for a few seconds before it goes to the terminal, so you can
// undo it: a key pressed in a terminal cannot be taken back. The server holds
// it, not the page, so every open window shows the same answer and can undo it.
//
// Held answers live in memory only. When the server stops, they are gone: an
// answer sent late could reach another prompt.

import type { Menu, Outgoing, Session } from "./types.ts";

export const HOLD_MS = 5000;

export class Outbox {
  private entries = new Map<string, { out: Outgoing; send: () => Promise<void>; timer?: NodeJS.Timeout }>();
  private count = 0;
  private changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
  }

  /** The answer on its way to this session, or one that could not be sent. */
  get(key: string): Outgoing | undefined {
    return this.entries.get(key)?.out;
  }

  /** True while an answer is held or being sent: nothing else may type into the session then. */
  busy(key: string) {
    const state = this.get(key)?.state;
    return state === "held" || state === "sending";
  }

  hold(key: string, kind: Outgoing["kind"], text: string, send: () => Promise<void>, now = Date.now()) {
    if (this.busy(key)) throw new Error("An answer is already on its way. Undo it first.");
    const id = `${now}-${++this.count}`;
    const timer = setTimeout(() => void this.go(key, id), HOLD_MS);
    this.entries.set(key, { out: { id, kind, text, state: "held", until: now + HOLD_MS }, send, timer });
    this.changed();
  }

  /** Takes a held answer back, or clears one that failed. */
  undo(key: string, id: string) {
    const entry = this.entries.get(key);
    if (entry?.out.id !== id || entry.out.state === "sending") throw new Error("It is too late to undo: the answer was sent.");
    this.drop(key);
  }

  /** Sends a held answer without waiting for the rest of the hold. */
  async sendNow(key: string, id: string) {
    const entry = this.entries.get(key);
    if (entry?.out.id !== id || entry.out.state !== "held") throw new Error("There is no answer to send.");
    await this.go(key, id);
  }

  /** Forgets this session's answer, whatever its state. */
  drop(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.entries.delete(key);
    this.changed();
  }

  /** Forgets every answer without sending it. */
  clear() {
    for (const { timer } of this.entries.values()) clearTimeout(timer);
    this.entries.clear();
  }

  private async go(key: string, id: string) {
    const entry = this.entries.get(key);
    if (entry?.out.id !== id || entry.out.state !== "held") return;
    clearTimeout(entry.timer);
    entry.out = { ...entry.out, state: "sending" };
    this.changed();
    try {
      await entry.send();
      if (this.entries.get(key) === entry) this.entries.delete(key);
    } catch (error) {
      entry.out = { ...entry.out, state: "failed", error: error instanceof Error ? error.message : String(error) };
    }
    this.changed();
  }
}

/**
 * Names the prompt you see. An answer carries it, and Ward sends the answer only
 * while the same prompt is open: most prompts have a "Yes", so the option's
 * label alone does not say which prompt it answers.
 */
export function promptId(s: Pick<Session, "waiting" | "menu">): string {
  const { waiting: w, menu: m } = s;
  return JSON.stringify([w?.kind, w?.text, w?.since, m?.question, m?.options.map((o) => [o.label, o.detail])]);
}

/** Names the reply of Claude that you answer: a new one makes an old "yes" wrong. */
export function turnId(s: Pick<Session, "sessionId" | "outcomeAt">): string {
  return JSON.stringify([s.sessionId, s.outcomeAt]);
}

/** Where your own words can go in an open prompt: a question's "Type something else", or the No of a permission. */
export function typeAt(m: Pick<Menu, "options" | "amend">): number | undefined {
  const i = m.options.findIndex((o) => /^type something/i.test(o.label) || (m.amend && /^no$/i.test(o.label)));
  return i < 0 ? undefined : i;
}

/** An option that is a text field in the terminal: picking it alone answers nothing. */
export const isFreeText = (label: string) => /^(type something|chat about this|other\b)/i.test(label);
