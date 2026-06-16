import { DatabaseSync } from "node:sqlite";

export function openDb(path) {
  const db = new DatabaseSync(path);
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS timers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operator_id TEXT NOT NULL,
      ticket_url TEXT NOT NULL,
      ticket_label TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      end_ts INTEGER,
      state TEXT NOT NULL,
      paused_remaining_sec INTEGER,
      created_ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_timers_op ON timers(operator_id);
  `);
  return db;
}
