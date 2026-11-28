#!/usr/bin/env python3
"""Driver for the .NET and JVM extension hosts: plays the editor over the host's stdio (bus protocol v0).

    lockf -k ../../.build.lock python3 hosts/dotnet/test/drive.py --eco dotnet [--cold] [--starts 5] [--keep]
    lockf -k ../../.build.lock python3 hosts/dotnet/test/drive.py --eco jvm

It works on copies of the demo plugin and a probe plugin under hosts/<eco>/test/work/, so the sources it edits for
the reload checks are not the checked-in ones. It triggers real builds (dotnet build / gradle), so it runs under
the build lock as one command. Python 3.9, standard library only. Exit code 0 = every check passed.

Protocol v0.1 (SDK 0.2): the hello plugin's `components` view (v0.1 nodes, a `toggle` event, scene.setComponent /
addComponent / removeComponent / save through the SDK's wrappers), the probe loaded a second time under a library id
(`some-library/probe-<lang>`), and, where the ecosystem has one (`source` below), the example asset source of
examples/sources-in-seven (written with the SDK's helper) called as the registry calls it.
"""
import argparse, json, os, queue, shutil, statistics, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
HOSTS = os.path.dirname(os.path.dirname(HERE))

ECOS = {
    "dotnet": {
        "command": [os.path.join(HOSTS, "dotnet", "run.sh")],
        "demo": os.path.join(HOSTS, "dotnet", "demo", "hello-dotnet"),
        "probe": os.path.join(HOSTS, "dotnet", "test", "probe-dotnet"),
        "work": os.path.join(HOSTS, "dotnet", "test", "work"),
        "lang": "dotnet", "next": "jvm",
        "source": "Hello.cs",
        "title": ("Hello from .NET", "Hello again from .NET"),
        "class_open": "public class Hello : Plugin<HelloState>\n{",
        "syntax_error": "\nthis is not C# {\n",
        "ctor_throw": "\n\tpublic Hello() { throw new InvalidOperationException( \"boom in the constructor\" ); }\n",
        "restore_throw": "\n\tpublic override void RestoreState( System.Text.Json.Nodes.JsonNode? state ) => throw new InvalidOperationException( \"cannot take this state\" );\n",
        "ignore": ("bin", "obj"),
        "build_file": "HelloDotnet.csproj",
        "dep_anchor": '<PackageReference Include="Humanizer.Core" Version="2.14.1" />',
        "dep_add": '\n    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />',
        "dep_use": ("Separator(),", 'Separator(), Text( "second package: " + Newtonsoft.Json.JsonConvert.SerializeObject( new[] { State.Count } ) ),'),
        "lock_file": "packages.lock.json", "dep_lock": "Newtonsoft.Json",
        # (plugin folder, service, kind, location inside it): the example source written with the SDK's helper
        "source_plugin": (os.path.join(HOSTS, "..", "..", "examples", "sources-in-seven", "Editor", "dotnet", "nupkg-source"),
                          "source-nupkg", "nupkg", "fixture/Tiny.Pack.1.0.0.nupkg"),
    },
    "jvm": {
        "command": [os.path.join(HOSTS, "jvm", "run.sh")],
        "demo": os.path.join(HOSTS, "jvm", "demo", "hello-jvm"),
        "probe": os.path.join(HOSTS, "jvm", "test", "probe-jvm"),
        "work": os.path.join(HOSTS, "jvm", "test", "work"),
        "lang": "jvm", "next": "rust",
        "source": os.path.join("src", "main", "java", "hello", "Hello.java"),
        "title": ("Hello from the JVM", "Hello again from the JVM"),
        "class_open": "public class Hello extends Plugin {",
        "syntax_error": "\nthis is not Java {\n",
        "ctor_throw": "\n    public Hello() { throw new IllegalStateException(\"boom in the constructor\"); }\n",
        "restore_throw": "\n    @Override public void restoreState(Object state) { throw new IllegalStateException(\"cannot take this state\"); }\n",
        "ignore": ("build", ".gradle"),
        "build_file": "build.gradle.kts",
        "dep_anchor": 'implementation("org.apache.commons:commons-text:1.12.0")',
        "dep_add": '\n    implementation("com.google.code.gson:gson:2.11.0")',
        "dep_use": ("separator(),", 'separator(), text("second package: " + new com.google.gson.Gson().toJson(java.util.List.of(state.counter.count()))),'),
        "lock_file": "gradle.lockfile", "dep_lock": "com.google.code.gson:gson:2.11.0",
        "source_plugin": (os.path.join(HOSTS, "..", "..", "examples", "sources-in-seven", "Editor", "jvm", "jar-source"),
                          "source-jar", "jar", "fixture/tiny-assets-1.0.0.jar"),
    },
}

ENTITIES = [
    {"id": 1, "name": "Camera", "components": ["Camera"]},
    {"id": 2, "name": "Cube", "components": ["Spinner"]},
    {"id": 3, "name": "Sun", "components": ["Light"]},
]


class BusError(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code, self.message = code, message


class Host:
    """A running host and the editor's side of the bus for it."""

    def __init__(self, cfg, plugins, env_extra=None):
        self.cfg, self.plugins = cfg, plugins
        self.next_id, self.pending, self.lock = 0, {}, threading.Lock()
        self.notifications, self.requests, self.stderr_lines = [], [], []
        self.bus_call_delay = 0.0
        env = dict(os.environ, AGPU_PROJECT=cfg["work"], AGPU_HOST=cfg["lang"], AGPU_BUS_PROTOCOL="0")
        env.pop("AGPU_BUILD_LOCK", None)  # the whole driver runs under the lock
        env.update(env_extra or {})
        self.started = time.perf_counter()
        self.proc = subprocess.Popen(cfg["command"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        threading.Thread(target=self._read, daemon=True).start()
        threading.Thread(target=self._read_err, daemon=True).start()

    # framing: one JSON object per line
    def _send(self, message):
        data = (json.dumps(message, separators=(",", ":")) + "\n").encode()
        with self.lock:
            self.proc.stdin.write(data)
            self.proc.stdin.flush()

    def _read_err(self):
        for line in self.proc.stderr:
            text = line.decode(errors="replace").rstrip()
            self.stderr_lines.append(text)
            if os.environ.get("DRIVE_VERBOSE"):
                print("      | " + text)

    def _read(self):
        for line in self.proc.stdout:
            try:
                message = json.loads(line)
                assert isinstance(message, dict)
            except Exception:
                self.stderr_lines.append("NOT A MESSAGE ON STDOUT: " + line.decode(errors="replace").rstrip())
                self.garbage = True
                continue
            if "method" in message:
                if "id" in message:
                    threading.Thread(target=self._serve, args=(message,), daemon=True).start()
                else:
                    self.notifications.append(message)
            else:
                q = self.pending.pop(message.get("id"), None)
                if q: q.put(message)

    garbage = False

    selection, edits = (), 0       # the stub scene's selection and unsaved edits (v0.1)

    def _serve(self, message):
        """The editor's services, as stubs."""
        method, p = message["method"], message.get("params") or {}
        self.requests.append(message)
        try:
            if "plugin" not in p: raise BusError("bad-params", "params.plugin is missing")
            if method == "scene.entities": result = {"entities": ENTITIES}
            elif method == "scene.get":
                e = next((e for e in ENTITIES if e["id"] == p.get("entity")), None)
                if not e: raise BusError("not-found", "no such entity")
                result = {"id": e["id"], "name": e["name"], "position": [0, 1, 2], "components": {c: {} for c in e["components"]}}
            elif method in ("scene.set", "selection.set", "bus.subscribe", "commands.run"): result = {}
            elif method == "selection.get": result = {"entities": list(self.selection)}
            elif method == "scene.isDirty": result = {"dirty": self.edits > 0, "unsavedEdits": self.edits, "readOnly": False}
            elif method == "scene.components":
                result = {"entity": p.get("entity"), "components": [
                    {"index": 0, "type": "Spinner", "ordinal": 0, "enabled": True, "title": "Spinner", "runs": "GPU",
                     "values": {"Speed": 120, "Axis": [0, 1, 0]}}]}
            elif method == "scene.componentTypes":
                result = {"types": [{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU", "description": "",
                                     "file": "Code/Spinner.gs", "events": [], "fields": []},
                                    {"type": "Bouncer", "title": "Bouncer", "category": "Motion", "runs": "CPU", "description": "",
                                     "file": "Code/Bouncer.gs", "events": [], "fields": []}]}
            elif method == "scene.addComponent": self.edits += 1; result = {"index": 1}
            elif method in ("scene.setComponent", "scene.removeComponent", "scene.moveComponent"): self.edits += 1; result = {}
            elif method == "scene.save": result = {"saved": self.edits > 0, "path": "/project/scene.json"}; self.edits = 0
            elif method == "bus.call":
                if self.bus_call_delay: time.sleep(self.bus_call_delay)
                service = p.get("service")
                provider = next((pl["id"] for pl in self.plugins for s in pl["manifest"].get("provides", []) if s["service"] == service), None)
                if provider:  # route to the provider, as the real bus does
                    result = self.call("plugin.call", {"plugin": provider, "service": service, "method": p.get("method"), "params": p.get("params")})
                elif service == "echo-" + self.cfg["next"]:
                    result = {"text": f"{str((p.get('params') or {}).get('text', '')).upper()} ({self.cfg['next']})"}
                else: raise BusError("unavailable", f"nobody provides {service}")
            else: raise BusError("unknown-method", method)
            self._send({"id": message["id"], "result": result})
        except BusError as e:
            self._send({"id": message["id"], "error": {"code": e.code, "message": e.message}})

    def start_call(self, method, params=None):
        with self.lock:
            self.next_id += 1
            id = self.next_id
        q = queue.Queue()
        self.pending[id] = q
        self._send({"id": id, "method": method, "params": params or {}})
        return q

    def finish(self, q, timeout=120):
        try: message = q.get(timeout=timeout)
        except queue.Empty: raise BusError("timeout", f"no answer in {timeout} s")
        if "error" in message: raise BusError(message["error"].get("code"), message["error"].get("message"))
        return message.get("result")

    def call(self, method, params=None, timeout=120):
        return self.finish(self.start_call(method, params), timeout)

    def init(self):
        result = self.call("host.init", {"protocol": 0, "project": self.cfg["work"], "plugins": self.plugins}, timeout=600)
        self.init_ms = (time.perf_counter() - self.started) * 1000
        return result

    def shutdown(self):
        t = time.perf_counter()
        self.call("host.shutdown", {}, timeout=5)
        code = self.proc.wait(timeout=5)
        return code, (time.perf_counter() - t) * 1000

    def kill(self):
        if self.proc.poll() is None: self.proc.kill()


def find(tree, pred):
    if pred(tree): return tree
    for child in tree.get("children", []):
        hit = find(child, pred)
        if hit: return hit
    return None

def find_all(tree, pred):
    """Every node of a tree that matches (a section's `header` holds nodes too)."""
    out = []
    if isinstance(tree, dict):
        if pred(tree): out.append(tree)
        for child in (tree.get("header") or []) + (tree.get("children") or []): out += find_all(child, pred)
    return out

def texts(tree):
    out = [tree["text"]] if tree.get("t") == "text" else []
    for child in tree.get("children", []): out += texts(child)
    return out


class Checks:
    def __init__(self): self.failed, self.count, self.numbers = [], 0, {}
    def ok(self, name, cond, detail=""):
        self.count += 1
        print(f"  {'PASS' if cond else 'FAIL'}  {name}" + (f"   [{detail}]" if detail and not cond else ""))
        if not cond: self.failed.append(name)
        return cond
    def number(self, name, value, unit="ms"):
        self.numbers[name] = (value, unit)
        print(f"  ....  {name}: {value:.0f} {unit}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--eco", required=True, choices=sorted(ECOS))
    ap.add_argument("--cold", action="store_true", help="delete the plugins' build output first, so init builds everything")
    ap.add_argument("--starts", type=int, default=5, help="how many warm starts to time")
    ap.add_argument("--keep", action="store_true", help="keep build output of the work copies from the last run")
    ap.add_argument("--no-dependency", action="store_true", help="skip the check that adds a package (it may download one)")
    ap.add_argument("--env", action="append", default=[], help="NAME=value for the host's environment")
    args = ap.parse_args()
    cfg = ECOS[args.eco]
    lang, nxt = cfg["lang"], cfg["next"]
    env_extra = dict(e.split("=", 1) for e in args.env)
    c = Checks()

    # Work copies of the plugins (build output of an earlier run is kept unless --cold: that is the incremental case).
    plugins = []
    for src in (cfg["demo"], cfg["probe"]):
        dst = os.path.join(cfg["work"], os.path.basename(src))
        os.makedirs(dst, exist_ok=True)
        for name in os.listdir(dst):
            if name in cfg["ignore"] and not args.cold: continue
            path = os.path.join(dst, name)
            shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)
        for name in os.listdir(src):
            if name in cfg["ignore"]: continue
            s, d = os.path.join(src, name), os.path.join(dst, name)
            shutil.copytree(s, d) if os.path.isdir(s) else shutil.copy2(s, d)
        manifest = json.load(open(os.path.join(dst, "plugin.json")))
        plugins.append({"id": manifest["id"], "dir": dst, "manifest": manifest})
    hello, probe = plugins[0]["id"], plugins[1]["id"]
    # protocol v0.1: a library's plugin has the id <library>/<plugin.json id>; its folder name is the same as the probe's
    library_dir = os.path.join(cfg["work"], "some-library", os.path.basename(cfg["probe"]))
    for name in os.listdir(cfg["probe"]):
        if name in cfg["ignore"]: continue
        os.makedirs(library_dir, exist_ok=True)
        s_, d_ = os.path.join(cfg["probe"], name), os.path.join(library_dir, name)
        shutil.copytree(s_, d_, dirs_exist_ok=True) if os.path.isdir(s_) else shutil.copy2(s_, d_)
    library_probe = "some-library/" + probe
    plugins.append({"id": library_probe, "dir": library_dir, "manifest": dict(plugins[1]["manifest"])})
    source_plugin = cfg.get("source_plugin")
    if source_plugin and os.path.isfile(os.path.join(source_plugin[0], "plugin.json")):
        plugins.append({"id": os.path.basename(source_plugin[0]), "dir": os.path.abspath(source_plugin[0]),
                        "manifest": json.load(open(os.path.join(source_plugin[0], "plugin.json")))})
    else:
        source_plugin = None
    source = os.path.join(plugins[0]["dir"], cfg["source"])
    original = open(source).read()
    # The copies are new files: make sure the first init sees them as newer than any kept build output.
    now = time.time()
    for pl in plugins:
        for root, dirs, files in os.walk(pl["dir"]):
            dirs[:] = [d for d in dirs if d not in cfg["ignore"]]
            for f in files: os.utime(os.path.join(root, f), (now, now))

    def write_source(text):
        open(source, "w").write(text)
        t = time.time() + 1  # mtime strictly after the last build, whatever the file system's resolution
        os.utime(source, (t, t))

    host = None
    try:
        print(f"== {args.eco}: first start (builds the plugins{' from nothing' if args.cold else ''})")
        host = Host(cfg, plugins, env_extra)
        init = host.init()
        c.number("first init, with builds" + (" from nothing (restore + compile)" if args.cold else ""), host.init_ms)
        c.ok("host.init answers runtime, sdk and both plugins ok",
             isinstance(init.get("runtime"), str) and init.get("sdk") and [p.get("ok") for p in init.get("plugins", [])] == [True] * len(plugins), json.dumps(init))
        c.ok("host.init reports sdk 0.2.x", str(init.get("sdk", "")).startswith("0.2."), str(init.get("sdk")))
        print(f"        runtime: {init.get('runtime')}, sdk {init.get('sdk')}")
        code, ms = host.shutdown()
        c.ok("host.shutdown answers and the process exits 0 within 2 s", code == 0 and ms < 2000, f"code {code}, {ms:.0f} ms")

        print(f"== {args.eco}: start-up time (plugins already built), {args.starts} starts")
        times = []
        for _ in range(args.starts):
            h = Host(cfg, plugins, env_extra)
            h.init()
            times.append(h.init_ms)
            h.shutdown()
        c.number("cold start to host.init answered, median", statistics.median(times))
        c.number("cold start to host.init answered, best", min(times))

        print(f"== {args.eco}: the demo plugin")
        host = Host(cfg, plugins, env_extra)
        host.init()
        view = {"plugin": hello, "view": "main"}
        def render(): return host.call("plugin.render", view)["tree"]
        def event(id, kind, value=None):
            p = dict(view, id=id, kind=kind)
            if value is not None: p["value"] = value
            return host.call("plugin.event", p)

        t = time.perf_counter()
        tree = render()
        c.number("first render", (time.perf_counter() - t) * 1000)
        c.ok("render: a column with a title", tree.get("t") == "column" and find(tree, lambda n: n.get("t") == "text" and n.get("style") == "title"))
        c.ok("render: text 'count: 0'", "count: 0" in texts(tree), str(texts(tree)))
        c.ok("render: button inc, field say, button shout", all(find(tree, lambda n, i=i, t=t: n.get("t") == t and n.get("id") == i) for i, t in (("inc", "button"), ("say", "field"), ("shout", "button"))))
        lst = find(tree, lambda n: n.get("t") == "list")
        c.ok("render: a list of the scene's entity names", lst and lst.get("items") == [e["name"] for e in ENTITIES], str(lst))
        c.ok("render: scene.entities was asked with the plugin's id", any(r["method"] == "scene.entities" and r["params"].get("plugin") == hello for r in host.requests))
        print(f"        texts: {texts(tree)}")

        for _ in range(3): event("inc", "click")
        c.ok("inc x3 -> 'count: 3'", "count: 3" in texts(render()), str(texts(render())))

        event("say", "change", "hi there")
        event("shout", "click")
        tree = render()
        c.ok(f"shout calls echo-{nxt} through bus.call and shows the answer", f"HI THERE ({nxt})" in " ".join(texts(tree)), str(texts(tree)))
        c.ok("the field keeps its text", find(tree, lambda n: n.get("id") == "say").get("value") == "hi there")

        event(lst["id"], "select", 1)
        sel = [r for r in host.requests if r["method"] == "selection.set"]
        c.ok("selecting a list row calls selection.set with that entity", sel and sel[-1]["params"].get("entities") == [2] and sel[-1]["params"].get("plugin") == hello, str(sel[-1:] ))

        r = host.call("plugin.call", {"plugin": hello, "service": f"echo-{lang}", "method": "shout", "params": {"text": "abc"}})
        c.ok(f"echo-{lang}.shout answers {{text: 'ABC ({lang})'}}", r == {"text": f"ABC ({lang})"}, str(r))

        host.call("plugin.command", {"plugin": hello, "command": f"{hello}.reset"})
        c.ok("the reset command sets the count to 0", "count: 0" in texts(render()))
        for _ in range(3): event("inc", "click")

        try: host.call("plugin.call", {"plugin": hello, "service": f"echo-{lang}", "method": "nope", "params": {}}); c.ok("an unknown service method is an error", False)
        except BusError as e: c.ok("an unknown service method answers not-found", e.code == "not-found", e.code)
        try: host.call("plugin.render", {"plugin": "nobody", "view": "main"}); c.ok("an unknown plugin is an error", False)
        except BusError as e: c.ok("an unknown plugin answers not-found", e.code == "not-found", e.code)
        try: host.call("host.nonsense", {}); c.ok("an unknown method is an error", False)
        except BusError as e: c.ok("an unknown method answers unknown-method", e.code == "unknown-method", e.code)

        print(f"== {args.eco}: protocol v0.1 (SDK 0.2)")
        # a library's plugin: the id with a `/` is its own plugin, its requests carry the full id
        lib_tree = host.call("plugin.render", {"plugin": library_probe, "view": "main"})["tree"]
        c.ok(f"{library_probe} (a library's plugin, id with a /) renders", "probe" in texts(lib_tree), str(texts(lib_tree)))
        mark = len(host.requests)
        r = host.call("plugin.call", {"plugin": library_probe, "service": probe, "method": "relay", "params": {"text": "lib"}}, timeout=10)
        c.ok("its service call goes out with the full id", r == {"text": f"relayed: LIB ({lang})"} and any(
            m["method"] == "bus.call" and m["params"].get("plugin") == library_probe for m in host.requests[mark:]), str(r))

        # the hello plugin's `components` view: v0.1 nodes and scene methods
        if any(v.get("id") == "components" for v in plugins[0]["manifest"].get("views") or []):
            cview = {"plugin": hello, "view": "components"}
            def components(): return host.call("plugin.render", cview)["tree"]
            def cevent(id, kind, value=None):
                p = dict(cview, id=id, kind=kind)
                if value is not None: p["value"] = value
                return host.call("plugin.event", p)
            def asked(method, since): return [{k: v for k, v in m["params"].items()} for m in host.requests[since:] if m["method"] == method]
            host.selection, host.edits = (2,), 0
            tree = components()
            sections = find_all(tree, lambda n: n.get("t") == "section" and n.get("id") == "c0")
            c.ok("components: a section per component, a runs badge and an enabled toggle in its header",
                 len(sections) == 1 and sections[0].get("title") == "Spinner"
                 and [n.get("t") for n in sections[0].get("header") or []] == ["badge", "toggle"]
                 and sections[0]["header"][0].get("text") == "GPU" and sections[0]["header"][0].get("color") == "green"
                 and sections[0]["header"][1].get("id") == "c0.enabled", json.dumps(sections)[:400])
            speed, axis = find(tree, lambda n: n.get("id") == "c0.Speed"), find(tree, lambda n: n.get("id") == "c0.Axis")
            c.ok("components: a number and a vector for the values", speed and speed.get("t") == "number" and speed.get("value") == 120
                 and axis and axis.get("t") == "vector" and axis.get("value") == [0, 1, 0], f"{speed} {axis}")
            picker = find(tree, lambda n: n.get("t") == "picker" and n.get("id") == "add")
            c.ok("components: the Add component picker lists the types as options",
                 picker and [o.get("value") if isinstance(o, dict) else o for o in picker.get("options") or []] == ["Spinner", "Bouncer"], str(picker))
            c.ok("components: value row, spacer, saved badge, Save button",
                 find(tree, lambda n: n.get("t") == "value" and n.get("label") == "Entity") and find(tree, lambda n: n.get("t") == "spacer")
                 and find(tree, lambda n: n.get("t") == "badge" and n.get("text") == "saved") and find(tree, lambda n: n.get("t") == "button" and n.get("id") == "save"))
            mark = len(host.requests)
            c.ok("a section's toggle event answers {}", cevent("c0", "toggle", False) == {})
            cevent("c0.Speed", "change", 480)
            c.ok("number change -> scene.setComponent", asked("scene.setComponent", mark) == [{"plugin": hello, "entity": 2, "index": 0, "field": "Speed", "value": 480}], str(asked("scene.setComponent", mark)))
            mark = len(host.requests)
            cevent("c0.Axis", "change", [1, 0, 0])
            cevent("c0.enabled", "change", False)
            c.ok("vector change and the header's toggle -> scene.setComponent", asked("scene.setComponent", mark) == [
                {"plugin": hello, "entity": 2, "index": 0, "field": "Axis", "value": [1, 0, 0]},
                {"plugin": hello, "entity": 2, "index": 0, "field": "enabled", "value": False}], str(asked("scene.setComponent", mark)))
            mark = len(host.requests)
            cevent("add", "change", "Bouncer")
            c.ok("picker change -> scene.addComponent", asked("scene.addComponent", mark) == [{"plugin": hello, "entity": 2, "type": "Bouncer"}], str(asked("scene.addComponent", mark)))
            cevent("c0.remove", "click")
            c.ok("Remove -> scene.removeComponent by index", asked("scene.removeComponent", mark) == [{"plugin": hello, "entity": 2, "index": 0}], str(asked("scene.removeComponent", mark)))
            c.ok("the badge counts the unsaved edits", find(components(), lambda n: n.get("t") == "badge" and n.get("text") == "5 unsaved" and n.get("color") == "yellow"))
            cevent("save", "click")
            c.ok("Save -> scene.save, the badge says saved", asked("scene.save", mark) == [{"plugin": hello}]
                 and find(components(), lambda n: n.get("t") == "badge" and n.get("text") == "saved"))
            host.selection = ()
            c.ok("the main view still counts", "count: 3" in texts(render()), str(texts(render())))
        else:
            print(f"        ({hello} has no `components` view yet: v0.1 view checks skipped)")

        # an asset source written with the SDK's helper, called as the registry calls it
        if source_plugin:
            sid, service, kind, location = os.path.basename(source_plugin[0]), source_plugin[1], source_plugin[2], os.path.join(os.path.abspath(source_plugin[0]), source_plugin[3])
            scratch = os.path.join(cfg["work"], "source-check")
            shutil.rmtree(scratch, ignore_errors=True)
            cache, into = os.path.join(scratch, "cache"), os.path.join(scratch, "into")
            os.makedirs(cache); os.makedirs(into)
            def ask(method, **params): return host.call("plugin.call", {"plugin": sid, "service": service, "method": method, "params": params}, timeout=30)
            opened = ask("open", kind=kind, location=location, options={}, cache=cache)
            c.ok("source: open answers a handle and a title", isinstance(opened.get("handle"), str) and bool(opened.get("title")), str(opened))
            root = ask("list", handle=opened["handle"], path="")
            here = "" if root.get("items") else (root.get("folders") or [{"path": ""}])[0]["path"]   # a root of folders only: the first one
            whole = ask("list", handle=opened["handle"], path=here) if here else root
            listing = ask("list", handle=opened["handle"], path=here, limit=1)
            c.ok("source: list pages (limit 1 -> one item, `next` when there are more) and has folders",
                 len(listing.get("items") or []) == 1 and ("next" in listing) == (len(whole.get("items") or []) > 1) and len(root.get("folders") or []) >= 1, str(listing))
            first = (listing.get("items") or [{}])[0]
            fetched = ask("fetch", handle=opened["handle"], ids=[first.get("id")], into=into)
            files = fetched.get("files") or []
            c.ok("source: fetch writes the item's main file under `into`", len(files) == 1 and files[0].get("role") == "main"
                 and os.path.isfile(os.path.join(into, files[0].get("path") or "?")), str(fetched))
            for what, method, params in (("an unknown handle", "list", {"handle": "nope", "path": ""}), ("poll of an unknown job", "poll", {"job": "nope"})):
                try: ask(method, **params); c.ok(f"source: {what} -> not-found", False)
                except BusError as e: c.ok(f"source: {what} -> not-found", e.code == "not-found", e.code)
            c.ok("source: close", ask("close", handle=opened["handle"]) == {})
            shutil.rmtree(scratch, ignore_errors=True)

        print(f"== {args.eco}: ping, slow code, isolation, calls inside one host")
        slow = host.start_call("plugin.call", {"plugin": probe, "service": probe, "method": "sleep", "params": {"ms": 1500}})
        time.sleep(0.2)
        t = time.perf_counter(); host.call("host.ping", {}, timeout=2); ping_ms = (time.perf_counter() - t) * 1000
        t = time.perf_counter(); other = render(); other_ms = (time.perf_counter() - t) * 1000
        still_running = slow.empty()
        c.ok("host.ping answers while a plugin's code is blocked", still_running and ping_ms < 500, f"{ping_ms:.1f} ms, still running: {still_running}")
        c.ok("another plugin renders while that code is blocked", still_running and "count: 3" in texts(other) and other_ms < 1000, f"{other_ms:.1f} ms")
        c.number("ping round trip during the slow call", ping_ms)
        c.ok("the slow call then answers", host.finish(slow, 5) == {"slept": 1500})

        try: host.call("plugin.call", {"plugin": probe, "service": probe, "method": "fail", "params": {"text": "x"}}); c.ok("a plugin that throws is an error", False)
        except BusError as e: c.ok("a plugin that throws answers plugin-error with its message", e.code == "plugin-error" and "on purpose" in e.message, str(e))
        c.ok("the host and the other plugin are unaffected", "count: 3" in texts(render()) and host.call("plugin.render", {"plugin": probe, "view": "main"})["tree"])

        r = host.call("plugin.call", {"plugin": probe, "service": probe, "method": "relay", "params": {"text": "ring"}}, timeout=10)
        c.ok("a plugin awaits a service of another plugin in the same host", r == {"text": f"relayed: RING ({lang})"}, str(r))
        r = host.call("plugin.call", {"plugin": probe, "service": probe, "method": "relayBlocking", "params": {"text": "ring"}}, timeout=10)
        c.ok("the same with a blocking wait, no deadlock", r == {"text": f"relayed blocking: RING ({lang})"}, str(r))

        host.bus_call_delay = 1.0  # the editor is slow to answer bus.call: the plugin waits, the host must not
        event("say", "change", "wait for it")
        shout = host.start_call("plugin.event", dict(view, id="shout", kind="click"))
        time.sleep(0.2)
        t = time.perf_counter(); host.call("host.ping", {}, timeout=2); host.call("plugin.saveState", {"plugin": hello}, timeout=2); wait_ms = (time.perf_counter() - t) * 1000
        c.ok("while a handler waits for the editor, ping and the same plugin's saveState answer", shout.empty() and wait_ms < 500, f"{wait_ms:.1f} ms")
        host.finish(shout, 5)
        host.bus_call_delay = 0.0
        c.ok("and the handler finishes with the answer", f"WAIT FOR IT ({nxt})" in " ".join(texts(render())))

        print(f"== {args.eco}: hot reload with a real source edit")
        old_title, new_title = cfg["title"]
        assert old_title in original and cfg["class_open"] in original
        def reload_cycle(text, restore=True):
            write_source(text)
            t0 = time.perf_counter()
            state = host.call("plugin.saveState", {"plugin": hello})["state"]
            result = host.call("plugin.reload", {"plugin": hello}, timeout=600)
            restore_error = None
            if result.get("ok") and restore:
                try: host.call("plugin.restoreState", {"plugin": hello, "state": state})
                except BusError as e: restore_error = e
            tree = render()
            return state, result, restore_error, tree, (time.perf_counter() - t0) * 1000

        edited = original.replace(old_title, new_title)
        state, result, _, tree, ms = reload_cycle(edited)
        c.ok("saveState returns the count and the field's text", isinstance(state, dict) and (3 in state.values() or (state.get("counter") or {}).get("count") == 3) and "wait for it" in state.values(), json.dumps(state))
        c.ok("plugin.reload answers ok: true", result.get("ok") is True, json.dumps(result))
        c.ok("the new code renders (new title)", new_title in texts(tree), str(texts(tree)))
        c.ok("the state survived: 'count: 3' and the field's text", "count: 3" in texts(tree) and find(tree, lambda n: n.get("id") == "say").get("value") == "wait for it", str(texts(tree)))
        event("inc", "click")
        c.ok("the new code handles events: 'count: 4'", "count: 4" in texts(render()))
        c.number("edit to live (saveState + build + swap + restoreState + render)", ms)
        if "buildMs" in result: c.number("  of which build", result["buildMs"])
        if "swapMs" in result: c.number("  of which swap (load new code, start it, switch)", result["swapMs"])

        reloads = []
        for i in range(3):  # steady state
            _, result, _, tree, ms = reload_cycle(edited.replace(new_title, f"{new_title} {i}"))
            reloads.append((ms, result.get("buildMs", 0), result.get("swapMs", 0)))
            if not (result.get("ok") and f"{new_title} {i}" in texts(tree) and "count: 4" in texts(tree)): c.ok(f"reload {i} keeps working", False, json.dumps(result))
        c.ok("three more edits reload and keep the state", len(reloads) == 3)
        c.number("edit to live, median of 3 more", statistics.median(r[0] for r in reloads))
        c.number("  of which build, median", statistics.median(r[1] for r in reloads))
        c.number("  of which swap, median", statistics.median(r[2] for r in reloads))
        good = edited.replace(new_title, f"{new_title} 2")
        good_title = f"{new_title} 2"

        print(f"== {args.eco}: a compile error keeps the old code")
        write_source(good + cfg["syntax_error"])
        state = host.call("plugin.saveState", {"plugin": hello})["state"]
        pending = host.start_call("plugin.reload", {"plugin": hello})
        during_ok = good_title in texts(render())
        t = time.perf_counter(); host.call("host.ping", {}, timeout=2); ping_ms = (time.perf_counter() - t) * 1000
        still_building = pending.empty()
        result = host.finish(pending, 600)
        print(f"        (the build was {'still running' if still_building else 'already over'} when the old code had answered)")
        c.ok("plugin.reload answers ok: false with the compiler's message", result.get("ok") is False and result.get("error"), json.dumps(result))
        print("        error: " + str(result.get("error", "")).splitlines()[0][:150])
        c.ok("the old code answered while the reload was in progress, and ping too", during_ok and ping_ms < 500, f"during: {during_ok}, ping {ping_ms:.1f} ms")
        tree = render()
        c.ok("the old code still answers after it, state intact", good_title in texts(tree) and "count: 4" in texts(tree), str(texts(tree)))
        event("inc", "click")
        c.ok("and still handles events: 'count: 5'", "count: 5" in texts(render()))

        print(f"== {args.eco}: new code that fails to load, or to take the state, keeps the old code")
        _, result, _, tree, _ = reload_cycle(good.replace(cfg["class_open"], cfg["class_open"] + cfg["ctor_throw"]))
        c.ok("a constructor that throws: ok: false with the message", result.get("ok") is False and "boom" in str(result.get("error")), json.dumps(result))
        c.ok("the old code still answers: 'count: 5'", good_title in texts(tree) and "count: 5" in texts(tree), str(texts(tree)))
        _, result, restore_error, tree, _ = reload_cycle(good.replace(cfg["class_open"], cfg["class_open"] + cfg["restore_throw"]).replace(good_title, "SHOULD NOT SHOW"))
        c.ok("restoreState that throws: plugin-error", result.get("ok") is True and restore_error is not None and restore_error.code == "plugin-error", f"{result} {restore_error}")
        c.ok("the previous code is back with its state: 'count: 5'", good_title in texts(tree) and "count: 5" in texts(tree), str(texts(tree)))

        _, result, _, tree, _ = reload_cycle(good)
        c.ok("fixing the source reloads again, state kept", result.get("ok") is True and "count: 5" in texts(tree), json.dumps(result))

        if not args.no_dependency:
            print(f"== {args.eco}: adding a package (build file edit -> restore through the ecosystem's tool -> reload)")
            build_file = os.path.join(plugins[0]["dir"], cfg["build_file"])
            build_original = open(build_file).read()
            assert cfg["dep_anchor"] in build_original and cfg["dep_use"][0] in good
            open(build_file, "w").write(build_original.replace(cfg["dep_anchor"], cfg["dep_anchor"] + cfg["dep_add"]))
            t = time.time() + 1; os.utime(build_file, (t, t))
            _, result, _, tree, ms = reload_cycle(good.replace(*cfg["dep_use"]))
            c.ok("reload after adding a dependency: ok, and the new package is used", result.get("ok") is True and "second package: [5]" in texts(tree), f"{json.dumps(result)} {texts(tree)}")
            c.ok("the state survived it: 'count: 5'", "count: 5" in texts(tree))
            c.ok("the lock file now pins the new package", cfg["dep_lock"] in open(os.path.join(plugins[0]["dir"], cfg["lock_file"])).read())
            c.number("edit to live with a new package (restore + full build)", ms)
            _, result, _, tree, ms = reload_cycle(good.replace(*cfg["dep_use"]).replace(good_title, good_title + "!"))
            c.ok("the next source edit is a fast reload again", result.get("ok") is True and good_title + "!" in texts(tree), json.dumps(result))
            c.number("edit to live after that", ms)
            print(f"        built with: {result.get('build')}")

        # Retired loads: 4 good reloads, the code that could not take the state, the fix, and 2 for the package check
        # (the one whose constructor threw is dropped silently).
        expected = 6 if args.no_dependency else 8
        deadline = time.time() + 15
        while time.time() < deadline:
            unloaded = sum("is unloaded" in l for l in host.stderr_lines)
            stuck = sum("still referenced" in l for l in host.stderr_lines)
            if unloaded + stuck >= expected: break
            time.sleep(0.25)
        c.ok(f"the old code really leaves memory (all {expected} retired loads were collected)", unloaded == expected and stuck == 0, f"unloaded {unloaded}, stuck {stuck}")
        c.ok("nothing but protocol messages on stdout", not host.garbage)
        c.ok("log.write and ui.invalidate notifications arrived", any(n["method"] == "log.write" for n in host.notifications) and any(n["method"] == "ui.invalidate" for n in host.notifications),
             str(sorted(set(n["method"] for n in host.notifications))))

        code, ms = host.shutdown()
        c.ok("host.shutdown: exit 0 within 2 s", code == 0 and ms < 2000, f"code {code}, {ms:.0f} ms")
        c.number("shutdown", ms)

        h = Host(cfg, plugins, env_extra); h.init(); h.proc.stdin.close()
        try: code = h.proc.wait(timeout=5)
        except subprocess.TimeoutExpired: code = None; h.kill()
        c.ok("the host exits when the editor goes away (stdin closes)", code == 0, f"code {code}")
        host = None
    except Exception as e:
        import traceback; traceback.print_exc()
        c.ok(f"the driver ran to the end ({type(e).__name__}: {e})", False)
        if host:
            print("  host stderr (last lines):")
            for l in host.stderr_lines[-25:]: print("      | " + l)
    finally:
        if host: host.kill()
        if not args.keep and os.path.exists(source): write_source(original)

    print(f"\n{args.eco}: {c.count - len(c.failed)}/{c.count} checks passed")
    for name in c.failed: print(f"  FAILED: {name}")
    print("numbers:")
    for name, (value, unit) in c.numbers.items(): print(f"  {name.strip()}: {value:.0f} {unit}")
    sys.exit(1 if c.failed else 0)


if __name__ == "__main__":
    main()
