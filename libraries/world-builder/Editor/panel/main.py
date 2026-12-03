"""World Builder: one panel that conducts packages from five ecosystems."""
import os
import sys
import threading
import time
import traceback

import agpu
from agpu import ui

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from land import SHAPES                     # noqa: E402
import paint                                # noqa: E402
import world as builder                     # noqa: E402

plugin = agpu.plugin()
editor = plugin.editor
START = dict(seed=7, shape="Bay", relief=150, rivers=1.0, town=True, size="Medium", character="Old town", density=1.0, winding=.5, skyline=1.0,
             forest=.6, season="Summer", light="Golden hour")
state = plugin.state(**START, map="", made="")
busy = {"text": "", "at": 0.0, "error": ""}
lock = threading.Lock()
wanted = {"plan": 0.0, "done": 0.0, "build": False}
current = {"world": None, "p": None}


def rules():
    """The project's own Town.rules, else the one that comes with the tool."""
    mine = os.path.join(plugin.project, "Town.rules")
    return mine if os.path.exists(mine) else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "Town.rules")



def settings():
    return {k: state[k] for k in START}


def progress(at, text):
    changed = text != busy["text"] or at - busy["at"] > .015 or at < busy["at"]
    busy["at"], busy["text"] = at, text
    if changed:
        editor.invalidate()


def call(service, method, **params):
    """The specialists start with the editor; the compiled ones may still be building the first time."""
    for attempt in range(90):
        try:
            return editor.call(service, method, params)
        except agpu.BusError as e:
            if e.code != "unavailable" or attempt == 89:
                raise
            progress(busy["at"], "Getting ready")
            time.sleep(2)


def work(build):
    """Plans (and builds) on a thread of its own; changes made meanwhile are picked up when it is done."""
    if build:
        wanted["build"] = True
    if not lock.acquire(blocking=False):
        return
    try:
        while wanted["plan"] > wanted["done"] or wanted["build"]:
            while time.time() - wanted["plan"] < .35:             # a slider still moving
                time.sleep(.05)
            started, p, build = time.time(), settings(), wanted["build"]
            wanted["build"] = False
            busy["error"] = ""
            try:
                if current["p"] != p or current["world"] is None:
                    w = builder.World(plugin.project, call, progress)
                    w.plan(p, open(rules(), encoding="utf-8").read())
                    current["world"], current["p"] = w, p
                    picture = os.path.join(w.folder, "map-%d.png" % int(started * 1000))
                    paint.map_picture(w.land, w.made, w.trees, p, picture)
                    old, state.map = state.map, picture
                    if old and old != picture and os.path.exists(old):
                        os.remove(old)
                w = current["world"]
                if build:
                    made = w.build(p)
                    editor.scene.replace_generated("world-builder", **made.pop("scene"), label="Build the world")
                    x, z, y, (tx, ty, tz) = w.viewpoint()
                    editor.commands.run("scene.camera", x, y, z, tx, ty, tz)
                    state.made = "%d houses, %d trees" % (made["houses"], made["trees"]) if made["houses"] else "%d trees" % made["trees"]
                else:
                    houses = len(w.made["lots"]) if w.made else 0
                    state.made = "%d houses, %d trees" % (houses, len(w.trees)) if houses else "%d trees" % len(w.trees)
            except agpu.BusError as e:
                busy["error"] = e.args[0] if e.args else str(e)
                editor.log.error(traceback.format_exc())
            except Exception as e:
                busy["error"] = str(e)
                editor.log.error(traceback.format_exc())
            wanted["done"] = started
    finally:
        busy["text"] = ""
        lock.release()
        editor.invalidate()


def redo(build=False):
    current["p"] = current["p"] if build else None
    if not build:
        wanted["plan"] = time.time()
    threading.Thread(target=work, args=(build,), daemon=True).start()


def put(name, whole=False):
    def change(value):
        state[name] = int(value) if whole else value
        redo()
    return change


def choice(name, label, options):
    ui.dropdown(name, options, state[name], label=label, on_change=put(name))


def dial(name, label, low, high, step, whole=False):
    ui.number(name, state[name], label=label, min=low, max=high, step=step, slider=True, integer=whole or None, on_change=put(name, whole))


@plugin.view("main")
def main():
    if not state.map and not busy["text"] and not busy["error"]:
        redo()
    with ui.column(gap=8) as root:
        if state.map and os.path.exists(state.map):
            ui.node("image", path=state.map, height=284)
        if busy["text"]:
            ui.node("meter", value=busy["at"], text=busy["text"], width=284)
        elif busy["error"]:
            ui.text(busy["error"], style="dim")
        else:
            ui.text(state.made, style="dim")
        with ui.row(gap=8):
            ui.button("build", "Build")
            ui.button("surprise", "Surprise me", style="ghost")
        with ui.section("land-section", "Land"):
            choice("shape", "Shape", SHAPES)
            dial("relief", "Height", 60, 240, 1, True)
            dial("rivers", "Rivers", 0.1, 2.5, .01)
            ui.number("seed", state.seed, label="Seed", min=1, max=9999, step=1, integer=True, on_change=put("seed", True))
        with ui.section("town-section", "Town"):
            ui.toggle("town-on", "Build a town", state.town, on_change=put("town"))
            if state.town:
                choice("character", "Character", ["Village", "Old town", "City"])
                choice("size", "Size", ["Small", "Medium", "Large"])
                dial("density", "Density", .6, 1.6, .01)
                dial("winding", "Winding", 0, 1, .01)
                dial("skyline", "Skyline", .6, 1.6, .01)
        with ui.section("nature-section", "Nature"):
            dial("forest", "Forest", 0, 1, .01)
            choice("season", "Season", list(paint.SEASONS))
        with ui.section("light-section", "Light"):
            choice("light", "Time", list(builder.LIGHT))
    return root


@plugin.on("build")
@plugin.command("world.build")
def build():
    redo(True)


@plugin.on("surprise")
@plugin.command("world.surprise")
def surprise():
    import random
    pick = random.SystemRandom()
    state.update(dict(seed=pick.randint(1, 9999), shape=pick.choice(SHAPES), relief=pick.randint(90, 220), rivers=round(pick.uniform(.4, 1.9), 2),
                      character=pick.choice(["Village", "Old town", "Old town", "City"]), size=pick.choice(["Small", "Medium", "Medium", "Large"]),
                      winding=round(pick.random(), 2), forest=round(pick.uniform(.3, .95), 2), season=pick.choice(list(paint.SEASONS)), light=pick.choice(list(builder.LIGHT))))
    redo()


def show():
    """The panel comes to the front when the project opens, and draws its first map."""
    time.sleep(1.5)
    try:
        editor.commands.run("view.show.%s/main" % plugin.id)
    except agpu.BusError:
        pass


threading.Thread(target=show, daemon=True).start()
