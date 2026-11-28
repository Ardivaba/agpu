#!/usr/bin/env python3
# Contact sheets of the converted models, rendered by the A&GPU player (proof that every GLB loads and what it looks like).
#
#   python3 examples/frontier/tools/contact_sheet.py [--tile 420x320] [--cols 6] [--rows 4] [name pattern ...]
#       [--root DIR]     another project that has models/models.json (default: the project this script is in)
#       [--config FILE]  JSON { "groups": [[sheet name, [prefix, ...]], ...], "lineup": [...] } replacing the lists below
#
# With name patterns (SM_Env_Rock_*) only those tiles are rendered again; the sheets are always rebuilt whole.
#
# Every model is rendered alone in a throwaway project (out/sheet_work/, git-ignored), framed from its bounding box
# (models.json, written by convert.py), then the tiles are pasted into labelled sheets: out/sheets/<group>_NN.png.
# In a tile: the red bar on the ground points along +X, the blue bar along +Z, both start at the model's origin and
# are 1 m long (10 m for models wider than 20 m); the grey disc is the ground (y = 0). Models that hang below their
# origin (awning fabrics, the propeller) are lifted so they clear the ground: there the bars mark the lifted origin.
# Also writes out/sheets/lineup_scale.png: the key-art models side by side at true scale in ONE scene.
# Needs Pillow (labels) and the built player (build/sgpu-player).

import json, math, os, subprocess, sys, fnmatch
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
if "--root" in sys.argv:
    _i = sys.argv.index("--root"); ROOT = os.path.abspath(sys.argv[_i + 1]); del sys.argv[_i:_i + 2]
PLAYER = os.path.normpath(os.path.join(HERE, "..", "..", "..", "build", "sgpu-player"))
OUTDIR = os.path.join(ROOT, "out")
if "--out" in sys.argv:   # where sheet_work/ and sheets/ go (default: <root>/out)
    _i = sys.argv.index("--out"); OUTDIR = os.path.abspath(sys.argv[_i + 1]); del sys.argv[_i:_i + 2]
WORK = os.path.join(OUTDIR, "sheet_work")
SHEETS = os.path.join(OUTDIR, "sheets")
LABEL = 40   # height of a tile's caption
MODELS_REL = os.path.relpath(os.path.join(ROOT, "models"), WORK)

GROUPS = [   # (sheet name, name prefixes)
    ("buildings", ["SM_Bld_"]),
    ("vehicles_windmill", ["SM_Veh_", "SM_Prop_Windmill", "SM_Prop_Fabric"]),
    ("plants", ["SM_Env_Plant", "SM_Env_Tree", "SM_Env_MushTree", "SM_Env_TentaclePlant", "SM_Env_Growth", "SM_Env_Grass", "SM_Env_Clover", "SM_Env_Stump"]),
    ("rocks_terrain", ["SM_Env_"]),
    ("props", ["SM_Prop_"]),
]
LINEUP = ["SM_Env_Sand_Rock_01", "SM_Env_Grass_Clump_03", "SM_Env_Plant_Teeth_01", "SM_Env_Plant_Teeth_03_Orange", "SM_Env_Plant_Teeth_02_Red",
          "SM_Env_Plant_Bulb_01_Orange", "SM_Env_Plant_Tentacles_01_Red", "SM_Env_Plant_Spikey_01_Orange", "SM_Env_Rock_Flat_02", "SM_Veh_Bike_01_Alt04C",
          "SM_Env_Tree_Flower_01_Orange", ["SM_Bld_Pod_01_Alt01B", "SM_Bld_Pod_01_Insert_01"],
          ["SM_Prop_Windmill_01_Mast_Alt04C", "SM_Prop_Windmill_01_Propeller_Alt04C"], "SM_Prop_Windmill_01", "SM_Prop_Antenna_01", "SM_Env_Rock_Pillar_02"]

ENV = {
    "sky_top": [0.30, 0.42, 0.62], "sky_horizon": [0.62, 0.66, 0.72], "sky_ground": [0.3, 0.3, 0.3],
    "sun": {"direction": [-0.55, -0.7, -0.45], "color": [1, 0.96, 0.9], "intensity": 2.4},
    "ambient": [0.42, 0.44, 0.48], "shadows": {"distance": 400},
}
# grass and clover are alpha-tested cards: the loader does not read glTF alphaMode, so the entity gets a scene material
CUTOUT = {"Grass_01": [0.22, 0.30, 0.12, 1], "Clover_01": [0.22, 0.30, 0.12, 1]}

def run(scene, out_png, w, h):
    os.makedirs(WORK, exist_ok=True)
    with open(os.path.join(WORK, "project.json"), "w") as f:
        json.dump({"info": {"name": "Frontier contact sheet"}, "sgpu": {"scene": "scene.json"}}, f)
    with open(os.path.join(WORK, "scene.json"), "w") as f:
        json.dump(scene, f, indent=1)
    if os.path.exists(out_png): os.remove(out_png)
    r = subprocess.run([PLAYER, WORK, "--headless", "--frames", "5", "--width", str(w), "--height", str(h), "--screenshot", out_png],
                       capture_output=True, text=True)
    log = r.stdout + r.stderr
    bad = [l for l in log.splitlines() if ("[sgpu warn]" in l or "[sgpu error]" in l) and "physics" not in l.lower() and "kernel" not in l.lower()]
    ok = "SGPU_RESULT" in log and os.path.exists(out_png)
    return ok, bad, log

def base_scene(extent):
    return {"schema": 1, "environment": ENV,
            "materials": [{"name": "ground", "color": [0.36, 0.36, 0.37, 1], "roughness": 0.95},
                          {"name": "axis_x", "color": [1, 0.05, 0.05, 1], "unlit": True},
                          {"name": "axis_z", "color": [0.1, 0.3, 1, 1], "unlit": True}],
            "meshes": [{"name": "ground", "primitive": "cylinder", "radius": extent, "height": 0.02, "segments": 64}],
            "entities": [{"id": 1, "name": "ground", "mesh": "ground", "material": "ground", "position": [0, -0.012, 0], "castShadows": False}]}

def add_model(scene, m, pos, eid):
    scene["meshes"].append({"name": m["name"], "gltf": MODELS_REL + "/" + m["file"]})
    e = {"id": eid, "name": m["name"], "mesh": m["name"], "position": pos}
    for k, c in CUTOUT.items():
        if k not in m["materials"]: continue
        e["material"] = "cutout_" + k
        if not any(x["name"] == e["material"] for x in scene["materials"]):
            scene["materials"].append({"name": e["material"], "texture": MODELS_REL + "/textures/%s.png" % k, "color": c,
                                       "alphaTest": True, "twoSided": True, "roughness": 0.9})
    scene["entities"].append(e)

def tile(m, w, h):
    # a model that hangs below its origin (the awning fabrics, the propeller) is lifted so nothing is under the ground
    lift = -m["min"][1] if m["min"][1] < -0.3 else 0.0
    mn, mx = [m["min"][0], m["min"][1] + lift, m["min"][2]], [m["max"][0], m["max"][1] + lift, m["max"][2]]
    lo = [mn[0], max(mn[1], 0.0), mn[2]]
    c = [(lo[i] + mx[i]) / 2 for i in range(3)]
    r = 0.5 * math.sqrt(sum((mx[i] - lo[i]) ** 2 for i in range(3)))
    fov = 30.0
    d = r / math.sin(math.radians(fov) / 2) * 1.08
    dirv = [0.55, 0.38, 0.75]
    n = math.sqrt(sum(v * v for v in dirv))
    eye = [c[i] + dirv[i] / n * d for i in range(3)]
    span = max(mx[0] - mn[0], mx[2] - mn[2])
    scene = base_scene(max(span * 0.9, r * 1.2))
    scene["camera"] = {"position": eye, "target": c, "fov": fov, "near": max(0.02, d * 0.02), "far": d * 6 + 50}
    L = 10.0 if span > 20 else 1.0
    t = max(0.018 * r, 0.004)
    scene["meshes"] += [{"name": "ax", "primitive": "box", "size": [L, t, t]}, {"name": "az", "primitive": "box", "size": [t, t, L]}]
    scene["entities"] += [{"id": 2, "mesh": "ax", "material": "axis_x", "position": [L / 2, lift + t / 2, 0], "castShadows": False},
                          {"id": 3, "mesh": "az", "material": "axis_z", "position": [0, lift + t / 2, L / 2], "castShadows": False}]
    add_model(scene, m, [0, lift, 0], 10)
    png = os.path.join(WORK, "tiles", m["name"] + ".png")
    os.makedirs(os.path.dirname(png), exist_ok=True)
    ok, bad, log = run(scene, png, w, h - LABEL)
    if not ok: print("FAILED", m["name"], log[-600:])
    for b in bad: print("  ", m["name"], ":", b)
    return png if ok else None

def font(size):
    for p in ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc", "/Library/Fonts/Arial.ttf"]:
        if os.path.exists(p): return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def sheet(name, items, tw, th, cols, rows):
    f1, f2 = font(15), font(13)
    per = cols * rows
    paths = []
    for page in range(0, len(items), per):
        chunk = items[page:page + per]
        nrows = (len(chunk) + cols - 1) // cols
        img = Image.new("RGB", (cols * tw, nrows * th), (20, 20, 22))
        dr = ImageDraw.Draw(img)
        for k, (m, png) in enumerate(chunk):
            x, y = (k % cols) * tw, (k // cols) * th
            if png: img.paste(Image.open(png).convert("RGB"), (x, y + LABEL))
            else: dr.text((x + 10, y + th // 2), "FAILED TO LOAD", fill=(255, 60, 60), font=f1)
            dr.rectangle([x, y, x + tw - 1, y + LABEL - 1], fill=(0, 0, 0))
            dr.text((x + 6, y + 3), m["name"], fill=(255, 255, 255), font=f1)
            s = m["size"]
            dr.text((x + 6, y + 21), "%.2f x %.2f x %.2f m (X, Y up, Z)   %d tris" % (s[0], s[1], s[2], m["triangles"]), fill=(190, 200, 210), font=f2)
            dr.rectangle([x, y, x + tw - 1, y + th - 1], outline=(70, 70, 75))
        p = os.path.join(SHEETS, "%s_%02d.png" % (name, page // per + 1))
        img.save(p); paths.append(p); print("sheet", p)
    return paths

def lineup(models):
    # an entry is a model, or a list of models that share one origin (a building and its insert)
    sets = [[models[n] for n in (e if isinstance(e, list) else [e]) if n in models] for e in LINEUP]
    sets = [g for g in sets if g]
    ms = [m for g in sets for m in g]
    if not ms: return
    x = 0.0
    scene = base_scene(1.0)
    gap = 1.5
    for g in sets:
        # a part with a "pivot" (the propeller) goes where it sat in the whole model
        piv = lambda m: m.get("pivot", [0, 0, 0])
        x -= min(m["min"][0] + piv(m)[0] for m in g)
        for m in g: add_model(scene, m, [x + piv(m)[0], piv(m)[1], piv(m)[2]], 10 + len(scene["entities"]))
        x += max(m["max"][0] + piv(m)[0] for m in g) + gap
    total = x - gap
    hmax = max(m["max"][1] + m.get("pivot", [0, 0, 0])[1] for m in ms)
    scene["meshes"][0] = {"name": "ground", "primitive": "plane", "size": [total * 3, total * 3]}
    scene["entities"][0]["position"] = [total / 2, 0, 0]
    # a 1.8 m person-sized marker and 5 m height rungs
    scene["meshes"] += [{"name": "person", "primitive": "capsule", "radius": 0.25, "height": 1.8}, {"name": "rung", "primitive": "box", "size": [total, 0.08, 0.08]}]
    scene["entities"].append({"id": 5, "mesh": "person", "material": "axis_z", "position": [-1.2, 0.9, 0]})
    for j in range(1, int(hmax // 5) + 1):
        scene["entities"].append({"id": 100 + j, "mesh": "rung", "material": "axis_x", "position": [total / 2, 5.0 * j, -8], "castShadows": False})
    w, h = 2400, 1000
    fov = 24.0
    d = max(total / 2 / math.tan(math.radians(fov) / 2) / (w / h), hmax / 2 / math.tan(math.radians(fov) / 2)) * 1.08
    scene["camera"] = {"position": [total / 2, hmax * 0.5, d], "target": [total / 2, hmax * 0.45, 0], "fov": fov, "near": 0.5, "far": d * 4}
    png = os.path.join(SHEETS, "lineup_scale.png")
    ok, bad, log = run(scene, png, w, h)
    print("lineup", "ok" if ok else "FAILED " + log[-500:], bad)
    if ok:
        img = Image.open(png).convert("RGB"); dr = ImageDraw.Draw(img); f = font(22)
        dr.text((12, 10), "True scale, one scene. Blue capsule = 1.8 m person. Red lines every 5 m of height. Left to right: " , fill=(255, 255, 255), font=f)
        names = [" + ".join(m["name"].replace("SM_", "") for m in g) for g in sets]
        half = (len(names) + 1) // 2
        dr.text((12, 38), ", ".join(names[:half]) + ",", fill=(255, 255, 255), font=font(15))
        dr.text((12, 58), ", ".join(names[half:]), fill=(255, 255, 255), font=font(15))
        img.save(png)

def main():
    global GROUPS, LINEUP
    args = sys.argv[1:]
    if "--config" in args:
        i = args.index("--config"); cfg = json.load(open(args[i + 1])); del args[i:i + 2]
        GROUPS = [(g[0], g[1]) for g in cfg.get("groups", GROUPS)]
        LINEUP = cfg.get("lineup", [])
    tw, th, cols, rows, pats = 420, 320, 6, 4, []
    i = 0
    while i < len(args):
        if args[i] == "--tile": tw, th = [int(v) for v in args[i + 1].split("x")]; i += 2
        elif args[i] == "--cols": cols = int(args[i + 1]); i += 2
        elif args[i] == "--rows": rows = int(args[i + 1]); i += 2
        else: pats.append(args[i]); i += 1
    index = json.load(open(os.path.join(ROOT, "models", "models.json")))
    models = {m["name"]: m for m in index["models"]}
    os.makedirs(SHEETS, exist_ok=True)
    taken, failed = set(), []
    for gname, prefixes in GROUPS:
        items = []
        for n in sorted(models):
            if n in taken or not any(n.startswith(p) for p in prefixes): continue
            taken.add(n)
            old = os.path.join(WORK, "tiles", n + ".png")
            if pats and not any(fnmatch.fnmatchcase(n, p) for p in pats) and os.path.exists(old): png = old   # only the named ones again
            else: png = tile(models[n], tw, th)
            if not png: failed.append(n)
            items.append((models[n], png))
        if items: sheet(gname, items, tw, th, cols, rows)
    if not pats: lineup(models)
    print("rendered; failed:", failed)

if __name__ == "__main__": main()
