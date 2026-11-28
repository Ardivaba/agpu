#!/bin/sh
# usage: run.sh [out.png] [w h]  -> renders the throwaway test project with the real image.glsl
AGPU="$(cd "$(dirname "$0")/../../.." && pwd)"   # the repository root
O=${1:-$AGPU/examples/frontier-outpost/out/test.png}
$AGPU/build/sgpu-player $AGPU/examples/frontier-outpost/out/test --headless --frames 5 --width ${2:-1288} --height ${3:-724} --screenshot "$O" 2>&1 | grep -v "physics" | grep -i "error\|warn\|SGPU_RESULT" | head -20
