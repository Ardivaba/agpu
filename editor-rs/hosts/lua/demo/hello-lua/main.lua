-- hello-lua: the demo plugin of the LuaRocks ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships").
local agpu = require("agpu")
local ui = agpu.ui
local inspect = require("inspect")              -- a real rock from LuaRocks, pinned in the rockspec and luarocks.lock

local plugin = agpu.plugin()
local editor = plugin.editor
local state = plugin.state { count = 0, say = "" }     -- kept across a hot reload
local answer = ""                                       -- what the next language's echo service said
local entities = {}                                     -- the scene's entities as last drawn

plugin.view("main", function()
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
    answer ~= "" and ui.text(answer, "mono"),
    ui.separator(),
    ui.list("entities", names, chosen),
    ui.text("inspect: " .. inspect({ clicks = state.count, entities = #entities }, { newline = " ", indent = "" }), "dim"),
  }
end)

plugin.on("inc", function() state.count = state.count + 1 end)

plugin.on("say", function(value) state.say = value end)

plugin.on("shout", function()
  local ok, result = pcall(editor.call, "echo-dotnet", "shout", { text = state.say })
  answer = ok and result.text or ("echo-dotnet: " .. tostring(result))
end)

plugin.on("entities", function(index)
  local entity = entities[index + 1]
  if entity then editor.selection.set({ entity.id }) end
end, "select")

plugin.command("hello-lua.reset", function() state.count = 0 end)

plugin.service("echo-lua", {
  shout = function(params) return { text = tostring(params.text or ""):upper() .. " (lua)" } end,
})

local function redraw() editor.invalidate("main") end
plugin.subscribe("scene.changed", redraw)
plugin.subscribe("selection.changed", redraw)

return plugin
