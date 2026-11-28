"""One-off: adds the v0.1 cases to hosts/python/tests/driver.py (already applied; kept for the record)."""
import os
os.chdir('/Users/ardivaba/workspace/agpu/editor-rs')
p = 'hosts/python/tests/driver.py'
s = open(p).read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:70])
    s = s.replace(a, b)

rep('''thrown by a plugin, a ping during a busy call, a service call between two plugins of the same host, unknown plugin
and method, shutdown.''', '''thrown by a plugin, a ping during a busy call, a service call between two plugins of the same host, unknown plugin
and method, shutdown. Protocol v0.1 (SDK 0.2): the hello plugin's `components` view (v0.1 nodes, a `toggle` event,
scene.setComponent / addComponent / removeComponent / save through the SDK's wrappers), a plugin loaded under a
library id (`some-library/probe-<lang>`), and, where the ecosystem has one (`source` below), an asset source written
with the SDK's helper called as the registry calls it.''')
rep('''               "extras": [("demo/.venv", ".venv")]},''', '''               "extras": [("demo/.venv", ".venv")],
               # (plugin folder, service, kind, location inside it): a source written with the SDK's helper
               "source": (os.path.join(HOSTS, "..", "sdk", "python", "tests", "project", "Editor", "python", "pack-source"),
                          "source-sdk-pack", "sdk-pack", "fixture/pack")},''')
rep('''            elif method in ("bus.subscribe", "commands.run", "scene.set"):
                result = {}''', '''            elif method == "scene.isDirty":
                result = {"dirty": self.edits > 0, "unsavedEdits": self.edits, "readOnly": False}
            elif method == "scene.components":
                result = {"entity": params["entity"], "components": [
                    {"index": 0, "type": "Spinner", "ordinal": 0, "enabled": True, "title": "Spinner", "runs": "GPU",
                     "values": {"Speed": 120, "Axis": [0, 1, 0]}}]}
            elif method == "scene.componentTypes":
                result = {"types": [{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU", "description": "",
                                     "file": "Code/Spinner.gs", "events": [], "fields": []},
                                    {"type": "Bouncer", "title": "Bouncer", "category": "Motion", "runs": "CPU", "description": "",
                                     "file": "Code/Bouncer.gs", "events": [], "fields": []}]}
            elif method == "scene.addComponent":
                self.edits += 1
                result = {"index": 1}
            elif method in ("scene.setComponent", "scene.removeComponent", "scene.moveComponent"):
                self.edits += 1
                result = {}
            elif method == "scene.save":
                result = {"saved": self.edits > 0, "path": "/project/scene.json"}
                self.edits = 0
            elif method in ("bus.subscribe", "commands.run", "scene.set"):
                result = {}''')
rep('''        self.selection = []
        self.garbage = []''', '''        self.selection = []
        self.edits = 0              # unsaved edits of the stub scene (v0.1)
        self.garbage = []''')
rep('''def find(tree, **want):
    """Every node of a tree whose props match."""
    out = []
    if isinstance(tree, dict):
        if all(tree.get(k) == v for k, v in want.items()):
            out.append(tree)
        for child in tree.get("children") or []:
            out += find(child, **want)
    return out''', '''def find(tree, **want):
    """Every node of a tree whose props match (a section's `header` holds nodes too)."""
    out = []
    if isinstance(tree, dict):
        if all(tree.get(k) == v for k, v in want.items()):
            out.append(tree)
        for child in (tree.get("header") or []) + (tree.get("children") or []):
            out += find(child, **want)
    return out''')
rep('''    for source, target in config["extras"]:''', '''    library_probe = "some-library/" + probe         # a library's plugin: its id on the bus has a `/`
    shutil.copytree(os.path.join(HOSTS, eco, "tests", probe), os.path.join(folder, "library-" + probe), symlinks=True)
    source = config.get("source")
    if source:
        shutil.copytree(source[0], os.path.join(folder, os.path.basename(source[0])), symlinks=True)
    for source_extra, target in []:
        pass
    for source, target in config["extras"]:''')
rep('''            {"id": "broken", "dir": os.path.join(folder, "broken"), "manifest": {"id": "broken", "entry": entry}}]}, timeout=30)''',
'''            {"id": "broken", "dir": os.path.join(folder, "broken"), "manifest": {"id": "broken", "entry": entry}},
            {"id": library_probe, "dir": os.path.join(folder, "library-" + probe), "manifest": manifest("library-" + probe)}]
            + ([{"id": os.path.basename(source_plugin[0]), "dir": os.path.join(folder, os.path.basename(source_plugin[0])),
                 "manifest": manifest(os.path.basename(source_plugin[0]))}] if source_plugin else [])}, timeout=30)''')
rep('''        # round trips
        start = time.perf_counter()''', '''        # ---- protocol v0.1 (SDK 0.2) ----
        check("init: sdk 0.2.x", str(init.get("sdk", "")).startswith("0.2."), init.get("sdk"))

        # a plugin of a library: the id on the bus is <library>/<plugin.json id>
        check("init: %s loaded" % library_probe, by_id.get(library_probe, {}).get("ok") is True, by_id.get(library_probe))
        check("the library's plugin and the project's one with the same folder name are two plugins",
              "relay: " in (texts(render(library_probe)) or [""])[0] and "relay: inline" in texts(render(probe)), texts(render(library_probe)))
        mark = len(host.requests)
        attempt("library plugin relay", lambda: host.call("plugin.command", {"plugin": library_probe, "command": "probe.relay"}))
        check("its requests carry the full id", any(m == "bus.call" and p.get("plugin") == library_probe for m, p in host.requests[mark:]), host.requests[mark:])
        check("its state is its own", "relay: RELAY (%s)" % lang in texts(render(library_probe)) and "relay: inline" in texts(render(probe)), texts(render(library_probe)))

        # the hello plugin's `components` view: v0.1 nodes and scene methods
        if any(v.get("id") == "components" for v in manifest(hello).get("views") or []):
            components = lambda: host.call("plugin.render", {"plugin": hello, "view": "components"})["tree"]
            component_event = lambda id, kind, value=None: host.call(
                "plugin.event", dict({"plugin": hello, "view": "components", "id": id, "kind": kind}, **({} if value is None else {"value": value})))
            host.selection, host.edits = [2], 0
            tree = components()
            sections = find(tree, t="section", id="c0")
            check("components: a section per component with a runs badge and an enabled toggle in its header",
                  len(sections) == 1 and sections[0].get("title") == "Spinner"
                  and [n.get("t") for n in sections[0].get("header") or []] == ["badge", "toggle"]
                  and sections[0]["header"][0].get("text") == "GPU" and sections[0]["header"][0].get("color") == "green"
                  and sections[0]["header"][1].get("id") == "c0.enabled", sections)
            check("components: a number and a vector for the values", len(find(tree, t="number", id="c0.Speed")) == 1
                  and find(tree, t="number", id="c0.Speed")[0].get("value") == 120
                  and len(find(tree, t="vector", id="c0.Axis")) == 1 and find(tree, t="vector", id="c0.Axis")[0].get("value") == [0, 1, 0], tree)
            pickers = find(tree, t="picker", id="add")
            check("components: the Add component picker lists the types as options",
                  len(pickers) == 1 and [o.get("value") if isinstance(o, dict) else o for o in pickers[0].get("options") or []] == ["Spinner", "Bouncer"], pickers)
            check("components: value row, spacer, saved badge, Save button",
                  any(n.get("label") == "Entity" for n in find(tree, t="value")) and len(find(tree, t="spacer")) == 1
                  and any(n.get("text") == "saved" for n in find(tree, t="badge")) and len(find(tree, t="button", id="save")) == 1, tree)

            def asked(method, since):
                return [p for m, p in host.requests[since:] if m == method]

            mark = len(host.requests)
            check("a section's toggle event answers {}", attempt("toggle", lambda: component_event("c0", "toggle", False)) == {})
            component_event("c0.Speed", "change", 480)
            check("number change -> scene.setComponent", asked("scene.setComponent", mark) == [{"plugin": hello, "entity": 2, "index": 0, "field": "Speed", "value": 480}], asked("scene.setComponent", mark))
            mark = len(host.requests)
            component_event("c0.Axis", "change", [1, 0, 0])
            component_event("c0.enabled", "change", False)
            check("vector change and the header's toggle -> scene.setComponent",
                  asked("scene.setComponent", mark) == [{"plugin": hello, "entity": 2, "index": 0, "field": "Axis", "value": [1, 0, 0]},
                                                         {"plugin": hello, "entity": 2, "index": 0, "field": "enabled", "value": False}], asked("scene.setComponent", mark))
            mark = len(host.requests)
            component_event("add", "change", "Bouncer")
            check("picker change -> scene.addComponent", asked("scene.addComponent", mark) == [{"plugin": hello, "entity": 2, "type": "Bouncer"}], asked("scene.addComponent", mark))
            component_event("c0.remove", "click")
            check("Remove -> scene.removeComponent by index", asked("scene.removeComponent", mark) == [{"plugin": hello, "entity": 2, "index": 0}], asked("scene.removeComponent", mark))
            check("the badge counts the unsaved edits", any(n.get("text") == "5 unsaved" and n.get("color") == "yellow" for n in find(components(), t="badge")), find(components(), t="badge"))
            component_event("save", "click")
            check("Save -> scene.save, the badge says saved", asked("scene.save", mark) == [{"plugin": hello}]
                  and any(n.get("text") == "saved" for n in find(components(), t="badge")), find(components(), t="badge"))
            check("the main view still counts", "count: 5" in texts(render()), texts(render()))
        else:
            print("      (%s has no `components` view yet: v0.1 view checks skipped)" % hello)

        # an asset source written with the SDK's helper, called as the registry calls it
        if source_plugin:
            id, service, kind, location = os.path.basename(source_plugin[0]), source_plugin[1], source_plugin[2], os.path.join(folder, os.path.basename(source_plugin[0]), source_plugin[3])
            cache, into = os.path.join(project, "cache"), os.path.join(project, "into")
            os.makedirs(cache)
            os.makedirs(into)
            ask = lambda method, **params: host.call("plugin.call", {"plugin": id, "service": service, "method": method, "params": params})
            opened = attempt("source open", lambda: ask("open", kind=kind, location=location, options={}, cache=cache)) or {}
            check("source: open answers a handle and a title", isinstance(opened.get("handle"), str) and bool(opened.get("title")), opened)
            listing = attempt("source list", lambda: ask("list", handle=opened.get("handle"), path="", limit=1)) or {}
            check("source: list pages (limit 1 -> one item and `next`) and has folders",
                  len(listing.get("items") or []) == 1 and "next" in listing and len(listing.get("folders") or []) >= 1, listing)
            first = (listing.get("items") or [{}])[0]
            fetched = attempt("source fetch", lambda: ask("fetch", handle=opened.get("handle"), ids=[first.get("id")], into=into)) or {}
            files = fetched.get("files") or []
            check("source: fetch writes the item's main file under `into`", len(files) == 1 and files[0].get("role") == "main"
                  and os.path.isfile(os.path.join(into, files[0].get("path") or "?")), fetched)
            error = attempt("source unknown handle", lambda: expect_error(host, "plugin.call", {"plugin": id, "service": service, "method": "list", "params": {"handle": "nope", "path": ""}}))
            check("source: an unknown handle -> not-found", error == "not-found", error)
            error = attempt("source poll", lambda: expect_error(host, "plugin.call", {"plugin": id, "service": service, "method": "poll", "params": {"job": "nope"}}))
            check("source: poll of an unknown job -> not-found", error == "not-found", error)
            check("source: close", attempt("source close", lambda: ask("close", handle=opened.get("handle"))) == {})

        # round trips
        start = time.perf_counter()''')
rep('''    source = config.get("source")
    if source:
        shutil.copytree(source[0], os.path.join(folder, os.path.basename(source[0])), symlinks=True)
    for source_extra, target in []:
        pass
''', '''    source_plugin = config.get("source")
    if source_plugin:
        shutil.copytree(source_plugin[0], os.path.join(folder, os.path.basename(source_plugin[0])), symlinks=True)
''')
open(p, 'w').write(s)
print('ok')
