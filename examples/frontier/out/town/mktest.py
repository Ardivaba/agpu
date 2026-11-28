# Writes skytest/scene.json: a stand-in of boxes where the picture has things, for developing the pass before the layout
# exists. Camera and positions from refcam.py.
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, math, sys, os, refcam as C
D = AGPU+'/examples/frontier/out/town/'
env = json.load(open(D + 'environment.json'))
p = math.radians(C.PITCH)
cam = {"position": list(C.POS), "target": [C.POS[0], C.POS[1] + 10 * math.sin(p), C.POS[2] - 10 * math.cos(p)], "fov": C.FOV, "near": 0.1, "far": 4000, "shift": list(C.SHIFT)}
mats = [("dirt", env["materials"]["dirt"]["color"]), ("cream", [0.62, 0.50, 0.38, 1]), ("orange", [0.80, 0.20, 0.03, 1]), ("rock", [0.42, 0.09, 0.05, 1]),
        ("grey", [0.35, 0.33, 0.32, 1]), ("olive", [0.22, 0.25, 0.08, 1]), ("white", [0.75, 0.72, 0.66, 1]), ("slab", [0.70, 0.55, 0.40, 1])]
materials = [{"name": n, "color": c, "roughness": 0.9} for n, c in mats]
materials += [{"name": "neon", "color": [0.2, 0.9, 0.1, 1], "emissive": [0.6, 3.0, 0.3]}, {"name": "lamp", "color": [1, 0.7, 0.2, 1], "emissive": [3.0, 1.6, 0.3]}]
E = []
def box(mat, pos, size, yaw=0, shadow=True):
    e = {"id": len(E) + 2, "mesh": "box", "material": mat, "position": pos, "scale": size}
    if yaw: e["rotation"] = [0, yaw, 0]
    if not shadow: e["castShadows"] = False
    E.append(e)
box("cream", [-9.5, 2.2, -11], [8, 4.4, 12]); box("orange", [-9.5, 4.9, -11], [8.4, 1.0, 12.4])
box("neon", [-6.5, 7.6, -9], [0.2, 1.3, 3.2]); box("neon", [-5.45, 1.1, -9.0], [0.1, 2.1, 1.2]); box("lamp", [-5.3, 2.0, -7.6], [0.15, 0.3, 0.2])
box("grey", [-3.4, 0.5, -8.6], [1.3, 1.0, 3.0]); box("grey", [-2.2, 0.3, -7.9], [0.4, 0.6, 0.4]); box("grey", [-2.0, 0.3, -8.6], [0.4, 0.6, 0.4])
box("white", [-3.9, 0.45, -5.4], [1.2, 0.9, 1.0], 25); box("orange", [-2.6, 0.35, -5.0], [1.1, 0.7, 0.9], -10)
box("olive", [0.4, 0.5, -6.3], [2.0, 0.95, 0.4], 12)
box("white", [10.5, 1.3, -11.0], [6.5, 2.3, 3.0], -20); box("white", [7.8, 8.5, -33.5], [6, 17, 6]); box("orange", [10, 1.5, -23], [3, 3, 3])
box("cream", [-1.2, 2.0, -22.5], [2.4, 4.0, 1.0]); box("slab", [-2.6, 0.02, -7.0], [2.2, 0.04, 1.6], 10)
box("rock", [5.5, 0.9, -3.6], [3.0, 1.8, 2.6], 30); box("rock", [-6.5, 0.8, -3.9], [2.5, 1.6, 2.5], 15); box("olive", [-5.0, 4.5, -4.2], [0.45, 9, 0.45])
for i, (x, z, w, h, d) in enumerate([(30, -22, 22, 26, 30), (38, -55, 30, 34, 40), (22, -40, 10, 9, 14), (-26, -32, 26, 28, 30), (-34, -70, 40, 22, 30),
                                     (-14, -90, 26, 12, 20), (-22, -120, 40, 20, 30), (24, -95, 30, 14, 26), (36, -130, 50, 24, 30)]):
    box("rock", [x, h / 2, z], [w, h, d], 10 * (i % 3 - 1), False)
if 'empty' in sys.argv: E = []
OUT = 'skytest_empty/' if 'empty' in sys.argv else 'skytest/'
os.makedirs(D + OUT, exist_ok=True)
s = {"schema": 1, "camera": cam, "environment": env["environment"], "materials": materials,
     "meshes": [{"name": "ground", "primitive": "plane", "size": [8000, 8000]}, {"name": "box", "primitive": "box", "size": [1, 1, 1]}],
     "entities": [{"id": 1, "name": "Ground", "mesh": "ground", "material": "dirt", "castShadows": False}] + E}
json.dump(s, open(D + OUT + 'scene.json', 'w'), indent=1)
open(D + OUT + 'project.json', 'w').write('{ "info": { "name": "Town look test" }, "renderpass": [ { "type": "image", "name": "Image", "file": "%s"' % ('../skytest/image.glsl' if 'empty' in sys.argv else 'image.glsl') + ', "inputs": [ { "channel": 0, "type": "scene" }, { "channel": 1, "type": "scene_depth" } ] } ], "sgpu": { "scene": "scene.json" } }\n')
