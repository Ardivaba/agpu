# usage: compare.py [render.png]  -> side_by_side.png, sky_compare.png, planet_compare.png and sky colour error
import sys
from PIL import Image, ImageDraw
import numpy as np
r=sys.argv[1] if len(sys.argv)>1 else 'test.png'
ref=Image.open('reference_1288.png').convert('RGB'); out=Image.open(r).convert('RGB').resize(ref.size)
def pair(box,name,scale=1,vertical=False):
    a=ref.crop(box); b=out.crop(box)
    if scale!=1: a=a.resize((int(a.width*scale),int(a.height*scale)),Image.LANCZOS); b=b.resize(a.size,Image.LANCZOS)
    if vertical: im=Image.new('RGB',(a.width,a.height*2+4),'black'); im.paste(a,(0,0)); im.paste(b,(0,a.height+4))
    else: im=Image.new('RGB',(a.width*2+4,a.height),'black'); im.paste(a,(0,0)); im.paste(b,(a.width+4,0))
    im.save(name)
pair((0,0,1288,724),'side_by_side.png',1,True)
pair((0,0,1288,480),'sky_compare.png',1,True)
pair((560,0,1288,400),'planet_compare.png')
pair((0,120,520,330),'cloud_compare.png',1.5,True)
A=np.asarray(ref).astype(float); B=np.asarray(out).astype(float)
# sky-only sample points (clear of geometry, planet and clouds in the reference)
pts=[(x,y) for x in (30,100,200,330,420,500,560,620,1200,1250,1270) for y in range(8,440,24)]
bad=lambda x,y: (x<380 and 165<y<300 and x<300) or (150<x<380 and 60<y) or (x<320 and y>330) or (x==1200 and y>250) or (x>1190 and y>270) or (420<=x<=620 and y>300)
err=[];
for x,y in pts:
    if bad(x,y): continue
    a=A[y-2:y+3,x-2:x+3].reshape(-1,3).mean(0); b=B[y-2:y+3,x-2:x+3].reshape(-1,3).mean(0)
    err.append((np.abs(a-b).max(),x,y,a.round(),b.round()))
err.sort(key=lambda e:-e[0])
print('sky points',len(err),'mean max-channel err %.1f'%np.mean([e[0] for e in err]))
for e in err[:10]: print(' worst',e[1],e[2],'ref',e[3],'out',e[4])
