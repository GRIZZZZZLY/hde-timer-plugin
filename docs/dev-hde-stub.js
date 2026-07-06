// Фейковый HDE для локального dev-стенда (docs/dev-harness.html).
// Ни одного запроса к реальному HDE: HDE.request эмулируется in-memory хранилищем.
(function () {
  function now() { return Math.floor(Date.now() / 1000); }
  var seq = 4;
  var timers = [
    { id: 1, operator_id: "98", ticket_url: "#/ticket/4790", ticket_label: "#4790 · Возврат по терминалу", duration_sec: 900, end_ts: now() - 133, state: "running", paused_remaining_sec: null, acked: 0, autoopen: 0 },
    { id: 2, operator_id: "98", ticket_url: "#/ticket/4812", ticket_label: "#4812 · Не приходит чек ККМ", duration_sec: 900, end_ts: now() + 452, state: "running", paused_remaining_sec: null, acked: 0, autoopen: 1, note: "перезвонить по счёту 1042" },
    { id: 3, operator_id: "98", ticket_url: "#/ticket/4795", ticket_label: "#4795 · Ошибка синхронизации", duration_sec: 1800, end_ts: null, state: "paused", paused_remaining_sec: 900, acked: 0, autoopen: 0 },
  ];

  function findTimer(id) {
    for (var i = 0; i < timers.length; i++) if (timers[i].id === id) return timers[i];
    return null;
  }

  function patch(t, data) {
    var a = data.action;
    if (a === "pause" && t.state === "running") { t.paused_remaining_sec = t.end_ts - now(); t.end_ts = null; t.state = "paused"; }
    else if (a === "resume" && t.state === "paused") { t.end_ts = now() + t.paused_remaining_sec; t.paused_remaining_sec = null; t.state = "running"; }
    else if (a === "reset") { t.state = "running"; t.end_ts = now() + t.duration_sec; t.paused_remaining_sec = null; t.acked = 0; }
    else if (a === "set") { t.duration_sec = data.duration_sec; t.state = "running"; t.end_ts = now() + data.duration_sec; t.paused_remaining_sec = null; t.acked = 0; }
    else if (a === "ack") { t.acked = 1; }
    else if (a === "autoopen") { t.autoopen = data.autoopen ? 1 : 0; }
    else if (a === "extend") {
      var add = data.extend_sec || 0;
      if (t.state === "paused") t.paused_remaining_sec += add;
      else t.end_ts = Math.max(t.end_ts, now()) + add;
      t.acked = 0;
    }
    else if (a === "note") { t.note = data.note || ""; }
    return t;
  }

  var reportRows = [
    { operator_id: "98", operator_name: "Иванова А.", created: 34, expired: 4, in_time: 29 },
    { operator_id: "99", operator_name: "Петров К.", created: 27, expired: 10, in_time: 17 },
    { operator_id: "100", operator_name: "Сидорова М.", created: 19, expired: 1, in_time: 18 },
    { operator_id: "101", operator_name: "Новенький Н.", created: 2, expired: 0, in_time: 0 },
  ];
  var statsBucket = { total: 7, list: 4, action: 2, report: 1, webhook: 0, other: 0 };

  function route(opts) {
    var url = opts.url, m;
    if (opts.method === "GET" && url.indexOf("/timers") === 0) return { timers: timers, now: now() };
    if (opts.method === "POST" && url.indexOf("/timers") === 0) {
      var d = opts.data;
      var t = { id: seq++, operator_id: d.operator_id, ticket_url: d.ticket_url, ticket_label: d.ticket_label, duration_sec: d.duration_sec, end_ts: now() + d.duration_sec, state: "running", paused_remaining_sec: null, acked: 0, autoopen: d.autoopen ? 1 : 0 };
      timers.push(t);
      return { timer: t, now: now() };
    }
    if (opts.method === "PATCH" && (m = /\/timers\/(\d+)/.exec(url))) {
      var tt = findTimer(Number(m[1]));
      return { timer: tt ? patch(tt, opts.data || {}) : null, now: now() };
    }
    if (opts.method === "DELETE" && (m = /\/timers\/(\d+)/.exec(url))) {
      timers = timers.filter(function (x) { return x.id !== Number(m[1]); });
      return { ok: 1, now: now() };
    }
    if (url.indexOf("/report/all") === 0) {
      var periods = {};
      ["today", "week", "month", "all"].forEach(function (p) { periods[p] = { since: 0, rows: reportRows }; });
      return { periods: periods, now: now() };
    }
    if (url.indexOf("/stats") === 0) {
      return { last_minute: statsBucket, last_hour: statsBucket, last_24h: statsBucket, avg_per_hour_24h: 37, now: now() };
    }
    return { now: now() };
  }

  window.HDE = {
    vars: { API_BASE: "" },
    on: function (ev, fn) { if (ev === "ready") setTimeout(fn, 0); },
    request: function (opts) {
      return new Promise(function (resolve) { setTimeout(function () { resolve(route(opts)); }, 120); });
    },
  };
})();
