"""hello-notes: an editor plugin that lives in a library (libraries/hello-library), not in a project.

A project that lists the library in its agpu.json gets this panel; on the bus the plugin is
`hello-library/hello-notes`. It keeps a list of notes, stamps each one through the library's Go plugin
(service `hello-stamp`), and lists the entities that carry the library's Pulse component.
"""
import agpu
from agpu import ui

plugin = agpu.plugin()
editor = plugin.editor
state = plugin.state(notes=[], draft="")            # kept across a hot reload


def pulsing():
    try:
        return [e["name"] for e in editor.scene.entities() if "Pulse" in e.get("components", [])]
    except agpu.BusError as error:
        return ["no scene: %s" % error]


@plugin.view("main")
def main():
    with ui.column(gap=6) as root:
        ui.text("Library Notes", style="title")
        ui.text("notes: %d" % len(state.notes))
        with ui.row(gap=6):
            ui.field("draft", state.draft, label="Note")
            ui.button("add", "Add")
        ui.list("notes", list(state.notes))
        ui.separator()
        ui.text("entities with Pulse: %s" % (", ".join(pulsing()) or "none"), style="dim")
    return root


@plugin.on("draft")
def draft(value):
    state.draft = value


@plugin.on("add")
def add():
    try:
        stamp = editor.call("hello-stamp", "stamp", text=state.draft)["text"]
    except agpu.BusError as error:
        stamp = "%s (no stamp: %s)" % (state.draft, error)
    state.notes = state.notes + [stamp]
    state.draft = ""


@plugin.command("hello-notes.clear")
def clear():
    state.notes = []


@plugin.service("hello-notes")
class Notes:
    def add(self, text=""):
        state.notes = state.notes + [str(text)]
        return {"count": len(state.notes)}

    def all(self):
        return {"notes": list(state.notes)}
