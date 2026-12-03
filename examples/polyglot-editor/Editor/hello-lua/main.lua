-- hello-lua: the demo plugin of the LuaRocks ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships").
local agpu = require("agpu")
local ui = agpu.ui
local inspect = require("inspect")              -- a real rock from LuaRocks, pinned in the rockspec and luarocks.lock

local plugin = agpu.plugin()
local editor = plugin.editor
-- Kept across a hot reload. Everything but `say` is shared with the six other hello plugins (see "Shared" below).
local state = plugin.state { count = 0, resets = 0, say = "", answer = "", shouter = "", shouts = 0 }
local entities = {}                                     -- the scene's entities as last drawn
local joined = false                                    -- true once this code listens to the other hello plugins

-- ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
-- hello/count carries {count, resets}, hello/shout carries {text, from, n}. Every plugin keeps the newest value it has
-- seen, in whatever order messages arrive: more resets win, then the higher count; the later shout wins (a tie goes
-- to the greater name). A plugin that hears an older value answers with its own, so one that has just (re)started
-- catches up as soon as it says what it has.
local function share_count()
  editor.publish("hello/count", { count = state.count, resets = state.resets })
end

local function share_shout()
  editor.publish("hello/shout", { text = state.answer, from = state.shouter, n = state.shouts })
end

local function on_count(m)
  if m.resets > state.resets or (m.resets == state.resets and m.count > state.count) then
    state.resets, state.count = m.resets, m.count       -- assigning to the state draws the view again
  elseif m.resets ~= state.resets or m.count ~= state.count then
    share_count()                                       -- the sender is behind: tell it
  end
end

local function on_shout(m)
  if m.n > state.shouts or (m.n == state.shouts and m.from > state.shouter) then
    state.shouts, state.shouter, state.answer = m.n, m.from, m.text
  elseif m.n ~= state.shouts or m.from ~= state.shouter then
    share_shout()
  end
end

--- On the first draw: listen (the editor confirms each subscription), then say what we have.
local function join()
  joined = true
  editor.subscribe("hello/count", on_count)
  editor.subscribe("hello/shout", on_shout)
  share_count()
  share_shout()
end

plugin.view("main", function()
  if not joined then join() end
  local ok, problem = pcall(function() entities = editor.scene.entities() end)
  local selected = ok and editor.selection.get() or {}
  if not ok then
    entities = {}
    editor.log.warn("no scene:", problem)
  end
  local names, chosen = {}, nil
  for i, entity in ipairs(entities) do
    names[i] = entity.name
    for _, id in ipairs(selected) do
      if id == entity.id and not chosen then chosen = i - 1 end      -- indices on the wire start at 0
    end
  end
  return ui.column { gap = 6,
    ui.text("Hello Lua", "title"),
    ui.text("count: " .. state.count),
    ui.button("inc", "Increment"),
    ui.row { gap = 6, ui.field("say", state.say, { label = "Say" }), ui.button("shout", "Shout (.NET)") },
    state.answer ~= "" and ui.text(state.answer .. "  · from " .. state.shouter, "mono"),
    ui.separator(),
    ui.list("entities", names, chosen),
    ui.text("inspect: " .. inspect({ clicks = state.count, entities = #entities }, { newline = " ", indent = "" }), "dim"),
  }
end)

-- ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

local RUNS = { GPU = "green", CPU = "blue", Mixed = "purple" }

local function is_vector(value)
  if type(value) ~= "table" or #value < 2 or #value > 4 then return false end
  for _, n in ipairs(value) do if type(n) ~= "number" then return false end end
  return true
end

plugin.view("components", function()
  local scene = editor.scene
  local rows = {}
  local ok, problem = pcall(function()
    local dirty = scene.is_dirty()
    local selected = editor.selection.get()
    rows[#rows + 1] = ui.row { gap = 6,
      ui.text("Components (Lua)", "title"),
      ui.spacer(),
      dirty.dirty and ui.badge(dirty.unsavedEdits .. " unsaved", "yellow") or ui.badge("saved", "green"),
      ui.button("save", "Save", { style = "ghost", on_click = function() scene.save() end }),
    }
    if #selected == 0 then
      rows[#rows + 1] = ui.value("Entity", "none selected", { style = "dim" })
      return
    end
    local entity = selected[1]
    rows[#rows + 1] = ui.value("Entity", scene.get(entity).name)
    for _, c in ipairs(scene.components(entity)) do
      local index = c.index
      local body = {
        header = {
          ui.badge(c.runs or "?", RUNS[c.runs] or "gray"),
          ui.toggle("c" .. index .. ".enabled", "", c.enabled ~= false,
            function(on) scene.set_component(entity, index, "enabled", on) end),
        },
      }
      local fields = {}
      for field in pairs(c.values or {}) do fields[#fields + 1] = field end
      table.sort(fields)
      for _, field in ipairs(fields) do
        local value, id = c.values[field], "c" .. index .. "." .. field
        local change = function(v) scene.set_component(entity, index, field, v) end
        if type(value) == "boolean" then
          body[#body + 1] = ui.toggle(id, field, value, change)
        elseif type(value) == "number" then
          body[#body + 1] = ui.number(id, value, { label = field, on_change = change })
        elseif is_vector(value) then
          body[#body + 1] = (field:lower():find("color") and ui.color or ui.vector)(id, value, { label = field, on_change = change })
        elseif type(value) == "string" then
          body[#body + 1] = ui.field(id, value, { label = field, on_change = change })
        else
          body[#body + 1] = ui.value(field, tostring(value))
        end
      end
      body[#body + 1] = ui.button("c" .. index .. ".remove", "Remove",
        { style = "danger", on_click = function() scene.remove_component(entity, index) end })
      rows[#rows + 1] = ui.section("c" .. index, c.title or c.type, body)
    end
    local options = {}
    for i, t in ipairs(scene.component_types()) do
      options[i] = ui.option(t.type, t.title or t.type, { detail = t.category, badge = t.runs, color = RUNS[t.runs] })
    end
    rows[#rows + 1] = ui.picker("add", "Add component", options,
      { placeholder = "Search components", on_change = function(type_name) scene.add_component(entity, type_name) end })
  end)
  if not ok then rows[#rows + 1] = ui.value("Scene", tostring(problem), { style = "warn" }) end
  return ui.column { gap = 6, rows }
end)

plugin.on("inc", function()
  state.count = state.count + 1
  share_count()
end)

plugin.on("say", function(value) state.say = value end)

plugin.on("shout", function()
  local ok, result = pcall(editor.call, "echo-dotnet", "shout", { text = state.say })
  state.answer = ok and result.text or ("echo-dotnet: " .. tostring(result))
  state.shouter, state.shouts = "Lua", state.shouts + 1
  share_shout()
end)

plugin.on("entities", function(index)
  local entity = entities[index + 1]
  if entity then editor.selection.set({ entity.id }) end
end, "select")

plugin.command("hello-lua.reset", function()
  state.resets, state.count = state.resets + 1, 0       -- a reset beats every count made before it
  share_count()
end)

plugin.service("echo-lua", {
  shout = function(params) return { text = tostring(params.text or ""):upper() .. " (lua)" } end,
})

local function redraw() editor.invalidate() end          -- both views
plugin.subscribe(agpu.SCENE_CHANGED, redraw)
plugin.subscribe(agpu.SELECTION_CHANGED, redraw)
plugin.subscribe(agpu.SCENE_SAVED, redraw)

return plugin
