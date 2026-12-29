// Lines added and removed, as git counts them. The window uses this file too, so it imports nothing from Node.

import type { FileChanges, Session } from "./types.ts";

export type LineCount = { added: number; removed: number };

/** The lines of one session: every file once, also those past the end of the list. */
export function linesOf(files: FileChanges): LineCount {
  const total = { added: files.moreLines?.added ?? 0, removed: files.moreLines?.removed ?? 0 };
  for (const f of files.edited) {
    if (f.copy) continue; // another worktree lists the same change
    total.added += f.added ?? 0;
    total.removed += f.removed ?? 0;
  }
  return total;
}

/**
 * The lines of all sessions. A file that two sessions changed counts once, with
 * the larger count. A session with no files that git can count gives the number
 * from Claude Code, which misses shell commands and subagents.
 */
export function totalLines(sessions: Pick<Session, "files" | "linesAdded" | "linesRemoved">[]): LineCount {
  const total = { added: 0, removed: 0 };
  const byPath = new Map<string, LineCount>();
  for (const s of sessions) {
    if (!s.files?.edited.some((f) => f.added !== undefined)) {
      total.added += s.linesAdded ?? 0;
      total.removed += s.linesRemoved ?? 0;
      continue;
    }
    total.added += s.files.moreLines?.added ?? 0;
    total.removed += s.files.moreLines?.removed ?? 0;
    for (const f of s.files.edited) {
      if (f.copy) continue;
      const had = byPath.get(f.path);
      byPath.set(f.path, { added: Math.max(had?.added ?? 0, f.added ?? 0), removed: Math.max(had?.removed ?? 0, f.removed ?? 0) });
    }
  }
  for (const { added, removed } of byPath.values()) {
    total.added += added;
    total.removed += removed;
  }
  return total;
}
