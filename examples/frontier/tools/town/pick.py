#!/usr/bin/env python3
# Crop pairs for the town scene's asset picks: the reference crop | the picked models rendered by the player from a similar
# angle under the scene's light. Imported by the scripts that make out/town/picks/*.png:
#
#   import sys; sys.path.insert(0, "examples/frontier/tools/town"); from pick import pick
#   pick("tower", (920, 0, 1260, 560), [("town/models/SM_Bld_Cantina_01_Alt02B.glb", (0, 0, 0), 20, 1.0)], az=10, el=4)
#
# An item is (glb path relative to the project, position, yaw in degrees about +Y, scale[, tint rgba]). az is the camera's
# compass angle about the items (0 = looking along -Z at their +Z fronts, positive = camera moved towards +X), el its
# elevation. Headless; the work project is out/town/pick_work (git-ignored).
import json, math, os, subprocess
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
PLAYER = os.path.normpath(os.path.join(ROOT, "..", "..", "build", "sgpu-player"))
WORK = os.path.join(ROOT, "out", "town", "pick_work"); PICKS = os.path.join(ROOT, "out", "town", "picks")
# the town scene's own light (town.json, round two): a low warm sun from the left, blue ambient
ENV = {"sky_top": [0.14, 0.62, 0.68], "sky_horizon": [0.62, 0.86, 0.78], "sky_ground": [0.6, 0.2, 0.1],
       "sun": {"direction": [-0.74, -0.66, -0.1], "color": [1.0, 0.8, 0.52], "intensity": 4.7, "size": 0.6, "shadows": True},
       "ambient": [0.35, 0.5, 0.76], "shadows": {"distance": 300, "bias": 0.05, "normalBias": 0.04, "softness": 0.5, "strength": 1.0}, "exposure": 1.0}
_boxes = {}
def box(path):
    d = os.path.dirname(os.path.join(ROOT, path))
    if d not in _boxes: _boxes[d] = {m["file"]: m for m in json.load(open(os.path.join(d, "models.json")))["models"]}
    return _boxes[d][os.path.basename(path)]

def render(items, out_png, az=20, el=8, fov=30, w=900, h=700, zoom=1.0, look=None, sun=None, ground=(0.55, 0.2, 0.1)):
    os.makedirs(WORK, exist_ok=True)
    env = json.loads(json.dumps(ENV))
    if sun: env["sun"]["direction"] = sun
    sc = {"schema": 1, "environment": env, "materials": [{"name": "dirt", "color": list(ground) + [1], "roughness": 0.95}],
          "meshes": [{"name": "ground", "primitive": "plane", "size": [2000, 2000]}],
          "entities": [{"id": 1, "name": "ground", "mesh": "ground", "material": "dirt", "position": [0, 0, 0], "castShadows": False}]}
    lo, hi = [1e9] * 3, [-1e9] * 3
    for k, it in enumerate(items):
        path, pos, yaw, s = it[:4]
        name = "m%d" % k
        sc["meshes"].append({"name": name, "gltf": os.path.relpath(os.path.join(ROOT, path), WORK)})
        e = {"id": 10 + k, "name": name, "mesh": name, "position": list(pos), "rotation": [0, math.sin(math.radians(yaw) / 2), 0, math.cos(math.radians(yaw) / 2)],
             "scale": [s, s, s] if not isinstance(s, (list, tuple)) else list(s)}
        if len(it) > 4 and it[4]: e["tint"] = list(it[4])
        sc["entities"].append(e)
        b = box(path); ss = e["scale"]; cy, sy = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
        for x in (b["min"][0], b["max"][0]):
            for y in (b["min"][1], b["max"][1]):
                for z in (b["min"][2], b["max"][2]):
                    p = [pos[0] + (x * cy + z * sy) * ss[0], pos[1] + y * ss[1], pos[2] + (-x * sy + z * cy) * ss[2]]
                    for i in range(3): lo[i] = min(lo[i], p[i]); hi[i] = max(hi[i], p[i])
    lo[1] = max(lo[1], 0)
    c = look or [(lo[i] + hi[i]) / 2 for i in range(3)]
    r = 0.5 * math.sqrt(sum((hi[i] - lo[i]) ** 2 for i in range(3)))
    d = r / math.sin(math.radians(fov) / 2) * 1.05 / zoom
    a, e_ = math.radians(az), math.radians(el)
    eye = [c[0] + d * math.sin(a) * math.cos(e_), c[1] + d * math.sin(e_), c[2] + d * math.cos(a) * math.cos(e_)]
    eye[1] = max(eye[1], 0.3)
    sc["camera"] = {"position": eye, "target": c, "fov": fov, "near": max(0.05, d * 0.02), "far": d * 8 + 100}
    json.dump({"info": {"name": "Town picks"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(WORK, "project.json"), "w"))
    json.dump(sc, open(os.path.join(WORK, "scene.json"), "w"), indent=1)
    if os.path.exists(out_png): os.remove(out_png)
    r_ = subprocess.run([PLAYER, WORK, "--headless", "--frames", "5", "--width", str(w), "--height", str(h), "--screenshot", out_png], capture_output=True, text=True)
    log = r_.stdout + r_.stderr
    for l in log.splitlines():
        if ("[sgpu warn]" in l or "[sgpu error]" in l) and "physics" not in l.lower() and "kernel" not in l.lower(): print("  ", l)
    if not os.path.exists(out_png): raise RuntimeError(log[-800:])
    return out_png

def pick(name, refbox, items, h=700, **kw):
    os.makedirs(PICKS, exist_ok=True)
    ref = Image.open(os.path.join(ROOT, "out", "town", "reference.png")).convert("RGB").crop(refbox)
    ref = ref.resize((max(1, round(ref.width * h / ref.height)), h), Image.LANCZOS)
    w = kw.pop("w", None) or max(500, min(1400, ref.width))
    tmp = os.path.join(WORK, name + "_render.png")
    os.makedirs(WORK, exist_ok=True)
    render(items, tmp, w=w, h=h, **kw)
    img = Image.open(tmp).convert("RGB")
    out = Image.new("RGB", (ref.width + img.width + 6, h), (0, 0, 0))
    out.paste(ref, (0, 0)); out.paste(img, (ref.width + 6, 0))
    p = os.path.join(PICKS, name + ".png"); out.save(p); print("pick", p)
    return p
