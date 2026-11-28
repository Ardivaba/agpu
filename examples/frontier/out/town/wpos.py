# usage: wpos.py x y [x y ...]   world position under picture pixels of the real layout (real_depth.png from real.sh depth)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, math, numpy as np
from PIL import Image
import refcam as C
D=AGPU+'/examples/frontier/out/town/'
d=np.asarray(Image.open(D+'real_depth.png').convert('RGB')).astype(float)
depth=2**(((d[...,0]*256+d[...,1])/65536)*16-4)
a=[float(v) for v in sys.argv[1:]]
for x,y in zip(a[0::2],a[1::2]):
    r=C.ray(x,y); z=depth[int(y),int(x)]
    k=z/(-r[2])   # level camera looking down -Z: view depth is -z
    print((x,y),'depth %.2f'%z,'world',[round(C.POS[i]+r[i]*k,2) for i in range(3)])
