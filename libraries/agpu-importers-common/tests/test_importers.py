#!/usr/bin/env python3
"""Tests of the common importers as plain functions (no bus):
    Editor/python/.venv/bin/python tests/test_importers.py
The FBX tests need the helper (`python3 Editor/python/common-importers/native/build.py`) and are skipped without it."""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.join(HERE, "..", "Editor", "python", "common-importers")
sys.path.insert(0, PLUGIN)
import glb              # noqa: E402
import jobs             # noqa: E402
import materials        # noqa: E402
import models           # noqa: E402
import sounds           # noqa: E402
import texture_sets     # noqa: E402
import textures         # noqa: E402
import numpy            # noqa: E402
import soundfile        # noqa: E402
from PIL import Image   # noqa: E402

FIXTURE = os.path.join(PLUGIN, "fixture")
fx = lambda name: os.path.join(FIXTURE, name)


class Base(unittest.TestCase):
    def setUp(self):
        self.into = tempfile.mkdtemp(prefix="agpu-import-test-")

    def tearDown(self):
        shutil.rmtree(self.into, ignore_errors=True)

    def out(self, name):
        return os.path.join(self.into, name)

    def model(self, result):
        """The produced .glb read back: self-contained (no external file may be needed) and valid for the loader."""
        self.assertEqual([a["type"] for a in result["assets"]], ["model"])
        document, buffers, images = glb.read(self.out(result["assets"][0]["path"]), find=lambda name: None)
        self.assertEqual(glb.check(document)[0], [])
        self.assertEqual(len(document.get("buffers", [])), 1)
        self.assertNotIn("uri", document["buffers"][0])
        for image in document.get("images", []):
            self.assertNotIn("uri", image)
            view = document["bufferViews"][image["bufferView"]]
            data = buffers[0][view["byteOffset"]:view["byteOffset"] + view["byteLength"]]
            self.assertIn(glb.sniff(data), ("image/png", "image/jpeg"))
        return document, buffers[0]

    def bounds(self, document):
        lo, hi = [1e9] * 3, [-1e9] * 3
        for mesh in document["meshes"]:
            for primitive in mesh["primitives"]:
                accessor = document["accessors"][primitive["attributes"]["POSITION"]]
                lo = [min(a, b) for a, b in zip(lo, accessor["min"])]
                hi = [max(a, b) for a, b in zip(hi, accessor["max"])]
        return lo, hi


class Models(Base):
    def test_gltf_with_external_files(self):
        self.assertTrue(models.probe(fx("triangle.gltf"), "gltf")["ok"])
        result = models.convert(fx("triangle.gltf"), "gltf", self.into, "triangle")
        document, _ = self.model(result)
        self.assertEqual(result["details"]["triangles"], 1)
        self.assertEqual(result["details"]["textures"], 1)
        self.assertEqual(result["warnings"], [])
        self.assertEqual(document["materials"][0]["name"], "wood")

    def test_gltf_sidecars_elsewhere(self):
        # the registry may lay sidecars out differently: they are found by name among `siblings`
        apart = os.path.join(self.into, "apart")
        os.makedirs(os.path.join(apart, "x"))
        shutil.copy(fx("triangle.gltf"), apart)
        shutil.copy(fx("triangle.bin"), os.path.join(apart, "x"))
        shutil.copy(fx("wood.png"), os.path.join(apart, "x"))
        siblings = [{"path": os.path.join(apart, "x", "triangle.bin"), "format": "bin", "role": "sidecar"},
                    {"path": os.path.join(apart, "x", "wood.png"), "format": "png", "role": "sidecar"}]
        result = models.convert(os.path.join(apart, "triangle.gltf"), "gltf", self.into, "t", siblings=siblings)
        self.model(result)
        self.assertEqual(result["warnings"], [])

    def test_gltf_missing_texture_and_buffer(self):
        alone = os.path.join(self.into, "alone")
        os.makedirs(alone)
        shutil.copy(fx("triangle.gltf"), alone)
        with self.assertRaises(models.ModelError):
            models.convert(os.path.join(alone, "triangle.gltf"), "gltf", self.into, "t")        # no .bin: an error
        shutil.copy(fx("triangle.bin"), alone)
        result = models.convert(os.path.join(alone, "triangle.gltf"), "gltf", self.into, "t")   # no texture: a warning
        self.model(result)
        self.assertTrue(any("was not found" in w for w in result["warnings"]))

    def test_glb(self):
        probe = models.probe(fx("pyramid.glb"), "glb")
        self.assertEqual((probe["ok"], probe["details"]["triangles"], probe["details"]["materials"]), (True, 6, 2))
        document, _ = self.model(models.convert(fx("pyramid.glb"), "glb", self.into, "pyramid"))
        self.assertEqual(len(document["meshes"][0]["primitives"]), 2)

    def test_glb_with_external_texture(self):
        # a binary glTF may still name its images as files beside it: found among the siblings (or beside), embedded
        apart = os.path.join(self.into, "apart")
        os.makedirs(os.path.join(apart, "elsewhere"))
        shutil.copy(fx("sign.glb"), apart)
        shutil.copy(fx("wood.png"), os.path.join(apart, "elsewhere"))
        siblings = [{"path": os.path.join(apart, "elsewhere", "wood.png"), "format": "png", "role": "sidecar"}]
        result = models.convert(os.path.join(apart, "sign.glb"), "glb", self.into, "sign", siblings=siblings)
        document, _ = self.model(result)
        self.assertEqual(result["warnings"], [])
        self.assertEqual(len(document["images"]), 1)
        self.assertIn("baseColorTexture", document["materials"][0]["pbrMetallicRoughness"])
        beside = models.convert(fx("sign.glb"), "glb", self.into, "sign2")
        self.assertEqual(beside["warnings"], [])

    def test_scale_and_up_axis(self):
        result = models.convert(fx("pyramid.glb"), "glb", self.into, "big", {"scale": 2, "upAxis": "z"})
        document, _ = self.model(result)
        root = document["nodes"][document["scenes"][0]["nodes"][0]]
        self.assertEqual(root["matrix"][:3], [2, 0, 0])
        self.assertEqual(root["matrix"][8:11], [0, 2, 0])      # the file's +Z becomes +Y

    def test_refuses_what_the_loader_cannot_read(self):
        document, buffers, images = glb.read(fx("pyramid.glb"))
        document["extensionsRequired"] = ["KHR_draco_mesh_compression"]
        bad = self.out("draco.glb")
        with open(bad, "wb") as f:
            f.write(glb.pack(document, buffers, images)[0])
        self.assertFalse(models.probe(bad, "glb")["ok"])
        with self.assertRaises(models.ModelError) as error:
            models.convert(bad, "glb", self.into, "x")
        self.assertIn("Draco", str(error.exception))
        self.assertFalse(models.probe(fx("checker.png"), "glb")["ok"])

    def test_obj_with_material_and_texture(self):
        self.assertTrue(models.probe(fx("quad.obj"), "obj")["ok"])
        result = models.convert(fx("quad.obj"), "obj", self.into, "quad")
        document, _ = self.model(result)
        self.assertEqual(result["details"]["triangles"], 2)
        self.assertEqual(len(document["images"]), 1)
        self.assertIn("baseColorTexture", document["materials"][0]["pbrMetallicRoughness"])
        self.assertEqual(self.bounds(document), ([0, 0, 0], [1, 1, 0]))
        self.assertIn("TEXCOORD_0", document["meshes"][0]["primitives"][0]["attributes"])            # quads keep their UVs
        self.assertEqual(document["materials"][0]["pbrMetallicRoughness"]["metallicFactor"], 0.0)   # not glTF's default of 1

    def test_ply_stl_off(self):
        for ext in ("ply", "stl", "off"):
            self.assertTrue(models.probe(fx("tetra." + ext), ext)["ok"], ext)
            result = models.convert(fx("tetra." + ext), ext, self.into, "tetra-" + ext)
            document, _ = self.model(result)
            self.assertEqual(result["details"]["triangles"], 4, ext)
            lo, hi = self.bounds(document)
            self.assertAlmostEqual(hi[1], 0.82, places=4)

    @unittest.skipUnless(os.path.exists(models.FBX_HELPER), "native/build.py was not run")
    def test_fbx(self):
        self.assertTrue(models.probe(fx("cube.fbx"), "fbx")["ok"])
        # the FBX names wood.tga with a Windows path; the pack ships wood.png beside it
        result = models.convert(fx("cube.fbx"), "fbx", self.into, "cube")
        document, _ = self.model(result)
        self.assertEqual(result["details"]["triangles"], 12)
        self.assertEqual(result["details"]["vertices"], 24)            # welded: 4 per face
        lo, hi = self.bounds(document)
        for got, want in zip(lo + hi, [-0.5, 0, -0.5, 0.5, 1, 0.5]):   # centimetres became metres, the node's offset baked
            self.assertAlmostEqual(got, want, places=5)
        material = document["materials"][0]
        self.assertEqual(material["name"], "Crate")
        self.assertIn("baseColorTexture", material["pbrMetallicRoughness"])
        self.assertEqual(material["pbrMetallicRoughness"]["baseColorFactor"], [1, 1, 1, 1])
        self.assertTrue(any("LOD" in w for w in result["warnings"]))
        self.assertTrue(any("metres" in w for w in result["warnings"]))
        both = models.convert(fx("cube.fbx"), "fbx", self.into, "cube-lods", {"lods": True})
        self.assertEqual(both["details"]["triangles"], 24)

    @unittest.skipUnless(os.path.exists(models.FBX_HELPER), "native/build.py was not run")
    def test_fbx_without_its_texture(self):
        alone = os.path.join(self.into, "alone")
        os.makedirs(alone)
        shutil.copy(fx("cube.fbx"), alone)
        result = models.convert(os.path.join(alone, "cube.fbx"), "fbx", self.into, "cube")
        document, _ = self.model(result)
        self.assertTrue(any("did not come with the model" in w for w in result["warnings"]))
        self.assertAlmostEqual(document["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"][0], 0.8, places=5)
        # ... and with the texture given as a dependency's raw file
        deps = [{"id": "wood", "name": "wood", "type": "texture", "assets": [], "raw": [{"path": fx("wood.png"), "format": "png", "role": "main"}]}]
        result = models.convert(os.path.join(alone, "cube.fbx"), "fbx", self.into, "cube2", deps=deps)
        self.assertEqual(len(self.model(result)[0]["images"]), 1)

    @unittest.skipUnless(os.path.exists(models.FBX_HELPER), "native/build.py was not run")
    def test_assemble(self):
        # two cubes from one FBX node, the second moved, turned over (a mirror) and given another material
        mirror = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1]             # column-major: x mirrored, +3 m in x
        result = models.assemble(self.into, "pair", [
            {"file": fx("cube.fbx"), "node": "Cube"},
            {"file": fx("cube.fbx"), "node": "Cube", "matrix": mirror, "materials": [0]},
            {"file": fx("tetra.ply"), "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1], "materials": [0]}],
            [{"name": "painted", "color": [0.1, 0.2, 0.9, 1], "roughness": 0.3, "texture": fx("stripes.tga"),
              "emissive": [2, 1, 0], "alphaMode": "MASK", "alphaCutoff": 0.4, "doubleSided": True}])
        document, _ = self.model(result)
        self.assertEqual(result["details"]["triangles"], 12 + 12 + 4)
        self.assertEqual([m["name"] for m in document["materials"]], ["painted", "Crate"])
        painted = document["materials"][0]
        self.assertEqual((painted["alphaMode"], painted["alphaCutoff"], painted["doubleSided"]), ("MASK", 0.4, True))
        self.assertEqual(painted["extensions"]["KHR_materials_emissive_strength"]["emissiveStrength"], 2.0)
        self.assertEqual(len(document["images"]), 2)                               # the .tga went in as PNG, plus the cube's wood
        lo, hi = self.bounds(document)
        # node space, scaled from centimetres: the first cube is centred on the origin (its node's offset is not applied)
        for got, want in zip(lo + hi, [-0.5, -0.5, -0.5, 3.5, 2.82, 0.87]):
            self.assertAlmostEqual(got, want, places=4)
        # the mirrored cube still faces outwards: its triangles were turned over
        positions, normals, indices = self._arrays(document, _, 0)
        centre = positions.mean(axis=0)
        for a, b, c in indices.reshape(-1, 3)[:12]:
            face = numpy.cross(positions[b] - positions[a], positions[c] - positions[a])
            if abs(positions[a][0] - 3) <= 0.5001 and positions[a][1] < 1:         # a corner of the mirrored cube
                self.assertGreater(numpy.dot(face, normals[a]), 0)
        with self.assertRaises(models.ModelError):
            models.assemble(self.into, "x", [{"file": fx("pyramid.glb")}])

    def _arrays(self, document, blob, primitive):
        p = document["meshes"][0]["primitives"][primitive]

        def read(index, dtype, width):
            accessor = document["accessors"][index]
            view = document["bufferViews"][accessor["bufferView"]]
            return numpy.frombuffer(blob, dtype=dtype, count=accessor["count"] * width, offset=view["byteOffset"]).reshape(-1, width)
        indices = document["accessors"][p["indices"]]
        return (read(p["attributes"]["POSITION"], "<f4", 3), read(p["attributes"]["NORMAL"], "<f4", 3),
                read(p["indices"], "<u2" if indices["componentType"] == 5123 else "<u4", 1).ravel())

    def test_not_a_model(self):
        self.assertFalse(models.probe(fx("checker.png"), "fbx")["ok"])
        self.assertFalse(models.probe(fx("beep.wav"), "ply")["ok"])
        with self.assertRaises(models.ModelError):
            models.convert(fx("checker.png"), "obj", self.into, "x")


def trs(node):
    """A glTF node's local matrix."""
    t, r, s = node.get("translation", [0, 0, 0]), node.get("rotation", [0, 0, 0, 1]), node.get("scale", [1, 1, 1])
    x, y, z, w = r
    m = numpy.identity(4)
    m[:3, :3] = numpy.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                             [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                             [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) @ numpy.diag(s)
    m[:3, 3] = t
    return m


@unittest.skipUnless(os.path.exists(models.FBX_HELPER), "native/build.py was not run")
class Characters(Base):
    """fixture/worm.fbx: a 1.5 m column skinned to Base > Mid > Tip, takes Wave and Bend; worm_nod.fbx: take Nod, no mesh."""

    def read(self, name):
        document, buffers, _ = glb.read(self.out(name))
        blob = buffers[0]

        def array(index):
            accessor = document["accessors"][index]
            view = document["bufferViews"][accessor["bufferView"]]
            width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[accessor["type"]]
            dtype = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[accessor["componentType"]]
            return numpy.frombuffer(blob, dtype=dtype, count=accessor["count"] * width, offset=view["byteOffset"]).reshape(-1, width)
        return document, array

    def world(self, document, pose=None):
        """World matrix per node, with `pose` = {node index: {"rotation": [...]...}} replacing rest values."""
        nodes = document["nodes"]
        parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
        out = {}

        def solve(i):
            if i not in out:
                local = trs(dict(nodes[i], **(pose or {}).get(i, {})))
                out[i] = solve(parent[i]) @ local if i in parent else local
            return out[i]
        return [solve(i) for i in range(len(nodes))]

    def skinned(self, document, array, pose=None):
        primitive = document["meshes"][0]["primitives"][0]["attributes"]
        skin = document["skins"][0]
        positions, joints, weights = array(primitive["POSITION"]), array(primitive["JOINTS_0"]), array(primitive["WEIGHTS_0"])
        inverse = array(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
        world = self.world(document, pose)
        matrices = numpy.array([world[node] @ inverse[j] for j, node in enumerate(skin["joints"])])
        homogeneous = numpy.concatenate([positions, numpy.ones((len(positions), 1))], axis=1)
        out = numpy.zeros((len(positions), 3))
        for k in range(4):
            out += weights[:, k:k + 1] * numpy.einsum("nij,nj->ni", matrices[joints[:, k]], homogeneous)[:, :3]
        return positions, out, weights

    def test_skeleton_skin_and_clips(self):
        result = models.convert(fx("worm.fbx"), "fbx", self.into, "worm")
        self.assertEqual(result["assets"], [{"path": "worm.glb", "type": "model", "main": True}])
        details = result["details"]
        self.assertEqual((details["skins"], details["joints"], details["triangles"]), (1, 4, 52))
        self.assertEqual([(c["name"], c["seconds"]) for c in details["clips"]], [("Bend", 0.5), ("Wave", 1.0)])
        document, array = self.read("worm.glb")
        self.assertEqual(glb.check(document)[0], [])
        names = [n.get("name") for n in document["nodes"]]
        self.assertEqual(names, ["Rig", "Base", "Mid", "Tip", "worm"])
        self.assertEqual(document["nodes"][4], {"name": "worm", "mesh": 0, "skin": 0})
        positions, posed, weights = self.skinned(document, array)
        # metres, +Y up: the column stands 1.5 m tall on the ground, 0.2 m wide
        self.assertTrue(numpy.allclose(positions.min(axis=0), [-0.1, 0, -0.1], atol=1e-4))
        self.assertTrue(numpy.allclose(positions.max(axis=0), [0.1, 1.5, 0.1], atol=1e-4))
        # the rest pose through the skin gives the bind positions back: joints, inverse binds and weights agree
        self.assertTrue(numpy.allclose(positions, posed, atol=1e-4), numpy.abs(positions - posed).max())
        self.assertTrue(numpy.allclose(weights.sum(axis=1), 1, atol=1e-5))
        self.assertGreater(int((numpy.count_nonzero(weights > 0, axis=1) == 2).sum()), 8)       # blended rings

    def test_a_clip_bends_the_mesh(self):
        models.convert(fx("worm.fbx"), "fbx", self.into, "worm")
        document, array = self.read("worm.glb")
        bend = next(a for a in document["animations"] if a["name"] == "Bend")
        pose = {}
        for channel in bend["channels"]:
            sampler = bend["samplers"][channel["sampler"]]
            times, values = array(sampler["input"]).ravel(), array(sampler["output"])
            self.assertAlmostEqual(float(times[0]), 0.0, places=4)
            self.assertLessEqual(float(times[-1]), 0.5 + 1e-3)
            pose.setdefault(channel["target"]["node"], {})[channel["target"]["path"]] = [float(v) for v in values[-1]]
        mid, tip = document["nodes"].index(next(n for n in document["nodes"] if n.get("name") == "Mid")), 3
        angle = 2 * numpy.degrees(numpy.arccos(min(1.0, abs(pose[mid]["rotation"][3]))))
        self.assertAlmostEqual(angle, 45, delta=0.5)                               # the last key of Bend: Mid turned 45 degrees
        positions, posed, _ = self.skinned(document, array, pose)
        top = positions[:, 1] > 1.49
        self.assertGreater(numpy.linalg.norm(posed[top].mean(axis=0) - positions[top].mean(axis=0)), 0.5)   # the tip moved
        bottom = positions[:, 1] < 0.01
        self.assertTrue(numpy.allclose(posed[bottom], positions[bottom], atol=1e-4))                       # the base did not
        lengths = numpy.linalg.norm(posed[top] - posed[top].mean(axis=0), axis=1)
        self.assertTrue(numpy.allclose(lengths, numpy.linalg.norm(positions[top] - positions[top].mean(axis=0), axis=1), atol=1e-3))

    def test_clips_from_other_files(self):
        # an animation-only FBX imported alone: skeleton + clip, no mesh
        alone = models.convert(fx("worm_nod.fbx"), "fbx", self.into, "worm_nod")
        self.assertEqual(alone["assets"], [{"path": "worm_nod.clips.glb", "type": "other", "main": True}])
        self.assertTrue(any("animation only" in w for w in alone["warnings"]))
        self.assertEqual([c["name"] for c in alone["details"]["clips"]], ["Nod"])
        # merged into the character by bone name: from the FBX, and from the .clips.glb made above
        for source in (fx("worm_nod.fbx"), self.out("worm_nod.clips.glb"), "worm_nod.fbx"):
            result = models.convert(fx("worm.fbx"), "fbx", self.into, "worm", {"clips": [source]})
            self.assertEqual([c["name"] for c in result["details"]["clips"]], ["Bend", "Wave", "Nod"], source)
            document, array = self.read("worm.glb")
            nod = document["animations"][2]
            self.assertEqual({document["nodes"][c["target"]["node"]]["name"] for c in nod["channels"]}, {"Tip"})
        missing = models.convert(fx("worm.fbx"), "fbx", self.into, "worm", {"clips": ["nothing.fbx"]})
        self.assertTrue(any("was not found" in w for w in missing["warnings"]))

    def test_parts_of_other_files_join_the_skeleton(self):
        # a character sold in parts: every part is a skinned FBX on the same skeleton
        result = models.convert(fx("worm.fbx"), "fbx", self.into, "two", {"parts": [fx("worm.fbx")]})
        self.assertEqual((result["details"]["triangles"], result["details"]["joints"], result["details"]["skins"]), (104, 4, 1))
        document, array = self.read("two.glb")
        self.assertEqual(len(document["materials"]), 1)                    # the same material by name: once
        positions, posed, _ = self.skinned(document, array)
        self.assertTrue(numpy.allclose(positions, posed, atol=1e-4))
        # the skeleton may come from a file without a mesh (worm_nod.fbx), the mesh from a part
        result = models.convert(fx("worm_nod.fbx"), "fbx", self.into, "built", {"parts": [fx("worm.fbx")]})
        self.assertEqual(result["assets"][0], {"path": "built.glb", "type": "model", "main": True})
        self.assertEqual((result["details"]["triangles"], result["details"]["joints"]), (52, 4))
        document, array = self.read("built.glb")
        positions, posed, _ = self.skinned(document, array)
        self.assertTrue(numpy.allclose(positions, posed, atol=1e-4))

    def test_a_rigid_attachment_rides_its_bone(self):
        # a cube put on top of the worm, hanging on its last bone: it must follow that bone, rigidly
        on_top = [0.2, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, 0.2, 0, 0, 1.6, 0, 1]             # 0.2 m cube centred 1.6 m up
        result = models.convert(fx("worm.fbx"), "fbx", self.into, "hat", {"attachments": [
            {"file": fx("cube.fbx"), "node": "Cube", "matrix": on_top, "bones": ["Tip", "Mid"], "materials": [{"name": "Hat", "color": [0, 0, 1, 1]}]},
            {"file": fx("cube.fbx"), "node": "Cube", "matrix": on_top, "bones": ["NoSuchBone"]}]})
        self.assertEqual(result["details"]["triangles"], 52 + 12 + 12)
        self.assertTrue(any("bound to the root" in w for w in result["warnings"]))
        document, array = self.read("hat.glb")
        self.assertEqual([m["name"] for m in document["materials"]], ["Skin", "Hat", "Crate"])
        tip = [n.get("name") for n in document["nodes"]].index("Tip")
        hat = next(p for p in document["meshes"][0]["primitives"] if document["materials"][p["material"]]["name"] == "Hat")["attributes"]
        positions, joints, weights = array(hat["POSITION"]), array(hat["JOINTS_0"]), array(hat["WEIGHTS_0"])
        self.assertTrue((joints[:, 0] == document["skins"][0]["joints"].index(tip)).all() and (weights[:, 0] == 1).all())
        self.assertTrue(numpy.allclose(positions.min(axis=0), [-0.1, 1.5, -0.1], atol=1e-4) and numpy.allclose(positions.max(axis=0), [0.1, 1.7, 0.1], atol=1e-4))

    def test_skeleton_options(self):
        # fold the tip onto the bone below it; joints by depth then name; clips renamed
        result = models.convert(fx("worm.fbx"), "fbx", self.into, "folded",
                                {"foldBones": ["ti?"], "jointOrder": "name", "clips": [fx("worm_nod.fbx")],
                                 "clipRename": [["^W", "w"], ["e$", "ing"]]})
        document, array = self.read("folded.glb")
        self.assertEqual([n.get("name") for n in document["nodes"]], ["Rig", "Base", "Mid", "folded"])
        self.assertEqual(result["details"]["joints"], 3)
        self.assertEqual([c["name"] for c in result["details"]["clips"]], ["Bend", "waving"])        # Nod moved only the folded bone
        positions, posed, weights = self.skinned(document, array)
        self.assertTrue(numpy.allclose(positions, posed, atol=1e-4))            # what hung on Tip hangs on Mid: still the bind pose
        self.assertTrue(numpy.allclose(weights.sum(axis=1), 1, atol=1e-5))
        # a helper bone nothing hangs on is left out; one that carries vertices stays, with a warning
        dropped = models.convert(fx("worm_nod.fbx"), "fbx", self.into, "nohelper", {"dropBones": ["tip"]})
        self.assertEqual(dropped["details"]["joints"], 3)
        kept = models.convert(fx("worm.fbx"), "fbx", self.into, "kept", {"dropBones": ["tip"]})
        self.assertEqual(kept["details"]["joints"], 4)
        self.assertTrue(any("kept because" in w for w in kept["warnings"]))

    def test_options(self):
        static = models.convert(fx("worm.fbx"), "fbx", self.into, "still", {"static": True})
        self.assertEqual((static["details"]["skins"], static["details"]["animations"]), (0, 0))
        self.assertTrue(any("skinned" in w for w in static["warnings"]))
        with self.assertRaises(models.ModelError) as error:
            models.convert(fx("worm.fbx"), "fbx", self.into, "x", {"meshes": ["Nobody*"]})
        self.assertIn("Worm", str(error.exception))
        painted = models.convert(fx("worm.fbx"), "fbx", self.into, "painted",
                                 {"meshes": ["wor?"], "materials": {"Skin": {"color": [0, 1, 0, 1], "texture": fx("checker.png")}}})
        document, _ = self.read("painted.glb")
        self.assertEqual(document["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"], [0, 1, 0, 1])
        self.assertEqual(len(document["images"]), 1)


class Textures(Base):
    def test_readable_files_are_kept_byte_for_byte(self):
        for name, ext in (("checker.png", "png"), ("photo.jpg", "jpg")):
            result = textures.convert(fx(name), self.into, "t")
            self.assertEqual(result["assets"], [{"path": "t." + ext, "type": "texture", "main": True}])
            with open(self.out("t." + ext), "rb") as a, open(fx(name), "rb") as b:
                self.assertEqual(a.read(), b.read())
            self.assertEqual(result["warnings"], [])

    def test_others_become_png(self):
        for name, mode in (("stripes.tga", "RGBA"), ("dots.bmp", "RGB"), ("rings.webp", "RGB"), ("ramp.tif", "L"), ("blink.gif", "RGB")):
            stem = name.split(".")[0]
            self.assertTrue(textures.probe(fx(name))["ok"], name)
            result = textures.convert(fx(name), self.into, stem)
            self.assertEqual(result["assets"][0]["path"], stem + ".png")
            with Image.open(self.out(stem + ".png")) as picture, Image.open(fx(name)) as source:
                self.assertEqual(picture.format, "PNG")
                self.assertEqual(picture.size, source.size)
                self.assertEqual(picture.mode, mode, name)
        with Image.open(self.out("stripes.png")) as picture:
            self.assertEqual(picture.getpixel((0, 0)), (255, 80, 0, 255))
            self.assertEqual(picture.getpixel((2, 0))[3], 0)               # alpha kept
        with Image.open(self.out("ramp.png")) as picture:
            self.assertEqual((picture.getpixel((0, 0)), picture.getpixel((63, 0))), (0, 255))   # 16 bits scaled to 8

    def test_options(self):
        result = textures.convert(fx("wide.png"), self.into, "wide")
        self.assertTrue(any("resamples" in w for w in result["warnings"]))
        result = textures.convert(fx("wide.png"), self.into, "small", {"maxSize": 512})
        with Image.open(self.out("small.png")) as picture:
            self.assertEqual(picture.size, (512, 2))
        result = textures.convert(fx("stripes.tga"), self.into, "j", {"format": "jpg"})
        self.assertEqual(result["assets"][0]["path"], "j.jpg")
        self.assertTrue(any("alpha" in w for w in result["warnings"]))
        textures.convert(fx("wood.png"), self.into, "swatches", {"minSize": 100})      # 16 px -> 112 px, no smoothing
        with Image.open(self.out("swatches.png")) as a, Image.open(fx("wood.png")) as b:
            self.assertEqual(a.size, (112, 112))
            self.assertEqual(a.getpixel((6, 6)), b.convert(a.mode).getpixel((0, 0)))
            self.assertEqual(a.getpixel((7, 0)), b.convert(a.mode).getpixel((1, 0)))
        textures.convert(fx("checker.png"), self.into, "flipped", {"flipY": True})
        with Image.open(self.out("flipped.png")) as a, Image.open(fx("checker.png")) as b:
            self.assertEqual(a.getpixel((0, 0)), b.convert("RGB").getpixel((0, 31)))

    def test_not_a_picture(self):
        self.assertFalse(textures.probe(fx("beep.wav"))["ok"])
        with self.assertRaises(textures.TextureError):
            textures.convert(fx("beep.wav"), self.into, "x")


class TextureSets(Base):
    """A material as one picture per map (Poly Haven, ambientCG, a folder of name-suffixed maps) -> one scene material."""

    def maps(self, names_values):
        made = []
        for name, value in names_values:
            path = self.out(name)
            Image.new("RGB" if isinstance(value, tuple) else "L", (8, 4), value).save(path)
            made.append(path)
        return made

    def test_classify_by_name(self):
        for name, kind in (("brick_wall_001_diff_1k.jpg", "color"), ("brick_wall_001_nor_gl_1k.jpg", "normal"), ("brick_wall_001_nor_dx_1k.png", "normaldx"),
                           ("brick_wall_001_arm_1k.jpg", "arm"), ("Bricks001_1K-JPG_Color.jpg", "color"), ("Bricks001_1K-JPG_NormalDX.jpg", "normaldx"),
                           ("Bricks001_1K-JPG_AmbientOcclusion.jpg", "ao"), ("Bricks001_1K-JPG_Metalness.png", "metal"), ("wood_albedo.png", "color"),
                           ("wood_roughness.png", "roughness"), ("Bricks001_1K-JPG_Displacement.jpg", "other"), ("readme.txt", None), ("photo.jpg", None)):
            self.assertEqual(texture_sets.classify(name)[0], kind, name)
        self.assertEqual(texture_sets.classify("brick_wall_001_diff_1k.jpg")[1], texture_sets.classify("brick_wall_001_nor_gl_1k.jpg")[1])

    def test_separate_maps_pack_into_orm_in_the_engines_order(self):
        color, normal, rough, ao, metal, other = self.maps([("wood_Color.png", (200, 100, 50)), ("wood_NormalDX.png", (128, 60, 255)),
                                                          ("wood_Roughness.png", 170), ("wood_AmbientOcclusion.png", 90), ("wood_Metalness.png", 20),
                                                          ("stone_Roughness.png", 1)])
        warnings = []
        assets = texture_sets.build(color, [normal, rough, ao, metal, other], self.into, "wood", "Assets/pack/wood", "wood.png", warnings)
        self.assertEqual([a["path"] for a in assets], ["wood.material.json", "wood.normal.png", "wood.orm.png"])
        self.assertTrue(assets[0]["main"])
        with open(self.out("wood.material.json")) as f:
            material = json.load(f)
        self.assertEqual(material, {"name": "wood", "color": [1.0, 1.0, 1.0, 1.0], "texture": "Assets/pack/wood/wood.png",
                                    "roughness": 1.0, "metallic": 0.0, "normalTexture": "Assets/pack/wood/wood.normal.png",
                                    "ormTexture": "Assets/pack/wood/wood.orm.png"})
        self.assertEqual(Image.open(self.out("wood.orm.png")).getpixel((0, 0)), (90, 170, 20))        # R occlusion, G roughness, B metal
        self.assertEqual(Image.open(self.out("wood.normal.png")).getpixel((0, 0)), (128, 195, 255))   # DirectX: green flipped
        self.assertTrue(any("DirectX" in w for w in warnings))

    def test_arm_is_taken_as_it_is_and_a_lone_roughness_gets_white_ao_and_no_metal(self):
        color, arm, normal = self.maps([("brick_diff_1k.jpg", (90, 40, 30)), ("brick_arm_1k.png", (250, 140, 5)), ("brick_nor_gl_1k.png", (128, 128, 255))])
        texture_sets.build(color, [arm, normal], self.into, "brick", "", "brick.jpg", [])
        self.assertEqual(Image.open(self.out("brick.orm.png")).getpixel((0, 0)), (250, 140, 5))
        self.assertEqual(Image.open(self.out("brick.normal.png")).getpixel((0, 0)), (128, 128, 255))   # OpenGL: as it is
        color, rough = self.maps([("tile_albedo.png", (10, 10, 10)), ("tile_rough.png", 77)])
        texture_sets.build(color, [rough], self.into, "tile", "", "tile.png", [])
        self.assertEqual(Image.open(self.out("tile.orm.png")).getpixel((0, 0)), (255, 77, 0))

    def test_no_maps_no_material_and_the_importer_keeps_the_texture_main(self):
        color, = self.maps([("plain_color.png", (1, 2, 3))])
        self.assertEqual(texture_sets.build(color, [], self.into, "plain", "", "plain.png", []), [])


class Sounds(Base):
    def test_native_formats_are_kept(self):
        for name in ("beep.wav", "sweep.flac", "tick.mp3"):
            probe = sounds.probe(fx(name))
            self.assertTrue(probe["ok"], name)
            self.assertGreater(probe["details"]["seconds"], 0.1)
            result = sounds.convert(fx(name), self.into, "s")
            self.assertEqual(result["assets"][0]["path"], "s." + name.split(".")[1])
            with open(self.out(result["assets"][0]["path"]), "rb") as a, open(fx(name), "rb") as b:
                self.assertEqual(a.read(), b.read())

    def test_ogg_vorbis_is_kept(self):
        result = sounds.convert(fx("chirp.ogg"), self.into, "c")
        self.assertEqual(result["assets"][0]["path"], "c.ogg")
        with open(self.out("c.ogg"), "rb") as a, open(fx("chirp.ogg"), "rb") as b:
            self.assertEqual(a.read(), b.read())

    def test_ogg_with_oggToWav_and_aiff_become_wav(self):
        for name, channels in (("chirp.ogg", 2), ("tone.aiff", 1)):
            result = sounds.convert(fx(name), self.into, name.split(".")[0], {"oggToWav": True})
            self.assertEqual(result["assets"][0]["path"], name.split(".")[0] + ".wav")
            self.assertTrue(any("decoded to 16-bit WAV" in w for w in result["warnings"]))
            info, source = soundfile.info(self.out(result["assets"][0]["path"])), soundfile.info(fx(name))
            self.assertEqual((info.format, info.subtype, info.channels, info.samplerate), ("WAV", "PCM_16", channels, 22050))
            self.assertEqual(info.frames, source.frames)

    def test_mono_and_normalize(self):
        sounds.convert(fx("chirp.ogg"), self.into, "m", {"mono": True, "normalize": True})
        data, rate = soundfile.read(self.out("m.wav"))
        self.assertEqual(data.ndim, 1)
        self.assertAlmostEqual(float(abs(data).max()), 10 ** (-1 / 20.0), places=2)

    def test_not_a_sound(self):
        self.assertFalse(sounds.probe(fx("checker.png"))["ok"])
        with self.assertRaises(sounds.SoundError):
            sounds.convert(fx("checker.png"), self.into, "x")


class Materials(Base):
    def test_mtl(self):
        result = materials.convert_mtl(fx("quad.mtl"), self.into, "quad", "Assets/art/models",
                                       lambda name: "Assets/art/models/wood.png" if name == "wood.png" else None)
        self.assertEqual(result["assets"], [{"path": "quad.material.json", "type": "material", "main": True}])
        with open(self.out("quad.material.json")) as f:
            material = json.load(f)
        self.assertEqual(material["name"], "wood")
        self.assertEqual(material["texture"], "Assets/art/models/wood.png")
        self.assertEqual(material["color"], [1.0, 1.0, 1.0, 1.0])
        self.assertAlmostEqual(material["roughness"], (2 / 22.0) ** 0.5, places=3)
        self.assertTrue(any("bump map" in w and "specular colour" in w for w in result["warnings"]))

    def test_mtl_colour_is_linear_and_texture_may_be_missing(self):
        result = materials.convert_mtl(fx("quad.mtl"), self.into, "q", "Assets/x", lambda name: None)
        with open(self.out("q.material.json")) as f:
            material = json.load(f)
        self.assertNotIn("texture", material)
        self.assertAlmostEqual(material["color"][0], materials.srgb_to_linear(0.8), places=4)
        self.assertTrue(any("left out" in w for w in result["warnings"]))


class Jobs(Base):
    def test_quick_work_answers_in_place(self):
        self.assertEqual(jobs.Jobs().run(lambda job: {"ok": 1}), {"ok": 1})
        with self.assertRaises(jobs.JobError) as error:
            jobs.Jobs().run(lambda job: 1 / 0)
        self.assertEqual(error.exception.code, "plugin-error")

    def test_slow_work_is_polled_and_cancelled(self):
        running = jobs.Jobs()

        def slow(job):
            for i in range(50):
                job.progress(i, 50, "step")
                time.sleep(0.02)
            return {"done": True}
        started = running.run(slow, quick=0.05)
        self.assertTrue(started["pending"])
        self.assertEqual(running.poll(started["job"])["done"], False)
        while True:
            state = running.poll(started["job"])
            if state["done"]:
                break
            self.assertEqual(state["progress"]["total"], 50)
            time.sleep(0.05)
        self.assertEqual(state["result"], {"done": True})
        with self.assertRaises(jobs.JobError):
            running.poll(started["job"])                           # dropped after its first done

        half = self.out("half.bin")

        def writes(job):
            with open(job.wrote(half), "wb") as f:
                f.write(b"x")
            while True:
                job.progress(0, 1)
                time.sleep(0.01)
        started = running.run(writes, quick=0.05)
        running.cancel(started["job"])
        time.sleep(0.1)
        with self.assertRaises(jobs.JobError) as error:
            running.poll(started["job"])
        self.assertEqual(error.exception.code, "cancelled")
        self.assertFalse(os.path.exists(half))


if __name__ == "__main__":
    unittest.main(verbosity=1)
