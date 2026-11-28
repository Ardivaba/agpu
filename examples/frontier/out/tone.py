# usage: tone.py render.png [label]  -> region statistics of the render against the reference (1288x724)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import sys
from PIL import Image
import numpy as np
ref=np.asarray(Image.open(AGPU+'/examples/frontier/out/reference_1288.png').convert('RGB')).astype(float)
out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,724))).astype(float)
# name: (x0,y0,x1,y1)
R={
 'pod body':(420,380,620,580), 'pod doorway':(548,500,592,570), 'pod lit front':(432,500,520,560),
 'turbine mast':(262,300,296,490), 'turbine plinth':(228,500,312,580), 'turbine blades':(150,230,360,330),
 'tower':(785,250,885,540), 'bike':(855,525,1045,590),
 'plants left':(30,530,140,600), 'plants mid-left':(170,545,390,615), 'plants right':(1100,480,1288,600),
 'pillar right':(1080,290,1140,470), 'far mesa left':(100,400,400,470), 'far mesa right':(900,400,1060,500),
 'ground far':(400,585,1000,600) , 'ground band 600-640':(0,605,1000,640), 'ground band 640-680':(0,645,1000,680), 'ground fore 690-724':(0,692,1000,724),
}
def stats(I,b):
    p=I[b[1]:b[3],b[0]:b[2]].reshape(-1,3)
    l=p@np.array([.2126,.7152,.0722])
    o=np.argsort(l); n=len(l)
    dark=p[o[:max(n//10,1)]].mean(0); mid=p[o[int(n*.4):int(n*.6)]].mean(0); bright=p[o[-max(n//10,1):]].mean(0)
    return dark,mid,bright,p.mean(0)
tot=[]; 
print('%-22s %-34s %-34s %-34s'%('region','darkest 10% ref | out','middle ref | out','brightest 10% ref | out'))
for k,b in R.items():
    a=stats(ref,b); c=stats(out,b)
    f=lambda v:'%3d,%3d,%3d'%tuple(v.round())
    print('%-22s'%k,' '.join('%s | %s  '%(f(a[i]),f(c[i])) for i in range(3)))
    for i in range(3): tot.append(np.abs(a[i]-c[i]))
tot=np.array(tot)
print('MEAN ABS ERR per channel', tot.mean(0).round(1), 'overall %.1f'%tot.mean(), ' dark %.1f mid %.1f bright %.1f'%(tot[0::3].mean(),tot[1::3].mean(),tot[2::3].mean()))
