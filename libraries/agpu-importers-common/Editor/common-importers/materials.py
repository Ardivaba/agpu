"""Materials. The engine has no material file: a material is one entry of a scene's `materials` array
(src/scene/README.md). An imported material is therefore `<name>.material.json` holding exactly such an entry, which
the editor adds to a scene when the material is used:

    { "name": "wood", "color": [r, g, b, a], "roughness": 0.6, "metallic": 0, "emissive": [r, g, b],
      "emissiveIntensity": 1, "texture": "<project-relative .png>", "alphaTest": false, "translucent": false,
      "twoSided": false, "unlit": false }

Colours are linear. A scene material takes a base colour texture only: normal and roughness maps reach the renderer
through a glTF model's own material, so the model importers embed those in the .glb instead.

This file reads Wavefront .mtl libraries. Standard library only.
"""
import json
import os
import re


def srgb_to_linear(c):
    c = max(0.0, min(1.0, float(c)))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_mtl(file):
    """[{name, Kd, Ks, Ke, Ns, d, map_Kd, ...}] in file order."""
    materials, current = [], None
    with open(file, encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.split("#", 1)[0].split(None, 1)
            if len(parts) < 2:
                continue
            key, rest = parts[0], parts[1].strip()
            if key.lower() == "newmtl":
                current = {"name": rest}
                materials.append(current)
            elif current is not None:
                if key.lower().startswith("map_") or key.lower() in ("bump", "norm"):
                    rest = re.sub(r"-\w+(\s+-?\d[\d.eE+-]*)+\s+", "", rest)       # drop options before the file name
                current[key.lower()] = rest
    return materials


def numbers(text, count, default):
    try:
        values = [float(v) for v in str(text).split()[:count]]
    except ValueError:
        return default
    return values + values[-1:] * (count - len(values)) if values else default


def from_mtl(entry, texture_path=None):
    """One .mtl material as a scene material entry, and what was dropped."""
    dropped = []
    kd = numbers(entry.get("kd"), 3, [0.8, 0.8, 0.8])
    opacity = numbers(entry.get("d"), 1, [1.0])[0]
    if "tr" in entry and "d" not in entry:
        opacity = 1.0 - numbers(entry["tr"], 1, [0.0])[0]
    # Phong shininess 0..1000 -> roughness: the usual sqrt(2 / (Ns + 2)) mapping
    ns = numbers(entry.get("ns"), 1, [None])[0]
    roughness = min(1.0, max(0.05, (2.0 / (ns + 2.0)) ** 0.5)) if ns is not None else 0.8
    material = {"name": entry["name"],
                "color": [round(srgb_to_linear(c), 5) for c in kd] + [round(opacity, 5)],
                "roughness": round(roughness, 4),
                "metallic": round(numbers(entry.get("pm"), 1, [0.0])[0], 4)}
    if "pr" in entry:
        material["roughness"] = round(numbers(entry["pr"], 1, [roughness])[0], 4)
    ke = numbers(entry.get("ke"), 3, [0, 0, 0])
    if any(ke):
        material["emissive"] = [round(srgb_to_linear(c), 5) for c in ke]
    if texture_path:
        material["texture"] = texture_path
        material["color"][:3] = [1.0, 1.0, 1.0]           # the texture is the colour
    if opacity < 0.999:
        material["translucent"] = True
    if "map_d" in entry:
        material["alphaTest"] = True
    for key, what in (("map_bump", "bump map"), ("bump", "bump map"), ("norm", "normal map"), ("map_ks", "specular map"),
                      ("map_ns", "shininess map"), ("map_pr", "roughness map"), ("map_pm", "metallic map"),
                      ("map_ke", "emissive map"), ("ks", "specular colour"), ("ni", "index of refraction"),
                      ("illum", "illumination model")):
        if key in entry and what not in dropped:
            dropped.append(what)
    return material, dropped


def convert_mtl(file, into, name, target, find_texture):
    """Every material of the library as `<name>.<material>.material.json` (a single one: `<name>.material.json`).
    `find_texture(file name) -> project-relative path or None` resolves `map_Kd` among the imported dependencies."""
    entries = parse_mtl(file)
    if not entries:
        raise ValueError("the .mtl holds no material (no `newmtl`)")
    assets, warnings = [], []
    for index, entry in enumerate(entries):
        texture = None
        if entry.get("map_kd"):
            texture = find_texture(entry["map_kd"])
            if texture is None:
                warnings.append("%s: texture '%s' is not among the imported dependencies: left out" % (entry["name"], entry["map_kd"]))
        material, dropped = from_mtl(entry, texture)
        if dropped:
            warnings.append("%s: dropped %s (a scene material has a base colour texture only)" % (entry["name"], ", ".join(dropped)))
        safe = re.sub(r"[^A-Za-z0-9._-]+", "_", entry["name"]) or "material%d" % index
        out = "%s.material.json" % name if len(entries) == 1 else "%s.%s.material.json" % (name, safe)
        with open(os.path.join(into, out), "w", encoding="utf-8") as f:
            json.dump(material, f, indent=2)
            f.write("\n")
        assets.append({"path": out, "type": "material", "main": index == 0})
    return {"assets": assets, "warnings": warnings}
