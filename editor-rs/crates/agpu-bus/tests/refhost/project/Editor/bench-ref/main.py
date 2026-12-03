"""Measuring plugin: a 200-node view, a service that returns that tree, and a driver that times bus.call from inside."""
import time

def big_tree(rows=66):                                       # 1 scroll + 1 column + 66 rows of (row, text, button) = 200
    return {"t": "scroll", "children": [{"t": "column", "children": [
        {"t": "row", "children": [{"t": "text", "text": "row %d of the benchmark tree" % i},
                                  {"t": "button", "id": "b%d" % i, "text": "Press %d" % i}]} for i in range(rows)]}]}

class Plugin:
    def __init__(self, editor, manifest):
        self.editor, self.state = editor, None

    def render(self, view):
        return big_tree()

    def call(self, service, method, params):
        if method == "echo":
            return params
        if method == "tree":
            return big_tree()
        if method == "rename":                               # a scene edit (needs the scene.write capability)
            self.editor.set(params["entity"], name=params["name"])
            return {}
        if method == "editor":                               # any editor method, as asked: {"method", "params"}
            return self.editor.request(params["method"], **(params.get("params") or {}))
        if method == "drive":                                # n calls to another plugin's service, timed here
            times = []
            for _ in range(params["n"]):
                t = time.perf_counter()
                self.editor.call(params["service"], params["method"], params.get("params") or {})
                times.append((time.perf_counter() - t) * 1e6)
            return {"us": times}
        raise BusError("unknown-method", method)
