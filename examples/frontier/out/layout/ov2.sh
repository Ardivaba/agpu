#!/bin/sh
# zoomed overlays of turbine and pod side by side -> ov_tp.png
cd "$(dirname "$0")"
python3 overlay.py turb 80 60 420 620 2 && python3 overlay.py pod 380 280 780 620 2 && python3 -c "
from PIL import Image
a=Image.open('ov_turb.png'); b=Image.open('ov_pod.png')
im=Image.new('RGB',(a.width+b.width,max(a.height,b.height))); im.paste(a,(0,0)); im.paste(b,(a.width,0)); im.save('ov_tp.png')"
