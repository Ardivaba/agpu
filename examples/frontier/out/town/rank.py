# usage: rank.py render.png [n]   bands_t.py's regions, worst first
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import subprocess,re,sys
o=subprocess.run(['python3',AGPU+'/examples/frontier/out/town/bands_t.py',sys.argv[1]],capture_output=True,text=True).stdout.strip().split('\n')
rows=[]
for l in o[:-1]:
    n=l[:18].strip(); v=re.findall(r'\[([^\]]+)\]',l); a=[list(map(int,map(float,x.split()))) for x in v]
    el=sum(abs(x-y) for x,y in zip(a[0],a[2]))/5; ec=sum(abs(x-y) for x,y in zip(a[1],a[3]))/3
    rows.append((el*5/8+ec*3/8,n,a))
for e,n,a in sorted(rows,reverse=True)[:int(sys.argv[2]) if len(sys.argv)>2 else 99]: print('%5.1f %-18s ref %s %s | out %s %s'%(e,n,a[0],a[1],a[2],a[3]))
print(o[-1])
