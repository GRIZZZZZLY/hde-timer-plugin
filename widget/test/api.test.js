import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApi } from "../src/api.js";

function stubFetch(responses) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    const body = responses.shift();
    return { ok: true, status: 200, json: async () => body };
  };
  return calls;
}

test("list sends secret header and op query", async () => {
  const calls = stubFetch([{ now: 5000, timers: [] }]);
  const api = makeApi("http://b", "sek");
  const res = await api.list("op 1");
  assert.equal(res.timers.length, 0);
  assert.match(calls[0].url, /\/timers\?op=op%201$/);
  assert.equal(calls[0].opts.headers["X-Plugin-Secret"], "sek");
});

test("serverNow applies skew from last response", async () => {
  // server now=5000; pretend client clock ~ value via Date — assert skew math only
  const clientNow = Math.floor(Date.now() / 1000);
  stubFetch([{ now: clientNow + 120, timers: [] }]);
  const api = makeApi("http://b", "sek");
  await api.list("op1");
  const sn = api.serverNow();
  assert.ok(Math.abs(sn - (clientNow + 120)) <= 1);
});

test("create posts JSON body", async () => {
  const calls = stubFetch([{ now: 1, timer: { id: 7 } }]);
  const api = makeApi("http://b", "sek");
  const res = await api.create({ operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60 });
  assert.equal(res.timer.id, 7);
  assert.equal(calls[0].opts.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].opts.body), {
    operator_id: "op1", ticket_url: "u", ticket_label: "a", duration_sec: 60,
  });
});

test("non-ok response throws", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const api = makeApi("http://b", "sek");
  await assert.rejects(() => api.list("op1"), /http 500/);
});
