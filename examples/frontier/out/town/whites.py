# usage: whites.py render.png   mean colour of spots that are white things in shade (picture vs render): tower left panels, hut wall, shop wall under the awning's shadow
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys, numpy as np
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
ref=np.asarray(Image.open(D+'reference_1288.png').convert('RGB')).astype(float); out=np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((1288,725))).astype(float)
for n,(pb,ob) in {'tower shaded side':((775,200,800,290),(780,150,815,230)),'hut shaded wall':((893,345,915,400),(905,385,950,430)),'shop wall in shade':((250,370,330,395),(215,400,250,470)),'tower lit front':((840,110,880,200),(845,120,880,200))}.items():
    a=ref[pb[1]:pb[3],pb[0]:pb[2]].reshape(-1,3); b=out[ob[1]:ob[3],ob[0]:ob[2]].reshape(-1,3)
    print('%-20s picture median %s | ours median %s'%(n,np.median(a,0).astype(int),np.median(b,0).astype(int)))
