import { mountReport } from "./report.js";
import { makeApi } from "./api.js";
import { mountWidget } from "./widget.js";

const STYLE = `
.htw-root{background:#fff;border:1px solid #ccc;border-radius:8px;font:13px sans-serif;color:#222}
.htw-root.htw-floating{position:fixed;bottom:16px;right:16px;width:300px;z-index:99999;
  box-shadow:0 4px 16px rgba(0,0,0,.2);resize:both;overflow:auto;min-width:240px;min-height:120px;max-width:90vw;max-height:90vh}
.htw-root.htw-docked{position:static;width:auto;margin:8px 0;overflow:visible}
.htw-head{background:#23869b;color:#fff;padding:6px 10px;border-radius:8px 8px 0 0;display:flex;justify-content:space-between;align-items:center;user-select:none}
.htw-head .htw-title{font-weight:bold}
.htw-summary{font-weight:normal;font-size:12px}
.htw-head .htw-min{font-size:16px;cursor:pointer;line-height:1;padding:0 4px}
.htw-head-btns{display:flex;align-items:center;gap:6px}
.htw-help{cursor:pointer;width:15px;height:15px;border:1px solid #fff;border-radius:50%;font-size:11px;line-height:14px;text-align:center}
.htw-helpbox{display:none;padding:8px 10px;font-size:11px;line-height:1.5;color:#333;background:#f0f7f9;border-bottom:1px solid #d6e6ea}
.htw-helpbox.htw-open{display:block}
.htw-toast{background:#2e7d32;color:#fff;padding:6px 10px;font-size:12px}
.htw-toast[hidden]{display:none}
.htw-root.htw-collapsed{height:auto!important;min-height:0;resize:none}
.htw-root.htw-collapsed .htw-body{display:none}
.htw-body{padding:8px}
.htw-ticket{margin-bottom:8px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-tlink{color:#23869b;font-weight:bold;text-decoration:none}
.htw-tlink:hover{text-decoration:underline}
.htw-noticket{color:#999}
.htw-quick{display:flex;gap:4px;margin-bottom:6px;flex-wrap:wrap;align-items:center}
.htw-q{background:#eef6f8;border:1px solid #23869b;color:#23869b;border-radius:4px;padding:3px 6px;cursor:pointer;font-size:12px}
.htw-q:hover{background:#23869b;color:#fff}
.htw-row{display:flex;gap:4px;margin-bottom:8px;align-items:center;flex-wrap:wrap}
.htw-min-in{width:60px;padding:3px}
.htw-add{background:#23869b;color:#fff;border:none;border-radius:4px;padding:3px 9px;cursor:pointer;font-size:14px}
.htw-attime-btn{background:#eef6f8;border:1px solid #23869b;color:#23869b;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:12px}
.htw-attime-btn:hover{background:#23869b;color:#fff}
.htw-attime{display:flex;flex-direction:column;gap:5px;margin-bottom:8px;padding:8px;background:#f6f6f6;border-radius:4px}
.htw-attime[hidden]{display:none}
.htw-attime-val{font-weight:bold;text-align:center}
.htw-attime-row{display:flex;align-items:center;gap:6px;font-size:12px}
.htw-attime-row input[type=time]{flex:1;padding:3px}
.htw-attime-go{background:#23869b;color:#fff;border:none;border-radius:4px;padding:4px;cursor:pointer}
.htw-group{font-size:11px;font-weight:bold;color:#888;text-transform:uppercase;margin:6px 0 3px}
.htw-card{display:flex;flex-direction:column;gap:3px;padding:6px;margin-bottom:6px;background:#f6f6f6;border-radius:4px}
.htw-row1{display:flex;align-items:center;gap:6px}
.htw-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#23869b;text-decoration:none}
.htw-label:hover{text-decoration:underline}
.htw-time-val{font-variant-numeric:tabular-nums;font-weight:bold;white-space:nowrap}
.htw-actions{display:flex;gap:2px;justify-content:flex-end}
.htw-actions button{background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;opacity:.55}
.htw-actions button:hover{opacity:1}
.htw-actions button.htw-on{opacity:1;filter:drop-shadow(0 0 2px #23869b)}
.htw-empty{color:#999;text-align:center;padding:8px}
.htw-badge{position:absolute;top:2px;right:2px;background:#c62828;color:#fff;border-radius:9px;font-size:10px;line-height:16px;min-width:16px;height:16px;padding:0 4px;text-align:center;z-index:100000;box-sizing:border-box}
.htw-blink{animation:htw-blink 1s steps(2,start) infinite}
.htw-flash{outline:3px solid #c62828}
@keyframes htw-blink{50%{background:#ffd6d6}}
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
    cfg.reattach = () => {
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
