import { test } from "node:test";
import assert from "node:assert/strict";
import { nextPollDelay, backoffDelay, timersChanged, pollThrottled, POLL_ACTIVE_MS, POLL_BACKOFF_MAX_MS, POLL_MIN_INTERVAL_MS } from "../src/poll.js";

test("pollThrottled: first poll (ts=0) is never throttled", () => {
  assert.equal(pollThrottled(0, 1_000_000), false);
});

test("pollThrottled: within min interval → skip network", () => {
  const now = 1_000_000;
  assert.equal(pollThrottled(now - 5000, now), true);           // 5s ago < 30s
  assert.equal(pollThrottled(now - (POLL_MIN_INTERVAL_MS - 1), now), true);
});

test("pollThrottled: past min interval → allow", () => {
  const now = 1_000_000;
  assert.equal(pollThrottled(now - POLL_MIN_INTERVAL_MS, now), false);
  assert.equal(pollThrottled(now - 60000, now), false);         // scheduled 45s poll passes
});

test("pollThrottled: custom min honoured", () => {
  assert.equal(pollThrottled(1000, 6000, 10000), true);  // 5s < 10s
  assert.equal(pollThrottled(1000, 12000, 10000), false); // 11s > 10s
});

test("hidden tab is never polled (B)", () => {
  assert.equal(nextPollDelay({ hidden: true, timerCount: 0 }), null);
  assert.equal(nextPollDelay({ hidden: true, timerCount: 5 }), null);
});

test("visible tab with timers uses active interval", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 1 }), POLL_ACTIVE_MS);
  assert.equal(nextPollDelay({ hidden: false, timerCount: 9 }), POLL_ACTIVE_MS);
});

test("no timers → polling fully stops (B-stop)", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 0 }), null);
});

test("active interval is far below the old 2s poll", () => {
  assert.ok(POLL_ACTIVE_MS >= 20000, "active poll must be >= 20s");
});

test("custom active override is honoured", () => {
  assert.equal(nextPollDelay({ hidden: false, timerCount: 2, active: 5000 }), 5000);
});

test("backoffDelay: streak 0 = base, then doubles up to cap (D)", () => {
  assert.equal(backoffDelay(10000, 0), 10000);   // база
  assert.equal(backoffDelay(10000, 1), 20000);   // ×2
  assert.equal(backoffDelay(10000, 2), 40000);   // ×4
  assert.equal(backoffDelay(10000, 3), 80000);   // ×8
  assert.equal(backoffDelay(10000, 4), POLL_BACKOFF_MAX_MS); // 160с → потолок 120с
  assert.equal(backoffDelay(10000, 99), POLL_BACKOFF_MAX_MS); // не переполняется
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
