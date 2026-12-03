"""A place made into meshes and put into the scene, as one step of undo."""
import datetime
import glob
import json
import math
import os
import time

import numpy as np
from pydelatin import Delatin
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union
from shapely.prepared import prep

import houses
import paint
from glb import Builder

PLAYER = {"name": "Player", "components": [{"type": "Walker"}],
          "body": {"type": "dynamic", "shape": "capsule", "radius": .3, "start": [0, .7, 0], "end": [0, 1.2, 0], "mass": 80, "friction": 0, "restitution": 0,
                   "gravity_scale": 0, "lock_rotation": True}}
SURFACES = ["grass", "sand", "asphalt", "plaster", "paving", "brick", "tiles"]
TREES = {"broad": ["Oak Medium", "Ash Medium", "Aspen Medium"], "needle": ["Pine Medium"]}


def light(call, lat, lon, hour, season, half=240):
    """The sun where it stands there at that hour, and a sky to go with it."""
    year = datetime.date.today().year
    day = {"Spring": "%d-04-15", "Summer": "%d-07-01", "Autumn": "%d-10-15", "Winter": "%d-01-15"}[season] % year
    s = call("mapwork", "sun", lat=lat, lon=lon, hour=hour, day=day)
    real = s["height"]
    h = math.radians(max(4.0, real))
    b = math.radians(s["bearing"])
    direction = [-math.sin(b) * math.cos(h), -math.sin(h), math.cos(b) * math.cos(h)]        # east is +x, north is -z
    low = max(0.0, min(1.0, 1 - (real - 6) / 34))                                            # 1 at the horizon
    up = max(0.0, min(1.0, (real + 4) / 12))                                                 # 0 once it has set
    mix = lambda a, b, t: [round(p + (q - p) * t, 4) for p, q in zip(a, b)]
    horizon = mix([.10, .13, .22], mix([.60, .76, .90], [1, .72, .46], low), up)
    return {
        "sky_top": mix([.012, .02, .06], mix([.09, .30, .74], [.12, .24, .56], low), up), "sky_horizon": horizon, "sky_ground": mix([.04, .04, .05], [.32, .31, .28], up),
        "ambient": mix([.035, .045, .085], mix([.33, .38, .46], [.25, .27, .36], low), up), "exposure": 1.1, "tonemap": "agx", "tonemapSaturation": 1.26,
        "sun": {"direction": [round(v, 4) for v in direction], "color": mix([1, .95, .87], [1, .70, .44], low), "intensity": round(.25 + (4.6 + low * .8) * up, 3), "size": .8, "shadows": True},
        "fog": {"color": mix([.08, .10, .17], mix([.70, .81, .92], [.90, .74, .60], low), up), "density": .0004 if half <= 600 else .00002, "start": 120 if half <= 600 else half * .5, "heightFalloff": .004},
        "shadows": {"distance": max(170, min(700, half * .3)), "bias": .05, "normalBias": .06, "softness": 1.2, "strength": 1}, "bloom": {"enabled": True, "intensity": .04, "threshold": 1.1, "knee": .4}}


def pave(m, place, shapes, material, lift, scale, cell=6.0):
    for shape in shapes:
        ready, (x0, z0, x1, z1) = prep(shape), shape.bounds
        for i in range(int(x0 // cell), int(x1 // cell) + 1):
            for j in range(int(z0 // cell), int(z1 // cell) + 1):
                sq = box(i * cell, j * cell, (i + 1) * cell, (j + 1) * cell)
                if not ready.intersects(sq):
                    continue
                cut = sq if ready.contains(sq) else shape.intersection(sq)
                for g in getattr(cut, "geoms", [cut]):
                    if g.geom_type != "Polygon" or g.area < 4e-3:
                        continue
                    g = orient(g)
                    xz, tri = houses.fill([r.coords[:-1] for r in [g.exterior, *g.interiors]])
                    if not len(tri):
                        continue
                    n = np.column_stack([-place.sample(place.gx, xz[:, 0], xz[:, 1]), np.ones(len(xz)), -place.sample(place.gz, xz[:, 0], xz[:, 1])])
                    n /= np.linalg.norm(n, axis=1, keepdims=True)
                    m.add(material, np.column_stack([xz[:, 0], place.at(xz[:, 0], xz[:, 1]) + lift, xz[:, 1]]), n, xz * scale, houses.up(xz, tri))


def kerbs(m, place):
    for p in place.road:
        for ring in [p.exterior, *p.interiors]:
            q = np.array(LineString(ring.coords).simplify(.12).segmentize(6.0).coords)
            y = place.at(q[:, 0], q[:, 1])
            for k in range(len(q) - 1):
                a, c = houses.P3(q[k][0], q[k][1], y[k] + .02), houses.P3(q[k + 1][0], q[k + 1][1], y[k + 1] + .02)
                lift = np.array([0, .2, 0])
                d = q[k + 1] - q[k]
                inside = p.contains(Point((q[k] + q[k + 1]) / 2 + np.array([-d[1], d[0]]) / max(np.hypot(*d), 1e-6) * .05))
                m.quad("kerb", *((a, c, c + lift, a + lift) if inside else (c, a, a + lift, c + lift)))


def terrain(m, place, tx, tz, picture):
    k = (place.n - 1) // paint.tiles(place)
    x0, z0 = tx * k, tz * k
    ground = place.h + place.under
    part = ground[z0:z0 + k + 1, x0:x0 + k + 1]
    d = Delatin(np.ascontiguousarray(part.astype("f4")), max_error=.03 if place.half <= 600 or not place.fine else .1)
    v, t = np.asarray(d.vertices), np.asarray(d.triangles).copy()
    # pydelatin's rows may run either way: take the reading that gives back its own heights
    best = None
    for gz in (v[:, 1], k - v[:, 1]):
        ix, iz = np.rint(v[:, 0]).astype(int), np.rint(gz).astype(int)
        err = np.abs(part[iz, ix] - v[:, 2]).mean()
        if best is None or err < best[0]:
            best = (err, ix, iz)
    ix, iz = best[1] + x0, best[2] + z0
    p = np.column_stack([ix * place.STEP - place.half, ground[iz, ix], iz * place.STEP - place.half])
    n = np.column_stack([-place.gx[iz, ix], np.ones(len(p)), -place.gz[iz, ix]])
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    uv = np.clip(np.column_stack([(ix - x0) / k, (iz - z0) / k]), .0006, .9994)
    flip = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])[:, 1] < 0
    t[flip] = t[flip][:, ::-1]
    wet = place.wet[iz, ix][t].all(1) if place.wet is not None else np.zeros(len(t), bool)
    for which, look in ((~wet, "ground"), (wet, "sea")):
        if which.any():
            m.add(look, p, n, uv, t[which])
    half = {(int(a), int(b)) for f in t for a, b in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0]))}
    for a, b in [e for e in half if (e[1], e[0]) not in half]:         # a skirt hides the hairlines between tiles
        q = [p[a], p[b], p[b] - [0, 3, 0], p[a] - [0, 3, 0]]
        m.add("ground", q, [n[a], n[b], n[b], n[a]], [uv[a], uv[b], uv[b], uv[a]], [0, 2, 1, 0, 3, 2])


def grow(call, season, folder, name, meshes):
    leaves = {"Spring": ((.44, .58, .22), (.60, .62, .32)), "Summer": ((.25, .41, .14), (.36, .49, .18)), "Autumn": ((.70, .36, .10), (.78, .54, .14)), "Winter": ((.46, .42, .36), (.58, .56, .52))}[season]
    out = {}
    for group, presets in TREES.items():
        for i, preset in enumerate(presets):
            raw = os.path.join(folder, name + "-tree.json")
            call("mapwork", "tree", preset=preset, seed=11 + i, file=raw)
            t = json.load(open(raw))
            os.remove(raw)
            bark, lp = t["bark"], np.array(t["leaves"]["position"], "f4").reshape(-1, 4, 3)
            pos = np.array(bark["position"], "f4").reshape(-1, 3)
            most = 280
            if len(lp) > most:
                pick = np.random.default_rng(i).choice(len(lp), most, replace=False)
                mid = lp[pick].mean(1, keepdims=True)
                lp = mid + (lp[pick] - mid) * min(1.9, math.sqrt(len(lp) / most))
            tall = max(float(pos[:, 1].max()), float(lp[..., 1].max()))
            k = {"broad": 8.5, "needle": 11.0}[group] * (1 + .12 * i) / tall
            m = Builder()
            m.add("bark", pos * k, np.array(bark["normal"], "f4").reshape(-1, 3), np.zeros((len(pos), 2)), bark["index"])
            mid = lp.mean(1, keepdims=True)
            kite = np.stack([(lp[:, j] + lp[:, (j + 1) % 4]) / 2 for j in range(4)], 1)
            kite = mid + (kite - mid) * 1.06
            n = mid[:, 0] - np.array([0, float(lp[..., 1].mean()) * .86, 0])
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6) + [0, .35, 0]
            n /= np.linalg.norm(n, axis=1, keepdims=True)
            shade = np.random.default_rng(i).random(len(kite)) < .45
            for which, tone in ((shade, "leaf-a"), (~shade, "leaf-b")):
                f = kite[which]
                o = np.arange(len(f))[:, None] * 4
                m.add(tone, f.reshape(-1, 3) * k, np.repeat(n[which], 4, 0), np.zeros((len(f) * 4, 2)), np.concatenate([o + [0, 1, 2], o + [0, 2, 3], o + [2, 1, 0], o + [3, 2, 0]], 1))
            green = ((.12, .26, .16), (.18, .33, .19)) if group == "needle" else leaves
            file = "%s-tree-%s-%d.glb" % (name, group, i)
            m.save(os.path.join(folder, file), {"bark": {"color": houses.lin((.36, .28, .21))}, "leaf-a": {"color": houses.lin(green[0])}, "leaf-b": {"color": houses.lin(green[1])}})
            meshes.append({"name": file[:-4], "gltf": "generated/real-place/" + file})
            out.setdefault(group, []).append(file[:-4])
    return out


def woods(place, put, season):
    """A forest as a few meshes: a trunk and a crown of a dozen faces for every tree."""
    f = place.forest
    if not len(f):
        return
    y = place.at(f[:, 0], f[:, 1]) - .15
    span = place.half / 4
    keys = ((f[:, 0] + place.half) // span).astype(int) * 64 + ((f[:, 1] + place.half) // span).astype(int)
    ring = [(math.cos(i * math.pi / 3), math.sin(i * math.pi / 3)) for i in range(6)]

    def solid(levels):
        """(radius, height) rings from the bottom up, closed at both ends."""
        p, t = [(0, levels[0][1], 0)], []
        for k, (rad, h) in enumerate(levels):
            turn = [(math.cos((i + k * .5) * math.pi / 3), math.sin((i + k * .5) * math.pi / 3)) for i in range(6)]
            p += [(rad * a, h, rad * b) for a, b in turn]
        p.append((0, levels[-1][1] + .06, 0))
        for i in range(6):
            t.append((0, 1 + i, 1 + (i + 1) % 6))
            for k in range(len(levels) - 1):
                a, b = 1 + k * 6 + i, 1 + k * 6 + (i + 1) % 6
                t += [(a, a + 6, b), (b, a + 6, b + 6)]
            t.append((len(p) - 1, len(p) - 2 - (5 - (i + 1) % 6), len(p) - 2 - (5 - i)))
        p = np.array(p, float)
        mid = np.array([0, (levels[0][1] + levels[-1][1]) / 2, 0])
        n = p - mid + [0, .12, 0]
        return p, n / np.linalg.norm(n, axis=1, keepdims=True), np.array(t)
    shapes = {"spruce": solid([(.17, .12), (.13, .38), (.07, .70), (.01, .96)]), "pine": solid([(.07, .50), (.16, .66), (.15, .84), (.05, .97)]), "birch": solid([(.08, .26), (.19, .46), (.17, .72), (.06, .95)])}
    leaf = {"Spring": (.40, .54, .20), "Summer": (.27, .41, .15), "Autumn": (.74, .52, .14), "Winter": (.46, .42, .38)}[season]
    looks = {"spruce": {"color": houses.lin((.13, .25, .15)), "rough": 1}, "pine": {"color": houses.lin((.21, .32, .17)), "rough": 1}, "birch": {"color": houses.lin(leaf), "rough": 1}, "trunk": {"color": houses.lin((.36, .28, .21)), "rough": 1}}
    for i, key in enumerate(np.unique(keys)):
        m = Builder()
        here = keys == key
        for name, lo, hi in (("spruce", 0, .38), ("pine", .38, .72), ("birch", .72, 1.01)):
            pick = here & (f[:, 3] >= lo) & (f[:, 3] < hi)
            s, h = f[pick], y[pick]
            if not len(s):
                continue
            a = s[:, 3] * 997
            c, q = np.cos(a)[:, None], np.sin(a)[:, None]

            def stand(p, n, t, look, wide):
                P = np.stack([(p[:, 0] * c - p[:, 2] * q) * s[:, 2:3] * wide + s[:, :1], p[:, 1] * s[:, 2:3] + h[:, None], (p[:, 0] * q + p[:, 2] * c) * s[:, 2:3] * wide + s[:, 1:2]], 2)
                N = np.stack([n[:, 0] * c - n[:, 2] * q, np.broadcast_to(n[:, 1], (len(s), len(n))), n[:, 0] * q + n[:, 2] * c], 2)
                m.add(look, P.reshape(-1, 3), N.reshape(-1, 3), np.zeros((P.shape[0] * P.shape[1], 2)), (t[None] + np.arange(len(s))[:, None, None] * len(p)))
            stand(*shapes[name], name, 1)
            tri = [(math.cos(k * 2.0944) * .018, math.sin(k * 2.0944) * .018) for k in range(3)]
            top = {"spruce": .2, "pine": .55, "birch": .34}[name]
            tp = np.array([(u, 0, v) for u, v in tri] + [(u, top, v) for u, v in tri])
            tn = np.array([(u, 0, v) for u, v in tri] * 2) / .018
            stand(tp, tn, np.array([t for k in range(3) for t in ((k, k + 3, (k + 1) % 3), ((k + 1) % 3, k + 3, (k + 1) % 3 + 3))]), "trunk", 1)
        put("Forest %d" % (i + 1), m, looks, False)


def roofs(place, call):
    todo = []
    for b in place.buildings:
        if b["roof"] == "flat":
            continue
        # an overhang where there is room for one: none towards a neighbour it would push into
        out = .12 if b["dense"] > .45 else .35
        g = b["shape"].buffer(out, join_style=2, mitre_limit=1.6).simplify(.05)
        g = g if g.geom_type == "Polygon" and g.is_valid else b["shape"]
        g = orient(g)
        b["eave_rings"] = [[list(p) for p in r.coords[:-1]] for r in [g.exterior, *g.interiors]]
        todo.append(b)
    for i in range(0, len(todo), 60):
        for b, r in zip(todo[i:i + 60], call("mapwork", "roofs", outlines=[b["eave_rings"] for b in todo[i:i + 60]])["roofs"]):
            b["shape_roof"] = r


def build(place, trees, p, project, call, progress):
    folder = os.path.join(project, "generated", "real-place")
    os.makedirs(folder, exist_ok=True)
    name = "%x" % int(time.time() * 10)
    surfaces = {}
    for i, kind in enumerate(SURFACES):
        progress(.02 + .06 * i / len(SURFACES), "Painting surfaces")
        surfaces[kind] = os.path.join(folder, "surface-%s.png" % kind)
        if not os.path.exists(surfaces[kind]):
            call("surfaces", "paint", kind=kind, seed=17, size=256, file=surfaces[kind])
    pictures = {k: os.path.basename(v) for k, v in surfaces.items()}
    progress(.08, "Shaping roofs")
    roofs(place, call)
    meshes, entities = [], []

    def put(title, m, looks, solid=True):
        if m.empty():
            return
        file = "%s-%s.glb" % (name, title.lower().replace(" ", "-"))
        m.save(os.path.join(folder, file), looks)
        meshes.append({"name": file[:-4], "gltf": "generated/real-place/" + file})
        entities.append(dict({"name": title, "position": [0, 0, 0], "mesh": file[:-4]}, **({"body": {"type": "static", "shape": "mesh"}} if solid else {})))
    ground = paint.ground(place, p["season"], surfaces, folder, name, lambda t: progress(.16 + .24 * t, "Painting the ground"))
    for (tx, tz), picture in ground.items():
        m = Builder()
        terrain(m, place, tx, tz, picture)
        put("Ground %d-%d" % (tx + 1, tz + 1), m, {"ground": {"color": (1, 1, 1), "rough": .97, "picture": picture}, "sea": {"color": (1, 1, 1), "rough": .32, "picture": picture}})
    if place.wet is not None:                                              # the sea goes on to the horizon
        m, h, far = Builder(), place.half, max(place.half * 3, 3000)
        edge = [-far, -h, h, far]
        for i in range(3):
            for j in range(3):
                if (i, j) != (1, 1):
                    m.add("sea", [[edge[i + a], -.15, edge[j + b]] for a, b in ((0, 0), (0, 1), (1, 1), (1, 0))], [[0, 1, 0]] * 4, [[0, 0]] * 4, [0, 1, 2, 0, 2, 3])
        put("Sea", m, {"sea": {"color": houses.lin(paint.DEEP), "rough": .32}})
    looks = houses.materials(pictures)
    progress(.42, "Laying streets")
    m = Builder()
    fine = 3.0 if place.fine else 6.0
    pave(m, place, place.road, "road", .08, .18, fine)
    if place.town:
        kerbs(m, place)
    put("Roads", m, looks)
    m = Builder()
    pave(m, place, place.walk, "walk", .16 if place.town else .07, .26, fine)
    put("Pavements", m, looks)
    for b in place.buildings:
        b["shape_roof"] = b.get("shape_roof")
    t, blocks = houses.Town(place, place.half <= 310), {}
    for b in place.buildings:
        blocks.setdefault((int(b["c"][0] // 64), int(b["c"][1] // 64)), []).append(b)
    for i, (key, some) in enumerate(sorted(blocks.items())):
        progress(.46 + .44 * i / len(blocks), "Building houses")
        m = Builder()
        for b in some:
            t.build(m, b, looks, pictures)
        put("Houses %d" % (i + 1), m, looks)
    progress(.91, "Growing trees")
    woods(place, put, p["season"])
    kinds = grow(call, p["season"], folder, name, meshes)
    r = np.random.default_rng(8)
    for (x, z, s, needle), y in zip(trees, place.at([t[0] for t in trees], [t[1] for t in trees]) if trees else []):
        group, a = kinds["needle" if needle else "broad"], r.uniform(0, math.pi)
        entities.append({"name": "Tree", "position": [round(float(x), 2), round(float(y) - .1, 2), round(float(z), 2)], "mesh": group[int(r.integers(len(group)))],
                         "rotation": [0, round(math.sin(a), 4), 0, round(math.cos(a), 4)], "scale": [round(float(s), 3)] * 3})
    # files of the last builds stay: undo brings their scene back
    groups = {}
    for f in glob.glob(os.path.join(folder, "*")):
        head = os.path.basename(f).split("-")[0]
        if head not in ("surface", "map", "credits.txt"):
            groups.setdefault(head, []).append(f)
    for head in sorted(groups)[:-4]:
        for f in groups[head]:
            os.remove(f)
    sx, sz = place.start()
    sy = float(place.at(sx, sz))
    reach = min(place.half * .9, 230) if place.half <= 600 else place.half * .9
    if place.half > 600:
        camera_at, sy = [0, 0], float(place.at(0, 0))
    else:
        camera_at = [sx, sz]
    camera = {"position": [round(camera_at[0] + reach * .55, 2), round(sy + reach * (.42 if place.half <= 600 else .85), 2), round(camera_at[1] + reach * .75, 2)], "target": [round(camera_at[0], 2), round(sy + 4, 2), round(camera_at[1], 2)], "fov": 55, "near": .1 if place.half <= 600 else .4, "far": max(4000, place.half * 6)}
    return meshes, entities, camera, [round(sx, 2), round(float(place.at(sx, sz)) + .5, 2), round(sz, 2)]
