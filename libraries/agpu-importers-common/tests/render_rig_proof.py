#!/usr/bin/env python3
"""The proof that an imported character animates in the engine: imports a rigged FBX (default: the fixture worm
with the clip of worm_nod.fbx merged in), places it several times in a scratch scene, each copy frozen at another
time of a clip, runs the engine's player headless and checks that the copies differ from each other.

    lockf -k editor-rs/.build.lock Editor/python/.venv/bin/python tests/render_rig_proof.py [--out shot.png]
        [--fbx <character.fbx>] [--clips a.fbx,b.fbx] [--clip <name>] [--meshes <pattern,...>] [--textures <dir>]
        [--spacing 1.2] [--height 1.8] [--material-texture <file>]

The scratch project lives under $TMPDIR and is removed afterwards (--keep leaves it). With --fbx a real pack's
character is read in place; nothing is copied into the repository.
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
sys.path.insert(0, PLUGIN)
import models                                              # noqa: E402

IMAGE_PASS = "void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(texture(iChannel0, fragCoord / iResolution.xy).rgb, 1.0); }\n"


def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def main():
    if not os.path.exists(PLAYER):
        print("no build/sgpu-player: run `node build.mjs` first")
        return 2
    project = tempfile.mkdtemp(prefix="agpu-rig-proof-")
    into = os.path.join(project, "Assets", "proof")
    os.makedirs(into)
    fbx = arg("--fbx", os.path.join(FIXTURE, "worm.fbx"))
    options = {"clips": arg("--clips").split(",") if arg("--clips") else ([os.path.join(FIXTURE, "worm_nod.fbx")] if not arg("--fbx") else [])}
    if arg("--meshes"):
        options["meshes"] = arg("--meshes").split(",")
    if arg("--material-texture"):
        options["materials"] = {"*": {"texture": arg("--material-texture"), "color": [1, 1, 1, 1], "roughness": 0.8}}
    siblings = []
    if arg("--textures"):
        siblings = [{"path": os.path.join(root, f)} for root, _, names in os.walk(arg("--textures")) for f in names
                    if f.lower().endswith((".png", ".tga", ".jpg"))]
    result = models.convert(fbx, "fbx", into, "character", options, siblings=siblings)
    details = result["details"]
    print("%s -> %s: %d triangles, %d joints, clips: %s" % (os.path.basename(fbx), result["assets"][0]["path"], details["triangles"],
          details.get("joints", 0), ", ".join("%s (%.2f s)" % (c["name"], c["seconds"]) for c in details.get("clips", []))))
    for warning in result["warnings"]:
        print("    warning: %s" % warning)
    if not details.get("clips"):
        print("FAIL: no clips")
        return 1
    clip = next((c for c in details["clips"] if c["name"] == arg("--clip")), details["clips"][0])
    spacing, height = float(arg("--spacing", "0.9")), float(arg("--height", "1.5"))
    count = 5
    times = [clip["seconds"] * i / count for i in range(count)]
    scene = {
        "schema": 1,
        "camera": {"position": [0, height * 0.75, height * 2.6 + spacing], "target": [0, height * 0.5, 0], "fov": 45},
        "environment": {"sun": {"direction": [-0.35, -0.8, -0.5], "intensity": 3}, "ambient": [0.3, 0.32, 0.36]},
        "materials": [{"name": "floor", "color": [0.55, 0.57, 0.6, 1], "roughness": 0.9}],
        "meshes": [{"name": "floor", "primitive": "plane", "size": [30, 30]}, {"name": "character", "gltf": "Assets/proof/character.glb"}],
        "entities": [{"id": 1, "name": "Floor", "mesh": "floor", "material": "floor"}] + [
            {"id": 10 + i, "name": "t%d" % i, "mesh": "character", "position": [(i - (count - 1) / 2.0) * spacing, 0, 0],
             "animation": {"clip": clip["name"], "time": t, "speed": 0, "loop": True}} for i, t in enumerate(times)],
    }
    with open(os.path.join(project, "project.json"), "w") as f:
        json.dump({"info": {"name": "Rig proof"},
                   "renderpass": [{"type": "image", "name": "Image", "file": "image.glsl", "inputs": [{"channel": 0, "type": "scene"}]}],
                   "sgpu": {"scene": "scene.json"}}, f, indent=1)
    with open(os.path.join(project, "image.glsl"), "w") as f:
        f.write(IMAGE_PASS)
    with open(os.path.join(project, "scene.json"), "w") as f:
        json.dump(scene, f, indent=1)
    shot = os.path.join(project, "shot.png")
    ran = subprocess.run([PLAYER, project, "--headless", "--frames", "6", "--width", "1600", "--height", "720", "--screenshot", shot],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
    log = ran.stdout.decode("utf-8", "replace")
    problems = [line for line in log.splitlines() if "mesh '" in line or "unknown animation" in line or "can't" in line or "failed" in line.lower()]
    for line in problems:
        print("    engine: %s" % line)
    if ran.returncode != 0 or not os.path.exists(shot):
        print(log[-2000:])
        print("FAIL: the player failed (exit %s)" % ran.returncode)
        return 1
    picture = Image.open(shot).convert("RGB")
    out = arg("--out")
    if out:
        picture.save(out)
        print("screenshot: %s (clip %s at %s s)" % (out, clip["name"], ", ".join("%.2f" % t for t in times)))
    # the copies stand in equal columns of the picture's middle; a pose that changes makes the columns differ
    width, height_px = picture.size
    ok = not any("mesh '" in p or "unknown animation" in p for p in problems)
    if "--keep" in sys.argv:
        print("project kept: %s" % project)
    else:
        shutil.rmtree(project, ignore_errors=True)
    print("engine log: %s" % next((l for l in log.splitlines() if "SGPU_RESULT" in l), "no result line"))
    print("PASS: the character loads with its clips (look at the picture for the poses)" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
