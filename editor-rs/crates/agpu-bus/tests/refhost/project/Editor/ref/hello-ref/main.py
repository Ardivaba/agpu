"""The hello plugin of the contract, for the reference host (see ../../../../host.py for the plugin interface)."""
import sys

class Plugin:
    def __init__(self, editor, manifest):
        self.editor = editor
        self.lang = manifest["id"].split("-", 1)[1]          # hello-ref -> ref
        self.next_echo = manifest["uses"][0]                 # the next language's echo service
        self.state = {"count": 0, "say": ""}                 # what a reload keeps
        self.answer, self.ids = "", []
        editor.subscribe("scene.changed")
        editor.subscribe("selection.changed")

    def render(self, view):
        entities = self.editor.entities()
        self.ids = [e["id"] for e in entities]
        selected = [self.ids.index(id) for id in self.editor.selection() if id in self.ids]
        return {"t": "column", "gap": 6, "children": [
            {"t": "text", "style": "title", "text": "Hello (%s)" % self.lang},
            {"t": "text", "text": "count: %d" % self.state["count"]},
            {"t": "button", "id": "inc", "text": "+1"},
            {"t": "field", "id": "say", "label": "Say", "value": self.state["say"]},
            {"t": "button", "id": "shout", "text": "Shout via " + self.next_echo},
            {"t": "text", "text": self.answer},
            {"t": "list", "id": "entities", "items": [e["name"] for e in entities],
             **({"selected": selected[0]} if selected else {})},
            {"t": "text", "style": "dim", "text": "python %d.%d standard library (the reference host has no packages)" % sys.version_info[:2]},
        ]}

    def event(self, view, id, kind, value):
        if id == "inc":
            self.state["count"] += 1
        elif id == "say":
            self.state["say"] = value
        elif id == "shout":
            self.answer = self.editor.call(self.next_echo, "shout", {"text": self.state["say"]})["text"]
        elif id == "entities" and kind == "select":
            self.editor.select([self.ids[value]])

    def command(self, command):
        if command.endswith(".reset"):
            self.state["count"] = 0
            self.editor.invalidate("main")

    def call(self, service, method, params):
        if method == "shout":
            return {"text": "%s (%s)" % (params["text"].upper(), self.lang)}
        raise BusError("unknown-method", "%s has no method %s" % (service, method))

    def notify(self, topic, data):
        self.editor.invalidate("main")
