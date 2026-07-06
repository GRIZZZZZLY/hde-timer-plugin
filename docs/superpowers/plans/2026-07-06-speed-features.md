# Speed Features (extend / notes / presets / hotkeys) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Кластер «Скорость» для hde-timer-plugin: кнопка «+5м» на карточке (backend action `extend`), заметки к таймеру, настраиваемые пресеты быстрых кнопок, хоткеи Alt+1..4.

**Architecture:** Backend получает один новый PATCH-action `extend` (чистая семантика: сдвиг дедлайна без изменения `duration_sec`). Всё остальное — фронт: виджет (widget/src/widget.js, монтируется в страницу HDE), окно плагина (report.js — вкладка «Настройки»), стили (bootstrap.js). Пресеты/хоткеи живут в localStorage, применение — через существующий механизм ремоунта `__HDE_TIMER_SET_ENABLED__`.

**Tech Stack:** Node.js + Express + node:sqlite (`--experimental-sqlite`), тесты `node --test` + supertest (backend) / `node --test` (widget, чистые функции), esbuild → `plugin/plugin.html`.

## Global Constraints

- Фоновая сетевая нагрузка на HDE: +0 запросов. Новые действия (extend, note) — 1 запрос по явному клику.
- `extend_sec`: целое, `1..86400`, иначе 400 `{error:"invalid extend"}`.
- Пресеты: строка `"10,15,30"` в `localStorage["htw-presets"]` (не JSON); 1–4 целых `1..1440`; дефолт `[10,15,30]`.
- Доп-функции по умолчанию ВЫКЛЮЧЕНЫ, включаются тумблерами во вкладке «Настройки»:
  `htw-ext-on === "1"` → «+5м»; `htw-notes-on === "1"` → заметки (✎ + строка);
  `htw-hotkeys === "1"` → хоткеи. Любое другое значение/отсутствие ключа = выключено.
- Спека: `docs/superpowers/specs/2026-07-06-speed-features-design.md`.
- Widget-код — ES-модули (бандлится esbuild, target es2019); в браузере исполняется в iframe плагина, DOM виджета — в родительской странице (`pwin`).
- Команды: backend — `cd backend && npm test`; widget — `cd widget && npm test`, сборка `cd widget && npm run build` (перегенерирует `plugin/plugin.html` и `docs/dev-harness-frame.html`).

---

### Task 1: backend `extendTimer` (timers.js)

**Files:**
- Modify: `backend/src/timers.js` (после `setDuration`, ~строка 55)
- Test: `backend/test/timers.test.js`

**Interfaces:**
- Consumes: `getTimer(db, id)` (уже есть).
- Produces: `extendTimer(db, id, extendSec, now) -> timerRow | null`. running: `end_ts = max(end_ts, now) + extendSec`; paused: `paused_remaining_sec += extendSec`; оба: `acked=0, expired_logged=0`; `duration_sec` не меняется. Task 2 зовёт её из app.js.

- [ ] **Step 1: Write the failing tests**

В `backend/test/timers.test.js` расширить импорт (строки 4–6) — добавить `extendTimer` и `ackTimer`:

```js
import { logEvent, scanExpired, reportRows, ticketIdFromUrl } from "../src/timers.js";
import { extendTimer, ackTimer } from "../src/timers.js";
```

В конец файла:

```js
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npm test`
Expected: FAIL — `SyntaxError: The requested module '../src/timers.js' does not provide an export named 'extendTimer'`

- [ ] **Step 3: Implement `extendTimer`**

В `backend/src/timers.js` после `setDuration` (после строки 55):

```js
// Продлить: сдвигает дедлайн на extendSec, базу duration_sec не трогает.
// Просроченному даёт extendSec от «сейчас» (не от старого end_ts); на паузе —
// увеличивает замороженный остаток. acked/expired_logged сбрасываются, как у reset.
export function extendTimer(db, id, extendSec, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "paused") {
    db.prepare("UPDATE timers SET paused_remaining_sec = paused_remaining_sec + ?, acked=0, expired_logged=0 WHERE id=?")
      .run(extendSec, id);
  } else {
    db.prepare("UPDATE timers SET end_ts=?, acked=0, expired_logged=0 WHERE id=?")
      .run(Math.max(t.end_ts, now) + extendSec, id);
  }
  return getTimer(db, id);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npm test`
Expected: PASS, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add backend/src/timers.js backend/test/timers.test.js
git commit -m "feat(backend): extendTimer — shift deadline without touching duration base"
```

---

### Task 2: backend PATCH action `extend` (app.js)

**Files:**
- Modify: `backend/src/app.js` (PATCH `/timers/:id`, строки ~98–116)
- Test: `backend/test/api.test.js`

**Interfaces:**
- Consumes: `extendTimer(db, id, extendSec, now)` из Task 1.
- Produces: `PATCH /timers/:id` c body `{action:"extend", extend_sec}` → 200 `{now, timer}`; 400 при невалидном `extend_sec`; 404 при неизвестном id. Widget (Task 4) шлёт `api.action(id, "extend", {extend_sec: 300})`.

- [ ] **Step 1: Write the failing test**

В конец `backend/test/api.test.js`:

```js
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

  // валидация и 404
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 0 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: -5 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 1.5 }).expect(400);
  await auth(request(ctx.app).patch(`/timers/${id}`)).send({ action: "extend", extend_sec: 86401 }).expect(400);
  await auth(request(ctx.app).patch("/timers/9999")).send({ action: "extend", extend_sec: 300 }).expect(404);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npm test`
Expected: FAIL — extend уходит в ветку `invalid action`, ответ 400 вместо 200.

- [ ] **Step 3: Implement route branch**

В `backend/src/app.js`:

1. В импорт из `./timers.js` (вверху файла) добавить `extendTimer`.
2. Строку деструктуризации PATCH (~100) заменить:

```js
const { action, duration_sec, extend_sec, note, autoopen } = req.body || {};
```

3. После ветки `action === "set"` (перед `else { return res.status(400)...`):

```js
    else if (action === "extend") {
      if (!Number.isInteger(extend_sec) || extend_sec <= 0 || extend_sec > 86400) {
        return res.status(400).json({ error: "invalid extend" });
      }
      timer = extendTimer(db, id, extend_sec, now());
    }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npm test`
Expected: PASS, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add backend/src/app.js backend/test/api.test.js
git commit -m "feat(backend): PATCH action extend with 1..86400 validation"
```

---

### Task 3: `parsePresets` (widget/format.js)

**Files:**
- Modify: `widget/src/format.js` (в конец файла)
- Test: `widget/test/format.test.js`

**Interfaces:**
- Produces: `parsePresets(raw: any) -> number[] | null` — строка `"10, 15,30"` → `[10,15,30]` (1–4 целых, 1..1440), иначе `null`. Используют Task 5 (report.js) и Task 6 (widget.js).

- [ ] **Step 1: Write the failing test**

В `widget/test/format.test.js` добавить `parsePresets` в импорт из `../src/format.js` и в конец файла:

```js
test("parsePresets: comma string -> 1..4 ints within 1..1440, else null", () => {
  assert.deepEqual(parsePresets("10,15,30"), [10, 15, 30]);
  assert.deepEqual(parsePresets(" 5 , 45 "), [5, 45]);
  assert.deepEqual(parsePresets("90"), [90]);
  assert.deepEqual(parsePresets("1,2,3,4"), [1, 2, 3, 4]);
  assert.equal(parsePresets("1,2,3,4,5"), null); // больше 4
  assert.equal(parsePresets("0,10"), null);      // меньше 1
  assert.equal(parsePresets("10,1441"), null);   // больше 1440
  assert.equal(parsePresets("10.5"), null);      // дробное
  assert.equal(parsePresets("abc"), null);
  assert.equal(parsePresets(""), null);
  assert.equal(parsePresets(null), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd widget && npm test`
Expected: FAIL — `does not provide an export named 'parsePresets'`

- [ ] **Step 3: Implement**

В конец `widget/src/format.js`:

```js
// "10, 15,30" → [10,15,30]: 1–4 целых минут 1..1440, иначе null (возьмётся дефолт)
export function parsePresets(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parts = raw.split(",").map((s) => s.trim());
  if (parts.length > 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 1440)) return null;
  return nums;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd widget && npm test`
Expected: PASS, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add widget/src/format.js widget/test/format.test.js
git commit -m "feat(widget): parsePresets — validated comma-list of quick-button minutes"
```

---

### Task 4: кнопка «+5м» на карточке (widget)

**Files:**
- Modify: `widget/src/widget.js` — функция `card()` и обработчик кликов `listEl`
- Modify: `widget/src/bootstrap.js` — константа `STYLE`

**Interfaces:**
- Consumes: `PATCH extend` из Task 2 (`api.action(id, "extend", {extend_sec: 300})` — `api.action` уже передаёт произвольные поля).
- Produces: на каждой карточке всегда видимая пилюля `+5м` (`data-act="extend"`, класс `.htw-ext`).

- [ ] **Step 1: Add button to card markup**

В `widget/src/widget.js`, в `card()`, внутри `<div class="htw-meta">` сразу после `<span>${meta}</span>` (перед кнопкой «Погасить ✓»):

```js
        <button data-act="extend" class="htw-ext" title="продлить на 5 минут" aria-label="продлить на 5 минут">+5м</button>
```

- [ ] **Step 2: Add click branch**

В обработчике `listEl.addEventListener("click", ...)` перед веткой `act === "pause"`:

```js
    } else if (act === "extend") {
      fired.delete(id);   // повторная сработка после продления снова оповестит
      opened.delete(id);  // и авто-открытие сможет повториться
      await api.action(id, "extend", { extend_sec: 300 });
```

(ветка проваливается в общий `await refresh()` в конце обработчика, как pause/reset).

- [ ] **Step 3: Add CSS**

В `widget/src/bootstrap.js`, в `STYLE` после блока `.htw-ack:hover{...}`:

```css
.htw-ext{border:1px solid #cfe0e5;background:#f4f9fa;color:#1a6a7c;border-radius:14px;font-size:11px;font-weight:600;padding:1px 8px;cursor:pointer;white-space:nowrap}
.htw-ext:hover{background:#23869b;border-color:#23869b;color:#fff}
```

- [ ] **Step 4: Tests + build**

Run: `cd widget && npm test && npm run build`
Expected: PASS (регрессий нет), `generated ../plugin/plugin.html`.

- [ ] **Step 5: Commit**

```bash
git add widget/src/widget.js widget/src/bootstrap.js plugin/plugin.html docs/dev-harness-frame.html
git commit -m "feat(widget): +5m pill on card — one-click extend"
```

---

### Task 5: заметки к таймеру (widget)

**Files:**
- Modify: `widget/src/widget.js` — разметка `root.innerHTML`, `card()`, обработчик `listEl`, блок редактора
- Modify: `widget/src/bootstrap.js` — `STYLE`

**Interfaces:**
- Consumes: backend `action:"note"` (уже есть, правок не нужно): `api.action(id, "note", {note: string})`; пустая строка удаляет заметку.
- Produces: строка заметки на карточке (`.htw-note`), кнопка `✎` (`data-act="note-edit"`), панель редактора над списком (`.htw-note-edit`).

- [ ] **Step 1: Add editor panel markup**

В `root.innerHTML` (widget.js), после блока `<div class="htw-confirm" hidden>...</div>`:

```html
      <div class="htw-note-edit" hidden>
        <div class="htw-note-title"></div>
        <div class="htw-note-row">
          <input class="htw-note-in" type="text" maxlength="200" placeholder="заметка" />
          <button class="htw-note-save" title="сохранить">✓</button>
          <button class="htw-note-cancel" title="отмена">✕</button>
        </div>
      </div>
```

- [ ] **Step 2: Editor logic**

После блока `$(".htw-c-no").addEventListener(...)` в widget.js:

```js
  // ── заметки: редактор над списком (карточки перерисовываются каждую секунду,
  // поэтому input внутри карточки жил бы меньше секунды) ──────────────────────
  const notePanel = $(".htw-note-edit");
  const noteTitle = $(".htw-note-title");
  const noteIn = $(".htw-note-in");
  let noteEditId = null;
  function openNoteEditor(t) {
    noteEditId = t.id;
    noteTitle.textContent = `Заметка к «${t.ticket_label}»`;
    noteIn.value = t.note || "";
    notePanel.hidden = false;
    noteIn.focus();
  }
  function closeNoteEditor() { noteEditId = null; notePanel.hidden = true; }
  async function saveNote() {
    const id = noteEditId;
    closeNoteEditor();
    if (id == null) return;
    await api.action(id, "note", { note: noteIn.value.trim() });
    await refresh();
  }
  $(".htw-note-save").addEventListener("click", saveNote);
  $(".htw-note-cancel").addEventListener("click", closeNoteEditor);
  noteIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveNote();
    else if (e.key === "Escape") closeNoteEditor();
  });
```

- [ ] **Step 3: Card — note line + edit button**

В `card()`:

1. После `</div>` строки `.htw-row1` (перед `<div class="htw-meta">`):

```js
      ${t.note ? `<div class="htw-note" title="${escapeAttr(t.note)}">${escapeHtml(t.note)}</div>` : ""}
```

2. В `.htw-actions` первой кнопкой (перед `data-act="open"`):

```js
          <button data-act="note-edit" title="заметка" aria-label="заметка">✎</button>
```

- [ ] **Step 4: Click branch (без refresh)**

В обработчике `listEl` перед веткой `act === "extend"`:

```js
    } else if (act === "note-edit") {
      const t = timers.find((x) => x.id === id);
      if (t) openNoteEditor(t);
      return; // локальное действие, без сети и refresh
```

- [ ] **Step 5: CSS**

В `STYLE` (bootstrap.js), после `.htw-ext:hover{...}`:

```css
.htw-note{font-size:11px;color:#7d8f98;font-style:italic;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.htw-note-edit{background:#f4f9fa;border:1px solid #d6e6ea;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:12px}
.htw-note-edit[hidden]{display:none}
.htw-note-title{margin-bottom:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#33424a;font-weight:600}
.htw-note-row{display:flex;gap:6px}
.htw-note-in{flex:1;min-width:0;padding:4px 8px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-note-save{background:#23869b;color:#fff;border:none;border-radius:6px;padding:4px 10px;cursor:pointer}
.htw-note-cancel{background:none;border:1px solid #cfe0e5;color:#5a6b74;border-radius:6px;padding:4px 10px;cursor:pointer}
```

- [ ] **Step 6: Tests + build**

Run: `cd widget && npm test && npm run build`
Expected: PASS, сборка ок.

- [ ] **Step 7: Commit**

```bash
git add widget/src/widget.js widget/src/bootstrap.js plugin/plugin.html docs/dev-harness-frame.html
git commit -m "feat(widget): timer notes — display on card, edit panel above list"
```

---

### Task 6: пресеты, хоткеи и feature-флаги доп-функций (widget + настройки)

**Files:**
- Modify: `widget/src/widget.js` — замена `QUICK`, feature-флаги (+5м/заметки), хоткеи, teardown
- Modify: `widget/src/report.js` — вкладка «Настройки», импорт `parsePresets`

**Interfaces:**
- Consumes: `parsePresets` из Task 3; `win.__HDE_TIMER_IS_ENABLED__()` / `win.__HDE_TIMER_SET_ENABLED__(true)` (уже есть в bootstrap.js); разметка карточки из Task 4 (кнопка `+5м`, `.htw-ext`) и Task 5 (строка `.htw-note`, кнопка `✎` `data-act="note-edit"`).
- Produces: `localStorage["htw-presets"]="10,15,30"`, `localStorage["htw-ext-on"]`, `localStorage["htw-notes-on"]`, `localStorage["htw-hotkeys"]` — все флаги «вкл» только при `"1"`, дефолт выкл. Виджет читает всё при mount.

- [ ] **Step 1: Presets + флаги in widget**

В `widget/src/widget.js`:

1. В импорт из `./format.js` добавить `parsePresets`.
2. Удалить строку `const QUICK = [10, 15, 30];`.
3. В начале `mountWidget` (после объявления `const floating = ...`):

```js
  function lsGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  const presets = parsePresets(lsGet("htw-presets")) || [10, 15, 30];
  // Доп-функции по умолчанию выключены; включаются во вкладке «Настройки» (ремоунт применяет)
  const extOn = lsGet("htw-ext-on") === "1";     // кнопка «+5м» на карточке
  const notesOn = lsGet("htw-notes-on") === "1"; // заметки: ✎ и строка на карточке
```

4. В `root.innerHTML` заменить строку с `QUICK.map(...)` на:

```js
        ${presets.map((m, i) => `<button class="htw-q" data-min="${m}" title="${m} мин (Alt+${i + 1})">${m}м</button>`).join("")}
```

- [ ] **Step 2: Гейтинг +5м и заметок в card()**

В `card()` (widget.js):

1. Кнопку `+5м` (из Task 4) обернуть флагом:

```js
        ${extOn ? `<button data-act="extend" class="htw-ext" title="продлить на 5 минут" aria-label="продлить на 5 минут">+5м</button>` : ""}
```

2. Строку заметки (из Task 5) — добавить условие `notesOn`:

```js
      ${notesOn && t.note ? `<div class="htw-note" title="${escapeAttr(t.note)}">${escapeHtml(t.note)}</div>` : ""}
```

3. Кнопку `✎` (из Task 5) обернуть флагом:

```js
          ${notesOn ? `<button data-act="note-edit" title="заметка" aria-label="заметка">✎</button>` : ""}
```

Обработчики кликов не трогаем: скрытая кнопка не кликается, гейт по разметке достаточен.

- [ ] **Step 3: Hotkeys (дефолт ВЫКЛ)**

Там же, после блока хендлеров `.htw-attime-go` (перед `// ── действия по карточкам`):

```js
  // ── хоткеи Alt+1..4: пресет на открытый тикет; включаются в настройках ─────
  function onHotkey(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const n = ["1", "2", "3", "4"].indexOf(e.key);
    if (n < 0 || n >= presets.length) return;
    const el = e.target;
    const tag = ((el && el.tagName) || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || (el && el.isContentEditable)) return;
    e.preventDefault();
    doAdd(presets[n] * 60);
  }
  if (lsGet("htw-hotkeys") === "1") pwin.document.addEventListener("keydown", onHotkey);
```

В teardown (возвращаемая функция в конце `mountWidget`, рядом с `removeEventListener("visibilitychange", ...)`):

```js
    pwin.document.removeEventListener("keydown", onHotkey);
```

- [ ] **Step 4: Settings tab**

В `widget/src/report.js`:

1. Вверху добавить импорт:

```js
import { parsePresets } from "./format.js";
```

2. Заменить pane настроек в `root.innerHTML`:

```html
    <div class="htw-pane" data-pane="settings" hidden>
      <label class="htw-rep-toggle"><input type="checkbox" class="htw-rep-enable"> Показывать виджет таймеров в сайдбаре</label>
      <div class="htw-set-row">
        <label>Быстрые кнопки, мин (через запятую, до 4):</label>
        <input type="text" class="htw-set-presets" />
        <button class="htw-set-save">Сохранить</button>
      </div>
      <div class="htw-set-group">Доп-функции (по умолчанию выключены):</div>
      <label class="htw-rep-toggle"><input type="checkbox" class="htw-set-ext"> Кнопка «+5м» на карточке таймера</label>
      <label class="htw-rep-toggle"><input type="checkbox" class="htw-set-notes"> Заметки к таймерам (✎ на карточке)</label>
      <label class="htw-rep-toggle"><input type="checkbox" class="htw-set-hotkeys"> Хоткеи Alt+1..4 — пресет на открытый тикет</label>
    </div>
```

3. После блока с `enableCb` добавить:

```js
  // ── Настройки: пресеты, доп-функции, хоткеи (localStorage; применение — ремоунт) ─
  const presetsIn = root.querySelector(".htw-set-presets");
  const extCb = root.querySelector(".htw-set-ext");
  const notesCb = root.querySelector(".htw-set-notes");
  const hotkeysCb = root.querySelector(".htw-set-hotkeys");
  function lsGet(k) { try { return win.localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { win.localStorage.setItem(k, v); } catch (_) {} }
  presetsIn.value = (parsePresets(lsGet("htw-presets")) || [10, 15, 30]).join(",");
  extCb.checked = lsGet("htw-ext-on") === "1";
  notesCb.checked = lsGet("htw-notes-on") === "1";
  hotkeysCb.checked = lsGet("htw-hotkeys") === "1";
  // Ремоунт применяет изменения сразу — но только если виджет включён,
  // иначе сохранение настроек «оживило» бы выключенный виджет.
  function remountWidget() {
    if (typeof win.__HDE_TIMER_IS_ENABLED__ === "function" && win.__HDE_TIMER_IS_ENABLED__() && win.__HDE_TIMER_SET_ENABLED__) {
      win.__HDE_TIMER_SET_ENABLED__(true);
    }
  }
  function bindFlag(cb, key) {
    cb.addEventListener("change", () => { lsSet(key, cb.checked ? "1" : "0"); remountWidget(); });
  }
  bindFlag(extCb, "htw-ext-on");
  bindFlag(notesCb, "htw-notes-on");
  bindFlag(hotkeysCb, "htw-hotkeys");
  root.querySelector(".htw-set-save").addEventListener("click", () => {
    const arr = parsePresets(presetsIn.value);
    if (!arr) { presetsIn.style.borderColor = "red"; return; }
    presetsIn.style.borderColor = "";
    presetsIn.value = arr.join(",");
    lsSet("htw-presets", arr.join(","));
    remountWidget();
  });
```

4. В `STYLE` report.js (вместе с `.htw-set-row` из шага ниже):

```css
.htw-set-group{margin:14px 0 4px;font-weight:bold;font-size:12px;color:#555}
```

4. В `STYLE` report.js (в конец константы):

```css
.htw-set-row{display:flex;flex-direction:column;gap:6px;margin:14px 0;max-width:340px}
.htw-set-row input{padding:4px 8px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-set-row button{align-self:flex-start;background:#23869b;color:#fff;border:none;border-radius:4px;padding:4px 12px;cursor:pointer}
```

- [ ] **Step 4: Tests + build**

Run: `cd widget && npm test && npm run build`
Expected: PASS, сборка ок.

- [ ] **Step 5: Commit**

```bash
git add widget/src/widget.js widget/src/report.js plugin/plugin.html docs/dev-harness-frame.html
git commit -m "feat(widget): custom quick presets + Alt+1..4 hotkeys with settings tab"
```

---

### Task 7: dev-стенд — extend/note в стабе

**Files:**
- Modify: `docs/dev-hde-stub.js` — функция `patch()` и сид

**Interfaces:**
- Produces: стаб понимает `action:"extend"` и `action:"note"`; сид-таймер id=2 имеет заметку — все фичи видны в docs/dev-harness.html без HDE.

- [ ] **Step 1: Stub actions**

В `docs/dev-hde-stub.js`, в `patch()` перед строкой `return t;`:

```js
    else if (a === "extend") {
      var add = data.extend_sec || 0;
      if (t.state === "paused") t.paused_remaining_sec += add;
      else t.end_ts = Math.max(t.end_ts, now()) + add;
      t.acked = 0;
    }
    else if (a === "note") { t.note = data.note || ""; }
```

- [ ] **Step 2: Seed note**

Сид-таймеру id=2 добавить поле:

```js
note: "перезвонить по счёту 1042",
```

- [ ] **Step 3: Rebuild frame + manual check**

Run: `cd widget && npm run build`
Затем открыть `docs/dev-harness.html` (Firefox — можно file://; Chrome — через `python -m http.server` в docs/). Проверить руками:
- Дефолт: `+5м` и `✎` НЕ видны, Alt+1 не срабатывает (флаги выключены).
- Настройки → включить все три тумблера доп-функций → элементы появились без перезагрузки.
- `+5м` на идущем: время +5:00, «из 15 мин» не изменилось; на просроченном: остаток становится ровно 5:00, мигание снято.
- `✎` → панель с текущей заметкой → правка → Enter → заметка на карточке; пустая строка убирает.
- Настройки → «5,20,45» → Сохранить → кнопки виджета сменились сразу; Alt+1 ставит 5 мин; тумблер хоткеев выключает.

- [ ] **Step 4: Commit**

```bash
git add docs/dev-hde-stub.js docs/dev-harness-frame.html
git commit -m "chore(dev): stub extend/note actions + seeded note"
```

---

### Task 8: финальная проверка и деплой

**Files:**
- Не меняет код; прогоны, сборка, выкладка.

- [ ] **Step 1: Full test pass**

Run: `cd backend && npm test && cd ../widget && npm test`
Expected: оба набора PASS, 0 fail.

- [ ] **Step 2: Deploy backend to VPS (первым — старый фронт совместим)**

```bash
ssh <vps> 'systemctl list-units --type=service | grep -i timer'   # уточнить имя юнита
ssh <vps> 'systemctl cat <unit> | grep WorkingDirectory'          # уточнить путь
rsync -av backend/src/ <vps>:<path>/src/
ssh <vps> 'systemctl restart <unit> && systemctl is-active <unit>'
curl -s -H "X-Plugin-Secret: <secret>" https://hde-bot.duckdns.org:8443/timer/stats?format=json | head -c 200
```

Expected: сервис `active`, /stats отвечает JSON.

- [ ] **Step 3: Deploy widget**

Содержимое `plugin/plugin.html` вставить в поле «Содержание плагина HTML/JS» в админке HDE (делает пользователь). Smoke: открыть тикет, `+5м`, заметка, Alt+1.

- [ ] **Step 4: Final commit (если были правки по ходу)**

```bash
git status --short   # чисто? если нет — закоммитить остатки осмысленным сообщением
```

## Self-Review (выполнен)

- Покрытие спеки: extend (Task 1–2), заметки (Task 5), пресеты (Task 3, 6), хоткеи (Task 6), стаб (Task 7), деплой/порядок (Task 8) — всё замаплено.
- Плейсхолдеров нет; `<vps>/<unit>/<path>/<secret>` в Task 8 — реальные значения известны только окружению деплоя и уточняются командами там же.
- Сигнатуры сквозные: `extendTimer(db, id, extendSec, now)` (Task 1) = вызов в app.js (Task 2); `parsePresets(raw)` (Task 3) = использование в Task 6; `api.action(id, "extend", {extend_sec:300})` (Task 4) = контракт Task 2.
