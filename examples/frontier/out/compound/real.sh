#!/bin/sh
# usage: real.sh look|raw|depth out.png [w h]   renders the private copy made by mkreal.py
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
D=$AGPU/examples/frontier/out/compound
$AGPU/build/sgpu-player $D/skytest_real/$1 --headless --frames 5 --width ${3:-1288} --height ${4:-725} --screenshot "$2" 2>&1 | grep -v physics | grep -i "error\|fail\|SGPU_RESULT" | cut -c1-150
