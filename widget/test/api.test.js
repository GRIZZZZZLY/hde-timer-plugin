import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApi } from "../src/api.js";

function stubHDE(responses) {
  const calls = [];
  globalThis.HDE = {
    request: async (opts) => { calls.push(opts); return { data: responses.shift() }; },
  };
  return calls;
}

test("list calls HDE.request GET with apiBase+url and secret server-var header", async () => {
  const calls = stubHDE([{ now: 5000, timers: [] }]);
  const api = makeApi("https://b/timer");
  const res = await api.list("op 1");
  assert.equal(res.timers.length, 0);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].url, /^https:\/\/b\/timer\/timers\?op=op%201$/);
  assert.equal(calls[0].headers["X-Plugin-Secret"], "{{PLUGIN_SECRET}}");
});

test("auth id is passed only when provided", async () => {
  let calls = stubHDE([{ now: 1, timers: [] }]);
  await makeApi("https://b/timer").list("op1");
  assert.equal(calls[0].auth, undefined);

  calls = stubHDE([{ now: 1, timers: [] }]);
  await makeApi("https://b/timer", "myauth").list("op1");
  assert.equal(calls[0].auth, "myauth");
});

test("serverNow applies skew from last response", async () => {
  const clientNow = Math.floor(Date.now() / 1000);
  stubHDE([{ now: clientNow + 120, timers: [] }]);
  const api = makeApi("https://b/timer");
  await api.list("op1");
  assert.ok(Math.abs(api.serverNow() - (clientNow + 120)) <= 1);
});

test("create passes data object as request body", async () => {
  const calls = stubHDE([{ now: 1, timer: { id: 7 } }]);
  const api = makeApi("https://b/timer");
  const res = await api.create({ operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60 });
  assert.equal(res.timer.id, 7);
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].data, { operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60 });
});

test("string response body is JSON-parsed", async () => {
  stubHDE([JSON.stringify({ now: 1, timers: [{ id: 1 }] })]);
  const api = makeApi("https://b/timer");
  const res = await api.list("op1");
  assert.equal(res.timers.length, 1);
});

test("report() GETs /report with period", async () => {
  const calls = stubHDE([{ now: 1, since: 0, period: "week", rows: [] }]);
  const api = makeApi("https://b/timer");
  const res = await api.report("week");
  assert.equal(res.period, "week");
  assert.match(calls[0].url, /\/report\?period=week$/);
  assert.equal(calls[0].method, "GET");
});

test("reportAll() GETs /report/all", async () => {
  const calls = stubHDE([{ now: 1, periods: { today: { rows: [] }, all: { rows: [{ operator_id: "1" }] } } }]);
  const api = makeApi("https://b/timer");
  const res = await api.reportAll();
  assert.equal(res.periods.all.rows.length, 1);
  assert.match(calls[0].url, /\/report\/all$/);
  assert.equal(calls[0].method, "GET");
});

test("stats() GETs /stats?format=json with secret header", async () => {
  const calls = stubHDE([{ last_hour: { total: 3, list: 3 }, avg_per_hour_24h: 1 }]);
  const api = makeApi("https://b/timer");
  const res = await api.stats();
  assert.equal(res.last_hour.total, 3);
  assert.match(calls[0].url, /\/stats\?format=json$/);
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].headers["X-Plugin-Secret"], "{{PLUGIN_SECRET}}");
});
