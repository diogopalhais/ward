import assert from "node:assert/strict";
import { test } from "node:test";
import { capText, overCaps, passed, readCaps } from "../core/caps.ts";

const min = 60_000;
const at = (over: object) => ({ state: "working" as const, stateSince: 0, cost: 5, ...over });

test("an agent is over a limit from the moment it reaches it", () => {
  assert.equal(overCaps(at({}), {}, 999 * min), undefined);
  assert.equal(overCaps(at({}), { cost: 5.01, minutes: 60 }, 59 * min), undefined);
  assert.deepEqual(overCaps(at({}), { cost: 5, minutes: 60 }, 60 * min), { cost: 5, minutes: 60 });
  assert.equal(overCaps(at({ cost: undefined }), { cost: 1 }, 0), undefined);
});

test("only work counts as time, and cost stays over when the agent is idle", () => {
  assert.deepEqual(overCaps(at({ state: "idle" }), { cost: 5, minutes: 60 }, 600 * min), { cost: 5 });
});

test("each limit warns once", () => {
  assert.deepEqual(passed(undefined, { cost: 5 }), ["cost"]);
  assert.deepEqual(passed({ cost: 5 }, { cost: 5, minutes: 60 }), ["minutes"]);
  assert.deepEqual(passed({ cost: 5 }, { cost: 5 }), []);
  assert.deepEqual(passed({ cost: 5 }, undefined), []);
});

test("limits are read strictly, and named in words", () => {
  assert.deepEqual(readCaps({ cost: 20, minutes: null, other: 1 }), { cost: 20 });
  for (const bad of [{ cost: 0 }, { cost: "5" }, { minutes: 1.5 }, { minutes: 5000 }, { cost: NaN }]) assert.throws(() => readCaps(bad));
  assert.equal(capText("cost", { cost: 20 }), "passed $20");
  assert.equal(capText("minutes", { minutes: 1 }), "has worked for 1 minute without a stop");
});
