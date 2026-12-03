"""A place: the map and the ground put together, and everything on it worked out, before anything is built."""
import colorsys
import json
import math
import os
import re
import zlib

import numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

import source

ROADS = {"motorway": 12, "trunk": 11, "primary": 10, "secondary": 9, "tertiary": 8, "unclassified": 6.4, "residential": 6.2, "living_street": 5.5, "service": 4,
         "motorway_link": 6, "trunk_link": 6, "primary_link": 6, "secondary_link": 6, "tertiary_link": 6, "road": 6}
WALKS = {"pedestrian": 4.6, "footway": 2.2, "path": 1.6, "steps": 2.6, "cycleway": 2.4, "track": 2.6, "corridor": 2, "bridleway": 1.8}
AREAS = {"landuse": {"grass": "grass", "meadow": "grass", "village_green": "grass", "recreation_ground": "grass", "forest": "wood", "orchard": "orchard", "vineyard": "orchard",
                     "farmland": "field", "allotments": "garden", "cemetery": "park", "basin": "water", "reservoir": "water", "commercial": "paved", "retail": "paved",
                     "industrial": "paved", "railway": "gravel", "construction": "gravel", "quarry": "gravel"},
         "natural": {"reef": "reef", "wetland": "scrub", "wood": "wood", "grassland": "grass", "heath": "grass", "scrub": "scrub", "water": "water", "sand": "sand", "beach": "sand", "bare_rock": "gravel", "scree": "gravel"},
         "leisure": {"park": "park", "garden": "garden", "pitch": "pitch", "playground": "sand", "golf_course": "grass", "common": "grass", "swimming_pool": "water", "nature_reserve": None},
         "amenity": {"parking": "paved"}, "aeroway": {"apron": "apron", "helipad": "apron"}}
AEROWAYS = {"runway": 45, "stopway": 45, "taxiway": 18, "taxilane": 12}
NAMED = {"white": "#f4f1ea", "grey": "#b5b3ae", "gray": "#b5b3ae", "red": "#b4553f", "brown": "#8f6a4c", "yellow": "#dcb968", "beige": "#dccbab", "black": "#4a4846",
         "orange": "#c97a43", "green": "#7d9469", "blue": "#7891a6", "pink": "#d9a79b", "silver": "#b9bbbc", "maroon": "#7c3a33", "cream": "#e6d8b6", "tan": "#cdb48c"}


def metres(text):
    m = re.match(r"\s*([0-9]+(?:[.,][0-9]+)?)\s*(m|ft|')?", str(text or ""))
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    return v * .3048 if m.group(2) in ("ft", "'") else v


def colour(text):
    text = NAMED.get(str(text or "").strip().lower(), str(text or "").strip())
    if re.fullmatch(r"#[0-9a-fA-F]{6}", text):
        return tuple(int(text[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return None


def ImageMask(n, half, shapes):
    """Which points of an n x n grid over the square lie in the shapes."""
    im, k = Image.new("L", (n, n)), (n - 1) / (2 * half)
    d = ImageDraw.Draw(im)
    for p in shapes:
        d.polygon([((x + half) * k, (z + half) * k) for x, z in p.exterior.coords], fill=255)
        for r in p.interiors:
            d.polygon([((x + half) * k, (z + half) * k) for x, z in r.coords], fill=0)
    return np.asarray(im) > 127


class Place:
    def __init__(self, lat, lon, half, cache, call, progress):
        self.lat, self.lon, self.half, self.call = lat, lon, half, call
        def grid(step):                                                    # a whole number of cells in every tile
            self.STEP = half / 16 / math.ceil(half / 16 / step)
            self.n = int(round(2 * half / self.STEP)) + 1
        flat = "+proj=aeqd +lat_0=%.7f +lon_0=%.7f +units=m" % (lat, lon)
        to, back = Transformer.from_crs("EPSG:4326", flat, always_xy=True), Transformer.from_crs(flat, "EPSG:4326", always_xy=True)
        self.to_lonlat = lambda x, z: back.transform(x, -np.asarray(z))            # +z is south
        progress(.05, "Fetching the map")
        raw = source.map_of(lat, lon, half, cache)
        progress(.30, "Fetching the ground")
        grid(1 if half <= 600 else 2 if half <= 2500 else 4)
        self.h = source.surveyed(self.to_lonlat, half, self.n, cache)
        self.fine = self.h is not None
        if not self.fine:
            grid(4 if half <= 600 else 8)
            self.h = source.ground(lat, lon, self.to_lonlat, half, self.n, cache)
        progress(.45, "Reading the map")
        read = os.path.join(cache, "things.json")
        call("mapwork", "read", file=raw, out=read)
        things = json.load(open(read))

        def line(points):
            x, y = to.transform([p[0] for p in points], [p[1] for p in points])
            return [[round(a, 3), round(-b, 3)] for a, b in zip(x, y)]
        self.shore(half, [line(t["at"]) for t in things if t["shape"] in ("line", "area") and t["tags"].get("natural") == "coastline" for t in [dict(t, at=t["at"] if t["shape"] == "line" else t["at"][0] + t["at"][0][:1])]])
        ask = {"half": half, "buildings": [], "streets": [], "squares": [], "areas": []}
        tags_of, self.trees_known, lines = [], [], []
        for t in things:
            tags, shape = t["tags"], t["shape"]
            if tags.get("location") == "underground" or metres(tags.get("layer")) is None and str(tags.get("layer", "")).startswith("-") or tags.get("tunnel") in ("yes", "building_passage", "covered"):
                continue
            kind = tags.get("highway")
            if shape == "point":
                if tags.get("natural") == "tree":
                    self.trees_known.append((line([t["at"]])[0], tags))
            elif tags.get("man_made") == "storage_tank" and shape == "area":
                tags_of.append(dict({"height": "9", "roof:shape": "flat", "building": "industrial"}, **dict(tags, _id=t["id"])))
                ask["buildings"].append([line(r) for r in t["at"]])
            elif tags.get("aeroway") in AEROWAYS and shape == "line" and len(t["at"]) > 1:
                strip = LineString(line(t["at"])).buffer((metres(tags.get("width")) or AEROWAYS[tags["aeroway"]]) / 2, cap_style=2)
                if strip.geom_type == "Polygon":
                    ask["areas"].append({"kind": "runway" if tags["aeroway"] in ("runway", "stopway") else "apron", "rings": [[list(p) for p in r.coords[:-1]] for r in [strip.exterior, *strip.interiors]]})
            elif tags.get("building") not in (None, "no") and shape == "area":
                tags_of.append(dict(tags, _id=t["id"]))
                ask["buildings"].append([line(r) for r in t["at"]])
            elif kind and shape == "line" and (kind in ROADS or kind in WALKS) and tags.get("area") != "yes" and tags.get("indoor") != "yes":
                width = metres(tags.get("width")) or (2.9 * (metres(tags.get("lanes")) or 0)) or (ROADS.get(kind) or WALKS[kind])
                l = {"kind": "road" if kind in ROADS else "walk", "width": float(min(max(width, 1.2), 26)), "line": line(t["at"]), "class": kind}
                ask["streets"].append(l)
            elif shape == "area" and (kind in ("pedestrian", "footway") or tags.get("place") == "square"):
                ask["squares"].append({"kind": "walk", "rings": [line(r) for r in t["at"]]})
            elif shape == "area":
                for key, kinds in AREAS.items():
                    if kinds.get(tags.get(key)):
                        ask["areas"].append({"kind": kinds[tags[key]], "rings": [line(r) for r in t["at"]]})
                        break
            elif shape == "line" and tags.get("waterway") in ("river", "stream", "canal"):
                width = metres(tags.get("width")) or {"river": 12, "canal": 8, "stream": 2.2}[tags["waterway"]]
                strip = LineString(line(t["at"])).buffer(width / 2) if len(t["at"]) > 1 else None
                if strip is not None and strip.geom_type == "Polygon":
                    ask["areas"].append({"kind": "water", "rings": [[list(p) for p in r.coords[:-1]] for r in [strip.exterior, *strip.interiors]]})
            elif shape == "line" and tags.get("railway") == "rail":
                strip = LineString(line(t["at"])).buffer(1.9) if len(t["at"]) > 1 else None
                if strip is not None and strip.geom_type == "Polygon":
                    ask["areas"].append({"kind": "gravel", "rings": [[list(p) for p in r.coords[:-1]] for r in [strip.exterior, *strip.interiors]]})
        self.lines = ask["streets"]
        footprint = sum(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r[0], r[0][1:] + r[0][:1]))) / 2 for r in ask["buildings"])
        self.town = ask["pavements"] = footprint > .05 * 4 * half * half        # pavements and kerbs are a town's
        progress(.60, "Tidying footprints")
        there, clean = os.path.join(cache, "clean-in.json"), os.path.join(cache, "clean-out.json")
        json.dump(ask, open(there, "w"))
        call("groundwork", "clean", file=there, out=clean)
        made = json.load(open(clean))
        poly = lambda r: Polygon(r[0], r[1:])
        self.road, self.walk = [poly(r) for r in made["road"]], [poly(r) for r in made["walk"]]
        self.areas = [(a["kind"], poly(a["rings"])) for a in made["areas"]]
        self.buildings = [{"tags": tags_of[b["of"]], "rings": b["rings"], "shape": poly(b["rings"])} for b in made["buildings"]]
        # the ground lies a little lower under streets, so that it never shows through them
        self.under = np.zeros_like(self.h)
        if self.fine:
            flat = ndimage.gaussian_filter(self.h, 3 / self.STEP)
            w = ndimage.gaussian_filter(ImageMask(self.n, half, self.road).astype(float), 2.5 / self.STEP)[...]
            self.h = self.h + (flat - self.h) * np.clip(w * 2, 0, 1)                # a road is even across
            self.gz, self.gx = np.gradient(self.h, self.STEP)
            self.under = ImageMask(self.n, half, self.road + self.walk) * -.3
        self.counts = {"mapped": len(tags_of), "told": 0}

    def shore(self, half, coasts):
        """The sea, from the coast's lines (land lies to their left); without one, the place's own middle height is 0."""
        square, lines = Polygon([(-half, -half), (half, -half), (half, half), (-half, half)]), [LineString(c) for c in coasts if len(c) > 1]
        faces = list(polygonize(unary_union([square.exterior] + [l.intersection(square) for l in lines]))) if lines else []
        sides = STRtree(lines) if lines else None
        land = []
        for f in faces:
            vote = 0
            for i in sides.query(f.exterior):
                q = np.array(lines[i].coords)
                d = np.diff(q, axis=0)
                for m, e in list(zip((q[:-1] + q[1:]) / 2, d))[::max(1, len(d) // 200)]:
                    k = max(1e-6, math.hypot(*e))
                    # z runs south: left of the direction (dx, dz) is (dz, -dx)
                    left, right = Point(m[0] + e[1] / k * .5, m[1] - e[0] / k * .5), Point(m[0] - e[1] / k * .5, m[1] + e[0] / k * .5)
                    vote += f.contains(left) - int(f.contains(right))
            if vote > 0:
                land.append(f)
        self.sea = square.difference(unary_union(land)) if lines else None
        if self.sea is not None and self.sea.area > 1:
            parts = [g for g in getattr(self.sea, "geoms", [self.sea]) if g.geom_type == "Polygon"]
            picture = ImageMask(self.n, half, parts)
            dry = ndimage.distance_transform_edt(~picture) * self.STEP
            self.wet, self.depth = picture, ndimage.distance_transform_edt(picture) * self.STEP
            # the elevation is coarse at a shore: land stands a little above the water, the water lies flat
            self.h = np.where(picture, 0, np.maximum(self.h, np.minimum(.5 + dry * .03, 3.2)))
            self.sea_parts, self.level = parts, 0.0
        else:
            self.sea, self.wet, self.sea_parts = None, None, []
            self.level = float(np.round(np.median(self.h)))
            self.h = self.h - self.level
        self.gz, self.gx = np.gradient(self.h, self.STEP)

    def sample(self, grid, x, z):
        x, z = np.asarray(x, float), np.asarray(z, float)
        at = [(z.reshape(-1) + self.half) / self.STEP, (x.reshape(-1) + self.half) / self.STEP]
        return ndimage.map_coordinates(grid, at, order=1, mode="nearest").reshape(x.shape)

    def at(self, x, z):
        return self.sample(self.h, x, z)

    def guess(self, rules):
        """How every building looks: what the map says, then what its neighbours and the rules suggest."""
        if not self.buildings:
            return
        known, spots = [], []
        for b in self.buildings:
            tags, c = b["tags"], b["shape"].representative_point()
            b["c"] = (c.x, c.y)
            levels, height = metres(tags.get("building:levels")), metres(tags.get("height"))
            roof = metres(tags.get("roof:height"))
            b["told"] = levels if levels and levels >= .5 else (max(1, ((height - (roof or 0)) / 3.1)) if height and height > 2 else None)
            b["tall"] = height if height and height > 2 else None
            if b["told"]:
                known.append(b["told"])
                spots.append(b["c"])
        self.counts["told"] = len(known)
        tree = cKDTree(spots) if spots else None
        everyone = cKDTree([b["c"] for b in self.buildings])
        area = np.array([b["shape"].area for b in self.buildings])
        asks = []
        for b in self.buildings:
            around = everyone.query_ball_point(b["c"], 55)
            b["dense"] = min(1.0, float(area[around].sum()) / (math.pi * 55 ** 2) * 1.35)
            near = None
            if tree is not None:
                d, i = tree.query(b["c"], k=min(4, len(spots)), distance_upper_bound=90)
                near = [known[k] for k, q in zip(np.atleast_1d(i), np.atleast_1d(d)) if np.isfinite(q)]
                near = float(np.median(near)) if len(near) >= 2 else None
            asks.append({"kind": b["tags"]["building"].lower(), "area": b["shape"].area, "dense": b["dense"], "near": near or 0,
                         "key": zlib.crc32(b["tags"]["_id"].encode()) % 1000003})
        for i in range(0, len(asks), 400):
            for b, g in zip(self.buildings[i:i + 400], self.call("guesses", "fill", rules=rules, buildings=asks[i:i + 400])["buildings"]):
                tags = b["tags"]
                b.update(floors=max(1, int(round(b["told"] or g["floors"]))), walls=g.get("walls", "cream"), tiles=g.get("tiles", "red"), pitch=float(g.get("pitch", 30)),
                         roof=g.get("roof", "hip"), seed=zlib.crc32(tags["_id"].encode()))
                shape = tags.get("roof:shape")
                if shape:
                    b["roof"] = "flat" if shape == "flat" else "hip"
                b["paint"], b["cover"] = colour(tags.get("building:colour") or tags.get("building:color")), colour(tags.get("roof:colour") or tags.get("roof:color"))
                b["eaves"] = b["floors"] * 3.1 + .4
                roof = metres(tags.get("roof:height"))
                if b["tall"]:                          # the map's height is the whole house, roof and all
                    b["eaves"] = max(2.4, b["tall"] - (roof if roof else (0 if b["roof"] == "flat" else min(2.4, b["tall"] * .16))))
                    b["floors"] = max(1, int(round((b["eaves"] - .4) / 3.1)))
                low = np.array(b["rings"][0])
                y = self.at(low[:, 0], low[:, 1])
                b["low"], b["base"] = float(y.min()), float(y.min() + (y.max() - y.min()) * .55)
                b["top"] = b["base"] + b["eaves"]

    def plant(self, seed=4):
        r = np.random.default_rng(seed)
        free = prep(unary_union([b["shape"].buffer(1.6) for b in self.buildings] + self.road)) if self.buildings or self.road else None
        out = []
        for (x, z), tags in self.trees_known:
            if max(abs(x), abs(z)) < self.half - 2:
                tall = metres(tags.get("height"))
                out.append((x, z, min(1.6, max(.4, (tall or 8.5) / 9)), 1 if tags.get("leaf_type") == "needleleaved" else 0))
        self.forest = np.zeros((0, 4))
        if self.half > 1000:                                # too many to stand alone: woods are planted as one
            step = 5.5
            axis = np.arange(-self.half + 3, self.half - 3, step)
            x, z = np.meshgrid(axis, axis)
            x, z = x.ravel() + r.uniform(-2.4, 2.4, x.size), z.ravel() + r.uniform(-2.4, 2.4, x.size)
            k = (self.n - 1) / (2 * self.half)
            ask = lambda m: m[np.clip(((z + self.half) * k).round().astype(int), 0, self.n - 1), np.clip(((x + self.half) * k).round().astype(int), 0, self.n - 1)]
            woods = ImageMask(self.n, self.half, [p for kind, p in self.areas if kind == "wood"])
            stay = ndimage.binary_dilation(ImageMask(self.n, self.half, self.road + self.walk + [b["shape"] for b in self.buildings] + [p for kind, p in self.areas if kind in ("water", "runway", "apron")]), iterations=max(1, int(round(3 / self.STEP))))
            ok = ask(woods & ~stay)
            x, z = x[ok], z[ok]
            if len(x) > 90000:
                pick = r.choice(len(x), 90000, replace=False)
                x, z = x[pick], z[pick]
            self.forest = np.column_stack([x, z, r.uniform(7, 15, len(x)), r.random(len(x))])
        every = {"wood": 46, "park": 190, "garden": 120, "orchard": 46, "scrub": 90}
        if self.half > 1000:
            del every["wood"]
        for kind, p in self.areas:
            if kind not in every:
                continue
            a, b, c, d = p.bounds
            inside, want = prep(p), min(900, int(p.area / every[kind]))
            for _ in range(want):
                q = Point(r.uniform(a, c), r.uniform(b, d))
                if inside.contains(q) and not (free and free.intersects(q)):
                    size = {"wood": (.8, 1.3), "orchard": (.34, .46), "scrub": (.25, .45), "garden": (.35, .7)}.get(kind, (.6, 1.1))
                    out.append((q.x, q.y, float(r.uniform(*size)), 0))
        # people plant trees behind their houses
        for b in self.buildings:
            if b.get("dense", 1) < .5 and b["shape"].area > 40 and r.random() < .55:
                q = Point(b["c"][0] + r.normal(0, 14), b["c"][1] + r.normal(0, 14))
                if max(abs(q.x), abs(q.y)) < self.half - 3 and not (free and free.intersects(q)):
                    out.append((q.x, q.y, float(r.uniform(.35, .8)), 0))
        r.shuffle(out)
        return [tuple(t) for t in out[:2000 if self.half < 1000 else 3500]]

    def start(self):
        """Where to stand: on a street, as near the middle as there is one."""
        best = None
        for l in self.lines:
            if l["class"] in ("steps", "motorway", "trunk", "path"):
                continue
            s = LineString(l["line"])
            q = s.interpolate(s.project(Point(0, 0)))
            d = math.hypot(q.x, q.y) - (6 if l["kind"] == "walk" and l["class"] == "pedestrian" else 0)
            inside = any(b["shape"].contains(q) for b in self.buildings if abs(b["c"][0] - q.x) < 60 and abs(b["c"][1] - q.y) < 60)
            if not inside and (best is None or d < best[0]):
                best = (d, q.x, q.y)
        return (best[1], best[2]) if best else (0.0, 0.0)
