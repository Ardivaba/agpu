#!/bin/sh
# usage: render.sh [out.png] [width] [height]   gen compound.json and render the frontier project's compound scene
AGPU="$(cd "$(dirname "$0")/../../../../.." && pwd)"   # the repository root
cd "$(dirname "$0")"
O=${1:-$PWD/cur.png}; WW=${2:-1288}; HH=${3:-725}
python3 gen.py || exit 1
$AGPU/build/sgpu-player $AGPU/examples/frontier --scene compound --headless --frames 5 --width $WW --height $HH --screenshot "$O" 2>&1 | grep -v "physics" | grep -i "error\|warn\|SGPU_RESULT\|glsl\|fail" | head -20
