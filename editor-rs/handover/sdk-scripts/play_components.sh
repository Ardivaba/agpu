#!/bin/sh
# The `components` view of one hello plugin, headless, on a scratch project (never on examples/polyglot-editor:
# the last step saves). Usage (through the build lock): play_components.sh <eco> <lang> <scratch project dir>
# The scratch project must hold scene.json and Editor/<eco>/hello-<lang> (with its packages).
# Prints the bus messages that matter: the plugin's v0.1 scene calls and their answers.
R=/Users/ardivaba/workspace/agpu/editor-rs
P=$3; H=hello-$2
cd $R
target/debug/agpu-bus play $P --trace \
  "$H/main/entities:select:1" wait:300 \
  "$H/components/c0.Speed:change:480" wait:200 \
  "$H/components/c0.enabled:change:false" wait:200 \
  "$H/components/add:change:\"Spinner\"" wait:200 \
  "$H/components/c1.remove:click" wait:200 \
  "$H/components/c0:toggle:false" wait:100 \
  "$H/components/save:click" wait:300 show 2>&1 \
  | grep -E 'scene\.(setComponent|addComponent|removeComponent|save|isDirty|componentTypes)|"error"|^  hello|"t":"section"' | cut -c1-420 | awk '!seen[$0]++' | head -60
