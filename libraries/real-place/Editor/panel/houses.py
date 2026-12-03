"""Houses from outlines: walls with windows and doors, cornices, roofs that follow the outline, and nothing where two meet."""
import math

import numpy as np
from mapbox_earcut import triangulate_float64
from shapely.geometry import Point
from shapely.strtree import STRtree

WALLS = {"cream": (.91, .83, .67), "white": (.91, .89, .85), "sand": (.83, .72, .54), "rose": (.82, .60, .51), "ochre": (.83, .67, .44), "brick": (1, 1, 1), "grey": (.70, .70, .69)}
TILES = {"red": (.74, .40, .28), "brown": (.60, .41, .29), "slate": (.42, .46, .52)}
SHUTTER = [(.20, .31, .25), (.35, .27, .20), (.42, .20, .16), (.40, .42, .40)]


def lin(c):
    return tuple(round(v ** 2.2, 4) for v in c)


def materials(pictures):
    m = {"glass": {"color": lin((.17, .22, .27)), "rough": .2}, "lit": {"color": lin((.95, .76, .45)), "rough": .5, "glow": (.9, .56, .22)},
         "trim": {"color": lin((.90, .87, .81)), "rough": .85}, "door": {"color": lin((.31, .21, .15)), "rough": .65}, "stone": {"color": lin((.58, .54, .48)), "rough": .95},
         "flat": {"color": lin((.46, .45, .43)), "rough": 1.0}, "eave": {"color": lin((.42, .33, .26)), "rough": .95}, "chimney": {"color": lin((.60, .39, .30)), "rough": .95},
         "road": {"color": (1, .95, .88), "rough": .93, "picture": pictures["asphalt"]}, "walk": {"color": lin((.90, .86, .80)), "rough": .95, "picture": pictures["paving"]},
         "kerb": {"color": lin((.60, .57, .53)), "rough": .95}}
    for name, c in WALLS.items():
        m["wall-" + name] = {"color": lin(c), "rough": .95, "picture": pictures["brick" if name == "brick" else "plaster"]}
    for name, c in TILES.items():
        m["tiles-" + name] = {"color": lin(tuple(min(1, v * 1.2) for v in c)), "rough": .85, "picture": pictures["tiles"]}
    for i, c in enumerate(SHUTTER):
        m["shutter-%d" % i] = {"color": lin(c), "rough": .85}
    return m


def look(b, looks, pictures):
    """The material names of a building's walls and roof: the map's own colours when it gives them."""
    out = []
    for c, kind, name, picture in ((b.get("paint"), "wall", b["walls"], "plaster"), (b.get("cover"), "tiles", b["tiles"], "tiles")):
        if c:
            q = tuple(round(v * 12) / 12 for v in c)
            name = "%s-%02x%02x%02x" % ((kind,) + tuple(int(v * 255) for v in q))
            looks.setdefault(name, {"color": lin(tuple(min(1, v * (1.12 if kind == "tiles" else 1)) for v in q)), "rough": .92, "picture": pictures[picture]})
            out.append(name)
        else:
            out.append("%s-%s" % (kind, name if name in (WALLS if kind == "wall" else TILES) else ("cream" if kind == "wall" else "red")))
    return out


def P3(x, z, y):
    return np.array([x, y, z], float)


def fill(rings):
    """Triangles over rings (the outer counter-clockwise), as indices into all their points in order."""
    pts = np.array([p for r in rings for p in r], float)
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    return pts, np.asarray(triangulate_float64(pts, ends)).reshape(-1, 3)


class Town:
    def __init__(self, place, detail):
        self.place, self.detail = place, detail
        self.tree = STRtree([b["shape"] for b in place.buildings])
        self.streets = STRtree(place.road + place.walk) if place.road or place.walk else None

    def outside(self, b, i, j):
        """How high the neighbour against this bit of wall is, and whether a street runs along it."""
        mid = (i + j) / 2
        d = (j - i) / max(np.hypot(*(j - i)), 1e-6)
        out = np.array([d[1], -d[0]])
        near = Point(mid + out * .35)
        covered = None
        for k in self.tree.query(near):
            o = self.place.buildings[k]
            if o is not b and o["shape"].contains(near):
                covered = max(covered or -1e9, o["top"])
        street = self.streets is not None and covered is None and any(True for k in self.streets.query(Point(mid + out * 1.2).buffer(1.6))
                                                                        if self.streets.geometries[k].distance(near) < 2.6)
        return covered, street

    def build(self, m, b, looks, pictures):
        r = np.random.default_rng(b["seed"])
        wall, tiles = look(b, looks, pictures)
        shutter = "shutter-%d" % r.integers(0, len(SHUTTER)) if b["dense"] > .3 and r.random() < .7 else None
        bay, floor = float(r.uniform(2.5, 3.3)), b["eaves"] / max(b["floors"], 1)
        grand = b["tags"]["building"].lower() in ("church", "cathedral", "chapel", "basilica", "mosque", "synagogue", "temple")
        plain = b["tags"]["building"].lower() in ("garage", "garages", "shed", "hut", "carport", "industrial", "warehouse", "hangar", "barn", "roof")
        door_done = False
        for ring in b["rings"]:
            pts = np.array(ring, float)
            for k in range(len(pts)):
                i, j = pts[k], pts[(k + 1) % len(pts)]
                length = float(np.hypot(*(j - i)))
                if length < .12:
                    continue
                covered, street = self.outside(b, i, j)
                if covered is not None and covered >= b["top"] - .2:
                    continue                                   # a party wall nobody can see
                low = b["low"] - .7 if covered is None else max(b["low"] - .7, covered - .3)
                self.wall(m, b, i, j, length, low, covered, street and not door_done, street, wall, shutter, bay, floor, grand, plain, r)
                door_done = door_done or (street and length > 2.4 and r.random() < .75)
        self.roof(m, b, wall, tiles, r)

    def wall(self, m, b, i, j, length, low, covered, door, street, wall, shutter, bay, floor, grand, plain, r):
        d = (j - i) / length
        U, O, Y = P3(d[0], d[1], 0), P3(d[1], -d[0], 0), np.array([0, 1.0, 0])
        at = lambda s, y, o=0.0: P3(i[0], i[1], y) + U * s + O * o
        top, s = b["top"], .40
        m.quad(wall, at(length, low), at(0, low), at(0, top), at(length, top), [(0, 0), (length * s, 0), (length * s, (low - top) * s), (0, (low - top) * s)])

        def slab(mat, a, c, y, h, o):
            m.box(mat, at(c, y), -U * (c - a), Y * h, O * o)

        def pane(mat, a, c, y, h, o):
            m.quad(mat, at(c, y, o), at(a, y, o), at(a, y + h, o), at(c, y + h, o))
        if covered is None and length > .8 and not plain:
            pane("stone", 0, length, low, b["base"] + .45 - low, .035)
        if length > 1 and not plain:
            pane("trim", 0, length, top - .2, .2, .05)
        n = int((length - .5) / bay)
        if n < 1 or plain:
            if plain and street and length > 2.6:
                pane("door", length / 2 - 1.1, length / 2 + 1.1, b["base"], min(2.2, b["eaves"] - .3), .04)
            return
        step = length / n
        if grand:                                              # tall narrow windows instead of floors
            for k in range(0, n, 2):
                c, h = step * (k + .5), b["eaves"] * .42
                pane("trim", c - .62, c + .62, b["base"] + b["eaves"] * .34, h + .2, .03)
                pane("glass", c - .48, c + .48, b["base"] + b["eaves"] * .34 + .1, h, .06)
            return
        at_door = int(r.integers(0, n)) if door else -1
        shop = street and b["dense"] > .5 and b["floors"] > 1 and r.random() < .45
        for f in range(b["floors"]):
            y = b["base"] + f * floor
            if y < low + .2:
                continue
            for k in range(n):
                c = step * (k + .5)
                if f == 0 and k == at_door:
                    pane("trim", c - .64, c + .64, y - .4, 2.75, .03)
                    pane("door", c - .5, c + .5, y - .4, 2.6, .06)
                    continue
                if f == 0 and shop and step > 2.2:
                    pane("trim", c - step * .38, c + step * .38, y + .1, floor * .76, .03)
                    pane("lit" if r.random() < .35 else "glass", c - step * .35, c + step * .35, y + .4, floor * .62, .06)
                    continue
                if r.random() < (.10 if street else .28):
                    continue                                   # old walls have blanks
                w, h = min(1.0, step * .40), min(1.65, floor * .52)
                sill = y + floor * .27
                if self.detail:
                    slab("trim", c - w / 2 - .08, c + w / 2 + .08, sill - .12, .10, .13)
                    pane("trim", c - w / 2 - .09, c + w / 2 + .09, sill, h + .09, .03)
                    pane("lit" if r.random() < .10 else "glass", c - w / 2, c + w / 2, sill, h, .05)
                    pane("trim", c - .025, c + .025, sill, h, .07)
                    if shutter and step > w + .85:
                        for side in (-1, 1):
                            q = c + side * (w / 2 + .31)
                            pane(shutter, q - .21, q + .21, sill - .03, h + .06, .08)
                else:
                    pane("glass", c - w / 2, c + w / 2, sill, h, .05)

    def roof(self, m, b, wall, tiles, r):
        top, roof = b["top"], b.get("shape_roof")
        if b["roof"] == "flat" or not roof:
            pts, tri = fill(b["rings"])
            m.add("flat", [P3(x, z, top) for x, z in pts], (0, 1, 0), pts * .2, up(pts, tri))
            for ring in b["rings"]:                            # a parapet, seen from both sides
                q = np.array(ring)
                for k in range(len(q)):
                    i, j = q[k], q[(k + 1) % len(q)]
                    d = (j - i) / max(np.hypot(*(j - i)), 1e-6)
                    n = np.array([-d[1], d[0]]) * .25
                    e = [P3(*i, top), P3(*j, top), P3(*j, top + .55), P3(*i, top + .55)]
                    m.quad(wall, e[1], e[0], e[3], e[2])
                    f = [P3(*(i + n), top), P3(*(j + n), top), P3(*(j + n), top + .55), P3(*(i + n), top + .55)]
                    m.quad(wall, f[0], f[1], f[2], f[3])
                    m.quad("trim", e[3], f[3], f[2], e[2])
            return
        pts = np.array(roof["points"], float)
        high = float(pts[:, 2].max())
        rise = min(math.tan(math.radians(b["pitch"])), (3.2 if b["shape"].area < 500 else 4.6) / max(high, .1))
        for face in roof["faces"]:
            if len(face) < 3:
                continue
            q = np.array([P3(pts[k][0], pts[k][1], top + pts[k][2] * rise) for k in face])
            low = sorted(face, key=lambda k: pts[k][2])[:2]
            e = pts[low[1]][:2] - pts[low[0]][:2]
            e = e / max(np.hypot(*e), 1e-6)
            flat = np.array([pts[k][:2] for k in face])
            turn = sum(flat[k - 1][0] * flat[k][1] - flat[k][0] * flat[k - 1][1] for k in range(len(flat)))
            if abs(turn) < 1e-4:
                continue
            _, tri = fill([flat if turn > 0 else flat[::-1]])
            order = np.arange(len(face)) if turn > 0 else np.arange(len(face))[::-1]
            n = np.zeros(3)
            for k in range(len(q)):
                n += np.cross(q[k], q[(k + 1) % len(q)])
            n = n / max(np.linalg.norm(n), 1e-9)
            n = -n if n[1] < 0 else n
            uv = np.array([((pts[k][0] * e[0] + pts[k][1] * e[1]) * .34, -pts[k][2] * math.hypot(1, rise) * .34) for k in face])
            m.add(tiles, q, n, uv, up(flat, order[tri]))
        for ring in b["eave_rings"]:
            for k in range(len(ring)):
                i, j = ring[k], ring[(k + 1) % len(ring)]
                m.quad("eave", P3(*j, top - .16), P3(*i, top - .16), P3(*i, top), P3(*j, top))
        under, tri = fill(b["eave_rings"])
        m.add("eave", [P3(x, z, top - .15) for x, z in under], (0, -1, 0), np.zeros((len(under), 2)), up(under, tri)[:, ::-1])
        if b["floors"] > 1 and high > 1.2 and r.random() < .55 and b["shape"].area < 600:
            k = int(np.argmax(pts[:, 2]))
            x, z, y = pts[k][0] + r.uniform(-.8, .8), pts[k][1] + r.uniform(-.8, .8), top + high * rise - 1
            m.box("chimney", P3(x - .35, z - .35, y), P3(.7, 0, 0), np.array([0, 1.9, 0]), P3(0, .7, 0))


def up(pts, tri):
    """The triangles turned to face the sky (x right, z towards you, seen from above)."""
    tri = np.array(tri)
    a, b, c = pts[tri[:, 0]], pts[tri[:, 1]], pts[tri[:, 2]]
    cross = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    tri[cross > 0] = tri[cross > 0][:, ::-1]
    return tri
