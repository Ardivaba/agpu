# usage: gen.py [outdir]   writes scene.json from layout.py (default: the frontier project itself)
import sys, json, importlib
from lib import *
import layout
def build(L, prefix='models/'):
    cam = L.CAM
    sun = np.array(L.SUN, float); sun /= np.linalg.norm(sun)
    env = {
        "sky_top": [0.02, 0.82, 0.80], "sky_horizon": [0.98, 0.74, 0.34], "sky_ground": [0.60, 0.20, 0.10],
        "sun": {"direction": [round(float(c), 4) for c in sun], "color": [1.0, 0.85, 0.68], "intensity": L.SUN_INTENSITY, "size": 0.6, "shadows": True},
        "ambient": L.AMBIENT,
        "fog": {"color": [0.97, 0.48, 0.21], "density": 0.0},
        "shadows": L.SHADOWS,
        "exposure": 1.0,
        "bloom": {"enabled": True, "intensity": 0.10, "threshold": 1.0, "knee": 0.5}}
    mats = [dict(m) for m in L.MATERIALS]
    for m in mats:
        if 'texture' in m: m['texture'] = prefix + m['texture']
    meshes = [dict(m) for m in L.MESHES]; names = {m['name'] for m in meshes}
    ents = []; eid = 1
    for o in L.ALL():
        e = {"id": eid, "name": o.get('name', o.get('model', o.get('mesh')))}; eid += 1
        if 'model' in o:
            if o['model'] not in names:
                meshes.append({"name": o['model'], "gltf": prefix + o['model'] + '.glb'}); names.add(o['model'])
            e["mesh"] = o['model']
        else: e["mesh"] = o['mesh']
        e["position"] = [round(float(c), 4) for c in o['pos']]
        e["rotation"] = [round(float(c), 6) for c in o.get('q', (0, 0, 0, 1))]
        s = o.get('scale', 1.0); s = [s] * 3 if np.isscalar(s) else list(s)
        e["scale"] = [round(float(c), 4) for c in s]
        for k in ('material', 'tint', 'castShadows'):
            if k in o: e[k] = o[k]
        ents.append(e)
    # the walking camera (Code/FpsCamera.gs): stands under the key art's camera
    ents.append({"id": eid, "name": "FPS Camera", "position": [round(float(cam.pos[0]), 4), 0.0, round(float(cam.pos[2]), 4)],
                 "components": [{"type": "FpsCamera"}]})
    return {"schema": 1,
            "camera": {"position": [round(float(c), 4) for c in cam.pos], "target": [round(float(c), 4) for c in cam.target()], "fov": cam.fov, "near": 0.1, "far": 2000},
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
def collide(sc, base=ROOT):
    """the last step: static bodies for what a walker runs into, and the walker's capsule (tools/colliders.py)"""
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    import colliders
    colliders.raise_capacities_for(ROOT, colliders.add(sc, base))
    return sc
if __name__ == '__main__':
    d = sys.argv[1] if len(sys.argv) > 1 else ROOT
    pre = os.path.relpath(MODELS, d).replace(os.sep, '/') + '/'
    text = fmt(collide(build(layout, pre), d))
    open(os.path.join(d, 'camp.json'), 'w').write(text)
    print('wrote', os.path.join(d, 'camp.json'), len(layout.ALL()), 'entities')
