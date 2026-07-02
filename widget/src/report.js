const PERIODS = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "Неделя" },
  { key: "month", label: "Месяц" },
  { key: "all", label: "Всё" },
];

const REPORT_COOLDOWN_MS = 15000; // rate-limit: не дёргать /report чаще (бережём лимит HDE)
const MON_REFRESH_MS = 15000;     // авто-обновление вкладки «Мониторинг», пока она видима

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
.htw-rep-empty{color:#999;padding:10px 0}
.htw-rep-toggle{display:flex;align-items:center;gap:6px;font-size:12px;color:#555;cursor:pointer}
.htw-rep-toggle input{margin:0}
.htw-rep-big{font-size:14px;font-weight:bold;margin:4px 0 8px}
.htw-rep-hint{color:#666;font-size:11px;margin-top:8px}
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
  let lastReportAt = 0;      // ts последней загрузки (rate-limit + «Обновлено»)
  let reportLoaded = false;
  const cache = {};          // period -> ответ /report (заполняется по ⟳)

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

  function fmtTime(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  // ── переключение вкладок ───────────────────────────────────────────────────
  function showTab(t) {
    tab = t;
    root.querySelectorAll(".htw-tab").forEach((b) => b.classList.toggle("htw-tab-on", b.dataset.t === t));
    root.querySelectorAll(".htw-pane").forEach((p) => { p.hidden = p.dataset.pane !== t; });
    stopMon();
    if (t === "mon") { loadMon(); startMon(); }
    else if (t === "report") { if (reportLoaded) renderTable(); else load(); } // грузим один раз, потом из кэша
  }

  // ── вкладка «Отчёт»: ⟳ грузит все периоды разом, переключение — из кэша ─────
  function markPeriods() {
    root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
      b.classList.toggle("htw-rep-on", b.dataset.p === period));
  }
  // Отрисовать активный период из кэша (без сети).
  function renderTable() {
    markPeriods();
    if (!reportLoaded) { tableEl.innerHTML = "<div class='htw-rep-empty'>Нажмите ⟳ для загрузки</div>"; return; }
    const rows = (cache[period] && cache[period].rows) || [];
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
  // ⟳ — загрузить данные по ВСЕМ периодам сразу и закэшировать.
  async function load() {
    if (doc.hidden) return;                                            // окно плагина не видно
    if (reportLoaded && Date.now() - lastReportAt < REPORT_COOLDOWN_MS) return; // rate-limit
    markPeriods();
    refreshBtn.disabled = true;
    tableEl.innerHTML = "<div class='htw-rep-empty'>Загрузка…</div>";
    let results;
    try { results = await Promise.all(PERIODS.map((p) => api.report(p.key).catch(() => null))); }
    catch (_) { results = null; }
    if (tab !== "report") { cooldownBtn(); return; }
    PERIODS.forEach((p, i) => { cache[p.key] = results ? results[i] : null; });
    reportLoaded = true;
    lastReportAt = Date.now();
    updatedEl.textContent = "Обновлено: " + fmtTime(new Date());
    renderTable();
    cooldownBtn();
  }
  // Блокируем кнопку на время кулдауна, затем возвращаем (визуальный rate-limit).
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
  refreshBtn.addEventListener("click", () => load());
  root.querySelector(".htw-mon-refresh").addEventListener("click", () => loadMon());

  // Окно плагина исполняется на каждой загрузке страницы (глобальный плагин), но
  // чаще всего невидимо. Грузим данные лишь когда оно реально показано — иначе
  // фоновые boot'ы били бы /report на каждой навигации оператора.
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) { stopMon(); return; }
    if (tab === "mon") { loadMon(); startMon(); }
    else if (tab === "report" && !reportLoaded) load();
  });

  showTab("report");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
