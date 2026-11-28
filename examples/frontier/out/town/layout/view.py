# usage: view.py out.jpg model[,model...] [yaws=0,90,180,270] [elev=15]   turntable of models alone (headless), one tile per yaw
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, json, subprocess
from lib import *
def render_scene(sc, out, w=W, h=H, tag='view'):
    D = os.path.join(HERE, 'ctest_' + tag); os.makedirs(D, exist_ok=True)
    json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
    for m in sc['meshes']:
        if 'gltf' in m: m['gltf'] = os.path.relpath(model_path(m['name']), D)
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w'))
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '2', '--width', str(w), '--height', str(h), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ENV = {"sky_top": [0.3, 0.7, 0.8], "sky_horizon": [0.3, 0.7, 0.8], "sky_ground": [0.3, 0.7, 0.8], "sun": {"direction": [-0.5, -0.75, -0.4], "color": [1, 0.95, 0.9], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.45, 0.4]}
if __name__ == '__main__':
    models = sys.argv[2].split(','); yaws = [float(c) for c in (sys.argv[3] if len(sys.argv) > 3 else '0,90,180,270').split(',')]; el = float(sys.argv[4]) if len(sys.argv) > 4 else 15.0
    tiles = []
    for m in models:
        m = find(m); v, _ = load(m); c = (v.min(0) + v.max(0)) / 2; r = float(np.linalg.norm(v.max(0) - v.min(0))) / 2
        for yaw in yaws:
            d = r / math.sin(math.radians(15)) ; e = math.radians(el)
            pos = [c[0], c[1] + d * math.sin(e), c[2] + d * math.cos(e)]
            sc = {"schema": 1, "camera": {"position": pos, "target": c.tolist(), "fov": 32, "near": 0.05, "far": 4000}, "environment": ENV,
                  "meshes": [{"name": m, "gltf": ""}], "entities": [{"id": 1, "mesh": m, "position": [0, 0, 0], "rotation": list(quat(yaw)), "scale": [1, 1, 1]}]}
            # rotate about the box centre: shift so the centre stays put
            off = np.array([c[0], 0, c[2]]) - qrot(quat(yaw), [c[0], 0, c[2]]); sc['entities'][0]['position'] = off.tolist()
            o = os.path.join(HERE, 'ctest_view_%d.png' % len(tiles)); render_scene(sc, o, 480, 480); im = Image.open(o).convert('RGB')
            ImageDraw.Draw(im).text((4, 4), '%s yaw %g  %.1fx%.1fx%.1f' % (m, yaw, *(v.max(0) - v.min(0))), fill=(255, 255, 0)); tiles.append(im); os.remove(o)
    n = len(yaws); o = Image.new('RGB', (480 * n, 480 * len(models)))
    for i, t in enumerate(tiles): o.paste(t, ((i % n) * 480, (i // n) * 480))
    o.save(sys.argv[1], quality=88); print(o.size)
