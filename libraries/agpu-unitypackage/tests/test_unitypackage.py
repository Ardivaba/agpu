#!/usr/bin/env python3
"""Tests of the Unity package source and of the Unity readers, as plain functions (no bus):
    $(agpu cache <part>)/python/bin/python tests/test_unitypackage.py
`RealPackages` reads .unitypackage files found in ~/Downloads in place (nothing is copied or kept) and is skipped
when there are none: set AGPU_TEST_UNITYPACKAGES=0 to skip it anyway."""
import glob
import hashlib
import json
import math
import os
import shutil
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.join(HERE, "..", "Editor", "unitypackage")
sys.path.insert(0, PLUGIN)
import unity_anim              # noqa: E402
import unity_material          # noqa: E402
import unity_package           # noqa: E402
import unity_prefab            # noqa: E402
import unity_source            # noqa: E402
import unity_yaml              # noqa: E402
from unity_source import SourceError, UnityPackages    # noqa: E402

PACKAGE = os.path.join(PLUGIN, "fixture", "demo.unitypackage")
RAW = os.path.join(PLUGIN, "fixture", "raw")
guid = lambda path: hashlib.md5(("Assets/Demo/" + path).encode()).hexdigest()


def text(name):
    with open(os.path.join(RAW, name), encoding="utf-8") as f:
        return f.read()


class Source(unittest.TestCase):
    def setUp(self):
        self.cache = tempfile.mkdtemp(prefix="agpu-unity-test-")
        self.sources = UnityPackages()
        self.opened = self.sources.open(location=PACKAGE, cache=self.cache, kind="unitypackage", options={})
        self.handle = self.opened["handle"]

    def tearDown(self):
        shutil.rmtree(self.cache, ignore_errors=True)

    def test_open(self):
        self.assertEqual(self.opened["title"], "demo")
        self.assertEqual(self.opened["counts"], {"items": 13, "byType": {"texture": 3, "model": 4, "shader": 1, "material": 3, "sound": 1, "text": 1}})
        self.assertFalse(self.opened["license"]["redistributable"])
        self.assertTrue(os.path.isfile(os.path.join(self.cache, "index.json")))
        again = UnityPackages().open(location=PACKAGE, cache=self.cache)           # from the kept index
        self.assertEqual(again["revision"], self.opened["revision"])
        with self.assertRaises(SourceError) as error:
            self.sources.open(location=PACKAGE + ".nope", cache=self.cache)
        self.assertEqual(error.exception.code, "unavailable")
        with self.assertRaises(SourceError) as error:
            self.sources.open(location=os.path.join(RAW, "Wood.mat"), cache=tempfile.mkdtemp(dir=self.cache))
        self.assertEqual(error.exception.code, "unavailable")

    def test_folders_and_items(self):
        root = self.sources.list(handle=self.handle, path="")
        self.assertEqual(root["folders"], [{"path": "Assets", "name": "Assets", "count": 0}])
        demo = self.sources.list(handle=self.handle, path="Assets/Demo")
        self.assertEqual([f["name"] for f in demo["folders"]], ["Materials", "Models", "Prefabs", "Shaders", "Sounds", "Textures"])
        self.assertEqual([(i["name"], i["type"], i["format"]) for i in demo["items"]], [("readme", "text", "txt")])
        prefabs = self.sources.list(handle=self.handle, path="Assets/Demo/Prefabs")["items"]
        self.assertEqual([(i["id"], i["name"], i["type"], i["format"]) for i in prefabs],
                         [(guid("Prefabs/CratePair.prefab"), "CratePair", "model", "unity.prefab"), (guid("Prefabs/Worm.prefab"), "Worm", "model", "unity.prefab")])
        materials = self.sources.list(handle=self.handle, path="Assets/Demo/Materials")["items"]
        self.assertEqual({i["format"] for i in materials}, {"unity.mat"})
        with self.assertRaises(SourceError):
            self.sources.list(handle=self.handle, path="Assets/Nope")

    def test_search_types_paging(self):
        found = self.sources.list(handle=self.handle, path="", query="WOOD")
        self.assertEqual(sorted(i["name"] for i in found["items"]), ["Wood", "wood", "wood_n"])
        self.assertEqual(found["folders"], [])
        models = self.sources.list(handle=self.handle, path="", query="", types=["model"])
        every, cursor = [], None
        while True:
            page = self.sources.list(handle=self.handle, path="Assets", query="e", limit=2, cursor=cursor)
            every += [i["id"] for i in page["items"]]
            cursor = page.get("next")
            if not cursor:
                break
        self.assertEqual(len(every), len(set(every)))
        self.assertGreater(len(every), 5)

    def test_dependencies_through_guids(self):
        # a material -> its textures; the shader graph it uses is not something an import needs
        glow = self.sources.describe(handle=self.handle, id=guid("Materials/Glow.mat"))
        self.assertEqual(sorted(glow["dependsOn"]), sorted([guid("Textures/wood.png"), guid("Textures/glow.png"), guid("Textures/wood_n.png")]))
        # a prefab -> its model and materials -> their textures (through the materials)
        pair = self.sources.describe(handle=self.handle, id=guid("Prefabs/CratePair.prefab"))
        self.assertEqual(set(pair["dependsOn"]), {guid("Models/crate.fbx"), guid("Materials/Wood.mat"), guid("Materials/Glass.mat"),
                                                  guid("Textures/wood.png"), guid("Textures/wood_n.png")})
        self.assertEqual(pair["dependsOn"][:1], [guid("Models/crate.fbx")])       # nearest first
        self.assertEqual(pair["metadata"]["uses materials"], "Glass.mat, Wood.mat")
        self.assertEqual(self.sources.describe(handle=self.handle, id=guid("Sounds/beep.wav"))["dependsOn"], [])
        with self.assertRaises(SourceError) as error:
            self.sources.describe(handle=self.handle, id="0" * 32)
        self.assertEqual(error.exception.code, "not-found")

    def test_thumbnail_is_unitys_preview(self):
        thumbs = os.path.join(self.cache, "thumbs")
        result = self.sources.thumbnail(handle=self.handle, id=guid("Prefabs/CratePair.prefab"), size=128, into=thumbs)
        with open(result["path"], "rb") as f:
            self.assertEqual(f.read(8), b"\x89PNG\r\n\x1a\n")
        self.assertEqual(self.sources.thumbnail(handle=self.handle, id=guid("Sounds/beep.wav"), size=128, into=thumbs), {"path": None})
        listed = {i["id"]: i for i in self.sources.list(handle=self.handle, path="Assets/Demo/Sounds")["items"]}
        self.assertIs(listed[guid("Sounds/beep.wav")]["thumbnail"], False)

    def test_fetch_extracts_only_what_is_asked(self):
        into = os.path.join(self.cache, "into")
        os.makedirs(into)
        wanted = [guid("Materials/Wood.mat"), guid("Textures/wood.png")]
        result = self.sources.fetch(handle=self.handle, ids=wanted, into=into)
        self.assertEqual([(f["id"], f["path"], f["format"], f["role"]) for f in result["files"]], [
            (wanted[0], wanted[0] + "/Wood.mat", "unity.mat", "main"), (wanted[0], wanted[0] + "/Wood.mat.meta", "unity.meta", "sidecar"),
            (wanted[1], wanted[1] + "/wood.png", "png", "main"), (wanted[1], wanted[1] + "/wood.png.meta", "unity.meta", "sidecar")])
        self.assertEqual(sorted(os.listdir(into)), sorted(wanted))
        self.assertEqual(sorted(os.listdir(os.path.join(self.cache, "raw"))), sorted(wanted))      # nothing else left the package
        with open(os.path.join(into, wanted[0], "Wood.mat"), encoding="utf-8") as f:
            self.assertEqual(f.read(), text("Wood.mat"))
        with self.assertRaises(SourceError):
            self.sources.fetch(handle=self.handle, ids=["f" * 32], into=into)

    def test_handles(self):
        self.sources.close(handle=self.handle)
        with self.assertRaises(SourceError) as error:
            self.sources.list(handle=self.handle, path="")
        self.assertEqual(error.exception.code, "not-found")


class Materials(unittest.TestCase):
    def convert(self, name):
        return unity_material.convert(unity_material.read(text(name)))

    def test_standard_shader(self):
        wood, dropped = self.convert("Wood.mat")
        self.assertEqual(wood["textures"], {"base": guid("Textures/wood.png"), "normal": guid("Textures/wood_n.png")})
        self.assertEqual((wood["color"], wood["roughness"], wood["metallic"]), ([1.0, 1.0, 1.0, 1.0], 0.7, 0.0))
        self.assertNotIn("emissive", wood)
        self.assertTrue(any("tiling 2x2" in d for d in dropped))
        self.assertIn("occlusion map", dropped)
        entry = unity_material.scene_entry(wood, "Assets/demo/Textures/wood.png")
        self.assertEqual(entry, {"name": "Wood", "color": [1.0, 1.0, 1.0, 1.0], "roughness": 0.7, "metallic": 0.0, "texture": "Assets/demo/Textures/wood.png"})

    def test_urp_transparent(self):
        glass, dropped = self.convert("Glass.mat")
        self.assertAlmostEqual(glass["color"][0], unity_material.srgb_to_linear(0.2), places=4)     # colours become linear
        self.assertEqual(glass["color"][3], 0.4)
        self.assertEqual((glass["roughness"], glass["metallic"]), (0.1, 0.1))
        self.assertTrue(glass["translucent"] and glass["twoSided"])
        self.assertEqual(dropped, [])
        self.assertEqual(unity_material.glb_material(glass, {})["alphaMode"], "BLEND")

    def test_custom_shader(self):
        glow, dropped = self.convert("Glow.mat")
        self.assertEqual(glow["textures"], {"base": guid("Textures/wood.png"), "normal": guid("Textures/wood_n.png"), "emission": guid("Textures/glow.png")})
        self.assertEqual(glow["emissive"], [2.0, 1.0, 0.0])
        self.assertTrue(glow["alphaTest"])
        self.assertEqual(glow["alphaCutoff"], 0.3)
        self.assertTrue(any("_Wind_Noise" in d for d in dropped))
        self.assertTrue(any("custom shader" in d for d in dropped))
        entry = unity_material.scene_entry(glow)
        self.assertEqual((entry["emissive"], entry["emissiveIntensity"], entry["alphaTest"]), ([1.0, 0.5, 0.0], 2.0, True))
        material = unity_material.glb_material(glow, {"base": "/x/wood.png", "emission": "/x/glow.png"})
        self.assertEqual((material["texture"], material["emissiveTexture"], material["alphaMode"], material["alphaCutoff"]),
                         ("/x/wood.png", "/x/glow.png", "MASK", 0.3))

    def test_old_property_layout_and_numeric_guid(self):
        old = ("%YAML 1.1\n--- !u!21 &2100000\nMaterial:\n  m_Name: Old\n  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}\n"
               "  m_SavedProperties:\n    m_TexEnvs:\n    - first:\n        name: _MainTex\n      second:\n        m_Texture: {fileID: 2800000, guid: 12345678901234567890123456789012, type: 3}\n"
               "        m_Scale: {x: 1, y: 1}\n        m_Offset: {x: 0, y: 0}\n    m_Floats:\n    - first:\n        name: _Glossiness\n      second: 0.25\n"
               "    m_Colors:\n    - first:\n        name: _Color\n      second: {r: 1, g: 0, b: 0, a: 1}\n")
        converted, _ = unity_material.convert(unity_material.read(old))
        self.assertEqual(converted["textures"]["base"], "12345678901234567890123456789012")     # all digits: YAML read a number
        self.assertEqual((converted["color"], converted["roughness"]), ([1.0, 0.0, 0.0, 1.0], 0.75))
        self.assertIsNone(unity_material.read(text("Worm.prefab")))


class Prefabs(unittest.TestCase):
    def lookup(self, wanted):
        metas = {guid("Models/crate.fbx"): {"ModelImporter": {"fileIDToRecycleName": {4300000: "Cube"}, "meshes": {"globalScale": 1}}},
                 guid("Models/worm.fbx"): {"ModelImporter": {"fileIDToRecycleName": {4300000: "Worm"}}}}
        return {"format": "fbx", "name": "x", "meta": metas[wanted], "text": None} if wanted in metas else None

    def test_static_prefab(self):
        planned = unity_prefab.plan(text("CratePair.prefab"), self.lookup)
        self.assertEqual(len(planned["pieces"]), 2)                                 # not the inactive one, not Unity's built-in cube
        first, second = planned["pieces"]
        self.assertEqual((first["guid"], first["node"], first["materials"]), (guid("Models/crate.fbx"), "Cube", [guid("Materials/Wood.mat")]))
        self.assertEqual(first["matrix"], [1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0])
        self.assertEqual(second["materials"], [guid("Materials/Glass.mat")])
        m = second["matrix"]                                                        # column-major, right-handed
        self.assertEqual([round(v, 4) for v in m[12:15]], [-2.0, 0.25, 0.0])        # Unity's +x is the engine's -x
        # a quarter turn about +y in Unity (left-handed) is a quarter turn the other way here; half size
        for got, want in zip(m[:12], [0, 0, 0.5, 0, 0, 0.5, 0, 0, -0.5, 0, 0, 0]):
            self.assertAlmostEqual(got, want, places=5)
        self.assertEqual(planned["skinned"], [])
        self.assertTrue(any("built-in" in w for w in planned["warnings"]))
        self.assertTrue(any("BoxCollider" in w for w in planned["warnings"]))

    def test_skinned_prefab(self):
        planned = unity_prefab.plan(text("Worm.prefab"), self.lookup)
        self.assertEqual(planned["pieces"], [])
        self.assertEqual(planned["skinned"], [{"guid": guid("Models/worm.fbx"), "node": "Worm", "materials": [guid("Materials/Glow.mat")]}])
        self.assertTrue(any("Animator" in w for w in planned["warnings"]))

    def test_missing_model_and_nested_instance(self):
        planned = unity_prefab.plan(text("CratePair.prefab"), lambda g: None)
        self.assertEqual(planned["pieces"], [])
        self.assertTrue(any("not in the package" in w for w in planned["warnings"]))
        # a prefab that is an instance of a model file, moved and with a material override (Unity 2018.3+ layout)
        crate = guid("Models/crate.fbx")
        instance = ("%%YAML 1.1\n--- !u!1001 &900\nPrefabInstance:\n  m_Modification:\n    m_TransformParent: {fileID: 0}\n    m_Modifications:\n"
                    "    - target: {fileID: 400000, guid: %s, type: 3}\n      propertyPath: m_LocalPosition.x\n      value: 3\n      objectReference: {fileID: 0}\n"
                    "    - target: {fileID: 2300000, guid: %s, type: 3}\n      propertyPath: m_Materials.Array.data[0]\n      value: \n"
                    "      objectReference: {fileID: 2100000, guid: %s, type: 2}\n  m_SourcePrefab: {fileID: 100100000, guid: %s, type: 3}\n"
                    % (crate, crate, guid("Materials/Glass.mat"), crate))
        planned = unity_prefab.plan(instance, self.lookup)
        self.assertEqual(len(planned["pieces"]), 1)
        piece = planned["pieces"][0]
        self.assertEqual((piece["guid"], piece["node"], piece["materials"]), (crate, None, [guid("Materials/Glass.mat")]))
        self.assertEqual(piece["matrix"][12], -3.0)

    def test_transform_math(self):
        s = math.sqrt(0.5)
        self.assertEqual(unity_prefab.to_engine(unity_prefab.trs([1, 2, 3], [0, 0, 0, 1], [1, 1, 1]))[12:15], [-1, 2, 3])
        turned = unity_prefab.multiply(unity_prefab.trs([0, 0, 0], [0, s, 0, s], [1, 1, 1]), unity_prefab.trs([1, 0, 0], [0, 0, 0, 1], [1, 1, 1]))
        self.assertAlmostEqual(turned[2][3], -1.0, places=6)       # Unity: +x turned a quarter about y points to -z


@unittest.skipIf(os.environ.get("AGPU_TEST_UNITYPACKAGES") == "0" or not glob.glob(os.path.expanduser("~/Downloads/*.unitypackage")),
                 "no .unitypackage in ~/Downloads")
class Clips(unittest.TestCase):
    """fixture/raw/Sway.anim: a generic clip on the worm's bones: a quaternion curve on Mid (0 -> 45 degrees about Z),
    an Euler curve on Tip (0 -> 90 degrees about Y, eased by its slopes), a position curve on Base (x 0 -> 0.5)."""

    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="agpu-anim-test-")

    def tearDown(self):
        shutil.rmtree(self.work, ignore_errors=True)

    def test_read(self):
        clip = unity_anim.read(text("Sway.anim"))
        self.assertEqual((clip["name"], clip["duration"], clip["loop"]), ("Sway", 1.0, True))
        self.assertEqual(sorted(clip["tracks"]), ["Rig/Base", "Rig/Base/Mid", "Rig/Base/Mid/Tip"])
        keys = clip["tracks"]["Rig/Base"]["t"]
        self.assertAlmostEqual(unity_anim._sample(keys, "x", 0.5), 0.25, places=6)       # Hermite with matching slopes = linear

    def test_dump_mirrors_into_the_engine_axes(self):
        clip = unity_anim.read(text("Sway.anim"))
        counts = unity_anim.write_dump(clip, self.work, "Sway")
        self.assertEqual(counts, {"tracks": 3, "frames": 31, "nodes": 4})
        with open(os.path.join(self.work, "meta.json")) as f:
            meta = json.load(f)
        self.assertEqual([n["name"] for n in meta["nodes"]], ["", "Rig", "Base", "Mid", "Tip"])
        with open(os.path.join(self.work, "anim.bin"), "rb") as f:
            data = f.read()
        floats = list(__import__("struct").unpack("<%df" % (len(data) // 4), data))
        take = meta["takes"][0]
        mid = next(n for n in take["nodes"] if n["node"] == 3)
        offset, count, _ = mid["r"]
        last = floats[offset + (count - 1) * 5: offset + count * 5]
        # Unity (0, 0, 0.3827, 0.9239) about Z, left-handed -> (x, -y, -z, w): the turn reverses in the engine's axes
        self.assertEqual(count, 31)
        self.assertTrue(all(abs(a - b) < 1e-4 for a, b in zip(last, [1.0, 0, 0, -0.38268343, 0.9238795])))
        base = next(n for n in take["nodes"] if n["node"] == 2)
        offset, count, _ = base["t"]
        self.assertAlmostEqual(floats[offset + (count - 1) * 4 + 1], -0.5, places=5)    # x mirrored
        tip = next(n for n in take["nodes"] if n["node"] == 4)
        offset, count, _ = tip["r"]
        middle = floats[offset + 15 * 5 + 1: offset + 15 * 5 + 5]                      # t = 0.5: 45 degrees about Y
        self.assertTrue(all(abs(a - b) < 1e-3 for a, b in zip(middle, [0, -math.sin(math.radians(22.5)), 0, math.cos(math.radians(22.5))])), middle)

    def test_humanoid_is_refused_with_the_reason(self):
        humanoid = text("Sway.anim").replace("  m_FloatCurves: []", "  m_FloatCurves:\n  - curve:\n      m_Curve:\n      - time: 0\n        value: 0.1\n        inSlope: 0\n        outSlope: 0\n    attribute: Spine Front-Back\n    path: ")
        humanoid = humanoid.replace("path: Rig/Base/Mid/Tip", "path: X").split("  m_RotationCurves:")[0] + "  m_RotationCurves: []\n  m_FloatCurves:" + humanoid.split("  m_FloatCurves:")[1]
        with self.assertRaises(unity_anim.AnimError) as caught:
            unity_anim.read(humanoid)
        self.assertIn("Humanoid", str(caught.exception))

    def test_the_common_importers_make_a_clips_file_that_binds_to_the_worm(self):
        common = os.path.join(HERE, "..", "..", "agpu-importers-common", "Editor")
        agpu = os.path.join(HERE, "..", "..", "..", "editor-rs", "target", "debug", "agpu")
        if not os.path.exists(agpu):
            self.skipTest("agpu is not built (cargo build -p agpu-project)")
        cache = subprocess.run([agpu, "cache", os.path.join(common, "common-importers")], capture_output=True, text=True).stdout.strip()
        python = os.path.join(cache, "python", "bin", "python")
        if not os.path.exists(python):
            self.skipTest("agpu-importers-common's environment is not set up")
        unity_anim.write_dump(unity_anim.read(text("Sway.anim")), self.work, "Sway")
        script = """
import json, os, sys
sys.path.insert(0, sys.argv[1])
import models
work, into = sys.argv[2], sys.argv[3]
alone = models.convert(os.path.join(work, "meta.json"), "rigdump", into, "Sway")
worm = models.convert(os.path.join(sys.argv[1], "fixture", "worm.fbx"), "fbx", into, "worm", {"clips": [os.path.join(into, alone["assets"][0]["path"])]})
print(json.dumps({"alone": alone["assets"], "clips": [c["name"] for c in worm["details"]["clips"]], "warnings": worm["warnings"]}))
"""
        into = os.path.join(self.work, "out")
        os.makedirs(into)
        import subprocess
        done = subprocess.run([python, "-c", script, os.path.join(common, "common-importers"), self.work, into], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        self.assertEqual(done.returncode, 0, done.stdout.decode()[-2000:])
        answer = json.loads(done.stdout.decode().strip().splitlines()[-1])
        self.assertEqual(answer["alone"], [{"path": "Sway.clips.glb", "type": "other", "main": True}])
        self.assertEqual(answer["clips"], ["Bend", "Wave", "Sway"], answer["warnings"])
        self.assertFalse([w for w in answer["warnings"] if "Sway" in w and "not in this skeleton" in w], answer["warnings"])


class RealPackages(unittest.TestCase):
    """Whatever real packages the machine has: read in place, index kept only in a temporary folder."""

    def test_index_and_dependencies(self):
        for package in sorted(glob.glob(os.path.expanduser("~/Downloads/*.unitypackage"))):
            cache = tempfile.mkdtemp(prefix="agpu-unity-real-")
            try:
                started = time.time()
                opened = UnityPackages().open(location=package, cache=cache)
                seconds = time.time() - started
                with open(os.path.join(cache, "index.json"), encoding="utf-8") as f:
                    index = json.load(f)
                prefabs = [g for g, a in index["assets"].items() if a["format"] == "unity.prefab" and a["type"] == "model"]
                resolved = sum(1 for g in prefabs[:200] if any(index["assets"][d]["type"] == "texture" for d in unity_package.closure(index, g)))
                print("\n  %s: %d MB, %d items %s, opened in %.1f s; %d of the first %d drawing prefabs reach a texture through GUIDs"
                      % (os.path.basename(package), os.path.getsize(package) >> 20, opened["counts"]["items"],
                         json.dumps(opened["counts"]["byType"], sort_keys=True), seconds, resolved, min(200, len(prefabs))))
                self.assertGreater(opened["counts"]["items"], 0)
                self.assertLess(seconds, 60)
            finally:
                shutil.rmtree(cache, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=1)
