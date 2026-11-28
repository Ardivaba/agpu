#!/usr/bin/env python3
"""The whole road on the developer's own Unreal pack, through the registry and the bus: mounts the UE 5.3 project zip
in a scratch project that uses this library and agpu-importers-common, checks the listing, a thumbnail and the
licences, imports a skeletal mesh (with an Unreal animation merged as a clip), a static mesh and an animation, and
checks what arrives. No Unreal asset may be committed, so there is no fixture: without the pack it prints "skipped"
and exits 0. Needs `editor-rs/target/debug/agpu-assets`; run it through the team's build lock:

    lockf -k editor-rs/.build.lock python3 libraries/agpu-unreal/tests/pipeline.py [pack.zip] [--shot out.png]

--shot also renders the results with the engine (libraries/tools/shoot.py). The picture shows licensed content:
keep it out of the repository. The scratch project (in $TMPDIR) is removed.
"""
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
PACK = os.path.expanduser("~/Downloads/POLYGON_Apocalypse_Unreal_5_3_v1_21_1.zip")
C = "Content/Synty/PolygonApocalypse"
SOLDIER = C + "/Meshes/CharactersUE4Mannequin/SK_Chr_Soldier_Male_01.uasset"
DISH = C + "/Meshes/Props/SM_Prop_Trailer_Dish_01.uasset"
RUN = "Content/Synty/EpicContent/Mannequin/Animations/ThirdPersonRun.uasset"
BLUEPRINT = C + "/Blueprints/CharactersUE4Mannequin/BP_Chr_Soldier_Male_01.uasset"
GENERIC = "Content/Synty/PolygonGeneric/Materials/Alt/MI_Generic_01_A.uasset"


def glb(path):
    with open(path, "rb") as f:
        data = f.read()
    return json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]])


def triangles(document):
    return sum(document["accessors"][p["indices"]]["count"] // 3 for m in document["meshes"] for p in m["primitives"])


def height(document):
    lo = min(document["accessors"][p["attributes"]["POSITION"]]["min"][1] for m in document["meshes"] for p in m["primitives"])
    hi = max(document["accessors"][p["attributes"]["POSITION"]]["max"][1] for m in document["meshes"] for p in m["primitives"])
    return hi - lo


def main():
    shot = sys.argv[sys.argv.index("--shot") + 1] if "--shot" in sys.argv else None
    rest = [a for i, a in enumerate(sys.argv[1:], 1) if a != "--shot" and sys.argv[i - 1] != "--shot"]
    pack = os.path.abspath(os.path.expanduser(rest[0])) if rest else PACK
    if not os.path.exists(pack):
        print("skipped: no Unreal pack at %s" % pack)
        return 0
    if not os.path.exists(ASSETS):
        print("skipped: %s is not built" % ASSETS)
        return 0
    project = tempfile.mkdtemp(prefix="agpu-unreal-pipeline-")
    env = dict(os.environ, AGPU_CACHE_DIR=os.path.join(project, ".cache"))
    failures = []

    def check(what, ok):
        print("%s %s" % ("pass" if ok else "FAIL", what))
        if not ok:
            failures.append(what)

    def run(*args):
        done = subprocess.run([ASSETS] + list(args), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=500)
        return done.returncode, done.stdout.decode("utf-8", "replace")
    try:
        with open(os.path.join(project, "agpu.json"), "w") as f:
            json.dump({"name": "pipeline", "libraries": {"agpu-importers-common": "path:" + os.path.join(LIBRARIES, "agpu-importers-common"),
                                                         "agpu-unreal": "path:" + os.path.join(LIBRARIES, "agpu-unreal")}}, f)
        code, out = run("source", "add", project, "unreal", pack, "ue")
        check("mount: the pack lists (%s)" % out.strip().splitlines()[-1][-40:], code == 0 and " items" in out)
        code, out = run("source", "browse", project, "ue", "", "SK_Chr_Soldier_Male_01", "--json")
        items = json.loads(out)["items"] if code == 0 else []
        check("search finds the soldier as a skinned model", [(i["type"], i["format"]) for i in items] == [("model", "unreal.skeletalmesh")])
        check("Synty content carries the pack's licence (no Epic marking)", items and "license" not in items[0])
        code, out = run("source", "browse", project, "ue", "", "ThirdPersonRun", "--json")
        epic = [i for i in json.loads(out)["items"] if i["id"] == RUN] if code == 0 else []
        check("Epic's Mannequin animation is marked Unreal-only", epic and epic[0].get("license", {}).get("id") == "unreal-engine-eula")
        code, out = run("source", "thumbnail", project, "ue", SOLDIER)
        path = out.strip().splitlines()[-1] if code == 0 else ""
        check("thumbnail: the editor's JPEG preview of the mesh", path.endswith(".jpg") and os.path.isfile(path))

        code, out = run("asset", "import", project, "ue", RUN)
        check("import of an animation: 0 failed", code == 0 and "0 failed" in out)
        base = os.path.join(project, "Assets", "ue")
        clip = glb(os.path.join(base, "Content/Synty/EpicContent/Mannequin/Animations/ThirdPersonRun.clips.glb"))
        check("ThirdPersonRun.clips.glb: one clip of 0.6 s", [a["name"] for a in clip.get("animations", [])] == ["ThirdPersonRun"]
              and abs(max(clip["accessors"][s["input"]]["max"][0] for s in clip["animations"][0]["samplers"]) - 0.6) < 1e-3)
        code, out = run("asset", "import", project, "ue", SOLDIER, DISH, "--option",
                        "clips=Assets/ue/Content/Synty/EpicContent/Mannequin/Animations/ThirdPersonRun.clips.glb")
        check("import of a skeletal and a static mesh with their material and texture: 0 failed", code == 0 and "0 failed" in out)
        if code:
            print(out[-3000:])
        soldier = glb(os.path.join(base, SOLDIER.replace(".uasset", ".glb")))
        check("soldier: 2932 triangles, 50 joints, 1.79 m (the probe's and the Unity route's body)",
              triangles(soldier) == 2932 and len(soldier["skins"][0]["joints"]) == 50 and abs(height(soldier) - 1.793) < 0.01)
        check("soldier: textured (the Oodle-packed source art decoded) and carries the run",
              "baseColorTexture" in soldier["materials"][0]["pbrMetallicRoughness"] and [a["name"] for a in soldier["animations"]] == ["ThirdPersonRun"])
        dish = glb(os.path.join(base, DISH.replace(".uasset", ".glb")))
        check("static mesh from the mesh description: 196 triangles (as the Unity route), textured",
              triangles(dish) == 196 and "baseColorTexture" in dish["materials"][0]["pbrMetallicRoughness"])
        texture = os.path.join(base, C, "Textures", "T_PolygonApocalypse_01_A.png")
        with open(texture, "rb") as f:
            head = f.read(24)
        check("texture: the 4096 x 4096 PNG source", head[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", head[16:24]) == (4096, 4096))
        code, out = run("asset", "import", project, "ue", BLUEPRINT, GENERIC, "--option",
                        "clips=Assets/ue/Content/Synty/EpicContent/Mannequin/Animations/ThirdPersonRun.clips.glb")
        check("import of a character Blueprint and a material instance: 0 failed", code == 0 and "0 failed" in out)
        character = glb(os.path.join(base, BLUEPRINT.replace(".uasset", ".glb")))
        check("Blueprint: the soldier with the glasses and helmet on SOC_head: 3166 triangles, 50 joints, the run",
              triangles(character) == 3166 and len(character["skins"][0]["joints"]) == 50 and [a["name"] for a in character["animations"]] == ["ThirdPersonRun"])
        with open(os.path.join(base, GENERIC.replace(".uasset", ".material.json"))) as f:
            generic = json.load(f)
        check("material instance: base, normal and emissive textures (instance overrides on the parent's defaults)",
              all(generic.get(k, "").endswith(v) for k, v in (("texture", "T_Generic_01_A.png"), ("normalTexture", "T_Generic_Normals_01.png"),
                                                               ("emissiveTexture", "T_Generic_Emissive_01_B.png"))) and "ormTexture" not in generic)
        code, out = run("asset", "status", project)
        check("status: everything ok", code == 0 and "missing" not in out.replace("source-missing", ""))
        if shot:
            model = "Assets/ue/" + SOLDIER.replace(".uasset", ".glb")
            done = subprocess.run([sys.executable, os.path.join(LIBRARIES, "tools", "shoot.py"), project, "--out", shot, "--yaw", "60",
                                   model, model + "#ThirdPersonRun@0.15", "Assets/ue/" + BLUEPRINT.replace(".uasset", ".glb") + "#ThirdPersonRun@0.45",
                                   "Assets/ue/" + DISH.replace(".uasset", ".glb")],
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=240)
            print(done.stdout.decode("utf-8", "replace")[-600:])
            check("the engine renders them without a mesh error", done.returncode == 0)
    finally:
        shutil.rmtree(project, ignore_errors=True)
    print("%d failed" % len(failures) if failures else "all passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
