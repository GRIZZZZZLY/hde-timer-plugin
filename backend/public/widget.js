(()=>{function b(t,n){let o={"Content-Type":"application/json","X-Plugin-Secret":n},r=0;function d(){return Math.floor(Date.now()/1e3)}async function s(a,c={}){let f=await fetch(t+a,{...c,headers:o});if(!f.ok)throw new Error("http "+f.status);let l=await f.json();return l&&typeof l.now=="number"&&(r=l.now-d()),l}return{list:a=>s(`/timers?op=${encodeURIComponent(a)}`),create:a=>s("/timers",{method:"POST",body:JSON.stringify(a)}),action:(a,c)=>s(`/timers/${a}`,{method:"PATCH",body:JSON.stringify({action:c})}),remove:a=>s(`/timers/${a}`,{method:"DELETE"}),serverNow:()=>d()+r}}function x(t){let n=/^(\d{1,2}):(\d{2})$/.exec(String(t).trim());if(!n)return null;let o=Number(n[1]),r=Number(n[2]);if(r>59)return null;let d=o*3600+r*60;return d>0?d:null}function _(t){let n=t<0,o=Math.abs(Math.trunc(t)),r=Math.floor(o/3600);o-=r*3600;let d=Math.floor(o/60),s=o-d*60,a=c=>String(c).padStart(2,"0");return`${n?"-":""}${a(r)}:${a(d)}:${a(s)}`}function g(t){return t<=0?"red":t<=300?"yellow":"green"}function h(t,n){return t.state==="paused"?t.paused_remaining_sec:t.end_ts-n}var y={green:"#2e7d32",yellow:"#f9a825",red:"#c62828"};function v(t,n,o){let r=[],d=new Set,s=null;t.innerHTML=`
    <div class="htw-head">\u23F1 \u0422\u0430\u0439\u043C\u0435\u0440\u044B <button class="htw-min" title="\u0441\u0432\u0435\u0440\u043D\u0443\u0442\u044C">_</button></div>
    <div class="htw-body">
      <div class="htw-new">
        <input class="htw-url" placeholder="\u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0438\u043A\u0435\u0442" />
        <input class="htw-time" placeholder="\u0427\u0427:\u041C\u041C" size="6" />
        <button class="htw-add">+\u0442\u0430\u0439\u043C\u0435\u0440</button>
      </div>
      <div class="htw-list"></div>
    </div>`;let a=i=>t.querySelector(i),c=a(".htw-list"),f=a(".htw-url"),l=a(".htw-time");o.currentUrl&&/\/tickets?\//i.test(o.currentUrl)&&(f.value=o.currentUrl),a(".htw-min").addEventListener("click",()=>t.classList.toggle("htw-collapsed")),a(".htw-add").addEventListener("click",async()=>{let i=x(l.value),e=f.value.trim();if(!i||!e){l.style.borderColor="red";return}l.style.borderColor="",await n.create({operator_id:o.operatorId,ticket_url:e,ticket_label:C(e),duration_sec:i}),l.value="",await p()}),c.addEventListener("click",async i=>{let e=i.target.closest("[data-id]");if(!e)return;let u=Number(e.dataset.id),w=i.target.dataset.act;if(w==="go"){window.open(e.dataset.url,"_blank");return}w==="pause"&&await n.action(u,e.dataset.state==="paused"?"resume":"pause"),w==="reset"&&(d.delete(u),await n.action(u,"reset")),w==="del"&&await n.remove(u),await p()});async function p(){r=(await n.list(o.operatorId)).timers,m()}function m(){let i=n.serverNow();c.innerHTML=r.map(e=>{let u=h(e,i),w=g(u);return`<div class="htw-card${w==="red"&&e.state==="running"?" htw-blink":""}" data-id="${e.id}" data-url="${I(e.ticket_url)}" data-state="${e.state}" style="border-left:4px solid ${y[w]}">
        <div class="htw-label">${k(e.ticket_label)}</div>
        <div class="htw-time-val" style="color:${y[w]}">${_(u)}${e.state==="paused"?" \u23F8":""}</div>
        <div class="htw-actions">
          <button data-act="go">\u2197</button>
          <button data-act="pause">${e.state==="paused"?"\u25B6":"\u23F8"}</button>
          <button data-act="reset">\u27F2</button>
          <button data-act="del">\u2715</button>
        </div>
      </div>`}).join("")||'<div class="htw-empty">\u043D\u0435\u0442 \u0442\u0430\u0439\u043C\u0435\u0440\u043E\u0432</div>'}function $(){let i=n.serverNow();for(let e of r){if(e.state!=="running")continue;h(e,i)<=0&&!d.has(e.id)&&(d.add(e.id),M(e))}m()}function M(i){N(),T(i.id),o.notify&&"Notification"in window&&Notification.permission==="granted"&&new Notification("\u0422\u0430\u0439\u043C\u0435\u0440 \u0438\u0441\u0442\u0451\u043A",{body:i.ticket_label})}function N(){try{s=s||new(window.AudioContext||window.webkitAudioContext);let i=s.createOscillator(),e=s.createGain();i.connect(e),e.connect(s.destination),i.frequency.value=880,e.gain.value=.1,i.start(),i.stop(s.currentTime+.25)}catch{}}function T(i){t.classList.remove("htw-collapsed");let e=c.querySelector(`[data-id="${i}"]`);e&&(e.classList.add("htw-flash"),setTimeout(()=>e.classList.remove("htw-flash"),3e3))}o.notify&&"Notification"in window&&Notification.permission==="default"&&Notification.requestPermission(),p();let H=setInterval($,1e3);return()=>clearInterval(H)}function C(t){let n=/tickets?\/(\d+)/i.exec(t);return n?`\u0422\u0438\u043A\u0435\u0442 #${n[1]}`:t}function k(t){return String(t).replace(/[&<>"]/g,n=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[n])}function I(t){return k(t)}var S=`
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
`;function E(t,n){let o=t.document;if(o.getElementById("htw-root")&&t.__HDE_TIMER_TEARDOWN__&&t.__HDE_TIMER_TEARDOWN__(),!o.getElementById("htw-style")){let s=o.createElement("style");s.id="htw-style",s.textContent=S,o.head.appendChild(s)}let r=o.getElementById("htw-root");r||(r=o.createElement("div"),r.id="htw-root",r.className="htw-root",o.body.appendChild(r));let d=b(n.apiBase,n.secret);t.__HDE_TIMER_TEARDOWN__=v(r,d,n)}typeof window!="undefined"&&(window.__HDE_TIMER_REBOOT__=t=>E(window,t),window.__HDE_TIMER_CFG__&&E(window,window.__HDE_TIMER_CFG__));})();
