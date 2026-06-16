import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createTimer, getTimer, listTimers } from "../src/timers.js";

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
