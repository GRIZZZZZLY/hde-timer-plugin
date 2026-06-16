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
      created_ts INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      acked INTEGER NOT NULL DEFAULT 0,
      autoopen INTEGER NOT NULL DEFAULT 0,
      expired_logged INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_timers_op ON timers(operator_id);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL DEFAULT '',
      ticket_id TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
    CREATE INDEX IF NOT EXISTS idx_events_op ON events(operator_id);
  `);
  migrate(db);
  return db;
}

function migrate(db) {
  const cols = db.prepare("PRAGMA table_info(timers)").all().map((c) => c.name);
  if (!cols.includes("note")) db.exec("ALTER TABLE timers ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("acked")) db.exec("ALTER TABLE timers ADD COLUMN acked INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("autoopen")) db.exec("ALTER TABLE timers ADD COLUMN autoopen INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("expired_logged")) db.exec("ALTER TABLE timers ADD COLUMN expired_logged INTEGER NOT NULL DEFAULT 0");
}
