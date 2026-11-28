#!/bin/sh
# usage: run.sh <project> <name> [frames] [extra args...]   (build first, then one headless player run)
cd /Users/ardivaba/workspace/agpu
S=${SGPU_SCRATCH:-/Users/ardivaba/workspace/agpu/tests/animation/out}
P=$1; N=$2; F=${3:-60}; shift; shift; shift
node build.mjs --jobs 4 2>&1 | grep -E "error|failed|built" | head -20
build/sgpu-player $P --tools .toolchain --headless --frames $F --dt 0.016666 --width 960 --height 540 --screenshot $S/$N.png --dump-components $S/$N.json ${VAL---validation} "$@" 2>&1 | grep -v "VK_ERROR_FEATURE_NOT_PRESENT\|consecutive underscores" | tail -${TAIL:-40} | cut -c1-600
