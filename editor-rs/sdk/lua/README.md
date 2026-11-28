# agpu (Lua): write A&GPU editor plugins in Lua

The module a Lua editor plugin requires. Lua 5.4 or newer (developed on 5.5.1), pure Lua. The editor's Lua host
(`hosts/lua/host.lua`) loads every plugin of a project into one process and puts this module on the path, so a
plugin needs nothing installed to `require("agpu")`. As a rock: `luarocks make agpu-editor-0.1-1.rockspec`.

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

| | |
|---|---|
| `agpu.plugin()` | the plugin object of this file |
| `plugin.state { count = 0 }` | the saved state; assigning a member marks the views for a re-render (replace a table member, do not change it in place). For anything else: `plugin.save_state(function() return json end)` and `plugin.restore_state(function(json) ... end)` |
| `plugin.view(id, render)` | a function returning the view's tree |
| `plugin.on(node_id, handler, kind)` | an event handler by node id; `kind` optional. Inline handlers on nodes do the same |
| `plugin.command(id, run)` | |
| `plugin.service(name, { method = function(params) return result end })` | |
| `plugin.subscribe(topic, handler)` | `scene.changed`, `selection.changed`, or a plugin topic (contains a `/`) |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text, on_click)`, `ui.field(id, value, { label =, on_change =, on_submit = })`, `ui.list(id, items, selected or { selected =, on_select = })`, `ui.text(text, style)`. Containers take one table (props and children) or the children as arguments. `ui.node(t, props, ...)` for vocabulary newer than the SDK |
| `editor.log.info / warn / error(...)` | the editor's console (`print` goes to the host's log) |
| `editor.scene.entities()`, `.get(entity)`, `.set(entity, { name =, position =, component =, field =, value = })` | needs `scene.read` / `scene.write` in plugin.json |
| `editor.selection.get()`, `.set({ ids })` | |
| `editor.call(service, method, params)` | a service of another plugin: `editor.call("echo-dotnet", "shout", { text = "hi" }).text` |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)`, `editor.commands.run(id)` | |
| `agpu.BusError(code, message)` | what a failed editor call raises: catch with `pcall`, look at `err.code` (`not-found`, `denied`, ...) and `err.message`; `agpu.is_bus_error(err)` |

Two things Lua needs said:

- **Indices on the wire start at 0.** A list's `selected` and the value of its `select` event are 0-based, as in
  every other language: `entities[index + 1]`.
- **An empty table is sent as `{}`.** Where the other side expects a list that may be empty, mark it:
  `agpu.array(t)`. The builders and `editor.selection.set` do this for what they send; a service returning a list
  should too.

Calls to the editor wait for the answer: the handler's coroutine yields and the host serves other messages
meanwhile (so a service of yours can be called by the plugin you are calling). Call the editor from the handlers
the host runs, not from coroutines you create yourself.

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
