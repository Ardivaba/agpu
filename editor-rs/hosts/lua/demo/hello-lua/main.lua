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

local function redraw() editor.invalidate("main") end
plugin.subscribe("scene.changed", redraw)
plugin.subscribe("selection.changed", redraw)

return plugin
