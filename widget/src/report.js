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
