#!/usr/bin/env python3
# Each posed figure rendered by the player from about the art's viewing angle, next to the crop of the art.
#
#   python3 examples/frontier-outpost/tools/pose_preview.py [figure ...]
#
# Reads the "view" of a figure in tools/figures.json:
#   "yaw": degrees the figure is turned about +Y in the art (0 = facing the camera), "crop": [x0, y0, x1, y1] in
#   out/reference.png, "with": [ { "gltf": path relative to this project, "position": [x, y, z], "yaw": deg } ] props
#   placed relative to the figure BEFORE it is turned (in the figure's space), "pitch": camera elevation in degrees.
# Writes out/poses/<figure>.png (art crop | player render).

import json, math, os, subprocess, sys
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
PLAYER = os.path.normpath(os.path.join(ROOT, "..", "..", "build", "sgpu-player"))
WORK = os.path.join(ROOT, "out", "pose_work")
OUT = os.path.join(ROOT, "out", "poses")

def qy(deg): a = math.radians(deg) / 2; return [0, math.sin(a), 0, math.cos(a)]
def roty(p, deg):
    a = math.radians(deg); return [p[0] * math.cos(a) + p[2] * math.sin(a), p[1], -p[0] * math.sin(a) + p[2] * math.cos(a)]

def main():
    figures = json.load(open(os.path.join(HERE, "figures.json")))
    index = {m["name"]: m for m in json.load(open(os.path.join(ROOT, "models", "models.json")))["models"]}
    ref = Image.open(os.path.join(ROOT, "out", "reference.png")).convert("RGB")
    os.makedirs(WORK, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    for name in (sys.argv[1:] or [n for n in figures if not n.startswith("_")]):
        f, m = figures[name], index[name]
        v = f.get("view", {})
        yaw = v.get("yaw", 0)
        crop = ref.crop(tuple(v["crop"])) if "crop" in v else None
        H = 900
        W = int(H * crop.width / crop.height) if crop else 600
        scene = {"schema": 1,
                 "environment": {"sky_top": [0.75, 0.62, 0.5], "sky_horizon": [0.85, 0.6, 0.42], "sky_ground": [0.6, 0.3, 0.2],
                                 "sun": {"direction": [-0.75, -0.5, -0.25], "color": [1, 0.9, 0.75], "intensity": 2.6}, "ambient": [0.5, 0.36, 0.3]},
                 "materials": [{"name": "ground", "color": [0.55, 0.2, 0.1, 1], "roughness": 0.95}],
                 "meshes": [{"name": "ground", "primitive": "plane", "size": [200, 200]}, {"name": "fig", "gltf": "../../models/%s.glb" % name}],
                 "entities": [{"id": 1, "mesh": "ground", "material": "ground"}, {"id": 2, "mesh": "fig", "position": [0, 0, 0], "rotation": qy(yaw)}]}
        for k, w in enumerate(v.get("with", [])):
            scene["meshes"].append({"name": "w%d" % k, "gltf": "../../" + w["gltf"]})
            scene["entities"].append({"id": 10 + k, "mesh": "w%d" % k, "position": roty(w.get("position", [0, 0, 0]), yaw), "rotation": qy(yaw + w.get("yaw", 0))})
        h = m["max"][1]
        fov = 20.0
        frame = v.get("frame", 1.25)     # the crop's height in figure heights
        cy = v.get("centre", 0.5) * h
        d = (h * frame / 2) / math.tan(math.radians(fov) / 2)
        pitch = math.radians(v.get("pitch", 6))
        scene["camera"] = {"position": [v.get("shift", 0), cy + d * math.sin(pitch), d * math.cos(pitch)], "target": [v.get("shift", 0), cy, 0], "fov": fov, "near": 0.1, "far": 500}
        json.dump(scene, open(os.path.join(WORK, "scene.json"), "w"), indent=1)
        json.dump({"info": {"name": "pose preview"}, "sgpu": {"scene": "scene.json"}}, open(os.path.join(WORK, "project.json"), "w"))
        png = os.path.join(WORK, name + ".png")
        r = subprocess.run([PLAYER, WORK, "--headless", "--frames", "4", "--width", str(W), "--height", str(H), "--screenshot", png], capture_output=True, text=True)
        for l in (r.stdout + r.stderr).splitlines():
            if "[sgpu warn]" in l or "[sgpu error]" in l: print("  ", name, l)
        img = Image.new("RGB", (W * 2 + 10, H + 30), (20, 20, 22))
        if crop: img.paste(crop.resize((W, H), Image.LANCZOS), (0, 30))
        img.paste(Image.open(png).convert("RGB"), (W + 10, 30))
        dr = ImageDraw.Draw(img)
        dr.text((6, 8), "reference", fill=(255, 255, 255)); dr.text((W + 16, 8), name + ".glb in the player", fill=(255, 255, 255))
        img.save(os.path.join(OUT, name + ".png")); print("pose", os.path.join(OUT, name + ".png"))

main()
