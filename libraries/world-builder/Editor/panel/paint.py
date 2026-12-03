"""Pictures: the ground's texture (surfaces blended by slope, height and season, streets painted in) and the panel's map."""
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from land import HALF, N, STEP, fbm, smooth

TILES, PIXELS = 4, 1024
SEASONS = {"Spring": ((1.0, 1.06, .92), 0.0), "Summer": ((1.0, 1.0, 1.0), 0.0), "Autumn": ((1.22, .92, .62), 0.0), "Winter": ((.86, .88, .90), .85)}


def load(path, size=512):
    return np.asarray(Image.open(path).convert("RGB").resize((size, size), Image.LANCZOS), "f4") / 255


def weights(land, p, random):
    wob = fbm(random, 4, 10)
    h, slope = land.h, land.slope
    rock = smooth(.62, .98, slope + wob * .14)
    sand = smooth(3.4, 1.2, h + wob * 1.6) * (1 - rock)
    line = max(p["relief"] * .95, float(np.percentile(h, 93)))
    snow = smooth(line * .86, line * 1.12, h + wob * 18) * (p["relief"] > 85) * smooth(1.0, .55, slope)
    winter = SEASONS[p["season"]][1]
    snow = np.maximum(snow, winter * smooth(1.0, .5, slope) * smooth(1.5, 4, h))
    stream = smooth(3.75, 4.5, np.log10(land.water + 1)) * smooth(-.2, .6, h)
    stream = np.clip(ndimage.gaussian_filter(ndimage.maximum_filter(stream, 2), .7) * 1.3, 0, 1)
    if land.town:
        axis = np.linspace(-HALF, HALF, N)
        x, z = np.meshgrid(axis, axis)
        stream = stream * smooth(land.town[2] * .9, land.town[2] * 1.15, np.hypot(x - land.town[0], z - land.town[1]))
    return rock, sand, snow, stream, wob


def ground(land, made, p, surfaces, folder, name, progress):
    """The terrain's pictures, one a tile, 25 cm a pixel."""
    random = np.random.default_rng(p["seed"] + 5)
    rock, sand, snow, stream, wob = weights(land, p, random)
    tone = fbm(random, 4, 6)
    tint = np.array(SEASONS[p["season"]][0])
    tex = {k: load(f) for k, f in surfaces.items() if k in ("grass", "rock", "sand", "snow", "asphalt", "paving")}
    for k in ("grass", "rock", "sand", "snow", "asphalt"):            # keep the grain, soften how hard a tile repeats
        mean = tex[k].mean((0, 1))
        tex[k] = mean + (tex[k] - mean) * (1.5 if k == 'rock' else 1.05)
    span, scale = 2 * HALF / TILES, 2 * HALF / TILES / PIXELS
    files = {}
    ix = np.arange(PIXELS)
    for tz in range(TILES):
        for tx in range(TILES):
            ox, oz = -HALF + tx * span, -HALF + tz * span
            X, Z = np.meshgrid(ox + (ix + .5) * scale, oz + (ix + .5) * scale)
            f = lambda g: land.sample(g, X, Z)[..., None].astype("f4")
            def tile(k, metres):
                u, v = (X / metres * 512).astype(int) % 512, (Z / metres * 512).astype(int) % 512
                return tex[k][v, u]
            t = f(tone)
            c = tile("grass", 11) * tint * (1 + t * .30) * np.array([1 + .0, 1, 1])
            c = c + t * np.array([.035, .015, -.012])
            c = c + (tile("sand", 9) - c) * f(sand)
            strata = np.sin((f(land.h) + f(wob) * 7) * 1.15) * .07 + np.sin((f(land.h) + f(wob) * 5) * .31) * .06
            cliff = tile("rock", 17) * .55 + tile("rock", 5.3) * .45
            c = c + (cliff * np.array([1.0, .95, .88]) * (.92 + strata + t * .25) - c) * f(rock)
            c = c + (tile("snow", 14) - c) * f(snow)
            s = f(stream)
            c = c + (np.array([.17, .30, .36]) - c) * smooth(.25, .75, s) * .92
            c = c * (1 - .25 * smooth(.02, .25, s) * (1 - smooth(.25, .75, s)))
            under = smooth(.4, -6, f(land.h))
            c = c * (1 - under * np.array([.55, .30, .22]))
            if made:
                def mask(shapes, grow=0.0):
                    im = Image.new("L", (PIXELS, PIXELS))
                    d = ImageDraw.Draw(im)
                    for g in shapes:
                        g = g.buffer(grow) if grow else g
                        for poly in getattr(g, "geoms", [g]):
                            if poly.is_empty or poly.bounds[0] > ox + span or poly.bounds[2] < ox or poly.bounds[1] > oz + span or poly.bounds[3] < oz:
                                continue
                            d.polygon([((x - ox) / scale, (z - oz) / scale) for x, z in poly.exterior.coords], fill=255)
                            for r in poly.interiors:
                                d.polygon([((x - ox) / scale, (z - oz) / scale) for x, z in r.coords], fill=0)
                    return ndimage.gaussian_filter(np.asarray(im, "f4") / 255, .7)[..., None]
                pave, road, kerb = mask(made["pavement"]), mask(made["road"]), mask(made["road"], .28)
                yard = mask([lot["shape"] for lot in made["lots"]], .9)
                c = c + (tile("sand", 7) * np.array([.78, .76, .72]) - c) * yard * .55
                c = c + (tile("paving", 4.5) - c) * pave
                c = c + (np.array([.68, .67, .64]) - c) * kerb
                c = c + (tile("asphalt", 6) * np.array([1.05, 1.03, 1.0]) - c) * road
                base = mask([lot["shape"] for lot in made["lots"]], .5)     # a little shade where a wall meets the ground
                c = c * (1 - .22 * ndimage.gaussian_filter(base, (3, 3, 0)))
            file = "%s-ground-%d-%d.jpg" % (name, tx, tz)
            Image.fromarray((np.clip(c, 0, 1) * 255).astype("u1")).save(os.path.join(folder, file), quality=90)
            files[tx, tz] = file
            progress((tz * TILES + tx + 1) / TILES ** 2)
    return files


def map_picture(land, made, trees, p, path, size=640):
    """The map in the panel: shaded relief, water, streets and roofs."""
    k = 2
    S = size * k
    zoom = S / N
    up = lambda a: ndimage.zoom(a, zoom, order=1)[:S, :S]
    random = np.random.default_rng(p["seed"] + 5)
    rock, sand, snow, stream, wob = weights(land, p, random)
    tint = np.array(SEASONS[p["season"]][0])
    c = np.array([.46, .58, .30])[None, None] * tint * np.ones((N, N, 1)) * (1 + fbm(random, 4, 6)[..., None] * .18)
    for w, colour in ((sand, (.90, .82, .62)), (rock, (.58, .54, .49)), (snow, (.96, .97, .98)), (smooth(.25, .7, stream), (.30, .52, .64))):
        c = c + (np.array(colour) - c) * w[..., None]
    n = np.dstack([-land.gx * 1.5, -land.gz * 1.5, np.ones((N, N))])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    light = np.array([-.52, -.58, .63])
    c = c * (0.42 + .86 * np.clip(n @ light, 0, 1))[..., None]
    deep = smooth(0, -22, land.h)[..., None]
    sea = np.array([.38, .66, .72]) * (1 - deep) + np.array([.13, .34, .50]) * deep
    c = np.where((land.h < 0)[..., None], sea, c)
    c = np.dstack([up(c[..., i]) for i in range(3)])
    hi = up(land.h)
    c = np.where((hi < 0)[..., None] & (np.abs(hi) < .5)[..., None], c * .7 + .3, c)
    im = Image.fromarray((np.clip(c, 0, 1) * 255).astype("u1"))
    d = ImageDraw.Draw(im)
    at = lambda x, z: ((x + HALF) / (2 * HALF) * S, (z + HALF) / (2 * HALF) * S)
    if trees is not None:
        for x, z, s, kind in trees:
            u, v = at(x, z)
            r = 2.6 * s
            d.ellipse([u - r + 1, v - r + 1.5, u + r + 1, v + r + 1.5], fill=(40, 58, 34))
            d.ellipse([u - r, v - r, u + r, v + r], fill=tuple(int(q * 255) for q in np.clip(np.array([.24, .40, .20]) * tint, 0, 1)))
    if made:
        for poly in made["pavement"]:
            d.polygon([at(*q) for q in poly.exterior.coords], fill=(214, 204, 184))
            for r in poly.interiors:
                d.polygon([at(*q) for q in r.coords], fill=(150, 166, 104))
        for pts in made["lines"]:
            d.line([at(*q) for q in pts], fill=(247, 240, 224), width=7, joint="curve")
        for lot in made["lots"]:
            ring = [at(*q) for q in lot["ring"]]
            colour = {"red": (196, 92, 62), "brown": (146, 100, 74), "slate": (108, 120, 136)}[lot["house"]["tiles"]]
            d.polygon([(u + 2, v + 3) for u, v in ring], fill=(92, 92, 72))
            d.polygon(ring, fill=colour, outline=tuple(int(q * .72) for q in colour))
    im = im.resize((size, size), Image.LANCZOS)
    corner = Image.new("L", (size * 2, size * 2))
    ImageDraw.Draw(corner).rounded_rectangle([0, 0, size * 2 - 1, size * 2 - 1], 36, fill=255)
    im.putalpha(corner.resize((size, size), Image.LANCZOS))
    im.save(path)
