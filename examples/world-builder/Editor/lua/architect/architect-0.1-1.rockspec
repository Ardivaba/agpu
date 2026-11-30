rockspec_format = "3.0"
package = "architect"
version = "0.1-1"
source = { url = "file://." }
description = { summary = "Reads the town's building rules", license = "MIT" }
dependencies = { "lua >= 5.4", "lpeg == 1.1.0-2" }
build = { type = "none" }
