// Выбор интервала авто-опроса списка таймеров. Держит исходящие запросы к HDE
// в узде: скрытая вкладка не опрашивается вовсе, при отсутствии таймеров опрос
// редкий, при наличии — умеренный. Пробуждение делает вызывающий код по
// visibilitychange (мгновенный refresh при возврате на вкладку).
export const POLL_ACTIVE_MS = 45000;    // есть таймеры, вкладка видима (снятие по ответу отрисуется ≤45с)
export const POLL_BACKOFF_MAX_MS = 120000; // потолок при затяжной тишине (D)
export const POLL_MIN_INTERVAL_MS = 30000; // глобальный троттл api.list: не чаще этого на браузер,
                                           // независимо от причины (boot/фокус/навигация) — убивает всплески

// Пропустить сетевой опрос? true, если с прошлого запроса (общего для всех вкладок и
// переживающего boot, из localStorage) прошло меньше min. Форсированные вызовы (мутации)
// троттл не проходят. lastPollTs=0 → первый опрос, не пропускаем.
export function pollThrottled(lastPollTs, now, min = POLL_MIN_INTERVAL_MS) {
  return lastPollTs > 0 && (now - lastPollTs) < min;
}

// Возвращает задержку до следующего опроса в мс, либо null — «не опрашивать».
// null при: скрытой вкладке (B-visibility) или отсутствии таймеров (B-stop) —
// без активных таймеров ждать нечего, опрос возобновляется по созданию/фокусу/broadcast.
export function nextPollDelay({ hidden, timerCount, active = POLL_ACTIVE_MS }) {
  if (hidden) return null;
  if (timerCount <= 0) return null;
  return active;
}

// D: список не меняется unchangedStreak опросов подряд → растягиваем интервал
// (base·2ⁿ) до потолка. Любое изменение сбрасывает streak в 0 → снова base.
export function backoffDelay(base, unchangedStreak, { max = POLL_BACKOFF_MAX_MS } = {}) {
  if (base == null) return null;
  const n = Math.max(0, unchangedStreak | 0);
  return Math.min(base * Math.pow(2, Math.min(n, 20)), max);
}

// Изменился ли состав/состояние списка (для backoff). Порядок не важен; сравниваем
// только серверно-значимые поля — локальный тик remaining сеть не трогает.
export function timersChanged(prev, next) {
  if (prev.length !== next.length) return true;
  const sig = (t) => [t.id, t.state, t.end_ts ?? "", t.duration_sec ?? "", t.acked ?? "", t.autoopen ?? ""].join(":");
  const seen = new Set(prev.map(sig));
  for (const t of next) if (!seen.has(sig(t))) return true;
  return false;
}
