# usage: gen.py [out.json] [group,group,...]   writes ../../../town.json from layout.py (paths in it are relative to the project folder);
# with groups: only those groups (for solo renders into another file)
import sys, json
from lib import *
import layout, params as P
def build(L, groups=None, plain=False):
    cam = L.CAM
    mats = [dict(m) for m in L.MATERIALS]; env = dict(L.ENVIRONMENT)
    # the look teammate's file gives the environment block and per-material overrides
    ep = os.path.join(ROOT, 'out', 'town', 'environment.json')
    if os.path.exists(ep) and not plain:
        ej = json.load(open(ep)); env = ej.get('environment', env)
        for m in mats: m.update(ej.get('materials', {}).get(m['name'], {}))
    if plain: env = dict(L.PLAIN_ENV)
    meshes = [dict(m) for m in L.MESHES]; names = {m['name'] for m in meshes}
    ents = []
    for i, o in enumerate(L.ALL(groups)):
        e = {"id": i + 1, "name": o.get('name', o.get('model', o.get('mesh')))}
        if 'model' in o:
            if o['model'] not in names:
                meshes.append({"name": o['model'], "gltf": model_rel(o['model'])}); names.add(o['model'])
            e["mesh"] = o['model']
        else: e["mesh"] = o['mesh']
        e["position"] = [round(float(c), 4) for c in o['pos']]
        e["rotation"] = [round(float(c), 6) for c in o.get('q', (0, 0, 0, 1))]
        s = o.get('scale', 1.0); s = [s] * 3 if np.isscalar(s) else list(s)
        e["scale"] = [round(float(c), 4) for c in s]
        for k in ('material', 'tint', 'castShadows'):
            if k in o and o[k] is not None: e[k] = o[k]
        ents.append(e)
    # the walking camera (Code/FpsCamera.gs): stands on the ground under the key-art camera and starts on its view
    ents.append({"id": len(ents) + 1, "name": "FPS Camera", "position": [round(float(cam.pos[0]), 4), round(float(L.GY0), 4), round(float(cam.pos[2]), 4)],
                 "components": [{"type": "FpsCamera", "EyeHeight": round(float(P.EYE - L.GY0) / 0.0254, 3), "StartPitch": round(-cam.pitch, 4) + 0.0,
                                 "StartYaw": round(-cam.yaw, 4) + 0.0, "FieldOfView": cam.fov}]})
    return {"schema": 1,
            "camera": {"position": [round(float(c), 4) for c in cam.pos], "target": [round(float(c), 5) for c in cam.target()], "fov": cam.fov, "near": 0.1, "far": 4000, "shift": [round(float(c), 5) for c in cam.shift]},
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
    if len(sys.argv) > 2:
        sc = build(layout, None if sys.argv[2] == 'all' else set(sys.argv[2].split(',')), plain=True); base = os.path.dirname(os.path.abspath(sys.argv[1]))
        for m in sc['meshes']:
            if 'gltf' in m: m['gltf'] = os.path.relpath(os.path.join(ROOT, m['gltf']), base)
        open(sys.argv[1], 'w').write(fmt(sc))
    else:
        o = os.path.join(ROOT, 'town.json'); text = fmt(collide(build(layout))); open(o, 'w').write(text); print('wrote', o, len(layout.ALL()) + 1, 'entities')
