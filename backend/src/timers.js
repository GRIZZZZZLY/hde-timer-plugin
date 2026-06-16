export function getTimer(db, id) {
  return db.prepare("SELECT * FROM timers WHERE id = ?").get(id);
}

export function listTimers(db, operatorId) {
  return db.prepare(
    "SELECT * FROM timers WHERE operator_id = ? ORDER BY created_ts, id"
  ).all(operatorId);
}

export function createTimer(db, { operatorId, ticketUrl, ticketLabel, durationSec }, now) {
  const endTs = now + durationSec;
  const info = db.prepare(`
    INSERT INTO timers
      (operator_id, ticket_url, ticket_label, duration_sec, end_ts, state, paused_remaining_sec, created_ts)
    VALUES (?, ?, ?, ?, ?, 'running', NULL, ?)
  `).run(operatorId, ticketUrl, ticketLabel, durationSec, endTs, now);
  return getTimer(db, info.lastInsertRowid);
}
