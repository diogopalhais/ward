// Run: pnpm test. Checks when this Mac shows a notification.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LONG_TURN_MS, MacAlerts } from "../core/mac/alerts.ts";
import { ALERT_AFTER_MS } from "../core/phone/alerts.ts";
import type { Session } from "../core/types.ts";

const session = (over: Partial<Session> = {}) => ({ key: "a", sessionId: "s", projectName: "site", title: "Fix it", state: "idle", outcomeAt: 1, outcome: "It works.", ...over }) as Session;

test("a notification comes when a session still needs you, or finished a long turn, and only when you want it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now: Session | undefined;
  const shown: string[] = [];
  const alerts = new MacAlerts(() => now, (_s, title, text) => shown.push(`${title} | ${text}`));
  const after = (start: () => void, then: Session | undefined) => {
    shown.length = 0;
    start();
    now = then;
    t.mock.timers.tick(ALERT_AFTER_MS);
    return [...shown];
  };
  const asks = session({ asks: "Push it?" });
  const done = session();
  assert.deepEqual(after(() => alerts.waiting(asks), asks), [], "off");
  assert.deepEqual(after(() => alerts.finished(done, LONG_TURN_MS), done), [], "off");

  alerts.on = { needsYou: true, finished: true };
  assert.deepEqual(after(() => alerts.waiting(asks), asks), ["Agent “Fix it” needs you | site: Push it?"]);
  assert.deepEqual(after(() => alerts.waiting(asks), session({ state: "working" })), [], "answered in time");
  assert.deepEqual(after(() => alerts.waiting(asks), undefined), [], "the session is gone");
  assert.deepEqual(after(() => alerts.finished(done, LONG_TURN_MS), done), ["Agent “Fix it” finished | site: It works."]);
  assert.deepEqual(after(() => alerts.finished(done, LONG_TURN_MS - 1), done), [], "a short turn");
  assert.deepEqual(after(() => alerts.finished(done, LONG_TURN_MS), session({ outcomeAt: 2 })), [], "another turn ran since");
  assert.deepEqual(after(() => alerts.finished(session({ parentKey: "p" }), LONG_TURN_MS), done), [], "it reports to the session that started it");
});
