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
    timers = (res && res.timers) || [];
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
