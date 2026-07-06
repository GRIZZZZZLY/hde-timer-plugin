import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHHMM, formatHMS, colorFor, remainingOf, clockAt, progressPct, fmtDur, parsePresets } from "../src/format.js";

test("parseHHMM parses HH:MM to seconds, rejects junk", () => {
  assert.equal(parseHHMM("00:30"), 1800);
  assert.equal(parseHHMM("1:05"), 3900);
  assert.equal(parseHHMM("10:00"), 36000);
  assert.equal(parseHHMM("00:00"), null);   // zero not allowed
  assert.equal(parseHHMM("00:60"), null);   // minutes overflow
  assert.equal(parseHHMM("abc"), null);
  assert.equal(parseHHMM(""), null);
});

test("formatHMS renders HH:MM:SS, negative prefixed with -", () => {
  assert.equal(formatHMS(0), "00:00:00");
  assert.equal(formatHMS(65), "00:01:05");
  assert.equal(formatHMS(3661), "01:01:01");
  assert.equal(formatHMS(-90), "-00:01:30");
});

test("colorFor: >5min green, 5..0min yellow, <=0 red", () => {
  assert.equal(colorFor(301), "green");
  assert.equal(colorFor(300), "yellow"); // exactly 5 min
  assert.equal(colorFor(1), "yellow");
  assert.equal(colorFor(0), "red");
  assert.equal(colorFor(-30), "red");
});

test("remainingOf: running uses end_ts-now, paused uses frozen value", () => {
  assert.equal(remainingOf({ state: "running", end_ts: 1600 }, 1000), 600);
  assert.equal(remainingOf({ state: "paused", paused_remaining_sec: 500 }, 9999), 500);
});

test("clockAt renders local HH:MM with zero padding", () => {
  const at = (h, m) => Math.floor(new Date(2026, 0, 15, h, m, 0).getTime() / 1000);
  assert.equal(clockAt(at(14, 35)), "14:35");
  assert.equal(clockAt(at(9, 5)), "09:05");
  assert.equal(clockAt(at(0, 0)), "00:00");
});

test("progressPct clamps to 0..100 and guards bad duration", () => {
  assert.equal(progressPct(450, 900), 50);
  assert.equal(progressPct(900, 900), 100);
  assert.equal(progressPct(-60, 900), 0);   // просрочен
  assert.equal(progressPct(1200, 900), 100); // продлили дольше исходного
  assert.equal(progressPct(100, 0), 0);
  assert.equal(progressPct(100, undefined), 0);
});

test("fmtDur renders minutes and hours", () => {
  assert.equal(fmtDur(600), "10 мин");
  assert.equal(fmtDur(900), "15 мин");
  assert.equal(fmtDur(3600), "1 ч");
  assert.equal(fmtDur(5400), "1 ч 30 мин");
});

test("parsePresets: comma string -> 1..4 ints within 1..1440, else null", () => {
  assert.deepEqual(parsePresets("10,15,30"), [10, 15, 30]);
  assert.deepEqual(parsePresets(" 5 , 45 "), [5, 45]);
  assert.deepEqual(parsePresets("90"), [90]);
  assert.deepEqual(parsePresets("1,2,3,4"), [1, 2, 3, 4]);
  assert.equal(parsePresets("1,2,3,4,5"), null); // больше 4
  assert.equal(parsePresets("0,10"), null);      // меньше 1
  assert.equal(parsePresets("10,1441"), null);   // больше 1440
  assert.equal(parsePresets("10.5"), null);      // дробное
  assert.equal(parsePresets("abc"), null);
  assert.equal(parsePresets(""), null);
  assert.equal(parsePresets(null), null);
  assert.deepEqual(parsePresets("1,1440"), [1, 1440]); // границы включительно
  assert.equal(parsePresets("10,15,"), null);   // хвостовая запятая
  assert.equal(parsePresets("1e2"), null);      // экспонента
  assert.equal(parsePresets("+10"), null);      // знак
  assert.equal(parsePresets("10, ,20"), null);  // пустой элемент
});
