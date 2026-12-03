#!/usr/bin/env python3
"""Tests of the folder source as plain functions (no bus): python3 tests/test_folder_source.py
Run with the library's environment to cover thumbnails: $(agpu cache <part>)/python/bin/python tests/test_folder_source.py"""
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.join(HERE, "..", "Editor", "folder-source")
sys.path.insert(0, PLUGIN)
import folder_source                                            # noqa: E402
from folder_source import FolderSources, SourceError            # noqa: E402

FIXTURE = os.path.join(PLUGIN, "fixture")


class FolderSourceTest(unittest.TestCase):
    def setUp(self):
        self.sources = FolderSources()
        self.tmp = tempfile.mkdtemp(prefix="agpu-folder-test-")
        self.opened = self.sources.open(location=FIXTURE, kind="folder", options={}, cache=self.tmp)
        self.handle = self.opened["handle"]

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_open(self):
        self.assertEqual(self.opened["title"], "fixture")
        self.assertEqual(self.opened["counts"]["items"], 10)        # the hidden folder is not counted
        self.assertEqual(self.opened["counts"]["byType"],
                         {"model": 3, "material": 1, "other": 1, "texture": 3, "sound": 1, "text": 1})
        self.assertTrue(self.opened["revision"])
        with self.assertRaises(SourceError) as error:
            self.sources.open(location=os.path.join(FIXTURE, "nope"))
        self.assertEqual(error.exception.code, "unavailable")

    def test_browse(self):
        root = self.sources.list(handle=self.handle, path="")
        self.assertEqual([f["path"] for f in root["folders"]], ["models", "sounds", "textures"])
        self.assertEqual([i["id"] for i in root["items"]], ["readme.txt"])
        models = self.sources.list(handle=self.handle, path="models")
        self.assertEqual([i["id"] for i in models["items"]],
                         ["models/quad.mtl", "models/quad.obj", "models/sign.glb", "models/triangle.bin", "models/triangle.gltf"])
        triangle = models["items"][4]
        self.assertEqual((triangle["name"], triangle["path"], triangle["type"], triangle["format"]),
                         ("triangle", "models", "model", "gltf"))
        self.assertEqual(models["folders"], [{"path": "models/textures", "name": "textures", "count": 1}])
        only = self.sources.list(handle=self.handle, path="models", types=["model"])
        self.assertEqual([i["format"] for i in only["items"]], ["obj", "glb", "gltf"])

    def test_search_and_paging(self):
        found = self.sources.list(handle=self.handle, path="", query="WOOD")
        self.assertEqual([i["id"] for i in found["items"]], ["models/textures/wood.png"])
        self.assertEqual(found["folders"], [])
        every, cursor = [], None
        while True:
            page = self.sources.list(handle=self.handle, path="", query=".", limit=4, cursor=cursor)
            every += [i["id"] for i in page["items"]]
            cursor = page.get("next")
            if not cursor:
                break
        self.assertEqual(len(every), 10)
        self.assertEqual(len(set(every)), 10)
        textures = self.sources.list(handle=self.handle, path="", query="e", types=["texture"])
        self.assertEqual({i["type"] for i in textures["items"]}, {"texture"})

    def test_describe_dependencies(self):
        gltf = self.sources.describe(handle=self.handle, id="models/triangle.gltf")
        self.assertEqual(gltf["dependsOn"], ["models/triangle.bin", "models/textures/wood.png"])
        self.assertEqual([f["name"] for f in gltf["files"]], ["triangle.gltf", "triangle.bin", "wood.png"])
        # a .glb may name external images too: they are dependencies and travel as sidecars
        glb = self.sources.describe(handle=self.handle, id="models/sign.glb")
        self.assertEqual(glb["dependsOn"], ["models/textures/wood.png"])
        obj = self.sources.describe(handle=self.handle, id="models/quad.obj")
        self.assertEqual(obj["dependsOn"], ["models/quad.mtl", "models/textures/wood.png"])
        self.assertEqual(self.sources.describe(handle=self.handle, id="sounds/beep.wav")["dependsOn"], [])
        with self.assertRaises(SourceError) as error:
            self.sources.describe(handle=self.handle, id="models/nothing.glb")
        self.assertEqual(error.exception.code, "not-found")

    def test_fetch(self):
        into = os.path.join(self.tmp, "raw")
        os.makedirs(into)
        result = self.sources.fetch(handle=self.handle, ids=["models/triangle.gltf", "sounds/beep.wav"], into=into)
        self.assertEqual([(f["id"], f["path"], f["format"], f["role"]) for f in result["files"]], [
            ("models/triangle.gltf", "models/triangle.gltf", "gltf", "main"),
            ("models/triangle.gltf", "models/triangle.bin", "bin", "sidecar"),
            ("models/triangle.gltf", "models/textures/wood.png", "png", "sidecar"),
            ("sounds/beep.wav", "sounds/beep.wav", "wav", "main")])
        for f in result["files"]:
            source = os.path.join(FIXTURE, f["path"])
            with open(os.path.join(into, f["path"]), "rb") as a, open(source, "rb") as b:
                self.assertEqual(a.read(), b.read())
        self.assertFalse(os.path.exists(os.path.join(into, "readme.txt")))      # only what was asked for

    def test_a_texture_sets_maps_travel_with_its_colour_map(self):
        folder = os.path.join(self.tmp, "set")
        os.makedirs(os.path.join(folder, "wall"))
        for name in ("brick_diff_1k.jpg", "brick_nor_gl_1k.jpg", "brick_rough_1k.jpg", "brick_arm_1k.jpg", "brick_disp_1k.png", "stone_rough_1k.jpg",
                     "readme.txt"):
            with open(os.path.join(folder, "wall", name), "wb") as f:
                f.write(b"x")
        handle = self.sources.open(location=folder, kind="folder", options={}, cache=os.path.join(self.tmp, "cache2"))["handle"]
        into = os.path.join(self.tmp, "raw2")
        os.makedirs(into)
        files = self.sources.fetch(handle=handle, ids=["wall/brick_diff_1k.jpg", "wall/brick_rough_1k.jpg"], into=into)["files"]
        self.assertEqual([(f["id"], f["path"], f["role"]) for f in files], [
            ("wall/brick_diff_1k.jpg", "wall/brick_diff_1k.jpg", "main"),
            ("wall/brick_diff_1k.jpg", "wall/brick_arm_1k.jpg", "sidecar"),
            ("wall/brick_diff_1k.jpg", "wall/brick_nor_gl_1k.jpg", "sidecar"),
            ("wall/brick_diff_1k.jpg", "wall/brick_rough_1k.jpg", "sidecar"),
            ("wall/brick_rough_1k.jpg", "wall/brick_rough_1k.jpg", "main")])          # a map by itself brings nothing
        self.assertEqual(self.sources.describe(handle=handle, id="wall/brick_diff_1k.jpg")["dependsOn"], [])

    def test_nothing_leaves_the_folder(self):
        for bad in ("../../etc/passwd", "/etc/passwd", "models/../../x"):
            with self.assertRaises(SourceError):
                self.sources.describe(handle=self.handle, id=bad)
            with self.assertRaises(SourceError):
                self.sources.fetch(handle=self.handle, ids=[bad], into=self.tmp)
        with self.assertRaises(SourceError):
            self.sources.list(handle=self.handle, path="..")
        with self.assertRaises(SourceError) as error:
            self.sources.describe(handle=self.handle, id=".hidden/../../../etc/hosts")
        self.assertEqual(error.exception.code, "bad-params")

    def test_handles(self):
        self.assertEqual(self.sources.close(handle=self.handle), {})
        with self.assertRaises(SourceError) as error:
            self.sources.list(handle=self.handle, path="")
        self.assertEqual(error.exception.code, "not-found")
        # a hot reload keeps open handles
        again = FolderSources()
        handle = self.sources.open(location=FIXTURE)["handle"]
        again.restore(self.sources.save())
        self.assertEqual(len(again.list(handle=handle, path="textures")["items"]), 2)

    def test_not_recursive(self):
        flat = self.sources.open(location=FIXTURE, options={"recursive": False})
        self.assertEqual(flat["counts"]["items"], 1)
        self.assertEqual(self.sources.list(handle=flat["handle"], path="")["folders"], [])

    @unittest.skipIf(folder_source.Image is None, "Pillow is not installed (run with $(agpu cache <part>)/python/bin/python)")
    def test_thumbnail(self):
        thumbs = os.path.join(self.tmp, "thumbs")
        result = self.sources.thumbnail(handle=self.handle, id="textures/gradient.png", size=32, into=thumbs)
        with folder_source.Image.open(result["path"]) as picture:
            self.assertEqual(picture.size, (32, 8))
        self.assertTrue(result["path"].startswith(thumbs))
        self.assertEqual(self.sources.thumbnail(handle=self.handle, id="textures/gradient.png", size=32, into=thumbs), result)
        self.assertEqual(self.sources.thumbnail(handle=self.handle, id="sounds/beep.wav", size=32, into=thumbs), {"path": None})
        described = self.sources.describe(handle=self.handle, id="textures/gradient.png")
        self.assertEqual(described["metadata"]["pixels"], "64 x 16")


if __name__ == "__main__":
    unittest.main(verbosity=1)
