#!/bin/sh
# usage: solo.sh groups x0 y0 x1 y1 [zoom] [out.jpg]   only those groups (comma separated; "all" for everything) on a plain background:
# reference | render | blend crop -> solo.jpg
AGPU="$(cd "$(dirname "$0")/../../../../.." && pwd)"   # the repository root
cd "$(dirname "$0")"; mkdir -p ctest_solo
echo '{"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}' > ctest_solo/project.json
python3 gen.py ctest_solo/scene.json "$1" || exit 1
$AGPU/build/sgpu-player "$PWD/ctest_solo" --headless --frames 2 --width 1288 --height 725 --screenshot "$PWD/ctest_solo/out.png" >/dev/null 2>&1
python3 cmp.py ctest_solo/out.png $2 $3 $4 $5 ${6:-2} && sips -s format jpeg -s formatOptions 85 crop.png --out "${7:-solo.jpg}" >/dev/null
