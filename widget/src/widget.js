import { formatHMS, colorFor, remainingOf } from "./format.js";

const COLORS = { green: "#2e7d32", yellow: "#f9a825", red: "#c62828" };
const QUICK = [10, 15, 30];
const LS_KEY = "htw-geom";

export function mountWidget(root, api, cfg) {
  let timers = [];
  const fired = new Set();
  let audioCtx = null;
  let badgeHost; // кэш узла иконки плагина для бейджа (undefined = ещё не искали)

  const floating = root.classList.contains("htw-floating");
  if (floating) applyGeom(root);
  const pwin = root.ownerDocument.defaultView; // живое окно страницы HDE
  let lastUrl = "";

  root.innerHTML = `
    <div class="htw-head">
      <span class="htw-title">⏱ Таймеры</span>
      <span class="htw-min" title="свернуть">_</span>
    </div>
    <div class="htw-body">
      <div class="htw-ticket"></div>
      <div class="htw-quick">
        ${QUICK.map((m) => `<button class="htw-q" data-min="${m}">${m} мин</button>`).join("")}
      </div>
      <div class="htw-row">
        <input class="htw-min-in" type="number" min="1" placeholder="мин" />
        <button class="htw-add" title="добавить">+</button>
        <input class="htw-deadline" type="time" title="вернуться к времени" />
        <button class="htw-add-dl" title="поставить к времени">⏰</button>
      </div>
      <input class="htw-note-in" placeholder="заметка (необязательно)" />
      <div class="htw-list"></div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const listEl = $(".htw-list");
  const minIn = $(".htw-min-in");
  const deadlineIn = $(".htw-deadline");
  const noteIn = $(".htw-note-in");
  const ticketEl = $(".htw-ticket");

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

  $(".htw-min").addEventListener("click", () => root.classList.toggle("htw-collapsed"));
  if (floating) { enableDrag(root, $(".htw-head")); observeResize(root); }

  // ── создание / продление ────────────────────────────────────────────────
  async function doAdd(durationSec) {
    const t = readTicket();
    if (!t) return;
    if (!(durationSec > 0)) return;
    const note = noteIn.value.trim();
    const existing = timers.find((x) => x.ticket_url === t.url);
    if (existing) {
      if (!pwin.confirm(`Таймер на «${existing.ticket_label}» уже есть. Продлить на новое время?`)) return;
      await api.action(existing.id, "set", { duration_sec: durationSec });
      if (note) await api.action(existing.id, "note", { note });
    } else {
      await api.create({ operator_id: cfg.operatorId, ticket_url: t.url, ticket_label: t.label, duration_sec: durationSec, note });
    }
    noteIn.value = "";
    await refresh();
  }

  root.querySelectorAll(".htw-q").forEach((b) =>
    b.addEventListener("click", () => doAdd(Number(b.dataset.min) * 60)));

  $(".htw-add").addEventListener("click", () => {
    const m = parseInt(minIn.value, 10);
    if (m > 0) { minIn.value = ""; minIn.style.borderColor = ""; doAdd(m * 60); }
    else minIn.style.borderColor = "red";
  });

  $(".htw-add-dl").addEventListener("click", () => {
    const secs = secsUntil(deadlineIn.value);
    if (secs > 0) { deadlineIn.style.borderColor = ""; doAdd(secs); }
    else deadlineIn.style.borderColor = "red";
  });

  // ── действия по карточкам ────────────────────────────────────────────────
  listEl.addEventListener("click", async (e) => {
    const card = e.target.closest("[data-id]");
    if (!card) return;
    const id = Number(card.dataset.id);
    const act = e.target.dataset.act;
    if (!act) return;
    if (act === "note") {
      const t = timers.find((x) => x.id === id);
      const v = pwin.prompt("Заметка к таймеру:", (t && t.note) || "");
      if (v === null) return;
      await api.action(id, "note", { note: v });
    } else if (act === "ack") {
      await api.action(id, "ack");
    } else if (act === "pause") {
      await api.action(id, card.dataset.state === "paused" ? "resume" : "pause");
    } else if (act === "reset") {
      fired.delete(id);
      await api.action(id, "reset");
    } else if (act === "del") {
      await api.remove(id);
    } else return;
    await refresh();
  });

  // ── данные / отрисовка ───────────────────────────────────────────────────
  async function refresh() {
    const res = await api.list(cfg.operatorId);
    timers = (res && res.timers) || [];
    render();
  }

  function render() {
    const now = api.serverNow();
    const rows = timers.map((t) => ({ t, rem: remainingOf(t, now) }));
    const overdue = rows.filter((x) => x.t.state === "running" && x.rem <= 0).sort((a, b) => a.rem - b.rem);
    const running = rows.filter((x) => x.t.state === "running" && x.rem > 0).sort((a, b) => a.rem - b.rem);
    const paused = rows.filter((x) => x.t.state === "paused").sort((a, b) => a.rem - b.rem);
    const html = group("Просрочено", overdue) + group("Идёт", running) + group("На паузе", paused);
    listEl.innerHTML = html || `<div class="htw-empty">Откройте тикет → 10/15/30 мин</div>`;
    updateBadge(overdue.length);
  }

  function group(title, arr) {
    if (!arr.length) return "";
    return `<div class="htw-group">${title} (${arr.length})</div>` + arr.map((x) => card(x.t, x.rem)).join("");
  }

  function card(t, rem) {
    const color = colorFor(rem);
    const overdue = color === "red" && t.state === "running";
    const blink = (overdue && !t.acked) ? " htw-blink" : "";
    const noteHtml = t.note
      ? `<div class="htw-note" data-act="note" title="изменить заметку">${escapeHtml(t.note)}</div>`
      : `<div class="htw-note htw-note-empty" data-act="note">+ заметка</div>`;
    return `<div class="htw-card${blink}" data-id="${t.id}" data-state="${t.state}" style="border-left:4px solid ${COLORS[color]}">
      <div class="htw-row1">
        <a class="htw-label" href="${escapeAttr(t.ticket_url)}" target="_blank" rel="noopener" title="${escapeAttr(t.ticket_label)}">${escapeHtml(t.ticket_label)}</a>
        <span class="htw-time-val" style="color:${COLORS[color]}">${formatHMS(rem)}${t.state === "paused" ? " ⏸" : ""}</span>
      </div>
      ${noteHtml}
      <div class="htw-actions">
        ${overdue && !t.acked ? `<button data-act="ack" title="понял (погасить)">✓</button>` : ""}
        <button data-act="pause" title="${t.state === "paused" ? "продолжить" : "пауза"}">${t.state === "paused" ? "▶" : "⏸"}</button>
        <button data-act="reset" title="сброс к исходному">⟲</button>
        <button data-act="del" title="удалить">✕</button>
      </div>
    </div>`;
  }

  function tick() {
    if (cfg.reattach) cfg.reattach();
    if (pwin.location.href !== lastUrl) { lastUrl = pwin.location.href; renderHeader(); }
    const now = api.serverNow();
    for (const t of timers) {
      if (t.state !== "running") continue;
      if (remainingOf(t, now) <= 0 && !fired.has(t.id) && !t.acked) { fired.add(t.id); notify(t); }
    }
    render();
  }

  // ── оповещение / бейдж ───────────────────────────────────────────────────
  function notify(t) {
    beep();
    flash(t.id);
    if (cfg.notify && "Notification" in pwin && pwin.Notification.permission === "granted") {
      new pwin.Notification("Таймер истёк", { body: t.ticket_label });
    }
  }

  function beep() {
    try {
      audioCtx = audioCtx || new (pwin.AudioContext || pwin.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; g.gain.value = 0.1;
      o.start(); o.stop(audioCtx.currentTime + 0.25);
    } catch (_) { /* audio not allowed yet */ }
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

  if (cfg.notify && "Notification" in pwin && pwin.Notification.permission === "default") {
    pwin.Notification.requestPermission();
  }

  refresh();
  const ticker = setInterval(tick, 1000);
  return () => { clearInterval(ticker); updateBadge(0); };
}

// ── helpers ──────────────────────────────────────────────────────────────
function secsUntil(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m) return 0;
  const now = new Date();
  const target = new Date();
  target.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1); // время уже прошло — значит завтра
  return Math.round((target - now) / 1000);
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
