#!/bin/sh
# usage: trial.sh tag [mkreal overrides...]   renders raw + look of a light/material variant and prints the numbers that matter
AGPU="$(cd "$(dirname "$0")/../../../.." && pwd)"   # the repository root
D=$AGPU/examples/frontier/out/town; cd $D
t=$1; shift
python3 mkreal.py "$@" && ./real.sh raw trial_raw.png >/dev/null && ./real.sh look trial_$t.png >/dev/null
echo "== $t $@"; echo -n "raw  "; python3 gstat.py trial_raw.png; echo -n "look "; python3 gstat.py trial_$t.png
python3 targets.py trial_$t.png | grep -E "tower body|tower left|hut|rocks left|awning|harvester" | cut -c1-140
python3 bands_t.py trial_$t.png | grep -E "rock pile|under awning|left pole|BANDS" | cut -c1-150
