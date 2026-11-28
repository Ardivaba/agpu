#!/bin/sh
# Regenerates sky_<scene>.glsl from every <scene>_pass.glsl of the project (see image.glsl).
cd "$(dirname "$0")/.." || exit 1
for pass in *_pass.glsl; do
    scene=${pass%_pass.glsl}
    python3 tools/scene_pass.py "$pass" "sky_$scene.glsl" "$scene" || exit 1
done
