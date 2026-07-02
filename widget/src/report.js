const PERIODS = [
  { key: "today", label: "Сегодня" },
  { key: "week", label: "Неделя" },
  { key: "month", label: "Месяц" },
  { key: "all", label: "Всё" },
];

const STYLE = `
html,body{margin:0}
.htw-rep{font:13px sans-serif;color:#222;padding:8px;box-sizing:border-box;width:100%;overflow-x:hidden}
.htw-rep *{box-sizing:border-box}
.htw-rep h2{font-size:15px;margin:0 0 8px}
.htw-rep-bar{display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap}
.htw-rep-bar button{border:1px solid #23869b;background:#fff;color:#23869b;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:12px}
.htw-rep-bar button.htw-rep-on{background:#23869b;color:#fff}
.htw-rep table{border-collapse:collapse;width:100%;table-layout:fixed}
.htw-rep th,.htw-rep td{border:1px solid #e0e0e0;padding:4px 6px;text-align:left;font-size:12px}
.htw-rep td:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-rep th{background:#f3f7f8;white-space:normal;word-break:break-word}
.htw-rep td.num,.htw-rep th.num{text-align:right;width:52px;font-variant-numeric:tabular-nums}
.htw-rep .htw-rep-exp{color:#c62828;font-weight:bold}
.htw-rep-empty{color:#999;padding:10px 0}
.htw-rep-toggle{display:flex;align-items:center;gap:6px;font-size:12px;color:#555;margin-bottom:8px;cursor:pointer}
.htw-rep-toggle input{margin:0}
.htw-rep-big{font-size:14px;font-weight:bold;margin:4px 0 8px}
.htw-rep-hint{color:#666;font-size:11px;margin-top:8px}
`;

export function mountReport(body, api, cfg) {
  const doc = body.ownerDocument;
  if (!doc.getElementById("htw-rep-style")) {
    const st = doc.createElement("style");
    st.id = "htw-rep-style"; st.textContent = STYLE;
    doc.head.appendChild(st);
  }
  let period = "today";
  let view = "report";   // "report" | "mon" — что показывает окно плагина
  let monTimer = null;   // авто-обновление панели мониторинга

  const root = doc.createElement("div");
  root.className = "htw-rep";
  root.innerHTML = `
    <h2>⏱ Отчёт по таймерам</h2>
    <div class="htw-rep-bar">
      ${PERIODS.map((p) => `<button data-p="${p.key}">${p.label}</button>`).join("")}
      <button class="htw-rep-mon" title="нагрузка на HDE (число запросов)">Мониторинг</button>
      <button class="htw-rep-refresh" title="обновить">⟳</button>
    </div>
    <label class="htw-rep-toggle"><input type="checkbox" class="htw-rep-enable"> Показывать виджет таймеров в сайдбаре</label>
    <div class="htw-rep-table"></div>`;
  body.innerHTML = "";
  body.appendChild(root);

  const tableEl = root.querySelector(".htw-rep-table");

  const enableCb = root.querySelector(".htw-rep-enable");
  const win = doc.defaultView;
  enableCb.checked = typeof win.__HDE_TIMER_IS_ENABLED__ !== "function" || win.__HDE_TIMER_IS_ENABLED__();
  enableCb.addEventListener("change", () => {
    if (win.__HDE_TIMER_SET_ENABLED__) win.__HDE_TIMER_SET_ENABLED__(enableCb.checked);
  });

  function markActive() {
    const rep = view === "report";
    root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
      b.classList.toggle("htw-rep-on", rep && b.dataset.p === period));
    root.querySelector(".htw-rep-mon").classList.toggle("htw-rep-on", view === "mon");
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

  // ── мониторинг нагрузки на HDE (число исходящих запросов) ──────────────────
  const MON_ROWS = [
    ["Всего", "total"], ["Опрос списка", "list"], ["Действия операторов", "action"],
    ["Отчёты", "report"], ["Вебхуки (входящие)", "webhook"], ["Прочее", "other"],
  ];
  async function loadMon(silent) {
    markActive();
    if (!silent) tableEl.innerHTML = "<div class='htw-rep-empty'>Загрузка…</div>";
    let s;
    try { s = await api.stats(); } catch (_) { s = null; }
    if (view !== "mon") return; // переключились, пока грузилось
    if (!s || !s.last_hour) {
      tableEl.innerHTML = "<div class='htw-rep-empty'>Не удалось получить статистику (обновите backend?)</div>";
      return;
    }
    const cell = (w, k) => `<td class="num">${(s[w] && s[w][k]) || 0}</td>`;
    const rows = MON_ROWS.map(([label, k]) =>
      `<tr><td>${label}</td>${cell("last_minute", k)}${cell("last_hour", k)}${cell("last_24h", k)}</tr>`).join("");
    tableEl.innerHTML = `
      <div class="htw-rep-big">В среднем за сутки: ${s.avg_per_hour_24h} запросов/час</div>
      <table>
        <thead><tr><th>Категория</th><th class="num">Минута</th><th class="num">Час</th><th class="num">Сутки</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="htw-rep-hint">«Опрос списка» — основной постоянный источник. Обновляется автоматически каждые 15 сек. Счётчик в памяти сервера — обнуляется при перезапуске backend.</div>`;
  }
  function startMon() { stopMon(); monTimer = doc.defaultView.setInterval(() => loadMon(true), 15000); }
  function stopMon() { if (monTimer) { doc.defaultView.clearInterval(monTimer); monTimer = null; } }

  root.querySelectorAll(".htw-rep-bar button[data-p]").forEach((b) =>
    b.addEventListener("click", () => { view = "report"; period = b.dataset.p; stopMon(); load(); }));
  root.querySelector(".htw-rep-mon").addEventListener("click", () => {
    if (view === "mon") return;
    view = "mon"; loadMon(); startMon();
  });
  root.querySelector(".htw-rep-refresh").addEventListener("click", () => (view === "mon" ? loadMon() : load()));

  load();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
