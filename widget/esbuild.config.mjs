import { build } from "esbuild";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";

// Кастомный звук уведомления вшиваем base64 (CSP блокирует внешние аудио-URL).
// Берём первый звуковой файл из widget/assets/ или ../<имя>.mp3 в корне.
function findSound() {
  if (existsSync("assets")) {
    const f = readdirSync("assets").find((n) => /\.(mp3|wav|ogg|m4a)$/i.test(n));
    if (f) return "assets/" + f;
  }
  if (existsSync("../uron.mp3")) return "../uron.mp3";
  return null;
}
const soundPath = findSound();
const soundB64 = soundPath ? readFileSync(soundPath).toString("base64") : "";

// Бандлим виджет в один IIFE и встраиваем ИНЛАЙНОМ в plugin/plugin.html.
// Внешний <script src> грузить нельзя — CSP страницы HDE его блокирует.
const result = await build({
  entryPoints: ["src/bootstrap.js"],
  bundle: true,
  format: "iife",
  target: ["es2019"],
  minify: true,
  write: false,
  define: { __HTW_SOUND__: JSON.stringify(soundB64) },
});
console.log(soundPath ? `sound embedded: ${soundPath} (${Math.round(soundB64.length / 1366)}KB)` : "no custom sound");
const bundle = result.outputFiles[0].text.trimEnd();

const template = readFileSync("plugin.template.html", "utf8");
const html = template.replace("/*__BUNDLE__*/", () => bundle); // функция — чтобы $-последовательности в бандле не интерпретировались
writeFileSync("../plugin/plugin.html", html);
console.log("generated ../plugin/plugin.html (" + html.length + " bytes)");

// dev-стенд: тот же plugin.html, но с фейковым HDE (docs/dev-harness.html → iframe).
const frame = '<script src="dev-hde-stub.js"></script>\n' + html;
writeFileSync("../docs/dev-harness-frame.html", frame);
console.log("generated ../docs/dev-harness-frame.html");
