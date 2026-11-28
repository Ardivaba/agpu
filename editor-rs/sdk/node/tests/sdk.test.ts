// Tests of the Node SDK without a host: `node --test sdk/node/tests/sdk.test.ts` (Node 22.18+, about 5 s).
//
// - every v0.1 UI builder gives the node the contract's table says;
// - every editor wrapper sends the method and params of the contract (a recording transport plays the editor);
// - an asset source and an importer written with `assets` keep the contract when called as the registry calls
//   them (handles, listing, paging, query, types, describe, fetch, thumbnails, jobs, cancel, errors);
// - every ```ts / ```tsx block of README.md is type-checked with tsc, and every ```ts block that defines a plugin
//   is loaded and rendered (a block followed by a `<!-- test: ... -->` comment is also exercised as it says).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ASSETS_CHANGED, ASSETS_PROGRESS, BusError, ComponentRef, DEFINITION, Plugin, SCENE_CHANGED, SCENE_SAVED, SDK_VERSION, SELECTION_CHANGED,
  assets, ui, type Item, type Manifest, type Transport,
} from "../src/index.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SDK = path.dirname(HERE);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Plays the editor: records every request, answers from `answers` (method -> result, error or function). */
class Recorder implements Transport {
  sent: [string, Record<string, any>][] = [];
  answers: Record<string, unknown>;
  constructor(answers: Record<string, unknown> = {}) { this.answers = answers; }
  async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.sent.push([method, params]);
    const answer = this.answers[method] ?? {};
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(params) : answer;
  }
  notify(method: string, params: Record<string, unknown>): void { this.sent.push([method, params]); }
}

function connected(id = "t", manifest: Manifest | null = null, answers: Record<string, unknown> = {}, project: string | null = null): [Plugin, Recorder] {
  const wire = new Recorder(answers);
  return [new Plugin({ id, manifest: manifest ?? { id }, project }, wire), wire];
}

async function code(run: () => unknown): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof BusError) return error.code;
    throw error;
  }
  return "no error";
}

// ---- builders ----

test("v0.1 nodes", () => {
  assert.equal(SDK_VERSION, "0.2.0");
  assert.deepEqual(ui.badge("GPU", "green"), { t: "badge", text: "GPU", color: "green" });
  assert.deepEqual(ui.vector("p", [1, 2, 3], { label: "Position", step: 0.1 }), { t: "vector", id: "p", label: "Position", value: [1, 2, 3], step: 0.1 });
  assert.deepEqual(ui.color("c", [1, 0.5, 0], { label: "Tint" }), { t: "color", id: "c", label: "Tint", value: [1, 0.5, 0] });
  assert.deepEqual(ui.value("Runs", "GPU", { style: "live", badge: "x" }), { t: "value", label: "Runs", text: "GPU", style: "live", badge: "x" });
  assert.deepEqual(ui.spacer(), { t: "spacer" });
  const picker = ui.picker("add", "Add component", ["Spinner", ui.option("Bouncer", "Bouncer", { detail: "Motion", badge: "GPU", color: "green" })], { search: true });
  assert.deepEqual(picker, { t: "picker", id: "add", text: "Add component", search: true,
    options: ["Spinner", { value: "Bouncer", text: "Bouncer", detail: "Motion", badge: "GPU", color: "green" }] });
  assert.deepEqual(ui.option("Spinner"), { value: "Spinner", text: "Spinner" });
});

test("section, its header, and the extended v0 nodes", () => {
  const root = ui.column(
    ui.section("s", "Spinner", { open: false, header: [ui.badge("GPU", "green"), ui.toggle("on", "", true)] },
      ui.number("speed", 3, { label: "Speed", slider: true, min: 0, max: 10, integer: true })));
  const section = root.children![0] as any;
  assert.deepEqual(section.header.map((n: any) => n.t), ["badge", "toggle"]);
  assert.deepEqual(section.children[0], { t: "number", id: "speed", value: 3, label: "Speed", slider: true, min: 0, max: 10, integer: true });
  assert.deepEqual(ui.slider("w", 0.5, 0, 1, { width: 120 }), { t: "slider", id: "w", value: 0.5, min: 0, max: 1, width: 120 });
  assert.deepEqual([section.t, section.title, section.open], ["section", "Spinner", false]);
  assert.deepEqual(ui.section("e", "Empty"), { t: "section", id: "e", title: "Empty", children: [] });

  assert.equal(ui.button("x", "Delete", { style: "danger" }).style, "danger");
  assert.equal(ui.field("f", "", { placeholder: "Search" }).placeholder, "Search");
  assert.equal(ui.toggle("t", "On", false, { mixed: true }).mixed, true);
  const rows = ui.list("l", ["plain", ui.item("Crate", { detail: "model", badge: "GPU", color: "green", badges: [ui.badge("new", "blue")] })], { selected: [0, 1], multi: true });
  assert.deepEqual(rows.items, ["plain", { text: "Crate", detail: "model", badge: "GPU", color: "green", badges: [{ text: "new", color: "blue" }] }]);
  assert.deepEqual([rows.selected, rows.multi], [[0, 1], true]);
  assert.deepEqual(ui.list("l", ["a"], 0), { t: "list", id: "l", items: ["a"], selected: 0 });
  assert.deepEqual(ui.list("l", ["a"], [0]).selected, [0]);
  // JSX: the same nodes through `h`
  const jsx = ui.h("section", { id: "s", title: "S", header: [ui.h("badge", { color: "blue" }, "CPU")], onToggle: () => {} }, ui.h("spacer", null));
  assert.deepEqual(jsx, { t: "section", id: "s", title: "S", header: [{ t: "badge", color: "blue", text: "CPU" }], children: [{ t: "spacer" }] });
});

test("handlers in headers, and the toggle event", async () => {
  const [plugin] = connected();
  const seen: unknown[] = [];
  plugin.view("main", () => ui.section("s", "S", { header: [ui.button("b", "x", () => { seen.push("b"); })], onToggle: (open) => { seen.push(["s", open]); } },
    ui.color("c", [0, 0, 0], { onChange: (v) => { seen.push(["c", v]); } })));
  plugin.on("late", (open) => { seen.push(["late", open]); }, "toggle");
  await plugin._handle("plugin.render", { view: "main" });
  for (const [id, kind, value] of [["b", "click", null], ["s", "toggle", false], ["c", "change", [1, 1, 1]], ["late", "toggle", true]] as const) {
    await plugin._handle("plugin.event", { view: "main", id, kind, value });
  }
  assert.deepEqual(seen, ["b", ["s", false], ["c", [1, 1, 1]], ["late", true]]);
});

// ---- wrappers ----

test("scene wrappers: the wire shapes", async () => {
  const [plugin, wire] = connected("lib/p", null, {
    "scene.components": { entity: 3, components: [{ index: 0, type: "Spinner" }] },
    "scene.componentTypes": { types: [{ type: "Spinner" }] },
    "scene.addComponent": { index: 1 }, "scene.createEntity": { id: 9 }, "scene.duplicateEntity": { id: 10 },
    "scene.save": { saved: true, path: "/p/scene.json" }, "scene.isDirty": { dirty: true, unsavedEdits: 2, readOnly: false },
  });
  const { scene } = plugin.editor;
  assert.deepEqual(await scene.components(3), [{ index: 0, type: "Spinner" }]);
  assert.deepEqual(await scene.componentTypes(), [{ type: "Spinner" }]);
  assert.equal(await scene.addComponent(3, "Bouncer", { Height: 80 }), 1);
  await scene.removeComponent(3, 1);
  await scene.removeComponent(3, ComponentRef.of("Spinner", 1));
  await scene.setComponent(3, "Spinner", "Speed", 480);
  await scene.setComponent(3, 0, { Speed: 1, enabled: false });
  await scene.setComponent(3, ComponentRef.at(0), { Speed: 2 });
  await scene.moveComponent(3, 1, 0);
  assert.equal(await scene.createEntity({ name: "Crate", mesh: "box", position: [0, 1, 0], components: [{ type: "Spinner", Speed: 90 }] }), 9);
  await scene.deleteEntity(9);
  await scene.deleteEntity([9, 10]);
  assert.equal(await scene.duplicateEntity(3), 10);
  assert.equal((await scene.save()).saved, true);
  assert.equal((await scene.isDirty()).unsavedEdits, 2);
  await scene.set(3, { component: "Spinner", field: "Speed", value: 0, ordinal: 1 });
  const P = "lib/p";
  assert.deepEqual(wire.sent, [
    ["scene.components", { entity: 3, plugin: P }],
    ["scene.componentTypes", { plugin: P }],
    ["scene.addComponent", { entity: 3, type: "Bouncer", values: { Height: 80 }, plugin: P }],
    ["scene.removeComponent", { entity: 3, index: 1, plugin: P }],
    ["scene.removeComponent", { entity: 3, type: "Spinner", ordinal: 1, plugin: P }],
    ["scene.setComponent", { entity: 3, type: "Spinner", field: "Speed", value: 480, plugin: P }],
    ["scene.setComponent", { entity: 3, index: 0, values: { Speed: 1, enabled: false }, plugin: P }],
    ["scene.setComponent", { entity: 3, index: 0, values: { Speed: 2 }, plugin: P }],
    ["scene.moveComponent", { entity: 3, index: 1, to: 0, plugin: P }],
    ["scene.createEntity", { name: "Crate", mesh: "box", position: [0, 1, 0], components: [{ type: "Spinner", Speed: 90 }], plugin: P }],
    ["scene.deleteEntity", { entity: 9, plugin: P }],
    ["scene.deleteEntity", { entities: [9, 10], plugin: P }],
    ["scene.duplicateEntity", { entity: 3, plugin: P }],
    ["scene.save", { plugin: P }],
    ["scene.isDirty", { plugin: P }],
    ["scene.set", { entity: 3, component: "Spinner", field: "Speed", ordinal: 1, value: 0, plugin: P }],
  ]);
  assert.equal(await code(() => scene.removeComponent(3, true as any)), "bad-params");
});

test("assets, commands, topics, errors", async () => {
  const [plugin, wire] = connected("t", null, { "assets.list": { assets: [], total: 0 }, "assets.get": new BusError("not-found", "no asset x") });
  const { editor } = plugin;
  assert.deepEqual(await editor.assets.list({ type: "model", folder: "Assets", query: "crate wood", limit: 10 }), { assets: [], total: 0 });
  await assert.rejects(editor.assets.get("x"), (error: BusError) => error instanceof BusError && error.code === "not-found" && error.message === "no asset x");
  await editor.commands.run("component.set", 2, "Spinner", "Speed", 480);
  await editor.commands.run("editor.undo");
  const got: unknown[] = [];
  await editor.subscribe(SCENE_SAVED, (data) => { got.push(data); });
  await editor.subscribe(ASSETS_CHANGED, (data) => { got.push(data.total); });
  await plugin._handle("plugin.notify", { topic: "scene.saved", data: { path: "/p/scene.json" } });
  await plugin._handle("plugin.notify", { topic: "assets.changed", data: { changes: [], total: 0 } });
  assert.deepEqual(got, [{ path: "/p/scene.json" }, 0]);
  assert.deepEqual(wire.sent.filter(([method]) => method !== "assets.get"), [
    ["assets.list", { type: "model", folder: "Assets", query: "crate wood", limit: 10, plugin: "t" }],
    ["commands.run", { command: "component.set 2 Spinner Speed 480", plugin: "t" }],
    ["commands.run", { command: "editor.undo", plugin: "t" }],
    ["bus.subscribe", { topic: "scene.saved", plugin: "t" }],
    ["bus.subscribe", { topic: "assets.changed", plugin: "t" }],
  ]);
  assert.deepEqual([SCENE_CHANGED, SELECTION_CHANGED, ASSETS_PROGRESS], ["scene.changed", "selection.changed", "assets/progress"]);
  assert.equal(new BusError("cancelled").code, "cancelled");
});

test("library, project and cache folder of a plugin whose id has a slash", () => {
  const project = mkdtempSync(path.join(tmpdir(), "agpu-sdk-"));
  try {
    const [plugin] = connected("hello-library/hello-notes", null, {}, project);
    assert.deepEqual([plugin.library, plugin.localId, plugin.project], ["hello-library", "hello-notes", project]);
    assert.equal(plugin.cacheDir, path.join(project, ".sgpu", "plugins", "hello-library", "hello-notes"));
    assert.ok(statSync(plugin.cacheDir).isDirectory());
    assert.equal(plugin.projectPath("Assets", "a.png"), path.join(project, "Assets", "a.png"));
    assert.equal(plugin.projectPath("/abs/a.png"), "/abs/a.png");
    const [own] = connected("solo", null, {}, project);
    assert.deepEqual([own.library, own.localId], [null, "solo"]);
    const [odd] = connected("a b/c:d", null, {}, project);
    assert.equal(odd.cacheDir, path.join(project, ".sgpu", "plugins", "a_b", "c_d"));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test("callJob polls, passes progress on and forwards a cancel", async () => {
  let polls = 0;
  const [plugin, wire] = connected("t", null, {
    "bus.call": (params: any) => {
      if (params.method === "import") return { pending: true, job: "j1" };
      if (params.method === "poll") return ++polls < 2 ? { done: false, progress: { done: 1, total: 2 } } : { done: true, result: { assets: [] } };
      return {};
    },
  });
  const mine = new assets.Job();
  assert.deepEqual(await plugin.editor.callJob("import-common", "import", { file: "x" }, { job: mine }), { assets: [] });
  assert.deepEqual(mine._progress, { done: 1, total: 2 });
  mine.cancel();
  assert.equal(await code(() => plugin.editor.callJob("import-common", "import", { file: "x" }, { job: mine })), "cancelled");
  assert.equal(wire.sent.at(-1)![1].method, "cancel");
});

// ---- an asset source and an importer through the helper, called as the registry calls them ----

function walk(root: string, below = ""): string[] {
  return readdirSync(path.join(root, below), { withFileTypes: true }).flatMap((entry) => {
    const relative = below ? `${below}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(root, relative) : [relative];
  });
}

class Pack extends assets.Source {
  kind = "pack";
  title = "Test pack";
  slow = 0;

  open(session: assets.Session) {
    statSync(session.location);                     // ENOENT here = `unavailable`
    session.license = assets.license("CC-BY-4.0", { attribution: "Test pack by nobody" });
    session.revision = "r1";
  }

  *items(session: assets.Session) {
    for (const relative of walk(session.location)) {
      yield assets.item(relative, { size: statSync(path.join(session.location, relative)).size, dependsOn: relative.endsWith(".obj") ? ["textures/wood.png"] : null });
    }
  }

  describe(_session: assets.Session, item: Item) { return { ...item, metadata: { from: "the test" } }; }

  thumbnail(session: assets.Session, item: Item, _size: number, into: string) {
    if (item.type !== "texture") return null;
    copyFileSync(path.join(session.location, item.id), path.join(into, "thumb.png"));
    return "thumb.png";
  }

  async fetchItem(session: assets.Session, item: Item, into: string, job: assets.Job) {
    await sleep(this.slow);
    job.check();
    const target = path.join(into, item.id);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(session.location, item.id), target);
    return job.wrote(target);
  }
}

const upper: assets.ImporterDefinition = {         // an importer as a plain object
  id: "upper",
  formats: ["txt"],
  produces: "text",
  probe(file) {
    new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
    return true;
  },
  import(job) {
    const text = readFileSync(job.file, "utf8");
    job.write(".txt", text.toUpperCase() + job.option("suffix", ""), { main: true });
    const dep = job.dep({ type: "texture" });
    if (dep) job.write(".deps.txt", `${dep.asset("texture")} ${job.targetPath("x.png")}`);
    if (!text) job.warn("the file is empty");
  },
};

const MANIFEST: Manifest = {
  id: "t",
  provides: [{ service: "source-pack", methods: assets.SOURCE_METHODS }, { service: "import-upper", methods: assets.IMPORTER_METHODS }],
  assetSources: [{ kind: "pack", service: "source-pack", locations: ["folder"] }],
  importers: [{ id: "upper", service: "import-upper", version: "1", formats: ["txt"], produces: "text" }],
};

interface Fixture {
  root: string; pack: string; cache: string; into: string; plugin: Plugin; source: Pack;
  call(service: string, method: string, params?: Record<string, unknown>): Promise<any>;
  open(): Promise<any>;
}

async function withPack(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "agpu-sdk-"));
  const [pack, cache, into] = ["pack", "cache", "into"].map((name) => path.join(root, name));
  for (const [file, text] of [["crate.obj", "o crate"], ["readme.txt", "hello"], ["textures/wood.png", "\x89PNG"], ["textures/old/wood dark.png", "\x89PNG"], ["sounds/hit.wav", "RIFF"]]) {
    mkdirSync(path.dirname(path.join(pack, file)), { recursive: true });
    writeFileSync(path.join(pack, file), text);
  }
  mkdirSync(cache);
  mkdirSync(into);
  const [plugin] = connected("t", MANIFEST);
  const source = plugin.source(new Pack()) as Pack;
  plugin.importer(upper);
  const call = (service: string, method: string, params: Record<string, unknown> = {}) => plugin._handle("plugin.call", { service, method, params });
  try {
    await run({ root, pack, cache, into, plugin, source, call, open: () => call("source-pack", "open", { kind: "pack", location: pack, options: {}, cache }) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const ids = (listed: { items: Item[] }) => listed.items.map((one) => one.id);

test("helpers: item, formats, types, licence, browse, page", () => {
  assert.deepEqual(assets.item("models/Crate.GLB"), { id: "models/Crate.GLB", name: "Crate", path: "models", type: "model", format: "glb" });
  assert.deepEqual(assets.item("x", { name: "X", type: "sound", format: "unity.mat", path: "a/b", size: 3.9, dependsOn: ["y"], revision: 7, thumbnail: false, extra: 1 }),
    { id: "x", name: "X", path: "a/b", type: "sound", format: "unity.mat", size: 3, dependsOn: ["y"], revision: "7", thumbnail: false, extra: 1 });
  assert.deepEqual([assets.formatOf("a/b.TAR.GZ"), assets.formatOf("Makefile"), assets.formatOf(".hidden")], ["gz", "bin", "bin"]);
  assert.deepEqual(["png", "unity.mat", "GS", "zip", "a.wav"].map(assets.typeOf), ["texture", "material", "component", "other", "sound"]);
  assert.deepEqual(assets.license("CC-BY-4.0", { attribution: "by me" }), { id: "CC-BY-4.0", redistributable: true, attribution: "by me" });
  assert.deepEqual([assets.CC0.id, assets.CC0.redistributable, assets.license("eula", { redistributable: false }).redistributable], ["CC0-1.0", true, false]);
  const items = ["a.png", "m/b.glb", "m/n/c.glb"].map((id) => assets.item(id));
  assert.deepEqual(assets.browse(items, ""), { items: [items[0]], folders: [{ path: "m", name: "m", count: 2 }] });
  assert.deepEqual(assets.browse(items, "m", "C"), { items: [items[2]], folders: [] });
  assert.deepEqual(assets.page([1, 2, 3], null, 2), { items: [1, 2], next: "2" });
  assert.deepEqual(assets.page([1, 2, 3], "2", 2), { items: [3] });
  assert.throws(() => assets.page([1], "x", 2), (error: BusError) => error.code === "bad-params");
});

test("declarations match plugin.json, and what is missing is reported", () => withPack(async ({ plugin }) => {
  assert.deepEqual(assets.missing(plugin), []);
  const [bare] = connected("bare", { id: "bare" });
  bare.source(Pack);
  bare.importer(upper);
  const problems = assets.missing(bare);
  assert.equal(problems.length, 4);
  assert.ok(problems[0].includes('"service":"source-pack"'), problems[0]);
  JSON.parse(problems[0].slice(problems[0].indexOf("{")));                 // the entry is JSON, ready to paste
  const printed: string[] = [];
  const original = console.error;
  console.error = (line: string) => { printed.push(line); };
  try { bare._loaded(); } finally { console.error = original; }
  assert.equal(printed.length, 4);
  assert.ok(printed[0].startsWith('[agpu] plugin bare: plugin.json "provides" needs {'), printed[0]);
  const merged = assets.merge({ id: "bare", provides: [{ service: "source-pack", methods: ["open", "extra"] }] }, assets.declarations(bare));
  assert.deepEqual(assets.missing(bare, merged), []);
  assert.ok((merged.provides as any)[0].methods.includes("extra"));
}));

test("open, list, describe", () => withPack(async ({ call, open }) => {
  const opened = await open();
  assert.deepEqual([opened.title, opened.revision, opened.license.id, opened.license.redistributable], ["pack", "r1", "CC-BY-4.0", true]);
  const handle = opened.handle;
  const root = await call("source-pack", "list", { handle, path: "" });
  assert.deepEqual(ids(root), ["crate.obj", "readme.txt"]);
  assert.deepEqual(root.folders, [{ path: "sounds", name: "sounds", count: 1 }, { path: "textures", name: "textures", count: 2 }]);
  const textures = await call("source-pack", "list", { handle, path: "textures" });
  assert.deepEqual([ids(textures), textures.folders], [["textures/wood.png"], [{ path: "textures/old", name: "old", count: 1 }]]);
  const found = await call("source-pack", "list", { handle, path: "", query: "WOOD" });
  assert.deepEqual([found.items.map((one: Item) => one.name), found.folders], [["wood", "wood dark"], []]);
  assert.deepEqual(ids(await call("source-pack", "list", { handle, path: "", query: "", types: ["sound"] })), []);
  assert.deepEqual(ids(await call("source-pack", "list", { handle, path: "sounds", types: ["sound"] })), ["sounds/hit.wav"]);
  const first = await call("source-pack", "list", { handle, path: "", limit: 1 });
  const second = await call("source-pack", "list", { handle, path: "", limit: 1, cursor: first.next });
  assert.deepEqual([ids(first), ids(second), "next" in second], [["crate.obj"], ["readme.txt"], false]);
  const described = await call("source-pack", "describe", { handle, id: "crate.obj" });
  assert.deepEqual([described.dependsOn, described.metadata, described.type, described.format], [["textures/wood.png"], { from: "the test" }, "model", "obj"]);
  assert.deepEqual((await call("source-pack", "describe", { handle, id: "readme.txt" })).dependsOn, []);
  assert.notEqual((await open()).handle, handle);
}));

test("errors", () => withPack(async ({ call, open, pack, cache, into }) => {
  const handle = (await open()).handle;
  const cases: [string, () => Promise<unknown>][] = [
    ["not-found", () => call("source-pack", "list", { handle: "nope", path: "" })],
    ["not-found", () => call("source-pack", "describe", { handle, id: "nope" })],
    ["not-found", () => call("source-pack", "fetch", { handle, ids: ["readme.txt", "nope"], into })],
    ["bad-params", () => call("source-pack", "describe", { handle })],
    ["bad-params", () => call("source-pack", "open", { kind: "pack", location: pack, options: {}, cache: cache + "-missing" })],
    ["bad-params", () => call("source-pack", "open", { kind: "other", location: pack, options: {}, cache })],
    ["unavailable", () => call("source-pack", "open", { kind: "pack", location: pack + "-gone", options: {}, cache })],
    ["not-found", () => call("source-pack", "poll", { job: "nope" })],
    ["unknown-method", () => call("source-pack", "nope", {})],
  ];
  for (const [expected, run] of cases) assert.equal(await code(run), expected);
  assert.deepEqual(readdirSync(into), []);          // the unknown id failed before anything was written
  assert.deepEqual(await call("source-pack", "close", { handle }), {});
  assert.equal(await code(() => call("source-pack", "list", { handle, path: "" })), "not-found");
}));

test("thumbnail and fetch", () => withPack(async ({ call, open, into }) => {
  const handle = (await open()).handle;
  assert.deepEqual(await call("source-pack", "thumbnail", { handle, id: "readme.txt", size: 64, into }), { path: null });
  assert.deepEqual(await call("source-pack", "thumbnail", { handle, id: "textures/wood.png", size: 64, into }), { path: path.join(into, "thumb.png") });
  const fetched = await call("source-pack", "fetch", { handle, ids: ["crate.obj", "textures/wood.png"], into });
  assert.deepEqual(fetched, { files: [{ id: "crate.obj", path: "crate.obj", format: "obj", role: "main" },
    { id: "textures/wood.png", path: "textures/wood.png", format: "png", role: "main" }] });
  assert.ok(existsSync(path.join(into, "textures", "wood.png")));
}));

test("a source as a plain object; a fetch outside `into` is refused", () => withPack(async ({ pack, cache, into }) => {
  const [plugin] = connected("o");
  plugin.source({
    kind: "flat",
    items: async (session) => readdirSync(session.location).filter((name) => name.includes(".")).map((name) => assets.item(name, { thumbnail: false })),
    fetchItem(session, item, into) {
      const target = item.id === "readme.txt" ? path.join(into, "..", "escaped.txt") : path.join(into, item.id);
      copyFileSync(path.join(session.location, item.id), target);
      return [target, { path: target, role: "sidecar", format: "x" }];
    },
  });
  const call = (method: string, params: Record<string, unknown>) => plugin._handle("plugin.call", { service: "source-flat", method, params }) as Promise<any>;
  const opened = await call("open", { location: pack, options: {}, cache });           // one kind: `kind` may be left out
  assert.equal(opened.title, "pack");
  assert.deepEqual(ids(await call("list", { handle: opened.handle, path: "" })), ["crate.obj", "readme.txt"]);
  assert.deepEqual(await call("thumbnail", { handle: opened.handle, id: "crate.obj", size: 64, into }), { path: null });
  assert.deepEqual((await call("fetch", { handle: opened.handle, ids: ["crate.obj"], into })).files,
    [{ id: "crate.obj", path: "crate.obj", format: "obj", role: "main" }, { id: "crate.obj", path: "crate.obj", format: "x", role: "sidecar" }]);
  assert.equal(await code(() => call("fetch", { handle: opened.handle, ids: ["readme.txt"], into })), "plugin-error");
  assert.deepEqual(assets.declarations(plugin).assetSources, [{ kind: "flat", title: "flat", service: "source-flat", locations: ["folder"] }]);
}));

test("a long fetch is a job; cancel removes its files", () => withPack(async ({ plugin, source, call, open, into }) => {
  assets.jobsOf(plugin).quick = 50;
  source.slow = 200;
  const handle = (await open()).handle;
  let pending = await call("source-pack", "fetch", { handle, ids: ["crate.obj", "readme.txt"], into });
  assert.equal(pending.pending, true);
  const seen: unknown[] = [];
  let polled;
  for (;;) {
    polled = await call("source-pack", "poll", { job: pending.job });
    if (polled.done) break;
    seen.push(polled.progress);
    await sleep(50);
  }
  assert.equal(polled.result.files.length, 2);
  assert.ok(seen.some((progress) => JSON.stringify(progress) === JSON.stringify({ done: 1, total: 2, message: "readme" })), JSON.stringify(seen));
  assert.equal(await code(() => call("source-pack", "poll", { job: pending.job })), "not-found");       // dropped after its first done
  pending = await call("source-pack", "fetch", { handle, ids: ["sounds/hit.wav", "textures/wood.png"], into });
  await sleep(250);                                                         // the first file is written by now
  assert.ok(existsSync(path.join(into, "sounds", "hit.wav")));
  assert.deepEqual(await call("source-pack", "cancel", { job: pending.job }), {});
  let answered = "no error";
  for (const deadline = Date.now() + 3000; Date.now() < deadline && answered === "no error"; await sleep(50)) {
    answered = await code(() => call("source-pack", "poll", { job: pending.job }));
  }
  assert.equal(answered, "cancelled");
  assert.ok(!existsSync(path.join(into, "sounds", "hit.wav")));
}));

test("Jobs by itself: quick answers, pending, signal, pause", async () => {
  const jobs = new assets.Jobs(30);
  assert.equal(await jobs.run(() => 7), 7);
  assert.equal(await code(() => jobs.run(() => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); }, { missing: "unavailable" })), "unavailable");
  assert.equal(await code(() => jobs.run(() => { throw Object.assign(new Error("no key"), { code: "denied" }); })), "denied");
  const pending = await jobs.run(async (job) => {
    await new Promise((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason)));
  }) as assets.Pending;
  assert.equal(pending.pending, true);
  assert.deepEqual(jobs.poll({ job: pending.job }), { done: false });
  jobs.cancel(pending.job);
  await sleep(10);
  assert.throws(() => jobs.poll(pending), (error: BusError) => error.code === "cancelled");
  const looping = await jobs.run(async (job) => { for (;;) await job.pause(); }) as assets.Pending;
  jobs.cancel(looping);
  await sleep(10);
  assert.throws(() => jobs.poll(looping), (error: BusError) => error.code === "cancelled");
});

test("importer", () => withPack(async ({ call, root, pack, into }) => {
  const raw = path.join(pack, "readme.txt");
  assert.deepEqual(await call("import-upper", "probe", { importer: "upper", file: raw, format: "txt" }), { ok: true, type: "text" });
  const noise = path.join(root, "noise.txt");
  writeFileSync(noise, Buffer.from([0xff, 0xfe, 0x00, 0x81]));
  assert.equal((await call("import-upper", "probe", { importer: "upper", file: noise, format: "txt" })).ok, false);
  assert.equal((await call("import-upper", "probe", { importer: "upper", file: noise + ".gone", format: "txt" })).ok, false);
  const result = await call("import-upper", "import", {
    importer: "upper", file: raw, format: "txt", into, target: "Assets/pack", options: { suffix: "!" },
    item: { id: "readme.txt", name: "readme", path: "", type: "text" }, source: { id: "pack", kind: "pack" }, siblings: [],
    deps: [{ id: "textures/wood.png", name: "wood", type: "texture", assets: [{ path: "Assets/pack/textures/wood.png", type: "texture" }], raw: [] }],
  });
  assert.deepEqual(result, { assets: [{ path: "readme.txt", type: "text", main: true }, { path: "readme.deps.txt", type: "text" }], warnings: [] });
  assert.equal(readFileSync(path.join(into, "readme.txt"), "utf8"), "HELLO!");
  assert.equal(readFileSync(path.join(into, "readme.deps.txt"), "utf8"), "Assets/pack/textures/wood.png Assets/pack/x.png");
  for (const [expected, params] of [
    ["not-found", { importer: "upper", file: raw + ".gone", format: "txt", into }],
    ["bad-params", { importer: "other", file: raw, format: "txt", into }],
    ["bad-params", { importer: "upper", format: "txt", into }],
  ] as const) assert.equal(await code(() => call("import-upper", "import", params)), expected);
}));

test("an importer as a class with importFile, sharing a service; no asset is an error", () => withPack(async ({ pack, into }) => {
  class Lower extends assets.Importer {
    id = "lower";
    formats = ["txt"];
    service = "import-common";
    importFile(job: assets.ImportJob) { job.write(".lower.txt", readFileSync(job.file, "utf8").toLowerCase()); }
  }
  const [plugin] = connected("c");
  plugin.importer(Lower);
  plugin.importer({ id: "nothing", formats: ["obj"], service: "import-common", import() {} });
  const call = (method: string, params: Record<string, unknown>) => plugin._handle("plugin.call", { service: "import-common", method, params }) as Promise<any>;
  assert.deepEqual(await call("import", { importer: "lower", file: path.join(pack, "readme.txt"), into, item: { name: "R" } }),
    { assets: [{ path: "R.lower.txt", type: "text", main: true }], warnings: [] });
  assert.equal(await code(() => call("import", { importer: "nothing", file: path.join(pack, "crate.obj"), into })), "plugin-error");
  assert.equal(await code(() => call("import", { file: path.join(pack, "crate.obj"), into })), "bad-params");        // two importers: say which
  assert.deepEqual(assets.declarations(plugin).provides, [{ service: "import-common", methods: ["probe", "import", "poll", "cancel"] }]);
}));

// ---- README.md: its examples compile and run ----

test("README: every ts / tsx block type-checks, plugins load and render", async () => {
  const text = readFileSync(path.join(SDK, "README.md"), "utf8");
  const blocks = [...text.matchAll(/```(tsx?)\n(.*?)```(?:\n<!-- test: (.*?) -->)?/gs)].map((match) => ({ kind: match[1], code: match[2], check: match[3] }));
  assert.ok(blocks.length >= 5, `only ${blocks.length} blocks`);
  const folder = path.join(HERE, "readme-blocks");            // inside the package: `@agpu/editor` resolves to this SDK
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder);
  try {
    blocks.forEach((block, number) => writeFileSync(path.join(folder, `block${number}.${block.kind}`), block.code));
    const tsc = spawnSync(process.execPath, [path.join(SDK, "node_modules", "typescript", "bin", "tsc"), "-p", path.join(HERE, "tsconfig.json")], { encoding: "utf8" });
    assert.equal(tsc.status, 0, `tsc on the README blocks and this test:\n${tsc.stdout}${tsc.stderr}`);
    for (const [number, block] of blocks.entries()) {
      if (block.kind !== "ts") continue;            // TSX runs through the host's compiler (hosts/node/tests/probe-node)
      const module = await import(pathToFileURL(path.join(folder, `block${number}.ts`)).href);
      const definition = module.default;
      if (!definition?.[DEFINITION]) continue;
      const project = mkdtempSync(path.join(tmpdir(), "agpu-readme-"));
      try {
        const wire = new Recorder({
          "scene.entities": { entities: [{ id: 1, name: "A", components: [] }] },
          "selection.get": { entities: [1] },
          "scene.get": { id: 1, name: "A", position: [0, 0, 0], components: {} },
          "scene.components": { entity: 1, components: [{ index: 0, type: "Spinner", ordinal: 0, enabled: true, title: "Spinner", runs: "GPU", values: { Speed: 2, Axis: [0, 1, 0] } }] },
          "scene.componentTypes": { types: [{ type: "Spinner", title: "Spinner", category: "Motion", runs: "GPU" }] },
          "scene.isDirty": { dirty: false, unsavedEdits: 0, readOnly: false },
        });
        const plugin = new Plugin({ id: `readme-${number}`, manifest: { id: `readme-${number}` }, dir: project, project }, wire);
        await definition.setup(plugin);
        for (const view of plugin._viewIds()) JSON.stringify((await plugin._handle("plugin.render", { view }) as any).tree);
        if (block.check) {
          const call = (service: string, method: string, params: Record<string, unknown> = {}) => plugin._handle("plugin.call", { service, method, params });
          const run = new Function("plugin", "wire", "folder", "call", "assert", "fs", "path", "assets", `return (async () => { ${block.check} })();`);
          await run(plugin, wire, project, call, assert, { mkdirSync, writeFileSync, readFileSync, existsSync }, path, assets);
        }
      } catch (error) {
        throw new Error(`README block ${number} (${block.code.split("\n")[0]}): ${(error as Error)?.stack ?? error}`);
      } finally {
        rmSync(project, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
