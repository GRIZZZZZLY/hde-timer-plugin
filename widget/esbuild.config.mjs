import { build } from "esbuild";

await build({
  entryPoints: ["src/bootstrap.js"],
  bundle: true,
  format: "iife",
  target: ["es2019"],
  outfile: "../backend/public/widget.js",
  minify: true,
});
console.log("built ../backend/public/widget.js");
