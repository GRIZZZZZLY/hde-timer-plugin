import express from "express";
import cors from "cors";
import { listTimers, createTimer, pauseTimer, resumeTimer, resetTimer, setDuration, ackTimer, setNote, setAutoopen, deleteTimer, getTimer, logEvent, reportRows, ticketIdFromUrl, extendTimer } from "./timers.js";
import { createStats, classifyRequest, renderStatsHtml } from "./stats.js";

// Канонизируем operator_id: клиент/драйвер может прислать число 98 (node:sqlite пишет
// его в TEXT-колонку как "98.0") или строку. Срезаем дробный хвост, чтобы запись и
// чтение всегда совпадали по одному ключу.
function sinceFor(period, now) {
  if (period === "week") return now - 7 * 86400;
  if (period === "month") return now - 30 * 86400;
  if (period === "today") { const d = new Date(now * 1000); d.setHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
  return 0; // all
}

function canonOp(x) {
  if (x == null) return x;
  return String(x).trim().replace(/\.0+$/, "");
}

export function createApp({ db, secret, hdeOrigin, publicDir, now = () => Math.floor(Date.now() / 1000), stats = createStats() }) {
  const app = express();

  app.use(cors({
    origin: hdeOrigin,
    allowedHeaders: ["Content-Type", "X-Plugin-Secret"],
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  }));

  if (publicDir) app.use(express.static(publicDir)); // /widget.js served unauthenticated

  // Счётчик нагрузки: считаем все обращения плагина (кроме самой страницы /stats).
  app.use((req, res, next) => {
    if (req.method !== "OPTIONS" && req.path !== "/stats") stats.record(classifyRequest(req.method, req.path));
    next();
  });

  // Мониторинг исходящих запросов. Авторизация двумя путями: ?key= — для человека
  // в браузере (прямой заход по URL); заголовок X-Plugin-Secret — для встроенной
  // панели виджета через HDE.request (секрет в браузер не попадает).
  app.get("/stats", (req, res) => {
    const ok = (req.query.key || "") === secret || req.get("X-Plugin-Secret") === secret;
    if (!ok) return res.status(401).json({ error: "unauthorized" });
    const snap = stats.snapshot();
    if (req.query.format === "json") return res.json(snap);
    res.type("html").send(renderStatsHtml(snap));
  });

  app.use(express.json());
  app.use(express.urlencoded({ extended: true })); // HDE-вебхук может слать form-urlencoded

  // Вебхук HDE «оператор ответил клиенту» (диспетчер → Отправить вебхук).
  // До auth-middleware: HDE-вебхук свой заголовок не шлёт → секрет в key (тело/URL).
  // Удаляем таймер(ы) этого оператора на этом тикете; до истечения — логируем in_time.
  app.post("/event/reply", (req, res) => {
    const b = req.body || {};
    if ((req.query.key || b.key) !== secret) return res.status(401).json({ error: "unauthorized" });
    const ticketId = String(b.ticket_id || b.ticketId || b.id || req.query.ticket_id || "").trim();
    const op = canonOp(b.operator_id || b.agent_id || b.user_id || b.author_id || req.query.operator_id);
    if (!ticketId || !op) return res.status(400).json({ error: "ticket_id and operator_id required" });
    const mine = listTimers(db, op).filter((t) => ticketIdFromUrl(t.ticket_url) === ticketId);
    for (const t of mine) {
      if (t.expired_logged === 0 && (t.state === "paused" || (t.end_ts != null && t.end_ts > now()))) {
        logEvent(db, { operatorId: op, operatorName: "", ticketId, type: "in_time" }, now());
      }
      deleteTimer(db, t.id);
    }
    res.json({ now: now(), ok: true, deleted: mine.length });
  });

  app.use((req, res, next) => {
    if (req.get("X-Plugin-Secret") !== secret) return res.status(401).json({ error: "unauthorized" });
    next();
  });

  app.get("/timers", (req, res) => {
    const op = canonOp(req.query.op);
    if (!op) return res.status(400).json({ error: "op required" });
    res.json({ now: now(), timers: listTimers(db, op) });
  });

  app.post("/timers", (req, res) => {
    const { operator_id, ticket_url, ticket_label, duration_sec, note, autoopen } = req.body || {};
    if (!operator_id || !ticket_url || !Number.isInteger(duration_sec) || duration_sec <= 0) {
      return res.status(400).json({ error: "invalid body" });
    }
    const timer = createTimer(db, {
      operatorId: canonOp(operator_id), ticketUrl: ticket_url,
      ticketLabel: ticket_label || ticket_url, durationSec: duration_sec, note, autoopen,
    }, now());
    logEvent(db, {
      operatorId: canonOp(operator_id), operatorName: req.body.operator_name,
      ticketId: ticketIdFromUrl(ticket_url), type: "created",
    }, now());
    res.status(201).json({ now: now(), timer });
  });

  app.patch("/timers/:id", (req, res) => {
    const id = Number(req.params.id);
    const { action, duration_sec, extend_sec, note, autoopen } = req.body || {};
    let timer;
    if (action === "pause") timer = pauseTimer(db, id, now());
    else if (action === "resume") timer = resumeTimer(db, id, now());
    else if (action === "reset") timer = resetTimer(db, id, now());
    else if (action === "ack") timer = ackTimer(db, id);
    else if (action === "note") timer = setNote(db, id, String(note == null ? "" : note));
    else if (action === "autoopen") timer = setAutoopen(db, id, autoopen);
    else if (action === "set") {
      if (!Number.isInteger(duration_sec) || duration_sec <= 0) return res.status(400).json({ error: "invalid duration" });
      timer = setDuration(db, id, duration_sec, now());
    } else if (action === "extend") {
      if (!Number.isInteger(extend_sec) || extend_sec <= 0 || extend_sec > 86400) {
        return res.status(400).json({ error: "invalid extend" });
      }
      timer = extendTimer(db, id, extend_sec, now());
    } else {
      return res.status(400).json({ error: "invalid action" });
    }
    if (!timer) return res.status(404).json({ error: "not found" });
    res.json({ now: now(), timer });
  });

  app.delete("/timers/:id", (req, res) => {
    const id = Number(req.params.id);
    const t = getTimer(db, id);
    if (t && t.expired_logged === 0 && (t.state === "paused" || (t.end_ts != null && t.end_ts > now()))) {
      logEvent(db, {
        operatorId: t.operator_id, operatorName: "",
        ticketId: ticketIdFromUrl(t.ticket_url), type: "in_time",
      }, now());
    }
    deleteTimer(db, id);
    res.json({ now: now(), ok: true });
  });

  app.get("/report", (req, res) => {
    const since = sinceFor(req.query.period, now());
    res.json({ now: now(), since, period: req.query.period || "all", rows: reportRows(db, since) });
  });

  // Сводка сразу по всем периодам одним запросом — виджет тянет её по кнопке ⟳
  // вместо 4 отдельных /report (в 4 раза меньше обращений к прокси HDE).
  app.get("/report/all", (req, res) => {
    const n = now();
    const periods = {};
    for (const p of ["today", "week", "month", "all"]) {
      const since = sinceFor(p, n);
      periods[p] = { since, rows: reportRows(db, since) };
    }
    res.json({ now: n, periods });
  });

  return app;
}
