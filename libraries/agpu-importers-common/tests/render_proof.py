#!/usr/bin/env python3
"""The proof that imported models load in the engine: imports the fixture models through the real Python host
(over the bus protocol, libraries/tools/drive.py), places them in a scratch project's scene, runs the project
headless with the engine's player and checks the screenshot.

    lockf -k editor-rs/.build.lock libraries/agpu-importers-common/Editor/python/.venv/bin/python \
        libraries/agpu-importers-common/tests/render_proof.py [--out shot.png] [--fbx <a real .fbx> --textures <dir>]

Needs build/sgpu-player (node build.mjs). The scratch project lives under $TMPDIR and is removed afterwards
(--keep leaves it). `--fbx` adds one more model read in place from anywhere on the machine (nothing is copied into
the repository): the way to try a licensed pack's FBX.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
PLUGIN = os.path.join(HERE, "..", "Editor", "python", "common-importers")
FIXTURE = os.path.join(PLUGIN, "fixture")
PLAYER = os.path.join(REPO, "build", "sgpu-player")
sys.path.insert(0, os.path.join(REPO, "libraries", "tools"))
import drive                                               # noqa: E402

IMAGE_PASS = "void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(texture(iChannel0, fragCoord / iResolution.xy).rgb, 1.0); }\n"


def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def main():
    if not os.path.exists(PLAYER):
        print("no build/sgpu-player: run `node build.mjs` first")
        return 2
    project = tempfile.mkdtemp(prefix="agpu-import-proof-")
    target = "Assets/proof"
    into = os.path.join(project, target)
    os.makedirs(into)
    # (file, importer, name, where it stands, y rotation as a quaternion, scale)
    wanted = [("pyramid.glb", "model", "pyramid", [-2.6, 0, 0]), ("cube.fbx", "model", "cube", [-1.0, 0, 0]),
              ("quad.obj", "model", "quad", [0.3, 0, 0]), ("tetra.ply", "model", "tetra", [1.7, 0, 0]),
              ("triangle.gltf", "model", "triangle", [3.0, 0, 0]), ("checker.png", "texture", "checker", None)]
    extra = arg("--fbx")
    produced = {}
    ok = True
    with drive.Session(PLUGIN, project=project) as bus:
        for file, importer, name, place in wanted + ([(extra, "model", "extra", [0.3, 0, -3.0])] if extra else []):
            path = file if os.path.isabs(file) else os.path.join(FIXTURE, file)
            siblings = []
            if file == extra and arg("--textures"):
                siblings = [{"path": os.path.join(root, f), "format": f.rsplit(".", 1)[-1].lower(), "role": "sidecar"}
                            for root, _, names in os.walk(arg("--textures")) for f in names if f.lower().endswith((".png", ".tga", ".jpg"))]
            result = bus.call("import-common", "import", {
                "importer": importer, "file": path, "format": path.rsplit(".", 1)[-1].lower(), "into": into, "target": target,
                "options": {}, "item": {"id": file, "name": name, "path": "", "type": importer},
                "source": {"id": "proof", "kind": "folder"}, "siblings": siblings, "deps": []})
            print("%-14s -> %s  %s" % (os.path.basename(file), result["assets"][0]["path"],
                                       json.dumps(result.get("details", {})) if importer == "model" else ""))
            for warning in result["warnings"]:
                print("    warning: %s" % warning)
            produced[name] = (target + "/" + result["assets"][0]["path"], place)

    def scene(with_models):
        models = [(n, p) for n, p in produced.items() if p[1] is not None] if with_models else []
        return {
            "schema": 1,
            "camera": {"position": [0.2, 2.2, 6.5], "target": [0.2, 0.5, -0.5], "fov": 45},
            "environment": {"sun": {"direction": [-0.35, -0.8, -0.5], "intensity": 3}, "ambient": [0.3, 0.32, 0.36]},
            "materials": [{"name": "floor", "color": [1, 1, 1, 1], "roughness": 0.9, "texture": produced["checker"][0]},
                          {"name": "plain", "color": [0.2, 0.55, 0.9, 1], "roughness": 0.5}],
            "meshes": [{"name": "floor", "primitive": "plane", "size": [24, 24], "uvScale": [12, 12]}]
                      + [{"name": n, "gltf": p[0]} for n, p in models],
            "entities": [{"id": 1, "name": "Floor", "mesh": "floor", "material": "floor"}]
                        + [dict({"id": 10 + i, "name": n, "mesh": n, "position": p[1]},
                                **({"material": "plain"} if n == "tetra" else {})) for i, (n, p) in enumerate(models)],
        }

    with open(os.path.join(project, "project.json"), "w") as f:
        json.dump({"info": {"name": "Import proof"},
                   "renderpass": [{"type": "image", "name": "Image", "file": "image.glsl", "inputs": [{"channel": 0, "type": "scene"}]}],
                   "sgpu": {"scene": "scene.json"}}, f, indent=1)
    with open(os.path.join(project, "image.glsl"), "w") as f:
        f.write(IMAGE_PASS)
    shots = {}
    for label, with_models in (("empty", False), ("models", True)):
        with open(os.path.join(project, "scene.json"), "w") as f:
            json.dump(scene(with_models), f, indent=1)
        shot = os.path.join(project, label + ".png")
        ran = subprocess.run([PLAYER, project, "--headless", "--frames", "8", "--width", "1280", "--height", "720", "--screenshot", shot],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=300)
        log = ran.stdout.decode("utf-8", "replace")
        problems = [line for line in log.splitlines() if "mesh '" in line or "can't" in line or "error" in line.lower() or "failed" in line.lower()]
        for line in problems:
            print("    engine: %s" % line)
        if ran.returncode != 0 or not os.path.exists(shot):
            print(log[-2000:])
            print("the player failed (exit %s)" % ran.returncode)
            return 1
        if with_models and any("mesh '" in line for line in problems):
            ok = False
        shots[label] = Image.open(shot).convert("RGB")
    # the models must be visible: compare with the same scene without them, column by column where each one stands
    difference = ImageChops.difference(shots["empty"], shots["models"]).convert("L").point(lambda v: 255 if v > 24 else 0)
    width, height = difference.size
    changed = sum(1 for v in difference.getdata() if v) / float(width * height)
    print("pixels changed by the models: %.1f%%" % (changed * 100))
    bands = len([n for n, p in produced.items() if p[1] is not None and n != "extra"])
    for band in range(bands):
        box = (width * band // bands, 0, width * (band + 1) // bands, height)
        share = sum(1 for v in difference.crop(box).getdata() if v) / float((box[2] - box[0]) * height)
        print("  fifth %d of the picture: %.1f%% changed" % (band + 1, share * 100))
        if share < 0.004:
            ok = False
    if changed < 0.02:
        ok = False
    out = arg("--out")
    if out:
        shots["models"].save(out)
        print("screenshot: %s" % out)
    if "--keep" in sys.argv:
        print("project kept: %s" % project)
    else:
        shutil.rmtree(project, ignore_errors=True)
    print("PASS: the imported models render" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
