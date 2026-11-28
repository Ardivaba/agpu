"""hello-python: the demo plugin of the Python ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships")."""
import agpu
from agpu import ui
import humanize                                 # a real package from PyPI, pinned in requirements.lock

plugin = agpu.plugin()
editor = plugin.editor
state = plugin.state(count=0, say="")           # kept across a hot reload
answer = ""                                     # what the next language's echo service said
entities = []                                   # the scene's entities as last drawn


@plugin.view("main")
def main():
    global entities
    try:
        entities = editor.scene.entities()
        selected = editor.selection.get()
    except agpu.BusError as error:
        entities, selected = [], []
        editor.log.warn("no scene:", error)
    chosen = next((i for i, e in enumerate(entities) if e["id"] in selected), None)
    with ui.column(gap=6) as root:
        ui.text("Hello Python", style="title")
        ui.text("count: %d" % state.count)
        ui.button("inc", "Increment")
        with ui.row(gap=6):
            ui.field("say", state.say, label="Say")
            ui.button("shout", "Shout (Lua)")
        if answer:
            ui.text(answer, style="mono")
        ui.separator()
        ui.list("entities", [e["name"] for e in entities], selected=chosen)
        ui.text("humanize: %s clicks, %s entities" % (humanize.apnumber(state.count), humanize.intcomma(len(entities))),
                style="dim")
    return root


@plugin.on("inc")
def inc():
    state.count += 1


@plugin.on("say")
def say(value):
    state.say = value


@plugin.on("shout")
def shout():
    global answer
    try:
        answer = editor.call("echo-lua", "shout", text=state.say)["text"]
    except agpu.BusError as error:
        answer = "echo-lua: %s" % error


@plugin.on("entities", kind="select")
def select(index):
    if 0 <= index < len(entities):
        editor.selection.set([entities[index]["id"]])


@plugin.command("hello-python.reset")
def reset():
    state.count = 0


@plugin.service("echo-python")
class Echo:
    def shout(self, text=""):
        return {"text": "%s (python)" % str(text).upper()}


@plugin.subscribe("scene.changed")
@plugin.subscribe("selection.changed")
def changed():
    editor.invalidate("main")
