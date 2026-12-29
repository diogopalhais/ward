// Run: pnpm test. Checks how a session is found, and which proposals ask for a second click.
import assert from "node:assert/strict";
import { test } from "node:test";
import { needsConfirm } from "../core/suggest.ts";
import { toProposal } from "../core/summarize.ts";
import type { Session } from "../core/types.ts";
import { findSessions } from "../src/find.ts";

const s = (key: string, title: string, over: Partial<Session> = {}) => ({ key, title, projectName: "site", state: "idle", stateSince: 0, ...over }) as Session;
const keys = (list: Session[]) => list.map((x) => x.key).join("");

test("a session is found by its title, project, branch or prompt, without accents, titles first", () => {
  const all = [s("a", "Fix the grid", { lastPrompt: "the résumé page" }), s("b", "Résumé export", { branch: "feat/pdf" }), s("c", "Other", { projectName: "ward" })];
  assert.equal(keys(findSessions(all, "resume")), "ba");
  assert.equal(keys(findSessions(all, "PDF export")), "b");
  assert.equal(keys(findSessions(all, "ward")), "c");
  assert.equal(keys(findSessions(all, "nothing")), "");
});

test("with no words, the sessions that need you come first and ended ones last", () => {
  const all = [s("a", "A", { state: "ended", stateSince: 9 }), s("b", "B", { stateSince: 1 }), s("c", "C", { stateSince: 5 }), s("d", "D", { asks: "Push?" })];
  assert.equal(keys(findSessions(all, " ")), "dcba");
});

test("what sends, publishes or deletes asks for a second click", () => {
  assert.ok(needsConfirm("Do you want me to send your data to the API?"));
  assert.ok(needsConfirm("Shall I go ahead?", { title: "Clean the bucket", steps: ["Deletes old files"] }));
  assert.ok(needsConfirm("Shall I go ahead?", { title: "Run it", steps: [], confirm: true }));
  assert.ok(!needsConfirm("Should I run the tests?", { title: "Run the tests", steps: [], confirm: false }));
  assert.ok(!needsConfirm("Should I set up Postgres locally?"));
});

test("the button's label is short, or left out", () => {
  const of = (action: unknown) => toProposal({ structured_output: { title: "t", steps: [], action, confirm: false } }).action;
  assert.equal(of("commit and push."), "Commit and push");
  assert.equal(of("Commit everything and then push it all"), undefined);
  assert.equal(of(undefined), undefined);
});
