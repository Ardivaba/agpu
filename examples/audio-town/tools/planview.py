#!/usr/bin/env python3
# planview.py: a floor plan of scenes/town.json at one height: the Synty meshes cut at that height (red), the
# acoustic / collider proxies there (blue), doors (green): checks that the proxies sit on the drawn walls.
#   python3 examples/audio-town/tools/planview.py [y] [x0,z0,x1,z1] [out.png]
import json, struct, sys, os, math, numpy as np
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
Y = float(sys.argv[1]) if len(sys.argv) > 1 else 1.2
X0, Z0, X1, Z1 = map(float, (sys.argv[2] if len(sys.argv) > 2 else "-35,-45,42,45").split(","))
OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(HERE, "out", "plan.png")
S = 1600 / max(X1 - X0, Z1 - Z0)
scene = json.load(open(os.path.join(ROOT, "scenes", "town.json")))
gltf = {m["name"]: m.get("gltf") for m in scene["meshes"]}
cache = {}
def tris(name):
    if name in cache: return cache[name]
    data = open(os.path.normpath(os.path.join(ROOT, "scenes", gltf[name])), "rb").read(); jl = struct.unpack_from("<I", data, 12)[0]
    js = json.loads(data[20:20 + jl]); b0 = 20 + jl + 8; T = []
    for m in js["meshes"]:
        for p in m["primitives"]:
            a = js["accessors"][p["attributes"]["POSITION"]]; bv = js["bufferViews"][a["bufferView"]]
            v = np.frombuffer(data, "<f4", a["count"] * 3, b0 + bv.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, 3)
            ia = js["accessors"][p["indices"]]; ib = js["bufferViews"][ia["bufferView"]]
            dt = {5123: "<u2", 5125: "<u4", 5121: "u1"}[ia["componentType"]]
            idx = np.frombuffer(data, dt, ia["count"], b0 + ib.get("byteOffset", 0) + ia.get("byteOffset", 0)).astype(int)
            T.append(v[idx].reshape(-1, 3, 3))
    cache[name] = np.concatenate(T); return cache[name]
def qrot(q, v):
    u = np.array(q[:3]); w = q[3]
    return v + 2 * np.cross(u, np.cross(u, v) + w * v)
im = Image.new("RGB", (int((X1 - X0) * S), int((Z1 - Z0) * S)), "white"); dr = ImageDraw.Draw(im)
P = lambda x, z: ((x - X0) * S, (z - Z0) * S)
for x in range(int(X0), int(X1) + 1, 5): dr.line([P(x, Z0), P(x, Z1)], fill=(235, 235, 235))
for z in range(int(Z0), int(Z1) + 1, 5): dr.line([P(X0, z), P(X1, z)], fill=(235, 235, 235))
for e in scene["entities"]:
    pos = np.array(e.get("position", [0, 0, 0])); q = e.get("rotation", [0, 0, 0, 1]); sc = np.array(e.get("scale", [1, 1, 1]))
    if not (X0 - 30 < pos[0] < X1 + 30 and Z0 - 30 < pos[2] < Z1 + 30): continue
    if e.get("acousticProxy") or (e.get("mesh") == "box" and e.get("body")):
        h = sc / 2; c = pos
        if not (c[1] - h[1] <= Y <= c[1] + h[1]): continue
        corners = [qrot(q, np.array([sx * h[0], 0, sz * h[2]])) + c for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        dr.polygon([P(p[0], p[2]) for p in corners], outline=(30, 60, 230), fill=(200, 210, 255))
        continue
    m = e.get("mesh")
    if not m or m not in gltf or not gltf[m]: continue
    door = any(c.get("type") == "Door" for c in e.get("components", []))
    T = tris(m) * sc; T = qrot(q, T.reshape(-1, 3)).reshape(-1, 3, 3) + pos
    d = T[:, :, 1] - Y; sel = (d.max(1) > 0) & (d.min(1) < 0)
    for t, dd in zip(T[sel], d[sel]):
        pts = []
        for i in range(3):
            a, b, da, db = t[i], t[(i + 1) % 3], dd[i], dd[(i + 1) % 3]
            if (da < 0) != (db < 0): pts.append(a + (b - a) * (da / (da - db)))
        if len(pts) == 2: dr.line([P(pts[0][0], pts[0][2]), P(pts[1][0], pts[1][2])], fill=(0, 170, 0) if door else (220, 20, 20), width=2 if door else 1)
dr.text((6, 6), f"y = {Y} m   x {X0}..{X1}   z {Z0}..{Z1} (north up)   grid 5 m   red: Synty meshes   blue: proxies   green: doors", fill="black")
im.save(OUT); print(OUT)
