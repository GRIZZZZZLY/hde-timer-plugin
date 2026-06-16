import { makeApi } from "./api.js";
import { mountWidget } from "./widget.js";

const STYLE = `
.htw-root{position:fixed;bottom:16px;right:16px;width:300px;z-index:99999;background:#fff;
  border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.2);font:13px sans-serif;color:#222}
.htw-head{background:#23869b;color:#fff;padding:6px 10px;border-radius:8px 8px 0 0;display:flex;justify-content:space-between;align-items:center;cursor:default}
.htw-head .htw-min{background:none;border:none;color:#fff;font-size:16px;cursor:pointer;line-height:1}
.htw-root.htw-collapsed .htw-body{display:none}
.htw-body{padding:8px}
.htw-new{display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap}
.htw-new input{flex:1;min-width:60px;padding:3px}
.htw-new .htw-add{background:#23869b;color:#fff;border:none;border-radius:4px;padding:3px 6px;cursor:pointer}
.htw-card{display:flex;align-items:center;gap:6px;padding:6px;margin-bottom:6px;background:#f6f6f6;border-radius:4px}
.htw-label{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.htw-time-val{font-variant-numeric:tabular-nums;font-weight:bold}
.htw-actions button{background:none;border:none;cursor:pointer;font-size:14px}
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
