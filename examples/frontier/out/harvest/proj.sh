#!/bin/sh
# usage: proj.sh out.png [w h]   renders the REAL project, --scene harvest
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
$AGPU/build/sgpu-player $AGPU/examples/frontier --scene harvest --headless --frames 5 --width ${2:-1288} --height ${3:-724} --screenshot "$1" 2>&1 | grep -v physics | grep -i "error\|fail\|SGPU_RESULT" | cut -c1-120
