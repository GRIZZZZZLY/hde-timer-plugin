import { makeApi } from "./api.js";
import { mountWidget } from "./widget.js";

const STYLE = `
.htw-root{position:fixed;bottom:16px;right:16px;width:300px;z-index:99999;background:#fff;
  border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.2);font:13px sans-serif;color:#222;
  resize:both;overflow:auto;min-width:240px;min-height:120px;max-width:90vw;max-height:90vh}
.htw-head{background:#23869b;color:#fff;padding:6px 10px;border-radius:8px 8px 0 0;display:flex;justify-content:space-between;align-items:center;user-select:none}
.htw-head .htw-title{font-weight:bold}
.htw-head .htw-min{font-size:16px;cursor:pointer;line-height:1;padding:0 4px}
.htw-root.htw-collapsed{height:auto!important;min-height:0;resize:none}
.htw-root.htw-collapsed .htw-body{display:none}
.htw-body{padding:8px}
.htw-ticket{margin-bottom:8px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-tlink{color:#23869b;font-weight:bold;text-decoration:none}
.htw-tlink:hover{text-decoration:underline}
.htw-noticket{color:#999}
.htw-quick{display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;align-items:center}
.htw-q{background:#eef6f8;border:1px solid #23869b;color:#23869b;border-radius:4px;padding:3px 6px;cursor:pointer;font-size:12px}
.htw-q:hover{background:#23869b;color:#fff}
.htw-min-in{width:54px;padding:3px}
.htw-add{background:#23869b;color:#fff;border:none;border-radius:4px;padding:3px 9px;cursor:pointer;font-size:14px}
.htw-card{display:flex;align-items:center;gap:6px;padding:6px;margin-bottom:6px;background:#f6f6f6;border-radius:4px}
.htw-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#23869b;text-decoration:none}
.htw-label:hover{text-decoration:underline}
.htw-time-val{font-variant-numeric:tabular-nums;font-weight:bold;white-space:nowrap}
.htw-actions{display:flex;gap:2px}
.htw-actions button{background:none;border:none;cursor:pointer;font-size:14px;padding:0 2px}
.htw-empty{color:#999;text-align:center;padding:8px}
.htw-blink{animation:htw-blink 1s steps(2,start) infinite}
.htw-flash{outline:3px solid #c62828}
@keyframes htw-blink{50%{background:#ffd6d6}}
`;

export function boot(parentWin, cfg) {
  const pdoc = parentWin.document;
  if (pdoc.getElementById("htw-root")) {
    parentWin.__HDE_TIMER_TEARDOWN__ && parentWin.__HDE_TIMER_TEARDOWN__(); // re-mount fresh
  }
  if (!pdoc.getElementById("htw-style")) {
    const st = pdoc.createElement("style");
    st.id = "htw-style"; st.textContent = STYLE;
    pdoc.head.appendChild(st);
  }
  let root = pdoc.getElementById("htw-root");
  if (!root) {
    root = pdoc.createElement("div");
    root.id = "htw-root"; root.className = "htw-root";
    pdoc.body.appendChild(root);
  }
  const api = makeApi(cfg.apiBase, cfg.authId);
  parentWin.__HDE_TIMER_TEARDOWN__ = mountWidget(root, api, cfg);
}

// Плагин исполняется в iframe-контексте HDE; виджет монтируется в родительскую страницу.
if (typeof window !== "undefined") {
  window.__HDE_TIMER_BOOT__ = (cfg) => boot(window.parent, cfg);
}
