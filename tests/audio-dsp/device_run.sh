#!/bin/sh
# device_run.sh <seconds> <null|silent> [stress]: builds device_test and runs it (LOAD=n adds n busy-loop processes).
# Run through the team lock: editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV' tests/audio-dsp/device_run.sh 180 silent
R=/Users/ardivaba/workspace/agpu
O=$R/tests/audio-dsp/out
cd $R
cc -O2 -g -std=gnu11 -include mac/compat/sgpu_posix_prelude.h -Imac/compat -Iinclude -Isrc -Isrc/audio tests/audio-dsp/device_test.c \
  src/audio/audio.c src/audio/spatial.c src/audio/dsp.c src/audio/dsp_hrtf.c third_party/cjson/cJSON.c -o $O/device_test \
  -framework CoreAudio -framework AudioToolbox -framework CoreFoundation -framework AudioUnit -lm -lpthread 2>&1 | grep -E "error|warning: impl" ; [ -x $O/device_test ] || exit 3
PIDS=""
echo "load average before: $(sysctl -n vm.loadavg)"
for i in $(seq 1 ${LOAD:-0}); do ( while :; do :; done ) & PIDS="$PIDS $!"; done
trap 'kill $PIDS 2>/dev/null' EXIT
if [ "$2" = silent ]; then SGPU_AUDIO_SILENT=1 SGPU_AUDIO_SPATIAL_STRESS=${3:-0} $O/device_test $O $1 64; else SGPU_AUDIO_BACKEND=null $O/device_test $O $1 64; fi
RC=$?
echo "load average after: $(sysctl -n vm.loadavg)"
kill $PIDS 2>/dev/null
exit $RC
