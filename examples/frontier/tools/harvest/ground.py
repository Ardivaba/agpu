#!/usr/bin/env python3
# The harvest scene's sand: low-poly dune terrain as OBJ files (flat-shaded: one normal per face, like the pack's meshes).
#
#   python3 examples/frontier/tools/harvest/ground.py            writes ../../harvest/ground/*.obj + ground.json
#   python3 examples/frontier/tools/harvest/ground.py --height X Z   prints the height of dunes_field at (X, Z)
#
# dunes_field.obj   a 280 x 280 m field of rolling dunes, origin at its centre. Inside a radius of PAD m it is exactly
#                   flat at y = 0 (where the crawler and the figures stand); from PAD to PAD + BLEND the dunes rise.
#                   Ridges run roughly along X (across the view of a camera looking down -Z), with a soft windward and a
#                   steeper lee side. Beyond 90 m the relief grows into the far ridges.
# dune_ridge_a/b/c.obj   single low ridges (zero height at their border) to lay on the flat pad or over the field:
#                   18 x 8 m / 26 x 10 m / 12 x 7 m, 0.7 / 1.0 / 0.45 m high, the crest along X.
# UVs are world x, z / 6 m (the tiling of the first scene's rock materials), so models/textures/Sand_Orange_01.png tiles.
# No material in the files: give the entity a scene material.

import math, os, sys, json, random

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "harvest", "ground"))
PAD, BLEND, SIZE, CELL, UV = 14.0, 16.0, 280.0, 4.0, 6.0
SINK = 0.03   # the ridge pieces' border is this far under y = 0, so it never z-fights with the ground it lies on

def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)

def ridge(u, sharp=0.72):
    """one dune period in u (0..1): a long windward rise and a short lee fall, 0..1"""
    u = u % 1.0
    return smooth(0, 1, u / sharp) if u < sharp else smooth(0, 1, (1 - u) / (1 - sharp))

def dunes(x, z):
    """the unmasked relief (m)"""
    w1 = 6.0 * math.sin(x * 0.045 + 1.3) + 3.0 * math.sin(x * 0.11 + z * 0.02)
    h = 1.25 * ridge((z + w1) / 23.0) * (0.65 + 0.35 * math.sin(x * 0.031 + 0.4))
    w2 = 4.0 * math.sin(x * 0.07 - 0.8)
    h += 0.55 * ridge((z * 0.92 + x * 0.38 + w2) / 11.0 + 0.3) * (0.6 + 0.4 * math.sin(x * 0.05 + z * 0.043))
    h += 0.18 * math.sin(x * 0.31 + 1.0) * math.sin(z * 0.27)
    return h

def height(x, z):
    r = math.hypot(x, z)
    m = smooth(PAD, PAD + BLEND, r)
    far = 1.0 + 2.2 * smooth(90, 140, r)
    return (dunes(x, z) - 0.25) * m * far

def write_obj(path, tris, comment):
    """tris: list of 3 (x, y, z) tuples, counter-clockwise seen from above"""
    with open(path, "w") as f:
        f.write("# %s\n# written by tools/harvest/ground.py\n" % comment)
        n = 0
        for a, b, c in tris:
            ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            l = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            if ny < 0: a, c = c, a; nx, ny, nz = -nx, -ny, -nz
            for p in (a, b, c):
                f.write("v %.3f %.3f %.3f\nvt %.4f %.4f\n" % (p[0], p[1], p[2], p[0] / UV, p[2] / UV))
            f.write("vn %.4f %.4f %.4f\n" % (nx / l, ny / l, nz / l))
            k = n * 3; n += 1
            f.write("f %d/%d/%d %d/%d/%d %d/%d/%d\n" % (k + 1, k + 1, n, k + 2, k + 2, n, k + 3, k + 3, n))
    return n

def grid(x0, x1, z0, z1, cell, h, jitter, seed, keep=None):
    """a jittered triangle grid over the rectangle; h(x, z) -> y"""
    rnd = random.Random(seed)
    nx, nz = int(round((x1 - x0) / cell)), int(round((z1 - z0) / cell))
    P = [[None] * (nx + 1) for _ in range(nz + 1)]
    for j in range(nz + 1):
        for i in range(nx + 1):
            x, z = x0 + i * cell, z0 + j * cell
            if 0 < i < nx and 0 < j < nz:
                x += (rnd.random() - 0.5) * cell * jitter; z += (rnd.random() - 0.5) * cell * jitter
            P[j][i] = (x, h(x, z), z)
    tris = []
    for j in range(nz):
        for i in range(nx):
            a, b, c, d = P[j][i], P[j][i + 1], P[j + 1][i + 1], P[j + 1][i]
            for t in (((a, d, b), (b, d, c)) if (i + j) % 2 else ((a, d, c), (a, c, b))):
                if keep is None or keep(t): tris.append(t)
    return tris

def piece(length, width, top, seed):
    """one ridge: crest along X, asymmetric across Z, zero at the border"""
    rnd = random.Random(seed); ph = rnd.random() * 6
    def h(x, z):
        u, v = x / (length / 2), z / (width / 2)
        edge = max(0.0, 1 - u * u) ** 1.2
        crest = 0.18 * math.sin(u * 2.2 + ph)                 # the crest line wanders
        t = (v - crest + 1) / 2
        prof = ridge(max(0.0, min(0.999, t)), 0.68) if 0 < t < 1 else 0.0
        return top * prof * edge * (0.8 + 0.2 * math.sin(u * 5 + ph)) - SINK
    return grid(-length / 2, length / 2, -width / 2, width / 2, 1.6 if length > 15 else 1.2, h, 0.4, seed,
                keep=lambda t: max(p[1] for p in t) > -SINK + 0.002)

def main():
    if "--height" in sys.argv:
        k = sys.argv.index("--height"); print("%.3f" % height(float(sys.argv[k + 1]), float(sys.argv[k + 2]))); return
    os.makedirs(OUT, exist_ok=True)
    info = {"units": "meters, +Y up; origin at the centre, on the flat pad (y = 0)", "uv": "x / %g, z / %g" % (UV, UV), "files": {}}
    t = grid(-SIZE / 2, SIZE / 2, -SIZE / 2, SIZE / 2, CELL, height, 0.4, 7)
    n = write_obj(os.path.join(OUT, "dunes_field.obj"), t, "harvest ground: dune field, flat within %g m of the origin" % PAD)
    ys = [p[1] for tr in t for p in tr]
    info["files"]["dunes_field.obj"] = {"size": [SIZE, round(max(ys) - min(ys), 2), SIZE], "min_y": round(min(ys), 2), "max_y": round(max(ys), 2), "triangles": n,
                                        "flat_radius": PAD, "full_relief_from": PAD + BLEND,
                                        "what": "rolling dune field; ridges run along X; exactly y = 0 within flat_radius of the origin"}
    for name, (L, W, T, seed) in {"dune_ridge_a": (18, 8, 0.7, 3), "dune_ridge_b": (26, 10, 1.0, 5), "dune_ridge_c": (12, 7, 0.45, 9)}.items():
        t = piece(L, W, T, seed)
        n = write_obj(os.path.join(OUT, name + ".obj"), t, "harvest ground: one low dune ridge, crest along X, lee side towards +Z")
        info["files"][name + ".obj"] = {"size": [L, round(max(p[1] for tr in t for p in tr), 2), W], "triangles": n,
                                        "what": "single ridge whose border is %g m under its origin plane: lay it on flat ground (y = 0), crest along X, steep side +Z" % SINK}
    # heights on a 2 m lattice for whoever places things on the field without running this script
    step = 2.0; half = 60
    info["height_lattice"] = {"step": step, "x0": -half, "z0": -half, "count": int(2 * half / step) + 1,
                              "rows_z_then_x": [[round(height(-half + i * step, -half + j * step), 2) for i in range(int(2 * half / step) + 1)] for j in range(int(2 * half / step) + 1)]}
    json.dump(info, open(os.path.join(OUT, "ground.json"), "w"))
    print({k: (v["size"], v["triangles"]) for k, v in info["files"].items()})

main()
