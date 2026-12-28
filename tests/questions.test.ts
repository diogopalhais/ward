// Run: pnpm test. Checks questions that can wait: how they are read, kept and answered.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { answerMessage, QuestionStore } from "../core/questions.ts";
import { Reports } from "../core/reports.ts";
import { inputFree, inputText } from "../core/screen.ts";

const ask = (id: string, input: object, s = 1) => ({
  type: "assistant",
  timestamp: new Date(Date.UTC(2026, 11, 18, 10, 0, s)).toISOString(),
  message: { content: [{ type: "tool_use", id, name: "mcp__ward__report", input: { type: "question", ...input } }] },
});

test("questions are read from the transcript, oldest first, with at most four real choices", () => {
  const r = new Reports();
  r.record(ask("a", { title: "Keep the old API?", detail: "I assume yes.", choices: ["Yes", " No ", "", 3, "c", "d", "e"] }, 1));
  r.record(ask("b", { title: "Which name?" }, 2));
  const open = new QuestionStore().open(r.list());
  assert.deepEqual(open.map((q) => [q.id, q.choices, q.queued]), [["a", ["Yes", "No", "c", "d"], false], ["b", undefined, false]]);
});

test("an answer waits, can be taken back as a draft, and a finished question stays gone after a restart", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "ward-q-")), "questions.json");
  const r = new Reports();
  r.record(ask("a", { title: "One?" }));
  r.record(ask("b", { title: "Two?" }, 2));
  const store = new QuestionStore(path);
  store.set("a", { state: "queued", text: "Yes" });
  assert.deepEqual(store.open(r.list()).map((q) => [q.id, q.queued, q.answer]), [["a", true, "Yes"], ["b", false, undefined]]);
  store.set("a", { state: "open", text: "Yes" });
  assert.deepEqual(store.open(r.list())[0], { id: "a", title: "One?", detail: undefined, choices: undefined, time: store.open(r.list())[0]!.time, queued: false, answer: "Yes" });
  store.set("a", { state: "done" });
  store.set("b", { state: "queued", text: "No" });
  await store["writing"];
  const again = new QuestionStore(path);
  await again.load();
  assert.deepEqual(again.open(r.list()).map((q) => [q.id, q.answer]), [["b", "No"]]);
});

test("the message quotes each question", () => {
  const one = answerMessage([{ title: "Keep the old API?", answer: "Yes" }]);
  assert.match(one, /^My answer to a question/);
  assert.match(one, /You asked: Keep the old API\?\nMy answer: Yes/);
  assert.match(answerMessage([{ title: "A", answer: "1" }, { title: "B", answer: "2" }]), /^My answers[\s\S]*You asked: A\nMy answer: 1\n\nYou asked: B\nMy answer: 2/);
});

const rule = "─".repeat(40);
const box = (text: string) => `Claude said something\n${rule}\n❯\u00a0${text}\n${rule}\n Opus · 12% context\n`;

test("the text in the input box is read, and a menu is not the input box", () => {
  assert.equal(inputText(box("")), "");
  assert.equal(inputText(box("half a mess")), "half a mess");
  assert.equal(inputText(box("\n  second line")), "second line");
  assert.equal(inputText(`${rule}\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n esc to cancel`), undefined);
  assert.equal(inputText("zsh $ "), undefined);
});

/** An input box: your text, and the grey suggestion that shows while it is empty. */
function input(text: string, suggestion = "", onSpace = (t: string) => t) {
  const state = { text, keys: 0 };
  const read = async () => box(state.text || suggestion);
  const type = async (key: string) => {
    state.keys++;
    state.text = key === " " ? onSpace(`${state.text} `) : state.text.slice(0, -1);
  };
  return { state, free: () => inputFree({ app: "iTerm", session: "x" }, read, type, 50) };
}

test("a grey suggestion is not your text; your draft is, and stays as it was", async () => {
  const empty = input("");
  assert.equal(await empty.free(), true);
  assert.equal(empty.state.keys, 0, "an empty box needs no test");
  const grey = input("", "run the tests");
  assert.equal(await grey.free(), true);
  assert.equal(grey.state.text, "");
  const draft = input("half a draft");
  assert.equal(await draft.free(), false);
  assert.equal(draft.state.text, "half a draft");
  const typing = input("half", "", () => "half a");
  assert.equal(await typing.free(), false);
  assert.equal(typing.state.text, "half a", "no backspace into what you type");
});

test("the tool accepts a question, and tells Claude to continue", () => {
  const bin = fileURLToPath(new URL("../bin/ward-mcp.mjs", import.meta.url));
  const call = (args: object) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report", arguments: args } });
  const out = execFileSync(process.execPath, [bin], { input: `${call({ type: "question", title: "Which name?", choices: ["a"] })}\n` }).toString();
  assert.match(JSON.parse(out).result.content[0].text, /^Asked\. Continue now/);
});
