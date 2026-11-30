"""Builds a whole world: asks the specialists, writes the meshes and pictures, and puts them in the scene file."""
import glob
import hashlib
import json
import math
import os

import numpy as np
from pydelatin import Delatin
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union
from shapely.prepared import prep

import paint
import town
from glb import Builder
from land import HALF, N, STEP, Land, fbm, smooth

SURFACES = ["grass", "rock", "sand", "snow", "asphalt", "plaster", "paving", "brick", "tiles"]
FIRST_ID = 100000
TREES = {"broad": ["Oak Medium", "Ash Medium", "Aspen Medium"], "needle": ["Pine Medium", "Pine Small"]}
LIGHT = {
    "Morning": dict(sky_top=[.16, .36, .72], sky_horizon=[.92, .80, .66], color=[1, .84, .64], intensity=4.2, direction=[.74, -.42, -.52], fog=[.88, .82, .74], density=.00038, ambient=[.26, .30, .38]),
    "Midday": dict(sky_top=[.09, .32, .78], sky_horizon=[.58, .76, .92], color=[1, .95, .86], intensity=4.6, direction=[-.42, -.78, -.46], fog=[.68, .81, .93], density=.00022, ambient=[.32, .37, .45]),
    "Golden hour": dict(sky_top=[.10, .26, .60], sky_horizon=[.98, .74, .50], color=[1, .74, .48], intensity=6.0, direction=[-.76, -.40, .50], fog=[.86, .72, .60], density=.00032, ambient=[.25, .28, .38]),
    "Overcast": dict(sky_top=[.46, .52, .58], sky_horizon=[.72, .75, .78], color=[.92, .95, 1], intensity=1.7, direction=[-.3, -.9, -.3], fog=[.70, .74, .78], density=.0008, ambient=[.36, .39, .43]),
}


class World:
    def __init__(self, project, call, progress):
        self.project, self.call, self.progress = project, call, progress
        self.folder = os.path.join(project, "generated")
        os.makedirs(self.folder, exist_ok=True)

    # ---- the plan: everything the map shows
    def plan(self, p, rules):
        self.progress(.03, "Shaping the land")
        self.land, self.made = Land(p), None
        if p["town"]:
            self.progress(.30, "Laying out streets")
            self.land.settle({"Small": 105, "Medium": 150, "Large": 205}[p["size"]])
            self.made = town.plan(self.land, p, self.call)
            self.progress(.42, "Designing houses")
            town.design(self.made, p, rules, self.call)
            for lot in self.made["lots"]:
                lot["shape"] = Polygon(lot["ring"])
        self.progress(.50, "Planting trees")
        self.trees = self.plant(p)

    def plant(self, p):
        r = np.random.default_rng(p["seed"] + 9)
        land, gap = self.land, 6.2
        k = int(2 * HALF / gap)
        gx, gz = np.meshgrid(np.arange(k), np.arange(k))
        x = ((gx + r.uniform(.1, .9, gx.shape)) * gap - HALF).ravel()
        z = ((gz + r.uniform(.1, .9, gz.shape)) * gap - HALF).ravel()
        wood = land.sample(fbm(r, 4, 5), x, z)
        h, slope = land.at(x, z), land.sample(land.slope, x, z)
        good = (h > 2.6) & (slope < .85) & (h < max(p["relief"] * .8, 60)) & (np.maximum(abs(x), abs(z)) < HALF - 5)
        chance = p["forest"] * (.03 + smooth(-.05, .40, wood + (p["forest"] - .5) * .5) * .95)
        far = np.ones(len(x), bool)
        if land.town:
            far = np.hypot(x - land.town[0], z - land.town[1]) > land.town[2] * 1.02
        pick = good & far & (r.random(len(x)) < chance)
        pick &= land.sample(land.water, x, z) < 9000
        out = [(float(x[i]), float(z[i]), float(r.uniform(.72, 1.25)), int(h[i] + r.normal(0, 12) > p["relief"] * .30)) for i in np.flatnonzero(pick)]
        r.shuffle(out)
        out = out[:2300]
        if self.made:                                   # gardens, and a few trees along the pavements
            busy = prep(unary_union([l["shape"].buffer(1.5) for l in self.made["lots"]] + self.made["road"]))
            for ring in self.made["gardens"]:
                g = Polygon(ring).buffer(-1.2)
                if g.is_empty:
                    continue
                a, b, c, d = g.bounds
                for _ in range(min(26, int(g.area / 46) + 1)):
                    q = Point(r.uniform(a, c), r.uniform(b, d))
                    if g.contains(q) and not busy.contains(q):
                        out.append((q.x, q.y, float(r.uniform(.45, .8)), 0))
        return [tuple(t) for t in out]

    # ---- the build: meshes, pictures and the scene
    def build(self, p):
        name = hashlib.sha1(json.dumps([p, os.urandom(4).hex()], sort_keys=True).encode()).hexdigest()[:8]
        surfaces = {}
        for i, kind in enumerate(SURFACES):
            self.progress(.52 + .12 * i / len(SURFACES), "Painting surfaces")
            file = os.path.join(self.folder, "surface-%s-%d.png" % (kind, p["seed"] % 7))
            if not os.path.exists(file):
                self.call("surfaces", "paint", kind=kind, seed=p["seed"] % 7 + 11, size=256, file=file)
            surfaces[kind] = file
        pictures = {k: os.path.basename(v) for k, v in surfaces.items()}
        ground = paint.ground(self.land, self.made, p, surfaces, self.folder, name, lambda t: self.progress(.64 + .16 * t, "Painting the ground"))

        meshes, entities = [], []

        def add(title, mesh, position=(0, 0, 0), **more):
            entities.append(dict({"name": title, "generated": True, "position": [round(float(v), 3) for v in position], "mesh": mesh}, **more))

        self.progress(.80, "Raising the land")
        for (tx, tz), picture in ground.items():
            b = Builder()
            self.terrain(b, tx, tz)
            file = "%s-land-%d-%d.glb" % (name, tx, tz)
            b.save(os.path.join(self.folder, file), {"ground": {"color": (1, 1, 1), "rough": .97, "picture": picture}})
            meshes.append({"name": file[:-4], "gltf": "generated/" + file})
            add("Land %d-%d" % (tx + 1, tz + 1), file[:-4], body={"type": "static", "shape": "mesh"})
        meshes.append({"name": "world-sea", "primitive": "plane", "size": [6000, 6000]})
        add("Sea", "world-sea", material="world-sea", castShadows=False)

        if self.made:
            looks, groups = town.materials(pictures), {}
            pavement = unary_union(self.made["pavement"])
            b = Builder()
            town.pave(b, self.land, self.made)
            file = name + "-streets.glb"
            b.save(os.path.join(self.folder, file), looks)
            meshes.append({"name": file[:-4], "gltf": "generated/" + file})
            add("Streets", file[:-4], body={"type": "static", "shape": "mesh"})
            for lot in self.made["lots"]:
                c = lot["shape"].centroid
                groups.setdefault((int(c.x // 48), int(c.y // 48)), []).append(lot)
            for i, (key, lots) in enumerate(sorted(groups.items())):
                self.progress(.82 + .10 * i / len(groups), "Building houses")
                b = Builder()
                for lot in lots:
                    town.build(b, lot, p, pavement)
                file = "%s-block-%d.glb" % (name, i)
                b.save(os.path.join(self.folder, file), looks)
                meshes.append({"name": file[:-4], "gltf": "generated/" + file})
                add("Houses %d" % (i + 1), file[:-4], body={"type": "static", "shape": "mesh"})

        self.progress(.93, "Growing trees")
        kinds = self.grow(p, meshes, name)
        r = np.random.default_rng(p["seed"] + 21)
        heights = self.land.at([t[0] for t in self.trees], [t[1] for t in self.trees]) if self.trees else []
        for i, ((x, z, s, needle), y) in enumerate(zip(self.trees, heights)):
            mesh = kinds["needle" if needle else "broad"]
            a = r.uniform(0, math.pi)
            add("Tree %d" % (i + 1), mesh[int(r.integers(len(mesh)))], (x, y - .15, z), rotation=[0, round(math.sin(a), 4), 0, round(math.cos(a), 4)], scale=[round(s, 3)] * 3)

        self.progress(.97, "Opening the world")
        self.write_scene(p, meshes, entities)
        for old in glob.glob(os.path.join(self.folder, "*")):
            if not os.path.basename(old).startswith((name, "surface-", "map-")):
                os.remove(old)
        houses = len(self.made["lots"]) if self.made else 0
        return {"houses": houses, "trees": len(self.trees)}

    def terrain(self, b, tx, tz):
        k = (N - 1) // paint.TILES
        part = self.land.h[tz * k:tz * k + k + 1, tx * k:tx * k + k + 1]
        d = Delatin(np.ascontiguousarray(part[::-1].astype("f4")), max_error=.16 if not self.land.town or math.hypot((tx + .5) * k * STEP - HALF - self.land.town[0], (tz + .5) * k * STEP - HALF - self.land.town[1]) > self.land.town[2] + 190 else .03)     # pydelatin counts rows from the bottom
        v = np.asarray(d.vertices)
        gx, gz = v[:, 0] + tx * k, (k - v[:, 1]) + tz * k
        ix, iz = np.rint(gx).astype(int), np.rint(gz).astype(int)
        # the row order of the triangulation is read back from its own heights
        if np.abs(self.land.h[iz, ix] - v[:, 2]).mean() > np.abs(self.land.h[np.rint(v[:, 1]).astype(int) + tz * k, ix] - v[:, 2]).mean():
            gz = v[:, 1] + tz * k
            iz = np.rint(gz).astype(int)
        y = self.land.h[iz, ix]
        p = np.column_stack([gx * STEP - HALF, y, gz * STEP - HALF])
        n = np.column_stack([-self.land.gx[iz, ix], np.ones(len(p)), -self.land.gz[iz, ix]])
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        uv = np.column_stack([(gx - tx * k) / k, (gz - tz * k) / k])
        t = np.asarray(d.triangles).copy()
        up = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])[:, 1] < 0
        t[up] = t[up][:, ::-1]
        b.add("ground", p, n, np.clip(uv, .0006, .9994), t)
        edges = {}                                       # a skirt hides the hairline gaps between tiles
        for tri in t:
            for i in range(3):
                e = (int(tri[i]), int(tri[(i + 1) % 3]))
                edges[e] = edges.get(e, 0) + 1
        rim = [e for e in edges if (e[1], e[0]) not in edges]
        q, qn, quv, qi = [], [], [], []
        for a, c in rim:
            o = len(q)
            q += [p[a], p[c], p[c] - [0, 2.5, 0], p[a] - [0, 2.5, 0]]
            qn += [n[a], n[c], n[c], n[a]]
            quv += [uv[a], uv[c], uv[c], uv[a]]
            qi += [o, o + 2, o + 1, o, o + 3, o + 2]
        b.add("ground", q, qn, np.clip(quv, .0006, .9994), qi)

    def grow(self, p, meshes, name):
        season = {"Spring": ((.42, .58, .20), (.60, .62, .30)), "Summer": ((.24, .42, .13), (.36, .50, .17)),
                  "Autumn": ((.72, .34, .08), (.80, .54, .12)), "Winter": ((.46, .42, .36), (.60, .60, .58))}[p["season"]]
        out = {}
        for group, presets in TREES.items():
            for i, preset in enumerate(presets):
                raw = os.path.join(self.folder, "%s-tree.json" % name)
                self.call("town-plan", "tree", preset=preset, seed=p["seed"] + i, leaves=.5, file=raw)
                t = json.load(open(raw))
                os.remove(raw)
                b = Builder()
                bark, leaf = t["bark"], t["leaves"]
                pos = np.array(bark["position"], "f4").reshape(-1, 3)
                lp = np.array(leaf["position"], "f4").reshape(-1, 4, 3)
                # a forest is thousands of these: a few hundred leaves each, larger, so the crown stays full
                most = 300 if group == "broad" else 260
                if len(lp) > most:
                    keep = np.random.default_rng(p["seed"] + i).choice(len(lp), most, replace=False)
                    mid = lp[keep].mean(1, keepdims=True)
                    lp = mid + (lp[keep] - mid) * min(1.9, math.sqrt(len(lp) / most))
                tall = max(float(pos[:, 1].max()), float(lp[..., 1].max()) if len(lp) else 0)
                k = {"broad": 8.5, "needle": 11.0}[group] * (1 + .14 * i) / tall
                b.add("bark", pos * k, np.array(bark["normal"], "f4").reshape(-1, 3), np.zeros((len(pos), 2)), bark["index"])
                # solid little leaves instead of cut-out cards: each card becomes a kite, shaded as part of the crown
                mid = lp.mean(1, keepdims=True)
                kite = np.stack([(lp[:, 0] + lp[:, 1]) / 2, (lp[:, 1] + lp[:, 2]) / 2, (lp[:, 2] + lp[:, 3]) / 2, (lp[:, 3] + lp[:, 0]) / 2], 1)
                kite = mid + (kite - mid) * 1.06
                crown = np.array([0, float(lp[..., 1].mean()) * .86, 0])
                n = mid[:, 0] - crown
                n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6) + [0, .35, 0]
                n /= np.linalg.norm(n, axis=1, keepdims=True)
                shade = np.random.default_rng(i).random(len(kite)) < .45
                for which, tone in ((shade, "leaf-a"), (~shade, "leaf-b")):
                    f = kite[which]
                    o = np.arange(len(f))[:, None] * 4
                    b.add(tone, f.reshape(-1, 3) * k, np.repeat(n[which], 4, 0), np.zeros((len(f) * 4, 2)),
                          np.concatenate([o + [0, 1, 2], o + [0, 2, 3], o + [2, 1, 0], o + [3, 2, 0]], 1))
                green = [(.11, .25, .15), (.17, .32, .18)] if group == "needle" else season
                if p["season"] == "Winter" and group == "needle":
                    green = [(.20, .31, .25), (.62, .68, .70)]
                file = "%s-tree-%s-%d.glb" % (name, group, i)
                b.save(os.path.join(self.folder, file), {"bark": {"color": town.lin((.36, .27, .20))}, "leaf-a": {"color": town.lin(green[0])}, "leaf-b": {"color": town.lin(green[1])}})
                meshes.append({"name": file[:-4], "gltf": "generated/" + file})
                out.setdefault(group, []).append(file[:-4])
        return out

    def write_scene(self, p, meshes, entities):
        """Only what this tool made is replaced: everything else in the scene stays as it is."""
        path = os.path.join(self.project, "scene.json")
        s = json.load(open(path))
        s["entities"] = [e for e in s.get("entities", []) if not e.get("generated") and e.get("id", 0) < FIRST_ID]
        s["meshes"] = [m for m in s.get("meshes", []) if not str(m.get("gltf", "")).startswith("generated/") and m["name"] != "world-sea"] + meshes
        s["materials"] = [m for m in s.get("materials", []) if m["name"] != "world-sea"] + [
            {"name": "world-sea", "color": [.018, .10, .14, 1], "roughness": .09}]
        for i, e in enumerate(entities):
            e["id"] = FIRST_ID + i
        s["entities"] += entities
        l = LIGHT[p["light"]]
        s["environment"] = {
            "sky_top": l["sky_top"], "sky_horizon": l["sky_horizon"], "sky_ground": [.30, .30, .28], "ambient": l["ambient"], "exposure": 1.12, "tonemap": "agx", "tonemapSaturation": 1.28,
            "sun": {"direction": l["direction"], "color": l["color"], "intensity": l["intensity"], "size": .8, "shadows": True},
            "fog": {"color": l["fog"], "density": l["density"], "start": 120, "heightFalloff": .004},
            "shadows": {"distance": 170, "bias": .05, "normalBias": .06, "softness": 1.2, "strength": 1}, "bloom": {"enabled": True, "intensity": .035, "threshold": 1.2, "knee": .4}}
        x, z, y, look = self.viewpoint()
        s["camera"] = {"position": [x, y, z], "target": look, "fov": 55, "near": .1, "far": 4000}
        for e in s["entities"]:
            if e.get("name") == "Player":
                sx, sz = self.start()
                e["position"] = [round(sx, 2), round(float(self.land.at(sx, sz)) + .4, 2), round(sz, 2)]
        tmp = path + ".new"
        with open(tmp, "w") as f:
            json.dump(s, f, separators=(",", ":"))
        os.replace(tmp, path)

    def start(self):
        if self.made and self.made["lines"]:
            cx, cz, _ = self.land.town
            x, z = min((q for l in self.made["lines"] for q in l), key=lambda q: math.hypot(q[0] - cx, q[1] - cz))
            return x, z
        dry = (self.land.h > 3) & (self.land.slope < .3)
        iz, ix = np.nonzero(dry if dry.any() else self.land.h > -1e9)
        i = int(np.argmin(np.hypot(ix - N / 2, iz - N / 2)))
        return float(ix[i] * STEP - HALF), float(iz[i] * STEP - HALF)

    def viewpoint(self):
        cx, cz, r = self.land.town or (0.0, 0.0, 190.0)
        g = float(self.land.at(cx, cz))
        best = None
        for a in np.linspace(0, 2 * math.pi, 16, endpoint=False):     # stand where the land is low, look over the town at the hills
            x, z = cx + math.cos(a) * r * 1.75, cz + math.sin(a) * r * 1.75
            behind = float(self.land.at(cx - math.cos(a) * r * 2.2, cz - math.sin(a) * r * 2.2))
            score = behind - float(self.land.at(x, z))
            if best is None or score > best[0]:
                best = (score, x, z)
        _, x, z = best
        y = max(g + r * .62, float(self.land.at(x, z)) + 24)
        return round(x, 2), round(z, 2), round(y, 2), [round(cx, 2), round(g + 2, 2), round(cz, 2)]
