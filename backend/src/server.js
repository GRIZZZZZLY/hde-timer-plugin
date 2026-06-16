import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";
import { scanExpired } from "./timers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

if (!process.env.PLUGIN_SECRET || !process.env.HDE_ORIGIN) {
  console.error("FATAL: PLUGIN_SECRET and HDE_ORIGIN must be set (see .env.example)");
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || "./timers.db");
const app = createApp({ db, secret: process.env.PLUGIN_SECRET, hdeOrigin: process.env.HDE_ORIGIN, publicDir });

const SCAN_MS = Number(process.env.SCAN_MS || 30000);
setInterval(() => {
  try { scanExpired(db, Math.floor(Date.now() / 1000)); } catch (e) { console.error("scanExpired:", e); }
}, SCAN_MS);

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HDE timer backend on :${port}`));
