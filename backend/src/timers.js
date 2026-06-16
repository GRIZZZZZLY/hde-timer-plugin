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
  db.prepare("UPDATE timers SET state='running', end_ts=?, paused_remaining_sec=NULL, acked=0 WHERE id=?")
    .run(now + t.duration_sec, id);
  return getTimer(db, id);
}

// Задать новую длительность (продление/дедлайн): перезапуск отсчёта от now.
export function setDuration(db, id, durationSec, now) {
  const t = getTimer(db, id);
  if (!t) return null;
  db.prepare("UPDATE timers SET duration_sec=?, state='running', end_ts=?, paused_remaining_sec=NULL, acked=0 WHERE id=?")
    .run(durationSec, now + durationSec, id);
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
