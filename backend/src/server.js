import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

if (!process.env.PLUGIN_SECRET || !process.env.HDE_ORIGIN) {
  console.error("FATAL: PLUGIN_SECRET and HDE_ORIGIN must be set (see .env.example)");
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || "./timers.db");
const app = createApp({
  db,
  secret: process.env.PLUGIN_SECRET,
  hdeOrigin: process.env.HDE_ORIGIN,
  publicDir,
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HDE timer backend on :${port}`));
