#!/bin/sh
# Rebuilds everything of the harvest scene's assets: sh examples/frontier/tools/harvest/build.sh [figure ...]
# (with figure names: only those figures and their previews)
set -e
T="$(cd "$(dirname "$0")/.." && pwd)"; R="$(dirname "$T")"
B="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
q() { grep -E "^OK|WARNING: unknown|FAILED|Traceback|converted|^texture" || true; }
if [ $# -eq 0 ]; then
  "$B" -b --python "$T/convert.py" -- --out "$R/harvest/models" --list "$T/harvest/convert_list.json" 2>&1 | q
  python3 "$T/harvest/ground.py"
fi
"$B" -b --python "$T/characters.py" -- --out "$R/harvest/models" --figures "$T/harvest/figures.json" "$@" 2>&1 | q
python3 "$T/pose_preview.py" --figures "$T/harvest/figures.json" --models "$R/harvest/models" --reference "$R/out/harvest/reference.png" --out "$R/out/harvest/poses" "$@"
if [ $# -eq 0 ]; then
  python3 "$T/contact_sheet.py" --root "$R/harvest" --config "$T/harvest/sheet_config.json" --out "$R/out/harvest" --tile 420x400
  python3 "$T/harvest/make_manifest.py"
fi
