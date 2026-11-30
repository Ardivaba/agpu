"""Writes .glb files: one mesh, a primitive per material, pictures left as files beside it."""
import json

import numpy as np


class Builder:
    """Triangles by material name."""

    def __init__(self):
        self.parts = {}

    def add(self, material, p, n, uv, index):
        part = self.parts.setdefault(material, [[], [], [], [], 0])
        p = np.asarray(p, "f4").reshape(-1, 3)
        part[0].append(p)
        part[1].append(np.broadcast_to(np.asarray(n, "f4"), p.shape))
        part[2].append(np.asarray(uv, "f4").reshape(-1, 2))
        part[3].append(np.asarray(index, "u4").ravel() + part[4])
        part[4] += len(p)

    def quad(self, material, a, b, c, d, uv=None):
        """a b c d counter-clockwise seen from outside."""
        a, b, c, d = (np.asarray(v, float) for v in (a, b, c, d))
        n = np.cross(b - a, d - a)
        length = np.linalg.norm(n)
        if length < 1e-9:
            return
        if uv is None:
            w, h = np.linalg.norm(b - a), np.linalg.norm(d - a)
            uv = [(0, h), (w, h), (w, 0), (0, 0)]
        self.add(material, [a, b, c, d], n / length, uv, [0, 1, 2, 0, 2, 3])

    def box(self, material, o, u, v, w):
        """The five outer faces of the box at corner o with sides u, v, w (w points outwards)."""
        o, u, v, w = (np.asarray(k, float) for k in (o, u, v, w))
        self.quad(material, o + w, o + u + w, o + u + v + w, o + v + w)
        self.quad(material, o, o + w, o + v + w, o + v)
        self.quad(material, o + u + w, o + u, o + u + v, o + u + v + w)
        self.quad(material, o + v + w, o + u + v + w, o + u + v, o + v)
        self.quad(material, o, o + u, o + u + w, o + w)

    def empty(self):
        return not self.parts

    def save(self, path, materials):
        blobs, views, accessors, prims, mats, images, size = [], [], [], [], [], [], 0

        def accessor(data, kind, component, target, bounds=False):
            nonlocal size
            raw = data.tobytes()
            raw += b"\0" * (-len(raw) % 4)
            views.append({"buffer": 0, "byteOffset": size, "byteLength": len(raw), "target": target})
            blobs.append(raw)
            size += len(raw)
            a = {"bufferView": len(views) - 1, "componentType": component, "count": len(data), "type": kind}
            if bounds:
                a["min"], a["max"] = data.min(0).tolist(), data.max(0).tolist()
            accessors.append(a)
            return len(accessors) - 1

        for name, (p, n, uv, index, _) in self.parts.items():
            look = materials[name]
            m = {"name": name, "pbrMetallicRoughness": {"baseColorFactor": list(look["color"]) + [1.0], "metallicFactor": 0.0,
                                                        "roughnessFactor": look.get("rough", 0.9)}}
            if look.get("glow"):
                m["emissiveFactor"] = list(look["glow"])
            if look.get("picture"):
                if look["picture"] not in images:
                    images.append(look["picture"])
                m["pbrMetallicRoughness"]["baseColorTexture"] = {"index": images.index(look["picture"])}
            mats.append(m)
            prims.append({"attributes": {"POSITION": accessor(np.concatenate(p), "VEC3", 5126, 34962, True),
                                         "NORMAL": accessor(np.concatenate(n), "VEC3", 5126, 34962),
                                         "TEXCOORD_0": accessor(np.concatenate(uv), "VEC2", 5126, 34962)},
                          "indices": accessor(np.concatenate(index), "SCALAR", 5125, 34963), "material": len(mats) - 1})
        doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}], "meshes": [{"primitives": prims}],
               "materials": mats, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": size}]}
        if images:
            doc["images"] = [{"uri": i} for i in images]
            doc["samplers"] = [{"wrapS": 10497, "wrapT": 10497}]
            doc["textures"] = [{"source": i, "sampler": 0} for i in range(len(images))]
        head = json.dumps(doc).encode()
        head += b" " * (-len(head) % 4)
        body = b"".join(blobs)
        with open(path, "wb") as f:
            f.write(b"glTF" + np.array([2, 28 + len(head) + len(body), len(head), 0x4E4F534A], "<u4").tobytes() + head)
            f.write(np.array([len(body), 0x004E4942], "<u4").tobytes() + body)
