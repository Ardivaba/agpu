#!/usr/bin/env python3
"""A Kotlin plugin on the JVM host: load, render, events, the echo service, a hot reload with a source edit, a
compile error. Gradle compiles Kotlin (first run downloads the Kotlin Gradle plugin), so run it under the build lock:

    lockf -k ../../.build.lock python3 hosts/jvm/test/kotlin.py
"""
import json, os, shutil, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "dotnet", "test"))
import drive

cfg = dict(drive.ECOS["jvm"])
src = os.path.join(HERE, "hello-kotlin")
dst = os.path.join(cfg["work"], "hello-kotlin")
os.makedirs(dst, exist_ok=True)
for name in os.listdir(dst):
    if name in ("build", ".gradle", ".kotlin"): continue
    p = os.path.join(dst, name); shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
for name in os.listdir(src):
    if name in ("build", ".gradle", ".kotlin"): continue
    s, d = os.path.join(src, name), os.path.join(dst, name)
    shutil.copytree(s, d) if os.path.isdir(s) else shutil.copy2(s, d)
manifest = json.load(open(os.path.join(dst, "plugin.json")))
plugins = [{"id": manifest["id"], "dir": dst, "manifest": manifest}]
source = os.path.join(dst, manifest["entry"])
original = open(source).read()
c = drive.Checks()
host = drive.Host(cfg, plugins)
try:
    init = host.init()
    c.number("init (Gradle sync + Kotlin compile when stale)", host.init_ms)
    c.ok("host.init loads the Kotlin plugin", init["plugins"] == [{"id": "hello-kotlin", "ok": True}], json.dumps(init))
    view = {"plugin": "hello-kotlin", "view": "main"}
    render = lambda: host.call("plugin.render", view)["tree"]
    tree = render()
    print("        texts:", drive.texts(tree))
    c.ok("render: title, count, list of entity names", "Hello from Kotlin" in drive.texts(tree) and "count: 0" in drive.texts(tree)
         and drive.find(tree, lambda n: n.get("t") == "list")["items"] == [e["name"] for e in drive.ENTITIES])
    section = drive.find(tree, lambda n: n.get("t") == "section")
    c.ok("v0.1 nodes from Kotlin: a section with a badge in its header, a vector, a value row",
         section and [n.get("t") for n in section.get("header") or []] == ["badge"] and section["header"][0].get("color") == "purple"
         and [n.get("t") for n in section.get("children") or []] == ["vector", "value"] and section["children"][0].get("value") == [0, 1, 0]
         and section["children"][1].get("text") == "saved", json.dumps(section))
    c.ok("a v0.1 scene call from Kotlin: scene.isDirty", any(r["method"] == "scene.isDirty" for r in host.requests))
    for _ in range(3): host.call("plugin.event", dict(view, id="inc", kind="click"))
    host.call("plugin.event", dict(view, id="say", kind="change", value="from kotlin"))
    c.ok("lambdas as handlers: 'count: 3'", "count: 3" in drive.texts(render()))
    host.call("plugin.event", dict(view, id="entities", kind="select", value=2))
    c.ok("a handler that calls the editor: selection.set [3]", any(r["method"] == "selection.set" and r["params"]["entities"] == [3] for r in host.requests))
    r = host.call("plugin.call", {"plugin": "hello-kotlin", "service": "echo-kotlin", "method": "shout", "params": {"text": "abc"}})
    c.ok("@Service on a Kotlin function", r == {"text": "ABC (kotlin)"}, str(r))
    state = host.call("plugin.saveState", {"plugin": "hello-kotlin"})["state"]
    c.ok("@State on a Kotlin property is saved", state == {"count": 3, "say": "from kotlin"}, json.dumps(state))

    def edit(text):
        open(source, "w").write(text); t = time.time() + 1; os.utime(source, (t, t))
        t0 = time.perf_counter()
        state = host.call("plugin.saveState", {"plugin": "hello-kotlin"})["state"]
        result = host.call("plugin.reload", {"plugin": "hello-kotlin"}, timeout=600)
        if result.get("ok"): host.call("plugin.restoreState", {"plugin": "hello-kotlin", "state": state})
        return result, render(), (time.perf_counter() - t0) * 1000
    result, tree, ms = edit(original.replace("Hello from Kotlin", "Hello again from Kotlin"))
    c.ok("hot reload of a Kotlin edit keeps the state", result.get("ok") is True and "Hello again from Kotlin" in drive.texts(tree) and "count: 3" in drive.texts(tree), f"{result} {drive.texts(tree)}")
    c.number("edit to live (Gradle compiles Kotlin, no daemon)", ms)
    print("        built with:", result.get("build"))
    result, tree, ms = edit(original + "\nthis is not Kotlin {\n")
    c.ok("a Kotlin compile error keeps the old code", result.get("ok") is False and "Hello again from Kotlin" in drive.texts(tree) and "count: 3" in drive.texts(tree), str(result))
    print("        error:", str(result.get("error")).splitlines()[0][:160])
    code, ms = host.shutdown()
    c.ok("shutdown exits 0", code == 0)
    host = None
except Exception as e:
    import traceback; traceback.print_exc()
    c.ok(f"ran to the end ({e})", False)
    for l in host.stderr_lines[-30:]: print("      | " + l)
finally:
    if host: host.kill()
print(f"\nkotlin on the jvm host: {c.count - len(c.failed)}/{c.count} checks passed")
sys.exit(1 if c.failed else 0)
