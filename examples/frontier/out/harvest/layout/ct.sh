#!/bin/sh
# usage: ct.sh pitch fov x d yaw ybase   crawler alone at that pose, 50 % blended over the reference -> ctb.png (and side by side ct2.png)
cd "$(dirname "$0")"; python3 ctest.py "$@" && python3 -c "
from PIL import Image
a=Image.open('ctest.png').convert('RGB'); r=Image.open('../reference_1288.png').convert('RGB').resize((1288,724))
Image.blend(r,a,0.5).crop((100,90,940,560)).resize((1260,705)).save('ctb.png')
o=Image.new('RGB',(840,940)); o.paste(r.crop((100,90,940,560)),(0,0)); o.paste(a.crop((100,90,940,560)),(0,470)); o.save('ct2.png')"
