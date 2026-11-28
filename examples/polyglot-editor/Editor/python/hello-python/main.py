"""hello-python: the demo plugin of the Python ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships")."""
import agpu
from agpu import ui
import humanize                                 # a real package from PyPI, pinned in requirements.lock

plugin = agpu.plugin()
editor = plugin.editor
# Kept across a hot reload. Everything but `say` is shared with the six other hello plugins (see "Shared" below).
state = plugin.state(count=0, resets=0, say="", answer="", shouter="", shouts=0)
entities = []                                   # the scene's entities as last drawn
joined = False                                  # True once this code listens to the other hello plugins


# ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
# hello/count carries {count, resets}, hello/shout carries {text, from, n}. Every plugin keeps the newest value it has
# seen, in whatever order messages arrive: more resets win, then the higher count; the later shout wins (a tie goes
# to the greater name). A plugin that hears an older value answers with its own, so one that has just (re)started
# catches up as soon as it says what it has.

def share_count():
    editor.publish("hello/count", {"count": state.count, "resets": state.resets})


def share_shout():
    editor.publish("hello/shout", {"text": state.answer, "from": state.shouter, "n": state.shouts})


def on_count(m):
    theirs, ours = (m["resets"], m["count"]), (state.resets, state.count)
    if theirs > ours:
        state.resets, state.count = theirs      # assigning to the state draws the view again
    elif theirs < ours:
        share_count()                           # the sender is behind: tell it


def on_shout(m):
    theirs, ours = (m["n"], m["from"]), (state.shouts, state.shouter)
    if theirs > ours:
        state.shouts, state.shouter, state.answer = m["n"], m["from"], m["text"]
    elif theirs < ours:
        share_shout()


def join():
    """On the first draw: listen (the editor confirms each subscription), then say what we have."""
    global joined
    joined = True
    editor.subscribe("hello/count", on_count)
    editor.subscribe("hello/shout", on_shout)
    share_count()
    share_shout()


@plugin.view("main")
def main():
    global entities
    if not joined:
        join()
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
        if state.answer:
            ui.text("%s  · from %s" % (state.answer, state.shouter), style="mono")
        ui.separator()
        ui.list("entities", [e["name"] for e in entities], selected=chosen)
        ui.text("humanize: %s clicks, %s entities" % (humanize.apnumber(state.count), humanize.intcomma(len(entities))),
                style="dim")
    return root


# ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

RUNS = {"GPU": "green", "CPU": "blue", "Mixed": "purple"}


@plugin.view("components")
def components():
    with ui.column(gap=6) as root:
        try:
            dirty = editor.scene.is_dirty()
            selected = editor.selection.get()
            with ui.row(gap=6):
                ui.text("Components (Python)", style="title")
                ui.spacer()
                ui.badge("%d unsaved" % dirty["unsavedEdits"], "yellow") if dirty["dirty"] else ui.badge("saved", "green")
                ui.button("save", "Save", style="ghost", on_click=editor.scene.save)
            if not selected:
                ui.value("Entity", "none selected", style="dim")
                return root
            entity = selected[0]
            ui.value("Entity", editor.scene.get(entity)["name"])
            for c in editor.scene.components(entity):
                index = c["index"]
                with ui.section("c%d" % index, c.get("title") or c["type"], header=[
                        ui.badge(c.get("runs", "?"), RUNS.get(c.get("runs"), "gray")),
                        ui.toggle("c%d.enabled" % index, "", c.get("enabled", True),
                                  on_change=lambda on, i=index: editor.scene.set_component(entity, i, "enabled", on))]):
                    for field, value in c["values"].items():
                        id = "c%d.%s" % (index, field)
                        change = lambda v, i=index, f=field: editor.scene.set_component(entity, i, f, v)
                        if isinstance(value, bool):
                            ui.toggle(id, field, value, on_change=change)
                        elif isinstance(value, (int, float)):
                            ui.number(id, value, label=field, on_change=change)
                        elif isinstance(value, list) and 2 <= len(value) <= 4 and all(isinstance(n, (int, float)) for n in value):
                            (ui.color if "color" in field.lower() else ui.vector)(id, value, label=field, on_change=change)
                        elif isinstance(value, str):
                            ui.field(id, value, label=field, on_change=change)
                        else:
                            ui.value(field, value)
                    ui.button("c%d.remove" % index, "Remove", style="danger",
                              on_click=lambda i=index: editor.scene.remove_component(entity, i))
            ui.picker("add", "Add component",
                      [ui.option(t["type"], t.get("title") or t["type"], detail=t.get("category"), badge=t.get("runs"),
                                 color=RUNS.get(t.get("runs"))) for t in editor.scene.component_types()],
                      placeholder="Search components", on_change=lambda type: editor.scene.add_component(entity, type))
        except agpu.BusError as error:
            ui.value("Scene", str(error), style="warn")
    return root


@plugin.on("inc")
def inc():
    state.count += 1
    share_count()


@plugin.on("say")
def say(value):
    state.say = value


@plugin.on("shout")
def shout():
    try:
        answer = editor.call("echo-lua", "shout", text=state.say)["text"]
    except agpu.BusError as error:
        answer = "echo-lua: %s" % error
    state.answer, state.shouter, state.shouts = answer, "Python", state.shouts + 1
    share_shout()


@plugin.on("entities", kind="select")
def select(index):
    if 0 <= index < len(entities):
        editor.selection.set([entities[index]["id"]])


@plugin.command("hello-python.reset")
def reset():
    state.resets, state.count = state.resets + 1, 0         # a reset beats every count made before it
    share_count()


@plugin.service("echo-python")
class Echo:
    def shout(self, text=""):
        return {"text": "%s (python)" % str(text).upper()}


@plugin.subscribe(agpu.SCENE_CHANGED)
@plugin.subscribe(agpu.SELECTION_CHANGED)
@plugin.subscribe(agpu.SCENE_SAVED)
def changed():
    editor.invalidate()                 # both views
