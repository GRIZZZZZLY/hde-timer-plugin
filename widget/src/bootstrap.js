import { mountReport } from "./report.js";
import { makeApi } from "./api.js";
import { mountWidget } from "./widget.js";

const STYLE = `
.htw-root{background:#fff;border:1px solid #d8e2e6;border-radius:10px;font:13px "Segoe UI",system-ui,-apple-system,sans-serif;color:#1d2b33}
.htw-root.htw-floating{position:fixed;bottom:16px;right:16px;width:300px;z-index:99999;
  box-shadow:0 6px 20px rgba(20,60,72,.18);resize:both;overflow:auto;min-width:240px;min-height:120px;max-width:90vw;max-height:90vh}
.htw-root.htw-docked{position:static;width:auto;margin:8px 0;overflow:visible}
.htw-head{background:linear-gradient(180deg,#23869b,#1a6a7c);color:#fff;padding:7px 12px;border-radius:9px 9px 0 0;display:flex;justify-content:space-between;align-items:center;user-select:none}
.htw-head .htw-title{font-weight:600;display:flex;align-items:center;gap:6px;min-width:0}
.htw-summary{display:inline-flex;gap:4px;font-weight:400;font-size:11px}
.htw-pill{background:rgba(255,255,255,.16);border-radius:20px;padding:1px 8px;white-space:nowrap}
.htw-pill-r{background:#e05252}
.htw-head .htw-min{font-size:16px;cursor:pointer;line-height:1;padding:0 4px}
.htw-head-btns{display:flex;align-items:center;gap:6px}
.htw-help{cursor:pointer;width:15px;height:15px;border:1px solid #fff;border-radius:50%;font-size:11px;line-height:14px;text-align:center;flex:none}
.htw-helpbox{display:none;padding:8px 12px;font-size:11px;line-height:1.5;color:#33424a;background:#f4f9fa;border-bottom:1px solid #d6e6ea}
.htw-helpbox.htw-open{display:block}
.htw-toast{display:flex;align-items:center;gap:8px;background:#2e7d32;color:#fff;padding:6px 12px;font-size:12px}
.htw-toast[hidden]{display:none}
.htw-toast-act{margin-left:auto;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.6);color:#fff;border-radius:14px;padding:1px 10px;font-size:11px;cursor:pointer;white-space:nowrap}
.htw-toast-act:hover{background:rgba(255,255,255,.35)}
.htw-root.htw-collapsed{height:auto!important;min-height:0;resize:none}
.htw-root.htw-collapsed .htw-body{display:none}
.htw-body{padding:10px 12px 12px}
.htw-ticket{margin-bottom:9px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-tlink{color:#23869b;font-weight:600;text-decoration:none}
.htw-tlink:hover{text-decoration:underline}
.htw-noticket{color:#8fa2ab}
.htw-quick{display:flex;gap:6px;margin-bottom:8px}
.htw-q,.htw-attime-btn{flex:1;border:1px solid #cfe0e5;background:#f4f9fa;color:#1a6a7c;border-radius:20px;padding:5px 0;text-align:center;font-size:12px;font-weight:600;cursor:pointer;transition:background .15s,color .15s}
.htw-q:hover,.htw-attime-btn:hover{background:#23869b;border-color:#23869b;color:#fff}
.htw-row{display:flex;gap:6px;margin-bottom:8px;align-items:center}
.htw-min-in{flex:1;min-width:0;padding:4px 8px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-add{background:#23869b;color:#fff;border:none;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:14px;line-height:1.2}
.htw-add:hover{background:#1a6a7c}
.htw-confirm{background:#fff8e6;border:1px solid #f0dfae;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:12px}
.htw-confirm[hidden]{display:none}
.htw-confirm-btns{display:flex;gap:6px;margin-top:6px}
.htw-c-yes{background:#23869b;color:#fff;border:none;border-radius:14px;padding:3px 12px;cursor:pointer;font-size:12px}
.htw-c-yes:hover{background:#1a6a7c}
.htw-c-no{background:none;border:1px solid #cfe0e5;color:#5a6b74;border-radius:14px;padding:3px 12px;cursor:pointer;font-size:12px}
.htw-attime{display:flex;flex-direction:column;gap:5px;margin-bottom:8px;padding:8px 10px;background:#f4f9fa;border:1px solid #d6e6ea;border-radius:8px}
.htw-attime[hidden]{display:none}
.htw-attime-val{font-weight:600;text-align:center;font-size:12px}
.htw-attime-row{display:flex;align-items:center;gap:6px;font-size:12px}
.htw-attime-row input[type=time]{flex:1;padding:3px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-attime-go{background:#23869b;color:#fff;border:none;border-radius:6px;padding:4px 10px;cursor:pointer}
.htw-group{font-size:10.5px;font-weight:700;letter-spacing:.7px;color:#8fa2ab;text-transform:uppercase;margin:10px 0 5px}
.htw-card{position:relative;border:1px solid #e3ecef;border-radius:8px;padding:8px 10px 11px;margin-bottom:7px;background:#fff}
.htw-card::before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--c,#8fa2ab)}
.htw-card.htw-overdue{background:#fdf3f3;border-color:#f2d4d4}
.htw-row1{display:flex;align-items:baseline;gap:8px}
.htw-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#2a3b44;font-weight:600;font-size:12.5px;text-decoration:none}
.htw-label:hover{color:#23869b;text-decoration:underline}
.htw-time-val{font:700 16px/1 ui-monospace,"Cascadia Mono",Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--c,#2a3b44)}
.htw-meta{display:flex;align-items:center;gap:8px;margin-top:3px;font-size:11px;color:#7d8f98;min-height:18px}
.htw-meta > span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-actions{display:flex;gap:2px;opacity:0;transition:opacity .15s}
.htw-card:hover .htw-actions,.htw-card:focus-within .htw-actions{opacity:1}
.htw-actions button{background:none;border:none;cursor:pointer;font-size:13px;color:#5a6b74;padding:0 4px;border-radius:4px}
.htw-actions button:hover{background:#e8f1f4;color:#1a6a7c}
.htw-actions button.htw-on{color:#1a6a7c;background:#e8f1f4;box-shadow:inset 0 0 0 1px #9cc6d0}
.htw-ack{border:none;background:#c62828;color:#fff;border-radius:14px;font-size:11px;font-weight:600;padding:2px 10px;cursor:pointer;white-space:nowrap}
.htw-ack:hover{background:#a82020}
.htw-ext{border:1px solid #cfe0e5;background:#f4f9fa;color:#1a6a7c;border-radius:14px;font-size:11px;font-weight:600;padding:1px 8px;cursor:pointer;white-space:nowrap}
.htw-ext:hover{background:#23869b;border-color:#23869b;color:#fff}
.htw-note{font-size:11px;color:#7d8f98;font-style:italic;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.htw-note-edit{background:#f4f9fa;border:1px solid #d6e6ea;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:12px}
.htw-note-edit[hidden]{display:none}
.htw-note-title{margin-bottom:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#33424a;font-weight:600}
.htw-note-row{display:flex;gap:6px}
.htw-note-in{flex:1;min-width:0;padding:4px 8px;border:1px solid #cfe0e5;border-radius:6px;font:inherit}
.htw-note-save{background:#23869b;color:#fff;border:none;border-radius:6px;padding:4px 10px;cursor:pointer}
.htw-note-cancel{background:none;border:1px solid #cfe0e5;color:#5a6b74;border-radius:6px;padding:4px 10px;cursor:pointer}
.htw-bar{position:absolute;left:10px;right:10px;bottom:4px;height:3px;border-radius:3px;background:#edf2f4;overflow:hidden}
.htw-bar i{display:block;height:100%;background:var(--c,#23869b);border-radius:3px}
.htw-empty{border:1.5px dashed #cfdde2;border-radius:8px;padding:14px 12px;text-align:center;color:#8fa2ab;font-size:12px;margin-top:4px}
.htw-badge{position:absolute;top:2px;right:2px;background:#c62828;color:#fff;border-radius:9px;font-size:10px;line-height:16px;min-width:16px;height:16px;padding:0 4px;text-align:center;z-index:100000;box-sizing:border-box}
.htw-blink{animation:htw-blink 1.6s ease-in-out infinite}
.htw-flash{outline:3px solid #c62828}
@keyframes htw-blink{50%{background:#ffe3e3}}
`;

function ensureStyle(pdoc) {
  if (!pdoc.getElementById("htw-style")) {
    const st = pdoc.createElement("style");
    st.id = "htw-style"; st.textContent = STYLE;
    pdoc.head.appendChild(st);
  }
}

// Точка монтирования в сайдбаре: явный селектор (MOUNT_SEL) или эвристика по заголовку "Метки".
function resolveMount(pdoc, cfg) {
  if (cfg.mountSelector) {
    const el = pdoc.querySelector(cfg.mountSelector);
    if (el) return el;
  }
  const nodes = pdoc.querySelectorAll("div,span,h1,h2,h3,h4,h5,a,p,b");
  for (const e of nodes) {
    if (e.children.length <= 1 && (e.textContent || "").trim().toLowerCase() === "метки") {
      // поднимаемся от заголовка к BEM-блоку секции меток (класс-токен, кончающийся на "tags")
      let p = e;
      for (let i = 0; i < 6 && p; i++) {
        const cls = (p.getAttribute && p.getAttribute("class")) || "";
        if (/(?:^|\s)[\w-]*tags(?:\s|$)/.test(cls)) return p;
        p = p.parentElement;
      }
      return e.parentElement || e;
    }
  }
  return null;
}

function isEnabled() {
  try { return localStorage.getItem("htw-enabled") !== "0"; } catch (_) { return true; }
}

export function boot(parentWin, cfg) {
  const pdoc = parentWin.document;
  ensureStyle(pdoc);
  const api = makeApi(cfg.apiBase, cfg.authId);

  function unmount() {
    cfg.reattach = null;
    if (parentWin.__HDE_TIMER_TEARDOWN__) { try { parentWin.__HDE_TIMER_TEARDOWN__(); } catch (_) {} parentWin.__HDE_TIMER_TEARDOWN__ = null; }
    const old = pdoc.getElementById("htw-root");
    if (old) old.remove();
  }

  function mount() {
    unmount();
    const root = pdoc.createElement("div");
    root.id = "htw-root";
    root.className = "htw-root htw-docked";
    // HDE-сайдбар (SPA) перерисовывается и выкидывает узел — переустанавливаем в актуальный блок.
    // Только на странице тикета: эвристика «Метки» ложно срабатывает на других страницах
    // (напр. drag-параметр «Метки» в конструкторе глобального отчёта) — виджет попадал
    // внутрь чужой формы. При уходе с тикета узел отцепляем.
    cfg.reattach = () => {
      if (!/\/ticket\/\d+/.test(parentWin.location.href)) {
        if (root.isConnected) root.remove();
        return;
      }
      if (root.isConnected) return;
      const parent = resolveMount(pdoc, cfg);
      if (parent) parent.appendChild(root);
    };
    cfg.reattach();
    parentWin.__HDE_TIMER_TEARDOWN__ = mountWidget(root, api, cfg);
  }

  // Тумблер показа виджета (используется из окна отчёта); состояние в localStorage.
  if (typeof window !== "undefined") {
    window.__HDE_TIMER_IS_ENABLED__ = isEnabled;
    window.__HDE_TIMER_SET_ENABLED__ = (on) => {
      try { localStorage.setItem("htw-enabled", on ? "1" : "0"); } catch (_) {}
      if (on) mount(); else unmount();
    };
  }

  if (isEnabled()) mount();

  // Дашборд — в СОБСТВЕННЫЙ документ окна плагина (не в parent).
  try { mountReport(document.body, api, cfg); } catch (_) {}
}

// Плагин исполняется в iframe-контексте HDE; виджет монтируется в родительскую страницу.
if (typeof window !== "undefined") {
  window.__HDE_TIMER_BOOT__ = (cfg) => boot(window.parent, cfg);
}
