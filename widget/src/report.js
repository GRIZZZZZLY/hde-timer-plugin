import { parsePresets } from "./format.js";

const PERIODS = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "Неделя" },
  { key: "month", label: "Месяц" },
  { key: "all", label: "Всё" },
];

const REPORT_COOLDOWN_MS = 30000; // rate-limit: ⟳ не чаще раза в 30с (бережём лимит HDE)
const MON_REFRESH_MS = 15000;     // авто-обновление вкладки «Мониторинг», пока она видима
const CACHE_KEY = "htw-report-cache"; // последний отчёт (показываем без запроса между сессиями)

const STYLE = `
html,body{margin:0}
.htw-rep{font:13px sans-serif;color:#222;padding:8px;box-sizing:border-box;width:100%;overflow-x:hidden}
.htw-rep *{box-sizing:border-box}
.htw-rep h2{font-size:15px;margin:0 0 8px}
.htw-rep-tabs{display:flex;gap:2px;border-bottom:2px solid #23869b;margin-bottom:10px}
.htw-tab{border:1px solid #d6e6ea;border-bottom:none;background:#f0f7f9;color:#23869b;border-radius:6px 6px 0 0;padding:6px 12px;cursor:pointer;font-size:13px}
.htw-tab.htw-tab-on{background:#23869b;color:#fff;font-weight:bold}
.htw-rep [hidden]{display:none}
.htw-rep-bar{display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;align-items:center}
.htw-rep-bar button{border:1px solid #23869b;background:#fff;color:#23869b;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:12px}
.htw-rep-bar button.htw-rep-on{background:#23869b;color:#fff}
.htw-rep-bar button:disabled{opacity:.4;cursor:default}
.htw-rep-updated{font-size:11px;color:#888;margin-left:auto}
.htw-rep table{border-collapse:collapse;width:100%;table-layout:fixed}
.htw-rep th,.htw-rep td{border:1px solid #e0e0e0;padding:4px 6px;text-align:left;font-size:12px}
.htw-rep td:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-rep th{background:#f3f7f8;white-space:normal;word-break:break-word}
.htw-rep td.num,.htw-rep th.num{text-align:right;width:52px;font-variant-numeric:tabular-nums}
.htw-rep .htw-rep-exp{color:#c62828;font-weight:bold}
.htw-repbar{display:flex;height:8px;border-radius:4px;overflow:hidden;background:#eef3f5;min-width:80px}
.htw-repbar i{display:block;height:100%}
.htw-repbar .ok{background:#69b473}
.htw-repbar .ex{background:#d66a6a}
.htw-rep .pct{font-weight:bold}
.htw-rep .pct-good{color:#2e7d32}
.htw-rep .pct-bad{color:#c62828}
.htw-rep-empty{color:#999;padding:10px 0}
.htw-rep-toggle{display:flex;align-items:center;gap:6px;font-size:12px;color:#555;cursor:pointer}
.htw-rep-toggle input{margin:0}
.htw-rep-big{font-size:14px;font-weight:bold;margin:4px 0 8px}
.htw-rep-hint{color:#666;font-size:11px;margin-top:8px}
.htw-set-group{margin:14px 0 4px;font-weight:bold;font-size:12px;color:#555}
.htw-set-row{display:flex;flex-direction:column;gap:6px;margin:14px 0;max-width:340px}
.htw-set-row input{padding:4px 8px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-set-row button{align-self:flex-start;background:#23869b;color:#fff;border:none;border-radius:4px;padding:4px 12px;cursor:pointer}
`;

export function mountReport(body, api, cfg) {
  const doc = body.ownerDocument;
  const win = doc.defaultView;
  if (!doc.getElementById("htw-rep-style")) {
    const st = doc.createElement("style");
    st.id = "htw-rep-style"; st.textContent = STYLE;
    doc.head.appendChild(st);
  }
  let tab = "report";        // "report" | "mon" | "settings"
  let period = "today";      // активный период отображения (переключается без запросов)
  let monTimer = null;       // авто-обновление вкладки «Мониторинг»
  let reportLoaded = false;
  let lastSavedTs = 0;       // когда данные отчёта в кэше были получены
  const cache = {};          // period -> { since, rows } (⟳ или localStorage)

  // Кэш из localStorage: показываем прошлый отчёт без запроса (в т.ч. после boot'а).
  try {
    const raw = win.localStorage.getItem(CACHE_KEY);
    const c = raw ? JSON.parse(raw) : null;
    if (c && c.periods) { Object.assign(cache, c.periods); reportLoaded = true; lastSavedTs = c.ts || 0; }
  } catch (_) { /* localStorage недоступен */ }

  const root = doc.createElement("div");
  root.className = "htw-rep";
  root.innerHTML = `
    <h2>⏱ Таймеры</h2>
    <div class="htw-rep-tabs">
      <button class="htw-tab" data-t="report">Отчёт</button>
      <button class="htw-tab" data-t="mon">Мониторинг</button>
      <button class="htw-tab" data-t="settings">Настройки</button>
    </div>

    <div class="htw-pane" data-pane="report">
      <div class="htw-rep-bar">
        ${PERIODS.map((p) => `<button data-p="${p.key}">${p.label}</button>`).join("")}
        <button class="htw-rep-refresh" title="обновить данные по всем периодам">⟳</button>
        <span class="htw-rep-updated"></span>
      </div>
      <div class="htw-rep-table"></div>
    </div>

    <div class="htw-pane" data-pane="mon" hidden>
      <div class="htw-rep-bar">
        <span class="htw-rep-big htw-mon-avg"></span>
        <button class="htw-mon-refresh" title="обновить">⟳</button>
      </div>
      <div class="htw-mon-table"></div>
    </div>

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
    </div>`;
  body.innerHTML = "";
  body.appendChild(root);

  const tableEl = root.querySelector(".htw-rep-table");
  const monTableEl = root.querySelector(".htw-mon-table");
  const monAvgEl = root.querySelector(".htw-mon-avg");
  const refreshBtn = root.querySelector(".htw-rep-refresh");
  const updatedEl = root.querySelector(".htw-rep-updated");

  // ── Настройки: тумблер показа виджета в сайдбаре ───────────────────────────
  const enableCb = root.querySelector(".htw-rep-enable");
  enableCb.checked = typeof win.__HDE_TIMER_IS_ENABLED__ !== "function" || win.__HDE_TIMER_IS_ENABLED__();
  enableCb.addEventListener("change", () => {
    if (win.__HDE_TIMER_SET_ENABLED__) win.__HDE_TIMER_SET_ENABLED__(enableCb.checked);
  });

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

  function fmtAgo(ts) {
    if (!ts) return "";
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "только что";
    const m = Math.floor(s / 60);
    if (m < 60) return m + " мин назад";
    const h = Math.floor(m / 60);
    if (h < 24) return h + " ч назад";
    return Math.floor(h / 24) + " дн назад";
  }

  // ── переключение вкладок ───────────────────────────────────────────────────
  function showTab(t) {
    tab = t;
    root.querySelectorAll(".htw-tab").forEach((b) => b.classList.toggle("htw-tab-on", b.dataset.t === t));
    root.querySelectorAll(".htw-pane").forEach((p) => { p.hidden = p.dataset.pane !== t; });
    stopMon();
    if (t === "mon") { loadMon(); startMon(); }
    else if (t === "report") renderTable(); // без запроса — из кэша/подсказка, обновление только по ⟳
  }

  // ── вкладка «Отчёт»: данные грузятся ТОЛЬКО по ⟳ (все периоды одним запросом) ─
  function markPeriods() {
    root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
      b.classList.toggle("htw-rep-on", b.dataset.p === period));
  }
  function renderTable() {
    markPeriods();
    updatedEl.textContent = lastSavedTs ? "Обновлено: " + fmtAgo(lastSavedTs) : "";
    if (!reportLoaded) { tableEl.innerHTML = "<div class='htw-rep-empty'>Нажмите ⟳ для загрузки</div>"; return; }
    const rows = (cache[period] && cache[period].rows) || [];
    if (!rows.length) { tableEl.innerHTML = "<div class='htw-rep-empty'>Нет данных за период</div>"; return; }
    tableEl.innerHTML = `
      <table>
        <thead><tr><th>Оператор</th><th class="num">Создано</th><th>Вовремя / просрочено</th><th class="num">%</th></tr></thead>
        <tbody>${rows.map((r) => {
          const done = r.in_time + r.expired;
          const pct = done ? Math.round((r.in_time / done) * 100) : null;
          const cls = pct === null ? "" : pct >= 80 ? " pct-good" : pct < 60 ? " pct-bad" : "";
          return `
          <tr>
            <td>${escapeHtml(r.operator_name || ("Оператор " + r.operator_id))}</td>
            <td class="num">${r.created}</td>
            <td title="вовремя ${r.in_time} · просрочено ${r.expired}">
              <span class="htw-repbar"><i class="ok" style="width:${pct || 0}%"></i><i class="ex" style="width:${pct === null ? 0 : 100 - pct}%"></i></span>
            </td>
            <td class="num pct${cls}">${pct === null ? "—" : pct + "%"}</td>
          </tr>`;
        }).join("")}</tbody>
      </table>`;
  }
  // Единственный источник сетевого запроса отчёта — кнопка ⟳. Один запрос на все периоды.
  async function load() {
    refreshBtn.disabled = true;
    tableEl.innerHTML = "<div class='htw-rep-empty'>Загрузка…</div>";
    let res;
    try { res = await api.reportAll(); } catch (_) { res = null; }
    if (tab !== "report") { cooldownBtn(); return; }
    if (res && res.periods) {
      Object.keys(cache).forEach((k) => delete cache[k]);
      Object.assign(cache, res.periods);
      reportLoaded = true;
      lastSavedTs = Date.now();
      try { win.localStorage.setItem(CACHE_KEY, JSON.stringify({ periods: cache, ts: lastSavedTs })); } catch (_) {}
    }
    renderTable();
    cooldownBtn();
  }
  // Блокируем ⟳ на время кулдауна (визуальный rate-limit).
  function cooldownBtn() {
    refreshBtn.disabled = true;
    win.setTimeout(() => { refreshBtn.disabled = false; }, REPORT_COOLDOWN_MS);
  }

  // ── вкладка «Мониторинг»: нагрузка на HDE (число исходящих запросов) ────────
  const MON_ROWS = [
    ["Всего", "total"], ["Опрос списка", "list"], ["Действия операторов", "action"],
    ["Отчёты", "report"], ["Вебхуки (входящие)", "webhook"], ["Прочее", "other"],
  ];
  async function loadMon(silent) {
    if (doc.hidden) return;                    // окно плагина не видно — не бьём /stats
    if (!silent) monTableEl.innerHTML = "<div class='htw-rep-empty'>Загрузка…</div>";
    let s;
    try { s = await api.stats(); } catch (_) { s = null; }
    if (tab !== "mon") return;
    if (!s || !s.last_hour) {
      monAvgEl.textContent = "";
      monTableEl.innerHTML = "<div class='htw-rep-empty'>Не удалось получить статистику (обновите backend?)</div>";
      return;
    }
    monAvgEl.textContent = `В среднем за сутки: ${s.avg_per_hour_24h} запросов/час`;
    const cell = (w, k) => `<td class="num">${(s[w] && s[w][k]) || 0}</td>`;
    const rows = MON_ROWS.map(([label, k]) =>
      `<tr><td>${label}</td>${cell("last_minute", k)}${cell("last_hour", k)}${cell("last_24h", k)}</tr>`).join("");
    monTableEl.innerHTML = `
      <table>
        <thead><tr><th>Категория</th><th class="num">Минута</th><th class="num">Час</th><th class="num">Сутки</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="htw-rep-hint">«Опрос списка» — основной постоянный источник. Обновляется автоматически каждые 15 сек, пока открыта эта вкладка. Счётчик в памяти сервера — обнуляется при перезапуске backend.</div>`;
  }
  function startMon() { stopMon(); if (!doc.hidden) monTimer = win.setInterval(() => loadMon(true), MON_REFRESH_MS); }
  function stopMon() { if (monTimer) { win.clearInterval(monTimer); monTimer = null; } }

  // ── обработчики ────────────────────────────────────────────────────────────
  root.querySelectorAll(".htw-tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.t)));
  // Переключение периода — только отображение из кэша, без сетевого запроса.
  root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
    b.addEventListener("click", () => { period = b.dataset.p; renderTable(); }));
  refreshBtn.addEventListener("click", () => load()); // единственный источник запроса отчёта
  root.querySelector(".htw-mon-refresh").addEventListener("click", () => loadMon());

  // Мониторинг гасим/поднимаем по видимости; отчёт при boot'ах НЕ грузим — только по ⟳.
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) { stopMon(); return; }
    if (tab === "mon") { loadMon(); startMon(); }
  });

  showTab("report");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
