#!/bin/sh
# usage: render.sh [out.png] [width] [height]   gen scene.json and render the frontier-outpost project
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
cd "$(dirname "$0")"
O=${1:-$PWD/cur.png}; WW=${2:-1288}; HH=${3:-724}
python3 gen.py || exit 1
python3 setglsl.py || exit 1
$AGPU/build/sgpu-player $AGPU/examples/frontier-outpost --headless --frames 5 --width $WW --height $HH --screenshot "$O" 2>&1 | grep -v "physics\|unknown component\|FpsCamera" | grep -i "error\|warn\|SGPU_RESULT\|glsl\|fail" | head -20
