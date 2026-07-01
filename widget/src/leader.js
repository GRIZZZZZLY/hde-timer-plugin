// Координация вкладок одного оператора: сетевой опрос ведёт РОВНО ОДНА вкладка
// («лидер»), остальные получают данные локально через BroadcastChannel. Убирает
// умножение исходящих запросов к HDE на число открытых вкладок.
//
// Лидерство берётся через Web Locks API (браузер сам отдаёт замок одной вкладке и
// сам освобождает при закрытии/краше). Если Web Locks недоступен — fallback на
// heartbeat через localStorage: лидер регулярно обновляет метку времени, прочие
// перехватывают роль, когда метка протухает.

export const LEADER_TTL_MS = 5000;   // метка старше — лидера считаем мёртвым
export const HEARTBEAT_MS = 2000;    // как часто лидер обновляет метку / прочие проверяют

// Нет живого лидера в записи (пусто, битая или протухшая метка).
export function leaderExpired(entry, now, ttl = LEADER_TTL_MS) {
  if (!entry || typeof entry.ts !== "number") return true;
  return now - entry.ts > ttl;
}

// Один шаг heartbeat-fallback — чистое ядро выбора лидера без Web Locks.
// raw — сырая строка из localStorage (или null). Возвращает что записать и как
// изменилась роль этой вкладки.
export function heartbeatStep({ raw, myId, wasLeader, now, ttl = LEADER_TTL_MS }) {
  let entry = null;
  if (raw) { try { entry = JSON.parse(raw); } catch (_) { entry = null; } }
  const mine = !!entry && entry.id === myId;
  if (leaderExpired(entry, now, ttl) || mine) {
    // свободно или уже наше → берём/держим лидерство (обновляем метку)
    return { write: { id: myId, ts: now }, become: !wasLeader, resign: false };
  }
  // живой чужой лидер → уступаем
  return { write: null, become: false, resign: wasLeader };
}

// Фабрика координатора. env инъектирует среду (для тестируемости и работы в
// родительском окне HDE). Колбэки onAcquire/onRelease вызываются РОВНО на смене
// роли (createLeader сам гасит повторы).
export function createLeader({ env, id, name = "htw-poll-leader", onAcquire, onRelease }) {
  let active = false;   // вкладка хочет лидерство (видима)
  let leading = false;  // фактически лидер сейчас
  const become = () => { if (!leading) { leading = true; onAcquire(); } };
  const resign = () => { if (leading) { leading = false; onRelease(); } };

  const locks = env.locks;
  const useLocks = !!(locks && typeof locks.request === "function" && env.AbortController);
  const storage = env.storage || null;

  // ── Web Locks путь ────────────────────────────────────────────────────────
  let ctl = null, releaseHold = null;
  function lockAcquire() {
    if (ctl) return;
    ctl = new env.AbortController();
    // Промис из колбэка держим незавершённым → замок наш, пока не release/abort.
    Promise.resolve()
      .then(() => locks.request(name, { signal: ctl.signal }, () => {
        become();
        return new Promise((res) => { releaseHold = res; });
      }))
      .catch(() => {}); // abort в очереди → штатное отклонение
  }
  function lockRelease() {
    resign();
    if (releaseHold) { releaseHold(); releaseHold = null; }
    if (ctl) { try { ctl.abort(); } catch (_) {} ctl = null; }
  }

  // ── Heartbeat fallback ────────────────────────────────────────────────────
  let hb = null;
  function hbTick() {
    let raw = null;
    try { raw = storage.getItem(name); } catch (_) {}
    const step = heartbeatStep({ raw, myId: id, wasLeader: leading, now: env.now() });
    if (step.write) { try { storage.setItem(name, JSON.stringify(step.write)); } catch (_) {} }
    if (step.become) become();
    if (step.resign) resign();
  }
  function hbAcquire() {
    if (hb) return;
    hbTick();                                   // сразу попытаться занять
    hb = env.setInterval(hbTick, HEARTBEAT_MS);
  }
  function hbRelease() {
    if (hb) { env.clearInterval(hb); hb = null; }
    try {
      const raw = storage.getItem(name);
      const e = raw ? JSON.parse(raw) : null;
      if (e && e.id === id) storage.removeItem(name); // освободить сразу, не ждать TTL
    } catch (_) {}
    resign();
  }

  return {
    acquire() {
      if (active) return; active = true;
      if (useLocks) lockAcquire();
      else if (storage) hbAcquire();
      else become();                            // нет координации → одиночный лидер
    },
    release() {
      if (!active) return; active = false;
      if (useLocks) lockRelease();
      else if (storage) hbRelease();
      else resign();
    },
    stop() { this.release(); },
    isLeading: () => leading,
  };
}
