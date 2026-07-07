import { formatHMS, colorFor, remainingOf, clockAt, progressPct, fmtDur, parsePresets } from "./format.js";
import { nextPollDelay, backoffDelay, timersChanged, pollThrottled } from "./poll.js";
import { createLeader } from "./leader.js";

const COLORS = { green: "#2e7d32", yellow: "#f9a825", red: "#c62828" };
const LS_KEY = "htw-geom";
// base64 кастомного звука вшивается при сборке (esbuild define). Пусто → синтез-beep.
const SOUND_B64 = typeof __HTW_SOUND__ === "string" ? __HTW_SOUND__ : "";
const HELP = [
  "Таймеры-напоминания «вернуться в тикет».",
  "",
  "• Открой тикет → жми 10м/15м/30м или впиши минуты и Enter (или +).",
  "• «чч:мм» — выбрать час:минуты дедлайна в пикере.",
  "• Сверху — название текущего тикета (клик = открыть).",
  "• Цвет: зелёный >5 мин, жёлтый ≤5 мин, красный — просрочено.",
  "• Группы: Просрочено / Идёт / На паузе, ближайшие сверху.",
  "",
  "Кнопки на таймере (появляются при наведении):",
  "  ↪ — автопереход на тикет за 1 мин до конца (вкл/выкл)",
  "  ⏸/▶ — пауза/продолжить,  ⟲ — сброс,  ✕ — удалить",
  "  «Погасить ✓» — снять сигнал просроченного",
  "",
  "• Повторный таймер на тот же тикет — предложит продлить.",
  "• Удалил случайно — жми «Вернуть» в зелёном уведомлении.",
  "• Свёрнутый виджет (_) и иконка плагина показывают счётчики.",
  "• Таймеры у каждого свои, хранятся на сервере.",
].join("\n");

export function mountWidget(root, api, cfg) {
  let timers = [];
  let pollTimer = null;      // setTimeout авто-опроса списка (самоперепланируется)
  let unchangedStreak = 0;   // сколько опросов подряд список без изменений (backoff, D)
  const fired = new Set();   // id, по которым уже было оповещение
  const opened = new Set();  // id, по которым уже было авто-открытие
  const locallyRemoved = new Set(); // id, удалённые вручную в этом виджете (не тостить)
  let audioCtx = null;
  let soundBuf = null;       // декодированный кастомный звук (кэш)
  let badgeHost; // кэш узла иконки плагина для бейджа (undefined = ещё не искали)

  const floating = root.classList.contains("htw-floating");
  if (floating) applyGeom(root);
  const pwin = root.ownerDocument.defaultView; // живое окно страницы HDE
  let lastUrl = "";

  function lsGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  const presets = parsePresets(lsGet("htw-presets")) || [10, 15, 30];
  // Доп-функции по умолчанию выключены; включаются во вкладке «Настройки» (ремоунт применяет)
  const extOn = lsGet("htw-ext-on") === "1";     // кнопка «+5м» на карточке
  const notesOn = lsGet("htw-notes-on") === "1"; // заметки: ✎ и строка на карточке

  root.innerHTML = `
    <div class="htw-head">
      <span class="htw-title">⏱ Таймеры <span class="htw-summary"></span></span>
      <span class="htw-head-btns">
        <span class="htw-help" title="справка">?</span>
        <span class="htw-min" title="свернуть/развернуть">_</span>
      </span>
    </div>
    <div class="htw-helpbox"></div>
    <div class="htw-toast" hidden></div>
    <div class="htw-body">
      <div class="htw-ticket"></div>
      <div class="htw-quick">
        ${presets.map((m, i) => `<button type="button" class="htw-q" data-min="${m}" title="${m} мин (Alt+${i + 1})">${m}м</button>`).join("")}
        <button type="button" class="htw-attime-btn" title="поставить к времени">чч:мм</button>
      </div>
      <div class="htw-row">
        <input class="htw-min-in" type="number" min="1" placeholder="минуты" />
        <button type="button" class="htw-add" title="добавить" aria-label="добавить">+</button>
      </div>
      <div class="htw-confirm" hidden>
        <div class="htw-confirm-txt"></div>
        <div class="htw-confirm-btns">
          <button type="button" class="htw-c-yes">Продлить</button>
          <button type="button" class="htw-c-no">Отмена</button>
        </div>
      </div>
      <div class="htw-note-edit" hidden>
        <div class="htw-note-title"></div>
        <div class="htw-note-row">
          <input class="htw-note-in" type="text" maxlength="200" placeholder="заметка" />
          <button type="button" class="htw-note-save" title="сохранить">✓</button>
          <button type="button" class="htw-note-cancel" title="отмена">✕</button>
        </div>
      </div>
      <div class="htw-attime" hidden>
        <div class="htw-attime-row">
          <input type="time" class="htw-time-in" />
          <button type="button" class="htw-attime-go">Поставить</button>
        </div>
        <div class="htw-attime-val"></div>
      </div>
      <div class="htw-list"></div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const listEl = $(".htw-list");
  const minIn = $(".htw-min-in");
  const ticketEl = $(".htw-ticket");
  const summaryEl = $(".htw-summary");
  const toastEl = $(".htw-toast");
  // action = {label, fn} — необязательная кнопка в тосте (напр. «Вернуть» после удаления)
  function showToast(msg, action) {
    toastEl.textContent = msg;
    if (action) {
      const b = root.ownerDocument.createElement("button");
      b.type = "button";
      b.className = "htw-toast-act";
      b.textContent = action.label;
      b.addEventListener("click", () => { toastEl.hidden = true; action.fn(); });
      toastEl.appendChild(b);
    }
    toastEl.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { toastEl.hidden = true; }, action ? 8000 : 6000);
  }

  function readTicket() {
    const url = pwin.location.href;
    const m = /\/ticket\/(\d+)/.exec(url);
    if (!m) return null;
    const label = subjectFromDom(pwin.document, cfg.subjectSelector) || ("Тикет #" + m[1]);
    return { url, label };
  }

  function renderHeader() {
    const t = readTicket();
    if (t) ticketEl.innerHTML = `<a class="htw-tlink" href="${escapeAttr(t.url)}" target="_blank" rel="noopener" title="${escapeAttr(t.label)}">${escapeHtml(t.label)}</a>`;
    else ticketEl.innerHTML = `<span class="htw-noticket">Откройте тикет, чтобы поставить таймер</span>`;
  }
  renderHeader();
  lastUrl = pwin.location.href;

  // По умолчанию свёрнут (скрыт при обновлении страницы); состояние запоминается.
  try { if (localStorage.getItem("htw-collapsed") !== "0") root.classList.add("htw-collapsed"); } catch (_) { root.classList.add("htw-collapsed"); }
  $(".htw-min").addEventListener("click", () => {
    root.classList.toggle("htw-collapsed");
    try { localStorage.setItem("htw-collapsed", root.classList.contains("htw-collapsed") ? "1" : "0"); } catch (_) {}
  });
  const helpBox = $(".htw-helpbox");
  helpBox.innerHTML = escapeHtml(HELP).replace(/\n/g, "<br>");
  $(".htw-help").addEventListener("click", () => helpBox.classList.toggle("htw-open"));
  if (floating) { enableDrag(root, $(".htw-head")); observeResize(root); }

  // Возобновить опрос: при 0→1 таймере лидер мог стоять (B). Если действие не на
  // лидере — разбудим его broadcast'ом, чтобы он снова начал опрашивать.
  function wakeLeader() {
    if (bc) { try { bc.postMessage({ type: "wake" }); } catch (_) {} }
  }

  // ── создание / продление ────────────────────────────────────────────────
  const confirmBox = $(".htw-confirm");
  const confirmTxt = $(".htw-confirm-txt");
  let pendingExtend = null; // {id, durationSec} — ждёт ответа в инлайн-подтверждении

  async function doAdd(durationSec) {
    const t = readTicket();
    if (!t) return;
    if (!(durationSec > 0)) return;
    const existing = timers.find((x) => x.ticket_url === t.url);
    if (existing) { // вместо блокирующего confirm — инлайн-вопрос под полем ввода
      pendingExtend = { id: existing.id, durationSec };
      confirmTxt.textContent = `Таймер на «${existing.ticket_label}» уже есть. Продлить на ${fmtDur(durationSec)}?`;
      confirmBox.hidden = false;
      return;
    }
    await api.create({ operator_id: cfg.operatorId, ticket_url: t.url, ticket_label: t.label, duration_sec: durationSec, operator_name: cfg.operatorName || "" });
    await refresh(true);
    wakeLeader();
  }

  $(".htw-c-yes").addEventListener("click", async () => {
    const p = pendingExtend;
    pendingExtend = null;
    confirmBox.hidden = true;
    if (!p) return;
    await api.action(p.id, "set", { duration_sec: p.durationSec });
    await refresh(true);
    wakeLeader();
  });
  $(".htw-c-no").addEventListener("click", () => { pendingExtend = null; confirmBox.hidden = true; });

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
    if (!timers.some((x) => x.id === id)) { showToast("Таймер уже снят — заметка не сохранена"); return; }
    await api.action(id, "note", { note: noteIn.value.trim() });
    await refresh(true);
  }
  $(".htw-note-save").addEventListener("click", saveNote);
  $(".htw-note-cancel").addEventListener("click", closeNoteEditor);
  noteIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); saveNote(); }
    else if (e.key === "Escape") closeNoteEditor();
  });

  root.querySelectorAll(".htw-q").forEach((b) =>
    b.addEventListener("click", () => doAdd(Number(b.dataset.min) * 60)));

  function addFromInput() {
    const m = parseInt(minIn.value, 10);
    if (m > 0) { minIn.value = ""; minIn.style.borderColor = ""; doAdd(m * 60); }
    else minIn.style.borderColor = "red";
  }
  $(".htw-add").addEventListener("click", addFromInput);
  minIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addFromInput(); } });

  // «К времени» — нативный time-picker
  const attimePanel = $(".htw-attime");
  const timeIn = $(".htw-time-in");
  const attimeVal = $(".htw-attime-val");
  function parseHM(v) { const m = /^(\d{1,2}):(\d{2})$/.exec(v || ""); return m ? { h: +m[1], m: +m[2] } : null; }
  function updateAttime() {
    const t = parseHM(timeIn.value);
    attimeVal.textContent = t ? `через ${formatHMS(secsUntil(t.h, t.m))}${isTomorrow(t.h, t.m) ? " (завтра)" : ""}` : "";
  }
  $(".htw-attime-btn").addEventListener("click", () => {
    attimePanel.hidden = !attimePanel.hidden;
    if (!attimePanel.hidden) {
      if (!timeIn.value) {
        const n = new Date();
        timeIn.value = String(n.getHours()).padStart(2, "0") + ":" + String(n.getMinutes()).padStart(2, "0");
      }
      updateAttime();
    }
  });
  timeIn.addEventListener("input", updateAttime);
  function addAtTime() {
    const t = parseHM(timeIn.value);
    if (!t) { timeIn.style.borderColor = "red"; return; }
    const secs = secsUntil(t.h, t.m);
    if (secs > 0) { timeIn.style.borderColor = ""; doAdd(secs); attimePanel.hidden = true; }
  }
  $(".htw-attime-go").addEventListener("click", addAtTime);
  timeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addAtTime(); } });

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

  // ── действия по карточкам ────────────────────────────────────────────────
  listEl.addEventListener("click", async (e) => {
    const card = e.target.closest("[data-id]");
    if (!card) return;
    const id = Number(card.dataset.id);
    const act = e.target.dataset.act;
    if (!act) return;
    if (act === "ack") {
      await api.action(id, "ack");
    } else if (act === "note-edit") {
      const t = timers.find((x) => x.id === id);
      if (t) openNoteEditor(t);
      return; // локальное действие, без сети и refresh
    } else if (act === "open") {
      const t = timers.find((x) => x.id === id);
      const next = t && t.autoopen ? 0 : 1;
      if (next === 0) opened.delete(id);
      await api.action(id, "autoopen", { autoopen: next });
    } else if (act === "extend") {
      fired.delete(id);
      opened.delete(id);
      await api.action(id, "extend", { extend_sec: 300 });
    } else if (act === "pause") {
      await api.action(id, card.dataset.state === "paused" ? "resume" : "pause");
    } else if (act === "reset") {
      fired.delete(id);
      opened.delete(id);
      await api.action(id, "reset");
    } else if (act === "del") {
      const t = timers.find((x) => x.id === id);
      locallyRemoved.add(id);
      await api.remove(id);
      // undo: пересоздаём таймер с оставшимся временем (1 запрос, только по клику)
      const rem = t ? remainingOf(t, api.serverNow()) : 0;
      if (t && rem > 0) {
        showToast(`Таймер «${t.ticket_label}» удалён`, {
          label: "Вернуть",
          fn: async () => {
            await api.create({
              operator_id: cfg.operatorId, ticket_url: t.ticket_url, ticket_label: t.ticket_label,
              duration_sec: Math.round(rem), operator_name: cfg.operatorName || "", autoopen: t.autoopen ? 1 : 0,
            });
            await refresh(true);
            wakeLeader();
          },
        });
      }
    } else return;
    await refresh(true);
  });

  // ── данные / отрисовка ───────────────────────────────────────────────────
  // Применяем новый список (из своего опроса или из broadcast лидера) + тост о
  // снятии по ответу клиента (таймер исчез не по нашему ручному удалению).
  function applyTimers(next) {
    const prev = timers;
    next = next || [];
    // D: без изменений — наращиваем backoff; любое изменение сбрасывает
    unchangedStreak = timersChanged(prev, next) ? 0 : unchangedStreak + 1;
    timers = next;
    const newIds = new Set(timers.map((t) => t.id));
    for (const t of prev) {
      if (!newIds.has(t.id) && !locallyRemoved.has(t.id)) {
        showToast(`✓ «${t.ticket_label}» снят — вы ответили клиенту`);
      }
    }
    locallyRemoved.clear();
    render();
  }

  // Кэш списка + метка последнего опроса в localStorage — общие для всех вкладок и
  // переживают boot плагина, поэтому троттл работает поверх навигации оператора.
  const LIST_KEY = "htw-list-" + cfg.operatorId;
  const lstore = safeStorage(pwin);
  function readListCache() {
    if (!lstore) return null;
    try { const r = lstore.getItem(LIST_KEY); return r ? JSON.parse(r) : null; } catch (_) { return null; }
  }
  function writeListCache(v) {
    if (!lstore) return;
    try { lstore.setItem(LIST_KEY, JSON.stringify(v)); } catch (_) {}
  }

  // Сетевой опрос списка. Глобальный троттл (localStorage, общий для всех вкладок и
  // переживает boot): вне зависимости от причины (расписание/фокус/boot/навигация) не
  // опрашиваем чаще POLL_MIN_INTERVAL_MS — иначе берём последний список из кэша. force
  // (после мутаций/wake) троттл обходит: там сервер точно изменился.
  async function refresh(force) {
    const cached = readListCache();
    if (!force && cached && pollThrottled(cached.ts || 0, Date.now())) {
      if (typeof cached.serverNow === "number") api.syncNow(cached.serverNow);
      applyTimers(cached.timers || []);
      schedulePoll();
      return;
    }
    const res = await api.list(cfg.operatorId);
    const list = (res && res.timers) || [];
    applyTimers(list);
    writeListCache({ timers: list, serverNow: api.serverNow(), ts: Date.now() });
    broadcastState();
    schedulePoll();
  }

  // Планируем следующий опрос: только лидер (E), только видимая вкладка и только
  // при наличии таймеров (B) — иначе опрос стоит до создания/фокуса/wake. Всегда один таймер.
  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!isLeader) return;
    const base = nextPollDelay({ hidden: !!pwin.document.hidden, timerCount: timers.length });
    const delay = backoffDelay(base, unchangedStreak); // D: тянем интервал при тишине
    if (delay == null) return;
    pollTimer = setTimeout(() => { refresh().catch(() => {}); }, delay);
  }

  // Лидер раздаёт свежий список остальным вкладкам оператора — локально, без сети.
  function broadcastState() {
    if (!bc) return;
    try { bc.postMessage({ type: "timers", timers, now: api.serverNow() }); } catch (_) {}
  }

  // Follower применяет присланный лидером список (свой сетевой опрос не ведёт).
  function applyRemote(msg) {
    if (isLeader) return;
    if (typeof msg.now === "number") api.syncNow(msg.now);
    applyTimers(msg.timers);
  }

  // ── координация вкладок: опрашивает ровно одна (лидер), прочие слушают ──────
  let isLeader = false;
  let bc = null;
  try { bc = new pwin.BroadcastChannel("htw-timers-" + cfg.operatorId); } catch (_) { bc = null; }
  if (bc) bc.onmessage = (e) => {
    const d = e.data || {};
    if (d.type === "timers") applyRemote(d);
    else if (d.type === "req" && isLeader) broadcastState(); // новая вкладка просит текущее состояние
    else if (d.type === "wake" && isLeader) refresh(true).catch(() => {}); // где-то создали таймер — лидер сразу опрашивает
  };

  const leader = createLeader({
    id: "t" + Math.random().toString(36).slice(2),
    name: "htw-poll-" + cfg.operatorId,
    env: {
      locks: pwin.navigator && pwin.navigator.locks,
      AbortController: pwin.AbortController,
      storage: safeStorage(pwin),
      now: () => Date.now(),
      setInterval: (f, ms) => pwin.setInterval(f, ms),
      clearInterval: (h) => pwin.clearInterval(h),
    },
    onAcquire: () => { isLeader = true; refresh().catch(() => {}); }, // стали лидером — опрос (троттл решит, нужна ли сеть; backoff НЕ сбрасываем)
    onRelease: () => { isLeader = false; clearTimeout(pollTimer); },  // потеряли роль → стоп опроса
  });

  // На лидерство претендуем только когда вкладка видима (скрытая = 0 запросов).
  function onVisibility() {
    if (pwin.document.hidden) leader.release();
    else leader.acquire();
  }

  function render() {
    const now = api.serverNow();
    const rows = timers.map((t) => ({ t, rem: remainingOf(t, now) }));
    const overdue = rows.filter((x) => x.t.state === "running" && x.rem <= 0).sort((a, b) => a.rem - b.rem);
    const running = rows.filter((x) => x.t.state === "running" && x.rem > 0).sort((a, b) => a.rem - b.rem);
    const paused = rows.filter((x) => x.t.state === "paused").sort((a, b) => a.rem - b.rem);
    const html = group("Просрочено", overdue) + group("Идёт", running) + group("На паузе", paused);
    listEl.innerHTML = html ||
      `<div class="htw-empty">Нет активных таймеров.<br>Откройте тикет и нажмите 10м / 15м / 30м</div>`;
    // сводка в шапке — видна и когда виджет свёрнут
    const s = [];
    if (overdue.length) s.push(`<span class="htw-pill htw-pill-r">${overdue.length} проср.</span>`);
    if (running.length) s.push(`<span class="htw-pill">${running.length} идёт</span>`);
    if (paused.length) s.push(`<span class="htw-pill">${paused.length} пауза</span>`);
    summaryEl.innerHTML = s.join("");
    updateBadge(overdue.length);
  }

  function group(title, arr) {
    if (!arr.length) return "";
    return `<div class="htw-group">${title} · ${arr.length}</div>` + arr.map((x) => card(x.t, x.rem)).join("");
  }

  function card(t, rem) {
    const color = colorFor(rem);
    const overdue = color === "red" && t.state === "running";
    const blink = (overdue && !t.acked) ? " htw-blink" : "";
    const running = t.state === "running" && rem > 0;
    const pct = progressPct(rem, t.duration_sec);
    // строка-подпись: дедлайн + исходная длительность (в уме считать не нужно)
    let meta;
    if (overdue) meta = "истёк в " + clockAt(api.serverNow() + rem);
    else if (running) meta = "до " + clockAt(api.serverNow() + rem) + " · из " + fmtDur(t.duration_sec);
    else meta = "на паузе · из " + fmtDur(t.duration_sec);
    return `<div class="htw-card${overdue ? " htw-overdue" : ""}${blink}" data-id="${t.id}" data-state="${t.state}" style="--c:${COLORS[color]}">
      <div class="htw-row1">
        <a class="htw-label" href="${escapeAttr(t.ticket_url)}" target="_blank" rel="noopener" title="${escapeAttr(t.ticket_label)}">${escapeHtml(t.ticket_label)}</a>
        <span class="htw-time-val">${formatHMS(rem)}${t.state === "paused" ? " ⏸" : ""}</span>
      </div>
      ${notesOn && t.note ? `<div class="htw-note" title="${escapeAttr(t.note)}">${escapeHtml(t.note)}</div>` : ""}
      <div class="htw-meta">
        <span>${meta}</span>
        ${extOn ? `<button type="button" data-act="extend" class="htw-ext" title="продлить на 5 минут" aria-label="продлить на 5 минут">+5м</button>` : ""}
        ${overdue && !t.acked ? `<button type="button" data-act="ack" class="htw-ack" title="понял, снять сигнал">Погасить ✓</button>` : ""}
        <span class="htw-actions">
          ${notesOn ? `<button type="button" data-act="note-edit" title="заметка" aria-label="заметка">✎</button>` : ""}
          <button type="button" data-act="open" class="${t.autoopen ? "htw-on" : ""}" title="${t.autoopen ? "автопереход за 1 мин: ВКЛ" : "автопереход за 1 мин: выкл"}" aria-label="автопереход за 1 мин">↪</button>
          <button type="button" data-act="pause" title="${t.state === "paused" ? "продолжить" : "пауза"}" aria-label="${t.state === "paused" ? "продолжить" : "пауза"}">${t.state === "paused" ? "▶" : "⏸"}</button>
          <button type="button" data-act="reset" title="сброс к исходному" aria-label="сброс к исходному">⟲</button>
          <button type="button" data-act="del" title="удалить" aria-label="удалить">✕</button>
        </span>
      </div>
      ${running ? `<div class="htw-bar"><i style="width:${pct}%"></i></div>` : ""}
    </div>`;
  }

  function tick() {
    if (cfg.reattach) cfg.reattach();
    if (pwin.location.href !== lastUrl) { lastUrl = pwin.location.href; renderHeader(); }
    const now = api.serverNow();
    for (const t of timers) {
      if (t.state !== "running") continue;
      const rem = remainingOf(t, now);
      if (rem <= 0 && !fired.has(t.id) && !t.acked) { fired.add(t.id); notify(t); }
      // авто-открытие: за 1 мин до конца, один раз, если тикет не открыт на экране
      if (t.autoopen && rem > 0 && rem <= 60 && !opened.has(t.id)) {
        opened.add(t.id);
        const tid = ticketIdOf(t.ticket_url);
        if (tid && tid !== ticketIdOf(pwin.location.href)) pwin.location.href = t.ticket_url;
      }
    }
    render();
  }

  // ── оповещение / бейдж ───────────────────────────────────────────────────
  function notify(t) {
    beep();
    flash(t.id);
  }

  function beep() {
    try {
      const ctx = audioCtx = audioCtx || new (pwin.AudioContext || pwin.webkitAudioContext)();
      if (SOUND_B64) {
        if (soundBuf) return playBuf(ctx, soundBuf);
        ctx.decodeAudioData(b64ToBytes(SOUND_B64).buffer,
          (buf) => { soundBuf = buf; playBuf(ctx, buf); },
          () => osc(ctx));
        return;
      }
      osc(ctx);
    } catch (_) { /* audio not allowed yet */ }
  }
  function playBuf(ctx, buf) {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.connect(ctx.destination); s.start();
  }
  function osc(ctx) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880; g.gain.value = 0.1;
    o.start(); o.stop(ctx.currentTime + 0.25);
  }

  function flash(id) {
    root.classList.remove("htw-collapsed");
    const c = listEl.querySelector(`[data-id="${id}"]`);
    if (c) { c.classList.add("htw-flash"); setTimeout(() => c.classList.remove("htw-flash"), 3000); }
  }

  function resolveBadgeHost() {
    if (badgeHost !== undefined) return badgeHost;
    if (cfg.badgeSelector) { badgeHost = pwin.document.querySelector(cfg.badgeSelector) || null; return badgeHost; }
    const els = pwin.document.querySelectorAll("a,li,div,span");
    for (const e of els) {
      const t = (e.textContent || "").trim();
      if (/^таймер/i.test(t) && t.length < 40 && e.children.length <= 3) { badgeHost = e; return e; }
    }
    badgeHost = null;
    return null;
  }

  function updateBadge(n) {
    const host = resolveBadgeHost();
    if (!host) return;
    let b = host.querySelector(":scope > .htw-badge");
    if (n > 0) {
      if (!b) {
        b = pwin.document.createElement("span");
        b.className = "htw-badge";
        if (getComputedStyle(host).position === "static") host.style.position = "relative";
        host.appendChild(b);
      }
      b.textContent = String(n);
      b.style.display = "";
    } else if (b) {
      b.style.display = "none";
    }
  }

  // Мгновенный показ из кэша (без сети): переживает boot при навигации оператора.
  const boot = readListCache();
  if (boot && boot.timers) {
    if (typeof boot.serverNow === "number") api.syncNow(boot.serverNow);
    timers = boot.timers;
  }
  render(); // каркас/кэш; свежий список подтянет лидер (с учётом троттла) или broadcast
  const ticker = setInterval(tick, 1000); // локальный отсчёт, без сети
  pwin.document.addEventListener("visibilitychange", onVisibility);
  if (bc) { try { bc.postMessage({ type: "req" }); } catch (_) {} } // спросить текущий список у лидера
  if (!pwin.document.hidden) leader.acquire(); // видимы → претендуем на лидерство → опрос
  return () => {
    clearInterval(ticker);
    clearTimeout(pollTimer);
    pwin.document.removeEventListener("visibilitychange", onVisibility);
    pwin.document.removeEventListener("keydown", onHotkey);
    leader.stop();
    if (bc) { try { bc.close(); } catch (_) {} }
    updateBadge(0);
  };
}

// ── helpers ──────────────────────────────────────────────────────────────
function ticketIdOf(url) {
  const m = /\/ticket\/(\d+)/.exec(url || "");
  return m ? m[1] : "";
}

// Секунд до ближайшего наступления времени ЧЧ:ММ (сегодня; если прошло — завтра).
function secsUntil(h, m) {
  const now = new Date();
  const t = new Date();
  t.setHours(h, m, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return Math.round((t - now) / 1000);
}
function isTomorrow(h, m) {
  const now = new Date();
  const t = new Date();
  t.setHours(h, m, 0, 0);
  return t <= now;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function subjectFromDom(doc, sel) {
  const ownText = (el) => {
    let s = "";
    for (const n of el.childNodes) if (n.nodeType === 3) s += n.textContent;
    s = s.trim();
    return s || (el.textContent || "").trim();
  };
  const read = (s) => {
    try { const el = doc.querySelector(s); return el ? ownText(el) : ""; }
    catch (_) { return ""; }
  };
  const selectors = [sel, ".ticket-detail__title h1", ".ticket-subject", ".ticket-title"].filter(Boolean);
  for (const s of selectors) { const v = read(s); if (v) return v; }
  return "";
}

function enableDrag(root, handle) {
  const doc = root.ownerDocument;
  let sx, sy, ox, oy, dragging = false;
  handle.style.cursor = "move";
  handle.addEventListener("mousedown", (e) => {
    if (e.target.classList.contains("htw-min")) return;
    const r = root.getBoundingClientRect();
    ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY; dragging = true;
    root.style.right = "auto"; root.style.bottom = "auto";
    root.style.left = ox + "px"; root.style.top = oy + "px";
    e.preventDefault();
  });
  doc.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    root.style.left = (ox + e.clientX - sx) + "px";
    root.style.top = (oy + e.clientY - sy) + "px";
  });
  doc.addEventListener("mouseup", () => { if (dragging) { dragging = false; saveGeom(root); } });
}

function observeResize(root) {
  try {
    const RO = root.ownerDocument.defaultView.ResizeObserver;
    if (!RO) return;
    let t = null;
    const ro = new RO(() => { clearTimeout(t); t = setTimeout(() => saveGeom(root), 300); });
    ro.observe(root);
  } catch (_) { /* no ResizeObserver */ }
}

function saveGeom(root) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      left: root.style.left, top: root.style.top,
      width: root.offsetWidth + "px", height: root.offsetHeight + "px",
    }));
  } catch (_) { /* localStorage blocked */ }
}

function applyGeom(root) {
  try {
    const g = JSON.parse(localStorage.getItem(LS_KEY) || "null");
    if (!g) return;
    if (g.left && g.left !== "auto") { root.style.left = g.left; root.style.right = "auto"; }
    if (g.top && g.top !== "auto") { root.style.top = g.top; root.style.bottom = "auto"; }
    if (g.width) root.style.width = g.width;
    if (g.height) root.style.height = g.height;
  } catch (_) { /* ignore */ }
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function escapeAttr(s) { return escapeHtml(s); }

// localStorage может кидать (приватный режим/блокировка сторонних данных в iframe).
// Возвращаем его только если реально доступен на чтение — иначе null (heartbeat-fallback выключится).
function safeStorage(win) {
  try { const s = win.localStorage; s.getItem("htw-probe"); return s; } catch (_) { return null; }
}
