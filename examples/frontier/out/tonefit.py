# Fits the grade + haze of image.glsl to the reference over the real geometry.
# Inputs: dbg_raw.png (scene colour without the pass), dbg_depth.png (log depth), reference_1288.png. See dbg.sh.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import json, math, sys, numpy as np
from PIL import Image
from scipy.optimize import least_squares
from scipy.ndimage import uniform_filter
O=AGPU+'/examples/frontier/out/'
W,H=1288,724
ref=np.asarray(Image.open(O+'reference_1288.png').convert('RGB')).astype(float)/255
import os
raw=np.asarray(Image.open(os.environ.get('RAWPNG',O+'dbg_raw.png')).convert('RGB')).astype(float)/255
dd=np.asarray(Image.open(O+'dbg_depth.png').convert('RGB')).astype(float)
depth=2**(((dd[...,0]*256+dd[...,1])/65536)*16-4); sky=dd[...,2]>128
cam=json.load(open(O+'dbg_raw/scene.json'))['camera']
pos=np.array(cam['position']); tgt=np.array(cam['target']); fwd=(tgt-pos)/np.linalg.norm(tgt-pos)
right=np.cross(fwd,[0,1,0]); right/=np.linalg.norm(right); up=np.cross(right,fwd)
th=math.tan(math.radians(cam['fov'])/2)
yy,xx=np.mgrid[0:H,0:W]; nx=(xx+.5)/W*2-1; ny=1-(yy+.5)/H*2
rc=np.stack([nx*th*W/H, ny*th, -np.ones_like(nx)],-1); rayLen=np.linalg.norm(rc,axis=-1)
rd=(rc[...,0:1]*right+rc[...,1:2]*up+rc[...,2:3]*(-fwd))*-1 if False else (rc[...,0:1]*right+rc[...,1:2]*up-rc[...,2:3]*fwd)
rd/=np.linalg.norm(rd,axis=-1,keepdims=True)
dist=depth*rayLen; wy=pos[1]+rd[...,1]*dist
# sky frame: SKY_PITCH lift, then wall elevation
lift=math.radians(3.18); c,s=math.cos(lift),math.sin(lift)
ry=c*rd[...,1]+s*rd[...,2]; rz=-s*rd[...,1]+c*rd[...,2]; rx=rd[...,0]
l=np.maximum(np.hypot(rx,rz),1e-5); x=-rz/l-0.8; cc=0.8+0.5*(x+np.sqrt(x*x+0.002)); el=np.degrees(np.arctan2(ry,l*cc))
KEYS=np.array([[282,223,158],[282,232,180],[276,236,197],[264,245,211],[247,251,223],[230,253,231],[215,253,238],[199,253,241],[180,253,245],[160,253,245],[138,254,246],[112,254,247],[80,252,247],[40,246,242]])/255.
def skygrad(e, hazecol):
    t=np.clip((e-1.2)/1.95,0,12.999); i=t.astype(int); f=(t-i)[...,None]
    cg=KEYS[i]*(1-f)+KEYS[i+1]*f
    low=0.45*hazecol+0.55*np.array([253,214,150])/255
    k=np.clip((e+0.6)/2.2,0,1); k=(k*k*(3-2*k))[...,None]
    return low*(1-k)+cg*k
# wrap: share of sky around each pixel (12 taps, radius 0.6..2.8 % of the height)
openv=np.zeros((H,W))
for i in range(12):
    a=i*2.399963; r=(0.006+0.022*math.sqrt((i+.5)/12))*H
    qx=np.clip((xx+r*math.cos(a)).round().astype(int),0,W-1); qy=np.clip((yy-r*math.sin(a)).round().astype(int),0,H-1)
    openv+=sky[qy,qx]
openv/=12
vg=(nx*nx+0.47*ny*ny)**2*0.217
LUM=np.array([.2126,.7152,.0722])

NAMES=['bp','gam_r','gam_g','gam_b','gain_r','gain_g','gain_b','sat','con','lift_r','lift_g','lift_b','dens','start','hk','fmax','hz_r','hz_g','hz_b','hzsky','wrap']
CUR=dict(bp=0,gam_r=.97,gam_g=1,gam_b=1.03,gain_r=1,gain_g=1,gain_b=1,sat=1.12,con=0,lift_r=.06,lift_g=.035,lift_b=.045,dens=.0128,start=10,hk=.004,fmax=.88,hz_r=.97,hz_g=.67,hz_b=.45,hzsky=.28,wrap=.55)
# tiles of geometry (clear of the sky's edge and the logo); every tile is compared by its luminance quantiles, so a
# few pixels of misalignment cost nothing and contrast is not averaged away
T=36; Q=6
mask=(~sky)&(uniform_filter(sky.astype(float),9)<0.02)&~((xx>985)&(yy>605))
tid=(yy//T)*64+(xx//T)
sel=mask&(xx%2==0)&(yy%2==0)
ids,cnt=np.unique(tid[sel],return_counts=True); good=ids[cnt>=T*T//4*0.7]
sel&=np.isin(tid,good)
F=lambda a:a[sel]
RAW,REF,DIST,WY,EL,OPEN,VG,DEPTH,TID=F(raw),F(ref),F(dist),F(wy),F(el),F(openv),F(vg),F(depth),F(tid)
def render(p, order_cur=False, full=False):
    r_,dist_,wy_,el_,open_,vg_,depth_=(raw,dist,wy,el,openv,vg,depth) if full else (RAW,DIST,WY,EL,OPEN,VG,DEPTH)
    col=r_.copy()
    if order_cur:      # the pass as it was: lift, saturation, gamma
        col=1-(1-col)*(1-np.array([p['lift_r'],p['lift_g'],p['lift_b']]))
        col=(col@LUM)[...,None]*(1-p['sat'])+col*p['sat']
        col=np.maximum(col,0)**np.array([p['gam_r'],p['gam_g'],p['gam_b']])
    else:              # black point, per-channel gamma and gain, contrast, saturation, lift
        col=np.maximum(col-p['bp'],0)/(1-p['bp'])
        col=np.minimum(col**np.array([p['gam_r'],p['gam_g'],p['gam_b']])*np.array([p['gain_r'],p['gain_g'],p['gain_b']]),1)
        col=col+(col*col*(3-2*col)-col)*p['con']
        col=np.clip((col@LUM)[...,None]*(1-p['sat'])+col*p['sat'],0,1)
        col=1-(1-col)*(1-np.array([p['lift_r'],p['lift_g'],p['lift_b']]))
    hz=np.array([p['hz_r'],p['hz_g'],p['hz_b']])
    f=(1-np.exp(-p['dens']*np.maximum(dist_-p['start'],0)))*np.exp(-p['hk']*np.maximum(wy_,0))
    f=np.minimum(f,p['fmax'])[...,None]
    hc=hz*(1-p['hzsky'])+np.minimum(skygrad(np.maximum(el_,0),hz),1)*p['hzsky']
    col=col*(1-f)+hc*f
    glow=skygrad(np.maximum(el_,2),hz)*(open_*p['wrap'])[...,None]
    col=1-(1-col)*(1-glow*.5)
    band=np.exp(-np.abs(el_-1.5)/5)*np.clip(depth_/150,0,1)
    col=col+np.array([.03,.014,0])*band[...,None]
    col=col*(1-vg_[...,None])+np.array([.372,0,0])*vg_[...,None]
    return np.clip(col,0,1)
def quant(img):
    """per tile, the mean colour of each luminance sextile"""
    key=TID*4.0+img@LUM; o=np.argsort(key,kind='stable'); im=img[o]; t=TID[o]
    out=[]
    st=np.flatnonzero(np.r_[True,t[1:]!=t[:-1],True])
    for a,b in zip(st[:-1],st[1:]):
        e=np.linspace(a,b,Q+1).astype(int)
        out.append([im[e[k]:e[k+1]].mean(0) for k in range(Q)])
    return np.array(out)
REFQ=quant(REF)
def resid(v,free,base):
    p=dict(base); p.update(zip(free,v))
    return (quant(render(p))-REFQ).ravel()
def err(p,cur=False):
    r=(quant(render(p,cur))-REFQ)*255
    return np.abs(r).mean(), np.sqrt((r**2).mean()), np.abs(r[:,0]).mean(), np.abs(r[:,-1]).mean()
def fit(start=None,nfev=60,verbose=True):
    start=dict(start or CUR); 
    if start is CUR or start==CUR: start.update(lift_r=.02,lift_g=.01,lift_b=.01)
    free=[n for n in NAMES if n!='wrap']
    # the grade is kept to a modest curve (it must not undo the scene's own contrast to average out texture differences)
    lo=dict(bp=0,gam_r=.85,gam_g=.85,gam_b=.85,gain_r=.9,gain_g=.9,gain_b=.9,sat=1.0,con=0,lift_r=0,lift_g=0,lift_b=0,dens=.001,start=0,hk=0,fmax=.5,hz_r=.7,hz_g=.4,hz_b=.2,hzsky=0)
    hi=dict(bp=.12,gam_r=1.5,gam_g=1.5,gam_b=1.5,gain_r=1.25,gain_g=1.25,gain_b=1.25,sat=1.6,con=.8,lift_r=.06,lift_g=.06,lift_b=.06,dens=.08,start=45,hk=.2,fmax=1,hz_r=1.1,hz_g=.9,hz_b=.7,hzsky=.8)
    r=least_squares(resid,[start[n] for n in free],bounds=([lo[n] for n in free],[hi[n] for n in free]),args=(free,start),x_scale=[max(abs(hi[n]-lo[n]),1e-3) for n in free],max_nfev=nfev)
    p=dict(start); p.update(zip(free,r.x)); return p
if __name__=='__main__':
    tag=sys.argv[1] if len(sys.argv)>1 else 'fit'
    print('tiles',len(REFQ),'pixels',len(RAW))
    print('current pass:  mean abs %.2f rms %.2f  darkest sextile %.2f brightest %.2f'%err(CUR,True))
    p=fit()
    print('fitted:        mean abs %.2f rms %.2f  darkest sextile %.2f brightest %.2f'%err(p))
    for n in NAMES: print('  %-7s %.4f'%(n,p[n]))
    json.dump(p,open(O+'tonefit_%s.json'%tag,'w'),indent=1)
    Image.fromarray((render(p,full=True)*255).round().astype(np.uint8)).save(O+'tonefit_preview.png')
