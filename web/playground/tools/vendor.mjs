// Builds vendor/codemirror.js: CodeMirror 6 and the language modes the page uses, as one ES module. The result is
// kept in the repository (the page needs no build step and nothing from a CDN); run this after changing
// tools/cm-entry.js or updating the packages:   npm install && npm run vendor
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../vendor/codemirror.js");
const versions = ["@codemirror/view", "@codemirror/state", "@codemirror/language", "@codemirror/commands", "@codemirror/lint", "@codemirror/search",
  "@codemirror/autocomplete", "@codemirror/legacy-modes", "@codemirror/lang-javascript", "@lezer/highlight"]
  .map((p) => `${p}@${JSON.parse(fs.readFileSync(path.join(here, "../node_modules", p, "package.json"), "utf8")).version}`);
await build({
  entryPoints: [path.join(here, "cm-entry.js")], outfile: out, bundle: true, format: "esm", minify: true, target: "es2022", legalComments: "none",
  banner: { js: `// CodeMirror 6 (MIT licence, https://codemirror.net), bundled by tools/vendor.mjs: ${versions.join(", ")}` },
});
console.log(`${path.relative(process.cwd(), out)}  ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
