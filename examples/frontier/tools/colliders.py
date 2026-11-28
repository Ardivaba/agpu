#!/usr/bin/env python3
# Colliders for the Frontier scenes: gives a scene file's entities static physics bodies by rule, and the walking
# camera (Code/FpsCamera.gs) the capsule it collides with. Every scene generator calls add() as its last step, so the
# colliders survive regeneration; a scene without a live generator is run through the command line once.
#
#   python3 tools/colliders.py                     all the project's scenes (project.json "sgpu.scenes"), in place
#   python3 tools/colliders.py town.json [...]     those scene files, in place
#   python3 tools/colliders.py --check [files]     change nothing, print the report
#   python3 tools/colliders.py --list town.json    one line per entity: the shape it gets and why
#   python3 tools/colliders.py --probe town.json x,y,z [...]   the ground under a walker's feet there and its distance
#                                                  from the nearest wall (inches, the game's axes): the test's ruler
#
# Running it again changes nothing: bodies it wrote carry "by": "colliders" and are rewritten from the rules; a body
# written by hand (without that mark) is left alone. An entity can choose for itself with "collider": "mesh" | "hull"
# | "box" | "none" (the scene keeps extra keys; a generator's layout can set it).
#
# The rules, in order (sizes in metres, of the entity as placed):
#   none   no mesh; dressing a walker never touches (cables, bunting, lamps, glow cards, posters, the off-frame shadow
#          caster, grass); anything wholly more than REACH_UP above the ground under it; anything under MIN_HEIGHT tall
#          above the ground or smaller than MIN_SIZE; anything further than REACH from where the walker starts
#   box    the ground plane (a slab 2 m thick under it: thin planes are easy to fall through); crates, containers and
#          plain boxes (the model's own bounds, turned with the entity)
#   hull   figures, small vehicles, small rocks, canisters, stools: a convex hull of the model (the engine builds it)
#   mesh   everything else: buildings, walls, big vehicles, cliffs, terrain, poles, machines, big plants (the model's
#          triangles)
# The capacities the scenes need are written to project.json "sgpu.physics" (never lowered).
import json, os, re, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from meshbounds import load_mesh, quat_matrix

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARK = "colliders"
REACH = 400.0        # m from the walker's start to the nearest point of a thing: beyond it nothing collides
REACH_UP = 4.0       # m: a thing whose lowest point is higher than this above the ground is out of reach
MIN_HEIGHT = 0.03    # m above the ground: lower things are walked over as if they were paint
MIN_SIZE = 0.25      # m, the largest side
SMALL = 4.0          # m, the largest side: up to this a rock or a vehicle is a hull, above it a mesh
MAX_HULLS = 240      # the engine's hull table holds 256 shapes (a shape = a model at one scale)

# the walker's capsule (inches in FpsCamera.gs, metres here)
INCH = 0.0254
PLAYER_RADIUS = 0.30
PLAYER_HEADROOM = 0.12   # the capsule ends this far above the eyes
PLAYER_MASS = 80.0

# what a walker never touches, by the entity's name and by its model
NONE_NAMES = re.compile(r'^(cable|bunting|shadow caster|doorway glow|poster|tower strip lamp|canopy lamp)$', re.I)
NONE_MESHES = re.compile(r'cable_|grass|poster|board_01_insert|screen_insert|neon|balloon|drone|^(rod|dot|rung)$', re.I)
BOX_NAMES = re.compile(r'container|crate|\bbin\b|unitbox|glass case|shop panel|plinth|paving', re.I)
HULL_NAMES = re.compile(r'^CHR_|canister|stool|chair|sand_rock|rock_rough|plantbulb|creature|roast', re.I)
SMALL_HULL_NAMES = re.compile(r'SM_Veh_|rock_flat|cliff_flat|\brock\b|stone|boulder', re.I)
PLANT_NAMES = re.compile(r'plant|cactus|tree|nubs|fingers', re.I)

def _fps_defaults(base):
    """EyeHeight, StandHeight and StepHeight as Code/FpsCamera.gs declares them (inches)."""
    out = {"EyeHeight": 43.3, "StandHeight": 67.0, "StepHeight": 16.0}
    path = os.path.join(base, 'Code', 'FpsCamera.gs')
    if not os.path.exists(path): path = os.path.join(ROOT, 'Code', 'FpsCamera.gs')
    if os.path.exists(path):
        text = open(path).read()
        for key in out:
            m = re.search(r'\b%s\s*\{[^}]*\}\s*=\s*([0-9.]+)' % key, text)
            if m: out[key] = float(m.group(1))
    return out

def player_body(component, base=ROOT):
    """The walker's body: a capsule from the step height up to just over the eyes, moved by FpsCamera.gs (which sets
    its velocity every tick and keeps it floating a step above the ground: no gravity, no friction, no tumbling)."""
    d = _fps_defaults(base)
    eye = float(component.get("EyeHeight", d["EyeHeight"])); stand = float(component.get("StandHeight", d["StandHeight"]))
    step = float(component.get("StepHeight", d["StepHeight"])) * INCH
    if eye > 90: eye = stand        # FpsCamera.gs: a scene framed from high up lands at standing height
    top = max(eye * INCH + PLAYER_HEADROOM, step + 2 * PLAYER_RADIUS + 0.02)
    r = PLAYER_RADIUS
    return {"type": "dynamic", "shape": "capsule", "radius": r, "start": [0, round(step + r, 4), 0], "end": [0, round(top - r, 4), 0],
            "mass": PLAYER_MASS, "friction": 0.0, "restitution": 0.0, "gravity_scale": 0.0, "lock_rotation": True, "by": MARK}

class Scene:
    def __init__(self, scene, base):
        self.scene = scene; self.base = base
        self.meshes = {m['name']: m for m in scene.get('meshes', [])}
        self.geometry = {}
    def mesh(self, name):
        if name not in self.geometry:
            entry = self.meshes.get(name)
            try: self.geometry[name] = load_mesh(entry, self.base) if entry else None
            except (OSError, ValueError) as error:
                print('colliders: %s: %s' % (name, error), file=sys.stderr); self.geometry[name] = None
        return self.geometry[name]

def _placed(entity, verts):
    scale = np.array(entity.get('scale', [1, 1, 1]), float)
    return (verts * scale) @ quat_matrix(entity.get('rotation', [0, 0, 0, 1])).T + np.array(entity.get('position', [0, 0, 0]), float)

def decide(entity, sc, start, ground_y):
    """(shape, body, triangles, reason) for one entity; shape None = no collider."""
    name = entity.get('name', ''); mesh_name = entity.get('mesh'); both = '%s %s' % (name, mesh_name)
    wanted = entity.get('collider')
    if wanted == 'none': return None, None, 0, 'the entity says none'
    if not isinstance(mesh_name, str) or sc.mesh(mesh_name) is None: return None, None, 0, 'no mesh'
    verts, tris = sc.mesh(mesh_name)
    if not len(verts): return None, None, 0, 'empty mesh'
    world = _placed(entity, verts); lo, hi = world.min(0), world.max(0); size = hi - lo
    entry = sc.meshes[mesh_name]
    static = {"type": "static", "by": MARK}
    def box():
        llo, lhi = verts.min(0), verts.max(0)
        return dict(static, shape="box", size=[round(float(c), 4) for c in np.maximum(lhi - llo, 0.02)], center=[round(float(c), 4) for c in (llo + lhi) / 2])
    if wanted == 'box': return 'box', box(), 0, 'the entity says box'
    if wanted == 'hull': return 'hull', dict(static, shape="hull"), 0, 'the entity says hull'
    if wanted == 'mesh': return 'mesh', dict(static, shape="mesh"), len(tris), 'the entity says mesh'
    # the ground plane: a thick slab whose top is the plane
    if entry.get('primitive') == 'plane' and min(size[0], size[2]) >= 1000:
        s = entry.get('size', [1, 1]); sx, sz = float(s[0]), float(s[-1])
        return 'box', dict(static, shape="box", size=[sx, 2.0, sz], center=[0, -1.0, 0]), 0, 'the ground: a slab under the plane'
    if NONE_NAMES.search(name) or NONE_MESHES.search(mesh_name): return None, None, 0, 'dressing'
    nearest = np.hypot(*np.maximum(0, np.maximum(lo[[0, 2]] - start[[0, 2]], start[[0, 2]] - hi[[0, 2]])))
    if nearest > REACH: return None, None, 0, 'backdrop, %.0f m away' % nearest
    if lo[1] - ground_y > REACH_UP: return None, None, 0, 'out of reach, %.1f m up' % (lo[1] - ground_y)
    flat = size[1] < 0.02
    if flat:
        if max(size[0], size[2]) >= 4 and abs(hi[1] - ground_y) < 0.5: return 'mesh', dict(static, shape="mesh"), len(tris), 'ground paint'
        return None, None, 0, 'a flat card'
    if hi[1] - ground_y < MIN_HEIGHT: return None, None, 0, 'under %.2f m tall' % MIN_HEIGHT
    if size.max() < MIN_SIZE: return None, None, 0, 'tiny'
    if BOX_NAMES.search(both): return 'box', box(), 0, 'a box of its bounds'
    if HULL_NAMES.search(both): return 'hull', dict(static, shape="hull"), 0, 'a hull'
    if PLANT_NAMES.search(both):
        if hi[1] - ground_y < 0.8: return None, None, 0, 'a low plant'
        return 'mesh', dict(static, shape="mesh"), len(tris), 'a plant'
    if SMALL_HULL_NAMES.search(both) and size.max() <= SMALL: return 'hull', dict(static, shape="hull"), 0, 'a small one: a hull'
    return 'mesh', dict(static, shape="mesh"), len(tris), 'its triangles'

def add(scene, base=ROOT, listing=None):
    """Give the scene's entities their bodies (in place). Returns the counts: bodies by shape, mesh shapes, triangles."""
    sc = Scene(scene, base)
    entities = scene.get('entities', [])
    walker = next((e for e in entities if any(c.get('type') == 'FpsCamera' for c in e.get('components', []))), None)
    start = np.array(walker.get('position', [0, 0, 0]) if walker else scene.get('camera', {}).get('position', [0, 0, 0]), float)
    ground = next((e for e in entities if sc.meshes.get(e.get('mesh'), {}).get('primitive') == 'plane' and min(sc.meshes[e['mesh']].get('size', [0])) >= 1000), None)
    ground_y = float(ground['position'][1]) if ground else float(start[1])
    report = {"bodies": 0, "box": 0, "hull": 0, "mesh": 0, "meshShapes": 0, "hullShapes": 0, "triangles": 0, "none": 0, "player": 0}
    shapes = {}; hulls = {}
    for e in entities:
        if isinstance(e.get('body'), dict) and e['body'].get('by') != MARK:
            report["bodies"] += 1
            if listing is not None: listing.append((e, 'kept', 'a body written by hand'))
            continue
        e.pop('body', None)
        if e is walker:
            e['body'] = player_body(next(c for c in e['components'] if c.get('type') == 'FpsCamera'), base)
            report["bodies"] += 1; report["player"] += 1
            if listing is not None: listing.append((e, 'capsule', 'the walker'))
            continue
        shape, body, triangles, reason = decide(e, sc, start, ground_y)
        key = (e.get('mesh'), tuple(round(float(c), 4) for c in e.get('scale', [1, 1, 1])))
        if shape == 'hull' and key not in hulls and len(hulls) >= MAX_HULLS:
            verts = sc.mesh(e['mesh'])[0]; llo, lhi = verts.min(0), verts.max(0)
            shape = 'box'; reason = 'a box: the hull table is full'
            body = {"type": "static", "by": MARK, "shape": "box", "size": [round(float(c), 4) for c in np.maximum(lhi - llo, 0.02)], "center": [round(float(c), 4) for c in (llo + lhi) / 2]}
        if listing is not None: listing.append((e, shape or 'none', reason))
        if not shape: report["none"] += 1; continue
        e['body'] = body
        report["bodies"] += 1; report[shape] += 1
        if shape == 'hull': hulls[key] = 1
        if shape == 'mesh' and key not in shapes:      # the engine keeps one copy of a model per scale
            shapes[key] = triangles; report["triangles"] += triangles
    report["meshShapes"] = len(shapes); report["hullShapes"] = len(hulls)
    return report

def fmt(sc):
    """The scene file as the generators write it: one line per material, mesh and entity."""
    out = ['{']
    keys = list(sc.keys())
    for n, key in enumerate(keys):
        comma = ',' if n < len(keys) - 1 else ''
        value = sc[key]
        if key == 'environment' and isinstance(value, dict):
            out += [' "environment": {']
            items = list(value.items())
            out += ['  ' + json.dumps(k) + ': ' + json.dumps(v) + (',' if i < len(items) - 1 else '') for i, (k, v) in enumerate(items)]
            out += [' }' + comma]
        elif key in ('materials', 'meshes', 'entities') and isinstance(value, list):
            out += [' "%s": [' % key]
            out += ['  ' + json.dumps(x) + (',' if i < len(value) - 1 else '') for i, x in enumerate(value)]
            out += [' ]' + comma]
        else: out += [' ' + json.dumps(key) + ': ' + json.dumps(value) + comma]
    out += ['}']
    return '\n'.join(out) + '\n'

def _style(text, scene):
    """How a scene file is written, to write it back the same way: the generators' lines, or plain indented JSON."""
    for indent in (1, 2, 4):
        for tail in ('', '\n'):
            if json.dumps(scene, indent=indent) + tail == text: return lambda sc, i=indent, t=tail: json.dumps(sc, indent=i) + t
    return fmt

def raise_capacities(reports, project=os.path.join(ROOT, 'project.json'), write=True):
    """project.json "sgpu.physics": room for the largest scene (one physics world serves whichever scene is loaded)."""
    def pow2(n):
        p = 1
        while p < n: p *= 2
        return p
    need = {"maxBodies": pow2(max([r["bodies"] for r in reports] + [1]) + 64),
            "maxMeshTriangles": pow2(int(max([r["triangles"] for r in reports] + [1]) * 1.25)),
            "maxMeshes": pow2(max([r["meshShapes"] for r in reports] + [1]) + 16),
            "maxQueries": 64}
    if not os.path.exists(project): return need
    text = open(project).read(); doc = json.loads(text)
    physics = dict(doc.get('sgpu', {}).get('physics', {}))
    wanted = dict(physics)
    for key, value in need.items(): wanted[key] = max(int(physics.get(key, 0)), value)
    wanted.setdefault("cellSize", 4.0)       # the worlds are made of things several metres across (src/physics/README.md)
    # One body ever moves here (the walker), so the step is all fixed cost: a dispatch is some 40 microseconds on Apple
    # GPUs. No ragdoll pool (its joints add 15 passes a step), bodies sleep one by one (islands add 9), two substeps.
    wanted.setdefault("maxRagdolls", 0)
    wanted.setdefault("sleep", "body")
    wanted.setdefault("substeps", 2)
    if wanted != physics and write:
        line = '"physics": ' + json.dumps(wanted)
        if '"physics"' in text: text = re.sub(r'"physics"\s*:\s*\{[^}]*\}', line, text)
        else: text = re.sub(r'("sgpu"\s*:\s*\{)\s*', lambda m: m.group(1) + ' ' + line + ',\n            ', text, count=1)
        json.loads(text)
        open(project, 'w').write(text)
    return wanted

def raise_capacities_for(root=ROOT, report=None):
    """A generator's call: the project's capacities cover the scene it just built (its report) and the others on disk."""
    reports = [add(json.load(open(p)), root) for p in scene_files(root) if os.path.exists(p)] + ([report] if report else [])
    return raise_capacities(reports, os.path.join(root, 'project.json'))

# ---------------------------------------------------------------- probing (tests/frontier/run.mjs)
class World:
    """A scene's colliders as triangles in the game's space (inches, x forward, y left, z up): meshes exactly, boxes
    as their six sides, hulls as the model they wrap (the engine's hull is a little inside it)."""
    def __init__(self, scene, base):
        sc = Scene(scene, base); soup = []; self.names = []; self.hull = []
        corners = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float)
        sides = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
        for e in scene.get('entities', []):
            body = e.get('body')
            if not isinstance(body, dict) or body.get('type') != 'static' or sc.mesh(e.get('mesh')) is None: continue
            verts, tris = sc.mesh(e['mesh'])
            if body.get('shape') == 'box': verts, tris = corners * np.array(body['size'], float) / 2 + np.array(body.get('center', [0, 0, 0]), float), sides
            w = _placed(e, verts)
            w = np.stack([-w[:, 2], -w[:, 0], w[:, 1]], 1) / INCH
            soup.append(w[tris]); self.names += [e.get('name', '')] * len(tris); self.hull += [body.get('shape') == 'hull'] * len(tris)
        self.tris = np.concatenate(soup); self.lo = self.tris.min(1); self.hi = self.tris.max(1); self.hull = np.array(self.hull)

    def ground(self, x, y, z, step):
        """(height, name) of the highest surface under (x, y) that is no more than a step above z."""
        best = (None, None)
        near = (self.lo[:, 0] <= x) & (self.hi[:, 0] >= x) & (self.lo[:, 1] <= y) & (self.hi[:, 1] >= y) & (self.lo[:, 2] <= z + step)
        for i in np.nonzero(near)[0]:
            a, b, c = self.tris[i]
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-9: continue
            u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d; v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d
            if u < -1e-6 or v < -1e-6 or u + v > 1 + 1e-6: continue
            h = u * a[2] + v * b[2] + (1 - u - v) * c[2]
            if h <= z + step and (best[0] is None or h > best[0]): best = (float(h), self.names[i])
        return best

    def clearance(self, points, reach=40.0):
        """(distance, name) from the nearest of the points to the nearest collider surface that is not a hull."""
        best = (reach, None)
        for q in points:
            near = np.nonzero(np.all(self.lo <= q + reach, 1) & np.all(self.hi >= q - reach, 1) & ~self.hull)[0]
            for i in near:
                d = _point_triangle(q, *self.tris[i])
                if d < best[0]: best = (float(d), self.names[i])
        return best

def _point_triangle(p, a, b, c):
    """Distance from a point to a triangle (Ericson, Real-Time Collision Detection 5.1.5)."""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = ab @ ap, ac @ ap
    if d1 <= 0 and d2 <= 0: return np.linalg.norm(ap)
    bp = p - b; d3, d4 = ab @ bp, ac @ bp
    if d3 >= 0 and d4 <= d3: return np.linalg.norm(bp)
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0: return np.linalg.norm(ap - ab * (d1 / (d1 - d3)))
    cp = p - c; d5, d6 = ab @ cp, ac @ cp
    if d6 >= 0 and d5 <= d6: return np.linalg.norm(cp)
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0: return np.linalg.norm(ap - ac * (d2 / (d2 - d6)))
    va = d3 * d6 - d5 * d4
    if va <= 0 and d4 - d3 >= 0 and d5 - d6 >= 0: return np.linalg.norm(bp - (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))))
    n = np.cross(ab, ac)
    return abs(n @ ap) / max(np.linalg.norm(n), 1e-12)

def probe(path, feet):
    """Where a walker's feet (inches) stand in a scene: the ground under them and how far the capsule's axis is from
    the nearest wall. JSON on stdout: {"ground", "on", "clearance", "near", "radius", "step"} (inches)."""
    scene = json.load(open(path)); base = os.path.dirname(os.path.abspath(path))
    walker = next((e for e in scene.get('entities', []) if isinstance(e.get('body'), dict) and e['body'].get('shape') == 'capsule'), None)
    body = walker['body'] if walker else player_body({}, base)
    radius = body['radius'] / INCH; low = body['start'][1] / INCH; high = body['end'][1] / INCH; step = low - radius
    world = World(scene, base); out = []
    for x, y, z in feet:
        height, on = world.ground(x, y, z, step + 1.0)
        axis = [np.array([x, y, z + low + (high - low) * t]) for t in (0, 0.25, 0.5, 0.75, 1)]
        distance, near = world.clearance(axis)
        out.append({"ground": height, "on": on, "clearance": round(distance, 3), "near": near, "radius": round(radius, 3), "step": round(step, 3)})
    print(json.dumps(out))

def scene_files(root=ROOT):
    doc = json.load(open(os.path.join(root, 'project.json')))
    return [os.path.join(root, f) for f in doc.get('sgpu', {}).get('scenes', {}).values()]

def main(argv):
    if '--probe' in argv:      # --probe scene.json x,y,z [x,y,z ...]
        rest = [a for a in argv if a != '--probe']
        return probe(rest[0], [[float(c) for c in a.split(',')] for a in rest[1:]])
    check = '--check' in argv; listing = [] if '--list' in argv else None
    files = [os.path.abspath(a) for a in argv if not a.startswith('--')] or scene_files()
    reports = {}
    for path in files:
        before = open(path).read(); scene = json.loads(before)
        if listing is not None: del listing[:]
        write = _style(before, scene)
        report = add(scene, os.path.dirname(path), listing); reports[path] = report
        after = write(scene)
        changed = json.loads(after) != json.loads(before)
        if changed and not check and listing is None: open(path, 'w').write(after)
        if listing is not None:
            for e, shape, reason in listing: print('%-8s %-34s %-42s %s' % (shape, str(e.get('name'))[:34], str(e.get('mesh'))[:42], reason))
        print('%-14s %4d bodies: %d box, %d hull (%d shapes), %d mesh (%d shapes, %d triangles), the walker %s; %d entities without%s' % (
            os.path.basename(path), report["bodies"], report["box"], report["hull"], report["hullShapes"], report["mesh"], report["meshShapes"],
            report["triangles"], 'has a capsule' if report["player"] else 'is missing', report["none"],
            '' if not changed else ' (would change)' if check or listing is not None else ' (written)'))
    # the capacities cover every scene of the project the files belong to, not only the ones just written
    root = os.path.dirname(files[0])
    if os.path.exists(os.path.join(root, 'project.json')):
        for path in scene_files(root):
            if path not in reports and os.path.exists(path): reports[path] = add(json.load(open(path)), root)
        print('project.json sgpu.physics:', json.dumps(raise_capacities(list(reports.values()), os.path.join(root, 'project.json'), write=not check and listing is None)))

if __name__ == '__main__':
    main(sys.argv[1:])
