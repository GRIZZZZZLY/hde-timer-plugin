// Выбор интервала авто-опроса списка таймеров. Держит исходящие запросы к HDE
// в узде: скрытая вкладка не опрашивается вовсе, при отсутствии таймеров опрос
// редкий, при наличии — умеренный. Пробуждение делает вызывающий код по
// visibilitychange (мгновенный refresh при возврате на вкладку).
export const POLL_ACTIVE_MS = 20000;    // есть таймеры, вкладка видима
export const POLL_IDLE_MS = 60000;      // таймеров нет — опрашиваем редко
export const POLL_BACKOFF_MAX_MS = 120000; // потолок при затяжной тишине (D)

// Возвращает задержку до следующего опроса в мс, либо null — «не опрашивать».
export function nextPollDelay({ hidden, timerCount, active = POLL_ACTIVE_MS, idle = POLL_IDLE_MS }) {
  if (hidden) return null;                    // B: вкладка в фоне — 0 запросов
  return timerCount > 0 ? active : idle;      // A: умеренно / C: редко без таймеров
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
