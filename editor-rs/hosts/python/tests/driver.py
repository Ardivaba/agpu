#!/usr/bin/env python3
"""A stand-in editor that drives one of the script hosts over its stdio and checks bus protocol v0 end to end.

    python3 hosts/python/tests/driver.py --eco python|node|lua [--keep] [--verbose]

It works on a copy of the demo plugin (hello-<lang>) and the probe plugin (tests/probe-<lang>) in a temporary project,
plays the editor (a stub scene, selection, a stub echo service of the next language, routing of bus.call back into the
host) and checks: init (with one deliberately broken plugin beside the good ones), render, events, the echo service,
selection, the command, state save / reload / restore with an edit, a syntax error keeping the old code, an error
thrown by a plugin, a ping during a busy call, a service call between two plugins of the same host, unknown plugin
and method, shutdown. Protocol v0.1 (SDK 0.2): the hello plugin's `components` view (v0.1 nodes, a `toggle` event,
scene.setComponent / addComponent / removeComponent / save through the SDK's wrappers), a plugin loaded under a
library id (`some-library/probe-<lang>`), and, where the ecosystem has one (`source` below), an asset source written
with the SDK's helper called as the registry calls it. Prints one line per check and the reload timings; exits 1 if any check failed.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

HOSTS = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

ECOSYSTEMS = {
    "python": {"lang": "python", "next": "lua", "entry": "main.py", "title": "Hello Python",
               "command": ["python3", os.path.join(HOSTS, "python", "host.py")],
               "extras": [("demo/.venv", ".venv")],
               # (plugin folder, service, kind, location inside it): a source written with the SDK's helper
               "source": (os.path.join(HOSTS, "..", "sdk", "python", "tests", "project", "Editor", "pack-source"),
                          "source-sdk-pack", "sdk-pack", "fixture/pack")},
    "node": {"lang": "node", "next": "python", "entry": "main.ts", "title": "Hello Node",
             "command": ["node", os.path.join(HOSTS, "node", "host.mjs")], "extras": [],
             "source": (os.path.join(HOSTS, "..", "..", "examples", "sources-in-seven", "Editor", "npm-pack"),
                        "source-npm-pack", "npm-pack", "fixture/tiny-pack-1.0.0.tgz")},
    "lua": {"lang": "lua", "next": "dotnet", "entry": "main.lua", "title": "Hello Lua",
            "command": ["lua", os.path.join(HOSTS, "lua", "host.lua")],
            "extras": [("demo/lua_modules", "lua_modules")],
            "source": (os.path.join(HOSTS, "..", "..", "examples", "sources-in-seven", "Editor", "swatches"),
                       "source-swatches", "swatches", "fixture/frontier.gpl")},
}

ENTITIES = [{"id": 1, "name": "Camera", "components": []}, {"id": 2, "name": "Cube", "components": ["Spinner"]},
            {"id": 3, "name": "Sun", "components": ["Light"]}]


class RpcError(Exception):
    def __init__(self, error):
        super().__init__("%s: %s" % (error.get("code"), error.get("message")))
        self.code, self.message = error.get("code"), error.get("message")


class Host:
    """The host process and the editor's end of its connection."""

    def __init__(self, command, env, log_path, config, verbose=False):
        self.config, self.verbose = config, verbose
        self.log = open(log_path, "wb")
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log, env=env)
        self.lock = threading.Lock()
        self.next_id = 0
        self.pending = {}
        self.notifications = []
        self.requests = []          # (method, params) of every request the host made
        self.selection = []
        self.edits = 0              # unsaved edits of the stub scene (v0.1)
        self.garbage = []
        threading.Thread(target=self.read, daemon=True).start()

    def write(self, message):
        data = (json.dumps(message, separators=(",", ":")) + "\n").encode()
        if self.verbose:
            print("  >", data.decode().rstrip()[:300])
        with self.lock:
            self.process.stdin.write(data)
            self.process.stdin.flush()

    def read(self):
        for line in self.process.stdout:
            if self.verbose:
                print("  <", line.decode(errors="replace").rstrip()[:300])
            try:
                message = json.loads(line)
            except ValueError:
                self.garbage.append(line)
                continue
            if "method" in message:
                if "id" in message:
                    threading.Thread(target=self.serve, args=(message,), daemon=True).start()
                else:
                    self.notifications.append(message)
            else:
                slot = self.pending.get(message.get("id"))
                if slot:
                    slot[1] = message
                    slot[0].set()

    def send(self, method, params=None):
        with self.lock:
            self.next_id += 1
            id = self.next_id
        slot = self.pending[id] = [threading.Event(), None, time.perf_counter()]
        self.write({"id": id, "method": method, "params": params or {}})
        return slot

    def wait(self, slot, timeout=10):
        if not slot[0].wait(timeout):
            raise RpcError({"code": "driver-timeout", "message": "no answer in %s s" % timeout})
        if "error" in slot[1]:
            raise RpcError(slot[1]["error"])
        return slot[1].get("result")

    def call(self, method, params=None, timeout=10):
        return self.wait(self.send(method, params), timeout)

    def serve(self, message):
        """The editor's side: answer what plugins ask."""
        method, params = message["method"], message.get("params") or {}
        self.requests.append((method, params))
        lang, following = self.config["lang"], self.config["next"]
        try:
            if "plugin" not in params:
                raise RpcError({"code": "bad-params", "message": "no plugin in params"})
            if method == "scene.entities":
                result = {"entities": ENTITIES}
            elif method == "scene.get":
                result = {"id": params["entity"], "name": "Cube", "position": [0, 1, 2], "components": {"Spinner": {"Speed": 120}}}
            elif method == "selection.get":
                result = {"entities": self.selection}
            elif method == "selection.set":
                self.selection = params["entities"]
                result = {}
            elif method == "bus.call":
                if params["service"] == "echo-" + following:
                    result = {"text": "%s (%s)" % (str(params["params"].get("text", "")).upper(), following)}
                elif params["service"] == "echo-" + lang:       # provided by a plugin of this very host
                    result = self.call("plugin.call", {"plugin": "hello-" + lang, "service": params["service"],
                                                       "method": params["method"], "params": params["params"]})
                else:
                    raise RpcError({"code": "unavailable", "message": "nobody provides " + params["service"]})
            elif method == "scene.isDirty":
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
                result = {}
            else:
                raise RpcError({"code": "unknown-method", "message": method})
            self.write({"id": message["id"], "result": result})
        except RpcError as error:
            self.write({"id": message["id"], "error": {"code": error.code, "message": error.message}})

    def notified(self, method, since=0):
        return [m for m in self.notifications[since:] if m["method"] == method]


def find(tree, **want):
    """Every node of a tree whose props match (a section's `header` holds nodes too)."""
    out = []
    if isinstance(tree, dict):
        if all(tree.get(k) == v for k, v in want.items()):
            out.append(tree)
        for child in (tree.get("header") or []) + (tree.get("children") or []):
            out += find(child, **want)
    return out


def texts(tree):
    return [n.get("text") for n in find(tree, t="text")]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--eco", required=True, choices=sorted(ECOSYSTEMS))
    parser.add_argument("--keep", action="store_true", help="keep the temporary project")
    parser.add_argument("--verbose", action="store_true", help="print every message")
    args = parser.parse_args()
    config = ECOSYSTEMS[args.eco]
    eco, lang, entry = args.eco, config["lang"], config["entry"]
    hello, probe = "hello-" + lang, "probe-" + lang

    project = tempfile.mkdtemp(prefix="agpu-driver-%s-" % eco)
    folder = os.path.join(project, "Editor", eco)
    os.makedirs(folder)
    shutil.copytree(os.path.join(HOSTS, eco, "demo", hello), os.path.join(folder, hello), symlinks=True)
    shutil.copytree(os.path.join(HOSTS, eco, "tests", probe), os.path.join(folder, probe), symlinks=True)
    os.makedirs(os.path.join(folder, "broken"))
    with open(os.path.join(folder, "broken", entry), "w") as file:
        file.write("this is ((( not a program\n")
    library_probe = "some-library/" + probe         # a library's plugin: its id on the bus has a `/`
    shutil.copytree(os.path.join(HOSTS, eco, "tests", probe), os.path.join(folder, "library-" + probe), symlinks=True)
    source_plugin = config.get("source")
    if source_plugin:
        shutil.copytree(source_plugin[0], os.path.join(folder, os.path.basename(source_plugin[0])), symlinks=True)
    for source, target in config["extras"]:
        if os.path.exists(os.path.join(HOSTS, eco, source)):
            os.symlink(os.path.join(HOSTS, eco, source), os.path.join(folder, target))

    def manifest(id):
        with open(os.path.join(folder, id, "plugin.json")) as file:
            return json.load(file)

    results = []

    def check(name, ok, detail=""):
        results.append(ok)
        print("%s  %s%s" % ("ok  " if ok else "FAIL", name, ("   " + str(detail)) if detail and not ok else ""))
        return ok

    def attempt(name, fn):
        try:
            return fn()
        except Exception as error:
            check(name, False, "%s: %s" % (type(error).__name__, error))
            return None

    env = dict(os.environ, AGPU_PROJECT=project, AGPU_HOST=eco, AGPU_BUS_PROTOCOL="0")
    # the editor sets these to the tool's environment in ~/.agpu/cache; here the demo's own
    env.setdefault("AGPU_PYTHON_ENV", os.path.join(HOSTS, "python", "demo", ".venv"))
    env.setdefault("AGPU_LUA_ROCKS", os.path.join(HOSTS, "lua", "demo", "lua_modules"))
    log_path = os.path.join(project, "host.log")
    started = time.perf_counter()
    host = Host(config["command"], env, log_path, config, args.verbose)
    timings = {}
    try:
        # init
        init = host.call("host.init", {"protocol": 0, "project": project, "plugins": [
            {"id": hello, "dir": os.path.join(folder, hello), "manifest": manifest(hello)},
            {"id": probe, "dir": os.path.join(folder, probe), "manifest": manifest(probe)},
            {"id": "broken", "dir": os.path.join(folder, "broken"), "manifest": {"id": "broken", "entry": entry}},
            {"id": library_probe, "dir": os.path.join(folder, "library-" + probe), "manifest": manifest("library-" + probe)}]
            + ([{"id": os.path.basename(source_plugin[0]), "dir": os.path.join(folder, os.path.basename(source_plugin[0])),
                 "manifest": manifest(os.path.basename(source_plugin[0]))}] if source_plugin else [])}, timeout=30)
        timings["start to init answered"] = time.perf_counter() - started
        by_id = {p["id"]: p for p in init.get("plugins", [])}
        check("init: runtime and sdk reported", isinstance(init.get("runtime"), str) and isinstance(init.get("sdk"), str), init)
        check("init: %s and %s loaded" % (hello, probe), by_id.get(hello, {}).get("ok") is True and by_id.get(probe, {}).get("ok") is True, init)
        check("init: the broken plugin is reported, not fatal", by_id.get("broken", {}).get("ok") is False and by_id["broken"].get("error"), init)
        print("      runtime %s, sdk %s; broken: %s" % (init.get("runtime"), init.get("sdk"), by_id.get("broken", {}).get("error")))

        render = lambda plugin=hello: host.call("plugin.render", {"plugin": plugin, "view": "main"})["tree"]
        event = lambda id, kind, value=None, plugin=hello: host.call(
            "plugin.event", dict({"plugin": plugin, "view": "main", "id": id, "kind": kind}, **({} if value is None else {"value": value})))

        # render
        tree = render()
        check("render: title", config["title"] in texts(tree), texts(tree))
        check("render: count: 0", "count: 0" in texts(tree), texts(tree))
        check("render: buttons inc and shout", len(find(tree, t="button", id="inc")) == 1 and len(find(tree, t="button", id="shout")) == 1)
        check("render: field say", len(find(tree, t="field", id="say")) == 1 and find(tree, t="field", id="say")[0].get("value") == "")
        lists = find(tree, t="list")
        check("render: the list shows the scene's entities", len(lists) == 1 and lists[0].get("items") == [e["name"] for e in ENTITIES], lists)
        check("render: the scene was asked with the plugin's id", ("scene.entities", {"plugin": hello}) in host.requests)
        print("      texts: %s" % texts(tree))

        # events
        for _ in range(3):
            check("event inc answers {}", event("inc", "click") == {})
        check("inc x3 -> count: 3", "count: 3" in texts(render()), texts(render()))
        event("say", "change", "hi there")
        event("shout", "click")
        tree = render()
        want = "HI THERE (%s)" % config["next"]
        check("shout calls echo-%s through the editor and shows the answer" % config["next"],
              any(want in (t or "") for t in texts(tree)), texts(tree))
        check("the field keeps its text", find(tree, t="field", id="say")[0].get("value") == "hi there")
        event(lists[0]["id"], "select", 1)
        check("selecting an entity calls selection.set", host.selection == [2], host.selection)
        tree = render()
        check("the list shows the selection", find(tree, t="list")[0].get("selected") == 1, find(tree, t="list"))

        # the echo service
        answer = host.call("plugin.call", {"plugin": hello, "service": "echo-" + lang, "method": "shout", "params": {"text": "abc"}})
        check("echo-%s.shout" % lang, answer == {"text": "ABC (%s)" % lang}, answer)
        error = attempt("unknown service method", lambda: expect_error(host, "plugin.call", {"plugin": hello, "service": "echo-" + lang, "method": "nope", "params": {}}))
        check("unknown service method -> unknown-method", error == "unknown-method", error)

        # command
        mark = len(host.notifications)
        host.call("plugin.command", {"plugin": hello, "command": hello + ".reset"})
        check("reset command -> count: 0", "count: 0" in texts(render()))
        time.sleep(0.05)
        check("the command asked for a re-render (ui.invalidate)",
              any(m["params"].get("plugin") == hello and m["params"].get("view") == "main" for m in host.notified("ui.invalidate", mark)),
              host.notifications[mark:])
        for _ in range(3):
            event("inc", "click")

        # hot reload with an edit
        path = os.path.join(folder, hello, entry)
        with open(path) as file:
            original = file.read()
        check("the demo source contains its title once", original.count(config["title"]) >= 1)

        def reload_cycle(source):
            with open(path, "w") as file:
                file.write(source)
            start = time.perf_counter()
            state = host.call("plugin.saveState", {"plugin": hello})["state"]
            outcome = host.call("plugin.reload", {"plugin": hello}, timeout=30)
            if outcome.get("ok"):
                host.call("plugin.restoreState", {"plugin": hello, "state": state})
            tree = render()
            return state, outcome, tree, time.perf_counter() - start

        state, outcome, tree, seconds = reload_cycle(original.replace(config["title"], config["title"] + " v2"))
        timings["first reload (save, reload, restore, render)"] = seconds
        check("saveState holds count and text", isinstance(state, dict) and state.get("count") == 3 and state.get("say") == "hi there", state)
        check("reload ok", outcome == {"ok": True}, outcome)
        check("the new code answers", config["title"] + " v2" in texts(tree), texts(tree))
        check("the count survived the reload", "count: 3" in texts(tree), texts(tree))
        event("inc", "click")
        check("the new code handles events", "count: 4" in texts(render()))
        runs = []
        for i in range(5):
            _, outcome, tree, seconds = reload_cycle(original.replace(config["title"], "%s v%d" % (config["title"], i + 3)))
            if outcome.get("ok") and "%s v%d" % (config["title"], i + 3) in texts(tree):
                runs.append(seconds)
        check("five more reloads", len(runs) == 5)
        if runs:
            timings["reload, median of 5"] = sorted(runs)[len(runs) // 2]

        # a syntax error keeps the old code
        state, outcome, tree, _ = reload_cycle(original + "\n((( this is not code\n")
        check("a syntax error: reload answers ok: false with the error", outcome.get("ok") is False and bool(outcome.get("error")), outcome)
        print("      error: %s" % outcome.get("error"))
        check("the old code still answers", config["title"] + " v7" in texts(tree) and "count: 4" in texts(tree), texts(tree))
        event("inc", "click")
        check("the old code still counts", "count: 5" in texts(render()))
        state, outcome, tree, _ = reload_cycle(original)
        check("fixed source reloads, count kept", outcome == {"ok": True} and "count: 5" in texts(tree) and config["title"] in texts(tree), texts(tree))

        # a plugin that throws
        error = attempt("plugin throws", lambda: expect_error(host, "plugin.command", {"plugin": probe, "command": "probe.throw"}))
        check("a plugin that throws -> plugin-error", error == "plugin-error", error)
        check("the host is alive after it", "count: 5" in texts(render()))
        error = attempt("unknown plugin", lambda: expect_error(host, "plugin.render", {"plugin": "nobody", "view": "main"}))
        check("unknown plugin -> not-found", error == "not-found", error)
        error = attempt("unknown view", lambda: expect_error(host, "plugin.render", {"plugin": hello, "view": "nope"}))
        check("unknown view -> not-found", error == "not-found", error)
        error = attempt("unknown method", lambda: expect_error(host, "host.dance", {}))
        check("unknown method -> unknown-method", error == "unknown-method", error)
        error = attempt("the broken plugin", lambda: expect_error(host, "plugin.render", {"plugin": "broken", "view": "main"}))
        check("a call to the plugin that never loaded is an error, not a crash", error is not None, error)

        # ping during a busy call
        slow = host.send("plugin.command", {"plugin": probe, "command": "probe.slow"})
        time.sleep(0.2)
        start = time.perf_counter()
        pinged = attempt("ping", lambda: host.call("host.ping", {}, timeout=2))
        ping_seconds = time.perf_counter() - start
        check("ping answers while a plugin is busy", pinged == {} and not slow[0].is_set(), "busy call already done: %s" % slow[0].is_set())
        timings["ping during a busy plugin call"] = ping_seconds
        start = time.perf_counter()
        other = attempt("other plugin during busy", lambda: render())
        check("another plugin renders while one is busy", other is not None and not slow[0].is_set(), "busy call already done: %s" % slow[0].is_set())
        host.wait(slow, timeout=10)
        check("the busy call finishes", True)

        # a service call between two plugins of this host
        host.call("plugin.command", {"plugin": probe, "command": "probe.relay"})
        tree = render(probe)
        check("plugin to plugin inside one host, through the editor", "relay: RELAY (%s)" % lang in texts(tree), texts(tree))
        host.call("plugin.event", {"plugin": probe, "view": "main", "id": "b", "kind": "click"})
        check("inline handler on a node", "relay: inline" in texts(render(probe)), texts(render(probe)))

        # notifications in
        mark = len(host.notifications)
        host.write({"method": "plugin.notify", "params": {"plugin": hello, "topic": "scene.changed", "data": {}}})
        time.sleep(0.3)
        check("scene.changed -> the plugin invalidates its view", len(host.notified("ui.invalidate", mark)) >= 1, host.notifications[mark:])
        subscribed = sorted(p["topic"] for m, p in host.requests if m == "bus.subscribe" and p.get("plugin") == hello)
        check("the host subscribed to the plugin's topics", "scene.changed" in subscribed, subscribed)

        # ---- protocol v0.1 (SDK 0.2) ----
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
            whole = attempt("source list (unpaged)", lambda: ask("list", handle=opened.get("handle"), path="")) or {}
            listing = attempt("source list", lambda: ask("list", handle=opened.get("handle"), path="", limit=1)) or {}
            check("source: list pages (limit 1 -> one item, `next` when there are more) and has folders",
                  len(listing.get("items") or []) == 1 and ("next" in listing) == (len(whole.get("items") or []) > 1)
                  and len(listing.get("folders") or []) >= 1, listing)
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
        start = time.perf_counter()
        for _ in range(200):
            host.call("host.ping")
        timings["ping round trip (mean of 200)"] = (time.perf_counter() - start) / 200
        start = time.perf_counter()
        for _ in range(100):
            render()
        timings["render round trip incl. 2 editor calls (mean of 100)"] = (time.perf_counter() - start) / 100

        check("nothing but protocol messages on stdout", not host.garbage, host.garbage[:3])

        # shutdown
        start = time.perf_counter()
        answer = host.call("host.shutdown", {}, timeout=2)
        try:
            code = host.process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            code = None
        timings["shutdown"] = time.perf_counter() - start
        check("shutdown answers {} and exits 0 within 2 s", answer == {} and code == 0, "exit code %r" % code)
    except Exception as error:
        check("driver ran to the end", False, "%s: %s" % (type(error).__name__, error))
    finally:
        if host.process.poll() is None:
            host.process.kill()
        host.log.close()

    print()
    for name, seconds in timings.items():
        print("%-55s %8.2f ms" % (name, seconds * 1000))
    failed = results.count(False)
    print("\n%s: %d checks, %d failed" % (eco, len(results), failed))
    if failed or args.verbose:
        print("---- host stderr (%s) ----" % log_path)
        with open(log_path, errors="replace") as file:
            print(file.read()[-4000:])
    if args.keep or failed:
        print("project kept: %s" % project)
    else:
        shutil.rmtree(project, ignore_errors=True)
    return 1 if failed else 0


def expect_error(host, method, params):
    try:
        host.call(method, params)
    except RpcError as error:
        return error.code
    return "no error"


if __name__ == "__main__":
    sys.exit(main())
