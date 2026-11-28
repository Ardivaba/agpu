#!/bin/sh
# shot.sh SCENE FRAMES NAME [INPUT]: a headless run of one level, detonating at frame 120 unless INPUT says otherwise
HERE="$(cd "$(dirname "$0")/.." && pwd)"; NATIVE="$HERE/../.."
"$NATIVE/build/sgpu-player" "${PROJECT:-$HERE}" --tools "$NATIVE/.toolchain" --scene "$1" --headless --frames "$2" --dt 0.0166667 --width "${W:-960}" --height "${H:-540}" \
  --input "${4:-120:32:1;124:32:0}" --screenshot "$HERE/out/$3.png" --dump-components "$HERE/out/$3.json" 2>&1 | grep -i "error\|warn\|RESULT"
python3 "$HERE/tools/probe.py" "$HERE/out/$3.json"
