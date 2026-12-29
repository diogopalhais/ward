// Which sessions need you. A prompt on the screen stops a session, and a reply
// that ends with a question does too, although Claude Code calls that "idle".
// The window uses this file too, so it imports nothing from Node.

import type { Session, SessionState } from "./types.ts";

/** The states you see: "asks" is an idle session whose last reply asks you something. */
export type ShownState = SessionState | "asks";

type State = Pick<Session, "state" | "asks">;
export const shownState = (s: State): ShownState => (s.state === "idle" && s.asks ? "asks" : s.state);
export const needsYou = (s: State) => s.state === "waiting" || shownState(s) === "asks";
/** What it asks, in Claude's words. */
export const askedText = (s: Pick<Session, "waiting" | "asks">) => s.waiting?.text ?? s.asks;
