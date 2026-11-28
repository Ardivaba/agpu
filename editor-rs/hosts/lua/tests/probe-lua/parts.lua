local ui = require("agpu").ui

local parts = {}

function parts.relay(value)
  return ui.text("relay: " .. value)
end

return parts
