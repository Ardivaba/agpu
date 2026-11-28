#!/bin/sh
# Rebuilds the town scene's assets: sh examples/frontier/tools/town/build.sh [model ...]   (with names: only those models again)
set -e
T="$(cd "$(dirname "$0")/.." && pwd)"; R="$(dirname "$T")"
B="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
"$B" -b --python "$T/convert.py" -- --out "$R/town/models" --list "$T/town/convert_list.json" "$@" 2>&1 | grep -E "^OK|WARNING: unknown|FAILED|Traceback|converted|^texture" || true
python3 "$T/contact_sheet.py" --root "$R/town" --config "$T/town/sheet_config.json" --out "$R/out/town" --tile 420x400 "$@"
python3 "$T/town/make_manifest.py"
