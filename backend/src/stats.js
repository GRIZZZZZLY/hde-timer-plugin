// Счётчик входящих запросов плагина — для мониторинга нагрузки на HDE-прокси.
// Кольцо минутных бакетов за сутки (1440 шт.): дёшево по памяти, переживает любой
// объём. Хранится в памяти процесса → обнуляется при рестарте backend (для «сколько
// сейчас» этого достаточно). now инжектится, как и в timers.js.

const DAY_MIN = 1440;
const KINDS = ["list", "action", "report", "webhook", "other"];

// Тип запроса по методу и пути — определяет, в какую категорию его засчитать.
export function classifyRequest(method, p) {
  if (p === "/timers" && method === "GET") return "list";      // регулярный опрос — главный источник
  if (p === "/timers" || p.startsWith("/timers/")) return "action"; // create/pause/reset/delete…
  if (p === "/report" || p.startsWith("/report/")) return "report"; // /report и /report/all
  if (p === "/event/reply") return "webhook";                  // входящий вебхук HDE
  return "other";
}

function emptyAcc() {
  const a = { total: 0 };
  for (const k of KINDS) a[k] = 0;
  return a;
}

export function createStats(now = () => Date.now()) {
  const buckets = new Array(DAY_MIN); // [{min,total,list,action,report,webhook,other}]

  function bucketFor(min) {
    const i = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
    let b = buckets[i];
    if (!b || b.min !== min) { b = buckets[i] = { min, ...emptyAcc() }; }
    return b;
  }

  function windowSum(nowMin, minutes) {
    const acc = emptyAcc();
    for (const b of buckets) {
      if (!b) continue;
      const age = nowMin - b.min;
      if (age >= 0 && age < minutes) {
        acc.total += b.total;
        for (const k of KINDS) acc[k] += b[k];
      }
    }
    return acc;
  }

  return {
    record(kind) {
      const b = bucketFor(Math.floor(now() / 60000));
      b.total++;
      if (b[kind] !== undefined) b[kind]++; else b.other++;
    },
    snapshot() {
      // Намеренно без поля now: снапшот отдаётся и виджету через HDE.request, а
      // там числовое now трактуется как серверное время (сек) для коррекции часов
      // — миллисекундный timestamp сломал бы отсчёт таймеров.
      const nowMin = Math.floor(now() / 60000);
      const day = windowSum(nowMin, DAY_MIN);
      return {
        last_minute: windowSum(nowMin, 1),
        last_hour: windowSum(nowMin, 60),
        last_24h: day,
        avg_per_hour_24h: Math.round(day.total / 24),
      };
    },
  };
}

// Самообновляемая (раз в 15с) HTML-страница со статистикой. refresh без url —
// перезагружает ТЕКУЩИЙ адрес (с базовым путём проксирования nginx и ?key=),
// иначе абсолютный url увёл бы мимо префикса /timer/ → 404 от nginx.
export function renderStatsHtml(snap) {
  const rows = [
    ["Всего", "total"],
    ["Опрос списка", "list"],
    ["Действия операторов", "action"],
    ["Отчёты", "report"],
    ["Вебхуки (входящие)", "webhook"],
    ["Прочее", "other"],
  ];
  const cell = (w, k) => `<td style="text-align:right">${snap[w][k]}</td>`;
  const body = rows.map(([label, k]) =>
    `<tr><td>${label}</td>${cell("last_minute", k)}${cell("last_hour", k)}${cell("last_24h", k)}</tr>`
  ).join("");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="15">
<title>Таймер — нагрузка на HDE</title>
<style>body{font:14px system-ui,sans-serif;color:#222;max-width:640px;margin:24px auto;padding:0 16px}
h1{font-size:18px}table{border-collapse:collapse;width:100%;margin-top:12px}
th,td{border:1px solid #ddd;padding:6px 10px}th{background:#f3f7f8;text-align:right}
th:first-child,td:first-child{text-align:left}.big{font-size:15px;font-weight:bold}
.note{color:#666;font-size:12px;margin-top:12px}</style></head><body>
<h1>⏱ Запросы плагина к серверу</h1>
<div class="big">В среднем за сутки: ${snap.avg_per_hour_24h} запросов/час</div>
<table><thead><tr><th>Категория</th><th>За минуту</th><th>За час</th><th>За сутки</th></tr></thead>
<tbody>${body}</tbody></table>
<div class="note">Обновляется автоматически каждые 15 секунд. Счётчик в памяти сервера — обнуляется при перезапуске backend. «Опрос списка» — основной постоянный источник; «Действия» и «Отчёты» возникают только по клику оператора.</div>
</body></html>`;
}
