#!/bin/sh
# Re-does the look's renders on the laid-out scene as it stands: private copy with environment.json (mkreal.py), the
# glow rows from the layout (setglow.py), raw + depth, the look at 1288 and 2576, reference over render, region table.
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
D=$AGPU/examples/frontier/out/town
cd $D || exit 1
python3 mkreal.py && ./real.sh raw real_raw.png >/dev/null && ./real.sh depth real_depth.png >/dev/null && python3 setglow.py >/dev/null; python3 doorfit.py >/dev/null
./real.sh look look_final_1288.png | grep -o '"validation_errors":[0-9]*'
./real.sh look look_final_2576.png 2576 1450 >/dev/null
python3 sbs.py look_final_1288.png look_side_by_side.png
python3 gstat.py look_final_1288.png; python3 bands_t.py look_final_1288.png -q
