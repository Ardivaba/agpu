"""Texture sets: a PBR material delivered as one picture per map (Poly Haven, ambientCG, a folder of name-suffixed maps)
-> one scene material the engine renders with all of them.

A map is told by a word of its file name (case-insensitive, split at `_ - . space`):
  colour     color colour col albedo diff diffuse basecolor basecolour
  normal     normal normalgl nor nrm norm (+ `gl`), DirectX when the word is `normaldx` or `dx` follows it
  roughness  rough roughness            metal   metal metalness metallic
  ao         ao ambientocclusion occlusion
  arm / orm  arm orm (AO, roughness, metal already packed in R, G, B: Poly Haven's ARM is the engine's order)
Two files belong to one set when the rest of their names agrees (`brick_wall_001_diff_1k` / `brick_wall_001_nor_gl_1k`).

What the engine reads (src/scene/scene.c, src/components/comp_codegen.c): a scene material's `texture` (base colour),
`normalTexture` (tangent-space, OpenGL convention: +Y green up), `ormTexture` (glTF order: R occlusion, G roughness,
B metallic; the material's `roughness` and `metallic` are MULTIPLIED by G and B, so roughness is written as 1.0, and
metallic as 1.0 only when the set has any metal, else 0.0).
Written beside the base picture: `<name>.normal.png` (DirectX normals with green flipped), `<name>.orm.png` (packed
from the separate maps; a missing AO is white, a missing metal map black, a missing roughness map the material's
roughness), and `<name>.material.json`.
"""
import json
import os
import re

from PIL import Image

WORDS = {
    "color": "color", "colour": "color", "col": "color", "albedo": "color", "diff": "color", "diffuse": "color",
    "basecolor": "color", "basecolour": "color",
    "normal": "normal", "normalgl": "normal", "nor": "normal", "nrm": "normal", "norm": "normal", "normaldx": "normaldx",
    "rough": "roughness", "roughness": "roughness",
    "metal": "metal", "metalness": "metal", "metallic": "metal",
    "ao": "ao", "ambientocclusion": "ao", "occlusion": "ao",
    "arm": "arm", "orm": "arm",
    "disp": "other", "displacement": "other", "height": "other", "bump": "other", "opacity": "other", "spec": "other",
    "specular": "other", "emission": "other", "emissive": "other", "mask": "other",
}
EXTENSIONS = (".png", ".jpg", ".jpeg", ".tga", ".bmp", ".tif", ".tiff", ".webp", ".exr")


def classify(path):
    """(kind, set key) of a picture file by its name, or (None, None) when no map word is in it."""
    stem, ext = os.path.splitext(os.path.basename(path))
    if ext.lower() not in EXTENSIONS:
        return None, None
    tokens = [t for t in re.split(r"[_\-.\s]+", stem.lower()) if t]
    for index in range(len(tokens) - 1, -1, -1):
        kind = WORDS.get(tokens[index])
        if not kind:
            continue
        drop = {index}
        following = tokens[index + 1] if index + 1 < len(tokens) else ""
        if kind == "normal" and following in ("gl", "dx"):
            drop.add(index + 1)
            if following == "dx":
                kind = "normaldx"
        key = "_".join(t for i, t in enumerate(tokens) if i not in drop)
        return kind, key
    return None, None


def maps_of(main, siblings):
    """The maps of the set `main` is the colour of, among `siblings` (paths): {kind: path}."""
    kind, key = classify(main)
    found = {}
    for path in siblings:
        other, other_key = classify(path)
        if other and other not in ("color", "other") and (key is None or other_key == key) and other not in found:
            found[other] = path
    if not found:                                   # names that do not line up (a set renamed by hand): take what is there
        for path in siblings:
            other, _ = classify(path)
            if other and other not in ("color", "other"):
                found.setdefault(other, path)
    return found


def _grey(path, size):
    with Image.open(path) as picture:
        picture.load()
        grey = picture.convert("L")
    return grey if grey.size == size else grey.resize(size, Image.LANCZOS)


def build(main, siblings, into, name, target, base_asset, warnings, roughness=0.8):
    """Writes the normal map, the ORM picture and `<name>.material.json` for the set; returns their assets (the
    material first: it stands for the item), or [] when there are no maps beside the colour."""
    maps = maps_of(main, siblings)
    if not maps:
        return []
    project = lambda file: "%s/%s" % (target.strip("/"), file) if target else file
    material = {"name": name, "color": [1.0, 1.0, 1.0, 1.0], "texture": project(base_asset), "roughness": roughness, "metallic": 0.0}
    assets = []
    normal = maps.get("normal") or maps.get("normaldx")
    if normal:
        with Image.open(normal) as picture:
            picture.load()
            rgb = picture.convert("RGB")
        if "normal" not in maps:                       # DirectX: +Y down; the engine (and glTF) want +Y up
            r, g, b = rgb.split()
            rgb = Image.merge("RGB", (r, g.point(lambda v: 255 - v), b))
            warnings.append("DirectX normal map %s: green flipped to the OpenGL convention" % os.path.basename(normal))
        out = name + ".normal.png"
        rgb.save(os.path.join(into, out), "PNG")
        material["normalTexture"] = project(out)
        assets.append({"path": out, "type": "texture"})
    if "arm" in maps or "roughness" in maps:
        out = name + ".orm.png"
        if "arm" in maps:
            with Image.open(maps["arm"]) as picture:
                picture.load()
                orm = picture.convert("RGB")
            used = "packed ARM map %s (R occlusion, G roughness, B metal)" % os.path.basename(maps["arm"])
        else:
            with Image.open(maps["roughness"]) as picture:
                size = picture.size
            rough = _grey(maps["roughness"], size)
            ao = _grey(maps["ao"], size) if "ao" in maps else Image.new("L", size, 255)
            metal = _grey(maps["metal"], size) if "metal" in maps else Image.new("L", size, 0)
            orm = Image.merge("RGB", (ao, rough, metal))
            used = "packed from %s" % ", ".join(os.path.basename(maps[k]) for k in ("ao", "roughness", "metal") if k in maps)
        orm.save(os.path.join(into, out), "PNG")
        material["ormTexture"] = project(out)
        # the engine multiplies the factors by the map's G and B; a set without metal gets metallic 0, which is right
        # whether or not a render path applies the ORM map (a factor of 1 would turn such a surface into metal there)
        from PIL import ImageStat                                     # mean, not max: JPEG noise is not metal
        metal_level = ImageStat.Stat(orm.getchannel("B")).mean[0] / 255.0
        material["roughness"], material["metallic"] = 1.0, (1.0 if metal_level > 0.04 else 0.0)
        assets.append({"path": out, "type": "texture"})
        warnings.append("ORM %s" % used)
    elif "metal" in maps or "ao" in maps:
        warnings.append("metal / AO maps without a roughness map: not packed (the material keeps roughness %.2f)" % roughness)
    out = name + ".material.json"
    with open(os.path.join(into, out), "w", encoding="utf-8") as f:
        json.dump(material, f, indent=2)
        f.write("\n")
    return [{"path": out, "type": "material", "main": True}] + assets
