import { test } from "node:test";
import assert from "node:assert/strict";
import { nextPollDelay, backoffDelay, timersChanged, POLL_ACTIVE_MS, POLL_IDLE_MS, POLL_BACKOFF_MAX_MS } from "../src/poll.js";

test("hidden tab is never polled (B)", () => {
  assert.equal(nextPollDelay({ hidden: true, timerCount: 0 }), null);
  assert.equal(nextPollDelay({ hidden: true, timerCount: 5 }), null);
});

test("visible tab with timers uses active interval (A)", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 1 }), POLL_ACTIVE_MS);
  assert.equal(nextPollDelay({ hidden: false, timerCount: 9 }), POLL_ACTIVE_MS);
});

test("visible tab without timers uses idle interval (C)", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 0 }), POLL_IDLE_MS);
});

test("active interval is far below the old 2s poll", () => {
  assert.ok(POLL_ACTIVE_MS >= 20000, "active poll must be >= 20s");
  assert.ok(POLL_IDLE_MS >= POLL_ACTIVE_MS, "idle poll must be >= active");
});

test("custom active/idle overrides are honoured", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 2, active: 5000, idle: 30000 }), 5000);
  assert.equal(nextPollDelay({ hidden: false, timerCount: 0, active: 5000, idle: 30000 }), 30000);
});

test("backoffDelay: streak 0 = base, then doubles up to cap (D)", () => {
  assert.equal(backoffDelay(POLL_ACTIVE_MS, 0), POLL_ACTIVE_MS);      // 20s
  assert.equal(backoffDelay(POLL_ACTIVE_MS, 1), 40000);              // 40s
  assert.equal(backoffDelay(POLL_ACTIVE_MS, 2), 80000);             // 80s
  assert.equal(backoffDelay(POLL_ACTIVE_MS, 3), POLL_BACKOFF_MAX_MS); // 160s → cap 120s
  assert.equal(backoffDelay(POLL_ACTIVE_MS, 99), POLL_BACKOFF_MAX_MS); // не переполняется
});

test("backoffDelay: null base (hidden) stays null", () => {
  assert.equal(backoffDelay(null, 5), null);
});

test("backoffDelay: negative/garbage streak treated as 0", () => {
  assert.equal(backoffDelay(POLL_ACTIVE_MS, -3), POLL_ACTIVE_MS);
});

test("timersChanged: same list (order-independent) → false", () => {
  const a = [{ id: 1, state: "running", end_ts: 100 }, { id: 2, state: "paused", end_ts: 200 }];
  const b = [{ id: 2, state: "paused", end_ts: 200 }, { id: 1, state: "running", end_ts: 100 }];
  assert.equal(timersChanged(a, b), false);
});

test("timersChanged: add/remove/state/end_ts change → true", () => {
  const base = [{ id: 1, state: "running", end_ts: 100 }];
  assert.equal(timersChanged(base, []), true);                                        // removed
  assert.equal(timersChanged(base, [...base, { id: 2, state: "running" }]), true);    // added
  assert.equal(timersChanged(base, [{ id: 1, state: "paused", end_ts: 100 }]), true); // paused
  assert.equal(timersChanged(base, [{ id: 1, state: "running", end_ts: 999 }]), true);// extended
});
