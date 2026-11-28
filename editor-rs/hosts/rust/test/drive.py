#!/usr/bin/env python3
"""Drives a compiled demo plugin (hello-rust, hello-go) over bus protocol v0 on its stdio, playing the editor.

  lockf -k editor-rs/.build.lock python3 hosts/rust/test/drive.py rust [--runs 10] [--keep]
  lockf -k editor-rs/.build.lock python3 hosts/rust/test/drive.py go   [--runs 10]

Works on a copy laid out like a project's Editor/<eco>/ folder (under editor-rs/target/compiled-test/<eco>/), so the
demo's sources are never touched. Checks: build, init, render, events, the echo service, a service call that comes
back into the same process, selection, command, notifications, ping during a slow call, hot reload with a real
source edit (state kept), a compile error keeps the old process, a panic in a handler, state that no longer fits,
shutdown, a closed pipe. Then times `--runs` one-line edits: build, swap, total. Python 3.9, standard library only.
Protocol v0.1 (SDK 0.2): the `components` view (v0.1 nodes, a `toggle` event, scene.setComponent / addComponent /
removeComponent / save through the SDK's wrappers), the plugin started under a library id (`some-library/<id>`), and
the example asset source of examples/sources-in-seven (`source_plugin`), built and called as the registry calls it.
"""
import json, os, shutil, subprocess, sys, threading, time, statistics

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", "..", ".."))  # editor-rs

ECOS = {
    "rust": {
        "id": "hello-rust", "lang": "rust", "next": "echo-go",
        "demo": os.path.join(ROOT, "hosts", "rust", "demo", "hello-rust"),
        "build": ["cargo", "build", "-j", "4", "--target-dir", "{plugin}/../target"],
        "command": ["{plugin}/../target/debug/{id}"],
        "source": "src/main.rs",
        "package_line": "heck: ",
        "ignore": ["target"],
        "glue": (".cargo/config.toml", '[patch.crates-io]\nagpu-editor-sdk = {{ path = "{sdk}/rust" }}\n'),
        # (plugin folder, service, kind, location inside it): the example source, built in place
        "source_plugin": (os.path.join(ROOT, "..", "examples", "sources-in-seven", "Editor", "rust", "tar-source"),
                          "source-tar", "tar", "fixture/pack.tar"),
        # v1 -> v2: a new title, and an `inc` that prints to stdout and can panic.
        "edits": [
            ('ui::text("Hello from Rust").title()', 'ui::text("Hello again from Rust").title()'),
            ('            cx.state().counter.count += 1;\n            share_count(cx);\n',
             '            println!("stdout noise");\n            if cx.state().say == "panic" {\n                panic!("boom");\n            }\n'
             '            cx.state().counter.count += 1;\n            share_count(cx);\n'),
        ],
        "title": ("Hello from Rust", "Hello again from Rust"),
        "garbage": "\nthis is not rust {{{\n",
        # one-line edit for the timing loop: {n} changes every run
        "bump": ('ui::button("inc", "+1")', 'ui::button("inc", "+1 (edit {n})")'),
    },
    "go": {
        "id": "hello-go", "lang": "go", "next": "echo-node",
        "demo": os.path.join(ROOT, "hosts", "go", "demo", "hello-go"),
        "build": ["go", "build", "-ldflags=-w", "-o", "{plugin}/.bin/{id}", "."],
        "command": ["{plugin}/.bin/{id}"],
        "source": "main.go",
        "package_line": "humanize: ",
        "ignore": [".bin"],
        "glue": ("go.work", 'go 1.22\n\nuse ./hello-go\n\nreplace agpu.dev/editor => {sdk}/go\n'),
        "source_plugin": (os.path.join(ROOT, "..", "examples", "sources-in-seven", "Editor", "go", "zip-source"),
                          "source-zip", "zip", "fixture/pack.zip"),
        "edits": [
            ('ui.Text("Hello from Go").Title()', 'ui.Text("Hello again from Go").Title()'),
            ('\t\tcx.State.Counter.Count++\n',
             '\t\tfmt.Println("stdout noise")\n\t\tif cx.State.Say == "panic" {\n\t\t\tpanic("boom")\n\t\t}\n\t\tcx.State.Counter.Count++\n'),
        ],
        "title": ("Hello from Go", "Hello again from Go"),
        "garbage": "\nthis is not go {{{\n",
        "bump": ('ui.Button("inc", "+1")', 'ui.Button("inc", "+1 (edit {n})")'),
    },
}

ENTITIES = [
    {"id": 1, "name": "Camera", "components": ["Camera"]},
    {"id": 2, "name": "Cube", "components": ["Spinner"]},
    {"id": 3, "name": "Light", "components": []},
]


class BusErr(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code, self.message = code, message


class Host:
    """One plugin process and the editor's side of the conversation with it."""

    def __init__(self, command, cwd, log):
        self.started = time.perf_counter()
        self.proc = subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
                                     env=dict(os.environ, AGPU_PROJECT=cwd, AGPU_HOST="test", AGPU_BUS_PROTOCOL="0"))
        self.next_id, self.lock, self.wlock = 1, threading.Lock(), threading.Lock()
        self.waiting, self.notes, self.requests = {}, [], []
        self.edits = 0
        self.selection, self.topics, self.slow, self.garbage = [], [], 0.0, 0
        self.lang = None
        threading.Thread(target=self._read, daemon=True).start()

    def _send(self, message):
        with self.wlock:
            self.proc.stdin.write((json.dumps(message) + "\n").encode())
            self.proc.stdin.flush()

    def _read(self):
        for line in self.proc.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                self.garbage += 1
                continue
            if "method" in message:
                if "id" in message:
                    threading.Thread(target=self._serve, args=(message,), daemon=True).start()
                else:
                    with self.lock:
                        self.notes.append(message)
            else:
                with self.lock:
                    slot = self.waiting.get(message.get("id"))
                if slot:
                    slot[1] = message
                    slot[0].set()

    def _serve(self, message):
        """The stub editor: answers the plugin's requests."""
        method, params = message["method"], message.get("params") or {}
        with self.lock:
            self.requests.append(message)
        try:
            if "plugin" not in params:
                raise BusErr("bad-params", "no plugin id in params")
            if method == "scene.entities":
                result = {"entities": ENTITIES}
            elif method == "scene.get":
                found = [e for e in ENTITIES if e["id"] == params.get("entity")]
                if not found:
                    raise BusErr("not-found", "no such entity")
                result = {"id": found[0]["id"], "name": found[0]["name"], "position": [0, 1, 2], "components": {}}
            elif method == "selection.set":
                self.selection = params.get("entities")
                result = {}
            elif method == "selection.get":
                result = {"entities": self.selection}
            elif method == "bus.subscribe":
                self.topics.append(params.get("topic"))
                result = {}
            elif method == "bus.call":
                text = (params.get("params") or {}).get("text", "")
                if text == "slow":
                    time.sleep(self.slow)
                if text == "missing":
                    raise BusErr("unavailable", "nobody provides it")
                # The provider calls back into the caller's own echo service before it answers: the plugin must
                # serve that call while its handler is still waiting for this one.
                back = self.call("plugin.call", {"service": "echo-" + self.lang, "method": "shout", "params": {"text": text}})
                result = {"text": back["text"] + " via " + params.get("service", "?")}
            elif method == "commands.run":
                result = {}
            # ---- v0.1: a stub scene with one Spinner on every entity ----
            elif method == "scene.isDirty":
                result = {"dirty": self.edits > 0, "unsavedEdits": self.edits, "readOnly": False}
            elif method == "scene.components":
                result = {"entity": params.get("entity"), "components": [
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
            else:
                raise BusErr("unknown-method", method)
            self._send({"id": message["id"], "result": result})
        except BusErr as error:
            self._send({"id": message["id"], "error": {"code": error.code, "message": error.message}})

    def call(self, method, params=None, timeout=5.0):
        with self.lock:
            ident = self.next_id
            self.next_id += 1
            slot = [threading.Event(), None]
            self.waiting[ident] = slot
        params = dict(params or {})
        if method.startswith("plugin."):
            params.setdefault("plugin", self.plugin)
        self._send({"id": ident, "method": method, "params": params})
        if not slot[0].wait(timeout):
            raise BusErr("timeout", f"no answer to {method} in {timeout} s")
        answer = slot[1]
        if answer.get("error"):
            raise BusErr(answer["error"].get("code"), answer["error"].get("message"))
        return answer.get("result")

    def burst(self, requests, timeout=5.0):
        """Several requests written back to back in one write, as the editor does within a frame; waits for all."""
        slots, lines = [], []
        with self.lock:
            for method, params in requests:
                slot = [threading.Event(), None]
                self.waiting[self.next_id] = slot
                lines.append(json.dumps({"id": self.next_id, "method": method, "params": dict(params, plugin=self.plugin)}))
                self.next_id += 1
                slots.append(slot)
        with self.wlock:
            self.proc.stdin.write(("\n".join(lines) + "\n").encode())
            self.proc.stdin.flush()
        return all(slot[0].wait(timeout) and not slot[1].get("error") for slot in slots)

    def notify(self, method, params):
        self._send({"method": method, "params": dict(params, plugin=self.plugin)})

    def init(self, plugin, directory, project):
        self.plugin = plugin
        with open(os.path.join(directory, "plugin.json")) as f:
            manifest = json.load(f)
        return self.call("host.init", {"protocol": 0, "project": project,
                                       "plugins": [{"id": plugin, "dir": directory, "manifest": manifest}]}, timeout=10)

    def render(self):
        return self.call("plugin.render", {"view": "main"})["tree"]

    def event(self, ident, kind, value=None):
        params = {"view": "main", "id": ident, "kind": kind}
        if value is not None:
            params["value"] = value
        return self.call("plugin.event", params)

    def wait_note(self, method, timeout=2.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.lock:
                for note in self.notes:
                    if note["method"] == method:
                        self.notes.remove(note)
                        return note
            time.sleep(0.005)
        return None

    def shutdown(self):
        """host.shutdown; returns (exit code, seconds until the process was gone)."""
        start = time.perf_counter()
        self.call("host.shutdown", {}, timeout=2)
        try:
            code = self.proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            return None, 2.0
        return code, time.perf_counter() - start

    def kill(self):
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait()


def nodes(tree):
    yield tree
    for child in tree.get("children", []):
        yield from nodes(child)


def by_id(tree, ident):
    return next((n for n in nodes(tree) if n.get("id") == ident), None)


def texts(tree):
    return [n.get("text", "") for n in nodes(tree) if n.get("t") == "text"]


def count_of(tree):
    line = next((t for t in texts(tree) if t.startswith("count: ")), "count: ?")
    return line[len("count: "):]


class Run:
    def __init__(self, eco, runs, keep):
        self.cfg, self.runs, self.keep = ECOS[eco], runs, keep
        self.eco, self.failed, self.passed = eco, [], 0
        self.work = os.path.join(ROOT, "target", "compiled-test", eco)
        self.plugin = os.path.join(self.work, self.cfg["id"])
        self.hosts = []
        self.log = None

    def check(self, name, ok, detail=""):
        if ok:
            self.passed += 1
        else:
            self.failed.append(name)
        print(("  ok    " if ok else "  FAIL  ") + name + (f"  [{detail}]" if detail else ""), flush=True)
        return ok

    def expand(self, words):
        return [w.replace("{plugin}", self.plugin).replace("{id}", self.cfg["id"]) for w in words]

    def prepare(self):
        cfg = self.cfg
        os.makedirs(self.work, exist_ok=True)
        if os.path.isdir(self.plugin):
            shutil.rmtree(self.plugin)
        shutil.copytree(cfg["demo"], self.plugin, ignore=shutil.ignore_patterns(*cfg["ignore"]))
        glue, text = cfg["glue"]
        os.makedirs(os.path.dirname(os.path.join(self.work, glue)) or self.work, exist_ok=True)
        with open(os.path.join(self.work, glue), "w") as f:
            f.write(text.format(sdk=os.path.join(ROOT, "sdk")))
        self.log = open(os.path.join(self.work, "stderr.log"), "wb")
        with open(os.path.join(self.plugin, cfg["source"])) as f:
            self.original = f.read()

    def write_source(self, text):
        # Written, not copied: a copy keeps the old modification time and the build would see nothing new.
        with open(os.path.join(self.plugin, self.cfg["source"]), "w") as f:
            f.write(text)

    def build(self):
        start = time.perf_counter()
        done = subprocess.run(self.expand(self.cfg["build"]), cwd=self.plugin, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        return done.returncode == 0, time.perf_counter() - start, done.stdout.decode(errors="replace")

    def start(self):
        host = Host(self.expand(self.cfg["command"]), self.plugin, self.log)
        host.lang = self.cfg["lang"]
        self.hosts.append(host)
        return host

    def swap(self, old):
        """The per-plugin reload after a good build: save on the old, start the new, restore, shut the old down."""
        start = time.perf_counter()
        state = old.call("plugin.saveState")["state"]
        new = self.start()
        new.init(self.cfg["id"], self.plugin, self.work)
        new.call("plugin.restoreState", {"state": state})
        tree = new.render()
        live = time.perf_counter() - start
        code, gone = old.shutdown()
        return new, tree, live, code, gone

    def main(self):
        cfg = self.cfg
        print(f"== {cfg['id']}: {self.plugin}")
        self.prepare()
        ok, seconds, output = self.build()
        if not self.check("the plugin builds", ok, f"{seconds:.2f} s"):
            print(output)
            return
        binary = self.expand(cfg["command"])[0]
        print(f"        binary: {os.path.getsize(binary) / 1e6:.2f} MB")

        host = self.start()
        answer = host.init(cfg["id"], self.plugin, self.work)
        self.init_answer = answer
        first = host.started
        self.check("host.init answers with runtime, sdk and the plugin ok",
                   answer.get("plugins") == [{"id": cfg["id"], "ok": True}] and answer.get("runtime", "").startswith(cfg["lang"]) and bool(answer.get("sdk")),
                   f"{answer.get('runtime')}, sdk {answer.get('sdk')}, {1000 * (time.perf_counter() - first):.0f} ms after spawn")
        deadline = time.time() + 2
        while "scene.changed" not in host.topics and time.time() < deadline:
            time.sleep(0.01)
        self.check("it subscribes to scene.changed", "scene.changed" in host.topics)

        tree = host.render()
        self.check("render: a column with a title", tree.get("t") == "column" and any(n.get("style") == "title" for n in nodes(tree)))
        self.check("render: inc, say, shout and count: 0",
                   by_id(tree, "inc") and by_id(tree, "inc")["t"] == "button" and by_id(tree, "say") and by_id(tree, "say")["t"] == "field"
                   and by_id(tree, "shout") and count_of(tree) == "0")
        entity_list = next((n for n in nodes(tree) if n.get("t") == "list"), {})
        self.check("render: the list holds the scene's entity names", entity_list.get("items") == [e["name"] for e in ENTITIES], str(entity_list.get("items")))
        package = next((t for t in texts(tree) if t.startswith(cfg["package_line"])), None)
        self.check("render: a line made with the third-party package", package is not None, package or "")

        for _ in range(3):
            host.event("inc", "click")
        self.check("inc x3 -> count: 3", count_of(host.render()) == "3")

        host.event("say", "change", "hello world")
        tree = host.render()
        self.check("the field keeps its text", by_id(tree, "say").get("value") == "hello world")
        # Events sent back to back must be applied in arrival order (typing fast: "r", "ri", "rin", "ring").
        ordered, answered = 0, True
        for round_ in range(40):
            typed = [f"round {round_} " + "ring"[:n] for n in range(1, 5)]
            answered &= host.burst([("plugin.event", {"view": "main", "id": "say", "kind": "change", "value": text}) for text in typed]
                                   + [("plugin.event", {"view": "main", "id": "inc", "kind": "click"})])
            ordered += by_id(host.render(), "say").get("value") == typed[-1]
        self.check("40 bursts of 4 field changes + a click: the last value typed is the state every time", answered and ordered == 40, f"{ordered}/40")
        self.check("and no click was lost", count_of(host.render()) == "43")
        host.call("plugin.command", {"command": cfg["id"] + ".reset"})
        for _ in range(3):
            host.event("inc", "click")
        host.event("say", "change", "hello world")
        host.event("shout", "click")
        tree = host.render()
        want = f"HELLO WORLD ({cfg['lang']}) via {cfg['next']}"
        self.check("shout calls the next echo service, which calls back into this process meanwhile", any(want in t for t in texts(tree)), str(texts(tree)))
        host.event("say", "change", "missing")
        host.event("shout", "click")
        self.check("a failed service call is shown, not fatal", any("unavailable" in t for t in texts(host.render())))

        answer = host.call("plugin.call", {"service": "echo-" + cfg["lang"], "method": "shout", "params": {"text": "abc"}})
        self.check("the echo service answers", answer == {"text": f"ABC ({cfg['lang']})"}, json.dumps(answer))
        for params, code, name in [({"service": "echo-" + cfg["lang"], "method": "nope", "params": {}}, "unknown-method", "an unknown service method"),
                                   ({"service": "nope", "method": "shout", "params": {}}, "not-found", "an unknown service"),
                                   ({"service": "echo-" + cfg["lang"], "method": "shout", "params": {"text": 5}}, "bad-params", "bad service params")]:
            try:
                host.call("plugin.call", params)
                self.check(f"{name} is {code}", False, "no error")
            except BusErr as error:
                self.check(f"{name} is {code}", error.code == code, str(error))
        for method, params, code in [("plugin.render", {"view": "nope"}, "not-found"), ("plugin.nope", {}, "unknown-method"), ("plugin.command", {"command": "nope"}, "not-found")]:
            try:
                host.call(method, params)
                self.check(f"{method} {params} is {code}", False, "no error")
            except BusErr as error:
                self.check(f"{method} {json.dumps(params)} is {code}", error.code == code, str(error))
        self.check("an event nobody handles answers {}", host.event("nobody", "click") == {})

        host.event(entity_list.get("id"), "select", 1)
        self.check("selecting a row calls selection.set", host.selection == [ENTITIES[1]["id"]], str(host.selection))

        host.notes.clear()
        host.call("plugin.command", {"command": cfg["id"] + ".reset"})
        note = host.wait_note("ui.invalidate")
        self.check("the reset command zeroes the count and invalidates the view",
                   count_of(host.render()) == "0" and note is not None and note["params"].get("view") == "main" and note["params"].get("plugin") == cfg["id"])
        host.notify("plugin.notify", {"topic": "scene.changed", "data": {}})
        self.check("scene.changed makes it ask for a render", host.wait_note("ui.invalidate") is not None)
        self.check("host.init reports sdk 0.2.x", str(self.init_answer.get("sdk", "")).startswith("0.2."), str(self.init_answer.get("sdk")))
        self.v01(host)

        for _ in range(3):
            host.event("inc", "click")
        host.event("say", "change", "slow")
        host.slow = 1.5
        worker = threading.Thread(target=lambda: host.event("shout", "click"))
        begin = time.perf_counter()
        worker.start()
        time.sleep(0.2)
        pings = []
        for _ in range(5):
            t0 = time.perf_counter()
            host.call("host.ping", {}, timeout=2)
            pings.append(time.perf_counter() - t0)
        tree = host.render()
        during = time.perf_counter() - begin
        worker.join()
        self.check("ping and render answer while a handler waits 1.5 s for a slow service",
                   max(pings) < 0.2 and during < 1.4 and count_of(tree) == "3", f"ping {1000 * statistics.median(pings):.2f} ms, slow call took {time.perf_counter() - begin:.2f} s")

        state = host.call("plugin.saveState")["state"]
        self.check("saveState holds the count and the field's text", isinstance(state, dict) and state.get("say") == "slow"
                   and (state.get("counter") or {}).get("count") == 3, json.dumps(state))

        # Hot reload with a real edit.
        edited = self.original
        for old, new in cfg["edits"]:
            if old not in edited:
                self.check("the test's edit applies to the demo source", False, old)
                return
            edited = edited.replace(old, new)
        self.write_source(edited)
        ok, build_s, output = self.build()
        if not self.check("the edited source builds", ok, f"{build_s:.2f} s"):
            print(output)
            return
        old = host
        host, tree, live, code, gone = self.swap(old)
        self.check("after the reload the new code runs and the state is kept",
                   cfg["title"][1] in texts(tree) and count_of(tree) == "3" and by_id(tree, "say").get("value") == "slow",
                   f"build {build_s:.2f} s + swap {1000 * live:.0f} ms")
        self.check("the old process answers host.shutdown and exits 0", code == 0, f"gone {1000 * gone:.0f} ms after the request")

        # A compile error: the build fails, nothing is swapped, the running process keeps answering.
        self.write_source(edited + cfg["garbage"])
        ok, seconds, output = self.build()
        self.check("a compile error fails the build", not ok, f"{seconds:.2f} s")
        host.event("inc", "click")
        self.check("after the failed build the running process still answers", count_of(host.render()) == "4" and host.proc.poll() is None)
        self.write_source(edited)

        # stdout noise and a panic in a handler (both in the edited `inc`).
        self.check("a print to stdout in a handler does not reach the protocol", host.garbage == 0)
        host.event("say", "change", "panic")
        try:
            host.event("inc", "click")
            self.check("a panic in a handler is a plugin-error", False, "no error")
        except BusErr as error:
            self.check("a panic in a handler is a plugin-error", error.code == "plugin-error" and "boom" in error.message, str(error))
        host.call("host.ping", {})
        host.event("say", "change", "fine")
        host.event("inc", "click")
        tree = host.render()
        self.check("after the panic the process serves on, state intact", count_of(tree) == "5" and by_id(tree, "say").get("value") == "fine" and host.proc.poll() is None)

        # A saved state that no longer fits: what fits is kept.
        keys = {k.lower(): k for k in host.call("plugin.saveState")["state"]}
        # the counter is a struct now ({"counter": {"count", "resets"}}): a string where it was, and a field gone
        host.call("plugin.restoreState", {"state": {keys["counter"]: "seven", keys["say"]: "kept", "gone": 1}})
        tree = host.render()
        self.check("a state that no longer fits restores what fits", by_id(tree, "say").get("value") == "kept" and count_of(tree) in ("5", "0"), f"count: {count_of(tree)}")
        host.call("plugin.restoreState", {"state": None})
        self.check("a null state restores nothing", by_id(host.render(), "say").get("value") == "kept")

        # Timing: one-line edits, the reload exactly as the editor drives it.
        builds, swaps, totals = [], [], []
        old_text, new_text = cfg["bump"]
        for n in range(1, self.runs + 1):
            self.write_source(edited.replace(old_text, new_text.replace("{n}", str(n))))
            begin = time.perf_counter()
            ok, build_s, output = self.build()
            if not ok:
                self.check(f"timing edit {n} builds", False)
                print(output)
                break
            host, tree, live, code, gone = self.swap(host)
            total = time.perf_counter() - begin
            if by_id(tree, "inc").get("text") != f"+1 (edit {n})" or code != 0:
                self.check(f"timing edit {n} is live", False, str(by_id(tree, "inc")))
                break
            builds.append(build_s), swaps.append(live), totals.append(total)
        if totals:
            self.check(f"{len(totals)} one-line edits went live with their state", by_id(tree, "say").get("value") == "kept")
            ms = lambda xs: f"median {1000 * statistics.median(xs):.0f} ms (min {1000 * min(xs):.0f}, max {1000 * max(xs):.0f})"
            print(f"        edit-to-live: {ms(totals)}")
            print(f"        build:        {ms(builds)}")
            print(f"        swap:         {ms(swaps)}   (saveState, spawn, host.init, restoreState, first render)")

        code, gone = host.shutdown()
        self.check("host.shutdown: exit 0", code == 0, f"{1000 * gone:.0f} ms")
        orphan = self.start()
        orphan.init(cfg["id"], self.plugin, self.work)
        orphan.proc.stdin.close()
        try:
            code = orphan.proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            code = None
        self.check("a closed pipe (the editor died) ends the process", code == 0, f"exit {code}")

    def v01(self, host):
        """Protocol v0.1: the components view, a library id, the example source."""
        cfg = self.cfg
        manifest = json.load(open(os.path.join(self.plugin, "plugin.json")))
        if any(v.get("id") == "components" for v in manifest.get("views") or []):
            def components():
                return host.call("plugin.render", {"view": "components"})["tree"]

            def event(ident, kind, value=None):
                params = {"view": "components", "id": ident, "kind": kind}
                if value is not None:
                    params["value"] = value
                return host.call("plugin.event", params)

            def asked(method, since):
                with host.lock:
                    return [m["params"] for m in host.requests[since:] if m["method"] == method]

            def all_nodes(tree):
                yield tree
                for child in (tree.get("header") or []) + (tree.get("children") or []):
                    yield from all_nodes(child)

            def find(tree, **want):
                return [n for n in all_nodes(tree) if all(n.get(k) == v for k, v in want.items())]

            plugin = cfg["id"]
            host.selection, host.edits = [2], 0
            tree = components()
            sections = find(tree, t="section", id="c0")
            self.check("components: a section per component, a runs badge and an enabled toggle in its header",
                       len(sections) == 1 and sections[0].get("title") == "Spinner"
                       and [n.get("t") for n in sections[0].get("header") or []] == ["badge", "toggle"]
                       and sections[0]["header"][0].get("text") == "GPU" and sections[0]["header"][0].get("color") == "green"
                       and sections[0]["header"][1].get("id") == "c0.enabled", json.dumps(sections)[:300])
            speed, axis = find(tree, id="c0.Speed"), find(tree, id="c0.Axis")
            self.check("components: a number and a vector for the values",
                       len(speed) == 1 and speed[0]["t"] == "number" and speed[0].get("value") == 120
                       and len(axis) == 1 and axis[0]["t"] == "vector" and axis[0].get("value") == [0, 1, 0], f"{speed} {axis}")
            pickers = find(tree, t="picker", id="add")
            self.check("components: the Add component picker lists the types as options",
                       len(pickers) == 1 and [o.get("value") if isinstance(o, dict) else o for o in pickers[0].get("options") or []] == ["Spinner", "Bouncer"], str(pickers))
            self.check("components: value row, spacer, saved badge, Save button",
                       any(n.get("label") == "Entity" for n in find(tree, t="value")) and len(find(tree, t="spacer")) == 1
                       and len(find(tree, t="badge", text="saved")) == 1 and len(find(tree, t="button", id="save")) == 1)
            with host.lock:
                mark = len(host.requests)
            self.check("a section's toggle event answers {}", event("c0", "toggle", False) == {})
            event("c0.Speed", "change", 480)
            self.check("number change -> scene.setComponent", asked("scene.setComponent", mark) == [{"plugin": plugin, "entity": 2, "index": 0, "field": "Speed", "value": 480}], str(asked("scene.setComponent", mark)))
            with host.lock:
                mark = len(host.requests)
            event("c0.Axis", "change", [1, 0, 0])
            event("c0.enabled", "change", False)
            self.check("vector change and the header's toggle -> scene.setComponent", asked("scene.setComponent", mark) == [
                {"plugin": plugin, "entity": 2, "index": 0, "field": "Axis", "value": [1, 0, 0]},
                {"plugin": plugin, "entity": 2, "index": 0, "field": "enabled", "value": False}], str(asked("scene.setComponent", mark)))
            with host.lock:
                mark = len(host.requests)
            event("add", "change", "Bouncer")
            self.check("picker change -> scene.addComponent", asked("scene.addComponent", mark) == [{"plugin": plugin, "entity": 2, "type": "Bouncer"}], str(asked("scene.addComponent", mark)))
            event("c0.remove", "click")
            self.check("Remove -> scene.removeComponent by index", asked("scene.removeComponent", mark) == [{"plugin": plugin, "entity": 2, "index": 0}], str(asked("scene.removeComponent", mark)))
            self.check("the badge counts the unsaved edits", len(find(components(), t="badge", text="5 unsaved", color="yellow")) == 1)
            event("save", "click")
            self.check("Save -> scene.save, the badge says saved", asked("scene.save", mark) == [{"plugin": plugin}]
                       and len(find(components(), t="badge", text="saved")) == 1)
            host.selection = []
        else:
            print(f"        ({cfg['id']} has no `components` view yet: v0.1 view checks skipped)")

        # a library's plugin: the id with a `/` on the bus is the one it uses for everything
        library_id = "some-library/" + cfg["id"]
        other = self.start()
        answer = other.init(library_id, self.plugin, self.work)
        self.check(f"started as {library_id}: init ok", answer.get("plugins") == [{"id": library_id, "ok": True}], json.dumps(answer))
        other.render()
        other.call("plugin.command", {"command": cfg["id"] + ".reset"})
        note = other.wait_note("ui.invalidate")
        with other.lock:
            ids = {m["params"].get("plugin") for m in other.requests}
        self.check("its requests and notifications carry the full id", ids == {library_id} and note is not None and note["params"].get("plugin") == library_id, f"{ids} {note}")
        other.shutdown()

        # the example source of examples/sources-in-seven, built in place and called as the registry calls it
        source = cfg.get("source_plugin")
        if source and os.path.isfile(os.path.join(source[0], "plugin.json")):
            folder, service, kind, location = os.path.normpath(source[0]), source[1], source[2], os.path.join(os.path.normpath(source[0]), source[3])
            sid = json.load(open(os.path.join(folder, "plugin.json")))["id"]
            expand = lambda words: [w.replace("{plugin}", folder).replace("{id}", sid) for w in words]
            built = subprocess.run(expand(cfg["build"]), cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            if not self.check(f"the example source {sid} builds", built.returncode == 0):
                print(built.stdout.decode(errors="replace")[-2000:])
                return
            src = Host(expand(cfg["command"]), folder, self.log)
            src.lang = cfg["lang"]
            self.hosts.append(src)
            src.init(sid, folder, self.work)
            scratch = os.path.join(self.work, "source-check")
            shutil.rmtree(scratch, ignore_errors=True)
            cache, into = os.path.join(scratch, "cache"), os.path.join(scratch, "into")
            os.makedirs(cache)
            os.makedirs(into)
            ask = lambda method, **params: src.call("plugin.call", {"service": service, "method": method, "params": params}, timeout=30)
            opened = ask("open", kind=kind, location=location, options={}, cache=cache)
            self.check("source: open answers a handle and a title", isinstance(opened.get("handle"), str) and bool(opened.get("title")), json.dumps(opened))
            root = ask("list", handle=opened["handle"], path="")
            here = "" if root.get("items") else (root.get("folders") or [{"path": ""}])[0]["path"]
            whole = ask("list", handle=opened["handle"], path=here) if here else root
            listing = ask("list", handle=opened["handle"], path=here, limit=1)
            self.check("source: list pages (limit 1 -> one item, `next` when there are more) and has folders",
                       len(listing.get("items") or []) == 1 and ("next" in listing) == (len(whole.get("items") or []) > 1) and len(root.get("folders") or []) >= 1, json.dumps(listing))
            first = (listing.get("items") or [{}])[0]
            fetched = ask("fetch", handle=opened["handle"], ids=[first.get("id")], into=into)
            files = fetched.get("files") or []
            self.check("source: fetch writes the item's main file under `into`", len(files) == 1 and files[0].get("role") == "main"
                       and os.path.isfile(os.path.join(into, files[0].get("path") or "?")), json.dumps(fetched))
            for what, method, params in (("an unknown handle", "list", {"handle": "nope", "path": ""}), ("poll of an unknown job", "poll", {"job": "nope"})):
                try:
                    ask(method, **params)
                    self.check(f"source: {what} -> not-found", False, "no error")
                except BusErr as error:
                    self.check(f"source: {what} -> not-found", error.code == "not-found", str(error))
            self.check("source: close", ask("close", handle=opened["handle"]) == {})
            src.shutdown()
            shutil.rmtree(scratch, ignore_errors=True)

    def finish(self):
        for host in self.hosts:
            host.kill()
        if self.log:
            self.log.close()
        if not self.keep and hasattr(self, "original"):
            self.write_source(self.original)
        print(f"== {self.cfg['id']}: {self.passed} passed, {len(self.failed)} failed" + ("" if not self.failed else ": " + "; ".join(self.failed)))
        return 1 if self.failed else 0


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args or args[0] not in ECOS:
        sys.exit(__doc__)
    runs = int(args[args.index("--runs") + 1]) if "--runs" in args else 10
    run = Run(args[0], runs, "--keep" in args)
    try:
        run.main()
    except Exception as error:  # a check that could not even run
        import traceback
        traceback.print_exc()
        run.failed.append(f"aborted: {error}")
    sys.exit(run.finish())
