#!/bin/sh
# regenerates the debug copies of the scene (raw colour, depth) from layout.py and renders them
AGPU="$(cd "$(dirname "$0")/../../.." && pwd)"   # the repository root
cd $AGPU/examples/frontier/out
for d in dbg_raw dbg_depth; do (cd layout && python3 gen.py ../$d >/dev/null) && $AGPU/build/sgpu-player $d --headless --frames 5 --width 1288 --height 724 --screenshot $d.png 2>&1 | grep -i "error\|fail" | grep -v physics; done
