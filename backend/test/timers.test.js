import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { createTimer, getTimer, listTimers } from "../src/timers.js";
import { pauseTimer, resumeTimer, resetTimer, deleteTimer } from "../src/timers.js";
import { logEvent, scanExpired, reportRows, ticketIdFromUrl } from "../src/timers.js";
import { extendTimer, ackTimer } from "../src/timers.js";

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

test("ticketIdFromUrl extracts id", () => {
  assert.equal(ticketIdFromUrl("https://x/ru/ticket/175228/foo"), "175228");
  assert.equal(ticketIdFromUrl("https://x/ru/ticket/list"), "");
  assert.equal(ticketIdFromUrl(""), "");
});

test("scanExpired logs expired once and sets flag", () => {
  const db = freshDb();
  createTimer(db, { operatorId: "1", ticketUrl: "https://x/ru/ticket/5/a", ticketLabel: "a", durationSec: 100 }, 1000); // end_ts=1100
  assert.equal(scanExpired(db, 1050), 0); // ещё не истёк
  assert.equal(scanExpired(db, 1200), 1); // истёк -> 1 событие
  assert.equal(scanExpired(db, 1300), 0); // повторно не дублирует
  const ev = db.prepare("SELECT type, ticket_id FROM events").all();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, "expired");
  assert.equal(ev[0].ticket_id, "5");
});

test("resetTimer clears expired_logged so it can expire again", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "1", ticketUrl: "u", ticketLabel: "a", durationSec: 100 }, 1000);
  scanExpired(db, 1200);
  resetTimer(db, t.id, 5000); // end_ts=5100, flag сброшен
  assert.equal(scanExpired(db, 5200), 1);
});

test("reportRows aggregates per operator and keeps latest non-empty name", () => {
  const db = freshDb();
  logEvent(db, { operatorId: "1", operatorName: "", ticketId: "5", type: "created" }, 100);
  logEvent(db, { operatorId: "1", operatorName: "Игорь", ticketId: "6", type: "created" }, 200);
  logEvent(db, { operatorId: "1", operatorName: "", ticketId: "5", type: "expired" }, 300);
  logEvent(db, { operatorId: "2", operatorName: "Аня", ticketId: "7", type: "created" }, 150);
  logEvent(db, { operatorId: "2", operatorName: "Аня", ticketId: "7", type: "in_time" }, 160);
  logEvent(db, { operatorId: "9", operatorName: "", ticketId: "8", type: "created" }, 120); // без имени — исключается

  const all = reportRows(db, 0);
  assert.equal(all.length, 2); // op9 без имени не попадает в отчёт
  assert.ok(!all.find((r) => r.operator_id === "9"));
  const op1 = all.find((r) => r.operator_id === "1");
  assert.equal(op1.created, 2);
  assert.equal(op1.expired, 1);
  assert.equal(op1.in_time, 0);
  assert.equal(op1.operator_name, "Игорь");
  const op2 = all.find((r) => r.operator_id === "2");
  assert.equal(op2.created, 1);
  assert.equal(op2.in_time, 1);

  // фильтр периода: since=160 отсекает события с ts<160.
  // op1 created на ts=100 и 200 → остаётся одно (200); expired ts=300 остаётся.
  const recent = reportRows(db, 160);
  const r1 = recent.find((r) => r.operator_id === "1");
  assert.equal(r1.created, 1);
  assert.equal(r1.expired, 1);
});

test("extendTimer: running adds to end_ts, keeps duration_sec", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  const ext = extendTimer(db, t.id, 300, 1100); // end_ts 1600 -> 1900
  assert.equal(ext.end_ts, 1900);
  assert.equal(ext.duration_sec, 600);
  assert.equal(ext.state, "running");
});

test("extendTimer: overdue extends from now, not from old end_ts", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  const ext = extendTimer(db, t.id, 300, 2000); // end_ts 1600 в прошлом -> 2000+300
  assert.equal(ext.end_ts, 2300);
});

test("extendTimer: paused adds to frozen remaining, stays paused", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  pauseTimer(db, t.id, 1100); // 500 remaining
  const ext = extendTimer(db, t.id, 300, 5000);
  assert.equal(ext.state, "paused");
  assert.equal(ext.paused_remaining_sec, 800);
  assert.equal(ext.end_ts, null);
});

test("extendTimer resets acked and expired_logged (like reset)", () => {
  const db = freshDb();
  const t = createTimer(db, { operatorId: "op1", ticketUrl: "u", ticketLabel: "a", durationSec: 600 }, 1000);
  scanExpired(db, 2000);  // expired_logged=1
  ackTimer(db, t.id);     // acked=1
  const ext = extendTimer(db, t.id, 300, 2000);
  assert.equal(ext.acked, 0);
  assert.equal(ext.expired_logged, 0);
});

test("extendTimer returns null for missing id", () => {
  const db = freshDb();
  assert.equal(extendTimer(db, 999, 300, 1000), null);
});
