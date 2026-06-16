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
    // HDE.request может вернуть тело напрямую ИЛИ обёртку {data: body}. Разворачиваем оба случая.
    let body = (res && res.data !== undefined) ? res.data : res;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (_) {} }
    if (body && typeof body.now === "number") skew = body.now - clientNow();
    return body;
  }

  return {
    list: (op) => req({ url: `/timers?op=${encodeURIComponent(op)}`, method: "GET" }),
    create: (data) => req({ url: "/timers", method: "POST", data }),
    action: (id, action) => req({ url: `/timers/${id}`, method: "PATCH", data: { action } }),
    remove: (id) => req({ url: `/timers/${id}`, method: "DELETE" }),
    serverNow: () => clientNow() + skew,
  };
}
