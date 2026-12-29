// Run: pnpm test. Checks that the totals and each session's Changes count the same lines.
import assert from "node:assert/strict";
import { test } from "node:test";
import { linesOf, totalLines } from "../core/lines.ts";
import type { FileChanges } from "../core/types.ts";

const file = (path: string, added?: number, removed?: number, copy?: boolean) => ({ path, label: path, uncommitted: false, outside: false, added, removed, copy });
const files = (edited: FileChanges["edited"], over: Partial<FileChanges> = {}): FileChanges => ({ edited, ...over });

test("one session: worktree copies count once, and files past the list count too", () => {
  assert.deepEqual(linesOf(files([file("/a", 10, 2), file("/w/a", 10, 2, true), file("/image")], { moreLines: { added: 5, removed: 1 } })), { added: 15, removed: 3 });
});

test("the total is the sum of the sessions, not Claude Code's own lower count", () => {
  const one = { files: files([file("/a", 4706, 1227)]), linesAdded: 40, linesRemoved: 0 };
  assert.deepEqual(totalLines([one]), linesOf(one.files));
  assert.deepEqual(totalLines([one, { files: files([file("/b", 1, 1)]) }]), { added: 4707, removed: 1228 });
});

test("a file that two sessions changed counts once", () => {
  assert.deepEqual(totalLines([{ files: files([file("/a", 10, 2)]) }, { files: files([file("/a", 7, 3)]) }]), { added: 10, removed: 3 });
});

test("without a count from git, Claude Code's number stands", () => {
  assert.deepEqual(totalLines([{ linesAdded: 14, linesRemoved: 1 }, { files: files([file("/notes")]), linesAdded: 3 }]), { added: 17, removed: 1 });
});
