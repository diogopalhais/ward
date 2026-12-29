// Decides when this Mac shows a notification: when a session needs you, and,
// if you want it, when one finishes a longer turn.

import { ALERT_AFTER_MS, alertText } from "../phone/alerts.ts";
import { needsYou } from "../needs.ts";
import { turnId } from "../outbox.ts";
import type { NotifyOn, Session } from "../types.ts";

/** A shorter turn ends while you still look at it. */
export const LONG_TURN_MS = 60_000;

export class MacAlerts {
  on: NotifyOn = { needsYou: false, finished: false };
  private timers = new Map<string, NodeJS.Timeout>();
  private find: (key: string) => Session | undefined;
  private show: (session: Session, title: string, text: string) => void;

  constructor(find: (key: string) => Session | undefined, show: (session: Session, title: string, text: string) => void) {
    this.find = find;
    this.show = show;
  }

  /** A session started to need you. An answer within 10 seconds needs no notification. */
  waiting({ key }: Session) {
    this.later(key, () => {
      const now = this.find(key);
      if (!this.on.needsYou || !now || !needsYou(now) || now.outgoing) return;
      const { title, body } = alertText(now, true);
      this.show(now, title, body);
    });
  }

  /** A turn ended after `worked` ms. A session that another one started reports to that one, not to you. */
  finished(session: Session, worked: number) {
    if (worked < LONG_TURN_MS || session.parentKey || needsYou(session)) return;
    const turn = turnId(session);
    this.later(session.key, () => {
      const now = this.find(session.key);
      if (!this.on.finished || now?.state !== "idle" || needsYou(now) || turnId(now) !== turn) return;
      this.show(now, `${now.projectName}: ${now.title}`.slice(0, 120), now.outcome ? `Finished. ${now.outcome}`.slice(0, 300) : "Finished");
    });
  }

  stop() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private later(key: string, then: () => void) {
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        then();
      }, ALERT_AFTER_MS),
    );
  }
}
