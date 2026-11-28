#!/bin/sh
# Installs the packages the script plugins pin in their lock files. The compiled ones (Rust, Go, C#, Java)
# fetch theirs when their host first builds them.
set -e
here=$(cd "$(dirname "$0")" && pwd)
hosts="$here/../../editor-rs/hosts"
python3 "$hosts/python/deps.py" sync "$here/Editor/python"
(cd "$here/Editor/node/hello-node" && npm ci --omit=dev)
(cd "$here/Editor/lua/hello-lua" && luarocks --tree ../lua_modules make hello-lua-0.1-1.rockspec)
# once per machine: lets the Lua host keep answering while a Lua plugin computes
(cd "$hosts/lua" && luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec)
