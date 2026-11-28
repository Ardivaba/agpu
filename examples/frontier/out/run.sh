#!/bin/sh
# usage: run.sh [out.png]  -> renders the test project at 1288x724
AGPU="$(cd "$(dirname "$0")/../../.." && pwd)"   # the repository root
O=${1:-$AGPU/examples/frontier/out/test.png}
$AGPU/build/sgpu-player $AGPU/examples/frontier/out/test --headless --frames 5 --width 1288 --height 724 --screenshot "$O" 2>&1 | grep -v "physics" | grep -i "error\|warn\|SGPU_RESULT\|glsl" | head -30
