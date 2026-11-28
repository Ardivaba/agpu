# Fits the harvest pass's grade, ground dust, haze, glow and bottom vignette to the reference over the laid-out scene,
# by band statistics (luminance percentiles and mean colour of regions; never pixel differences: the layout moves).
# usage: tonefit_h.py tag [raw.png]    (raw.png and real_depth.png from mkreal.py + real.sh)   -> tonefit_<tag>.json
# With "eval render.png" instead: prints the band table of a finished render.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, math, sys, re, numpy as np
from PIL import Image
from scipy.optimize import least_squares
from scipy.ndimage import uniform_filter
D=AGPU+'/examples/frontier/out/harvest/'
W,H=1288,724
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float)/255
dd=np.asarray(Image.open(D+'real_depth.png').convert('RGB')).astype(float)
depth=2**(((dd[...,0]*256+dd[...,1])/65536)*16-4); sky=dd[...,2]>128
cam=json.load(open(D+'skytest_real/raw/scene.json'))['camera']
pos=np.array(cam['position']); tgt=np.array(cam['target']); fwd=(tgt-pos)/np.linalg.norm(tgt-pos)
right=np.cross(fwd,[0,1,0]); right/=np.linalg.norm(right); up=np.cross(right,fwd)
th=math.tan(math.radians(cam['fov'])/2)
yy,xx=np.mgrid[0:H,0:W]; nx=(xx+.5)/W*2-1; ny=1-(yy+.5)/H*2
rc=np.stack([nx*th*W/H, ny*th, -np.ones_like(nx)],-1); rayLen=np.linalg.norm(rc,axis=-1)
rd=rc[...,0:1]*right+rc[...,1:2]*up-rc[...,2:3]*fwd; rd/=np.linalg.norm(rd,axis=-1,keepdims=True)
dist=depth*rayLen; wy=pos[1]+rd[...,1]*dist
lift=math.radians(-0.29); c,s=math.cos(lift),math.sin(lift)
ry=c*rd[...,1]+s*rd[...,2]; rz=-s*rd[...,1]+c*rd[...,2]; rx=rd[...,0]
l=np.maximum(np.hypot(rx,rz),1e-5); x_=-rz/l-0.8; cc=0.8+0.5*(x_+np.sqrt(x_*x_+0.002)); el=np.degrees(np.arctan2(ry,l*cc))
KEYS=np.array([[255,216,142],[255,229,172],[256,240,198],[264,245,208],[256,248,220],[246,253,231],[234,258,238],[219,262,245],[202,267,253],[182,269,257],[156,267,260],[129,267,262],[96,264,262],[60,261,262],[25,258,261]])/255.
def skygrad(e,hz):
    t=(e-1.0)/1.6143; tc=np.clip(t,0,13.999); i=tc.astype(int); f=(tc-i)[...,None]
    cg=KEYS[i]*(1-f)+KEYS[i+1]*f
    k=np.clip(-t/1.2,0,1); k=(k*k*(3-2*k))[...,None]
    return cg*(1-k)+hz*k
openv=np.zeros((H,W))
for i in range(12):
    a=i*2.399963; r=(0.006+0.022*math.sqrt((i+.5)/12))*H
    qx=np.clip((xx+r*math.cos(a)).round().astype(int),0,W-1); qy=np.clip((yy-r*math.sin(a)).round().astype(int),0,H-1)
    openv+=sky[qy,qx]
openv/=12
LUM=np.array([.2126,.7152,.0722])
base=(~sky)&(uniform_filter(sky.astype(float),9)<0.02)&~((xx>985)&(yy>605))
NB=['< 9 m','9-13 m','13-20 m','20-35 m','35-100 m','100 m +','rows 430-480','rows 480-540','rows 540-610','rows 610-724','crawler upper','crawler lower','robot + woman','ground front left','ground right','truck']
B=[base&(depth<9),base&(depth>=9)&(depth<13),base&(depth>=13)&(depth<20),base&(depth>=20)&(depth<35),base&(depth>=35)&(depth<100),base&(depth>=100),
   base&(yy>=430)&(yy<480),base&(yy>=480)&(yy<540),base&(yy>=540)&(yy<610),base&(yy>=610),
   base&(xx>170)&(xx<870)&(yy>150)&(yy<380)&(depth>13)&(depth<36),base&(xx>170)&(xx<870)&(yy>=380)&(yy<490)&(depth>13)&(depth<36),
   base&(xx>95)&(xx<425)&(yy>320)&(yy<615)&(depth<10.5),base&(xx<600)&(yy>622),base&(xx>700)&(yy>480)&(yy<600),base&(xx>1015)&(xx<1185)&(yy>368)&(yy<446)]
def st(I,B_):
    o=[]
    for m in B_:
        p=I[m]; o+=list(np.percentile(p@LUM,[5,25,50,75,95]))+list(p.mean(0))
    return np.array(o)
def table(img):
    a=st(ref,B)*255; b=st(img,B)*255; e=np.abs(a-b).reshape(len(B),8)
    for k,n in enumerate(NB): print('%-18s ref lum %s rgb %s\n%-18s out lum %s rgb %s'%(n,a[k*8:k*8+5].round().astype(int),a[k*8+5:k*8+8].round().astype(int),'',b[k*8:k*8+5].round().astype(int),b[k*8+5:k*8+8].round().astype(int)))
    print('BANDS mean abs err: all %.2f | lum percentiles %.2f (p5 %.1f p25 %.1f p50 %.1f p75 %.1f p95 %.1f) | mean rgb %.2f'%((e.mean(),e[:,:5].mean())+tuple(e[:,:5].mean(0))+(e[:,5:].mean(),)))
if len(sys.argv)>2 and sys.argv[1]=='eval':
    table(np.asarray(Image.open(sys.argv[2]).convert('RGB').resize((W,H))).astype(float)/255); sys.exit()
raw=np.asarray(Image.open(sys.argv[2] if len(sys.argv)>2 else D+'real_raw.png').convert('RGB')).astype(float)/255
# the pass's constants as they stand, read from the working copy
src=open(D+'skytest/image.glsl').read()
def K(name):
    m=re.search(r'const \w+\s+%s\s*=\s*(?:vec3\()?([-0-9., ]+)\)?;'%name,src); v=[float(x) for x in m.group(1).split(',')]; return v if len(v)>1 else v[0]
P0=dict(zip(['gam_r','gam_g','gam_b'],K('GRADE_GAMMA'))); P0.update(zip(['gain_r','gain_g','gain_b'],K('GRADE_GAIN'))); P0.update(con=K('GRADE_CONTRAST'),sat=K('GRADE_SATURATION'))
P0.update(zip(['lift_r','lift_g','lift_b'],K('GRADE_LIFT'))); P0.update(hd=K('HAZE_DENSITY'),hs=K('HAZE_START'),hmax=K('HAZE_MAX'),gd=K('GROUND_DUST'),gh=K('GROUND_HEIGHT'),gs=K('GROUND_START'),hsky=K('HAZE_SKY'),wrap=K('WRAP'),glow=K('GLOW'))
P0.update(zip(['hz_r','hz_g','hz_b'],K('HAZE_COLOR'))); P0.update(zip(['du_r','du_g','du_b'],K('DUST_COLOR')))
m_=re.search(r'VIG_K = ([0-9.]+), VIG_BOTTOM = ([0-9.]+), VIG_POW = ([0-9.]+)',src); P0.update(vk=float(m_.group(1)),vb=float(m_.group(2)),vp=float(m_.group(3)))
P0.update(zip(['vc_r','vc_g','vc_b'],K('VIG_COLOR')))
sub=(xx%4==0)&(yy%4==0); U=np.zeros_like(base)
for b in B: U|=b
U&=sub
A=lambda a:a[U]
RAW,DIST,WY,EL,OPEN,NX,NY=A(raw),A(dist),A(wy),A(el),A(openv),A(nx),A(ny)
BU=[b[U] for b in B]; REF=st(ref[U],BU)
def render(p,raw_=None,dist_=None,wy_=None,el_=None,open_=None,nx_=None,ny_=None):
    if raw_ is None: raw_,dist_,wy_,el_,open_,nx_,ny_=RAW,DIST,WY,EL,OPEN,NX,NY
    col=np.minimum(raw_**np.array([p['gam_r'],p['gam_g'],p['gam_b']])*np.array([p['gain_r'],p['gain_g'],p['gain_b']]),1)
    col=col+(col*col*(3-2*col)-col)*p['con']
    col=np.clip((col@LUM)[...,None]*(1-p['sat'])+col*p['sat'],0,1)
    col=1-(1-col)*(1-np.array([p['lift_r'],p['lift_g'],p['lift_b']]))
    hz=np.array([p['hz_r'],p['hz_g'],p['hz_b']]); du=np.array([p['du_r'],p['du_g'],p['du_b']])
    far=1-np.exp(-p['hd']*np.maximum(dist_-p['hs'],0))
    y0=max(pos[1],0)/p['gh']; y1=np.maximum(wy_,0)/p['gh']; dy=y1-y0
    mean=np.where(np.abs(dy)<1e-3,math.exp(-y0),(math.exp(-y0)-np.exp(-y1))/np.where(np.abs(dy)<1e-3,1,dy))
    reach=np.maximum(dist_-p['gs'],0); reach=reach*reach/(reach+5)
    ground=1-np.exp(-p['gd']*mean*reach)
    lum=(col@LUM)[...,None]
    col=col+(du*(0.90+0.35*lum)-col)*np.minimum(ground,p['hmax'])[...,None]
    hf=hz*(1-p['hsky'])+np.minimum(skygrad(np.maximum(el_,0),hz),1)*p['hsky']
    col=col+(hf-col)*np.minimum(far,p['hmax'])[...,None]
    g=np.minimum(skygrad(np.maximum(el_,2),hz),1)*(open_*p['wrap'])[...,None]
    col=1-(1-col)*(1-g*.5)
    gx=(nx_-0.30)*0.8; gy=(ny_+0.25)*1.5
    col=col+np.array([1,.62,.36])*p['glow']*np.exp(-(gx*gx+gy*gy)*1.5)[...,None]
    vy=np.minimum(ny_,0); vg=np.minimum(p['vk']*(nx_*nx_+p['vb']*vy*vy)**p['vp'],1)[...,None]
    col=col*(1-vg)+np.array([p['vc_r'],p['vc_g'],p['vc_b']])*vg
    return np.clip(col,0,1)
FREE=['gam_r','gam_g','gam_b','gain_r','gain_g','gain_b','con','sat','lift_r','lift_g','lift_b','hd','hs','gd','gh','gs','hz_r','hz_g','hz_b','du_r','du_g','du_b','glow','vb','vc_r','vc_g','vc_b']
LO=dict(gam_r=.8,gam_g=.8,gam_b=.8,gain_r=.85,gain_g=.85,gain_b=.85,con=-.1,sat=.9,lift_r=0,lift_g=0,lift_b=0,hd=.001,hs=5,gd=.005,gh=.3,gs=2,hz_r=.85,hz_g=.6,hz_b=.4,du_r=.6,du_g=.3,du_b=.15,glow=0,vb=0,vc_r=.2,vc_g=.02,vc_b=.02)
HI=dict(gam_r=1.6,gam_g=1.6,gam_b=1.6,gain_r=1.3,gain_g=1.3,gain_b=1.3,con=.8,sat=1.6,lift_r=.14,lift_g=.12,lift_b=.12,hd=.03,hs=40,gd=.4,gh=3.0,gs=16,hz_r=1.1,hz_g=.9,hz_b=.7,du_r=1.05,du_g=.62,du_b=.42,glow=.3,vb=4,vc_r=.5,vc_g=.2,vc_b=.15)
def res(v,b_):
    p=dict(b_); p.update(zip(FREE,v)); return st(render(p),BU)-REF
if __name__=='__main__':
    tag=sys.argv[1]
    start=dict(P0); x0=[min(max(start[n],LO[n]+1e-6),HI[n]-1e-6) for n in FREE]
    e0=np.abs(st(render(P0),BU)-REF).mean()*255
    r=least_squares(res,x0,bounds=([LO[n] for n in FREE],[HI[n] for n in FREE]),args=(start,),x_scale=[HI[n]-LO[n] for n in FREE],max_nfev=30)
    p=dict(start); p.update(zip(FREE,r.x)); e=np.abs(res(r.x,start)).mean()*255
    print(tag,'bands err: pass as it stands %.2f  fitted %.2f'%(e0,e)); print('  '+'  '.join('%s %.3f'%(n,p[n]) for n in FREE))
    json.dump(p,open(D+'tonefit_%s.json'%tag,'w'),indent=1)
    full=render(p,raw,dist,wy,el,openv,nx,ny); full[sky]=ref[sky]*0+0.5
    Image.fromarray((full*255).round().astype(np.uint8)).save(D+'tonefit_%s.png'%tag)
