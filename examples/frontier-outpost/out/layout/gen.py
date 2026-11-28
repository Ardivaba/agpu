# usage: gen.py   writes ../../scene.json from layout.py
import sys, json
from lib import *
import layout, params as P
def rel(name):
    return os.path.relpath(model_path(name), ROOT).replace(os.sep, '/')
def build(L):
    cam = L.CAM
    sun = np.array(L.SUN, float); sun /= np.linalg.norm(sun)
    env = {
        "sky_top": [0.10, 0.85, 0.82], "sky_horizon": [1.0, 0.72, 0.40], "sky_ground": [0.70, 0.28, 0.10],
        "sun": {"direction": [round(float(c), 4) for c in sun], "color": L.SUN_COLOR, "intensity": L.SUN_INTENSITY, "size": 0.6, "shadows": True},
        "ambient": L.AMBIENT,
        "fog": {"color": [1.0, 0.60, 0.30], "density": 0.0},
        "shadows": L.SHADOWS, "exposure": 1.0,
        "bloom": {"enabled": True, "intensity": 0.10, "threshold": 1.0, "knee": 0.5}}
    mats = [dict(m) for m in L.MATERIALS]
    meshes = [dict(m) for m in L.MESHES]; names = {m['name'] for m in meshes}
    ents = [{"id": 1, "name": "Ground", "mesh": "ground", "material": "ground", "position": [0, -0.05, 0]}]
    for i, o in enumerate(L.ALL()):
        e = {"id": i + 2, "name": o.get('name', o.get('model', o.get('mesh')))}
        if 'model' in o:
            if o['model'] not in names:
                meshes.append({"name": o['model'], "gltf": rel(o['model'])}); names.add(o['model'])
            e["mesh"] = o['model']
        else: e["mesh"] = o['mesh']
        e["position"] = [round(float(c), 4) for c in o['pos']]
        e["rotation"] = [round(float(c), 6) for c in o.get('q', (0, 0, 0, 1))]
        s = o.get('scale', 1.0); s = [s] * 3 if np.isscalar(s) else list(s)
        e["scale"] = [round(float(c), 4) for c in s]
        for k in ('material', 'tint', 'castShadows'):
            if k in o and o[k] is not None: e[k] = o[k]
        ents.append(e)
    # the walking camera (examples/frontier/Code/FpsCamera.gs): stands under the key-art camera and starts on its view
    ents.append({"id": len(ents) + 1, "name": "FPS Camera", "position": [round(float(cam.pos[0]), 4), 0.0, round(float(cam.pos[2]), 4)],
                 "components": [{"type": "FpsCamera", "EyeHeight": round(float(cam.pos[1]) / 0.0254, 3), "StartPitch": round(-cam.pitch, 4),
                                 "StartYaw": 0.0, "FieldOfView": cam.fov}]})
    return {"schema": 1,
            "camera": {"position": [round(float(c), 4) for c in cam.pos], "target": [round(float(c), 5) for c in cam.target()], "fov": cam.fov, "near": 0.1, "far": 4000},
            "environment": env, "materials": mats, "meshes": meshes, "entities": ents}
def fmt(sc):
    out = ['{', ' "schema": 1,', ' "camera": ' + json.dumps(sc['camera']) + ',', ' "environment": {']
    ek = list(sc['environment'].items())
    out += ['  ' + json.dumps(k) + ': ' + json.dumps(v) + (',' if i < len(ek) - 1 else '') for i, (k, v) in enumerate(ek)]
    out += [' },']
    for key in ('materials', 'meshes', 'entities'):
        out += [' "%s": [' % key]
        out += ['  ' + json.dumps(x) + (',' if i < len(sc[key]) - 1 else '') for i, x in enumerate(sc[key])]
        out += [' ]' + (',' if key != 'entities' else '')]
    out += ['}']
    return '\n'.join(out) + '\n'
if __name__ == '__main__':
    open(os.path.join(ROOT, 'scene.json'), 'w').write(fmt(build(layout)))
    print('wrote', os.path.join(ROOT, 'scene.json'), len(layout.ALL()) + 2, 'entities')
