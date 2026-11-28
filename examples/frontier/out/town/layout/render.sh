#!/bin/sh
# usage: render.sh [out.png] [width] [height]   gen town.json and render the frontier project's town scene (headless)
AGPU="$(cd "$(dirname "$0")/../../../../.." && pwd)"   # the repository root
cd "$(dirname "$0")"
O=${1:-$PWD/cur.png}; WW=${2:-1288}; HH=${3:-725}
python3 gen.py || exit 1
$AGPU/build/sgpu-player $AGPU/examples/frontier --scene town --headless --frames 5 --width $WW --height $HH --screenshot "$O" 2>&1 | grep -v "physics" | grep -i "error\|warn\|glsl\|fail" | head -20
