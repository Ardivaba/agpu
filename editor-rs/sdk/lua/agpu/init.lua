--- A&GPU editor plugins in Lua.
--
--   local agpu = require("agpu")
--   local ui = agpu.ui
--
--   local plugin = agpu.plugin()
--   local state = plugin.state { count = 0 }
--
--   plugin.view("main", function()
--     return ui.column { ui.text("count: " .. state.count), ui.button("inc", "Increment") }
--   end)
--
--   plugin.on("inc", function() state.count = state.count + 1 end)
--
-- The editor's Lua host (hosts/lua/host.lua) loads the file named by `entry` in plugin.json. See README.md.
local core = require("agpu.plugin")

local agpu = {
  VERSION = core.VERSION,
  ui = require("agpu.ui"),
  assets = require("agpu.assets"),
  SCENE_CHANGED = core.SCENE_CHANGED,
  SELECTION_CHANGED = core.SELECTION_CHANGED,
  SCENE_SAVED = core.SCENE_SAVED,
  ASSETS_CHANGED = core.ASSETS_CHANGED,
  ASSETS_PROGRESS = core.ASSETS_PROGRESS,
  BusError = core.BusError,
  is_bus_error = core.is_bus_error,
  _loading = nil,       -- set by the host while it runs a plugin's entry file
  _created = nil,
}

--- Mark a table as a JSON array: an empty Lua table is otherwise sent as {}.
agpu.array = agpu.ui.array

--- JSON null (a member that must be there with no value).
agpu.null = agpu.ui.null

--- The plugin this file defines. The id, manifest and folder come from plugin.json through the host.
function agpu.plugin(id)
  local context = agpu._loading or {}
  local created = core.new(id or context.id or "detached", context.manifest, context.dir, context.project)
  if context.transport then created._bind(context.transport) end
  if agpu._loading then agpu._created = created end
  return created
end

return agpu
