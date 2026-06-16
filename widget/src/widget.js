import { formatHMS, colorFor, remainingOf } from "./format.js";

const COLORS = { green: "#2e7d32", yellow: "#f9a825", red: "#c62828" };
const QUICK = [10, 15, 30];
const LS_KEY = "htw-geom";

export function mountWidget(root, api, cfg) {
  let timers = [];
  const fired = new Set();
  let audioCtx = null;

  const floating = root.classList.contains("htw-floating");
  if (floating) applyGeom(root);
  const pwin = root.ownerDocument.defaultView; // окно родительской страницы HDE (живое)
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
        <input class="htw-min-in" type="number" min="1" placeholder="мин" />
        <button class="htw-add" title="добавить">+</button>
      </div>
      <div class="htw-list"></div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const listEl = $(".htw-list");
  const minIn = $(".htw-min-in");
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

  async function add(minutes) {
    const t = readTicket();
    if (!t) return;
    const dur = Math.trunc(minutes) * 60;
    if (!(dur > 0)) return;
    await api.create({
      operator_id: cfg.operatorId, ticket_url: t.url,
      ticket_label: t.label, duration_sec: dur,
    });
    await refresh();
  }

  root.querySelectorAll(".htw-q").forEach((b) =>
    b.addEventListener("click", () => add(Number(b.dataset.min))));

  $(".htw-add").addEventListener("click", () => {
    const m = parseInt(minIn.value, 10);
    if (m > 0) { minIn.value = ""; minIn.style.borderColor = ""; add(m); }
    else { minIn.style.borderColor = "red"; }
  });

  listEl.addEventListener("click", async (e) => {
    const card = e.target.closest("[data-id]");
    if (!card) return;
    const id = Number(card.dataset.id);
    const act = e.target.dataset.act;
    if (!act) return;
    if (act === "pause") await api.action(id, card.dataset.state === "paused" ? "resume" : "pause");
    if (act === "reset") { fired.delete(id); await api.action(id, "reset"); }
    if (act === "del") await api.remove(id);
    await refresh();
  });

  async function refresh() {
    const res = await api.list(cfg.operatorId);
    timers = (res && res.timers) || [];
    render();
  }

  function render() {
    const now = api.serverNow();
    listEl.innerHTML = timers.map((t) => {
      const rem = remainingOf(t, now);
      const color = colorFor(rem);
      const blink = (color === "red" && t.state === "running") ? " htw-blink" : "";
      return `<div class="htw-card${blink}" data-id="${t.id}" data-state="${t.state}" style="border-left:4px solid ${COLORS[color]}">
        <a class="htw-label" href="${escapeAttr(t.ticket_url)}" target="_blank" rel="noopener" title="${escapeAttr(t.ticket_label)}">${escapeHtml(t.ticket_label)}</a>
        <span class="htw-time-val" style="color:${COLORS[color]}">${formatHMS(rem)}${t.state === "paused" ? " ⏸" : ""}</span>
        <span class="htw-actions">
          <button data-act="pause">${t.state === "paused" ? "▶" : "⏸"}</button>
          <button data-act="reset">⟲</button>
          <button data-act="del">✕</button>
        </span>
      </div>`;
    }).join("") || `<div class="htw-empty">нет таймеров</div>`;
  }

  function tick() {
    if (cfg.reattach) cfg.reattach(); // вернуть виджет в сайдбар, если SPA его выкинул
    if (pwin.location.href !== lastUrl) { lastUrl = pwin.location.href; renderHeader(); }
    const now = api.serverNow();
    for (const t of timers) {
      if (t.state !== "running") continue;
      if (remainingOf(t, now) <= 0 && !fired.has(t.id)) { fired.add(t.id); notify(t); }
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

// Имя тикета берём из DOM страницы HDE. Точный селектор можно задать клиентской
// переменной плагина SUBJECT_SEL; иначе пробуем набор эвристик.
function subjectFromDom(doc, sel) {
  // Заголовок тикета — текстовый узел прямо внутри h1 (рядом с .sla-terms, иконкой,
  // кнопкой). Берём только собственный текст элемента, иначе подмешается лишнее.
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
