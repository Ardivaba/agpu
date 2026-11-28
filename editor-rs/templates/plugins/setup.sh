#!/bin/sh
# Installs the packages the script plugins of this project pin in their lock files. The compiled ones (Rust, Go,
# C#, Java) fetch theirs when their host first builds them.
set -e
here=$(cd "$(dirname "$0")" && pwd)
hosts="{{hosts}}"
if [ -d "$here/Editor/python" ]; then python3 "$hosts/python/deps.py" sync "$here/Editor/python"; fi
for plugin in "$here"/Editor/node/*/; do
  if [ -f "$plugin/package-lock.json" ]; then (cd "$plugin" && npm ci --omit=dev); fi
done
for plugin in "$here"/Editor/lua/*/; do
  for rockspec in "$plugin"*.rockspec; do
    if [ -f "$rockspec" ]; then (cd "$plugin" && luarocks --tree ../lua_modules make "$(basename "$rockspec")"); fi
  done
done
