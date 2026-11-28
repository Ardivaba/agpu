#!/bin/sh
# usage: proj.sh out.png [w h]   renders the REAL project, --scene compound
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
$AGPU/build/sgpu-player $AGPU/examples/frontier --scene compound --headless --frames 5 --width ${2:-1288} --height ${3:-725} --screenshot "$1" 2>&1 | grep -v physics | grep -i "error\|fail\|SGPU_RESULT" | cut -c1-100
