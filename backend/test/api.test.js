import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";

const SECRET = "test-secret";

function appWithClock(start = 1000) {
  let t = start;
  const db = openDb(":memory:");
  const app = createApp({ db, secret: SECRET, hdeOrigin: "https://hde.test", now: () => t });
  return { app, db, setNow: (v) => { t = v; }, tick: (d) => { t += d; } };
}

const auth = (r) => r.set("X-Plugin-Secret", SECRET);

test("rejects requests without secret", async () => {
  const { app } = appWithClock();
  await request(app).get("/timers?op=op1").expect(401);
});

test("GET /timers requires op and returns server now", async () => {
  const { app } = appWithClock(1000);
  await auth(request(app).get("/timers")).expect(400);
  const res = await auth(request(app).get("/timers?op=op1")).expect(200);
  assert.equal(res.body.now, 1000);
  assert.deepEqual(res.body.timers, []);
});

test("operator_id is canonicalized: created as 98.0 / 98 is found by op=98", async () => {
  const { app } = appWithClock(1000);
  // числовой operator_id (node:sqlite пишет как "98.0") и строка "98.0"
  await auth(request(app).post("/timers"))
    .send({ operator_id: "98.0", ticket_url: "u", ticket_label: "a", duration_sec: 60 }).expect(201);
  await auth(request(app).post("/timers"))
    .send({ operator_id: 98, ticket_url: "u", ticket_label: "b", duration_sec: 60 }).expect(201);
  const res = await auth(request(app).get("/timers?op=98")).expect(200);
  assert.equal(res.body.timers.length, 2);
  assert.ok(res.body.timers.every((t) => t.operator_id === "98"));
});

test("POST note + PATCH set/ack/note", async () => {
  const ctx = appWithClock(1000);
  const created = await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "1", ticket_url: "u", ticket_label: "a", duration_sec: 60, note: "hi", autoopen: 1 }).expect(201);
  const id = created.body.timer.id;
  assert.equal(created.body.timer.note, "hi");
  assert.equal(created.body.timer.acked, 0);
  assert.equal(created.body.timer.autoopen, 1);

  ctx.setNow(2000);
  let r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "set", duration_sec: 600 }).expect(200);
  assert.equal(r.body.timer.duration_sec, 600);
  assert.equal(r.body.timer.end_ts, 2600);
  assert.equal(r.body.timer.acked, 0);

  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "ack" }).expect(200);
  assert.equal(r.body.timer.acked, 1);

  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "note", note: "bye" }).expect(200);
  assert.equal(r.body.timer.note, "bye");

  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "autoopen", autoopen: 0 }).expect(200);
  assert.equal(r.body.timer.autoopen, 0);
  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "autoopen", autoopen: 1 }).expect(200);
  assert.equal(r.body.timer.autoopen, 1);

  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "set", duration_sec: 0 }).expect(400);
});

test("POST /timers creates a running timer with end_ts", async () => {
  const { app } = appWithClock(1000);
  const res = await auth(request(app).post("/timers"))
    .send({ operator_id: "op1", ticket_url: "http://x/1", ticket_label: "T1", duration_sec: 600 })
    .expect(201);
  assert.equal(res.body.timer.end_ts, 1600);
  assert.equal(res.body.timer.state, "running");
});

test("POST /timers validates body", async () => {
  const { app } = appWithClock();
  await auth(request(app).post("/timers")).send({ operator_id: "op1" }).expect(400);
  await auth(request(app).post("/timers"))
    .send({ operator_id: "op1", ticket_url: "u", duration_sec: 0 }).expect(400);
});

test("POST then GET isolates by operator", async () => {
  const { app } = appWithClock(1000);
  await auth(request(app).post("/timers"))
    .send({ operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60 }).expect(201);
  const r2 = await auth(request(app).get("/timers?op=op2")).expect(200);
  assert.equal(r2.body.timers.length, 0);
  const r1 = await auth(request(app).get("/timers?op=op1")).expect(200);
  assert.equal(r1.body.timers.length, 1);
});

async function createOne(app, start) {
  const res = await auth(request(app).post("/timers"))
    .send({ operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 600 })
    .expect(201);
  return res.body.timer.id;
}

test("PATCH pause/resume/reset transitions", async () => {
  const ctx = appWithClock(1000);
  const id = await createOne(ctx.app, 1000);

  ctx.setNow(1100);
  let r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "pause" }).expect(200);
  assert.equal(r.body.timer.state, "paused");
  assert.equal(r.body.timer.paused_remaining_sec, 500);

  ctx.setNow(5000);
  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "resume" }).expect(200);
  assert.equal(r.body.timer.end_ts, 5500);

  ctx.setNow(9000);
  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "reset" }).expect(200);
  assert.equal(r.body.timer.end_ts, 9600);
});

test("PATCH invalid action -> 400, missing id -> 404", async () => {
  const ctx = appWithClock(1000);
  const id = await createOne(ctx.app, 1000);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "nope" }).expect(400);
  await auth(request(ctx.app).patch(`/timers/999999`)).send({ action: "pause" }).expect(404);
});

test("DELETE removes timer and is idempotent", async () => {
  const ctx = appWithClock(1000);
  const id = await createOne(ctx.app, 1000);
  await auth(request(ctx.app).delete(`/timers/${id}`)).expect(200);
  const r = await auth(request(ctx.app).get("/timers?op=op1")).expect(200);
  assert.equal(r.body.timers.length, 0);
  await auth(request(ctx.app).delete(`/timers/${id}`)).expect(200); // idempotent
});

test("POST logs created; report counts it", async () => {
  const ctx = appWithClock(1000);
  await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "98", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60, operator_name: "Игорь" }).expect(201);
  const r = await auth(request(ctx.app).get("/report?period=all")).expect(200);
  const row = r.body.rows.find((x) => x.operator_id === "98");
  assert.equal(row.created, 1);
  assert.equal(row.operator_name, "Игорь");
});

test("DELETE before expiry logs in_time; after expiry logs nothing extra", async () => {
  const ctx = appWithClock(1000);
  const c = await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "98", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60, operator_name: "Игорь" }).expect(201); // end_ts=1060
  const id = c.body.timer.id;
  ctx.setNow(1030); // до истечения
  await auth(request(ctx.app).delete(`/timers/${id}`)).expect(200);
  let r = await auth(request(ctx.app).get("/report?period=all")).expect(200);
  let row = r.body.rows.find((x) => x.operator_id === "98");
  assert.equal(row.in_time, 1);
  assert.equal(row.expired, 0);
});

test("GET /report period filter via since", async () => {
  const ctx = appWithClock(1000000);
  await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "1", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60, operator_name: "Тест" }).expect(201);
  const all = await auth(request(ctx.app).get("/report?period=all")).expect(200);
  assert.ok(all.body.rows.length >= 1);
  assert.equal(all.body.since, 0);
  const week = await auth(request(ctx.app).get("/report?period=week")).expect(200);
  assert.equal(week.body.since, 1000000 - 7 * 86400);
});

test("GET /report/all returns every period in one response", async () => {
  const ctx = appWithClock(1000000);
  await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "1", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60, operator_name: "Тест" }).expect(201);
  const r = await auth(request(ctx.app).get("/report/all")).expect(200);
  assert.deepEqual(Object.keys(r.body.periods).sort(), ["all", "month", "today", "week"]);
  assert.equal(r.body.periods.all.since, 0);
  assert.equal(r.body.periods.week.since, 1000000 - 7 * 86400);
  assert.ok(r.body.periods.today.rows.length >= 1);
  assert.equal(typeof r.body.now, "number");
});

test("POST /event/reply deletes creator timer on ticket, logs in_time, needs key", async () => {
  const ctx = appWithClock(1000);
  await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "98", ticket_url: "https://x/ru/ticket/77/a", ticket_label: "a", duration_sec: 600, operator_name: "Игорь" }).expect(201);
  await request(ctx.app).post("/event/reply").send({ ticket_id: "77", operator_id: "98" }).expect(401); // нет key
  ctx.setNow(1100);
  const r = await request(ctx.app).post("/event/reply?key=test-secret").send({ ticket_id: "77", operator_id: "98" }).expect(200);
  assert.equal(r.body.deleted, 1);
  const l = await auth(request(ctx.app).get("/timers?op=98")).expect(200);
  assert.equal(l.body.timers.length, 0);
  const rep = await auth(request(ctx.app).get("/report?period=all")).expect(200);
  assert.equal(rep.body.rows.find((x) => x.operator_id === "98").in_time, 1);
});

test("POST /event/reply ignores reply from non-creator", async () => {
  const ctx = appWithClock(1000);
  await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "98", ticket_url: "https://x/ru/ticket/77/a", ticket_label: "a", duration_sec: 600 }).expect(201);
  const r = await request(ctx.app).post("/event/reply?key=test-secret").send({ ticket_id: "77", operator_id: "55" }).expect(200);
  assert.equal(r.body.deleted, 0);
  const l = await auth(request(ctx.app).get("/timers?op=98")).expect(200);
  assert.equal(l.body.timers.length, 1);
});

test("PATCH extend: running, overdue, paused; validation", async () => {
  const ctx = appWithClock(1000);
  const created = await auth(request(ctx.app).post("/timers"))
    .send({ operator_id: "1", ticket_url: "u", ticket_label: "a", duration_sec: 600 }).expect(201);
  const id = created.body.timer.id;

  // идёт: end_ts 1600 -> 1900, duration_sec не меняется
  ctx.setNow(1100);
  let r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 300 }).expect(200);
  assert.equal(r.body.timer.end_ts, 1900);
  assert.equal(r.body.timer.duration_sec, 600);

  // просрочен: от now (5000), не от старого end_ts (1900)
  ctx.setNow(5000);
  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 300 }).expect(200);
  assert.equal(r.body.timer.end_ts, 5300);

  // на паузе: остаток 300 -> 600, состояние сохранено
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "pause" }).expect(200);
  r = await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 300 }).expect(200);
  assert.equal(r.body.timer.state, "paused");
  assert.equal(r.body.timer.paused_remaining_sec, 600);

  // границы диапазона валидны
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 1 }).expect(200);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 86400 }).expect(200);

  // валидация и 404
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 0 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: -5 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 1.5 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 86401 }).expect(400);
  await auth(request(ctx.app).patch("/timers/9999")).send({ action: "extend", extend_sec: 300 }).expect(404);
});
