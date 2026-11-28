# usage: walk.py out.jpg "px,py,pz,tx,ty,tz,fov;..."   the generated scene from other viewpoints (headless, plain sky): a walk-around sanity check
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, json, subprocess
from lib import *
sc = json.load(open(os.path.join(ROOT, 'town.json'))); D = os.path.join(HERE, 'ctest_walk'); os.makedirs(D, exist_ok=True)
json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
for m in sc['meshes']:
    if 'gltf' in m: m['gltf'] = os.path.relpath(os.path.join(ROOT, m['gltf']), D)
sc['entities'] = [e for e in sc['entities'] if 'components' not in e]; tiles = []
for i, s in enumerate(sys.argv[2].split(';')):
    v = [float(c) for c in s.split(',')]; sc['camera'] = {"position": v[:3], "target": v[3:6], "fov": v[6], "near": 0.1, "far": 4000}
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w')); o = os.path.join(D, 'w%d.png' % i)
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '3', '--width', '960', '--height', '540', '--screenshot', o], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    im = Image.open(o).convert('RGB'); ImageDraw.Draw(im).text((4, 4), s, fill=(255, 255, 0)); tiles.append(im)
import shutil; WD = os.path.join(ROOT, 'out', 'town', 'walk'); os.makedirs(WD, exist_ok=True)
for i, t in enumerate(tiles): t.save(os.path.join(WD, 'view_%d.jpg' % (i + 1)), quality=88)
cols = 2; rows = (len(tiles) + 1) // 2; o = Image.new('RGB', (960 * cols, 540 * rows))
for i, t in enumerate(tiles): o.paste(t, ((i % cols) * 960, (i // cols) * 540))
o.save(sys.argv[1], quality=85); print(o.size)
