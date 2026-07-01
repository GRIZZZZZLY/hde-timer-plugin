import { test } from "node:test";
import assert from "node:assert/strict";
import { leaderExpired, heartbeatStep, createLeader, LEADER_TTL_MS } from "../src/leader.js";

test("leaderExpired: empty/broken/stale → expired", () => {
  assert.equal(leaderExpired(null, 1000), true);
  assert.equal(leaderExpired({}, 1000), true);              // нет ts
  assert.equal(leaderExpired({ ts: 0 }, LEADER_TTL_MS + 1), true);
});

test("leaderExpired: fresh mark → alive", () => {
  assert.equal(leaderExpired({ id: "x", ts: 1000 }, 1000 + LEADER_TTL_MS - 1), false);
});

test("heartbeatStep: free slot → take leadership", () => {
  const s = heartbeatStep({ raw: null, myId: "me", wasLeader: false, now: 1000 });
  assert.deepEqual(s.write, { id: "me", ts: 1000 });
  assert.equal(s.become, true);
  assert.equal(s.resign, false);
});

test("heartbeatStep: our own fresh mark → keep, no re-acquire", () => {
  const raw = JSON.stringify({ id: "me", ts: 900 });
  const s = heartbeatStep({ raw, myId: "me", wasLeader: true, now: 1000 });
  assert.deepEqual(s.write, { id: "me", ts: 1000 }); // обновили метку
  assert.equal(s.become, false);
  assert.equal(s.resign, false);
});

test("heartbeatStep: other's fresh mark while we led → resign", () => {
  const raw = JSON.stringify({ id: "other", ts: 990 });
  const s = heartbeatStep({ raw, myId: "me", wasLeader: true, now: 1000 });
  assert.equal(s.write, null);
  assert.equal(s.become, false);
  assert.equal(s.resign, true);
});

test("heartbeatStep: other's stale mark → take over", () => {
  const raw = JSON.stringify({ id: "other", ts: 0 });
  const s = heartbeatStep({ raw, myId: "me", wasLeader: false, now: LEADER_TTL_MS + 100 });
  assert.deepEqual(s.write, { id: "me", ts: LEADER_TTL_MS + 100 });
  assert.equal(s.become, true);
});

test("createLeader: no coordination env → single leader on acquire", () => {
  const ev = [];
  const l = createLeader({ env: {}, id: "solo", onAcquire: () => ev.push("a"), onRelease: () => ev.push("r") });
  l.acquire();
  assert.equal(l.isLeading(), true);
  l.release();
  assert.equal(l.isLeading(), false);
  assert.deepEqual(ev, ["a", "r"]);
});

test("createLeader: Web Locks path acquires and releases exactly once", async () => {
  let grant = null;
  const locks = { request: (name, opts, cb) => { grant = cb; return new Promise(() => {}); } };
  const ev = [];
  const l = createLeader({
    env: { locks, AbortController: class { abort() {} } },
    id: "wl", onAcquire: () => ev.push("a"), onRelease: () => ev.push("r"),
  });
  l.acquire();
  await Promise.resolve(); await Promise.resolve(); // дать промису запуститься
  grant();                                          // браузер отдал замок
  assert.equal(l.isLeading(), true);
  l.acquire();                                      // повторный acquire — без дублей
  assert.deepEqual(ev, ["a"]);
  l.release();
  assert.equal(l.isLeading(), false);
  assert.deepEqual(ev, ["a", "r"]);
});

test("createLeader: heartbeat fallback becomes leader on empty storage", () => {
  const store = new Map();
  let tickFn = null;
  const env = {
    storage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    now: () => 1000,
    setInterval: (f) => { tickFn = f; return 1; },
    clearInterval: () => { tickFn = null; },
  };
  const ev = [];
  const l = createLeader({ env, id: "hb", name: "k", onAcquire: () => ev.push("a"), onRelease: () => ev.push("r") });
  l.acquire();                       // hbAcquire → hbTick сразу → пусто → become
  assert.equal(l.isLeading(), true);
  assert.deepEqual(ev, ["a"]);
  assert.equal(store.get("k"), JSON.stringify({ id: "hb", ts: 1000 }));
  l.release();                       // освобождает метку
  assert.equal(l.isLeading(), false);
  assert.equal(store.has("k"), false);
});
