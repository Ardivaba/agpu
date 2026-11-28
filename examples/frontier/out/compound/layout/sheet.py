# usage: sheet.py out.png "model,x,row,yaw,scale[,y[,sy]];..."   renders models alone on the ground through the scene's camera (headless)
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, json, subprocess
from lib import *
import params as P
def render(items, out, tint=None, w=W, h=H):
    D = os.path.join(HERE, 'ctest_sheet'); os.makedirs(D, exist_ok=True)
    json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(D, 'project.json'), 'w'))
    cam = Cam(pos=(P.CAM_X, P.EYE, 0), pitch=0.0, fov=P.FOV, shift=P.SHIFT); names = sorted({find(i[0]) for i in items}); ents = []
    for k, it in enumerate(items):
        g = cam.ground(it[1], it[2]); sc = it[4]; y = it[5] if len(it) > 5 else 0.0; sy = it[6] if len(it) > 6 else 1.0
        e = {"id": k + 1, "mesh": find(it[0]), "position": [float(g[0]), y, float(g[2])], "rotation": list(quat(it[3], it[7] if len(it) > 7 else 0, it[8] if len(it) > 8 else 0)), "scale": [sc, sc * sy, sc]}
        if "Cliff" in it[0]: e["tint"] = [1.0, 0.5, 0.4, 1]
        ents.append(e)
    sc = {"schema": 1, "camera": {"position": [P.CAM_X, P.EYE, 0], "target": [P.CAM_X, P.EYE, -10], "fov": P.FOV, "near": 0.1, "far": 2000, "shift": list(P.SHIFT)},
          "environment": {"sky_top": [0.75, 0.3, 0.2], "sky_horizon": [0.75, 0.3, 0.2], "sky_ground": [0.75, 0.3, 0.2],
                          "sun": {"direction": [-0.5, -0.75, -0.4], "color": [1, 0.95, 0.9], "intensity": 3, "shadows": False}, "ambient": [0.5, 0.45, 0.4]},
          "materials": [{"name": "dirt", "color": [0.5, 0.3, 0.25, 1], "roughness": 0.95}], "meshes": [{"name": "ground", "primitive": "plane", "size": [600, 600]}] + [{"name": n, "gltf": os.path.relpath(model_path(n), D)} for n in names],
          "entities": [{"id": 999, "mesh": "ground", "material": "dirt", "position": [0, 0, 0]}] + ents}
    json.dump(sc, open(os.path.join(D, 'scene.json'), 'w'))
    subprocess.run([AGPU+'/build/sgpu-player', D, '--headless', '--frames', '2', '--width', str(w), '--height', str(h), '--screenshot', out], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
if __name__ == '__main__':
    items = []
    for s in sys.argv[2].split(';'):
        v = s.split(','); items.append([v[0]] + [float(c) for c in v[1:]])
    render(items, sys.argv[1])
