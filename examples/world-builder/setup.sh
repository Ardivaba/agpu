#!/bin/sh
# Installs the packages the script plugins pin. The C# and Rust ones fetch theirs when the editor first builds them.
set -e
here=$(cd "$(dirname "$0")" && pwd)
hosts="$here/../../editor-rs/hosts"
python3 "$hosts/python/deps.py" sync "$here/Editor/python"
(cd "$here/Editor/node/streets-and-roofs" && npm ci --omit=dev --ignore-scripts)
(cd "$here/Editor/lua/architect" && luarocks --tree ../lua_modules make architect-0.1-1.rockspec)
(cd "$hosts/lua" && luarocks --tree lua_modules make agpu-host-native-0.1-1.rockspec)
