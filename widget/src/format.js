export function parseHHMM(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return null;
  const total = h * 3600 + min * 60;
  return total > 0 ? total : null;
}

export function formatHMS(sec) {
  const neg = sec < 0;
  let s = Math.abs(Math.trunc(sec));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); const ss = s - m * 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${neg ? "-" : ""}${pad(h)}:${pad(m)}:${pad(ss)}`;
}

export function colorFor(remainingSec) {
  if (remainingSec <= 0) return "red";
  if (remainingSec <= 300) return "yellow";
  return "green";
}

export function remainingOf(timer, now) {
  return timer.state === "paused" ? timer.paused_remaining_sec : timer.end_ts - now;
}

// "14:35" локального времени для unix-секунд (метка дедлайна на карточке)
export function clockAt(epochSec) {
  const d = new Date(epochSec * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// остаток в процентах от исходной длительности (для прогресс-бара), 0..100
export function progressPct(remainingSec, durationSec) {
  if (!(durationSec > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((remainingSec / durationSec) * 100)));
}

// "15 мин" | "1 ч" | "1 ч 30 мин" — человекочитаемая длительность
export function fmtDur(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return m + " мин";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h} ч ${mm} мин` : `${h} ч`;
}

// "10, 15,30" → [10,15,30]: 1–4 целых минут 1..1440, иначе null (возьмётся дефолт)
export function parsePresets(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parts = raw.split(",").map((s) => s.trim());
  if (parts.length > 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 1440)) return null;
  return nums;
}
