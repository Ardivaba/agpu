#!/bin/sh
# usage: run.sh [out.png] [w h]  -> renders the stand-in project out/town/skytest (its image.glsl is the working copy of the pass)
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
D=$AGPU/examples/frontier/out/town
$AGPU/build/sgpu-player $D/${SKYTEST:-skytest} --headless --frames 5 --width ${2:-1288} --height ${3:-725} --screenshot "${1:-$D/test.png}" 2>&1 | grep -v "physics" | grep -i "error\|warn\|SGPU_RESULT" | head -20
