// What the phone page gets: only what it shows. Paths, files, costs and the
// rest of the snapshot stay on the Mac.

import { isFreeText, promptId, turnId } from "../outbox.ts";
import type { Outgoing, Question, Session, SessionState, Snapshot } from "../types.ts";

export interface PhoneSession {
  key: string;
  title: string;
  project: string;
  state: SessionState;
  since: number;
  asks?: { kind: string; text: string };
  menu?: { question?: string; options: { index: number; label: string; detail?: string }[]; more: boolean }; // more: an option needs the Mac
  suggestion?: { text: string; title?: string; steps: string[] };
  said?: string; // the first sentence of Claude's last reply
  outgoing?: Outgoing;
  canReply: boolean;
  seen?: string; // names what the answer is for
}

export interface PhoneQuestion extends Question {
  key: string; // its session
  session: string;
  project: string;
}

export interface PhoneView {
  now: number;
  sessions: PhoneSession[];
  questions: PhoneQuestion[]; // those that can wait, oldest first
}

const canAct = (s: Session) => s.kind !== "bg" && (s.terminal === "iTerm" || s.terminal === "Rex");
const RANK: Partial<Record<SessionState, number>> = { waiting: 0, idle: 1, working: 2 };

export function phoneView(snap: Snapshot): PhoneView {
  const sessions = snap.sessions
    .filter((s) => s.state !== "ended")
    .map((s): PhoneSession => {
      const act = canAct(s);
      const waiting = s.state === "waiting";
      const idle = s.state === "idle";
      const menu = waiting && act ? s.menu : undefined;
      const proposal = typeof s.proposal === "object" ? s.proposal : undefined;
      return {
        key: s.key,
        title: s.title,
        project: s.projectName,
        state: s.state,
        since: s.stateSince,
        asks: waiting && s.waiting ? { kind: s.waiting.kind, text: s.waiting.text } : undefined,
        menu: menu && {
          question: menu.question,
          options: menu.options.flatMap((o, index) => (isFreeText(o.label) ? [] : [{ index, ...o }])),
          more: menu.options.some((o) => isFreeText(o.label)),
        },
        suggestion: idle && act && s.suggestion ? { text: s.suggestion, title: proposal?.title, steps: proposal?.steps ?? [] } : undefined,
        said: idle ? s.outcome : undefined,
        outgoing: s.outgoing,
        canReply: idle && act,
        seen: menu ? promptId(s) : idle ? turnId(s) : undefined,
      };
    })
    .sort((a, b) => (RANK[a.state] ?? 3) - (RANK[b.state] ?? 3) || a.since - b.since);
  const questions = snap.sessions
    .filter((s) => s.state !== "ended" && canAct(s))
    .flatMap((s) => (s.questions ?? []).map((q) => ({ ...q, key: s.key, session: s.title, project: s.projectName })))
    .sort((a, b) => a.time - b.time);
  return { now: snap.now, sessions, questions };
}
