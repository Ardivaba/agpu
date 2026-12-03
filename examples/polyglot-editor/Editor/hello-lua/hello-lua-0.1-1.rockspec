rockspec_format = "3.0"
package = "hello-lua"
version = "0.1-1"
source = { url = "file://." }       -- an editor plugin is used where it lies; the rockspec states what it needs
description = {
  summary = "The A&GPU editor's demo plugin for Lua",
  license = "MIT",
}
dependencies = {
  "lua >= 5.4",
  "inspect == 3.1.3-0",
}
build = { type = "none" }
