"""The town: streets fitted to the land, then houses with windows, doors, cornices and tiled roofs."""
import math

import numpy as np
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient

from land import fbm, N, STEP, HALF

CELL = 4.0
WALLS = {"cream": (.91, .82, .64), "white": (.90, .88, .83), "sand": (.82, .70, .50), "rose": (.82, .55, .47), "sky": (.62, .70, .74),
         "ochre": (.83, .66, .42), "sage": (.56, .64, .48), "brick": (1, 1, 1)}
TILES = {"red": (.74, .37, .26), "brown": (.58, .36, .24), "slate": (.40, .45, .52)}
SHUTTER = [(.16, .30, .28), (.20, .28, .40), (.42, .17, .14), (.34, .36, .20)]


def lin(c):
    return tuple(round(v ** 2.2, 4) for v in c)


def materials(pictures):
    m = {"glass": {"color": lin((.16, .22, .28)), "rough": .18}, "lit": {"color": lin((.95, .75, .42)), "rough": .5, "glow": (1.0, .62, .25)},
         "trim": {"color": lin((.93, .91, .86)), "rough": .8}, "door": {"color": lin((.30, .19, .13)), "rough": .6},
         "stone": {"color": lin((.56, .53, .48)), "rough": .95}, "awning": {"color": lin((.72, .22, .18)), "rough": .9},
         "flat": {"color": lin((.42, .41, .40)), "rough": 1.0}, "chimney": {"color": lin((.55, .30, .22)), "rough": .95},
         "metal": {"color": lin((.12, .13, .14)), "rough": .5}}
    for name, c in WALLS.items():
        m["wall-" + name] = {"color": lin(c), "rough": .95, "picture": pictures["brick" if name == "brick" else "plaster"]}
    for name, c in TILES.items():
        m["tiles-" + name] = {"color": lin(tuple(min(1, v * 1.2) for v in c)), "rough": .8, "picture": pictures["tiles"]}
    m["road"] = {"color": lin((1, .97, .93)), "rough": .92, "picture": pictures["asphalt"]}
    m["pavement"] = {"color": lin((.92, .90, .86)), "rough": .95, "picture": pictures["paving"]}
    m["kerb"] = {"color": lin((.62, .60, .56)), "rough": .95}
    m["mark"] = {"color": lin((.84, .81, .74)), "rough": .9}
    for i, c in enumerate(SHUTTER):
        m["shutter-%d" % i] = {"color": lin(c), "rough": .8}
    return m


def plan(land, p, call):
    """Streets and lots, in world metres."""
    cx, cz, radius = land.town
    cells = int(radius * 2 / CELL) + 1
    spacing = {"Village": 15, "Old town": 11, "City": 13}[p["character"]]
    streets = call("town-plan", "streets", seed=p["seed"], cells=cells, spacing=spacing, winding=p["winding"])["streets"]
    turn = math.atan2(float(land.sample(land.gz, cx, cz)), float(land.sample(land.gx, cx, cz)))   # along the slope
    random = np.random.default_rng(p["seed"] + 77)
    bend = [fbm(random, 2, 3) * 26 * p["winding"] for _ in (0, 1)]

    def place(u, v):
        x, z = u * CELL - radius, v * CELL - radius
        x, z = x * math.cos(turn) - z * math.sin(turn), x * math.sin(turn) + z * math.cos(turn)
        x, z = x + cx, z + cz
        return x + float(land.sample(bend[0], x, z)), z + float(land.sample(bend[1], x, z))

    angles = np.linspace(0, 2 * math.pi, 72, endpoint=False)
    k = [random.uniform(0, 6.28) for _ in range(4)]
    edge = Polygon([(cx + math.cos(a) * r, cz + math.sin(a) * r) for a in angles
                    for r in [radius * (.84 + .10 * math.sin(a * 2 + k[0]) + .08 * math.sin(a * 3 + k[1]) + .05 * math.sin(a * 5 + k[2]))]])
    lines = []
    for a, b, c, d in streets:
        k = max(1, int(math.hypot(c - a, d - b) / 2))
        line = LineString([place(a + (c - a) * i / k, b + (d - b) * i / k) for i in range(k + 1)])
        cut = line.intersection(edge.buffer(-4))
        for part in getattr(cut, "geoms", [cut]):
            if part.geom_type == "LineString" and part.length > 6:
                lines.append([list(q) for q in part.coords])
    lot = {"Village": 420, "Old town": 170, "City": 330}[p["character"]] / p["density"]
    made = call("lots", "divide", streets=lines, edge=[list(q) for q in edge.exterior.coords[:-1]], seed=p["seed"], lot=lot,
                road=6.4, pavement=2.2, setback={"Village": 2.6, "Old town": .55, "City": .9}[p["character"]])
    shape = lambda s: Polygon(s[0], s[1:]).buffer(0)
    made["road"] = [shape(s) for s in made["road"]]
    made["pavement"] = [shape(s) for s in made["pavement"]]
    made["lines"] = lines
    # houses that would stand in water or on a cliff are left out
    keep = []
    for lot in made["lots"]:
        ring = np.array(lot["ring"])
        ground = land.at(ring[:, 0], ring[:, 1])
        if ground.min() > 1.6 and ground.max() - ground.min() < 6:
            c = Polygon(lot["ring"]).centroid
            lot["center"] = max(0.0, 1 - math.hypot(c.x - cx, c.y - cz) / radius)
            lot["low"], lot["high"] = float(ground.min()), float(ground.max())
            keep.append(lot)
    made["lots"] = keep
    return made


def design(made, p, rules, call):
    if not made["lots"]:
        return
    houses = call("architect", "design", rules=rules, seed=p["seed"], lots=[{"area": l["area"], "center": min(1.0, l["center"] * p["skyline"])} for l in made["lots"]])["houses"]
    outlines = [Polygon(l["ring"]).buffer(.38, join_style=2, mitre_limit=2) for l in made["lots"]]
    outlines = [[list(q) for q in orient(o).exterior.coords[:-1]] for o in outlines]
    roofs = []
    for i in range(0, len(outlines), 60):
        roofs += call("town-plan", "roofs", outlines=outlines[i:i + 60])["roofs"]
    for lot, house, roof, outline in zip(made["lots"], houses, roofs, outlines):
        lot.update(house=house, roof=roof, outline=outline)


def P3(x, z, y):
    return np.array([x, y, z], float)


def wall_parts(b, a, c, y0, house, look, random, street):
    """One wall from a to c (outside on the right hand when walking a -> c seen from above)."""
    d = np.array([c[0] - a[0], c[1] - a[1]])
    length = float(np.hypot(*d))
    if length < .5:
        return
    d /= length
    out = np.array([d[1], -d[0]])
    U, O, Y = P3(d[0], d[1], 0), P3(out[0], out[1], 0), np.array([0, 1.0, 0])
    at = lambda s, y, o=0.0: P3(a[0], a[1], y) + U * s + O * o
    top = y0 + house["floors"] * house["height"]
    scale = .42
    b.quad(look, at(length, look_low(y0)), at(0, look_low(y0)), at(0, top), at(length, top),
           [(0, 0), (length * scale, 0), (length * scale, -(top - y0 + 4) * scale), (0, -(top - y0 + 4) * scale)])

    def slab(mat, s0, s1, y, h, o):
        b.box(mat, at(s1, y), -U * (s1 - s0), Y * h, O * o)

    slab("stone", -.05, length + .05, look_low(y0), y0 + .42 - look_low(y0), .06)
    slab("trim", -.04, length + .04, top - .22, .22, .16)
    if house["floors"] > 2:
        slab("trim", 0, length, y0 + house["height"] - .1, .16, .08)
    bays = int((length - .7) / house["bay"])
    if bays < 1:
        return
    step = length / bays
    door = random.integers(0, bays) if street else -1
    for floor in range(house["floors"]):
        y = y0 + floor * house["height"]
        for i in range(bays):
            s = step * (i + .5)
            if floor == 0 and street and house["ground"] == "shop" and step > 1.9:
                w, h = step * .78, house["height"] * .72
                slab("trim", s - w / 2 - .1, s + w / 2 + .1, y + .25, h + .18, .07)
                slab("lit" if random.random() < .3 else "glass", s - w / 2, s + w / 2, y + .45, h - .12, .09)
                if i == door:
                    slab("door", s - .5, s + .5, y + .05, 2.15, .12)
                if random.random() < .6:
                    n = P3(a[0], a[1], y + h + .38) + U * (s - w / 2) + O * .08
                    e = n + U * w
                    b.quad("awning", e + O * 1.05 - Y * .55, n + O * 1.05 - Y * .55, n, e)
                    b.quad("awning", n + O * 1.05 - Y * .55, e + O * 1.05 - Y * .55, e, n)
                continue
            if floor == 0 and i == door:
                slab("trim", s - .62, s + .62, y, 2.35, .09)
                slab("door", s - .48, s + .48, y, 2.18, .12)
                slab("stone", s - .75, s + .75, y - .35, .42, .65)
                continue
            w, h = min(1.05, step * .46), house["height"] * (.5 if floor else .46)
            base = y + house["height"] * .28
            slab("trim", s - w / 2 - .09, s + w / 2 + .09, base - .09, h + .18, .07)
            lit = random.random() < .14
            slab("lit" if lit else "glass", s - w / 2, s + w / 2, base, h, .09)
            slab("trim", s - .025, s + .025, base, h, .12)
            slab("trim", s - w / 2, s + w / 2, base + h * .62, .05, .12)
            slab("trim", s - w / 2 - .14, s + w / 2 + .14, base - .15, .08, .18)
            if house["windows"] == "shutters" and step > w + .95:
                for k in (-1, 1):
                    m = s + k * (w / 2 + .33)
                    slab(house["shutter"], m - .22, m + .22, base - .04, h + .08, .10)


_low = [0.0]


def look_low(_):
    return _low[0]


def build(b, lot, p, pavement):
    house, random = lot["house"], np.random.default_rng(abs(hash((round(lot["ring"][0][0], 1), round(lot["ring"][0][1], 1), p["seed"]))) % 2 ** 32)
    ring = [tuple(q) for q in lot["ring"]]
    house["shutter"] = "shutter-%d" % random.integers(0, len(SHUTTER))
    y0, look = lot["high"] + .25, "wall-" + house["walls"]
    _low[0] = lot["low"] - .6
    for a, c in zip(ring, ring[1:] + ring[:1]):
        mid = Point((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)
        wall_parts(b, a, c, y0, house, look, random, pavement.distance(mid) < 3.4)
    top = y0 + house["floors"] * house["height"]
    roof, outline = lot["roof"], lot["outline"]
    if house["roof"] == "flat" or not roof:
        poly = Polygon(ring)
        from shapely.ops import triangulate
        for t in triangulate(poly):
            if poly.contains(t.representative_point()):
                q = list(orient(t).exterior.coords[:3])
                b.add("flat", [P3(x, z, top + .02) for x, z in reversed(q)], (0, 1, 0), [(x * .2, z * .2) for x, z in reversed(q)], [0, 1, 2])
        inner = poly.buffer(-.3, join_style=2)
        if inner.geom_type == "Polygon" and len(inner.exterior.coords) > 3:
            for r, sign in ((ring, 1), ([q for q in orient(inner).exterior.coords[:-1]], -1)):
                for a, c in zip(r, r[1:] + r[:1]):
                    e = [P3(a[0], a[1], top), P3(c[0], c[1], top), P3(c[0], c[1], top + .7), P3(a[0], a[1], top + .7)]
                    b.quad(look, *([e[1], e[0], e[3], e[2]] if sign > 0 else e))
            for a, c in zip(ring, ring[1:] + ring[:1]):
                e = np.array([c[0] - a[0], c[1] - a[1]])
                e = e / max(np.hypot(*e), 1e-6)
                i = np.array([-e[1], e[0]]) * .32
                b.quad("trim", P3(a[0], a[1], top + .7), P3(a[0] + i[0], a[1] + i[1], top + .7), P3(c[0] + i[0], c[1] + i[1], top + .7), P3(c[0], c[1], top + .7))
        for _ in range(int(lot["area"] / 90)):
            c = poly.representative_point()
            o = P3(c.x + random.uniform(-2, 2), c.y + random.uniform(-2, 2), top)
            b.box("metal", o, P3(1.4, 0, 0), np.array([0, .9, 0]), P3(0, 1.1, 0))
        return
    tiles, rise = "tiles-" + house["tiles"], math.tan(math.radians(house["pitch"]))
    pts = np.array(roof["points"])
    high = float(pts[:, 2].max())
    rise = min(rise, 5.2 / max(high, .1))
    for face in roof["faces"]:
        q = [P3(pts[i][0], pts[i][1], top - .02 + pts[i][2] * rise) for i in face]
        low = sorted(face, key=lambda i: pts[i][2])[:2]
        e = pts[low[1]][:2] - pts[low[0]][:2]
        e = e / max(np.hypot(*e), 1e-6)
        n = np.zeros(3)
        for k in range(len(q)):
            n += np.cross(q[k], q[(k + 1) % len(q)])
        n = n / max(np.linalg.norm(n), 1e-9)
        flip = n[1] < 0
        n = -n if flip else n
        uv = [((pts[i][0] * e[0] + pts[i][1] * e[1]) * .36, -pts[i][2] * math.hypot(1, rise) * .36) for i in face]
        # a roof face of a straight skeleton is monotone along its eave: clip ears the plain way
        order = list(range(len(q)))
        flat = [(uv[i][0], uv[i][1]) for i in order]
        for tri in ears(flat):
            b.add(tiles, [q[i] for i in (tri if not flip else tri[::-1])], n, [uv[i] for i in (tri if not flip else tri[::-1])], [0, 1, 2])
    for a, c in zip(outline, outline[1:] + outline[:1]):
        e = [P3(a[0], a[1], top - .2), P3(c[0], c[1], top - .2), P3(c[0], c[1], top - .02), P3(a[0], a[1], top - .02)]
        b.quad("trim", e[1], e[0], e[3], e[2])
    b_under = [P3(x, z, top - .2) for x, z in outline]
    for tri in ears([(x, z) for x, z in outline]):
        b.add("trim", [b_under[i] for i in tri], (0, -1, 0), [(0, 0)] * 3, [0, 1, 2])
    if house["chimney"] and high > 1.4:
        i = int(np.argmax(pts[:, 2]))
        x, z = pts[i][0] + random.uniform(-.6, .6), pts[i][1] + random.uniform(-.6, .6)
        y = top + high * rise - 1.2
        b.box("chimney", P3(x - .4, z - .4, y), P3(.8, 0, 0), np.array([0, 2.4, 0]), P3(0, .8, 0))
        b.box("stone", P3(x - .48, z - .48, y + 2.4), P3(.96, 0, 0), np.array([0, .18, 0]), P3(0, .96, 0))


def pave(b, land, made, cell=4.0):
    """The streets and pavements as meshes that follow the ground."""
    from shapely.geometry import box
    from shapely.ops import unary_union
    from shapely.prepared import prep
    road = unary_union(made["road"])
    walk = unary_union(made["pavement"]).difference(road)

    def lay(material, shape, lift, scale):
        ready, (x0, z0, x1, z1) = prep(shape), shape.bounds
        for i in range(int(x0 // cell), int(x1 // cell) + 1):
            for j in range(int(z0 // cell), int(z1 // cell) + 1):
                sq = box(i * cell, j * cell, (i + 1) * cell, (j + 1) * cell)
                if not ready.intersects(sq):
                    continue
                cut = shape.intersection(sq)
                for g in getattr(cut, "geoms", [cut]):
                    if g.geom_type != "Polygon" or g.area < 1e-3:
                        continue
                    q = list(orient(g).exterior.coords[:-1])
                    xz = np.array(q)
                    y = land.at(xz[:, 0], xz[:, 1]) + lift
                    n = np.column_stack([-land.sample(land.gx, xz[:, 0], xz[:, 1]), np.ones(len(q)), -land.sample(land.gz, xz[:, 0], xz[:, 1])])
                    n /= np.linalg.norm(n, axis=1, keepdims=True)
                    b.add(material, np.column_stack([xz[:, 0], y, xz[:, 1]]), n, xz * scale, [t[::-1] for t in ears(q)])

    lay("road", road, .10, .19)
    lay("pavement", walk, .24, .24)
    for poly in getattr(road, "geoms", [road]):
        for k, ring in enumerate([poly.exterior, *poly.interiors]):
            line = LineString(ring.coords).segmentize(2.0)
            q = np.array(line.coords)
            y = land.at(q[:, 0], q[:, 1])
            for i in range(len(q) - 1):
                a, c = P3(q[i][0], q[i][1], y[i] + .02), P3(q[i + 1][0], q[i + 1][1], y[i + 1] + .02)
                up = np.array([0, .25, 0])
                mid = Point((q[i] + q[i + 1]) / 2)
                d = q[i + 1] - q[i]
                inward = Point(mid.x - d[1] * .05, mid.y + d[0] * .05)
                if poly.contains(inward):
                    b.quad("kerb", a, c, c + up, a + up)
                else:
                    b.quad("kerb", c, a, a + up, c + up)
    for pts in made["lines"]:
        line = LineString(pts)
        for k in np.arange(1, line.length - 2, 5.0):
            a, c = line.interpolate(k), line.interpolate(k + 2)
            l = math.hypot(c.x - a.x, c.y - a.y)
            if l < .5:
                continue
            o = np.array([-(c.y - a.y), c.x - a.x]) / l * .07
            q = np.array([[a.x - o[0], a.y - o[1]], [c.x - o[0], c.y - o[1]], [c.x + o[0], c.y + o[1]], [a.x + o[0], a.y + o[1]]])
            y = land.at(q[:, 0], q[:, 1]) + .125
            b.quad("mark", *[P3(q[i][0], q[i][1], y[i]) for i in (3, 2, 1, 0)])


def ears(pts):
    """Triangles of a simple polygon, in the polygon's own winding."""
    idx, out = list(range(len(pts))), []
    area = sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in idx)
    s = 1 if area > 0 else -1
    cross = lambda a, b, c: ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * s
    guard = 0
    while len(idx) > 3 and guard < 400:
        guard += 1
        for k in range(len(idx)):
            i, j, l = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            if cross(pts[i], pts[j], pts[l]) <= 1e-9:
                continue
            if any(cross(pts[i], pts[j], pts[q]) > 1e-9 and cross(pts[j], pts[l], pts[q]) > 1e-9 and cross(pts[l], pts[i], pts[q]) > 1e-9
                   for q in idx if q not in (i, j, l)):
                continue
            out.append([i, j, l])
            idx.pop(k)
            break
        else:
            idx.pop(0)
    if len(idx) == 3:
        out.append(idx)
    return out
