# usage: pair2.py render.png out.png x0 y0 x1 y1 [scale]   reference above, render below
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import sys
from PIL import Image
r=Image.open(AGPU+'/examples/frontier/out/reference_1288.png').convert('RGB'); o=Image.open(sys.argv[1]).convert('RGB').resize((1288,724),Image.LANCZOS)
b=tuple(int(v) for v in sys.argv[3:7]); s=float(sys.argv[7]) if len(sys.argv)>7 else 1
a=r.crop(b); c=o.crop(b)
if s!=1: a=a.resize((int(a.width*s),int(a.height*s)),Image.LANCZOS); c=c.resize(a.size,Image.LANCZOS)
im=Image.new('RGB',(a.width,a.height*2+4)); im.paste(a,(0,0)); im.paste(c,(0,a.height+4)); im.save(sys.argv[2])
