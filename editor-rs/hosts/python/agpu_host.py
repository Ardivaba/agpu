#!/usr/bin/env python3
"""The Python extension host of the A&GPU editor (spike): `agpu_host.py <plugin folder>`, standard library only.

Connects to the editor's bus (a Unix socket, its path in AGPU_BUS; one JSON message per line, JSON-RPC 2.0 shaped),
loads <plugin folder>/plugin.py and serves the editor's calls to it. The plugin sees this module as `agpu`:

    import agpu
    SERVICES = {"text-tools.shout": "shout"}          # service method -> Plugin method
    class Plugin:
        def __init__(self, editor): ...               # editor.call("scene.entityNames"), editor.log("...")
        def render(self): return agpu.column(agpu.label("hi"), agpu.button("id", "Press"))
        def on_event(self, id): ...
        def save_state(self): return {...}            # any JSON value; kept across a hot reload
        def restore_state(self, state): ...

`host.reload` runs plugin.py again in a fresh module: save_state on the old plugin, restore_state on the new one;
if the new code fails to load or restore, the old plugin stays.
"""
import importlib.util, json, os, socket, sys

def column(*children): return {"type": "column", "children": list(children)}
def row(*children): return {"type": "row", "children": list(children)}
def label(text): return {"type": "label", "text": str(text)}
def button(id, text): return {"type": "button", "id": id, "text": str(text)}
def list_of(items): return {"type": "column", "children": [label(i) for i in items]}

class Editor:
    """The plugin's side of the bus."""
    def __init__(self, sock):
        self.sock, self.lines, self.next_id, self.host = sock, sock.makefile("r", encoding="utf-8"), 0, None
    def send(self, message):
        self.sock.sendall((json.dumps(message) + "\n").encode())
    def log(self, text):
        self.send({"method": "editor.log", "params": {"message": str(text)}})
    def call(self, method, **params):
        """A request to the editor, or through it to the plugin that provides the service. Waits for the answer."""
        self.next_id += 1
        id = self.next_id
        self.send({"id": id, "method": method, "params": params})
        while True:
            message = json.loads(self.lines.readline() or "null")
            if message is None: sys.exit(0)
            if "method" in message: self.host.handle(message)       # a call that arrives while this one waits
            elif message.get("id") == id:
                if "error" in message: raise RuntimeError(message["error"].get("message", "error"))
                return message.get("result")

class Host:
    def __init__(self, editor, folder):
        self.editor, self.path = editor, os.path.join(folder, "plugin.py")
        editor.host = self
        self.module, self.plugin = self.load()
    def load(self):
        spec = importlib.util.spec_from_file_location("agpu_plugin", self.path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module, module.Plugin(self.editor)
    def reload(self):
        state = self.plugin.save_state()
        module, plugin = self.load()          # raises on a syntax error: the old plugin stays
        plugin.restore_state(state)
        self.module, self.plugin = module, plugin
    def dispatch(self, method, params):
        if method == "plugin.init": return getattr(self.plugin, "init", lambda: None)()
        if method == "plugin.render": return self.plugin.render()
        if method == "plugin.event": return self.plugin.on_event(params["id"])
        if method == "plugin.saveState": return self.plugin.save_state()
        if method == "plugin.restoreState": return self.plugin.restore_state(params["state"])
        if method == "host.reload": return self.reload()
        name = getattr(self.module, "SERVICES", {}).get(method)
        if name is None: raise RuntimeError(method + ": this plugin has no such method")
        return getattr(self.plugin, name)(**params)
    def handle(self, message):
        try:
            reply = {"id": message.get("id"), "result": self.dispatch(message["method"], message.get("params") or {})}
        except Exception as error:
            reply = {"id": message.get("id"), "error": {"message": type(error).__name__ + ": " + str(error)}}
        if "id" in message: self.editor.send(reply)

def main():
    sock = socket.socket(socket.AF_UNIX)
    sock.connect(os.environ["AGPU_BUS"])
    sys.modules["agpu"] = sys.modules[__name__]
    editor = Editor(sock)
    host = Host(editor, sys.argv[1])
    for line in editor.lines:
        host.handle(json.loads(line))

if __name__ == "__main__":
    main()
