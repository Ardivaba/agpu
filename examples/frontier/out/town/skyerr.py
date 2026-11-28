# usage: skyerr.py render_of_empty_scene.png   error of the drawn sky on the reference's bare sky pixels (teal, outside the planet)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
a=np.asarray(Image.open(AGPU+'/examples/frontier/out/town/reference_1288.png').convert('RGB')).astype(float)
b=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
r,g,bl=a[...,0],a[...,1],a[...,2]
yy,xx=np.mgrid[0:725,0:1288]
sky=(g>r+18)&(bl>r+12)&(g>150)&(yy<200)&(xx>180)
# keep clear of edges of things: erode by 3 px
from scipy.ndimage import binary_erosion
sky=binary_erosion(sky,iterations=4)
pl=((xx-990)**2+(yy-100)**2)<118**2
for name,m in (('bare sky',sky&~pl),('planet disc',sky&pl)):
    e=np.abs(a[m]-b[m]); print('%s: %d px, mean abs err R %.1f G %.1f B %.1f, p95 %.0f, bias %s'%(name,m.sum(),*e.mean(0),np.percentile(e,95),(b[m]-a[m]).mean(0).round(1)))
