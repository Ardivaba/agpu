"""The ground's texture and the panel's map."""
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

PIXELS = 1024
SEASONS = {"Spring": (1.0, 1.06, .92), "Summer": (1.0, 1.0, 1.0), "Autumn": (1.16, .92, .66), "Winter": (.86, .86, .84)}
LAND = {"grass": ("grass", (1, 1, 1)), "park": ("grass", (.94, 1.02, .9)), "garden": ("grass", (.92, 1.04, .84)), "wood": ("grass", (.66, .70, .62)), "orchard": ("grass", (1.1, 1.0, .8)),
        "scrub": ("grass", (.9, .88, .74)), "field": ("grass", (1.45, 1.15, .86)), "pitch": ("grass", (.8, 1.08, .74)), "sand": ("sand", (1, 1, 1)), "gravel": ("sand", (.72, .70, .68)),
         "paved": ("asphalt", (1.5, 1.46, 1.4)), "water": (None, (.17, .31, .37)), "apron": ("asphalt", (1.9, 1.86, 1.76)), "runway": ("asphalt", (1.05, 1.05, 1.06))}
DEEP, SHALLOW, REEF = (.035, .16, .30), (.22, .58, .60), (.10, .44, .52)


def tiles(place):
    return 8 if 1000 < place.half <= 2500 else 4


def mask(shapes, size, ox, oz, scale, blur=.7):
    im = Image.new("L", (size, size))
    d = ImageDraw.Draw(im)
    for p in shapes:
        a, b, c, e = p.bounds
        if a > ox + size * scale or c < ox or b > oz + size * scale or e < oz:
            continue
        d.polygon([((x - ox) / scale, (z - oz) / scale) for x, z in p.exterior.coords], fill=255)
        for r in p.interiors:
            d.polygon([((x - ox) / scale, (z - oz) / scale) for x, z in r.coords], fill=0)
    m = np.asarray(im, "f4") / 255
    return ndimage.gaussian_filter(m, blur)[..., None] if blur else m[..., None]


def ground(place, season, surfaces, folder, name, progress):
    load = lambda f: np.asarray(Image.open(f).convert("RGB").resize((512, 512), Image.LANCZOS), "f4") / 255
    tex = {k: load(f) for k, f in surfaces.items() if k in ("grass", "sand", "asphalt", "paving")}
    TILES = tiles(place)
    half, span = place.half, 2 * place.half / TILES
    scale, tint = span / PIXELS, np.array(SEASONS[season])
    r = np.random.default_rng(3)
    tone = ndimage.zoom(r.standard_normal((34, 34)), 1024 / 34, order=3)
    built = ndimage.gaussian_filter(mask([b["shape"] for b in place.buildings], 512, -half, -half, 2 * half / 512, 0)[..., 0], 512 / (2 * half) * 24)
    town = np.clip((built - .24) / .22, 0, 1)                           # close together, people pave between the houses
    files, order = {}, ["field", "grass", "scrub", "orchard", "garden", "park", "wood", "sand", "gravel", "paved", "pitch", "water", "apron", "runway"]
    ix = np.arange(PIXELS)
    for tz in range(TILES):
        for tx in range(TILES):
            ox, oz = -half + tx * span, -half + tz * span
            X, Z = np.meshgrid(ox + (ix + .5) * scale, oz + (ix + .5) * scale)

            def far(g):
                k = (g.shape[0] - 1) / (2 * half)
                return ndimage.map_coordinates(g, [(Z + half) * k, (X + half) * k], order=1, mode="nearest")[..., None].astype("f4")

            def tile(k, metres):
                return tex[k][(Z / metres * 512).astype(int) % 512, (X / metres * 512).astype(int) % 512]
            t = far(tone)
            c = tile("grass", 9) * tint * (1 + t * .06)
            c = c + (tile("paving", 5) * np.array([.86, .82, .76]) * (1 + t * .03) - c) * far(town)
            for kind in order:
                shapes = [p for k, p in place.areas if k == kind]
                if not shapes:
                    continue
                m = mask(shapes, PIXELS, ox, oz, scale, 1.1)
                if m.max() == 0:
                    continue
                k, q = LAND[kind]
                want = np.array(q) if k is None else tile(k, 9 if k == "grass" else 6) * np.array(q) * (tint if k == "grass" else 1) * (1 + t * .05)
                c = c + (want - c) * m
            if place.wet is not None:
                wet = mask(place.sea_parts, PIXELS, ox, oz, scale, 1.1)
                out = far(place.depth)
                reef = ndimage.gaussian_filter(mask([p for k, p in place.areas if k == "reef"], PIXELS, ox, oz, scale, 0), (8 / scale / 2, 8 / scale / 2, 0))
                off = np.array(SHALLOW) + (np.array(DEEP) - SHALLOW) * np.clip(out / 260, 0, 1) ** .6
                on = np.array(SHALLOW) + (np.array(REEF) - SHALLOW) * np.clip(out / 500, 0, 1)
                water = off + (on - off) * reef
                beach = np.clip(1 - ndimage.gaussian_filter(1 - wet, (14 / scale / 2, 14 / scale / 2, 0)), 0, 1) * (1 - wet)
                c = c + (tile("sand", 6) * np.array([1.12, 1.08, 1.0]) - c) * np.clip(beach * 2.2, 0, 1)
                c = c + (water * (1 + t * .03) - c) * wet
                c = c + (np.array([.93, .97, .96]) - c) * np.clip(1 - np.abs(wet - .5) * 2, 0, 1) * .5
            c = c + (tile("paving", 4.5) * np.array([.92, .88, .82]) - c) * mask(place.walk, PIXELS, ox, oz, scale)
            c = c + (tile("asphalt", 6) - c) * mask(place.road, PIXELS, ox, oz, scale)
            near = mask([b["shape"] for b in place.buildings], PIXELS, ox, oz, scale, 0)
            c = c * (1 - .30 * ndimage.gaussian_filter(near, (2.4 / scale / 2, 2.4 / scale / 2, 0)))
            file = "%s-ground-%d-%d.jpg" % (name, tx, tz)
            Image.fromarray((np.clip(c, 0, 1) * 255).astype("u1")).save(os.path.join(folder, file), quality=90)
            files[tx, tz] = file
            progress((tz * TILES + tx + 1) / TILES ** 2)
    return files


MAP = {"grass": (207, 221, 178), "park": (196, 219, 170), "garden": (203, 222, 176), "wood": (168, 198, 146), "orchard": (204, 217, 168), "scrub": (204, 209, 170), "field": (232, 224, 190),
       "pitch": (176, 212, 162), "sand": (238, 226, 190), "gravel": (218, 212, 204), "paved": (226, 221, 212), "water": (150, 194, 214), "apron": (214, 210, 204), "runway": (170, 170, 174)}


def map_picture(place, trees, path, size=568):
    k = 2
    S, half = size * k, place.half
    n = np.dstack([-place.gx * 1.4, -place.gz * 1.4, np.ones_like(place.h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    shade = .62 + .52 * np.clip(n @ np.array([-.5, -.55, .67]), 0, 1)
    base = np.array([238, 233, 222]) * np.ones(shade.shape + (1,))
    up = lambda a: np.asarray(Image.fromarray(a).resize((S, S), Image.BICUBIC))
    im = Image.fromarray(up(np.clip(base * shade[..., None], 0, 255).astype("u1")))
    d = ImageDraw.Draw(im)
    at = lambda p: ((p[0] + half) / (2 * half) * S, (p[1] + half) / (2 * half) * S)

    def poly(p, fill, hole=None, outline=None):
        d.polygon([at(q) for q in p.exterior.coords], fill=fill, outline=outline)
        for r in p.interiors:
            d.polygon([at(q) for q in r.coords], fill=hole or (236, 231, 219))
    for p in place.sea_parts:
        poly(p, (150, 194, 214))
    for k2, p in place.areas:
        if k2 == "reef" and place.sea is not None:
            inside = p.intersection(place.sea)
            for q in getattr(inside, "geoms", [inside]):
                if q.geom_type == "Polygon":
                    poly(q, (170, 214, 218))
    for kind in MAP:
        for k2, p in place.areas:
            if k2 == kind:
                poly(p, MAP[kind])
    for p in place.walk:
        poly(p, (250, 246, 238))
    for p in place.road:
        poly(p, (255, 255, 252), outline=(214, 205, 190))
    for x, z, s, _ in trees:
        u, v = at((x, z))
        q = max(1.6, 2.2 * s * S / (2 * half) * 1.1)
        d.ellipse([u - q, v - q, u + q, v + q], fill=(142, 178, 122))
    for b in place.buildings:
        told = b.get("told") is not None
        for dx, fill in ((2.4, (196, 184, 166)), (0, (214, 152, 118) if told else (222, 190, 162))):
            p = b["shape"]
            d.polygon([(u + dx, v + dx) for u, v in (at(q) for q in p.exterior.coords)], fill=fill, outline=(178, 128, 102) if dx == 0 else None)
            if dx == 0:
                for r in p.interiors:
                    d.polygon([at(q) for q in r.coords], fill=(240, 235, 224))
    x, z = place.start()
    u, v = at((x, z))
    d.ellipse([u - 15, v - 15, u + 15, v + 15], fill=(255, 255, 255))
    d.ellipse([u - 10, v - 10, u + 10, v + 10], fill=(52, 120, 246))
    im = im.resize((size, size), Image.LANCZOS)
    corner = Image.new("L", (size * 2, size * 2))
    ImageDraw.Draw(corner).rounded_rectangle([0, 0, size * 2 - 1, size * 2 - 1], 30, fill=255)
    im.putalpha(corner.resize((size, size), Image.LANCZOS))
    im.save(path)
