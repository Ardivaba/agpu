# Sets the pass's glow rows from the laid-out scene: the neon sign and the stall's lamps from their entities, the
# doorway from the layout's 'Doorway glow' entity (or, without one, the depth under a picture pixel, default 285 470).
# usage: setglow.py [door_x door_y]
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, sys, subprocess, re, numpy as np
from PIL import Image
import refcam as C
D=AGPU+'/examples/frontier/out/town/'
s=json.load(open(D+'../../town.json'))
E={e.get('name'):e for e in s['entities']}
sg=E['Neon sign']; k=sg['scale'][1]/1.25
sign=[sg['position'][0]-0.04*k, sg['position'][1]+2.06*k, sg['position'][2]+0.29*k]
st=E['Stall canopy']; stall=[st['position'][0], st['position'][1]+1.75, st['position'][2]+0.7]
x,y=[float(v) for v in sys.argv[1:3]] if len(sys.argv)>2 else (285.0,470.0)
d=np.asarray(Image.open(D+'real_depth.png').convert('RGB')).astype(float)
z=2**(((d[int(y),int(x),0]*256+d[int(y),int(x),1])/65536)*16-4); r=C.ray(x,y); kk=z/(-r[2])
door=[C.POS[i]+r[i]*kk for i in range(3)]; door[2]+=0.3
if 'Doorway glow' in E: door=[E['Doorway glow']['position'][0]+0.1, E['Doorway glow']['position'][1]+0.15, E['Doorway glow']['position'][2]+0.25]   # the layout's own glowing panel in the door
sill=[door[0]+0.4,0.05,door[2]+0.9]
v=lambda p:'vec3(%.2f, %.2f, %.2f)'%tuple(p)
p=D+'skytest/image.glsl'; src=open(p).read()
src,n=re.subn(r'const vec3 GLOW_POS\[GLOW_N\]\s*=\s*vec3\[\]\([^;]+;','const vec3 GLOW_POS[GLOW_N]   = vec3[]('+', '.join(v(q) for q in (sign,door,sill,stall))+');',src); assert n
open(p,'w').write(src); print('sign',v(sign),'door',v(door),'sill',v(sill),'stall',v(stall))
