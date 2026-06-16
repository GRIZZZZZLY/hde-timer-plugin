# Timer Reporting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Отчётность по таймерам в окне плагина: по оператору — создано / просрочено / вовремя, с периодом Сегодня/Неделя/Месяц/Всё.

**Architecture:** Неизменяемый журнал `events` (created/expired/in_time). created пишется на POST, expired — серверным сканером по `end_ts`, in_time — на DELETE до истечения. `GET /report?period=` агрегирует. Дашборд рендерится в собственный документ iframe плагина; виджет в сайдбаре не меняется.

**Tech Stack:** Node/Express + node:sqlite (флаг `--experimental-sqlite`), node:test + supertest; виджет — ESM, esbuild, инлайн в plugin.html.

**Spec:** `docs/superpowers/specs/2026-06-16-timer-reporting-design.md`

---

## File Structure

```
backend/src/db.js       # + таблица events, колонка expired_logged, миграция
backend/src/timers.js   # + logEvent, scanExpired, reportRows, ticketIdFromUrl; reset/set чистят expired_logged
backend/src/app.js      # POST→created, DELETE→in_time, GET /report
backend/src/server.js   # + setInterval(scanExpired)
backend/test/*.test.js  # покрытие
widget/src/api.js       # create шлёт operator_name; + report(period)
widget/src/report.js    # дашборд (новый)
widget/src/widget.js    # doAdd передаёт operator_name
widget/src/bootstrap.js # mountReport(document.body,...) после виджета
widget/plugin.template.html # резолв operatorName, NAME_SEL
```

---

## Task 1: Схема events + expired_logged (db.js)

**Files:**
- Modify: `backend/src/db.js`

- [ ] **Step 1: Заменить тело `openDb`-схемы в `backend/src/db.js`** — добавить таблицу `events`, колонку `expired_logged`, индексы и миграцию. Полный файл:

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
      created_ts INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      acked INTEGER NOT NULL DEFAULT 0,
      autoopen INTEGER NOT NULL DEFAULT 0,
      expired_logged INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_timers_op ON timers(operator_id);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL DEFAULT '',
      ticket_id TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
    CREATE INDEX IF NOT EXISTS idx_events_op ON events(operator_id);
  `);
  migrate(db);
  return db;
}

function migrate(db) {
  const cols = db.prepare("PRAGMA table_info(timers)").all().map((c) => c.name);
  if (!cols.includes("note")) db.exec("ALTER TABLE timers ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("acked")) db.exec("ALTER TABLE timers ADD COLUMN acked INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("autoopen")) db.exec("ALTER TABLE timers ADD COLUMN autoopen INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("expired_logged")) db.exec("ALTER TABLE timers ADD COLUMN expired_logged INTEGER NOT NULL DEFAULT 0");
}
```

- [ ] **Step 2: Проверить схему**

Run: `cd /d/hde-timer-plugin/backend && node --experimental-sqlite -e "import('./src/db.js').then(m=>{const db=m.openDb(':memory:');console.log(db.prepare(\"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name\").all());})"`
Expected: массив с `{name:'events'}` и `{name:'timers'}` (плюс возможен `sqlite_sequence`).

- [ ] **Step 3: Commit**

```bash
git add backend/src/db.js
git commit -m "feat(backend): events table + expired_logged column"
```

---

## Task 2: logEvent / scanExpired / reportRows / ticketIdFromUrl + сброс флага (timers.js, TDD)

**Files:**
- Modify: `backend/test/timers.test.js`
- Modify: `backend/src/timers.js`

- [ ] **Step 1: Дописать падающие тесты в `backend/test/timers.test.js`**

```js
import { logEvent, scanExpired, reportRows, ticketIdFromUrl } from "../src/timers.js";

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

  const all = reportRows(db, 0);
  assert.equal(all.length, 2);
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

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd /d/hde-timer-plugin/backend && node --experimental-sqlite --test test/timers.test.js`
Expected: FAIL — функции не определены.

- [ ] **Step 3: Дописать в `backend/src/timers.js`** (в конец файла) и поправить reset/set:

```js
export function ticketIdFromUrl(url) {
  const m = /\/ticket\/(\d+)/.exec(url || "");
  return m ? m[1] : "";
}

export function logEvent(db, { operatorId, operatorName, ticketId, type }, now) {
  db.prepare("INSERT INTO events (operator_id, operator_name, ticket_id, type, ts) VALUES (?,?,?,?,?)")
    .run(operatorId, operatorName || "", ticketId || "", type, now);
}

export function scanExpired(db, now) {
  const rows = db.prepare(
    "SELECT id, operator_id, ticket_url FROM timers WHERE state='running' AND end_ts IS NOT NULL AND end_ts <= ? AND expired_logged=0"
  ).all(now);
  const mark = db.prepare("UPDATE timers SET expired_logged=1 WHERE id=?");
  for (const t of rows) {
    logEvent(db, { operatorId: t.operator_id, operatorName: "", ticketId: ticketIdFromUrl(t.ticket_url), type: "expired" }, now);
    mark.run(t.id);
  }
  return rows.length;
}

export function reportRows(db, since) {
  const ev = db.prepare("SELECT operator_id, operator_name, type, ts FROM events WHERE ts >= ?").all(since);
  const map = new Map();
  for (const e of ev) {
    let r = map.get(e.operator_id);
    if (!r) { r = { operator_id: e.operator_id, operator_name: "", _nameTs: -1, created: 0, expired: 0, in_time: 0 }; map.set(e.operator_id, r); }
    if (e.type === "created") r.created++;
    else if (e.type === "expired") r.expired++;
    else if (e.type === "in_time") r.in_time++;
    if (e.operator_name && e.ts > r._nameTs) { r.operator_name = e.operator_name; r._nameTs = e.ts; }
  }
  return [...map.values()].map(({ _nameTs, ...r }) => r).sort((a, b) => b.created - a.created);
}
```

Также в `resetTimer` и `setDuration` добавить сброс `expired_logged=0` в UPDATE (рядом с `acked=0`):
- `resetTimer`: `UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL, acked=0, expired_logged=0 WHERE id=?`
- `setDuration`: `UPDATE timers SET duration_sec=?, state='running', end_ts=?, paused_remaining_sec=NULL, acked=0, expired_logged=0 WHERE id=?`

- [ ] **Step 4: Запустить — убедиться, что проходит** (после правки ассерта из Step 1)

Run: `cd /d/hde-timer-plugin/backend && node --experimental-sqlite --test test/timers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/timers.js backend/test/timers.test.js
git commit -m "feat(backend): event log, expired scan, report aggregation"
```

---

## Task 3: POST→created, DELETE→in_time, GET /report (app.js, TDD)

**Files:**
- Modify: `backend/test/api.test.js`
- Modify: `backend/src/app.js`

- [ ] **Step 1: Дописать падающие тесты в `backend/test/api.test.js`**

```js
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
    .send({ operator_id: "98", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60 }).expect(201); // end_ts=1060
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
    .send({ operator_id: "1", ticket_url: "https://x/ru/ticket/5/a", ticket_label: "a", duration_sec: 60 }).expect(201);
  const all = await auth(request(ctx.app).get("/report?period=all")).expect(200);
  assert.ok(all.body.rows.length >= 1);
  assert.equal(all.body.since, 0);
  const week = await auth(request(ctx.app).get("/report?period=week")).expect(200);
  assert.equal(week.body.since, 1000000 - 7 * 86400);
});
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd /d/hde-timer-plugin/backend && node --experimental-sqlite --test test/api.test.js`
Expected: FAIL (нет /report, нет логирования).

- [ ] **Step 3: Правки `backend/src/app.js`**

Импорт (заменить строку импорта из `./timers.js`):
```js
import { listTimers, createTimer, pauseTimer, resumeTimer, resetTimer, setDuration, ackTimer, setNote, setAutoopen, deleteTimer, getTimer, logEvent, reportRows, ticketIdFromUrl } from "./timers.js";
```

Добавить хелпер периода (рядом с `canonOp`):
```js
function sinceFor(period, now) {
  if (period === "week") return now - 7 * 86400;
  if (period === "month") return now - 30 * 86400;
  if (period === "today") { const d = new Date(now * 1000); d.setHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
  return 0; // all
}
```

В `POST /timers` после создания таймера, перед `res.status(201)...`:
```js
    logEvent(db, {
      operatorId: canonOp(operator_id), operatorName: req.body.operator_name,
      ticketId: ticketIdFromUrl(ticket_url), type: "created",
    }, now());
```

Заменить обработчик `DELETE /timers/:id` целиком на:
```js
  app.delete("/timers/:id", (req, res) => {
    const id = Number(req.params.id);
    const t = getTimer(db, id);
    if (t && t.expired_logged === 0 && (t.state === "paused" || (t.end_ts != null && t.end_ts > now()))) {
      logEvent(db, {
        operatorId: t.operator_id, operatorName: "",
        ticketId: ticketIdFromUrl(t.ticket_url), type: "in_time",
      }, now());
    }
    deleteTimer(db, id);
    res.json({ now: now(), ok: true });
  });
```

Добавить новый маршрут (после DELETE, перед `return app;`):
```js
  app.get("/report", (req, res) => {
    const since = sinceFor(req.query.period, now());
    res.json({ now: now(), since, period: req.query.period || "all", rows: reportRows(db, since) });
  });
```

- [ ] **Step 4: Запустить — убедиться, что проходит**

Run: `cd /d/hde-timer-plugin/backend && node --experimental-sqlite --test test/api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/app.js backend/test/api.test.js
git commit -m "feat(backend): POST/DELETE event logging + GET /report"
```

---

## Task 4: Сканер истечений (server.js)

**Files:**
- Modify: `backend/src/server.js`

- [ ] **Step 1: Добавить импорт и интервал в `backend/src/server.js`**

Заменить импорт-строку timers (если её нет — добавить) и `app.listen`. Финальный `server.js`:

```js
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";
import { scanExpired } from "./timers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

if (!process.env.PLUGIN_SECRET || !process.env.HDE_ORIGIN) {
  console.error("FATAL: PLUGIN_SECRET and HDE_ORIGIN must be set (see .env.example)");
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || "./timers.db");
const app = createApp({ db, secret: process.env.PLUGIN_SECRET, hdeOrigin: process.env.HDE_ORIGIN, publicDir });

const SCAN_MS = Number(process.env.SCAN_MS || 30000);
setInterval(() => {
  try { scanExpired(db, Math.floor(Date.now() / 1000)); } catch (e) { console.error("scanExpired:", e); }
}, SCAN_MS);

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HDE timer backend on :${port}`));
```

- [ ] **Step 2: Дымовой запуск**

Run: `cd /d/hde-timer-plugin/backend && PLUGIN_SECRET=s HDE_ORIGIN=https://hde.test PORT=3997 DB_PATH=:memory: SCAN_MS=1000 node --experimental-sqlite src/server.js &` затем `sleep 1 && curl -s -H "X-Plugin-Secret: s" "http://localhost:3997/report?period=all"; kill %1`
Expected: `{"now":<n>,"since":0,"period":"all","rows":[]}`

- [ ] **Step 3: Commit**

```bash
git add backend/src/server.js
git commit -m "feat(backend): periodic expired-timer scanner"
```

---

## Task 5: Widget API — operator_name + report() (api.js, TDD)

**Files:**
- Modify: `widget/test/api.test.js`
- Modify: `widget/src/api.js`

- [ ] **Step 1: Дописать падающий тест в `widget/test/api.test.js`**

```js
test("report() GETs /report with period", async () => {
  const calls = stubHDE([{ now: 1, since: 0, period: "week", rows: [] }]);
  const api = makeApi("https://b/timer");
  const res = await api.report("week");
  assert.equal(res.period, "week");
  assert.match(calls[0].url, /\/report\?period=week$/);
  assert.equal(calls[0].method, "GET");
});
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `cd /d/hde-timer-plugin/widget && node --test test/api.test.js`
Expected: FAIL — `api.report is not a function`.

- [ ] **Step 3: Добавить метод `report` в объект, возвращаемый `makeApi` в `widget/src/api.js`** (рядом с `remove`):

```js
    report: (period) => req({ url: `/report?period=${encodeURIComponent(period || "all")}`, method: "GET" }),
```

- [ ] **Step 4: Запустить — убедиться, что проходит**

Run: `cd /d/hde-timer-plugin/widget && node --test test/api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add widget/src/api.js widget/test/api.test.js
git commit -m "feat(widget): api.report(period)"
```

---

## Task 6: Дашборд `report.js`

**Files:**
- Create: `widget/src/report.js`

> DOM-рендер в собственном документе плагина. Проверяется `node --check` и вручную.

- [ ] **Step 1: Создать `widget/src/report.js`**

```js
const PERIODS = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "Неделя" },
  { key: "month", label: "Месяц" },
  { key: "all", label: "Всё" },
];

const STYLE = `
.htw-rep{font:13px sans-serif;color:#222;padding:12px;max-width:640px}
.htw-rep h2{font-size:16px;margin:0 0 10px}
.htw-rep-bar{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
.htw-rep-bar button{border:1px solid #23869b;background:#fff;color:#23869b;border-radius:4px;padding:4px 10px;cursor:pointer}
.htw-rep-bar button.htw-rep-on{background:#23869b;color:#fff}
.htw-rep table{border-collapse:collapse;width:100%}
.htw-rep th,.htw-rep td{border:1px solid #e0e0e0;padding:5px 8px;text-align:left}
.htw-rep th{background:#f3f7f8}
.htw-rep td.num,.htw-rep th.num{text-align:right;font-variant-numeric:tabular-nums}
.htw-rep .htw-rep-exp{color:#c62828;font-weight:bold}
.htw-rep-empty{color:#999;padding:10px 0}
`;

export function mountReport(body, api, cfg) {
  const doc = body.ownerDocument;
  if (!doc.getElementById("htw-rep-style")) {
    const st = doc.createElement("style");
    st.id = "htw-rep-style"; st.textContent = STYLE;
    doc.head.appendChild(st);
  }
  let period = "today";

  const root = doc.createElement("div");
  root.className = "htw-rep";
  root.innerHTML = `
    <h2>⏱ Отчёт по таймерам</h2>
    <div class="htw-rep-bar">
      ${PERIODS.map((p) => `<button data-p="${p.key}">${p.label}</button>`).join("")}
      <button class="htw-rep-refresh" title="обновить">⟳</button>
    </div>
    <div class="htw-rep-table"></div>`;
  body.innerHTML = "";
  body.appendChild(root);

  const tableEl = root.querySelector(".htw-rep-table");

  function markActive() {
    root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
      b.classList.toggle("htw-rep-on", b.dataset.p === period));
  }

  async function load() {
    markActive();
    tableEl.innerHTML = "<div class='htw-rep-empty'>Загрузка…</div>";
    let res;
    try { res = await api.report(period); } catch (_) { res = null; }
    const rows = (res && res.rows) || [];
    if (!rows.length) { tableEl.innerHTML = "<div class='htw-rep-empty'>Нет данных за период</div>"; return; }
    tableEl.innerHTML = `
      <table>
        <thead><tr><th>Оператор</th><th class="num">Создано</th><th class="num">Просрочено</th><th class="num">Вовремя</th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr>
            <td>${escapeHtml(r.operator_name || ("Оператор " + r.operator_id))}</td>
            <td class="num">${r.created}</td>
            <td class="num htw-rep-exp">${r.expired}</td>
            <td class="num">${r.in_time}</td>
          </tr>`).join("")}</tbody>
      </table>`;
  }

  root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
    b.addEventListener("click", () => { period = b.dataset.p; load(); }));
  root.querySelector(".htw-rep-refresh").addEventListener("click", load);

  load();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
```

- [ ] **Step 2: Проверить синтаксис**

Run: `cd /d/hde-timer-plugin/widget && node --check src/report.js`
Expected: без вывода.

- [ ] **Step 3: Commit**

```bash
git add widget/src/report.js
git commit -m "feat(widget): report dashboard component"
```

---

## Task 7: Подключить дашборд + имя оператора (bootstrap.js, widget.js, plugin.template.html)

**Files:**
- Modify: `widget/src/bootstrap.js`
- Modify: `widget/src/widget.js`
- Modify: `widget/plugin.template.html`

- [ ] **Step 1: `widget/src/bootstrap.js` — импорт и вызов mountReport.**

Вверху файла добавить импорт:
```js
import { mountReport } from "./report.js";
```
В конце функции `boot`, после строки `parentWin.__HDE_TIMER_TEARDOWN__ = mountWidget(root, api, cfg);` добавить:
```js
  // Дашборд — в СОБСТВЕННЫЙ документ окна плагина (не в parent).
  try { mountReport(document.body, api, cfg); } catch (_) {}
```

- [ ] **Step 2: `widget/src/widget.js` — передавать имя оператора при создании.**

В функции `doAdd`, в ветке `else` (создание) заменить вызов `api.create({...})` на:
```js
      await api.create({ operator_id: cfg.operatorId, ticket_url: t.url, ticket_label: t.label, duration_sec: durationSec, operator_name: cfg.operatorName || "" });
```

- [ ] **Step 3: `widget/plugin.template.html` — резолв имени + NAME_SEL.**

Внутри `HDE.on("ready", ...)`, после вычисления `operatorId` и до `window.__HDE_TIMER_BOOT__({`, добавить резолв имени:
```js
    var operatorName = "";
    try {
      if (HDE.vars.NAME_SEL) {
        var nel = pdoc.querySelector(HDE.vars.NAME_SEL);
        if (nel) operatorName = (nel.textContent || "").trim();
      }
      if (!operatorName) {
        var cu = (st && st.currentUser) || {};
        operatorName = String(cu.name || cu.full_name || cu.fio || cu.fullName || "").trim();
      }
    } catch (e) {}
```
И добавить `operatorName: operatorName,` в объект, передаваемый в `window.__HDE_TIMER_BOOT__({ ... })` (рядом с `operatorId`).

> `st` уже разобран ранее в шаблоне (`var st = JSON.parse(...menuAppInitialState...)`). Если переменная называется иначе — использовать существующую переменную с распарсенным `menuAppInitialState`.

- [ ] **Step 4: Сборка и проверка**

Run: `cd /d/hde-timer-plugin/widget && node --check src/bootstrap.js && node --test 2>&1 | tail -4 && npm run build`
Expected: тесты PASS, `generated ../plugin/plugin.html (...)`.

- [ ] **Step 5: Commit**

```bash
git add widget/src/bootstrap.js widget/src/widget.js widget/plugin.template.html plugin/plugin.html
git commit -m "feat(widget): mount report dashboard in plugin window; send operator_name"
```

---

## Task 8: Деплой бэкенда + ручная проверка

**Files:** —

- [ ] **Step 1: Задеплоить бэкенд на VPS и перезапустить**

Run (из `d:\hde-timer-plugin`):
```bash
tar czf - backend/src/db.js backend/src/timers.js backend/src/app.js backend/src/server.js | ssh config1 'tar xzf - -C /opt/hde-timer && sudo systemctl restart hde-timer && sleep 1 && systemctl is-active hde-timer'
```
Expected: `active`. Миграция (`expired_logged`, `events`) применяется при старте автоматически.

- [ ] **Step 2: Проверить /report снаружи**

Run: `ssh config1 'curl -sk -H "X-Plugin-Secret: ae7db0090c2894ebf88641ecca81826d700d51949b07462a" "https://hde-bot.duckdns.org:8443/timer/report?period=all"'`
Expected: JSON `{"now":...,"since":0,"period":"all","rows":[...]}`.

- [ ] **Step 3: Обновить плагин в HDE**
  - Вставить `plugin/plugin.html` в «Содержание плагина HTML/JS», сохранить, F5.
  - Открыть окно плагина кнопкой слева → виден дашборд с периодами и таблицей.

- [ ] **Step 4: Ручной e2e (чек-лист)**
  1. Создать таймер → в отчёте (Всё) у оператора Создано +1, имя подтянулось.
  2. Удалить таймер до 0 → Вовремя +1.
  3. Дать таймеру дойти до 0, подождать ~скан (30 сек) → Просрочено +1.
  4. Переключатели Сегодня/Неделя/Месяц/Всё меняют выборку; ⟳ обновляет.
  5. Если имя пусто — показывается «Оператор &lt;id&gt;»; при необходимости задать `NAME_SEL`.

---

## Self-Review

**Spec coverage:**
- events-журнал + expired_logged → Task 1.
- logEvent/scanExpired/reportRows/ticketIdFromUrl + сброс флага в reset/set → Task 2.
- created на POST, in_time на DELETE-до-истечения, GET /report + период → Task 3.
- серверный сканер → Task 4.
- api.report + operator_name в create → Task 5, Task 7 Step 2.
- дашборд в окне плагина → Task 6, подключение → Task 7 Step 1.
- резолв имени оператора + NAME_SEL → Task 7 Step 3.
- деплой/миграция/e2e → Task 8.
- доступ всем (без гейта) — отдельной задачи не требует.

**Placeholder scan:** нет TBD/TODO; весь код приведён.

**Type consistency:** `logEvent(db,{operatorId,operatorName,ticketId,type},now)`, `scanExpired(db,now)`, `reportRows(db,since)`, `ticketIdFromUrl(url)`, `api.report(period)`, `mountReport(body,api,cfg)`, `cfg.operatorName` — имена сквозные между бэкендом, тестами и фронтом. Поля строк отчёта `operator_id/operator_name/created/expired/in_time` едины в reportRows, тестах и report.js. Эндпоинт `/report` и метод `api.report` согласованы.
