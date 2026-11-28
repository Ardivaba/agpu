#!/usr/bin/env python3
"""The whole road, through the registry and the bus: mounts the demo package in a scratch project that uses this
library and agpu-importers-common, imports the static prefab and the skinned one with everything they depend on, and
checks the files that arrive. Needs `editor-rs/target/debug/agpu-assets` (cargo build -p agpu-assets); run it
through the team's build lock:

    lockf -k editor-rs/.build.lock python3 libraries/agpu-unitypackage/tests/pipeline.py [--shot out.png]

--shot also renders the two models with the engine (libraries/tools/shoot.py). The scratch project is removed.
"""
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
LIBRARIES = os.path.abspath(os.path.join(HERE, "..", ".."))
REPO = os.path.dirname(LIBRARIES)
ASSETS = os.path.join(REPO, "editor-rs", "target", "debug", "agpu-assets")
guid = lambda path: hashlib.md5(("Assets/Demo/" + path).encode()).hexdigest()


def glb(path):
    with open(path, "rb") as f:
        data = f.read()
    return json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]])


def main():
    if not os.path.exists(ASSETS):
        print("skipped: %s is not built" % ASSETS)
        return 0
    project = tempfile.mkdtemp(prefix="agpu-unity-pipeline-")
    env = dict(os.environ, AGPU_CACHE_DIR=os.path.join(project, ".cache"))
    failures = []

    def check(what, ok):
        print("%s %s" % ("pass" if ok else "FAIL", what))
        if not ok:
            failures.append(what)

    def run(*args):
        done = subprocess.run([ASSETS] + list(args), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
        return done.returncode, done.stdout.decode("utf-8", "replace")
    try:
        with open(os.path.join(project, "agpu.json"), "w") as f:
            json.dump({"name": "pipeline", "libraries": {"agpu-importers-common": "path:" + os.path.join(LIBRARIES, "agpu-importers-common"),
                                                         "agpu-unitypackage": "path:" + os.path.join(LIBRARIES, "agpu-unitypackage")}}, f)
        code, out = run("source", "add", project, "unitypackage", os.path.join(HERE, "..", "Editor", "python", "unitypackage", "fixture", "demo.unitypackage"), "demo")
        check("mount: 13 items", code == 0 and "13 items" in out)
        code, out = run("asset", "import", project, "demo", guid("Prefabs/CratePair.prefab"), guid("Prefabs/Worm.prefab"))
        check("import of two prefabs and their 8 dependencies", code == 0 and "10 imported" in out and "0 failed" in out)
        if code:
            print(out[-3000:])
        base = os.path.join(project, "Assets", "demo", "Assets", "Demo")
        pair = glb(os.path.join(base, "Prefabs", "CratePair.glb"))
        check("CratePair.glb: two materials from the Unity materials", [m["name"] for m in pair["materials"]] == ["Wood", "Glass"])
        wood, glass = pair["materials"]
        check("Wood: base texture and normal map embedded (found through GUIDs)", "baseColorTexture" in wood["pbrMetallicRoughness"] and "normalTexture" in wood)
        check("Glass: blended, two-sided, colour and alpha kept", glass.get("alphaMode") == "BLEND" and glass.get("doubleSided") is True
              and abs(glass["pbrMetallicRoughness"]["baseColorFactor"][3] - 0.4) < 1e-6)
        lo = [min(pair["accessors"][p["attributes"]["POSITION"]]["min"][k] for p in pair["meshes"][0]["primitives"]) for k in range(3)]
        hi = [max(pair["accessors"][p["attributes"]["POSITION"]]["max"][k] for p in pair["meshes"][0]["primitives"]) for k in range(3)]
        # the first crate: 1 m around the origin (the mesh in its node's space); the second: half size at Unity's x = +2 = our x = -2
        check("CratePair.glb: placed as the prefab says (x from -2.25 to 0.5, y from -0.5 to 0.5)",
              all(abs(a - b) < 1e-4 for a, b in zip(lo + hi, [-2.25, -0.5, -0.5, 0.5, 0.5, 0.5])))
        worm = glb(os.path.join(base, "Prefabs", "Worm.glb"))
        check("Worm.glb: skinned (4 joints) with its clips", len(worm["skins"][0]["joints"]) == 4 and [a["name"] for a in worm["animations"]] == ["Bend", "Wave"])
        glow = worm["materials"][0]
        check("Worm.glb: the prefab's material with emission (strength 2) and its map, alpha test 0.3",
              glow["name"] == "Glow" and "emissiveTexture" in glow and glow.get("alphaMode") == "MASK" and abs(glow.get("alphaCutoff", 0) - 0.3) < 1e-6
              and glow["extensions"]["KHR_materials_emissive_strength"]["emissiveStrength"] == 2.0)
        with open(os.path.join(base, "Materials", "Wood.material.json")) as f:
            entry = json.load(f)
        check("Wood.material.json names the imported texture by its project path", entry.get("texture") == "Assets/demo/Assets/Demo/Textures/wood.png")
        code, out = run("asset", "status", project)
        check("status: everything ok", code == 0 and "missing" not in out.replace("source-missing", ""))
        if "--shot" in sys.argv:
            shot = sys.argv[sys.argv.index("--shot") + 1]
            done = subprocess.run([sys.executable, os.path.join(LIBRARIES, "tools", "shoot.py"), project, "--out", shot,
                                   "Assets/demo/Assets/Demo/Prefabs/CratePair.glb", "Assets/demo/Assets/Demo/Prefabs/Worm.glb#Wave@0.2", "--size", "1200x600"],
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
            print(done.stdout.decode("utf-8", "replace")[-600:])
            check("the engine renders both without a mesh error", done.returncode == 0)
    finally:
        shutil.rmtree(project, ignore_errors=True)
    print("%d failed" % len(failures) if failures else "all passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
