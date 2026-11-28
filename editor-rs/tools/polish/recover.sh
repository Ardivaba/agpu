#!/bin/sh
export AGPU_DATA_DIR=/var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/user AGPU_LAYOUT_FILE=/var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/layout.json AGPU_ASSETS_FILE=/var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/assets.json
cd /Users/ardivaba/workspace/agpu/editor-rs
tools/shoot.py /private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/polish/r1 2 -- /var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/scenes --ask --origin 6,0 --size 1400x900 --script "2:command:entity.create sphere Lost;5:crash"
ls /var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/scenes/.sgpu/recovery
tools/shoot.py /private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/polish/r2 3,5 -- /var/folders/np/3wnqj18x2_b24yc18w0fh1dm0000gn/T//polish/scenes --ask --origin 6,0 --size 1400x900 --script "3.5:prompt-key:tab;4:prompt-key:left;4.3:prompt-key:enter;6:quit:--save"
