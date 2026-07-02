import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { createStats, classifyRequest, renderStatsHtml } from "../src/stats.js";

const SECRET = "test-secret";

test("classifyRequest maps method+path to category", () => {
  assert.equal(classifyRequest("GET", "/timers"), "list");
  assert.equal(classifyRequest("POST", "/timers"), "action");
  assert.equal(classifyRequest("PATCH", "/timers/5"), "action");
  assert.equal(classifyRequest("DELETE", "/timers/5"), "action");
  assert.equal(classifyRequest("GET", "/report"), "report");
  assert.equal(classifyRequest("GET", "/report/all"), "report");
  assert.equal(classifyRequest("POST", "/event/reply"), "webhook");
  assert.equal(classifyRequest("GET", "/whatever"), "other");
});

test("createStats: windows accumulate per-minute buckets", () => {
  let t = 60 * 60000; // произвольная минута эпохи (мс)
  const s = createStats(() => t);
  s.record("list"); s.record("list"); s.record("action");
  let snap = s.snapshot();
  assert.equal(snap.last_minute.total, 3);
  assert.equal(snap.last_minute.list, 2);
  assert.equal(snap.last_minute.action, 1);

  t += 60000;          // следующая минута
  s.record("list");
  snap = s.snapshot();
  assert.equal(snap.last_minute.total, 1);  // только текущая минута
  assert.equal(snap.last_hour.total, 4);    // всё ещё в пределах часа
  assert.equal(snap.last_24h.total, 4);
});

test("createStats: unknown kind falls into other", () => {
  let t = 60000;
  const s = createStats(() => t);
  s.record("bogus");
  assert.equal(s.snapshot().last_hour.other, 1);
});

test("createStats: buckets older than a day drop out of 24h window", () => {
  let t = 1000 * 60000;
  const s = createStats(() => t);
  s.record("list");
  t += 1441 * 60000; // спустя >24ч
  assert.equal(s.snapshot().last_24h.total, 0);
});

test("renderStatsHtml embeds numbers and self-refresh (no absolute url)", () => {
  const snap = { now: 0, last_minute: { total: 1, list: 1, action: 0, report: 0, webhook: 0, other: 0 },
    last_hour: { total: 5, list: 5, action: 0, report: 0, webhook: 0, other: 0 },
    last_24h: { total: 9, list: 9, action: 0, report: 0, webhook: 0, other: 0 }, avg_per_hour_24h: 7 };
  const html = renderStatsHtml(snap);
  assert.match(html, /7 запросов\/час/);
  assert.match(html, /http-equiv="refresh" content="15"/);
  assert.doesNotMatch(html, /url=/); // абсолютный url ломал бы префикс /timer/ nginx → 404
});

function appCtx() {
  return createApp({ db: openDb(":memory:"), secret: SECRET, hdeOrigin: "https://hde.test", now: () => 1000 });
}
const auth = (r) => r.set("X-Plugin-Secret", SECRET);

test("GET /stats needs key", async () => {
  await request(appCtx()).get("/stats").expect(401);
});

test("GET /stats authorizes via X-Plugin-Secret header (widget path)", async () => {
  const app = appCtx();
  await request(app).get("/stats?format=json").set("X-Plugin-Secret", SECRET).expect(200);
  await request(app).get("/stats?format=json").set("X-Plugin-Secret", "wrong").expect(401);
});

test("snapshot has no numeric now (would corrupt widget clock skew)", () => {
  const s = createStats(() => 60000).snapshot();
  assert.equal(s.now, undefined);
});

test("GET /stats?format=json counts prior requests, ignores itself", async () => {
  const app = appCtx();
  await auth(request(app).get("/timers?op=op1")).expect(200);
  await auth(request(app).get("/timers?op=op1")).expect(200);
  await auth(request(app).post("/timers"))
    .send({ operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60 }).expect(201);

  const res = await request(app).get(`/stats?key=${SECRET}&format=json`).expect(200);
  assert.equal(res.body.last_hour.list, 2);
  assert.equal(res.body.last_hour.action, 1);
  // сам /stats не учитывается
  const res2 = await request(app).get(`/stats?key=${SECRET}&format=json`).expect(200);
  assert.equal(res2.body.last_hour.other, 0);
});

test("GET /stats returns HTML by default", async () => {
  const res = await request(appCtx()).get(`/stats?key=${SECRET}`).expect(200);
  assert.match(res.headers["content-type"], /html/);
  assert.match(res.text, /запросов\/час/);
});
