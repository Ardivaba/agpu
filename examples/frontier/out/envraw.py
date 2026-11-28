# usage: envraw.py tag sun_intensity ambient_scale [exposure [ground r,g,b]]  -> dbg_raw_<tag>.png: the scene without the pass, with another light
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../.."))   # the repository root
import sys, os, json, subprocess
O=AGPU+'/examples/frontier/out/'
sys.path.insert(0,O+'layout'); os.chdir(O+'layout')
import gen, layout
tag=sys.argv[1]; layout.SUN_INTENSITY=float(sys.argv[2]); layout.AMBIENT=[round(c*float(sys.argv[3]),4) for c in layout.AMBIENT]
if len(sys.argv)>5:
    for m in layout.MATERIALS:
        if m['name']=='ground': m['color']=[float(v) for v in sys.argv[5].split(',')]+[1]
sc=gen.build(layout, '../../models/'); 
if len(sys.argv)>4: sc['environment']['exposure']=float(sys.argv[4])
d=O+'dbg_env'; os.makedirs(d,exist_ok=True)
open(d+'/scene.json','w').write(gen.fmt(sc)); open(d+'/project.json','w').write(open(O+'dbg_raw/project.json').read()); open(d+'/image.glsl','w').write(open(O+'dbg_raw/image.glsl').read())
r=subprocess.run([AGPU+'/build/sgpu-player',d,'--headless','--frames','5','--width','1288','--height','724','--screenshot',O+'dbg_raw_%s.png'%tag],capture_output=True,text=True)
print(tag,[l for l in (r.stdout+r.stderr).splitlines() if 'SGPU_RESULT' in l or ('error' in l and 'physics' not in l)])
