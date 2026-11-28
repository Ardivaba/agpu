"""A Python editor plugin: a second panel (a label, a button, a list of the scene's entities) and a service,
text-tools.shout, that other plugins call through the editor."""
import time
import agpu

SERVICES = {"text-tools.shout": "shout"}

class Plugin:
    def __init__(self, editor):
        self.editor = editor
        self.presses = 0
        self.shouts = 0
        self.rows = 0

    def init(self):
        self.editor.log("pytools: ready")

    def render(self):
        names = self.editor.call("scene.entityNames")
        return agpu.column(
            agpu.label("Python tools"),
            agpu.row(agpu.button("press", "Press me"), agpu.label("Pressed %d times" % self.presses)),
            agpu.label("shout() served %d times" % self.shouts),
            agpu.list_of(names),
            agpu.list_of("Row %d of a long list" % i for i in range(self.rows)),
        )

    def on_event(self, id):
        if id == "press":
            self.presses += 1
        if id == "big":
            self.rows = 190
        if id == "bench-scene":
            times = []
            for _ in range(1000):
                start = time.perf_counter()
                self.editor.call("scene.entityNames")
                times.append((time.perf_counter() - start) * 1e6)
            times.sort()
            self.editor.log("bench-scene median %d us p99 %d us" % (times[500], times[990]))

    def shout(self, text):
        self.shouts += 1
        return text.upper() + "!"

    def save_state(self):
        return {"presses": self.presses, "shouts": self.shouts}

    def restore_state(self, state):
        self.presses = state.get("presses", 0)
        self.shouts = state.get("shouts", 0)
