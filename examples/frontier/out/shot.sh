#!/bin/sh
# usage: shot.sh out.png [w h]   renders the frontier project as it is (does not regenerate scene.json)
AGPU="$(cd "$(dirname "$0")/../../.." && pwd)"   # the repository root
$AGPU/build/sgpu-player $AGPU/examples/frontier --headless --frames 5 --width ${2:-1288} --height ${3:-724} --screenshot "$1" 2>&1 | grep -v physics | grep -i "error\|SGPU_RESULT"
