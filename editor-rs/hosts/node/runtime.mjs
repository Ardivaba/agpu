// A plugin thread of the Node host: loads one plugin, runs its code, talks to the editor through host.mjs.
//
// - The plugin is the file named by `entry` in its plugin.json (.ts, .mts, .js, .mjs; .tsx / .jsx when the plugin or
//   the SDK has the `typescript` package). TypeScript runs as is (Node strips the types); there is no build step.
// - `@agpu/editor` always resolves to the SDK that ships with the host, so host and SDK cannot disagree. Everything
//   else resolves the normal way, from the plugin's own node_modules (package.json + package-lock.json, `npm ci`).
// - Handlers are async functions on this thread's event loop: a handler that awaits the editor lets every other
//   message through, including a call back into this plugin.
import { parentPort, workerData, MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const { id, dir, manifest, sdkDir, project } = workerData;
const SDK_URL = pathToFileURL(path.join(sdkDir, "src", "index.ts")).href;
const CALL_TIMEOUT = Number(process.env.AGPU_CALL_TIMEOUT || 30) * 1000;

const log = (text) => console.error(`[node host] ${text}`);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@agpu/editor") return { url: SDK_URL, format: "module-typescript", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && /\.[jt]sx$/.test(new URL(url).pathname)) {
      // Ask the main thread (it keeps the compiler loaded) and wait for the answer.
      const signal = new Int32Array(new SharedArrayBuffer(4));
      const { port1, port2 } = new MessageChannel();
      parentPort.postMessage({ type: "transpile", file: fileURLToPath(url), dir, signal, port: port2 }, [port2]);
      Atomics.wait(signal, 0, 0, 30000);
      const reply = receiveMessageOnPort(port1)?.message;
      port1.close();
      if (!reply) throw new Error(`no answer from the JSX compiler for ${url}`);
      if (reply.error) throw new SyntaxError(reply.error);
      return { format: "module", source: reply.source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { Plugin, BusError, DEFINITION } = await import(SDK_URL);

// ---- requests to the editor ----

let nextId = 0;
const pending = new Map();

const transport = {
  request(method, params) {
    return new Promise((resolve, reject) => {
      const local = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(local);
        reject(new BusError("timeout", `${method} was not answered in ${CALL_TIMEOUT / 1000} s`));
      }, CALL_TIMEOUT);
      pending.set(local, { resolve, reject, timer });
      parentPort.postMessage({ type: "call", id: local, method, params: JSON.stringify(params) });
    });
  },
  notify(method, params) {
    parentPort.postMessage({ type: "notify", method, params: JSON.stringify(params) });
  },
};

// ---- the plugin ----

function describe(error) {
  if (error instanceof Error) return error.name === "Error" ? error.message : `${error.name}: ${error.message}`;
  return String(error);
}

function entryFile() {
  if (manifest.entry) return path.join(dir, manifest.entry);
  for (const name of ["main.ts", "main.tsx", "main.mts", "main.js", "main.mjs", "main.jsx"]) {
    if (existsSync(path.join(dir, name))) return path.join(dir, name);
  }
  throw new Error(`no "entry" in plugin.json and no main.ts or main.js in ${dir}`);
}

let plugin;
try {
  const entry = entryFile();
  if (!existsSync(entry)) throw new Error(`entry file ${entry} does not exist`);
  const module = await import(pathToFileURL(realpathSync(entry)).href);
  const definition = module.default;
  if (!definition || definition[DEFINITION] !== true) {
    throw new Error(`${path.basename(entry)} must end with: export default definePlugin((plugin) => { ... })`);
  }
  plugin = new Plugin({ id, manifest, dir, project }, transport);
  await definition.setup(plugin);
  plugin._loaded();         // what plugin.json lacks for the registered sources and importers goes to the log
} catch (error) {
  log(`plugin ${id} failed to load:\n${error?.stack ?? error}`);
  parentPort.postMessage({ type: "loaded", ok: false, error: describe(error) });
  plugin = null;
}

if (plugin) {
  parentPort.on("message", async (incoming) => {
    if (incoming.type === "answer") {
      const waiting = pending.get(incoming.id);
      if (!waiting) return;
      pending.delete(incoming.id);
      clearTimeout(waiting.timer);
      if (incoming.error) waiting.reject(new BusError(String(incoming.error.code ?? "plugin-error"), String(incoming.error.message ?? "")));
      else waiting.resolve(incoming.result);
      return;
    }
    const { message } = incoming;
    const answers = message.id !== undefined && message.id !== null;
    let json;
    try {
      const result = await plugin._handle(message.method, message.params ?? {});
      json = JSON.stringify({ id: message.id, result: result === undefined ? null : result });
    } catch (error) {
      if (error instanceof BusError) {
        if (!answers) log(`${message.method}: ${error.code}: ${error.message}`);
        json = JSON.stringify({ id: message.id, error: { code: error.code, message: error.message } });
      } else {                                    // the plugin threw: its problem, never the host's
        log(`plugin ${id} threw in ${message.method}:\n${error?.stack ?? error}`);
        json = JSON.stringify({ id: message.id, error: { code: "plugin-error", message: describe(error) } });
      }
    }
    if (answers) parentPort.postMessage({ type: "response", id: message.id, json });
  });

  // A promise the plugin forgot, or an error thrown from one of its timers, is logged; the plugin keeps running.
  process.on("unhandledRejection", (error) => log(`unhandled rejection in plugin ${id}:\n${error?.stack ?? error}`));
  process.on("uncaughtException", (error) => log(`uncaught exception in plugin ${id}:\n${error?.stack ?? error}`));

  parentPort.postMessage({ type: "loaded", ok: true, topics: plugin._topics() });
}
