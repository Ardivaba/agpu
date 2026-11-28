#!/bin/sh
# Installs the working pass (skytest/image.glsl) as town_pass.glsl, but only if it compiles in the stand-in project;
# regenerates sky_*.glsl and renders all five scenes of the real project to out/town/project_<scene>.png.
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
D=$AGPU/examples/frontier
R=$($D/out/town/run.sh $D/out/town/install_check.png)
echo "$R" | grep -q '"validation_errors":0' || { echo "NOT INSTALLED: $R"; exit 1; }
echo "$R" | grep -qi 'error' && ! echo "$R" | grep -q 'validation_errors":0' && exit 1
cp $D/out/town/skytest/image.glsl $D/town_pass.glsl && sh $D/tools/build_passes.sh | tail -1
for s in camp outpost harvest compound town; do
  $AGPU/build/sgpu-player $D --scene $s --headless --frames 5 --width 1288 --height 725 --screenshot $D/out/town/project_$s.png 2>&1 | grep -v physics | grep -i "error\|SGPU_RESULT" | cut -c1-140
done
