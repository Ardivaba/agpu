#!/bin/sh
# Re-bakes named town models without a half-written file ever being in town/models (the layout renders while we bake):
#   sh examples/frontier/tools/town/bake.sh NAME [NAME ...]
# Converts into out/town/stage/, then moves textures and GLBs into place (a rename) and merges models.json.
set -e
T="$(cd "$(dirname "$0")/.." && pwd)"; R="$(dirname "$T")"; S="$R/out/town/stage"
B="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
rm -rf "$S"; mkdir -p "$S"
"$B" -b --python "$T/convert.py" -- --out "$S" --list "$T/town/convert_list.json" "$@" 2>&1 | grep -E "^OK|WARNING: unknown|FAILED|Traceback" || true
python3 - "$S" "$R/town/models" <<'PY'
import json, os, sys, filecmp
S, D = sys.argv[1], sys.argv[2]
for n in sorted(os.listdir(os.path.join(S, "textures"))):   # textures first, so a moved GLB never points at an old atlas
    a, b = os.path.join(S, "textures", n), os.path.join(D, "textures", n)
    if not os.path.exists(b) or not filecmp.cmp(a, b, shallow=False): os.replace(a, b); print("texture", n)
new = {m["name"]: m for m in json.load(open(os.path.join(S, "models.json")))["models"]}
for n in sorted(new): os.replace(os.path.join(S, new[n]["file"]), os.path.join(D, new[n]["file"])); print("moved", new[n]["file"])
idx = json.load(open(os.path.join(D, "models.json"))); by = {m["name"]: m for m in idx["models"]}; by.update(new)
idx["models"] = [by[k] for k in sorted(by)]
tmp = os.path.join(D, "models.json.tmp"); json.dump(idx, open(tmp, "w"), indent=1); os.replace(tmp, os.path.join(D, "models.json"))
PY
