#!/bin/sh
# usage: rebake.sh name [name ...]   re-converts the named compound models with the gains of tools/compound/convert_list.json
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
P=$AGPU/examples/frontier
/Applications/Blender.app/Contents/MacOS/Blender -b --python $P/tools/convert.py -- --out $P/compound/models --list $P/tools/compound/convert_list.json "$@" 2>&1 | grep -i "error\|wrote\|written\|traceback\|glb" | tail -30
