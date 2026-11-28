#!/usr/bin/env python3
# The atlas colours a converted model uses, by surface area: python3 tools/town/swatches.py town/models/X.glb [...]
# (for the "recolor" entries of a composed colourway in convert_list.json: which sRGB swatches to move). Needs numpy, Pillow.
import json, struct, sys, os
import numpy as np
from PIL import Image
def load(path):
    d = open(path, "rb").read(); n = struct.unpack("<I", d[12:16])[0]; j = json.loads(d[20:20 + n]); b = d[20 + n + 8:]
    def acc(i):
        a = j["accessors"][i]; bv = j["bufferViews"][a["bufferView"]]
        t = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a["componentType"]]; k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        return np.frombuffer(b, t, a["count"] * k, bv.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, k)
    return j, acc
def swatches(path, top=14):
    j, acc = load(path)
    for p in j["meshes"][0]["primitives"]:
        m = j["materials"][p["material"]]
        tx = m["pbrMetallicRoughness"].get("baseColorTexture")
        if tx is None or "TEXCOORD_0" not in p["attributes"]: continue
        uri = j["images"][j["textures"][tx["index"]]["source"]]["uri"]
        if "PolygonSciFiFrontier" not in uri: print(" ", m["name"], "(image)", uri); continue
        im = np.asarray(Image.open(os.path.join(os.path.dirname(path), uri)).convert("RGB"))
        P, U, I = acc(p["attributes"]["POSITION"]), acc(p["attributes"]["TEXCOORD_0"]), acc(p["indices"]).reshape(-1, 3)
        a = 0.5 * np.linalg.norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]), axis=1)
        uv = U[I].mean(axis=1); h, w = im.shape[:2]
        c = im[np.clip((uv[:, 1] % 1 * h).astype(int), 0, h - 1), np.clip((uv[:, 0] % 1 * w).astype(int), 0, w - 1)]
        key = (c // 12).astype(np.int64); key = key[:, 0] * 10000 + key[:, 1] * 100 + key[:, 2]
        tot = {}
        for k, ar, col in zip(key, a, c):
            t = tot.setdefault(int(k), [0.0, np.zeros(3)]); t[0] += ar; t[1] += col * ar
        print(" ", m["name"], uri, "area %.1f m2" % a.sum())
        for ar, col in sorted(((t[0], t[1] / t[0]) for t in tot.values()), key=lambda x: -x[0])[:top]:
            print("    %5.1f%%  sRGB (%3d, %3d, %3d)" % (100 * ar / a.sum(), *col))
if __name__ == "__main__":
    for f in sys.argv[1:]: print(os.path.basename(f)); swatches(f)
