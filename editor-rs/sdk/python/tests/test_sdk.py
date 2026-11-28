#!/usr/bin/env python3
"""Tests of the Python SDK without a host: `python3 sdk/python/tests/test_sdk.py` (standard library only, 1 s).

- every v0.1 UI builder gives the node the contract's table says;
- every editor wrapper sends the method and params of the contract (a recording transport plays the editor);
- an asset source and an importer written with `agpu.assets` keep the contract when called as the registry calls
  them (handles, listing, paging, query, types, describe, fetch, thumbnails, jobs, cancel, errors);
- every ```python block of README.md runs (blocks that define a plugin are loaded as one; a block followed by a
  `<!-- test: ... -->` comment is also exercised as that comment says).
"""
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import agpu                                         # noqa: E402
from agpu import assets, ui                         # noqa: E402


class Recorder:
    """Plays the editor: records every request, answers from `answers` (method -> result or callable)."""

    def __init__(self, answers=None):
        self.sent, self.answers = [], answers or {}

    def request(self, method, params):
        self.sent.append((method, params))
        answer = self.answers.get(method, {})
        if isinstance(answer, Exception):
            raise answer
        return answer(params) if callable(answer) else answer

    def notify(self, method, params):
        self.sent.append((method, params))


def connected(id="t", manifest=None, answers=None, project=None):
    plugin = agpu.Plugin(id, manifest or {}, None, project)
    plugin._bind(Recorder(answers))
    return plugin, plugin._transport


class Builders(unittest.TestCase):
    def test_v01_nodes(self):
        self.assertEqual(ui.badge("GPU", "green"), {"t": "badge", "text": "GPU", "color": "green"})
        self.assertEqual(ui.vector("p", (1, 2, 3), label="Position", step=0.1),
                         {"t": "vector", "id": "p", "label": "Position", "value": [1, 2, 3], "step": 0.1})
        self.assertEqual(ui.color("c", [1, 0.5, 0], label="Tint"), {"t": "color", "id": "c", "label": "Tint", "value": [1, 0.5, 0]})
        self.assertEqual(ui.value("Runs", "GPU", style="live", badge="x"),
                         {"t": "value", "label": "Runs", "text": "GPU", "style": "live", "badge": "x"})
        self.assertEqual(ui.spacer(), {"t": "spacer"})
        picker = ui.picker("add", "Add component", ["Spinner", ui.option("Bouncer", "Bouncer", detail="Motion", badge="GPU", color="green")], search=True)
        self.assertEqual(picker["options"], ["Spinner", {"value": "Bouncer", "text": "Bouncer", "detail": "Motion", "badge": "GPU", "color": "green"}])
        self.assertEqual((picker["t"], picker["text"], picker["search"]), ("picker", "Add component", True))

    def test_section_header_and_with_blocks(self):
        with ui.column() as root:
            with ui.section("s", "Spinner", open=False, header=[ui.badge("GPU", "green"), ui.toggle("on", "", True)]):
                ui.number("speed", 3, label="Speed", slider=True, min=0, max=10, integer=True)
        section = root["children"][0]
        self.assertEqual(len(root["children"]), 1)              # the header nodes moved out of the column
        self.assertEqual([n["t"] for n in section["header"]], ["badge", "toggle"])
        self.assertEqual(section["children"][0], {"t": "number", "id": "speed", "label": "Speed", "value": 3, "min": 0, "max": 10, "slider": True, "integer": True})
        self.assertEqual(ui.slider("w", 0.5, 0, 1, width=120), {"t": "slider", "id": "w", "value": 0.5, "min": 0, "max": 1, "width": 120})
        self.assertEqual((section["title"], section["open"]), ("Spinner", False))

    def test_extended_v0_nodes(self):
        self.assertEqual(ui.button("x", "Delete", style="danger")["style"], "danger")
        self.assertEqual(ui.field("f", "", placeholder="Search")["placeholder"], "Search")
        self.assertTrue(ui.toggle("t", "On", False, mixed=True)["mixed"])
        rows = ui.list("l", ["plain", ui.item("Crate", detail="model", badge="GPU", color="green", badges=[ui.badge("new", "blue")])], selected=[0, 1], multi=True)
        self.assertEqual(rows["items"][1], {"text": "Crate", "detail": "model", "badge": "GPU", "color": "green", "badges": [{"text": "new", "color": "blue"}]})
        self.assertEqual((rows["selected"], rows["multi"]), ([0, 1], True))

    def test_handlers_in_headers_and_toggle(self):
        plugin, _ = connected()
        seen = []
        plugin.view("main", lambda: ui.section("s", "S", ui.color("c", [0, 0, 0], on_change=lambda v: seen.append(("c", v))),
                                               header=[ui.button("b", "x", on_click=lambda: seen.append("b"))],
                                               on_toggle=lambda is_open: seen.append(("s", is_open))))
        plugin._handle("plugin.render", {"view": "main"})
        for id, kind, value in (("b", "click", None), ("s", "toggle", False), ("c", "change", [1, 1, 1])):
            plugin._handle("plugin.event", {"view": "main", "id": id, "kind": kind, "value": value})
        self.assertEqual(seen, ["b", ("s", False), ("c", [1, 1, 1])])


class Wrappers(unittest.TestCase):
    def test_scene(self):
        plugin, wire = connected("lib/p", answers={
            "scene.components": {"entity": 3, "components": [{"index": 0, "type": "Spinner"}]},
            "scene.componentTypes": {"types": [{"type": "Spinner"}]},
            "scene.addComponent": {"index": 1}, "scene.createEntity": {"id": 9}, "scene.duplicateEntity": {"id": 10},
            "scene.save": {"saved": True, "path": "/p/scene.json"}, "scene.isDirty": {"dirty": True, "unsavedEdits": 2, "readOnly": False}})
        scene = plugin.editor.scene
        self.assertEqual(scene.components(3), [{"index": 0, "type": "Spinner"}])
        self.assertEqual(scene.component_types(), [{"type": "Spinner"}])
        self.assertEqual(scene.add_component(3, "Bouncer", {"Height": 80}), 1)
        scene.remove_component(3, 1)
        scene.remove_component(3, "Spinner", ordinal=1)
        scene.set_component(3, "Spinner", "Speed", 480)
        scene.set_component(3, 0, values={"Speed": 1, "enabled": False})
        scene.set_component(3, 0, {"Speed": 2})
        scene.move_component(3, 1, 0)
        self.assertEqual(scene.create_entity(name="Crate", mesh="box", position=[0, 1, 0], components=[{"type": "Spinner", "Speed": 90}]), 9)
        scene.delete_entity(9)
        scene.delete_entity([9, 10])
        self.assertEqual(scene.duplicate_entity(3), 10)
        self.assertEqual(scene.save()["saved"], True)
        self.assertEqual(scene.is_dirty()["unsavedEdits"], 2)
        scene.set(3, component="Spinner", field="Speed", value=0, ordinal=1)
        P = "lib/p"
        self.assertEqual(wire.sent, [
            ("scene.components", {"entity": 3, "plugin": P}),
            ("scene.componentTypes", {"plugin": P}),
            ("scene.addComponent", {"entity": 3, "type": "Bouncer", "values": {"Height": 80}, "plugin": P}),
            ("scene.removeComponent", {"entity": 3, "index": 1, "plugin": P}),
            ("scene.removeComponent", {"entity": 3, "type": "Spinner", "ordinal": 1, "plugin": P}),
            ("scene.setComponent", {"entity": 3, "type": "Spinner", "field": "Speed", "value": 480, "plugin": P}),
            ("scene.setComponent", {"entity": 3, "index": 0, "values": {"Speed": 1, "enabled": False}, "plugin": P}),
            ("scene.setComponent", {"entity": 3, "index": 0, "values": {"Speed": 2}, "plugin": P}),
            ("scene.moveComponent", {"entity": 3, "index": 1, "to": 0, "plugin": P}),
            ("scene.createEntity", {"name": "Crate", "mesh": "box", "position": [0, 1, 0], "components": [{"type": "Spinner", "Speed": 90}], "plugin": P}),
            ("scene.deleteEntity", {"entity": 9, "plugin": P}),
            ("scene.deleteEntity", {"entities": [9, 10], "plugin": P}),
            ("scene.duplicateEntity", {"entity": 3, "plugin": P}),
            ("scene.save", {"plugin": P}),
            ("scene.isDirty", {"plugin": P}),
            ("scene.set", {"entity": 3, "component": "Spinner", "field": "Speed", "ordinal": 1, "value": 0, "plugin": P}),
        ])

    def test_assets_commands_topics_errors(self):
        plugin, wire = connected(answers={"assets.list": {"assets": [], "total": 0},
                                          "assets.get": agpu.BusError("not-found", "no asset x")})
        editor = plugin.editor
        self.assertEqual(editor.assets.list(type="model", folder="Assets", query="crate wood", limit=10), {"assets": [], "total": 0})
        with self.assertRaises(agpu.BusError) as raised:
            editor.assets.get("x")
        self.assertEqual((raised.exception.code, raised.exception.message), ("not-found", "no asset x"))
        editor.commands.run("component.set", 2, "Spinner", "Speed", 480)
        editor.commands.run("editor.undo")
        got = []
        editor.subscribe(agpu.SCENE_SAVED, lambda data: got.append(data))
        editor.subscribe(agpu.ASSETS_CHANGED, lambda data: got.append(data["total"]))
        plugin._handle("plugin.notify", {"topic": "scene.saved", "data": {"path": "/p/scene.json"}})
        plugin._handle("plugin.notify", {"topic": "assets.changed", "data": {"changes": [], "total": 0}})
        self.assertEqual(got, [{"path": "/p/scene.json"}, 0])
        self.assertEqual([s for s in wire.sent if s[0] != "assets.get"], [
            ("assets.list", {"type": "model", "folder": "Assets", "query": "crate wood", "limit": 10, "plugin": "t"}),
            ("commands.run", {"command": "component.set 2 Spinner Speed 480", "plugin": "t"}),
            ("commands.run", {"command": "editor.undo", "plugin": "t"}),
            ("bus.subscribe", {"topic": "scene.saved", "plugin": "t"}),
            ("bus.subscribe", {"topic": "assets.changed", "plugin": "t"}),
        ])
        self.assertEqual((agpu.SCENE_CHANGED, agpu.SELECTION_CHANGED, agpu.ASSETS_PROGRESS), ("scene.changed", "selection.changed", "assets/progress"))

    def test_library_project_and_cache(self):
        with tempfile.TemporaryDirectory() as project:
            plugin, _ = connected("hello-library/hello-notes", project=project)
            self.assertEqual((plugin.library, plugin.local_id, plugin.project), ("hello-library", "hello-notes", project))
            self.assertEqual(plugin.cache_dir, os.path.join(project, ".sgpu", "plugins", "hello-library", "hello-notes"))
            self.assertTrue(os.path.isdir(plugin.cache_dir))
            self.assertEqual(plugin.project_path("Assets", "a.png"), os.path.join(project, "Assets", "a.png"))
            self.assertEqual(plugin.project_path("/abs/a.png"), "/abs/a.png")
            own, _ = connected("solo", project=project)
            self.assertEqual((own.library, own.local_id), (None, "solo"))

    def test_call_job_polls_and_forwards(self):
        polls = []

        def call(params):
            if params["method"] == "import":
                return {"pending": True, "job": "j1"}
            if params["method"] == "poll":
                polls.append(1)
                return {"done": False, "progress": {"done": 1, "total": 2}} if len(polls) < 2 else {"done": True, "result": {"assets": []}}
            return {}
        plugin, wire = connected(answers={"bus.call": call})
        mine = assets.Job()
        self.assertEqual(plugin.editor.call_job("import-common", "import", {"file": "x"}, job=mine), {"assets": []})
        self.assertEqual(mine._progress, {"done": 1, "total": 2})
        mine._stop.set()
        with self.assertRaises(agpu.BusError) as raised:
            plugin.editor.call_job("import-common", "import", {"file": "x"}, job=mine)
        self.assertEqual(raised.exception.code, "cancelled")
        self.assertEqual(wire.sent[-1][1]["method"], "cancel")


# ---- an asset source and an importer through the helper, called as the registry calls them ----

class Pack(assets.Source):
    kind = "pack"
    title = "Test pack"
    slow = 0.0

    def open(self, session):
        if not os.path.isdir(session.location):
            raise FileNotFoundError(session.location)
        session.license = assets.license("CC-BY-4.0", attribution="Test pack by nobody")
        session.revision = "r1"

    def items(self, session):
        for folder, _, names in os.walk(session.location):
            for name in names:
                relative = os.path.relpath(os.path.join(folder, name), session.location).replace(os.sep, "/")
                yield assets.item(relative, size=os.path.getsize(os.path.join(folder, name)),
                                  depends_on=["textures/wood.png"] if name.endswith(".obj") else None)

    def describe(self, session, item):
        return dict(item, metadata={"from": "the test"})

    def thumbnail(self, session, item, size, into):
        if item["type"] != "texture":
            return None
        return shutil.copyfile(os.path.join(session.location, item["id"]), os.path.join(into, "thumb.png"))

    def fetch_item(self, session, item, into, job):
        time.sleep(self.slow)
        job.check()
        target = os.path.join(into, item["id"])
        os.makedirs(os.path.dirname(target), exist_ok=True)
        return job.wrote(shutil.copyfile(os.path.join(session.location, item["id"]), target))


class Upper(assets.Importer):
    id = "upper"
    formats = ["txt"]
    produces = "text"

    def probe(self, file, format):
        with open(file, encoding="utf-8") as raw:
            raw.read()
        return True

    def import_file(self, job):
        with open(job.file, encoding="utf-8") as raw:
            text = raw.read()
        job.write(".txt", text.upper() + job.option("suffix", ""), main=True)
        dep = job.dep(type="texture")
        if dep:
            job.write(".deps.txt", "%s %s" % (dep.asset("texture"), job.target_path("x.png")))
        if not text:
            job.warn("the file is empty")


MANIFEST = {"id": "t", "provides": [{"service": "source-pack", "methods": assets.SOURCE_METHODS},
                                    {"service": "import-upper", "methods": assets.IMPORTER_METHODS}],
            "assetSources": [{"kind": "pack", "service": "source-pack", "locations": ["folder"]}],
            "importers": [{"id": "upper", "service": "import-upper", "version": "1", "formats": ["txt"], "produces": "text"}]}


class Sources(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.pack, self.cache, self.into = (os.path.join(self.root, n) for n in ("pack", "cache", "into"))
        for path, text in (("crate.obj", "o crate"), ("readme.txt", "hello"), ("textures/wood.png", "\x89PNG"),
                           ("textures/old/wood dark.png", "\x89PNG"), ("sounds/hit.wav", "RIFF")):
            full = os.path.join(self.pack, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w") as file:
                file.write(text)
        os.makedirs(self.cache)
        os.makedirs(self.into)
        self.plugin, _ = connected("t", MANIFEST)
        self.source = Pack()
        self.plugin.source(self.source)
        self.plugin.importer(Upper)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def call(self, service, method, **params):
        return self.plugin._handle("plugin.call", {"service": service, "method": method, "params": params})

    def open(self):
        return self.call("source-pack", "open", kind="pack", location=self.pack, options={}, cache=self.cache)

    def test_declarations_match_and_report_what_is_missing(self):
        self.assertEqual(assets.missing(self.plugin), [])
        bare, _ = connected("bare", {"id": "bare"})
        bare.source(Pack)
        bare.importer(Upper)
        problems = assets.missing(bare)
        self.assertEqual(len(problems), 4)
        self.assertIn('"service": "source-pack"', problems[0])
        merged = assets.merge({"id": "bare", "provides": [{"service": "source-pack", "methods": ["open", "extra"]}]}, assets.declarations(bare))
        self.assertEqual(assets.missing(bare, merged), [])
        self.assertIn("extra", merged["provides"][0]["methods"])

    def test_open_list_describe(self):
        opened = self.open()
        self.assertEqual((opened["title"], opened["revision"], opened["license"]["id"], opened["license"]["redistributable"]),
                         ("pack", "r1", "CC-BY-4.0", True))
        handle = opened["handle"]
        root = self.call("source-pack", "list", handle=handle, path="")
        self.assertEqual([i["id"] for i in root["items"]], ["crate.obj", "readme.txt"])
        self.assertEqual(root["folders"], [{"path": "sounds", "name": "sounds", "count": 1}, {"path": "textures", "name": "textures", "count": 2}])
        textures = self.call("source-pack", "list", handle=handle, path="textures")
        self.assertEqual(([i["id"] for i in textures["items"]], textures["folders"]),
                         (["textures/wood.png"], [{"path": "textures/old", "name": "old", "count": 1}]))
        found = self.call("source-pack", "list", handle=handle, path="", query="WOOD")
        self.assertEqual(([i["name"] for i in found["items"]], found["folders"]), (["wood", "wood dark"], []))
        typed = self.call("source-pack", "list", handle=handle, path="", query="", types=["sound"])
        self.assertEqual([i["id"] for i in typed["items"]], [])
        self.assertEqual([i["id"] for i in self.call("source-pack", "list", handle=handle, path="sounds", types=["sound"])["items"]], ["sounds/hit.wav"])
        first = self.call("source-pack", "list", handle=handle, path="", limit=1)
        second = self.call("source-pack", "list", handle=handle, path="", limit=1, cursor=first["next"])
        self.assertEqual(([i["id"] for i in first["items"]], [i["id"] for i in second["items"]], "next" in second), (["crate.obj"], ["readme.txt"], False))
        described = self.call("source-pack", "describe", handle=handle, id="crate.obj")
        self.assertEqual((described["dependsOn"], described["metadata"], described["type"], described["format"]),
                         (["textures/wood.png"], {"from": "the test"}, "model", "obj"))
        self.assertEqual(self.call("source-pack", "describe", handle=handle, id="readme.txt")["dependsOn"], [])
        opened_again = self.open()
        self.assertNotEqual(opened_again["handle"], handle)

    def test_errors(self):
        handle = self.open()["handle"]
        for code, call in (("not-found", lambda: self.call("source-pack", "list", handle="nope", path="")),
                           ("not-found", lambda: self.call("source-pack", "describe", handle=handle, id="nope")),
                           ("not-found", lambda: self.call("source-pack", "fetch", handle=handle, ids=["readme.txt", "nope"], into=self.into)),
                           ("bad-params", lambda: self.call("source-pack", "describe", handle=handle)),
                           ("bad-params", lambda: self.call("source-pack", "open", kind="pack", location=self.pack, options={}, cache=self.cache + "-missing")),
                           ("bad-params", lambda: self.call("source-pack", "open", kind="other", location=self.pack, options={}, cache=self.cache)),
                           ("unavailable", lambda: self.call("source-pack", "open", kind="pack", location=self.pack + "-gone", options={}, cache=self.cache)),
                           ("not-found", lambda: self.call("source-pack", "poll", job="nope"))):
            with self.assertRaises(agpu.BusError) as raised:
                call()
            self.assertEqual(raised.exception.code, code)
        self.assertEqual(os.listdir(self.into), [])             # the unknown id failed before anything was written
        self.assertEqual(self.call("source-pack", "close", handle=handle), {})
        with self.assertRaises(agpu.BusError) as raised:
            self.call("source-pack", "list", handle=handle, path="")
        self.assertEqual(raised.exception.code, "not-found")

    def test_thumbnail_and_fetch(self):
        handle = self.open()["handle"]
        self.assertEqual(self.call("source-pack", "thumbnail", handle=handle, id="readme.txt", size=64, into=self.into), {"path": None})
        self.assertEqual(self.call("source-pack", "thumbnail", handle=handle, id="textures/wood.png", size=64, into=self.into),
                         {"path": os.path.join(self.into, "thumb.png")})
        fetched = self.call("source-pack", "fetch", handle=handle, ids=["crate.obj", "textures/wood.png"], into=self.into)
        self.assertEqual(fetched, {"files": [{"id": "crate.obj", "path": "crate.obj", "format": "obj", "role": "main"},
                                             {"id": "textures/wood.png", "path": "textures/wood.png", "format": "png", "role": "main"}]})
        self.assertTrue(os.path.isfile(os.path.join(self.into, "textures", "wood.png")))

    def test_long_fetch_is_a_job_and_cancel_removes_files(self):
        self.plugin._assets["jobs"].quick = 0.05
        self.source.slow = 0.2
        handle = self.open()["handle"]
        pending = self.call("source-pack", "fetch", handle=handle, ids=["crate.obj", "readme.txt"], into=self.into)
        self.assertEqual(pending["pending"], True)
        seen = []
        while True:
            polled = self.call("source-pack", "poll", job=pending["job"])
            if polled["done"]:
                break
            seen.append(polled.get("progress"))
            time.sleep(0.05)
        self.assertEqual(len(polled["result"]["files"]), 2)
        self.assertIn({"done": 1, "total": 2, "message": "readme"}, seen)
        with self.assertRaises(agpu.BusError):
            self.call("source-pack", "poll", job=pending["job"])        # dropped after its first done
        pending = self.call("source-pack", "fetch", handle=handle, ids=["sounds/hit.wav", "textures/wood.png"], into=self.into)
        time.sleep(0.25)                                                 # the first file is written by now
        self.assertEqual(self.call("source-pack", "cancel", job=pending["job"]), {})
        deadline = time.time() + 3
        code = None
        while time.time() < deadline and code is None:
            try:
                self.call("source-pack", "poll", job=pending["job"])
                time.sleep(0.05)
            except agpu.BusError as error:
                code = error.code
        self.assertEqual(code, "cancelled")
        self.assertFalse(os.path.exists(os.path.join(self.into, "sounds", "hit.wav")))

    def test_importer(self):
        raw = os.path.join(self.pack, "readme.txt")
        self.assertEqual(self.call("import-upper", "probe", importer="upper", file=raw, format="txt"), {"ok": True, "type": "text"})
        noise = os.path.join(self.root, "noise.txt")
        with open(noise, "wb") as file:
            file.write(b"\xff\xfe\x00\x81")
        self.assertEqual(self.call("import-upper", "probe", importer="upper", file=noise, format="txt")["ok"], False)
        self.assertEqual(self.call("import-upper", "probe", importer="upper", file=noise + ".gone", format="txt")["ok"], False)
        result = self.call("import-upper", "import", importer="upper", file=raw, format="txt", into=self.into, target="Assets/pack",
                           options={"suffix": "!"}, item={"id": "readme.txt", "name": "readme", "path": "", "type": "text"},
                           source={"id": "pack", "kind": "pack"}, siblings=[],
                           deps=[{"id": "textures/wood.png", "name": "wood", "type": "texture", "assets": [{"path": "Assets/pack/textures/wood.png", "type": "texture"}], "raw": []}])
        self.assertEqual(result, {"assets": [{"path": "readme.txt", "type": "text", "main": True}, {"path": "readme.deps.txt", "type": "text"}], "warnings": []})
        self.assertEqual(open(os.path.join(self.into, "readme.txt")).read(), "HELLO!")
        self.assertEqual(open(os.path.join(self.into, "readme.deps.txt")).read(), "Assets/pack/textures/wood.png Assets/pack/x.png")
        for code, params in (("not-found", dict(importer="upper", file=raw + ".gone", format="txt", into=self.into)),
                             ("bad-params", dict(importer="other", file=raw, format="txt", into=self.into)),
                             ("bad-params", dict(importer="upper", format="txt", into=self.into))):
            with self.assertRaises(agpu.BusError) as raised:
                self.call("import-upper", "import", **params)
            self.assertEqual(raised.exception.code, code)


# ---- README.md: its examples run ----

class Readme(unittest.TestCase):
    def test_python_blocks_run(self):
        with open(os.path.join(os.path.dirname(HERE), "README.md"), encoding="utf-8") as file:
            text = file.read()
        blocks = re.findall(r"```python\n(.*?)```(?:\n<!-- test: (.*?) -->)?", text, re.S)
        self.assertGreaterEqual(len(blocks), 4)
        for number, (code, check) in enumerate(blocks):
            with self.subTest(block=number, first=code.splitlines()[0]):
                with tempfile.TemporaryDirectory() as folder:
                    agpu._loading = {"id": "readme-%d" % number, "manifest": {}, "dir": folder, "project": folder}
                    agpu._created = None
                    scope = {"__name__": "readme_block_%d" % number}
                    try:
                        exec(compile(code, "README.md block %d" % number, "exec"), scope)
                        plugin = agpu._created
                    finally:
                        agpu._loading = None
                    if plugin is None:
                        continue
                    plugin._bind(Recorder({"scene.entities": {"entities": [{"id": 1, "name": "A", "components": []}]},
                                           "selection.get": {"entities": [1]},
                                           "scene.components": {"entity": 1, "components": [{"index": 0, "type": "Spinner", "ordinal": 0, "enabled": True, "title": "Spinner", "runs": "GPU", "values": {"Speed": 2, "Axis": [0, 1, 0]}}]},
                                           "scene.componentTypes": {"types": [{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU"}]},
                                           "scene.isDirty": {"dirty": False, "unsavedEdits": 0, "readOnly": False}}))
                    for view in plugin._views:
                        tree = plugin._handle("plugin.render", {"view": view})["tree"]
                        json.dumps(tree)
                    if check:
                        exec(check, {"plugin": plugin, "folder": folder, "os": os, "assets": assets, "agpu": agpu, "scope": scope})


if __name__ == "__main__":
    import warnings
    warnings.simplefilter("ignore", ResourceWarning)        # the one-line checks in README comments leave files to the collector
    unittest.main(verbosity=1, warnings="ignore")
