# @agpu/editor: write A&GPU editor plugins in TypeScript or JavaScript

The npm package a Node editor plugin imports. Node 22.18 or newer (24 recommended). It is TypeScript source with
erasable syntax only, so Node runs it as it is and `tsc` reads the same files for types: there is no build step,
for the SDK or for plugins. The editor's Node host (`hosts/node`) gives each plugin its own thread and always
resolves `@agpu/editor` to the SDK that ships with the host; the dependency in your `package.json` is what gives
your editor and `tsc` the types.

## A complete plugin

`<project>/Editor/notes/plugin.json`:

```json
{ "id": "notes", "host": "node", "name": "Notes", "version": "0.1.0", "entry": "main.ts",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Notes", "dock": "left" }],
  "commands": [{ "id": "notes.clear", "title": "Notes: Clear" }],
  "provides": [{ "service": "notes", "methods": ["add"] }] }
```

`package.json` (the SDK by path, as a dev dependency; packages from npm as usual):

```json
{ "name": "notes", "version": "0.1.0", "private": true, "type": "module",
  "dependencies": { "yaml": "2.6.1" },
  "devDependencies": { "@agpu/editor": "file:../../../../editor-rs/sdk/node" } }
```

`main.ts`:

```ts
import { definePlugin, ui } from "@agpu/editor";
import { stringify } from "yaml";

export default definePlugin((plugin) => {
  const { editor } = plugin;
  const state = plugin.state({ notes: [] as string[], draft: "" });   // saved across a hot reload

  plugin.view("main", async () => {
    const entities = await editor.scene.entities();
    return ui.column({ gap: 6 },
      ui.text("Notes", "title"),
      ui.row({ gap: 6 },
        ui.field("draft", state.draft, { label: "New note", onChange: (value) => { state.draft = value; } }),
        ui.button("add", "Add", () => { state.notes = [...state.notes, state.draft]; state.draft = ""; }),
      ),
      ui.list("notes", state.notes),
      state.notes.length > 0 && ui.text(stringify(state.notes), "mono"),      // false, null and "" are skipped
      ui.text(`${entities.length} entities in the scene`, "dim"),
    );
  });

  plugin.command("notes.clear", () => { state.notes = []; });       // assigning to the state re-renders the views

  plugin.service("notes", {                 // other plugins, in any language: call("notes", "add", { text: "hi" })
    add: ({ text }: { text: string }) => { state.notes = [...state.notes, text]; return { count: state.notes.length }; },
  });

  plugin.subscribe("scene.changed", () => editor.invalidate("main"));
});
```

### With JSX

Name the entry `main.tsx`, add `typescript` as a dev dependency (the host turns JSX into `h(...)` calls with it),
and put `"jsx": "react", "jsxFactory": "h", "jsxFragmentFactory": "Fragment"` in `tsconfig.json`:

```tsx
import { definePlugin, h, Fragment } from "@agpu/editor";

const Counter = (props: { value: number }) => <text style="mono">count: {props.value}</text>;

export default definePlugin((plugin) => {
  const state = plugin.state({ count: 0 });
  plugin.view("main", () => (
    <column gap={6}>
      <Counter value={state.count} />
      <button id="inc" onClick={() => { state.count += 1; }}>Increment</button>
    </column>
  ));
});
```

A component is a function from props to a node; the intrinsic elements are the protocol's node types. Text inside
`<text>`, `<button>` and `<toggle>` becomes the node's `text`. `hosts/node/tests/probe-node` is a working example.

## The surface (the same names in every A&GPU SDK)

SDK 0.2.0: bus protocol v0 and its v0.1 additions (CONTRACT.md). `host.init` reports the version.

| | |
|---|---|
| `export default definePlugin((plugin) => { ... })` | the entry file's default export; the function may be async |
| `plugin.state({ count: 0 })` | the saved state; assigning a member marks the views for a re-render. For anything else: `plugin.saveState(() => json)` and `plugin.restoreState((json) => { ... })` |
| `plugin.view(id, render)` | `render(editor)` returns a tree or a promise of one |
| `plugin.on(nodeId, handler, kind?)` | an event handler by node id; inline handlers on nodes (`onClick`, `onChange`, `onSelect`, `onSubmit`, `onToggle`) do the same, also inside a section's `header` |
| `plugin.command(id, run)` | |
| `plugin.service(name, { method: (params) => result })` | results may be promises |
| `plugin.subscribe(topic, handler)` | an editor topic (`SCENE_CHANGED`, `SELECTION_CHANGED`, `SCENE_SAVED`, `ASSETS_CHANGED`: the handler's data is typed by `Topics`), or a plugin topic (contains a `/`; `ASSETS_PROGRESS` is the registry's) |
| `plugin.project`, `plugin.projectPath("Assets", "a.png")`, `plugin.cacheDir` | the open project's folder; a project-relative path made absolute; a folder of the plugin's own (`<project>/.sgpu/plugins/<plugin id>/`, made on first use) |
| `plugin.id`, `plugin.library`, `plugin.localId` | the id on the bus; a library's plugin is `<library>/<plugin.json id>`: `library` is the part before the `/` (null for a project's own plugin), `localId` the part after |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text, onClick \| { style, onClick })`, `ui.field(id, value, { label, placeholder, onChange, onSubmit })`, `ui.list(id, items, selected \| { selected, multi, onSelect })`, `ui.text(text, style?)`; containers take an optional props object first. `ui.node(t, props, ...children)` for vocabulary newer than the SDK |
| `ui.section badge vector color picker value spacer` (v0.1) | `ui.section(id, title, { open, header: [nodes], onToggle }, ...children)`, `ui.badge(text, color?)`, `ui.vector(id, value, { label, labels, step, min, max, mixed, onChange })`, `ui.color(id, value, { label, onChange })`, `ui.picker(id, text, options, { label, search, placeholder, wide, onChange })` with `ui.option(value, text?, { detail, badge, color })`, `ui.value(label, text, { style, badge, color })`, `ui.spacer()` |
| v0.1 props of the v0 nodes | `ui.number(id, value, { slider, integer, mixed })`, `ui.toggle(id, text, value, { mixed, onChange })`, `ui.field(..., { placeholder })`, `ui.button(id, text, { style: "ghost" \| "danger" })`, `ui.list(id, [ui.item(text, { detail, badge, color, badges })], { selected: [indices], multi: true })` |
| `editor.log.info / warn / error(...)` | the editor's console (`console.log` goes to the host's log) |
| `await editor.scene.entities()`, `.get(entity)`, `.set(entity, { name, position, component, ordinal, field, value })` | needs `scene.read` / `scene.write` in plugin.json |
| `await editor.scene.components(entity)`, `.componentTypes()`, `.addComponent(entity, type, values?, index?)`, `.removeComponent(entity, component)`, `.setComponent(entity, component, field, value)` / `(entity, component, { field: value })`, `.moveComponent(entity, index, to)` | v0.1, typed results (`ComponentInfo`, `ComponentType`). `component` is a `ComponentRef`: a number (the index in the entity's list), a string (the type), `ComponentRef.at(index)` or `ComponentRef.of(type, ordinal)`. Every edit is one undo step and stays unsaved until a save |
| `await editor.scene.createEntity({ name, mesh, material, position, rotation, scale, components })`, `.deleteEntity(id \| [ids])`, `.duplicateEntity(id)`, `.save()`, `.isDirty()` | v0.1; `createEntity` and `duplicateEntity` resolve to the new id, `save()` to a `SaveResult` `{ saved, path? }`, `isDirty()` to a `DirtyState` `{ dirty, unsavedEdits, readOnly }` |
| `await editor.selection.get()`, `.set([ids])` | |
| `await editor.assets.list({ type, folder, query, limit, hidden })`, `.get(path)` | v0.1, needs `assets.read`: the project's files as the asset browser sees them (`AssetEntry`, `AssetDetails`) |
| `await editor.call<R>(service, method, params)` | a service of another plugin |
| `await editor.callJob<R>(service, method, params, { job, timeout })` | the same for a method that may answer `{pending, job}` (another plugin's `fetch` or `import`): polls until done, passes progress on to `job`, forwards a cancel |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view?)` | |
| `await editor.commands.run(id, ...args)` | a plugin's command, or one of the editor's own with arguments: `run("component.set", 2, "Spinner", "Speed", 480)` |
| `await editor.request(method, params)` | any editor method by name (the raw JSON answer), for methods newer than the SDK |
| `plugin.source(...)`, `plugin.importer(...)`, `assets` | an asset source or an importer: see below |
| `BusError` | what a failed editor call rejects with; `.code` (`not-found`, `denied`, `timeout`, `cancelled`, ...) and `.message` |

Every editor call is a promise. Handlers may be async; while one awaits, other calls into the plugin run.

## The v0.1 scene methods and nodes: a components panel

```ts
import { definePlugin, ui, SCENE_CHANGED, SCENE_SAVED, SELECTION_CHANGED } from "@agpu/editor";

const RUNS: Record<string, string> = { GPU: "green", CPU: "blue", Mixed: "purple" };

export default definePlugin((plugin) => {
  const { editor } = plugin;
  const { scene } = editor;

  plugin.view("components", async () => {
    const [dirty, selected] = await Promise.all([scene.isDirty(), editor.selection.get()]);
    const head = ui.row({ gap: 6 },
      ui.text("Components", "title"),
      ui.spacer(),
      dirty.dirty ? ui.badge(`${dirty.unsavedEdits} unsaved`, "yellow") : ui.badge("saved", "green"),
      ui.button("save", "Save", { style: "ghost", onClick: async () => { await scene.save(); } }),
    );
    if (!selected.length) return ui.column({ gap: 6 }, head, ui.value("Entity", "none selected", { style: "dim" }));
    const entity = selected[0];
    const [components, types] = await Promise.all([scene.components(entity), scene.componentTypes()]);
    return ui.column({ gap: 6 },
      head,
      components.map((c) => ui.section(`c${c.index}`, c.title, {
        header: [
          ui.badge(c.runs, RUNS[c.runs] ?? "gray"),
          ui.toggle(`c${c.index}.enabled`, "", c.enabled, (on) => scene.setComponent(entity, c.index, "enabled", on)),
        ],
      },
        Object.entries(c.values).map(([field, value]) => {
          const onChange = (changed: unknown) => scene.setComponent(entity, c.index, field, changed);
          if (typeof value === "number") return ui.number(`c${c.index}.${field}`, value, { label: field, onChange });
          if (Array.isArray(value)) return ui.vector(`c${c.index}.${field}`, value, { label: field, onChange });
          return ui.value(field, String(value));
        }),
        ui.button(`c${c.index}.remove`, "Remove", { style: "danger", onClick: () => scene.removeComponent(entity, c.index) }),
      )),
      ui.picker("add", "Add component",
        types.map((t) => ui.option(t.type, t.title, { detail: t.category, badge: t.runs })),
        { onChange: async (type) => { await scene.addComponent(entity, type); } }),
    );
  });

  for (const topic of [SCENE_CHANGED, SELECTION_CHANGED, SCENE_SAVED]) plugin.subscribe(topic, () => editor.invalidate("components"));
});
```
<!-- test: await plugin._handle("plugin.event", { view: "components", id: "c0.Speed", kind: "change", value: 9 }); assert.deepEqual(wire.sent.at(-1), ["scene.setComponent", { entity: 1, index: 0, field: "Speed", value: 9, plugin: plugin.id }]); await plugin._handle("plugin.event", { view: "components", id: "add", kind: "change", value: "Spinner" }); assert.deepEqual(wire.sent.at(-1), ["scene.addComponent", { entity: 1, type: "Spinner", plugin: plugin.id }]); -->

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/node/demo/hello-node` has
this view beside its `main` one.

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Pass `plugin.source` an object (or a class extending `assets.Source`) that says what the items
are and how to get one:

```ts
import { copyFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { BusError, assets, definePlugin } from "@agpu/editor";

export default definePlugin((plugin) => {
  plugin.source({
    kind: "notes",                                     // unique among running plugins
    title: "Folder of notes",
    locations: ["folder"],                             // what a location is: "folder", "file:.zip", "url"
    open(session) {                                    // optional: check the location, say what it is
      if (!statSync(session.location).isDirectory()) throw new BusError("unavailable", `${session.location} is not a folder`);
      session.license = assets.CC0;                    // or assets.license("CC-BY-4.0", { attribution: "..." })
    },
    items(session) {                                   // every item; the id must be stable across opens and machines
      return readdirSync(session.location).filter((name) => name.endsWith(".txt"))
        .map((name) => assets.item(name, { size: statSync(path.join(session.location, name)).size, thumbnail: false }));
    },
    fetchItem(session, item, into, job) {              // write the raw file under `into`, return its path
      const target = job.wrote(path.join(into, item.id));
      copyFileSync(path.join(session.location, item.id), target);
      return target;
    },
  });
});
```
<!-- test: fs.writeFileSync(path.join(folder, "a.txt"), "hi"); fs.mkdirSync(path.join(folder, "c")); fs.mkdirSync(path.join(folder, "out")); const { handle } = await call("source-notes", "open", { kind: "notes", location: folder, options: {}, cache: path.join(folder, "c") }); assert.deepEqual((await call("source-notes", "list", { handle, path: "" })).items.map((i) => i.id), ["a.txt"]); assert.deepEqual(await call("source-notes", "fetch", { handle, ids: ["a.txt"], into: path.join(folder, "out") }), { files: [{ id: "a.txt", path: "a.txt", format: "txt", role: "main" }] }); -->

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a host restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' `path`s (`assets.item("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); give
  `describe(session, item)` to add `metadata`, `files` or a complete `dependsOn`, `thumbnail(session, item, size,
  into)` to write a PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`fetchItem` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: `new BusError(code, message)` goes out as it is; an `ENOENT` from `node:fs` in `open` is
  `unavailable`, elsewhere `not-found`; a missing member of the params is `bad-params`;
- **long work**: every hook may be async and runs as a job. One that takes more than 1.5 s answers
  `{pending: true, job}` and is polled; `job.progress(done, total, message)` reports, `job.check()` throws once the
  job was cancelled (`job.signal` is an `AbortSignal` for `fetch()` and streams, `await job.pause()` yields and
  checks), files named with `job.wrote(path)` are removed on a cancel. In `open`, the job is `session.job`.

A source with an index of its own (thousands of items, a website) gives `list(session, path, query, types)`
(return `[items, folders]` or `{ items, folders }` unpaged, the SDK pages; `assets.browse(items, path, query, types)`
is the default) and `item(session, id)`; one that must see a whole batch at once (one pass over an archive, one
download queue) gives `fetch(session, items, into, job)` and returns `[{ id, path, format?, role? }]`. Keep
per-mount files in `session.cache` (`session.cacheFile("index.json")`): that folder survives sessions. Anything
else the source keeps for a mount goes on the session itself (`session.index = ...`).

plugin.json must list what the code offers; the host prints the exact entries that are missing when the plugin
loads (`assets.declarations(plugin)` returns them all):

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>` (the `conformance` member names a small fixture shipped with
the plugin; put `conformance: { location: "fixture" }` in the source to have it in the declarations too). A
working one with a package from npm: `examples/sources-in-seven/Editor/npm-pack` (npm tarballs, with `tar`).

## Write an importer

An importer turns one foreign format into files the engine reads:

```ts
import { readFileSync } from "node:fs";
import { definePlugin } from "@agpu/editor";

export default definePlugin((plugin) => {
  plugin.importer({
    id: "upper",                    // its full name is "<plugin id>/upper"
    title: "Upper-case text",
    formats: ["txt"],               // the formats it takes (file extensions, or "<family>.<ext>")
    produces: "text",               // the main asset type
    version: "1",                   // change it and assets imported with the old one are offered for re-import
    probe(file) {                   // optional and cheap: is this a file for me?
      return !readFileSync(file).subarray(0, 512).includes(0);
    },
    import(job) {
      const text = readFileSync(job.file, "utf8");
      job.write(".txt", text.toUpperCase(), { type: "text", main: true });   // <into>/<item name>.txt, named in the answer
      if (!text) job.warn("the file is empty");
    },
  });
});
```
<!-- test: fs.writeFileSync(path.join(folder, "a.txt"), "hi"); fs.mkdirSync(path.join(folder, "out")); const r = await call("import-upper", "import", { importer: "upper", file: path.join(folder, "a.txt"), format: "txt", into: path.join(folder, "out"), item: { name: "a" } }); assert.deepEqual(r, { assets: [{ path: "a.txt", type: "text", main: true }], warnings: [] }); assert.equal(fs.readFileSync(path.join(folder, "out", "a.txt"), "utf8"), "HI"); assert.equal((await call("import-upper", "probe", { importer: "upper", file: path.join(folder, "a.txt"), format: "txt" })).ok, true); -->

`job` (an `assets.ImportJob`) carries the call: `job.file`, `job.format`, `job.into`, `job.target` (the project
folder `into` stands for), `job.options` / `job.option(name, fallback)`, `job.item`, `job.name`, `job.source`,
`job.siblings` / `job.sibling({ format, role })` (the item's sidecar files), `job.deps` / `job.dep({ id, name, type })`
(what its dependencies became: `dep.asset("texture")` is the imported file's project path, `dep.raw()` the fetched
raw file). It builds the answer: `job.write(name, data, { type, main })`; `job.path(name, { type, main })` for a
converter that writes the file itself (the path is removed if the job is cancelled); `job.asset(path, type, main?)`
to name a file written some other way; `job.warn(text)`; `job.targetPath("wood.png")` for a produced file that
names another one. A name that starts with a dot is an extension: `".png"` is `<item name>.png`. Long work is the
same as for a source: `job.progress(...)`, `job.check()`; a missing raw file answers `not-found` before your code
runs. A class works too: `class Upper extends assets.Importer { id = "upper"; ... import(job) { ... } }`, then
`plugin.importer(Upper)`.

The declaration:

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

## Tests

`npm test` in this folder (`node --test tests/sdk.test.ts`): the builders, every editor wrapper's wire shape, a
source and an importer through the helper (jobs, cancel, errors), and every `ts` / `tsx` block of this file (they
are type-checked with `tsc` and the plugins among them are loaded, rendered and called, so they cannot rot).
`npm run check` type-checks the SDK. The host's own test: `python3 hosts/python/tests/driver.py --eco node`.

## Packages from npm

The normal way, per plugin: `package.json`, `package-lock.json`, `npm install <package>` to add one,
`npm ci` to install exactly what is locked (`npm ci --omit=dev` when only the runtime packages are wanted: the SDK
link is a dev dependency, the host supplies the SDK itself). Plugins resolve packages from their own `node_modules`.
After moving a plugin folder, point the SDK link at the new relative path once:
`npm install --save-dev <relative path to editor-rs/sdk/node>`.

## Types

`npm run check` in this folder type-checks the SDK (`tsc`, no output). In a plugin, a `tsconfig.json` like
`hosts/node/demo/hello-node/tsconfig.json` (`allowImportingTsExtensions`, `erasableSyntaxOnly`,
`verbatimModuleSyntax`, `noEmit`) checks the plugin against the SDK. Write TypeScript that Node can run by removing
the types: no enums, no parameter properties, no namespaces with values; import your own modules with their `.ts`
extension.

## Hot reload

The editor calls save state, reload, restore state. The host starts a fresh thread for the plugin with the new
code (a fresh module graph: your files and your packages) and swaps it in when it loaded; if the import or your
setup function throws, the old thread keeps answering and the editor shows the error.
