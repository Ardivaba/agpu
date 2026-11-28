# @agpu/editor: write A&GPU editor plugins in TypeScript or JavaScript

The npm package a Node editor plugin imports. Node 22.18 or newer (24 recommended). It is TypeScript source with
erasable syntax only, so Node runs it as it is and `tsc` reads the same files for types: there is no build step,
for the SDK or for plugins. The editor's Node host (`hosts/node`) gives each plugin its own thread and always
resolves `@agpu/editor` to the SDK that ships with the host; the dependency in your `package.json` is what gives
your editor and `tsc` the types.

## A complete plugin

`<project>/Editor/node/notes/plugin.json`:

```json
{ "id": "notes", "name": "Notes", "version": "0.1.0", "entry": "main.ts",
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

| | |
|---|---|
| `export default definePlugin((plugin) => { ... })` | the entry file's default export; the function may be async |
| `plugin.state({ count: 0 })` | the saved state; assigning a member marks the views for a re-render. For anything else: `plugin.saveState(() => json)` and `plugin.restoreState((json) => { ... })` |
| `plugin.view(id, render)` | `render(editor)` returns a tree or a promise of one |
| `plugin.on(nodeId, handler, kind?)` | an event handler by node id; inline handlers on nodes (`onClick`, `onChange`, `onSelect`, `onSubmit`) do the same |
| `plugin.command(id, run)` | |
| `plugin.service(name, { method: (params) => result })` | results may be promises |
| `plugin.subscribe(topic, handler)` | `scene.changed`, `selection.changed`, or a plugin topic (contains a `/`) |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text, onClick?)`, `ui.field(id, value, { label, onChange, onSubmit })`, `ui.list(id, items, selected \| { selected, onSelect })`, `ui.text(text, style?)`; containers take an optional props object first. `ui.node(t, props, ...children)` for vocabulary newer than the SDK |
| `editor.log.info / warn / error(...)` | the editor's console (`console.log` goes to the host's log) |
| `await editor.scene.entities()`, `.get(entity)`, `.set(entity, { name, position, component, field, value })` | needs `scene.read` / `scene.write` in plugin.json |
| `await editor.selection.get()`, `.set([ids])` | |
| `await editor.call<R>(service, method, params)` | a service of another plugin |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view?)`, `editor.commands.run(id)` | |
| `BusError` | what a failed editor call rejects with; `.code` (`not-found`, `denied`, `timeout`, ...) and `.message` |

Every editor call is a promise. Handlers may be async; while one awaits, other calls into the plugin run.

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
