# agpu (Lua): write A&GPU editor plugins in Lua

The module a Lua editor plugin requires. Lua 5.4 or newer (developed on 5.5.1), pure Lua. The editor's Lua host
(`hosts/lua/host.lua`) loads every plugin of a project into one process and puts this module on the path, so a
plugin needs nothing installed to `require("agpu")`. As a rock: `luarocks make agpu-editor-0.2-1.rockspec`. Version 0.2.0.

## A complete plugin

`<project>/Editor/lua/notes/plugin.json`:

```json
{ "id": "notes", "name": "Notes", "version": "0.1.0", "entry": "main.lua",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Notes", "dock": "left" }],
  "commands": [{ "id": "notes.clear", "title": "Notes: Clear" }],
  "provides": [{ "service": "notes", "methods": ["add"] }] }
```

`<project>/Editor/lua/notes/main.lua`:

```lua
local agpu = require("agpu")
local ui = agpu.ui
local inspect = require("inspect")              -- a rock, see "Rocks" below

local plugin = agpu.plugin()                    -- id, manifest and folder come from plugin.json
local editor = plugin.editor
local state = plugin.state { notes = {}, draft = "" }      -- saved before a hot reload, restored after it

plugin.view("main", function()
  return ui.column { gap = 6,                   -- one table: named props and, in order, the children
    ui.text("Notes", "title"),
    ui.row { gap = 6,
      ui.field("draft", state.draft, { label = "New note", on_change = function(value) state.draft = value end }),
      ui.button("add", "Add", function()
        local notes = { table.unpack(state.notes) }
        notes[#notes + 1] = state.draft
        state.notes, state.draft = notes, ""
      end),
    },
    ui.list("notes", state.notes),
    #state.notes > 0 and ui.text(inspect(state.notes), "mono"),      -- false is skipped
    ui.text(#editor.scene.entities() .. " entities in the scene", "dim"),
  }
end)

plugin.command("notes.clear", function() state.notes = {} end)      -- assigning to the state re-renders the views

plugin.service("notes", {                       -- other plugins, in any language: call("notes", "add", { text = "hi" })
  add = function(params)
    local notes = { table.unpack(state.notes) }
    notes[#notes + 1] = params.text
    state.notes = notes
    return { count = #notes }
  end,
})

plugin.subscribe("scene.changed", function() editor.invalidate("main") end)

return plugin
```

Everything is called with a dot: `plugin.view(...)`, `editor.scene.entities()`, `ui.text(...)`. No colons.

## The surface (the same names in every A&GPU SDK)

SDK 0.2.0: bus protocol v0 and its v0.1 additions (CONTRACT.md); `host.init` reports the version.

| | |
|---|---|
| `agpu.plugin()` | the plugin object of this file |
| `plugin.state { count = 0 }` | the saved state; assigning a member marks the views for a re-render (replace a table member, do not change it in place). For anything else: `plugin.save_state(function() return json end)` and `plugin.restore_state(function(json) ... end)` |
| `plugin.view(id, render)` | a function returning the view's tree |
| `plugin.on(node_id, handler, kind)` | an event handler by node id; `kind` optional. Inline handlers on nodes (`on_click`, `on_change`, `on_select`, `on_submit`, `on_toggle`) do the same, also inside a section's `header` |
| `plugin.command(id, run)` | |
| `plugin.service(name, { method = function(params) return result end })` | |
| `plugin.subscribe(topic, handler)` | an editor topic (`agpu.SCENE_CHANGED`, `SELECTION_CHANGED`, `SCENE_SAVED`, `ASSETS_CHANGED`), or a plugin topic (contains a `/`; `agpu.ASSETS_PROGRESS` is the registry's) |
| `plugin.id`, `plugin.library`, `plugin.local_id`, `plugin.project`, `plugin.project_path("Assets", "a.png")`, `plugin.cache_dir()` | the id on the bus (a library's plugin: `<library>/<plugin.json id>`), the library (nil for the project's own), the id as plugin.json says it, the project's folder, a project-relative path made absolute, a folder of the plugin's own (`<project>/.sgpu/plugins/<plugin id>/`, made on first use) |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text, on_click)`, `ui.field(id, value, { label =, on_change =, on_submit = })`, `ui.list(id, items, selected or { selected =, on_select = })`, `ui.text(text, style)`. Containers take one table (props and children) or the children as arguments. `ui.node(t, props, ...)` for vocabulary newer than the SDK |
| v0.1 nodes | `ui.section(id, title, { open =, header = { nodes }, on_toggle =, children... })`, `ui.badge(text, color)`, `ui.vector(id, { x, y, z }, { label =, labels =, step =, min =, max =, mixed =, on_change = })`, `ui.color(id, { r, g, b }, { label =, on_change = })`, `ui.picker(id, text, options, { label =, search =, placeholder =, wide =, on_change = })` with `ui.option(value, text, { detail =, badge =, color = })`, `ui.value(label, text, { style =, badge =, color = })`, `ui.spacer()`; `ui.indexed("c3.Speed", "c")` for ids made at run time |
| v0.1 props of the v0 nodes | in the options table: `number` `slider =`, `integer =`, `mixed =`; `slider` `width =` (points, v0.2); `toggle` `mixed =`; `field` `placeholder =`; `button` `style = "ghost" / "danger"`; `ui.list(id, { ui.item(text, { detail =, badge =, color =, badges = }) }, { selected = { indices }, multi = true })` |
| `editor.log.info / warn / error(...)` | the editor's console (`print` goes to the host's log) |
| `editor.scene.entities()`, `.get(entity)`, `.set(entity, { name =, position =, component =, ordinal =, field =, value = })` | needs `scene.read` / `scene.write` in plugin.json |
| `editor.scene.components(entity)`, `.component_types()`, `.add_component(entity, type, values, index)`, `.remove_component(entity, component, ordinal)`, `.set_component(entity, component, field, value, ordinal)` / `(entity, component, { field = value })`, `.move_component(entity, index, to)` | v0.1. `component` is the index in the entity's list (a number, 0-based as on the wire) or the type (a string, with `ordinal`). Every edit is one undo step and stays unsaved until a save |
| `editor.scene.create_entity { name =, mesh =, material =, position =, rotation =, scale =, components = }`, `.delete_entity(id or { ids })`, `.duplicate_entity(id)`, `.save()`, `.is_dirty()` | v0.1; `create_entity` and `duplicate_entity` return the new id, `save()` `{ saved, path }`, `is_dirty()` `{ dirty, unsavedEdits, readOnly }` |
| `editor.selection.get()`, `.set({ ids })` | |
| `editor.assets.list { type =, folder =, query =, limit =, hidden = }`, `.get(path)` | v0.1, needs `assets.read`: the project's files as the asset browser sees them |
| `editor.call(service, method, params)` | a service of another plugin: `editor.call("echo-dotnet", "shout", { text = "hi" }).text` |
| `editor.call_job(service, method, params, job)` | the same for a method that may answer `{ pending, job }`: polls until done, passes progress on to `job`, forwards a cancel |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)` | |
| `editor.commands.run(id, ...)` | a plugin's command, or one of the editor's own with arguments: `run("component.set", 2, "Spinner", "Speed", 480)` |
| `editor.request(method, params)` | any editor method by name, for methods newer than the SDK |
| `plugin.source { ... }`, `plugin.importer { ... }`, `agpu.assets` | an asset source or an importer: see below |
| `agpu.BusError(code, message)` | what a failed editor call raises: catch with `pcall`, look at `err.code` (`not-found`, `denied`, `cancelled`, ...) and `err.message`; `agpu.is_bus_error(err)` |
| `agpu.array(t)`, `agpu.null` | a table sent as a JSON array even when empty; JSON null (a member that must be there with no value) |

Two things Lua needs said:

- **Indices on the wire start at 0.** A list's `selected` and the value of its `select` event are 0-based, as in
  every other language: `entities[index + 1]`.
- **An empty table is sent as `{}`.** Where the other side expects a list that may be empty, mark it:
  `agpu.array(t)`. The builders and `editor.selection.set` do this for what they send; a service returning a list
  should too.

Calls to the editor wait for the answer: the handler's coroutine yields and the host serves other messages
meanwhile (so a service of yours can be called by the plugin you are calling). Call the editor from the handlers
the host runs, not from coroutines you create yourself.

## The v0.1 scene methods and nodes: a components panel

```lua
local agpu = require("agpu")
local ui = agpu.ui

local plugin = agpu.plugin()
local editor = plugin.editor
local RUNS = { GPU = "green", CPU = "blue", Mixed = "purple" }

plugin.view("components", function()
  local scene = editor.scene
  local dirty, selected = scene.is_dirty(), editor.selection.get()
  local rows = { ui.row { gap = 6,
    ui.text("Components", "title"),
    ui.spacer(),
    dirty.dirty and ui.badge(dirty.unsavedEdits .. " unsaved", "yellow") or ui.badge("saved", "green"),
    ui.button("save", "Save", { style = "ghost", on_click = function() scene.save() end }),
  } }
  if #selected == 0 then
    rows[#rows + 1] = ui.value("Entity", "none selected", { style = "dim" })
    return ui.column { gap = 6, rows }
  end
  local entity = selected[1]
  for _, c in ipairs(scene.components(entity)) do
    local body = { header = {
      ui.badge(c.runs, RUNS[c.runs] or "gray"),
      ui.toggle("c" .. c.index .. ".enabled", "", c.enabled, function(on) scene.set_component(entity, c.index, "enabled", on) end),
    } }
    for field, value in pairs(c.values) do
      if type(value) == "number" then
        body[#body + 1] = ui.number("c" .. c.index .. "." .. field, value,
          { label = field, on_change = function(v) scene.set_component(entity, c.index, field, v) end })
      end
    end
    body[#body + 1] = ui.button("c" .. c.index .. ".remove", "Remove",
      { style = "danger", on_click = function() scene.remove_component(entity, c.index) end })
    rows[#rows + 1] = ui.section("c" .. c.index, c.title, body)
  end
  local options = {}
  for i, t in ipairs(scene.component_types()) do options[i] = ui.option(t.type, t.title, { detail = t.category, badge = t.runs }) end
  rows[#rows + 1] = ui.picker("add", "Add component", options,
    { on_change = function(type_name) scene.add_component(entity, type_name) end })
  return ui.column { gap = 6, rows }
end)

for _, topic in ipairs({ agpu.SCENE_CHANGED, agpu.SELECTION_CHANGED, agpu.SCENE_SAVED }) do
  plugin.subscribe(topic, function() editor.invalidate("components") end)
end

return plugin
```
<!-- test: plugin._handle("plugin.event", { view = "components", id = "c0.Speed", kind = "change", value = 9 }); same(wire.last("scene.setComponent"), { plugin = plugin.id, entity = 1, index = 0, field = "Speed", value = 9 }, "the number"); plugin._handle("plugin.event", { view = "components", id = "add", kind = "change", value = "Spinner" }); same(wire.last("scene.addComponent"), { plugin = plugin.id, entity = 1, type = "Spinner" }, "the picker"); plugin._handle("plugin.event", { view = "components", id = "c0.enabled", kind = "change", value = false }); check(wire.last("scene.setComponent").field == "enabled", "the header's toggle") -->

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/lua/demo/hello-lua` has this
view beside its `main` one (a toggle, number, vector / colour or field per value).

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). Give `plugin.source` a table that says what the items are and how to get one:

```lua
local agpu = require("agpu")
local assets = agpu.assets

local plugin = agpu.plugin()

plugin.source {
  kind = "notes",                                  -- unique among running plugins
  title = "Folder of notes",
  locations = { "folder" },                        -- what a location is: "folder", "file:.zip", "url"
  open = function(session)                         -- optional: check the location, say what it is
    if not assets.is_dir(session.location) then error(agpu.BusError("unavailable", session.location .. " is not a folder"), 0) end
    session.license = assets.CC0                   -- or assets.license("CC-BY-4.0", { attribution = "..." })
  end,
  items = function(session)                        -- every item; the id must be stable across opens and machines
    local items = {}
    for name in io.popen("ls '" .. session.location .. "'"):lines() do
      if name:match("%.txt$") then items[#items + 1] = assets.item(name, { thumbnail = false }) end
    end
    return items
  end,
  fetch_item = function(session, item, into, job)  -- write the raw file under `into`, return its path
    local data = assert(io.open(session.location .. "/" .. item.id, "rb")):read("a")
    local out = assert(io.open(job.wrote(into .. "/" .. item.id), "wb"))
    out:write(data)
    out:close()
    return into .. "/" .. item.id
  end,
}

return plugin
```
<!-- test: write(folder .. "/a.txt", "hi"); assets.mkdirs(folder .. "/c"); local s = function(m, p) return plugin._handle("plugin.call", { service = "source-notes", method = m, params = p }) end; local h = s("open", { kind = "notes", location = folder, options = {}, cache = folder .. "/c" }).handle; check(s("list", { handle = h, path = "" }).items[1].id == "a.txt", "the source lists"); same(s("fetch", { handle = h, ids = { "a.txt" }, into = folder .. "/out" }), { files = { { id = "a.txt", path = "a.txt", format = "txt", role = "main" } } }, "the source fetches") -->

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a host restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' paths (`assets.item("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); give
  `describe(session, item)` to add `metadata`, `files` or a complete `dependsOn`, `thumbnail(session, item, size,
  into)` to write a PNG or JPEG under `into` and return its path;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`fetch_item` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: `error(agpu.BusError(code, message), 0)` goes out as it is; an error that says "No such file or
  directory" is `unavailable` in `open`, `not-found` elsewhere; a missing member of the params is `bad-params`;
- **long work**: every call runs as a job, a coroutine of the SDK's. `job.progress(done, total, message)` reports and
  gives the turn back; once the job has worked 1.5 s of its own time (`assets.quick(plugin, seconds)`) the call
  answers `{ pending = true, job }`, and every `poll` resumes it for a while. `job.check()` raises `cancelled` once
  the job was cancelled (`job.pause()` gives the turn back and checks), files named with `job.wrote(path)` are
  removed on a cancel. A job cannot call the editor (only the host's coroutines can): do that before or after.

A source with an index of its own gives `list(session, path, query, types)` (return items and folders unpaged, the
SDK pages; `assets.browse(items, path, query, types)` is the default) and `item(session, id)`; one that must see a
whole batch at once gives `fetch(session, items, into, job)` and returns `{ { id, path, format, role } }`. Keep
per-mount files in `session.cache` (`session.cache_file("index.json")`): that folder survives sessions; anything
else for one mount goes on the session itself (`session.index = ...`). Plain Lua has no directory listing:
`io.popen("ls ...")` as above, or the `luafilesystem` rock.

plugin.json must list what the code offers; the host prints the exact entries that are missing when the plugin
loads (`agpu.assets.declarations(plugin)` returns them all):

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>`. A working one: `examples/sources-in-seven/Editor/lua/swatches`
(the colours of a GIMP palette as texture items, written as PNGs in plain Lua).

## Write an importer

An importer turns one foreign format into files the engine reads:

```lua
local agpu = require("agpu")

local plugin = agpu.plugin()

plugin.importer {
  id = "upper",                      -- its full name is "<plugin id>/upper"
  title = "Upper-case text",
  formats = { "txt" },               -- the formats it takes (file extensions, or "<family>.<ext>")
  produces = "text",                 -- the main asset type
  version = "1",                     -- change it and assets imported with the old one are offered for re-import
  probe = function(file, format)     -- optional and cheap: is this a file for me?
    local head = assert(io.open(file, "rb")):read(512) or ""
    return not head:find("\0", 1, true)
  end,
  import = function(job)
    local text = assert(io.open(job.file, "rb")):read("a")
    job.write(".txt", text:upper(), "text", true)   -- <into>/<item name>.txt, named in the answer
    if text == "" then job.warn("the file is empty") end
  end,
}

return plugin
```
<!-- test: write(folder .. "/a.txt", "hi"); local call = function(m, p) return plugin._handle("plugin.call", { service = "import-upper", method = m, params = p }) end; same(call("import", { importer = "upper", file = folder .. "/a.txt", format = "txt", into = folder .. "/out", item = { name = "a" } }), { assets = { { path = "a.txt", type = "text", main = true } }, warnings = {} }, "the importer imports"); check(read(folder .. "/out/a.txt") == "HI", "what it wrote"); check(call("probe", { importer = "upper", file = folder .. "/a.txt", format = "txt" }).ok == true, "the importer probes") -->

`job` carries the call: `job.file`, `job.format`, `job.into`, `job.target` (the project folder `into` stands for),
`job.options` / `job.option(name, default)`, `job.item`, `job.name`, `job.source`, `job.siblings` /
`job.sibling(format, role)` (the item's sidecar files), `job.deps` / `job.dep(id, name, type)` (what its
dependencies became: `dep.asset("texture")` is the imported file's project path, `dep.raw()` the fetched raw file).
It builds the answer: `job.write(name, data, type, main)`; `job.path(name, type, main)` for a converter that writes
the file itself (removed if the job is cancelled); `job.asset(path, type, main)` to name a file written some other
way; `job.warn(text)`; `job.target_path("wood.png")` for a produced file that names another one. A name that starts
with a dot is an extension: `".png"` is `<item name>.png`. `probe` returns true / false (and a reason or details), or
the contract's table; one that raises is a "no". A missing raw file answers `not-found` before your code runs.

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

## Tests

`lua sdk/lua/tests/test_sdk.lua`: the builders, every editor wrapper's wire shape, a source and an importer through
the helper (jobs, cancel, errors), and every `lua` block of this file: they are run, and the check in the comment
after a block is run against it, so they cannot rot. The host's own test: `python3 hosts/python/tests/driver.py
--eco lua`.

## Rocks

A local tree per project, `<project>/Editor/lua/lua_modules`. A plugin states what it needs in a rockspec and pins
it in `luarocks.lock`, both in its folder:

```lua
rockspec_format = "3.0"
package = "notes"
version = "0.1-1"
source = { url = "file://." }
dependencies = { "lua >= 5.4", "inspect == 3.1.3-0" }
build = { type = "none" }
```

```
cd <project>/Editor/lua/notes
luarocks --tree ../lua_modules make --pin notes-0.1-1.rockspec     # resolve, install, write luarocks.lock
luarocks --tree ../lua_modules make notes-0.1-1.rockspec           # later / elsewhere: install what the lock says
```

With Lua 5.5 and LuaRocks 3.13, delete the `lua = "5.5-1"` line that `--pin` writes into `luarocks.lock`: with it
the second command refuses to run ("lua 5.5-1 (not installed)"). The host adds `<plugin>/lua_modules` and
`<folder holding the plugins>/lua_modules` to `package.path` and `package.cpath`, so `require("inspect")` finds
the rock; rocks with C modules work the same way.

## Hot reload

The editor calls save state, reload, restore state. The host runs the entry file again in a fresh environment;
`require` of the plugin's own modules (files in its folder) is fresh with it, rocks stay loaded. If the new chunk
does not compile or raises, the old plugin keeps answering and the editor shows the error
(`notes/main.lua:12: ...`). Globals a plugin sets live in its own environment, not in `_G`.
