// gsc in the page: the real GPU# compiler (tools/gsharp, .NET + Roslyn) as WebAssembly.
//
//   import { loadCompiler } from "./gsc/gsc.js";
//   const gsc = await loadCompiler({ onProgress: (loaded, total) => ... });
//   const r = gsc.compileSync({ "Code/Spinner.gs": text, "project.json": text });
//   // r = { ok, outputs: [{ type, source, glsl }], diagnostics: [{ file, line, column, severity, message, length, id }],
//   //       version, hash, diagnosticsText, manifest }
//   Module.sgpuTools.gsc = gsc.compileJson;      // the string in, string out form the runtime calls from C
//
// files: path (relative to the project folder) -> text. The compiler reads from it what native gsc reads from the
// project folder: the .gs, .gsx, .glsl and .css files of the code folder (project.json sgpu.components, default "Code";
// names starting with '.' are skipped), project.json (scenes, sounds, fonts, sgpu.gsharp switches) and
// ProjectSettings/Input.config. Other entries are ignored. Paths are shown in #line and diagnostics as given.
// The GLSL, `manifest` (manifest.json) and `diagnosticsText` (diagnostics.txt) are byte for byte native gsc's.
//
// Loading is asynchronous (it downloads ./_framework, about 3.5 MB compressed); every call after it is synchronous.
// Works from any path of a static host; needs no cross-origin isolation (one thread, no SharedArrayBuffer).

let loading = null;

/**
 * @param {{ base?: string | URL, onProgress?: (loaded: number, total: number) => void, warm?: boolean }} [options]
 *   base: the folder holding _framework/ (default: the folder of this file). onProgress: files downloaded so far and
 *   in all. warm: run one small compilation while loading (default true), so the first real one is fast.
 * @returns {Promise<{ compileSync: (files: Record<string, string>, options?: { code?: string }) => object,
 *   compileJson: (filesJson: string) => string, version: string, timings: { load: number, warm: number } }>}
 */
export function loadCompiler(options = {}) {
  // one runtime per page: a second call returns the first one's compiler
  loading ??= load(options).catch((e) => { loading = null; throw e; });
  return loading;
}

async function load({ base, onProgress, warm = true } = {}) {
  const t0 = performance.now();
  // base: given -> against the page's address; not given -> the folder of this module
  const root = base === undefined || base === null ? new URL("./", import.meta.url)
    : new URL(base, globalThis.document?.baseURI ?? import.meta.url);
  const dir = root.href.endsWith("/") ? root.href : root.href + "/";
  const { dotnet } = await import(/* @vite-ignore */ dir + "_framework/dotnet.js");
  const runtime = await dotnet
    .withModuleConfig({ onDownloadResourceProgress: (loaded, total) => { try { onProgress?.(loaded, total); } catch { } } })
    .withDiagnosticTracing(false)
    .create();
  const exports = await runtime.getAssemblyExports("gsc.web");
  const api = exports.GSharp.Web.GscWeb;
  const t1 = performance.now();
  if (warm) api.Warm();
  const t2 = performance.now();

  const compileJson = (filesJson) => api.Compile(filesJson);
  return {
    version: api.Version(),
    timings: { load: t1 - t0, warm: t2 - t1 },
    compileJson,
    compileSync(files, opts) {
      return JSON.parse(compileJson(JSON.stringify(opts ? { ...files, "?": opts } : files)));
    },
  };
}
