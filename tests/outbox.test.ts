// Run: pnpm test. Checks the hold before an answer is sent, and which prompt an answer belongs to.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOLD_MS, Outbox, promptId, turnId } from "../core/outbox.ts";

const settle = () => new Promise<void>((r) => setImmediate(r));

function setup(send: () => Promise<void> = async () => {}) {
  let sent = 0;
  const box = new Outbox(() => {});
  box.hold("a", "choice", "Yes", async () => {
    sent++;
    await send();
  });
  return { box, sent: () => sent, id: box.get("a")!.id };
}

test("an answer is sent once, after the hold", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { box, sent } = setup();
  t.mock.timers.tick(HOLD_MS - 1);
  assert.equal(sent(), 0);
  assert.equal(box.busy("a"), true);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(sent(), 1);
  assert.equal(box.get("a"), undefined);
});

test("undo: the answer is never sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { box, sent, id } = setup();
  box.undo("a", id);
  t.mock.timers.tick(HOLD_MS * 2);
  await settle();
  assert.equal(sent(), 0);
  assert.equal(box.get("a"), undefined);
});

test("send now: sent once, not again when the hold would end", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { box, sent, id } = setup();
  await box.sendNow("a", id);
  t.mock.timers.tick(HOLD_MS * 2);
  await settle();
  assert.equal(sent(), 1);
  await assert.rejects(box.sendNow("a", id), /no answer/);
});

test("too late: an answer being sent cannot be undone, and an old id cannot undo a new answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let done!: () => void;
  const { box, id } = setup(() => new Promise((r) => (done = r)));
  const going = box.sendNow("a", id);
  assert.throws(() => box.undo("a", id), /too late/);
  done();
  await going;
  box.hold("a", "reply", "Next", async () => {});
  assert.throws(() => box.undo("a", id), /too late/);
  assert.equal(box.get("a")!.text, "Next");
  box.clear();
});

test("a second answer waits for the first; a failed one stays with its reason until cleared", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { box, id } = setup(async () => {
    throw new Error("The prompt changed. Look at it again.");
  });
  assert.throws(() => box.hold("a", "choice", "No", async () => {}), /already on its way/);
  await box.sendNow("a", id);
  assert.equal(box.get("a")!.state, "failed");
  assert.match(box.get("a")!.error!, /prompt changed/);
  assert.equal(box.busy("a"), false);
  box.undo("a", id);
  assert.equal(box.get("a"), undefined);
});

test("a server that stops sends nothing later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { box, sent } = setup();
  box.clear();
  t.mock.timers.tick(HOLD_MS * 2);
  await settle();
  assert.equal(sent(), 0);
});

test("two prompts with the same Yes are not the same prompt", () => {
  const menu = { question: "Do you want to proceed?", options: [{ label: "Yes" }, { label: "No" }], selected: 0 };
  const waiting = { kind: "permission" as const, text: "ls", since: 1 };
  const seen = promptId({ waiting, menu });
  assert.equal(promptId({ waiting: { ...waiting }, menu: { ...menu, selected: 1 } }), seen, "moving the cursor changes nothing");
  assert.notEqual(promptId({ waiting: { ...waiting, text: "rm -rf build" }, menu }), seen);
  assert.notEqual(promptId({ waiting: { ...waiting, since: 2 }, menu }), seen);
  assert.notEqual(promptId({ waiting, menu: { ...menu, question: "Allow this edit?" } }), seen);
  assert.notEqual(promptId({ waiting, menu: { ...menu, options: [{ label: "Yes" }, { label: "Yes, always" }, { label: "No" }] } }), seen);
});

test("a new reply, or /clear, makes an old Ok wrong", () => {
  const seen = turnId({ sessionId: "s", outcomeAt: 1 });
  assert.notEqual(turnId({ sessionId: "s", outcomeAt: 2 }), seen);
  assert.notEqual(turnId({ sessionId: "t", outcomeAt: 1 }), seen);
});
