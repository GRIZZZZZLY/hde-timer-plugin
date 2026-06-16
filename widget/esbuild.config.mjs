import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

// Бандлим виджет в один IIFE и встраиваем ИНЛАЙНОМ в plugin/plugin.html.
// Внешний <script src> грузить нельзя — CSP страницы HDE его блокирует.
const result = await build({
  entryPoints: ["src/bootstrap.js"],
  bundle: true,
  format: "iife",
  target: ["es2019"],
  minify: true,
  write: false,
});
const bundle = result.outputFiles[0].text.trimEnd();

const template = readFileSync("plugin.template.html", "utf8");
const html = template.replace("/*__BUNDLE__*/", () => bundle); // функция — чтобы $-последовательности в бандле не интерпретировались
writeFileSync("../plugin/plugin.html", html);
console.log("generated ../plugin/plugin.html (" + html.length + " bytes)");
