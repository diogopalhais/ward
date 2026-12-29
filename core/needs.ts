// Which sessions need you. A prompt on the screen stops a session, and a reply
// that ends with a question does too, although Claude Code calls that "idle".
// The window uses this file too, so it imports nothing from Node.

import type { Session, SessionState } from "./types.ts";

/** The states you see: "asks" is an idle session whose last reply asks you something. */
export type ShownState = SessionState | "asks";

type State = Pick<Session, "state" | "asks">;
export const shownState = (s: State): ShownState => (s.state === "idle" && s.asks ? "asks" : s.state);
export const needsYou = (s: State) => s.state === "waiting" || shownState(s) === "asks";
/** The sessions that need you, in the order to look at them: a prompt stops a session halfway, so those come first. Then the longest wait. */
export const needing = <T extends State & Pick<Session, "stateSince">>(sessions: T[]) =>
  sessions.filter(needsYou).sort((a, b) => Number(b.state === "waiting") - Number(a.state === "waiting") || a.stateSince - b.stateSince);
/** What it asks, in Claude's words. */
export const askedText = (s: Pick<Session, "waiting" | "asks">) => s.waiting?.text ?? s.asks;
