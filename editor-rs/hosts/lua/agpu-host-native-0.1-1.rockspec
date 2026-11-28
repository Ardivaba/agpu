rockspec_format = "3.0"
package = "agpu-host-native"
version = "0.1-1"
-- Built from this folder: `luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec`
source = { url = "file://." }
description = {
  summary = "The A&GPU Lua host's native reader: a non-blocking read of stdin, so pings are answered while plugins compute.",
  license = "MIT",
}
dependencies = { "lua >= 5.4" }
build = {
  type = "builtin",
  modules = {
    ["agpu_host_native"] = "native/agpu_host_native.c",
  },
}
