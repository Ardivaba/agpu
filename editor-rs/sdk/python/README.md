# agpu (Python): write A&GPU editor plugins in Python

The SDK a Python editor plugin imports. Python 3.9 or newer, standard library only. The editor's Python host
(`hosts/python/host.py`) loads every plugin of a project into one process and puts this package on the path, so a
plugin needs nothing installed to `import agpu`. To get completion and type checking in your own tools:
`pip install -e editor-rs/sdk/python` (distribution name `agpu-editor`, typed, `py.typed` included).

## A complete plugin

`<project>/Editor/python/notes/plugin.json`:

```json
{ "id": "notes", "name": "Notes", "version": "0.1.0", "entry": "main.py",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Notes", "dock": "left" }],
  "commands": [{ "id": "notes.clear", "title": "Notes: Clear" }],
  "provides": [{ "service": "notes", "methods": ["add"] }] }
```

`<project>/Editor/python/notes/main.py`:

```python
import agpu
from agpu import ui

plugin = agpu.plugin()                       # id, manifest and folder come from plugin.json
editor = plugin.editor
state = plugin.state(notes=[], draft="")     # saved before a hot reload, restored after it


@plugin.view("main")
def main():
    with ui.column(gap=6) as root:           # nodes made inside the block become its children
        ui.text("Notes", style="title")
        with ui.row(gap=6):
            ui.field("draft", state.draft, label="New note")
            ui.button("add", "Add")
        ui.list("notes", state.notes)
        ui.text("%d entities in the scene" % len(editor.scene.entities()), style="dim")
    return root


@plugin.on("draft")                          # events of the node with id "draft"; the value if you take an argument
def draft(value):
    state.draft = value


@plugin.on("add")
def add():
    state.notes = state.notes + [state.draft]
    state.draft = ""


@plugin.command("notes.clear")
def clear():
    state.notes = []                         # assigning to the state re-renders the views


@plugin.service("notes")                     # other plugins, in any language: call("notes", "add", {"text": "hi"})
class Notes:
    def add(self, text):
        state.notes = state.notes + [text]
        return {"count": len(state.notes)}


@plugin.subscribe("scene.changed")
def scene_changed():
    editor.invalidate("main")
```

## The surface (the same names in every A&GPU SDK)

SDK 0.2.0: bus protocol v0 and its v0.1 additions (CONTRACT.md). `host.init` reports the version.

| | |
|---|---|
| `agpu.plugin()` | the plugin object of this file |
| `plugin.state(count=0)` | the saved state: attributes; assigning one marks the views for a re-render. For anything else: `@plugin.save_state` (return any JSON value) and `@plugin.restore_state` |
| `@plugin.view(id)` | a function returning the view's tree |
| `@plugin.on(node_id, kind=None)` | an event handler; takes the value (bool, string, number, index) or nothing |
| `@plugin.command(id)` | a command |
| `@plugin.service(name)` | on a class (its public methods), a function, or `plugin.service(name, {"method": fn})`. A method written `def shout(text)` receives the members of the params object as keyword arguments; `def shout(params)` receives the object |
| `@plugin.subscribe(topic)` | an editor topic (`agpu.SCENE_CHANGED`, `SELECTION_CHANGED`, `SCENE_SAVED`, `ASSETS_CHANGED`), or a plugin topic (contains a `/`; `agpu.ASSETS_PROGRESS` is the registry's) |
| `plugin.project`, `plugin.project_path("Assets", "a.png")`, `plugin.cache_dir` | the open project's folder; a project-relative path made absolute; a folder of the plugin's own (`<project>/.sgpu/plugins/<plugin id>/`, made on first use) |
| `plugin.id`, `plugin.library`, `plugin.local_id` | the id on the bus; a library's plugin is `<library>/<plugin.json id>`: `library` is the part before the `/` (None for a project's own plugin), `local_id` the part after |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text)`, `ui.field(id, value, label=)`, `ui.list(id, items, selected=)`, `ui.text(text, style=)`. Children as arguments or with a `with` block. Inline handlers: `on_click=`, `on_change=`, `on_select=`, `on_submit=`, `on_toggle=`. `ui.node(t, **props)` for vocabulary newer than the SDK |
| `ui.section badge vector color picker value spacer` (v0.1) | `ui.section(id, title, *children, open=, header=[nodes])`, `ui.badge(text, color=)`, `ui.vector(id, value, label=, labels=, step=, min=, max=, mixed=)`, `ui.color(id, value, label=)`, `ui.picker(id, text, options, label=, search=, placeholder=, wide=)` with `ui.option(value, text=, detail=, badge=, color=)`, `ui.value(label, text, style=, badge=, color=)`, `ui.spacer()` |
| v0.1 props of the v0 nodes | `ui.number(..., slider=, integer=, mixed=)`, `ui.toggle(..., mixed=)`, `ui.field(..., placeholder=)`, `ui.button(..., style="ghost" / "danger")`, `ui.list(id, [ui.item(text, detail=, badge=, color=, badges=)], selected=[indices], multi=True)` |
| `editor.log.info / warn / error(text)` | the editor's console (`print` goes to the host's log) |
| `editor.scene.entities()`, `.get(entity)`, `.set(entity, name=, position=, component=, field=, value=, ordinal=)` | needs `scene.read` / `scene.write` in plugin.json |
| `editor.scene.components(entity)`, `.component_types()`, `.add_component(entity, type, values=, index=)`, `.remove_component(entity, component, ordinal=)`, `.set_component(entity, component, field, value, ordinal=)` / `(entity, component, values={...})`, `.move_component(entity, index, to)` | v0.1. `component` is the index in the entity's list (an int) or the type (a string, with `ordinal` = which instance of that type). Every edit is one undo step and stays unsaved until a save |
| `editor.scene.create_entity(name=, mesh=, material=, position=, rotation=, scale=, components=)`, `.delete_entity(id or [ids])`, `.duplicate_entity(id)`, `.save()`, `.is_dirty()` | v0.1; `create_entity` and `duplicate_entity` return the new id, `save()` `{"saved", "path"}`, `is_dirty()` `{"dirty", "unsavedEdits", "readOnly"}` |
| `editor.selection.get()`, `.set([ids])` | |
| `editor.assets.list(type=, folder=, query=, limit=, hidden=)`, `.get(path)` | v0.1, needs `assets.read`: the project's files as the asset browser sees them |
| `editor.call(service, method, params)` | a service of another plugin; also `editor.call("echo-lua", "shout", text="hi")` |
| `editor.call_job(service, method, params, job=)` | the same for a method that may answer `{pending, job}` (another plugin's `fetch` or `import`): polls until done, passes progress on to `job`, forwards a cancel |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)` | |
| `editor.commands.run(id, *arguments)` | a plugin's command, or one of the editor's own with arguments: `run("component.set", 2, "Spinner", "Speed", 480)` |
| `editor.request(method, **params)` | any editor method by name, for methods newer than the SDK |
| `@plugin.source`, `@plugin.importer`, `agpu.assets` | an asset source or an importer: see below |
| `agpu.BusError` | raised by every editor call that fails; `.code` (`not-found`, `denied`, `timeout`, ...) and `.message` |

Calls to the editor wait for the answer. The host runs each request on its own thread and one piece of a plugin's
code at a time; while your code waits for the editor, other calls into your plugin run (so a service of yours can
be called by the plugin you are calling). Do not call the editor at import time: register things, call later.

## The v0.1 scene methods and nodes: a components panel

```python
import agpu
from agpu import ui

plugin = agpu.plugin()
editor = plugin.editor
RUNS = {"GPU": "green", "CPU": "blue", "Mixed": "purple"}


@plugin.view("components")
def components():
    selected = editor.selection.get()
    with ui.column(gap=6) as root:
        dirty = editor.scene.is_dirty()
        with ui.row(gap=6):
            ui.text("Components", style="title")
            ui.spacer()
            ui.badge("%d unsaved" % dirty["unsavedEdits"], "yellow") if dirty["dirty"] else ui.badge("saved", "green")
            ui.button("save", "Save", style="ghost", on_click=editor.scene.save)
        if not selected:
            ui.value("Entity", "none selected", style="dim")
            return root
        entity = selected[0]
        for c in editor.scene.components(entity):
            index = c["index"]
            with ui.section("c%d" % index, c["title"], header=[
                    ui.badge(c["runs"], RUNS.get(c["runs"], "gray")),
                    ui.toggle("c%d.enabled" % index, "", c["enabled"],
                              on_change=lambda on, i=index: editor.scene.set_component(entity, i, "enabled", on))]):
                for field, value in c["values"].items():
                    change = lambda v, i=index, f=field: editor.scene.set_component(entity, i, f, v)
                    if isinstance(value, (int, float)) and not isinstance(value, bool):
                        ui.number("c%d.%s" % (index, field), value, label=field, on_change=change)
                    elif isinstance(value, list):
                        ui.vector("c%d.%s" % (index, field), value, label=field, on_change=change)
                    else:
                        ui.value(field, value)
                ui.button("c%d.remove" % index, "Remove", style="danger",
                          on_click=lambda i=index: editor.scene.remove_component(entity, i))
        ui.picker("add", "Add component",
                  [ui.option(t["type"], t["title"], detail=t["category"], badge=t["runs"]) for t in editor.scene.component_types()],
                  on_change=lambda type: editor.scene.add_component(entity, type))
    return root


@plugin.subscribe(agpu.SCENE_CHANGED)
@plugin.subscribe(agpu.SELECTION_CHANGED)
@plugin.subscribe(agpu.SCENE_SAVED)
def changed():
    editor.invalidate("components")
```
<!-- test: plugin._handle("plugin.event", {"view": "components", "id": "c0.Speed", "kind": "change", "value": 9}); assert plugin._transport.sent[-1] == ("scene.setComponent", {"entity": 1, "index": 0, "field": "Speed", "value": 9, "plugin": plugin.id}), plugin._transport.sent[-1] -->

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/python/demo/hello-python`
has this view beside its `main` one.

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Subclass `agpu.assets.Source`, say what the items are and how to get one:

```python
import os
import shutil

import agpu
from agpu import assets

plugin = agpu.plugin()


@plugin.source
class Notes(assets.Source):
    kind = "notes"                                   # unique among running plugins
    title = "Folder of notes"
    locations = ["folder"]                           # what a location is: "folder", "file:.zip", "url"

    def open(self, session):                         # optional: check the location, say what it is
        if not os.path.isdir(session.location):
            raise agpu.BusError("unavailable", "%s is not a folder" % session.location)
        session.license = assets.CC0                 # or assets.license("CC-BY-4.0", attribution="...")

    def items(self, session):                        # every item; the id must be stable across opens and machines
        for name in sorted(os.listdir(session.location)):
            if name.endswith(".txt"):
                yield assets.item(name, size=os.path.getsize(os.path.join(session.location, name)), thumbnail=False)

    def fetch_item(self, session, item, into, job):  # write the raw file under `into`, return its path
        return shutil.copy(os.path.join(session.location, item["id"]), into)
```
<!-- test: s = plugin._services["source-notes"]; open(os.path.join(folder, "a.txt"), "w").write("hi"); os.mkdir(os.path.join(folder, "c")); os.mkdir(os.path.join(folder, "out")); h = s["open"]({"kind": "notes", "location": folder, "options": {}, "cache": os.path.join(folder, "c")})["handle"]; assert [i["id"] for i in s["list"]({"handle": h, "path": ""})["items"]] == ["a.txt"]; assert s["fetch"]({"handle": h, "ids": ["a.txt"], "into": os.path.join(folder, "out")}) == {"files": [{"id": "a.txt", "path": "a.txt", "format": "txt", "role": "main"}]} -->

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a host restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' `path`s (`assets.item("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); override
  `describe(session, item)` to add `metadata`, `files` or a complete `dependsOn`, `thumbnail(session, item, size,
  into)` to write a PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`fetch_item` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: `agpu.BusError(code, message)` goes out as it is; a `FileNotFoundError` in `open` is `unavailable`;
  a missing member of the params is `bad-params`;
- **long work**: every call runs on a thread of its own. One that takes more than 1.5 s answers
  `{pending: true, job}` and is polled; `job.progress(done, total, message)` reports, `job.check()` raises once
  the job was cancelled, files named with `job.wrote(path)` are removed on a cancel. In `open`, the job is
  `session.job`.

A source with an index of its own (thousands of items, a website) overrides `list(session, path, query, types)`
(return `(items, folders)` unpaged, the SDK pages; `assets.browse(items, path, query, types)` is the default) and
`item(session, id)`; one that must see a whole batch at once (one pass over an archive, one download queue)
overrides `fetch(session, items, into, job)` and returns `[{"id", "path", "format"?, "role"?}]`. Keep per-mount
files in `session.cache` (`session.cache_file("index.json")`): that folder survives sessions.

plugin.json must list what the code offers. The host prints the exact entries that are missing when the plugin
loads; `python3 -m agpu manifest <plugin folder>` prints them all and `--write` puts them into plugin.json
(run it with `sdk/python` on `PYTHONPATH`, and with the plugin's packages importable):

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>` (the `conformance` member names a small fixture shipped with
the plugin; set it in the class as `conformance = {"location": "fixture"}` to have it generated too).

## Write an importer

An importer turns one foreign format into files the engine reads:

```python
import agpu
from agpu import assets

plugin = agpu.plugin()


@plugin.importer
class Upper(assets.Importer):
    id = "upper"                    # its full name is "<plugin id>/upper"
    title = "Upper-case text"
    formats = ["txt"]               # the formats it takes (file extensions, or "<family>.<ext>")
    produces = "text"               # the main asset type
    version = "1"                   # change it and assets imported with the old one are offered for re-import

    def probe(self, file, format):  # optional and cheap: is this a file for me?
        with open(file, "rb") as raw:
            return b"\0" not in raw.read(512)

    def import_file(self, job):
        with open(job.file, encoding="utf-8") as raw:
            text = raw.read()
        job.write(".txt", text.upper(), type="text", main=True)     # <into>/<item name>.txt, named in the answer
        if not text:
            job.warn("the file is empty")
```
<!-- test: s = plugin._services["import-upper"]; open(os.path.join(folder, "a.txt"), "w").write("hi"); os.mkdir(os.path.join(folder, "out")); r = s["import"]({"importer": "upper", "file": os.path.join(folder, "a.txt"), "format": "txt", "into": os.path.join(folder, "out"), "item": {"name": "a"}}); assert r == {"assets": [{"path": "a.txt", "type": "text", "main": True}], "warnings": []}, r; assert s["probe"]({"importer": "upper", "file": os.path.join(folder, "a.txt"), "format": "txt"})["ok"] -->

`job` (an `assets.ImportJob`) carries the call: `job.file`, `job.format`, `job.into`, `job.target` (the project
folder `into` stands for), `job.options` / `job.option(name, default)`, `job.item`, `job.name`, `job.source`,
`job.siblings` / `job.sibling(format=)` (the item's sidecar files), `job.deps` / `job.dep(id=, name=, type=)` (what
its dependencies became: `dep.asset("texture")` is the imported file's project path, `dep.raw()` the fetched raw
file). It builds the answer: `job.write(name, data, type=, main=)`; `job.path(name, type=, main=)` for a converter
that writes the file itself (the path is removed if the job is cancelled); `job.asset(path, type, main=)` to name
a file written some other way; `job.warn(text)`; `job.target_path("wood.png")` for a produced file that names
another one. A name that starts with a dot is an extension: `".png"` is `<item name>.png`. Long work is the same as
for a source: `job.progress(...)`, `job.check()`; a missing raw file answers `not-found` before your code runs.

Several importers may share one service (`service = "import-common"` on each), and plain methods can be added to
it for other plugins: `plugin.service("import-common", {"assemble": fn})`. The declaration:

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

A working one with a PyPI package: `examples/sources-in-seven/Editor/python/toml-importer`.

## Tests

`python3 sdk/python/tests/test_sdk.py`: the builders, every editor wrapper's wire shape, a source and an importer
through the helper (jobs, cancel, errors), and every `python` block of this file (they are run, so they cannot rot).

## Packages from PyPI

One virtual environment per project, `<project>/Editor/python/.venv`. A plugin states what it needs in its
`pyproject.toml` and pins it in `requirements.lock`:

```toml
[project]
name = "notes"
version = "0.1.0"
requires-python = ">=3.9"
dependencies = ["humanize==4.9.0"]
```

```
python3 editor-rs/hosts/python/deps.py lock <project>/Editor/python/notes     # resolve, write requirements.lock
python3 editor-rs/hosts/python/deps.py sync <project>/Editor/python           # install every plugin's lock
```

The host adds the environment's site-packages to its path when it starts (it looks for `.venv` in the plugin's
folder and in the folder that holds the plugins), so the plugin just imports what it pinned. After changing
dependencies: `lock`, `sync`, restart the host.

## Hot reload

The editor calls save state, reload, restore state. The host runs the entry file again as a fresh module, together
with the modules imported from the plugin's own folder. If the new code raises while loading (a syntax error, a
failing import) the old plugin keeps answering and the editor shows the error. Import the plugin's own modules at
the top of the file (they are private to the plugin: two plugins may each have a `utils.py`).
