// Run: pnpm test. Checks which sessions need you, and that "Not now" lasts until the next reply.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { needing, needsYou, shownState } from "../core/needs.ts";
import { turnId } from "../core/outbox.ts";
import { SetAside } from "../core/set-aside.ts";

test("a prompt and a closing question need you; a plain idle or working session does not", () => {
  assert.ok(needsYou({ state: "waiting" }));
  assert.ok(needsYou({ state: "idle", asks: "Push it?" }));
  assert.equal(shownState({ state: "idle", asks: "Push it?" }), "asks");
  assert.ok(!needsYou({ state: "idle" }));
  assert.ok(!needsYou({ state: "working", asks: "Push it?" }));
});

test("a question set aside stays so after a restart, until Claude's next reply", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ward-needs-")), "sub", "set-aside.json");
  const reply = { sessionId: "s", outcomeAt: 1 };
  await new SetAside(path).add(turnId(reply));
  const again = new SetAside(path);
  assert.ok(!again.has(reply));
  await again.load();
  assert.ok(again.has(reply));
  assert.ok(!again.has({ ...reply, outcomeAt: 2 }));
});

test("a prompt comes before a question, then the longest wait", () => {
  const list = [
    { key: "a", state: "idle", asks: "Push?", stateSince: 1 },
    { key: "b", state: "waiting", stateSince: 9 },
    { key: "c", state: "waiting", stateSince: 5 },
    { key: "d", state: "idle", stateSince: 0 },
  ] as const;
  assert.deepEqual(needing([...list]).map((s) => s.key), ["c", "b", "a"]);
});
