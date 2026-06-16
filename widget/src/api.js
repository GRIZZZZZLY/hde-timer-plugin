export function makeApi(apiBase, secret) {
  const headers = { "Content-Type": "application/json", "X-Plugin-Secret": secret };
  let skew = 0; // serverNow - clientNow (seconds)

  function clientNow() { return Math.floor(Date.now() / 1000); }

  async function req(path, opts = {}) {
    const r = await fetch(apiBase + path, { ...opts, headers });
    if (!r.ok) throw new Error("http " + r.status);
    const json = await r.json();
    if (json && typeof json.now === "number") skew = json.now - clientNow();
    return json;
  }

  return {
    list: (op) => req(`/timers?op=${encodeURIComponent(op)}`),
    create: (body) => req("/timers", { method: "POST", body: JSON.stringify(body) }),
    action: (id, action) => req(`/timers/${id}`, { method: "PATCH", body: JSON.stringify({ action }) }),
    remove: (id) => req(`/timers/${id}`, { method: "DELETE" }),
    serverNow: () => clientNow() + skew,
  };
}
