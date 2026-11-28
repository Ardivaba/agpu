#!/usr/bin/env node
// The Node extension host of the A&GPU editor: one process for every TypeScript / JavaScript plugin of a project.
//
//   node host.mjs            (started by the editor; bus protocol v0 on stdin/stdout, logs on stderr)
//
// One process, one thread per plugin. This main thread only moves messages: it reads the editor's lines, answers
// `host.ping` and `host.shutdown` itself, and routes every `plugin.*` request to the thread of that plugin
// (runtime.mjs, a worker with its own module graph). So:
//   - a plugin that computes for a long time blocks neither pings nor the other plugins;
//   - a plugin that throws, rejects or even exits takes down nothing but its own call;
//   - `plugin.reload` starts a fresh thread with the new code and swaps it in only when it loaded; until then, and
//     if it fails, the old thread keeps answering. A fresh thread means a fresh module graph: the plugin's files and
//     its node_modules alike, with nothing left behind.
// Whatever plugins print (console.log, process.stdout) goes to stderr: stdout carries protocol messages only.
import { Worker } from "node:worker_threads";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  process.stderr.write(`agpu node host: Node 22.18 or newer is needed (TypeScript without a build step, module hooks); this is ${process.version} (${process.execPath})\n`);
  process.exit(1);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SDK_DIR = process.env.AGPU_NODE_SDK || path.resolve(HERE, "..", "..", "sdk", "node");
const PROTOCOL = 0;
const RETIRE_AFTER = 5000;          // how long an old thread may finish its calls after a reload

// ---- framing: the only functions that know how messages travel (v0: one JSON object per line) ----

function readMessages(onMessage, onEnd) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch (error) { log(`dropped a malformed message: ${error.message}`); return; }
    onMessage(message);
  });
  lines.on("close", onEnd);
}

/** `json` is one already encoded message (plugin threads encode their own, so a tree is serialised once). */
function writeEncoded(json, done) {
  process.stdout.write(json + "\n", done);
}

function writeMessage(message, done) {
  writeEncoded(JSON.stringify(message), done);
}

function log(text) {
  process.stderr.write(`[node host] ${text}\n`);
}

// ---- plugin threads ----

const plugins = new Map();          // id -> { id, dir, manifest, worker, subscribed }
const outgoing = new Map();         // our request id -> { worker, local } (a plugin's call) or { resolve } (the host's own)
let nextId = 0;
let project = process.env.AGPU_PROJECT || null;     // the open project's folder: `host.init` says it

/** Start a thread for the plugin and load its code there. Resolves to { worker, topics } or { error }. */
function start(record) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./runtime.mjs", import.meta.url), {
      workerData: { id: record.id, dir: record.dir, manifest: record.manifest, sdkDir: SDK_DIR, project },
      stdout: true, stderr: true, name: record.id,
    });
    worker.inflight = new Set();      // ids of the editor's requests this thread has not answered yet
    worker.stdout.pipe(process.stderr, { end: false });
    worker.stderr.pipe(process.stderr, { end: false });
    worker.on("message", (message) => {
      switch (message.type) {
        case "loaded":
          if (message.ok) resolve({ worker, topics: message.topics });
          else { resolve({ error: message.error }); worker.terminate(); }
          break;
        case "response":
          worker.inflight.delete(message.id);
          writeEncoded(message.json);
          if (worker.retiring && worker.inflight.size === 0) worker.terminate();
          break;
        case "call": {
          const id = ++nextId;
          outgoing.set(id, { worker, local: message.id });
          writeEncoded(`{"id":${id},"method":${JSON.stringify(message.method)},"params":${message.params}}`);
          break;
        }
        case "notify":
          writeEncoded(`{"method":${JSON.stringify(message.method)},"params":${message.params}}`);
          break;
        case "transpile":
          transpile(message);
          break;
      }
    });
    worker.on("error", (error) => log(`the thread of plugin ${record.id} failed: ${error?.stack ?? error}`));
    worker.on("exit", (code) => {
      resolve({ error: `the plugin's thread exited (${code}) while loading` });
      for (const id of worker.inflight) writeMessage({ id, error: { code: "plugin-error", message: `the thread of plugin ${record.id} ended before it answered` } });
      for (const [id, entry] of outgoing) if (entry.worker === worker) outgoing.delete(id);
      if (record.worker === worker) {
        record.worker = null;
        log(`the thread of plugin ${record.id} ended (${code}); plugin.reload starts it again`);
      }
    });
  });
}

// JSX is turned into `h(...)` calls with the plugin's own `typescript` package (or the SDK's), here on the main
// thread, so the compiler is loaded once and not again in every fresh plugin thread. The plugin thread waits.
const compilers = new Map();
function transpile({ file, dir, signal, port }) {
  let reply;
  try {
    if (!compilers.has(dir)) {
      let found = null;
      for (const from of [path.join(dir, "x.js"), path.join(SDK_DIR, "x.js")]) {
        try { found = createRequire(from)("typescript"); break; } catch { /* next */ }
      }
      compilers.set(dir, found);
    }
    const ts = compilers.get(dir);
    if (!ts) throw new Error(`${path.basename(file)} needs the "typescript" package to turn JSX into calls: npm install --save-dev typescript`);
    const out = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: "h", jsxFragmentFactory: "Fragment", module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: true, inlineSourceMap: true, inlineSources: true },
    });
    reply = { source: out.outputText };
  } catch (error) {
    reply = { error: error?.message ?? String(error) };
  }
  port.postMessage(reply);
  port.close();
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
}

/** A request of the host itself (not of a plugin) to the editor. */
function request(method, params) {
  return new Promise((resolve) => {
    const id = ++nextId;
    outgoing.set(id, { resolve });
    writeMessage({ id, method, params });
  });
}

async function subscribe(record, topics) {
  for (const topic of topics) {
    if (record.subscribed.has(topic)) continue;
    const answer = await request("bus.subscribe", { plugin: record.id, topic });
    if (answer.error) log(`plugin ${record.id} could not subscribe to ${topic}: ${answer.error.code}: ${answer.error.message}`);
    else record.subscribed.add(topic);
  }
}

// ---- the editor's requests ----

async function hostInit(message) {
  const params = message.params ?? {};
  if ((params.protocol ?? PROTOCOL) !== PROTOCOL) {
    return writeMessage({ id: message.id, error: { code: "bad-params", message: `this host speaks bus protocol ${PROTOCOL}, the editor asked for ${params.protocol}` } });
  }
  if (typeof params.project === "string" && params.project) project = params.project;
  const started = (params.plugins ?? []).map(async (listed) => {
    const dir = existsSync(listed.dir) ? realpathSync(listed.dir) : path.resolve(listed.dir);
    const record = { id: listed.id, dir, manifest: listed.manifest ?? { id: listed.id }, worker: null, subscribed: new Set() };
    plugins.set(record.id, record);
    const outcome = await start(record);
    if (outcome.error !== undefined) return { report: { id: record.id, ok: false, error: outcome.error } };
    record.worker = outcome.worker;
    return { report: { id: record.id, ok: true }, record, topics: outcome.topics };
  });
  const outcomes = await Promise.all(started);          // every plugin loads on its own thread, all at once
  writeMessage({ id: message.id, result: { runtime: `node ${process.versions.node}`, sdk: sdkVersion(), plugins: outcomes.map((o) => o.report) } });
  for (const outcome of outcomes) if (outcome.record) subscribe(outcome.record, outcome.topics);
}

function sdkVersion() {
  try { return JSON.parse(readFileSync(path.join(SDK_DIR, "package.json"), "utf8")).version; } catch { return "unknown"; }
}

async function reload(message, record) {
  const outcome = await start(record);
  if (outcome.error !== undefined) return writeMessage({ id: message.id, result: { ok: false, error: outcome.error } });
  const old = record.worker;
  record.worker = outcome.worker;
  if (old) {                          // the old thread finishes what it was doing, then goes
    old.retiring = true;
    if (old.inflight.size === 0) old.terminate();
    else setTimeout(() => old.terminate(), RETIRE_AFTER).unref();
  }
  writeMessage({ id: message.id, result: { ok: true } });
  subscribe(record, outcome.topics);
}

function fail(message, code, text) {
  if (message.id !== undefined && message.id !== null) writeMessage({ id: message.id, error: { code, message: text } });
  else log(`${message.method}: ${code}: ${text}`);
}

readMessages((message) => {
  const { method } = message;
  if (method === undefined) {                   // an answer to a request of ours
    const entry = outgoing.get(message.id);
    if (!entry) return;                         // its plugin thread is gone
    outgoing.delete(message.id);
    if (entry.resolve) entry.resolve(message);
    else entry.worker.postMessage({ type: "answer", id: entry.local, result: message.result, error: message.error });
    return;
  }
  if (method === "host.ping") return writeMessage({ id: message.id, result: {} });
  if (method === "host.shutdown") return writeMessage({ id: message.id, result: {} }, () => process.exit(0));
  if (method === "host.init") return hostInit(message);
  if (typeof method !== "string" || !method.startsWith("plugin.")) return fail(message, "unknown-method", String(method));
  const record = plugins.get(message.params?.plugin);
  if (!record) return fail(message, "not-found", `no plugin "${message.params?.plugin}" in the node host`);
  if (method === "plugin.reload") return reload(message, record);
  if (!record.worker) return fail(message, "unavailable", `plugin ${record.id} is not loaded`);
  if (message.id !== undefined && message.id !== null) record.worker.inflight.add(message.id);
  record.worker.postMessage({ type: "request", message });
}, () => process.exit(0));                      // the editor is gone
