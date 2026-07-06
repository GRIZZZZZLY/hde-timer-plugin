export function getTimer(db, id) {
  return db.prepare("SELECT * FROM timers WHERE id = ?").get(id);
}

export function listTimers(db, operatorId) {
  return db.prepare(
    "SELECT * FROM timers WHERE operator_id = ? ORDER BY created_ts, id"
  ).all(operatorId);
}

export function createTimer(db, { operatorId, ticketUrl, ticketLabel, durationSec, note, autoopen }, now) {
  const endTs = now + durationSec;
  const info = db.prepare(`
    INSERT INTO timers
      (operator_id, ticket_url, ticket_label, duration_sec, end_ts, state, paused_remaining_sec, created_ts, note, acked, autoopen)
    VALUES (?, ?, ?, ?, ?, 'running', NULL, ?, ?, 0, ?)
  `).run(operatorId, ticketUrl, ticketLabel, durationSec, endTs, now, note || "", autoopen ? 1 : 0);
  return getTimer(db, info.lastInsertRowid);
}

export function pauseTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "paused") return t;
  const remaining = t.end_ts - now;
  db.prepare("UPDATE timers SET state='paused', paused_remaining_sec=?, end_ts=NULL WHERE id=?")
    .run(remaining, id);
  return getTimer(db, id);
}

export function resumeTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "running") return t;
  db.prepare("UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL WHERE id=?")
    .run(now + t.paused_remaining_sec, id);
  return getTimer(db, id);
}

export function resetTimer(db, id, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL, acked=0, expired_logged=0 WHERE id=?")
    .run(now + t.duration_sec, id);
  return getTimer(db, id);
}

// Задать новую длительность (продление/дедлайн): перезапуск отсчёта от now.
export function setDuration(db, id, durationSec, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET duration_sec=?, state='running', end_ts=?, paused_remaining_sec=NULL, acked=0, expired_logged=0 WHERE id=?")
    .run(durationSec, now + durationSec, id);
  return getTimer(db, id);
}

// Продлить: сдвигает дедлайн на extendSec, базу duration_sec не трогает.
// Просроченному даёт extendSec от «сейчас» (не от старого end_ts); на паузе —
// увеличивает замороженный остаток. acked/expired_logged сбрасываются, как у reset.
export function extendTimer(db, id, extendSec, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  if (t.state === "paused") {
    db.prepare("UPDATE timers SET paused_remaining_sec = paused_remaining_sec + ?, acked=0, expired_logged=0 WHERE id=?")
      .run(extendSec, id);
  } else {
    db.prepare("UPDATE timers SET end_ts=?, acked=0, expired_logged=0 WHERE id=?")
      .run(Math.max(t.end_ts, now) + extendSec, id);
  }
  return getTimer(db, id);
}

export function ackTimer(db, id) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET acked=1 WHERE id=?").run(id);
  return getTimer(db, id);
}

export function setNote(db, id, note) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET note=? WHERE id=?").run(note, id);
  return getTimer(db, id);
}

export function setAutoopen(db, id, autoopen) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET autoopen=? WHERE id=?").run(autoopen ? 1 : 0, id);
  return getTimer(db, id);
}

export function deleteTimer(db, id) {
  db.prepare("DELETE FROM timers WHERE id = ?").run(id);
  return true;
}

export function ticketIdFromUrl(url) {
  const m = /\/ticket\/(\d+)/.exec(url || "");
  return m ? m[1] : "";
}

export function logEvent(db, { operatorId, operatorName, ticketId, type }, now) {
  db.prepare("INSERT INTO events (operator_id, operator_name, ticket_id, type, ts) VALUES (?,?,?,?,?)")
    .run(operatorId, operatorName || "", ticketId || "", type, now);
}

export function scanExpired(db, now) {
  const rows = db.prepare(
    "SELECT id, operator_id, ticket_url FROM timers WHERE state='running' AND end_ts IS NOT NULL AND end_ts <= ? AND expired_logged=0"
  ).all(now);
  const mark = db.prepare("UPDATE timers SET expired_logged=1 WHERE id=?");
  for (const t of rows) {
    logEvent(db, { operatorId: t.operator_id, operatorName: "", ticketId: ticketIdFromUrl(t.ticket_url), type: "expired" }, now);
    mark.run(t.id);
  }
  return rows.length;
}

export function reportRows(db, since) {
  const ev = db.prepare("SELECT operator_id, operator_name, type, ts FROM events WHERE ts >= ?").all(since);
  const map = new Map();
  for (const e of ev) {
    let r = map.get(e.operator_id);
    if (!r) { r = { operator_id: e.operator_id, operator_name: "", _nameTs: -1, created: 0, expired: 0, in_time: 0 }; map.set(e.operator_id, r); }
    if (e.type === "created") r.created++;
    else if (e.type === "expired") r.expired++;
    else if (e.type === "in_time") r.in_time++;
    if (e.operator_name && e.ts > r._nameTs) { r.operator_name = e.operator_name; r._nameTs = e.ts; }
  }
  // В отчёт попадают только операторы с известным именем.
  return [...map.values()].map(({ _nameTs, ...r }) => r).filter((r) => r.operator_name).sort((a, b) => b.created - a.created);
}
