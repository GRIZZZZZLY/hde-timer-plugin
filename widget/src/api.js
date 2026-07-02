// Networking через HDE.request — серверный прокси HDE, обходит браузерный CSP/CORS.
// Секрет уходит серверной переменной {{PLUGIN_SECRET}} (подставляется HDE на сервере,
// в браузер не попадает). authId опционален: id записи "Доступы для авторизации" в плагине,
// если инсталляция HDE требует его для разрешения внешнего хоста.
export function makeApi(apiBase, authId) {
  let skew = 0; // serverNow - clientNow (sec)
  const clientNow = () => Math.floor(Date.now() / 1000);

  async function req({ url, method, data }) {
    const opts = {
      url: apiBase + url,
      method,
      contentType: "application/json",
      headers: { "X-Plugin-Secret": "{{PLUGIN_SECRET}}" },
    };
    if (authId) opts.auth = authId;
    if (data !== undefined) opts.data = data;

    const res = await HDE.request(opts);
    const body = unwrap(res);
    if (body && typeof body.now === "number") skew = body.now - clientNow();
    return body;
  }

  return {
    list: (op) => req({ url: `/timers?op=${encodeURIComponent(op)}`, method: "GET" }),
    create: (data) => req({ url: "/timers", method: "POST", data }),
    action: (id, action, extra) => req({ url: `/timers/${id}`, method: "PATCH", data: { action, ...(extra || {}) } }),
    remove: (id) => req({ url: `/timers/${id}`, method: "DELETE" }),
    report: (period) => req({ url: `/report?period=${encodeURIComponent(period || "all")}`, method: "GET" }),
    reportAll: () => req({ url: "/report/all", method: "GET" }), // все периоды одним запросом (бережём лимит HDE)
    stats: () => req({ url: "/stats?format=json", method: "GET" }), // нагрузка на HDE-прокси (секрет в заголовке)
    // Follower-вкладка не делает своих запросов — подхватывает серверное время из
    // broadcast лидера, чтобы отсчёт шёл синхронно без лишних обращений к HDE.
    syncNow: (serverNowSec) => { if (typeof serverNowSec === "number") skew = serverNowSec - clientNow(); },
    serverNow: () => clientNow() + skew,
  };
}

// HDE.request может обернуть тело по-разному: вернуть его напрямую, как {data: body},
// {data: "json-строка"}, {body: ...} и т.п. Разворачиваем вложенность и парсим строки,
// пока не найдём объект с полем timers/timer/now.
function unwrap(res) {
  let b = res;
  for (let i = 0; i < 5 && b && typeof b === "object"; i++) {
    if (Array.isArray(b.timers) || b.timer !== undefined || typeof b.now === "number") return b;
    let next;
    if (b.data !== undefined) next = b.data;
    else if (b.body !== undefined) next = b.body;
    else if (b.response !== undefined) next = b.response;
    else break;
    if (typeof next === "string") { try { next = JSON.parse(next); } catch (_) {} }
    b = next;
  }
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (_) {} }
  return b;
}
