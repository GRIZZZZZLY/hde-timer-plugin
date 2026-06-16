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
