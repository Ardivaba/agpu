-- A plugin for the host's own tests: it throws, it is slow, and it calls a service of its neighbour in the same
-- host. Its helper module (parts.lua) is loaded through the plugin's own require and reloaded with it.
local agpu = require("agpu")
local ui = agpu.ui
local parts = require("parts")

local plugin = agpu.plugin()
local state = plugin.state { relay = "" }

plugin.view("main", function()
  return ui.column {
    parts.relay(state.relay),
    ui.button("b", "inline", function() state.relay = "inline" end),
  }
end)

plugin.command("probe.throw", function() error("thrown on purpose") end)

plugin.command("probe.slow", function()
  local finish = os.clock() + 1.5
  while os.clock() < finish do end        -- busy, not sleeping: the host must answer pings regardless
end)

plugin.command("probe.relay", function()
  state.relay = plugin.editor.call("echo-lua", "shout", { text = "relay" }).text
end)
