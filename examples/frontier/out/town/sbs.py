# usage: sbs.py render.png out.png   reference over render, both 1288 wide
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import sys
from PIL import Image
D=AGPU+'/examples/frontier/out/town/'
a=Image.open(D+'reference_1288.png').convert('RGB'); b=Image.open(sys.argv[1]).convert('RGB').resize(a.size)
o=Image.new('RGB',(a.size[0],a.size[1]*2)); o.paste(a,(0,0)); o.paste(b,(0,a.size[1])); o.save(sys.argv[2])
