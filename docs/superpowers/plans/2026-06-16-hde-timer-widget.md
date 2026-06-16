# HDE Timer Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Плагин HelpDeskEddy — плавающий виджет с таймерами-напоминаниями «вернуться в тикет», изоляция по оператору, серверное хранение.

**Architecture:** Один Глобальный плагин HDE инжектит автономный виджет в `window.parent.document` на каждой загрузке страницы. Виджет ведёт client-side отсчёт от серверного `end_ts`, ходит в Node/Express+SQLite бэкенд на изменения. Хранение по `operator_id`, защита общим секретом.

**Tech Stack:** Node 20+, Express, better-sqlite3, esbuild (бандл виджета), node:test + supertest (тесты). Плагин — HTML+JS blob в админке HDE.

**Spec:** `docs/superpowers/specs/2026-06-16-hde-timer-widget-design.md`

---

## File Structure

```
backend/
  package.json
  .env.example
  src/
    db.js          # better-sqlite3 init + схема
    timers.js      # data-access + вычисления (now инжектится) — чистая логика
    app.js         # express app: cors, static, auth, routes
    server.js      # entrypoint (dotenv, listen)
  public/
    widget.js      # СБОРКА esbuild из widget/src (не редактировать вручную)
  test/
    timers.test.js # unit на timers.js
    api.test.js    # supertest на app.js
widget/
  src/
    format.js      # чистые: parseHHMM, formatHMS, colorFor, remainingOf
    api.js         # fetch-клиент + коррекция рассинхрона часов
    widget.js      # DOM-рендер, тик-луп, оповещения
    bootstrap.js   # точка входа: монтаж в parent, защита от двойной инъекции
  test/
    format.test.js # unit на format.js
    api.test.js    # unit на api.js (мок fetch)
  esbuild.config.mjs
plugin/
  plugin.html      # blob для вставки в админку HDE
README.md
```

**Границы:** `timers.js` — вся вычислительная логика таймеров, чистая (db + `now` снаружи), полностью тестируема. `format.js` — чистые функции виджета. `widget.js`/`bootstrap.js` — DOM/браузер, проверяются вручную. Бэкенд — самостоятельно поставляемое и тестируемое ПО.

---

## Phase 0 — Спайк (РУЧНОЙ, блокирующий)

Выполняет пользователь в реальном HDE. Без этого архитектура подхода A не подтверждена.

### Task 0: Проверочный спайк в HDE

**Files:**
- Create: `docs/spike-notes.md`

- [ ] **Step 1: Создать тестовый Глобальный плагин в админке HDE** с содержимым:

```html
<script>
HDE.on("ready", () => {
  console.log("[spike] ready fired at", location.href);
  const state = HDE.getState();
  console.log("[spike] getState =", JSON.stringify(state));
  try {
    const pdoc = window.parent.document;
    const marker = pdoc.createElement("div");
    marker.id = "hde-spike-marker";
    marker.textContent = "SPIKE OK";
    marker.style.cssText = "position:fixed;bottom:8px;right:8px;z-index:99999;background:#23869b;color:#fff;padding:4px 8px;font:12px sans-serif";
    if (!pdoc.getElementById("hde-spike-marker")) pdoc.body.appendChild(marker);
    console.log("[spike] parent DOM inject OK");
  } catch (e) {
    console.error("[spike] parent DOM blocked:", e);
  }
});
</script>
```

- [ ] **Step 2: Проверить и записать в `docs/spike-notes.md` ответы:**
  1. Исполняется ли `HDE.on("ready")` на загрузке **без клика по кнопке плагина**? (да/нет)
  2. Исполняется ли он на **каждой** загрузке страницы (список тикетов, открытый тикет, дашборд)? (да/нет по разделам)
  3. Виден ли маркер «SPIKE OK» (инъекция в `window.parent.document` работает)? (да/нет)
  4. Переживает ли маркер SPA-навигацию между разделами без полного F5? (да/нет)
  5. Какое точно поле в `getState()` содержит id текущего оператора? (записать путь, напр. `state.user.id`)
  6. Работает ли `window.parent.open(url, "_blank")` / `window.open`? (да/нет)

- [ ] **Step 3: Решение.**
  - Если 1–3 = да → подход A подтверждён, продолжать. Зафиксировать в `docs/spike-notes.md` точное поле operator_id (используется в Task 13).
  - Если нет → СТОП, вернуться к брейншторму (подход B или иной механизм персистентности). Не начинать Phase 3.

- [ ] **Step 4: Commit**

```bash
git add docs/spike-notes.md
git commit -m "docs: HDE plugin spike results (approach A verification)"
```

> Phase 1 и Phase 2 (бэкенд + чистая логика) НЕ зависят от спайка — можно вести параллельно. Phase 3 (плагин + инъекция) требует зелёного спайка.

---

## Phase 1 — Backend (Node/Express + SQLite, TDD)

### Task 1: Скаффолд бэкенда

**Files:**
- Create: `backend/package.json`
- Create: `backend/.env.example`
- Create: `backend/.gitignore`

- [ ] **Step 1: Создать `backend/package.json`**

```json
{
  "name": "hde-timer-backend",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "start": "node --experimental-sqlite src/server.js",
    "test": "node --experimental-sqlite --test"
  },
  "dependencies": {
    "cors": "^2.8.5",
    "dotenv": "^16.4.5",
    "express": "^4.19.2"
  },
  "devDependencies": {
    "supertest": "^7.0.0"
  }
}
```

> **Хранилище:** используем встроенный `node:sqlite` (Node 22.5+/24), а не `better-sqlite3` — ноль нативной сборки. Требует флаг `--experimental-sqlite` (зашит в npm-скрипты; при прямом вызове `node` добавлять вручную).

- [ ] **Step 2: Создать `backend/.env.example`**

```
PORT=3000
DB_PATH=./timers.db
PLUGIN_SECRET=change-me-to-a-long-random-string
HDE_ORIGIN=https://your-domain.helpdeskeddy.com
```

- [ ] **Step 3: Создать `backend/.gitignore`**

```
node_modules/
*.db
*.db-wal
*.db-shm
.env
```

- [ ] **Step 4: Установить зависимости**

Run: `cd backend && npm install`
Expected: `node_modules` создан, без ошибок сборки better-sqlite3.

- [ ] **Step 5: Commit**

```bash
git add backend/package.json backend/.env.example backend/.gitignore backend/package-lock.json
git commit -m "chore(backend): scaffold node express + sqlite project"
```

---

### Task 2: Слой БД (`db.js`)

**Files:**
- Create: `backend/src/db.js`

- [ ] **Step 1: Создать `backend/src/db.js`**

```js
import { DatabaseSync } from "node:sqlite";

export function openDb(path) {
  const db = new DatabaseSync(path);
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS timers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operator_id TEXT NOT NULL,
      ticket_url TEXT NOT NULL,
      ticket_label TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      end_ts INTEGER,
      state TEXT NOT NULL,
      paused_remaining_sec INTEGER,
      created_ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_timers_op ON timers(operator_id);
  `);
  return db;
}
```

- [ ] **Step 2: Проверить, что модуль грузится и создаёт схему в памяти**

Run: `cd backend && node --experimental-sqlite -e "import('./src/db.js').then(m=>{const db=m.openDb(':memory:');console.log(db.prepare(\"SELECT name FROM sqlite_master WHERE type='table'\").all());})"`
Expected: вывод `[ { name: 'timers' } ]` (плюс возможен warning об экспериментальности node:sqlite — это нормально)

- [ ] **Step 3: Commit**

```bash
git add backend/src/db.js
git commit -m "feat(backend): sqlite schema and openDb"
```

---

### Task 3: Логика таймеров — create/get/list (`timers.js`, TDD)

**Files:**
- Create: `backend/test/timers.test.js`
- Create: `backend/src/timers.js`

- [ ] **Step 1: Написать падающий тест**

`backend/test/timers.test.js`:

```js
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
```

- [ ] **Step 2: Запустить тест — убедиться, что падает**

Run: `cd backend && node --experimental-sqlite --test test/timers.test.js`
Expected: FAIL — `Cannot find module ../src/timers.js`

- [ ] **Step 3: Минимальная реализация `backend/src/timers.js`**

```js
export function getTimer(db, id) {
  return db.prepare("SELECT * FROM timers WHERE id = ?").get(id);
}

export function listTimers(db, operatorId) {
  return db.prepare(
    "SELECT * FROM timers WHERE operator_id = ? ORDER BY created_ts, id"
  ).all(operatorId);
}

export function createTimer(db, { operatorId, ticketUrl, ticketLabel, durationSec }, now) {
  const endTs = now + durationSec;
  const info = db.prepare(`
    INSERT INTO timers
      (operator_id, ticket_url, ticket_label, duration_sec, end_ts, state, paused_remaining_sec, created_ts)
    VALUES (?, ?, ?, ?, ?, 'running', NULL, ?)
  `).run(operatorId, ticketUrl, ticketLabel, durationSec, endTs, now);
  return getTimer(db, info.lastInsertRowid);
}
```

- [ ] **Step 4: Запустить тест — убедиться, что проходит**

Run: `cd backend && node --experimental-sqlite --test test/timers.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/src/timers.js backend/test/timers.test.js
git commit -m "feat(backend): createTimer, getTimer, listTimers"
```

---

### Task 4: Логика таймеров — pause/resume/reset/delete (TDD)

**Files:**
- Modify: `backend/test/timers.test.js`
- Modify: `backend/src/timers.js`

- [ ] **Step 1: Дописать падающие тесты в `backend/test/timers.test.js`**

```js
import { pauseTimer, resumeTimer, resetTimer, deleteTimer } from "../src/timers.js";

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
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd backend && node --experimental-sqlite --test test/timers.test.js`
Expected: FAIL — `pauseTimer is not a function` (или import error)

- [ ] **Step 3: Дописать в `backend/src/timers.js`**

```js
export function pauseTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "paused") return t;
  const remaining = t.end_ts - now;
  db.prepare("UPDATE timers SET state='paused', paused_remaining_sec=?, end_ts=NULL WHERE id=?")
    .run(remaining, id);
  return getTimer(db, id);
}

export function resumeTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "running") return t;
  db.prepare("UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL WHERE id=?")
    .run(now + t.paused_remaining_sec, id);
  return getTimer(db, id);
}

export function resetTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL WHERE id=?")
    .run(now + t.duration_sec, id);
  return getTimer(db, id);
}

export function deleteTimer(db, id) {
  db.prepare("DELETE FROM timers WHERE id = ?").run(id);
  return true;
}
```

- [ ] **Step 4: Запустить — убедиться, что проходит**

Run: `cd backend && node --experimental-sqlite --test test/timers.test.js`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/src/timers.js backend/test/timers.test.js
git commit -m "feat(backend): pause, resume, reset, delete timer logic"
```

---

### Task 5: Express app — auth + GET/POST (TDD через supertest)

**Files:**
- Create: `backend/src/app.js`
- Create: `backend/test/api.test.js`

- [ ] **Step 1: Написать падающий тест `backend/test/api.test.js`**

```js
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
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd backend && node --experimental-sqlite --test test/api.test.js`
Expected: FAIL — `Cannot find module ../src/app.js`

- [ ] **Step 3: Создать `backend/src/app.js`**

```js
import express from "express";
import cors from "cors";
import { listTimers, createTimer, pauseTimer, resumeTimer, resetTimer, deleteTimer } from "./timers.js";

export function createApp({ db, secret, hdeOrigin, publicDir, now = () => Math.floor(Date.now() / 1000) }) {
  const app = express();

  app.use(cors({
    origin: hdeOrigin,
    allowedHeaders: ["Content-Type", "X-Plugin-Secret"],
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  }));

  if (publicDir) app.use(express.static(publicDir)); // /widget.js served unauthenticated

  app.use(express.json());

  app.use((req, res, next) => {
    if (req.get("X-Plugin-Secret") !== secret) return res.status(401).json({ error: "unauthorized" });
    next();
  });

  app.get("/timers", (req, res) => {
    const op = req.query.op;
    if (!op) return res.status(400).json({ error: "op required" });
    res.json({ now: now(), timers: listTimers(db, op) });
  });

  app.post("/timers", (req, res) => {
    const { operator_id, ticket_url, ticket_label, duration_sec } = req.body || {};
    if (!operator_id || !ticket_url || !Number.isInteger(duration_sec) || duration_sec <= 0) {
      return res.status(400).json({ error: "invalid body" });
    }
    const timer = createTimer(db, {
      operatorId: operator_id, ticketUrl: ticket_url,
      ticketLabel: ticket_label || ticket_url, durationSec: duration_sec,
    }, now());
    res.status(201).json({ now: now(), timer });
  });

  app.patch("/timers/:id", (req, res) => {
    const id = Number(req.params.id);
    const fn = { pause: pauseTimer, resume: resumeTimer, reset: resetTimer }[req.body?.action];
    if (!fn) return res.status(400).json({ error: "invalid action" });
    const timer = fn(db, id, now());
    if (!timer) return res.status(404).json({ error: "not found" });
    res.json({ now: now(), timer });
  });

  app.delete("/timers/:id", (req, res) => {
    deleteTimer(db, Number(req.params.id));
    res.json({ now: now(), ok: true });
  });

  return app;
}
```

- [ ] **Step 4: Запустить — убедиться, что проходит**

Run: `cd backend && node --experimental-sqlite --test test/api.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add backend/src/app.js backend/test/api.test.js
git commit -m "feat(backend): express app with auth, GET/POST timers"
```

---

### Task 6: Endpoints PATCH/DELETE (TDD)

**Files:**
- Modify: `backend/test/api.test.js`

- [ ] **Step 1: Дописать падающие тесты в `backend/test/api.test.js`**

```js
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
```

- [ ] **Step 2: Запустить — убедиться, что падает (тесты новые, код уже есть из Task 5 — должны пройти; если красные, чинить)**

Run: `cd backend && node --experimental-sqlite --test test/api.test.js`
Expected: PASS (8 tests). Логика PATCH/DELETE реализована в Task 5; эти тесты её закрепляют.

- [ ] **Step 3: Commit**

```bash
git add backend/test/api.test.js
git commit -m "test(backend): cover PATCH transitions and DELETE idempotency"
```

---

### Task 7: Entrypoint + статика

**Files:**
- Create: `backend/src/server.js`

- [ ] **Step 1: Создать `backend/src/server.js`**

```js
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

const db = openDb(process.env.DB_PATH || "./timers.db");
const app = createApp({
  db,
  secret: process.env.PLUGIN_SECRET,
  hdeOrigin: process.env.HDE_ORIGIN,
  publicDir,
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HDE timer backend on :${port}`));
```

- [ ] **Step 2: Дымовой запуск**

Run: `cd backend && PLUGIN_SECRET=s HDE_ORIGIN=https://hde.test PORT=3999 DB_PATH=:memory: node --experimental-sqlite src/server.js &` затем `sleep 1 && curl -s -H "X-Plugin-Secret: s" "http://localhost:3999/timers?op=op1"; kill %1`
Expected: `{"now":<число>,"timers":[]}`

- [ ] **Step 3: Commit**

```bash
git add backend/src/server.js
git commit -m "feat(backend): server entrypoint with static public dir"
```

---

## Phase 2 — Widget pure logic (TDD)

### Task 8: Скаффолд виджета + чистые функции `format.js` (TDD)

**Files:**
- Create: `widget/package.json`
- Create: `widget/test/format.test.js`
- Create: `widget/src/format.js`

- [ ] **Step 1: Создать `widget/package.json`**

```json
{
  "name": "hde-timer-widget",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "test": "node --test",
    "build": "node esbuild.config.mjs"
  },
  "devDependencies": {
    "esbuild": "^0.23.0"
  }
}
```

- [ ] **Step 2: Установить и написать падающий тест `widget/test/format.test.js`**

Run: `cd widget && npm install`

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHHMM, formatHMS, colorFor, remainingOf } from "../src/format.js";

test("parseHHMM parses HH:MM to seconds, rejects junk", () => {
  assert.equal(parseHHMM("00:30"), 1800);
  assert.equal(parseHHMM("1:05"), 3900);
  assert.equal(parseHHMM("10:00"), 36000);
  assert.equal(parseHHMM("00:00"), null);   // zero not allowed
  assert.equal(parseHHMM("00:60"), null);   // minutes overflow
  assert.equal(parseHHMM("abc"), null);
  assert.equal(parseHHMM(""), null);
});

test("formatHMS renders HH:MM:SS, negative prefixed with -", () => {
  assert.equal(formatHMS(0), "00:00:00");
  assert.equal(formatHMS(65), "00:01:05");
  assert.equal(formatHMS(3661), "01:01:01");
  assert.equal(formatHMS(-90), "-00:01:30");
});

test("colorFor: >5min green, 5..0min yellow, <=0 red", () => {
  assert.equal(colorFor(301), "green");
  assert.equal(colorFor(300), "yellow"); // exactly 5 min
  assert.equal(colorFor(1), "yellow");
  assert.equal(colorFor(0), "red");
  assert.equal(colorFor(-30), "red");
});

test("remainingOf: running uses end_ts-now, paused uses frozen value", () => {
  assert.equal(remainingOf({ state: "running", end_ts: 1600 }, 1000), 600);
  assert.equal(remainingOf({ state: "paused", paused_remaining_sec: 500 }, 9999), 500);
});
```

- [ ] **Step 3: Запустить — убедиться, что падает**

Run: `cd widget && node --test test/format.test.js`
Expected: FAIL — `Cannot find module ../src/format.js`

- [ ] **Step 4: Создать `widget/src/format.js`**

```js
export function parseHHMM(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return null;
  const total = h * 3600 + min * 60;
  return total > 0 ? total : null;
}

export function formatHMS(sec) {
  const neg = sec < 0;
  let s = Math.abs(Math.trunc(sec));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); const ss = s - m * 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${neg ? "-" : ""}${pad(h)}:${pad(m)}:${pad(ss)}`;
}

export function colorFor(remainingSec) {
  if (remainingSec <= 0) return "red";
  if (remainingSec <= 300) return "yellow";
  return "green";
}

export function remainingOf(timer, now) {
  return timer.state === "paused" ? timer.paused_remaining_sec : timer.end_ts - now;
}
```

- [ ] **Step 5: Запустить — убедиться, что проходит**

Run: `cd widget && node --test test/format.test.js`
Expected: PASS (4 tests)

- [ ] **Step 6: Commit**

```bash
git add widget/package.json widget/package-lock.json widget/src/format.js widget/test/format.test.js
git commit -m "feat(widget): pure timer formatting/color/parse logic"
```

---

### Task 9: API-клиент `api.js` с коррекцией часов (TDD)

**Files:**
- Create: `widget/test/api.test.js`
- Create: `widget/src/api.js`

- [ ] **Step 1: Написать падающий тест `widget/test/api.test.js`**

```js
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
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd widget && node --test test/api.test.js`
Expected: FAIL — `Cannot find module ../src/api.js`

- [ ] **Step 3: Создать `widget/src/api.js`**

```js
export function makeApi(apiBase, secret) {
  const headers = { "Content-Type": "application/json", "X-Plugin-Secret": secret };
  let skew = 0; // serverNow - clientNow (seconds)

  function clientNow() { return Math.floor(Date.now() / 1000); }

  async function req(path, opts = {}) {
    const r = await fetch(apiBase + path, { ...opts, headers });
    if (!r.ok) throw new Error("http " + r.status);
    const json = await r.json();
    if (json && typeof json.now === "number") skew = json.now - clientNow();
    return json;
  }

  return {
    list: (op) => req(`/timers?op=${encodeURIComponent(op)}`),
    create: (body) => req("/timers", { method: "POST", body: JSON.stringify(body) }),
    action: (id, action) => req(`/timers/${id}`, { method: "PATCH", body: JSON.stringify({ action }) }),
    remove: (id) => req(`/timers/${id}`, { method: "DELETE" }),
    serverNow: () => clientNow() + skew,
  };
}
```

- [ ] **Step 4: Запустить — убедиться, что проходит**

Run: `cd widget && node --test test/api.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add widget/src/api.js widget/test/api.test.js
git commit -m "feat(widget): api client with clock-skew correction"
```

---

## Phase 3 — Widget DOM + plugin (требует зелёного спайка)

### Task 10: DOM-виджет `widget.js` (рендер, тик, оповещения)

**Files:**
- Create: `widget/src/widget.js`

> Логика расчётов уже покрыта тестами (`format.js`). Этот модуль — DOM/браузерные эффекты, проверяется вручную в Task 14.

- [ ] **Step 1: Создать `widget/src/widget.js`**

```js
import { formatHMS, colorFor, remainingOf, parseHHMM } from "./format.js";

const COLORS = { green: "#2e7d32", yellow: "#f9a825", red: "#c62828" };

export function mountWidget(root, api, cfg) {
  let timers = [];
  const fired = new Set();      // id таймеров, по которым уже было оповещение
  let audioCtx = null;

  root.innerHTML = `
    <div class="htw-head">⏱ Таймеры <button class="htw-min" title="свернуть">_</button></div>
    <div class="htw-body">
      <div class="htw-new">
        <input class="htw-url" placeholder="ссылка на тикет" />
        <input class="htw-time" placeholder="ЧЧ:ММ" size="6" />
        <button class="htw-add">+таймер</button>
      </div>
      <div class="htw-list"></div>
    </div>`;

  const $ = (sel) => root.querySelector(sel);
  const listEl = $(".htw-list");
  const urlEl = $(".htw-url");
  const timeEl = $(".htw-time");

  // автоподстановка URL текущего тикета, если страница — тикет
  if (cfg.currentUrl && /\/tickets?\//i.test(cfg.currentUrl)) urlEl.value = cfg.currentUrl;

  $(".htw-min").addEventListener("click", () => root.classList.toggle("htw-collapsed"));

  $(".htw-add").addEventListener("click", async () => {
    const dur = parseHHMM(timeEl.value);
    const url = urlEl.value.trim();
    if (!dur || !url) { timeEl.style.borderColor = "red"; return; }
    timeEl.style.borderColor = "";
    await api.create({
      operator_id: cfg.operatorId, ticket_url: url,
      ticket_label: labelFromUrl(url), duration_sec: dur,
    });
    timeEl.value = "";
    await refresh();
  });

  listEl.addEventListener("click", async (e) => {
    const card = e.target.closest("[data-id]");
    if (!card) return;
    const id = Number(card.dataset.id);
    const act = e.target.dataset.act;
    if (act === "go") { window.open(card.dataset.url, "_blank"); return; }
    if (act === "pause") await api.action(id, card.dataset.state === "paused" ? "resume" : "pause");
    if (act === "reset") { fired.delete(id); await api.action(id, "reset"); }
    if (act === "del") await api.remove(id);
    await refresh();
  });

  async function refresh() {
    const res = await api.list(cfg.operatorId);
    timers = res.timers;
    render();
  }

  function render() {
    const now = api.serverNow();
    listEl.innerHTML = timers.map((t) => {
      const rem = remainingOf(t, now);
      const color = colorFor(rem);
      const blink = (color === "red" && t.state === "running") ? " htw-blink" : "";
      return `<div class="htw-card${blink}" data-id="${t.id}" data-url="${escapeAttr(t.ticket_url)}" data-state="${t.state}" style="border-left:4px solid ${COLORS[color]}">
        <div class="htw-label">${escapeHtml(t.ticket_label)}</div>
        <div class="htw-time-val" style="color:${COLORS[color]}">${formatHMS(rem)}${t.state === "paused" ? " ⏸" : ""}</div>
        <div class="htw-actions">
          <button data-act="go">↗</button>
          <button data-act="pause">${t.state === "paused" ? "▶" : "⏸"}</button>
          <button data-act="reset">⟲</button>
          <button data-act="del">✕</button>
        </div>
      </div>`;
    }).join("") || `<div class="htw-empty">нет таймеров</div>`;
  }

  function tick() {
    const now = api.serverNow();
    for (const t of timers) {
      if (t.state !== "running") continue;
      const rem = remainingOf(t, now);
      if (rem <= 0 && !fired.has(t.id)) { fired.add(t.id); notify(t); }
    }
    render();
  }

  function notify(t) {
    beep();
    flash(t.id);
    if (cfg.notify && "Notification" in window && Notification.permission === "granted") {
      new Notification("Таймер истёк", { body: t.ticket_label });
    }
  }

  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; g.gain.value = 0.1;
      o.start(); o.stop(audioCtx.currentTime + 0.25);
    } catch (_) { /* audio not allowed yet */ }
  }

  function flash(id) {
    root.classList.remove("htw-collapsed");
    const card = listEl.querySelector(`[data-id="${id}"]`);
    if (card) { card.classList.add("htw-flash"); setTimeout(() => card.classList.remove("htw-flash"), 3000); }
  }

  if (cfg.notify && "Notification" in window && Notification.permission === "default") {
    Notification.requestPermission();
  }

  refresh();
  const ticker = setInterval(tick, 1000);
  return () => clearInterval(ticker);
}

function labelFromUrl(url) {
  const m = /tickets?\/(\d+)/i.exec(url);
  return m ? `Тикет #${m[1]}` : url;
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function escapeAttr(s) { return escapeHtml(s); }
```

- [ ] **Step 2: Проверить сборку модуля (синтаксис)**

Run: `cd widget && node --check src/widget.js`
Expected: без вывода (синтаксис валиден).

- [ ] **Step 3: Commit**

```bash
git add widget/src/widget.js
git commit -m "feat(widget): DOM render, tick loop, expiry notifications"
```

---

### Task 11: Bootstrap `bootstrap.js` (монтаж + защита от дублей + стили)

**Files:**
- Create: `widget/src/bootstrap.js`

- [ ] **Step 1: Создать `widget/src/bootstrap.js`**

```js
import { makeApi } from "./api.js";
import { mountWidget } from "./widget.js";

const STYLE = `
.htw-root{position:fixed;bottom:16px;right:16px;width:300px;z-index:99999;background:#fff;
  border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.2);font:13px sans-serif;color:#222}
.htw-head{background:#23869b;color:#fff;padding:6px 10px;border-radius:8px 8px 0 0;display:flex;justify-content:space-between;align-items:center;cursor:default}
.htw-head .htw-min{background:none;border:none;color:#fff;font-size:16px;cursor:pointer;line-height:1}
.htw-root.htw-collapsed .htw-body{display:none}
.htw-body{padding:8px}
.htw-new{display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap}
.htw-new input{flex:1;min-width:60px;padding:3px}
.htw-new .htw-add{background:#23869b;color:#fff;border:none;border-radius:4px;padding:3px 6px;cursor:pointer}
.htw-card{display:flex;align-items:center;gap:6px;padding:6px;margin-bottom:6px;background:#f6f6f6;border-radius:4px}
.htw-label{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-time-val{font-variant-numeric:tabular-nums;font-weight:bold}
.htw-actions button{background:none;border:none;cursor:pointer;font-size:14px}
.htw-empty{color:#999;text-align:center;padding:8px}
.htw-blink{animation:htw-blink 1s steps(2,start) infinite}
.htw-flash{outline:3px solid #c62828}
@keyframes htw-blink{50%{background:#ffd6d6}}
`;

export function boot(parentWin, cfg) {
  const pdoc = parentWin.document;
  if (pdoc.getElementById("htw-root")) {
    parentWin.__HDE_TIMER_TEARDOWN__ && parentWin.__HDE_TIMER_TEARDOWN__(); // re-mount fresh
  }
  if (!pdoc.getElementById("htw-style")) {
    const st = pdoc.createElement("style");
    st.id = "htw-style"; st.textContent = STYLE;
    pdoc.head.appendChild(st);
  }
  let root = pdoc.getElementById("htw-root");
  if (!root) {
    root = pdoc.createElement("div");
    root.id = "htw-root"; root.className = "htw-root";
    pdoc.body.appendChild(root);
  }
  const api = makeApi(cfg.apiBase, cfg.secret);
  parentWin.__HDE_TIMER_TEARDOWN__ = mountWidget(root, api, cfg);
}

// Авто-старт при загрузке как <script src> в parent: конфиг кладётся в window.__HDE_TIMER_CFG__
if (typeof window !== "undefined" && window.__HDE_TIMER_CFG__) {
  boot(window, window.__HDE_TIMER_CFG__);
}
```

- [ ] **Step 2: Проверить синтаксис**

Run: `cd widget && node --check src/bootstrap.js`
Expected: без вывода.

- [ ] **Step 3: Commit**

```bash
git add widget/src/bootstrap.js
git commit -m "feat(widget): bootstrap mount into parent with styles and dedup"
```

---

### Task 12: Сборка бандла в `backend/public/widget.js`

**Files:**
- Create: `widget/esbuild.config.mjs`

- [ ] **Step 1: Создать `widget/esbuild.config.mjs`**

```js
import { build } from "esbuild";

await build({
  entryPoints: ["src/bootstrap.js"],
  bundle: true,
  format: "iife",
  target: ["es2019"],
  outfile: "../backend/public/widget.js",
  minify: true,
});
console.log("built ../backend/public/widget.js");
```

- [ ] **Step 2: Собрать**

Run: `cd widget && npm run build`
Expected: `built ../backend/public/widget.js`; файл `backend/public/widget.js` существует и непустой.

- [ ] **Step 3: Проверить, что бэкенд отдаёт widget.js без секрета**

Run: `cd backend && PLUGIN_SECRET=s HDE_ORIGIN=https://hde.test PORT=3998 DB_PATH=:memory: node --experimental-sqlite src/server.js &` затем `sleep 1 && curl -s -o /dev/null -w "%{http_code}" http://localhost:3998/widget.js; kill %1`
Expected: `200`

- [ ] **Step 4: Commit**

```bash
git add widget/esbuild.config.mjs backend/public/widget.js
git commit -m "build(widget): esbuild bundle to backend public/widget.js"
```

---

### Task 13: Плагин-blob `plugin/plugin.html`

**Files:**
- Create: `plugin/plugin.html`

> Поле operator_id берётся из результата спайка (Task 0, Step 5). Ниже placeholder `state.user.id` — заменить на подтверждённый путь.

- [ ] **Step 1: Создать `plugin/plugin.html`**

```html
<!-- Вставить это в админку HDE: Плагин типа "Глобально", раздел "Содержание плагина HTML/JS".
     Серверная переменная: PLUGIN_SECRET (общий секрет бэкенда).
     Клиентская переменная: API_BASE (напр. https://your-vps:3000). -->
<script>
  HDE.on("ready", () => {
    const state = HDE.getState();
    // ВАЖНО: путь к id оператора подтверждается спайком (Task 0). По умолчанию:
    const operatorId = String((state.user && state.user.id) || "");
    if (!operatorId) { console.warn("[hde-timer] operatorId not found in getState"); return; }

    const cfg = {
      operatorId,
      secret: "{{PLUGIN_SECRET}}",
      apiBase: HDE.vars.API_BASE,
      currentUrl: window.parent.location.href,
      notify: true
    };

    const pdoc = window.parent.document;
    pdoc.defaultView.__HDE_TIMER_CFG__ = cfg;

    const existing = pdoc.getElementById("htw-loader");
    if (existing) {
      // скрипт уже загружен (SPA-навигация) — просто обновить конфиг и перемонтировать
      if (pdoc.defaultView.__HDE_TIMER_REBOOT__) pdoc.defaultView.__HDE_TIMER_REBOOT__(cfg);
      return;
    }
    const s = pdoc.createElement("script");
    s.id = "htw-loader";
    s.src = cfg.apiBase + "/widget.js";
    pdoc.body.appendChild(s);
  });
</script>
```

- [ ] **Step 2: Добавить reboot-хук в `widget/src/bootstrap.js`** (чтобы повторная навигация обновляла конфиг без перезагрузки скрипта)

В конце `widget/src/bootstrap.js` заменить авто-старт на:

```js
if (typeof window !== "undefined") {
  window.__HDE_TIMER_REBOOT__ = (cfg) => boot(window, cfg);
  if (window.__HDE_TIMER_CFG__) boot(window, window.__HDE_TIMER_CFG__);
}
```

- [ ] **Step 3: Пересобрать бандл**

Run: `cd widget && npm run build`
Expected: `built ../backend/public/widget.js`

- [ ] **Step 4: Commit**

```bash
git add plugin/plugin.html widget/src/bootstrap.js backend/public/widget.js
git commit -m "feat(plugin): HDE global plugin blob + widget reboot hook"
```

---

### Task 14: Ручная e2e-проверка в HDE + README

**Files:**
- Create: `README.md`

- [ ] **Step 1: Развернуть бэкенд на VPS**
  - Скопировать `backend/`, `cp .env.example .env`, заполнить `PLUGIN_SECRET`, `HDE_ORIGIN`, `PORT`.
  - `npm ci && npm start` (или под systemd/pm2).
  - Убедиться, что `https://<vps>/widget.js` отдаёт 200, а `/timers` без секрета → 401.

- [ ] **Step 2: Завести плагин в HDE**
  - Тип «Глобально», вставить `plugin/plugin.html`.
  - Серверная переменная `PLUGIN_SECRET` = секрет бэкенда.
  - Клиентская переменная `API_BASE` = базовый URL бэкенда.
  - operator_id путь — подтверждённый спайком.

- [ ] **Step 3: Прогнать пользовательские сценарии (чек-лист):**
  1. На странице тикета URL автоподставился; «+таймер» с `00:01` создаёт карточку.
  2. Отсчёт идёт, цвет зелёный → жёлтый (≤5 мин) → красный (≤0, минус).
  3. На 0: beep + browser notification + мигание + всплытие виджета.
  4. Пауза замораживает, ▶ возобновляет; сброс перезапускает от исходного.
  5. ↗ открывает тикет в новой вкладке.
  6. ✕ удаляет.
  7. F5 страницы — таймеры на месте, отсчёт корректен (проверка `end_ts`/skew).
  8. Второй оператор не видит чужие таймеры.

- [ ] **Step 4: Создать `README.md`** с разделами: что это, структура (backend/widget/plugin), как собрать виджет (`cd widget && npm run build`), как развернуть бэкенд, как завести плагин, переменные окружения, известные ограничения (оповещения только при открытом браузере; operator_id доверяется клиенту).

- [ ] **Step 5: Commit**

```bash
git add README.md
git commit -m "docs: README with build, deploy and HDE setup"
```

---

## Self-Review

**Spec coverage:**
- Фиксация тикета + «Перейти в тикет» (новая вкладка) → Task 10 (`go` → `window.open`), автоподстановка URL.
- Захват URL авто/вручную → Task 10 (поле `htw-url` + автоподстановка).
- Ручной ввод ЧЧ:ММ + обратный отсчёт → Task 8 (`parseHHMM`), Task 10 (тик).
- Светофор green/yellow/red → Task 8 (`colorFor`), Task 10 (рендер).
- Пауза → Task 4 + Task 10. Сброс (от исходного) → Task 4 (`resetTimer`) + Task 10. Удаление → Task 4 + Task 10.
- Серверное хранение по оператору → Tasks 3–7. Стойкость (end_ts + skew) → Task 9, Task 10, e2e шаг 7.
- Оповещения (цвет/звук/notification/мигание) → Task 10.
- Защита общим секретом → Task 5. CORS → Task 5. Лимиты/ошибки → Task 9 (skew, throw), e2e.
- Спайк риска №1 → Task 0.

**Placeholder scan:** единственный намеренный placeholder — путь `state.user.id` в Task 13, явно помечен как «подтверждается спайком (Task 0)». Не баг плана — это вход из Phase 0.

**Type consistency:** имена сквозные — `operatorId`/`operator_id` (camelCase в JS-аргументах, snake_case в API/БД, граница в `app.js` и `widget.js` явная); `end_ts`, `paused_remaining_sec`, `duration_sec`, `state` едины во всех тасках; API: `list/create/action/remove/serverNow` (`api.js`) используются в `widget.js` без расхождений; `mountWidget(root, api, cfg)` и `boot(win, cfg)` согласованы между Task 10/11/13.
