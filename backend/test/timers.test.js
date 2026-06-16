import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createTimer, getTimer, listTimers } from "../src/timers.js";
import { pauseTimer, resumeTimer, resetTimer, deleteTimer } from "../src/timers.js";

function freshDb() { return openDb(":memory:"); }

test("createTimer sets end_ts = now + duration and running state", () => {
  const db = freshDb();
  const t = createTimer(db, {
    operatorId: "op1", ticketUrl: "http://x/1", ticketLabel: "T1", durationSec: 600
  }, 1000);
  assert.equal(t.operator_id, "op1");
  assert.equal(t.duration_sec, 600);
  assert.equal(t.end_ts, 1600);
  assert.equal(t.state, "running");
  assert.equal(t.paused_remaining_sec, null);
  assert.equal(t.created_ts, 1000);
});

test("listTimers returns only the operator's timers, ordered by created_ts", () => {
  const db = freshDb();
  createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 60 }, 100);
  createTimer(db, { operatorId: "op2", ticketUrl: "u", ticketLabel: "b", durationSec: 60 }, 200);
  createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "c", durationSec: 60 }, 300);
  const list = listTimers(db, "op1");
  assert.equal(list.length, 2);
  assert.deepEqual(list.map(t => t.ticket_label), ["a", "c"]);
});

test("pauseTimer freezes remaining and clears end_ts", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  const paused = pauseTimer(db, t.id, 1100); // 100s elapsed -> 500 remaining
  assert.equal(paused.state, "paused");
  assert.equal(paused.paused_remaining_sec, 500);
  assert.equal(paused.end_ts, null);
});

test("pauseTimer is idempotent", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  pauseTimer(db, t.id, 1100);
  const again = pauseTimer(db, t.id, 1200);
  assert.equal(again.paused_remaining_sec, 500); // unchanged
});

test("resumeTimer recomputes end_ts from frozen remaining", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  pauseTimer(db, t.id, 1100); // 500 remaining
  const resumed = resumeTimer(db, t.id, 5000);
  assert.equal(resumed.state, "running");
  assert.equal(resumed.end_ts, 5500);
  assert.equal(resumed.paused_remaining_sec, null);
});

test("resetTimer restarts from original duration", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  pauseTimer(db, t.id, 1100);
  const reset = resetTimer(db, t.id, 9000);
  assert.equal(reset.state, "running");
  assert.equal(reset.end_ts, 9600);
  assert.equal(reset.paused_remaining_sec, null);
});

test("deleteTimer removes row and is idempotent", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  assert.equal(deleteTimer(db, t.id), true);
  assert.equal(getTimer(db, t.id), undefined);
  assert.equal(deleteTimer(db, t.id), true); // idempotent
});

test("mutators return null for missing id", () => {
  const db = freshDb();
  assert.equal(pauseTimer(db, 999, 1), null);
  assert.equal(resumeTimer(db, 999, 1), null);
  assert.equal(resetTimer(db, 999, 1), null);
});
