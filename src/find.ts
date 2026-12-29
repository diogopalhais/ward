// Finds sessions by what you remember of them. Pure, so it can be tested.

import { needsYou } from "../core/needs.ts";
import type { Session } from "../core/types.ts";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Sessions that hold every word, a match in the title first. With no words: the ones that need you, then the latest change first. */
export function findSessions(sessions: Session[], query: string): Session[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const rank = (s: Session) => {
    const title = plain(s.title);
    if (words.length) return words.every((w) => title.includes(w)) ? 0 : 1;
    return needsYou(s) ? 0 : s.state === "ended" ? 2 : 1;
  };
  const text = (s: Session) => plain([s.title, s.projectName, s.branch, ...(s.work ?? []).flatMap((w) => [w.name, w.branch]), s.lastPrompt, s.outcome].filter(Boolean).join("\n"));
  return sessions
    .filter((s) => !words.length || words.every((w) => text(s).includes(w)))
    .sort((a, b) => rank(a) - rank(b) || b.stateSince - a.stateSince);
}
