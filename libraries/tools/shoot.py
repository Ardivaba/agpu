#!/usr/bin/env python3
"""A picture of imported models, made by the engine itself without a window: writes a scene with the given .glb
files in a row on a floor into a project, runs `build/sgpu-player <project> --headless --screenshot` and prints what
the engine said about each mesh. For checking imports by eye. Standard library only.

    lockf -k editor-rs/.build.lock python3 libraries/tools/shoot.py <project dir> --out shot.png
        <model.glb>[#clip[@seconds]] | sphere[:<x.material.json>] ...   [--size 1600x900] [--gap 0.5] [--yaw degrees] [--frames 8]

Model paths are relative to the project (they must be inside it: the scene loader resolves them against the scene
file). `#Walk@0.4` freezes the model in clip Walk at 0.4 s; `#Walk` plays it. The scene is written as
`<project>/.shoot/scene.json` beside a project file, and removed afterwards (--keep leaves it).
`sphere:Assets/x/bricks.material.json` places the engine's own sphere (r 0.5 m) with that scene material (an importer's
`.material.json`: its texture paths are project-relative); `sphere` alone a plain grey one.
"""
import json
import math
import os
import shutil
import struct
import subprocess
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
PLAYER = os.path.join(REPO, "build", "sgpu-player")
IMAGE_PASS = "void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(texture(iChannel0, fragCoord / iResolution.xy).rgb, 1.0); }\n"


def bounds(path):
    """(min, max) over the POSITION accessors of a .glb (bind pose, node transforms ignored), and its counts."""
    with open(path, "rb") as f:
        data = f.read()
    length = struct.unpack_from("<I", data, 12)[0]
    document = json.loads(data[20:20 + length].decode("utf-8"))
    lo, hi, triangles = [1e30] * 3, [-1e30] * 3, 0
    for mesh in document.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            accessor = document["accessors"][primitive["attributes"]["POSITION"]]
            if "min" in accessor:
                lo = [min(a, b) for a, b in zip(lo, accessor["min"])]
                hi = [max(a, b) for a, b in zip(hi, accessor["max"])]
            index = primitive.get("indices")
            triangles += (document["accessors"][index]["count"] if index is not None else accessor["count"]) // 3
    if lo[0] > hi[0]:
        lo, hi = [0, 0, 0], [1, 1, 1]
    return lo, hi, {"triangles": triangles, "joints": len(document.get("skins", [{}])[0].get("joints", [])) if document.get("skins") else 0,
                    "clips": [a.get("name") for a in document.get("animations", [])], "materials": len(document.get("materials", [])),
                    "images": len(document.get("images", []))}


def main(argv):
    def option(name, default=None):
        if name in argv:
            value = argv[argv.index(name) + 1]
            del argv[argv.index(name):argv.index(name) + 2]
            return value
        return default
    out, size, gap = option("--out", "shot.png"), option("--size", "1600x900"), float(option("--gap", "0.5"))
    yaw, frames = float(option("--yaw", "0")), option("--frames", "8")
    keep = "--keep" in argv
    argv = [a for a in argv if a != "--keep"]
    if len(argv) < 2 or not os.path.exists(PLAYER):
        print(__doc__ if len(argv) < 2 else "no build/sgpu-player: run `node build.mjs` first")
        return 2
    project = os.path.abspath(argv[0])
    work = os.path.join(project, ".shoot")
    os.makedirs(work, exist_ok=True)
    meshes, entities, x, tallest, deepest = [], [], 0.0, 0.5, 0.5
    materials = []
    quarter = math.radians(yaw) / 2
    for number, spec in enumerate(argv[1:]):
        if spec == "sphere" or spec.startswith("sphere:"):
            meshes.append({"name": "m%d" % number, "primitive": "sphere", "radius": 0.5, "segments": 96})
            entity = {"id": 10 + number, "name": spec, "mesh": "m%d" % number, "position": [x + 0.5, 0.5, 0], "rotation": [0, math.sin(quarter), 0, math.cos(quarter)]}
            if spec.startswith("sphere:"):
                with open(os.path.join(project, spec[7:])) as f:
                    material = json.load(f)
                for key in ("texture", "normalTexture", "ormTexture", "emissiveTexture"):
                    if material.get(key):
                        material[key] = os.path.relpath(os.path.join(project, material[key]), work)
                material["name"] = "mat%d" % number
                materials.append(material)
                entity["material"] = material["name"]
                print("%s: %s" % (spec, ", ".join(k for k in ("texture", "normalTexture", "ormTexture", "emissiveTexture") if material.get(k)) or "no maps"))
            entities.append(entity)
            x += 1.0 + gap
            tallest, deepest = max(tallest, 1.0), max(deepest, 1.0)
            continue
        path, _, clip = spec.partition("#")
        lo, hi, counts = bounds(os.path.join(project, path))
        print("%s: %d triangles, %d materials, %d textures%s" % (os.path.basename(path), counts["triangles"], counts["materials"], counts["images"],
              ", %d joints, clips: %s" % (counts["joints"], ", ".join(counts["clips"][:12]) + ("..." if len(counts["clips"]) > 12 else "")) if counts["joints"] else ""))
        print("    size %.2f x %.2f x %.2f m, lowest point y = %.2f" % (hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], lo[1]))
        width = max(hi[0] - lo[0], hi[2] - lo[2]) if yaw else hi[0] - lo[0]
        meshes.append({"name": "m%d" % number, "gltf": os.path.relpath(os.path.join(project, path), work)})
        entity = {"id": 10 + number, "name": os.path.basename(path), "mesh": "m%d" % number,
                  "position": [x + width / 2 - (lo[0] + hi[0]) / 2 * (0 if yaw else 1), 0, 0],
                  "rotation": [0, math.sin(quarter), 0, math.cos(quarter)]}
        if clip:
            name, _, at = clip.partition("@")
            entity["animation"] = {"clip": name, "time": float(at) if at else 0.0, "speed": 0 if at else 1, "loop": True}
        entities.append(entity)
        x += width + gap
        tallest, deepest = max(tallest, hi[1]), max(deepest, hi[2] - lo[2])
    total = x - gap
    for entity in entities:
        entity["position"][0] -= total / 2
    w, h = (int(v) for v in size.split("x"))
    distance = max(total / 2 / math.tan(math.radians(22.5)) / (w / float(h)), tallest / 2 / math.tan(math.radians(22.5))) * 1.25 + deepest
    scene = {"schema": 1,
             "camera": {"position": [0, tallest * 0.62, distance], "target": [0, tallest * 0.45, 0], "fov": 45},
             "environment": {"sun": {"direction": [-0.35, -0.8, -0.5], "intensity": 3}, "ambient": [0.3, 0.32, 0.36]},
             "materials": [{"name": "floor", "color": [0.5, 0.52, 0.55, 1], "roughness": 0.9}] + materials,
             "meshes": [{"name": "floor", "primitive": "plane", "size": [200, 200]}] + meshes,
             "entities": [{"id": 1, "name": "Floor", "mesh": "floor", "material": "floor"}] + entities}
    with open(os.path.join(work, "scene.json"), "w") as f:
        json.dump(scene, f, indent=1)
    with open(os.path.join(work, "project.json"), "w") as f:
        json.dump({"info": {"name": "shoot"}, "renderpass": [{"type": "image", "name": "Image", "file": "image.glsl",
                   "inputs": [{"channel": 0, "type": "scene"}]}], "sgpu": {"scene": "scene.json"}}, f)
    with open(os.path.join(work, "image.glsl"), "w") as f:
        f.write(IMAGE_PASS)
    shot = os.path.abspath(out)
    ran = subprocess.run([PLAYER, work, "--headless", "--frames", frames, "--width", str(w), "--height", str(h), "--screenshot", shot],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
    log = ran.stdout.decode("utf-8", "replace")
    bad = False
    for line in log.splitlines():
        if "mesh '" in line or "unknown animation" in line or "texture '" in line or "SGPU_RESULT" in line or "textures encoded" in line:
            print("    engine: %s" % line.strip())
            bad = bad or "mesh '" in line or "unknown animation" in line
    if not keep:
        shutil.rmtree(work, ignore_errors=True)
    if ran.returncode != 0 or not os.path.exists(shot):
        print(log[-1500:])
        print("the player failed (exit %s)" % ran.returncode)
        return 1
    print("screenshot: %s" % shot)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
