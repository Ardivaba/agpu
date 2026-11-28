# usage: ctest.py pitch fov x d yaw ybase   renders the crawler alone at that pose (scratch project ctest/) -> ctest.png
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../../.."))   # the repository root
import sys, json, subprocess
from lib import *
p = [float(a) for a in sys.argv[1:7]]
cam = Cam(pos=(0, 0, 0), pitch=p[0], fov=p[1]); a = math.atan((p[2] - W / 2) / cam.f)
pos = [p[3] * math.sin(a), p[5], -p[3] * math.cos(a)]
rel = lambda n: os.path.relpath(model_path(n), os.path.join(HERE, 'ctest'))
parts = [find('SM_Veh_Harvester_01_Body_'), find('SM_Veh_Harvester_01_Spikes_'), find('SM_Veh_Harvester_01_' + (sys.argv[7] if len(sys.argv) > 7 else 'Track_01_'))]
sc = {"schema": 1, "camera": {"position": [0, 0, 0], "target": cam.target(), "fov": p[1], "near": 0.1, "far": 2000},
      "environment": {"sun": {"direction": [-0.68, -0.69, 0.25], "color": [1, 0.9, 0.8], "intensity": 3, "shadows": True}, "ambient": [0.5, 0.4, 0.35]},
      "materials": [{"name": "g", "color": [0.4, 0.1, 0.05, 1]}],
      "meshes": [{"name": "ground", "primitive": "plane", "size": [500, 500]}] + [{"name": n, "gltf": rel(n)} for n in parts],
      "entities": [{"id": 1, "mesh": "ground", "material": "g", "position": [0, p[5], 0]}] +
                  [{"id": i + 2, "mesh": n, "position": pos, "rotation": list(quat(p[4]))} for i, n in enumerate(parts)]}
json.dump(sc, open('ctest/scene.json', 'w')); json.dump({"info": {"name": "ctest"}, "sgpu": {"scene": "scene.json"}}, open('ctest/project.json', 'w'))
subprocess.run([AGPU+'/build/sgpu-player', os.path.join(HERE, 'ctest'), '--headless', '--frames', '4', '--width', '1288', '--height', '724', '--screenshot', os.path.join(HERE, 'ctest.png')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
