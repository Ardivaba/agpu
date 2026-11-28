# usage: setk.py NAME=value ...   sets `const <type> NAME = value;` at the top of image.glsl
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import re, sys
p=AGPU+'/examples/frontier/image.glsl'; s=open(p).read()
for a in sys.argv[1:]:
    k,v=a.split('=',1)
    s,n=re.subn(r'^(const \w+ %s\s*=\s*)[^;]*;'%k, lambda m:m.group(1)+v+';', s, count=1, flags=re.M); assert n==1,k
open(p,'w').write(s)
