rockspec_format = "3.0"
package = "agpu-editor"
version = "0.2-1"
-- Installed from this folder with `luarocks make`; the source entry is a placeholder until the SDK is published.
source = { url = "file://." }
description = {
  summary = "Write A&GPU editor plugins in Lua: views, commands, services and the editor's bus.",
  license = "MIT",
}
dependencies = { "lua >= 5.4" }
build = {
  type = "builtin",
  modules = {
    ["agpu"] = "agpu/init.lua",
    ["agpu.ui"] = "agpu/ui.lua",
    ["agpu.plugin"] = "agpu/plugin.lua",
    ["agpu.assets"] = "agpu/assets.lua",
  },
}
