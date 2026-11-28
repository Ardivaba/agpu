#!/usr/bin/env python3
"""Reference extension host for bus protocol v0 (editor-rs/CONTRACT.md). Standard library only, Python 3.9+.

It is the hub's own test host and the executable specification of the host side: read it top to bottom.
One process serves every plugin named in host.init (so it works as a `shared` and as a `per-plugin` host).

A plugin is a Python file (plugin.json "entry", default main.py) that defines `class Plugin` with
    __init__(self, editor, manifest)      editor: the Editor below
    render(self, view) -> tree            event(self, view, id, kind, value)
    command(self, command)                call(self, service, method, params) -> result
    notify(self, topic, data)             state: any JSON value, saved and restored across a reload
Only __init__ and render are required.

Rules of the protocol this file shows:
  * one JSON object per line; stdout carries nothing else (print() goes to stderr here), stderr is log text;
  * the reader thread never runs plugin code: it answers host.ping itself, hands every other request to a
    thread, and wakes whoever waits for an answer. So a plugin may call the editor and wait while the host keeps
    reading, even when the answer comes from a plugin in this same process;
  * every request gets exactly one answer: {"id", "result"} or {"id", "error": {"code", "message"}};
  * a reload that fails leaves the old plugin object in place and answers {"ok": false, "error"};
  * host.shutdown: answer, then exit 0. stdin closed (the editor died): exit too.
"""
import json, os, platform, sys, threading, traceback

wire, sys.stdout = sys.stdout, sys.stderr          # nothing but messages may reach the real stdout
write_lock = threading.Lock()

def send(message):                                 # the one function that knows the framing
    with write_lock:
        wire.write(json.dumps(message, separators=(",", ":")) + "\n")
        wire.flush()

class BusError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message

class Editor:
    """What a plugin calls. Every message carries the plugin's id so the editor knows who asks."""
    def __init__(self, host, plugin): self.host, self.plugin = host, plugin
    def request(self, _method, **params): return self.host.request(_method, dict(params, plugin=self.plugin))
    def tell(self, _method, **params): send({"method": _method, "params": dict(params, plugin=self.plugin)})
    def log(self, text, level="info"): self.tell("log.write", level=level, text=str(text))
    def invalidate(self, view): self.tell("ui.invalidate", view=view)
    def entities(self): return self.request("scene.entities")["entities"]
    def get(self, entity): return self.request("scene.get", entity=entity)
    def set(self, entity, **changes): self.request("scene.set", entity=entity, **changes)
    def selection(self): return self.request("selection.get")["entities"]
    def select(self, entities): self.request("selection.set", entities=entities)
    def call(self, service, method, params=None): return self.request("bus.call", service=service, method=method, params=params or {})
    def publish(self, topic, data=None): self.tell("bus.publish", topic=topic, data=data)
    def subscribe(self, topic): self.request("bus.subscribe", topic=topic)
    def run_command(self, command): self.request("commands.run", command=command)

class Host:
    def __init__(self):
        self.plugins, self.sources, self.waiting, self.next_id, self.lock = {}, {}, {}, 0, threading.Lock()

    def request(self, method, params):
        """A request to the editor: send, then sleep until the reader thread delivers the answer."""
        with self.lock:
            self.next_id += 1
            id, slot = self.next_id, [threading.Event(), None]
            self.waiting[id] = slot
        send({"id": id, "method": method, "params": params})
        slot[0].wait()
        if "error" in slot[1]:
            raise BusError(slot[1]["error"].get("code", "plugin-error"), slot[1]["error"].get("message", ""))
        return slot[1].get("result")

    def load(self, id):
        """Runs the plugin's file in a fresh namespace and makes its Plugin. Raises if the code is broken."""
        dir, manifest = self.sources[id]
        path = os.path.join(dir, manifest.get("entry") or "main.py")
        with open(path, encoding="utf-8") as f:
            scope = {"__name__": "agpu_plugin_" + id.replace("-", "_"), "__file__": path, "BusError": BusError}
            exec(compile(f.read(), path, "exec"), scope)
        return scope["Plugin"](Editor(self, id), manifest)

    def handle(self, method, p):
        if method == "host.init":
            report = []
            for entry in p["plugins"]:
                self.sources[entry["id"]] = (entry["dir"], entry["manifest"])
                try:
                    self.plugins[entry["id"]] = self.load(entry["id"])
                    report.append({"id": entry["id"], "ok": True})
                except Exception as e:
                    traceback.print_exc()
                    report.append({"id": entry["id"], "ok": False, "error": "%s: %s" % (type(e).__name__, e)})
            return {"runtime": "python " + platform.python_version(), "sdk": "ref 0.1.0", "plugins": report}
        if method == "plugin.reload":                       # the editor called saveState before, restoreState after
            try:
                self.plugins[p["plugin"]] = self.load(p["plugin"])
                return {"ok": True}
            except Exception as e:                          # the old object is untouched and keeps answering
                return {"ok": False, "error": "%s: %s" % (type(e).__name__, e)}
        plugin = self.plugins.get(p.get("plugin"))
        if plugin is None:
            raise BusError("not-found", "no plugin %r in this host" % p.get("plugin"))
        if method == "plugin.render": return {"tree": plugin.render(p["view"])}
        if method == "plugin.event":
            getattr(plugin, "event", lambda *a: None)(p["view"], p["id"], p["kind"], p.get("value"))
            return {}
        if method == "plugin.command":
            getattr(plugin, "command", lambda c: None)(p["command"])
            return {}
        if method == "plugin.call": return plugin.call(p["service"], p["method"], p.get("params") or {})
        if method == "plugin.saveState": return {"state": getattr(plugin, "state", None)}
        if method == "plugin.restoreState":
            plugin.state = p["state"]
            return {}
        if method == "plugin.notify": return getattr(plugin, "notify", lambda t, d: None)(p["topic"], p.get("data"))
        raise BusError("unknown-method", "the host has no method %r" % method)

    def serve(self, message):
        """One request or notification from the editor, on its own thread."""
        try:
            answer = {"result": self.handle(message["method"], message.get("params") or {})}
        except BusError as e:
            answer = {"error": {"code": e.code, "message": e.message}}
        except Exception as e:                              # the plugin threw
            traceback.print_exc()
            answer = {"error": {"code": "plugin-error", "message": "%s: %s" % (type(e).__name__, e)}}
        if "id" in message:
            send(dict(answer, id=message["id"]))

    def run(self):
        for line in sys.stdin:                              # the reader loop: never blocks on plugin code
            message = json.loads(line)
            method = message.get("method")
            if method is None:                              # an answer to one of our requests
                slot = self.waiting.pop(message["id"], None)
                if slot:
                    slot[1] = message
                    slot[0].set()
            elif method == "host.ping":
                send({"id": message["id"], "result": {}})
            elif method == "host.shutdown":
                send({"id": message["id"], "result": {}})
                return
            else:
                threading.Thread(target=self.serve, args=(message,), daemon=True).start()

if __name__ == "__main__":
    Host().run()
    sys.exit(0)
