"""Real Place: name a place, look at it on the map, build it, walk through it."""
import os
import sys
import threading
import time
import traceback

import agpu
from agpu import ui

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build as maker                       # noqa: E402
import paint                                # noqa: E402
import place as places                      # noqa: E402
import source                               # noqa: E402

plugin = agpu.plugin()
editor = plugin.editor
# the place itself is only kept while the editor runs (a reload): nothing about where you looked goes into the project
START = dict(reach=240, season="Summer", hour=17.0)
state = plugin.state(**START, name="", title="", lat=0.0, lon=0.0, map="", found=[], made="")
busy = {"text": "", "at": 0.0, "error": ""}
lock, wanted = threading.Lock(), {"look": 0.0, "seen": 0.0, "build": False}
current = {"place": None, "trees": [], "key": None}


def rules():
    """The project's own Place.rules, else the one that comes with the tool."""
    mine = os.path.join(plugin.project, "Place.rules")
    return mine if os.path.exists(mine) else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "Place.rules")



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


def look():
    key = (round(state.lat, 6), round(state.lon, 6), int(state.reach), os.path.getmtime(rules()))
    if current["key"] == key:
        return
    p = places.Place(state.lat, state.lon, int(state.reach) // 8 * 8, plugin.cache_dir, call, progress)
    progress(.80, "Working out the houses")
    p.guess(open(rules(), encoding="utf-8").read())
    trees = p.plant()
    progress(.92, "Drawing the map")
    folder = os.path.join(plugin.project, "generated", "real-place")
    os.makedirs(folder, exist_ok=True)
    picture = os.path.join(folder, "map-%d.png" % int(time.time() * 1000))
    paint.map_picture(p, trees, picture)
    old, state.map = state.map, picture
    if old and old != picture and os.path.exists(old):
        os.remove(old)
    current.update(place=p, trees=trees, key=key)
    n = len(p.buildings)
    state.made = "Nothing is mapped here." if not n and not p.lines else "%d buildings (%d with a known height), %d trees. %s" % (n, p.counts["told"], len(trees) + len(p.forest), "Laser-scanned ground." if p.fine else "Coarse ground (about 30 m).")


def build_now():
    p = current["place"]
    if p is None or not (p.buildings or p.lines):
        return
    meshes, entities, camera, start = maker.build(p, current["trees"], {"season": state.season}, plugin.project, call, progress)
    sky = maker.light(call, p.lat, p.lon, float(state.hour), state.season, p.half)
    progress(.97, "Opening the place")
    editor.scene.replace_generated("real-place", entities, meshes, environment=sky, camera=camera, ensure=[dict(maker.PLAYER, position=start)], label="Build the place")
    with open(os.path.join(plugin.project, "generated", "real-place", "credits.txt"), "w", encoding="utf-8") as f:
        f.write(source.CREDIT + ("\nGround: Elevation data, Republic of Estonia Land and Spatial Development Board, fetched %s." % time.strftime("%Y-%m-%d") if p.fine else "") + "\nhttps://www.openstreetmap.org/copyright\n")
    editor.commands.run("scene.camera", *camera["position"], *camera["target"])
    current["sky"] = sky


def work():
    if not lock.acquire(blocking=False):
        return
    try:
        while wanted["look"] > wanted["seen"] or wanted["build"]:
            while time.time() - wanted["look"] < .5:                # a slider still moving
                time.sleep(.05)
            started, build = time.time(), wanted["build"]
            wanted["build"] = False
            busy["error"] = ""
            try:
                if state.title:
                    look()
                    if build:
                        build_now()
            except source.Unavailable as e:
                busy["error"] = str(e)
            except agpu.BusError as e:
                busy["error"] = str(e)
                editor.log.error(traceback.format_exc())
            except Exception as e:
                busy["error"] = "It went wrong: %s" % e
                editor.log.error(traceback.format_exc())
            wanted["seen"] = started
    finally:
        busy["text"] = ""
        lock.release()
        editor.invalidate()


def again(build=False):
    wanted["build"] = wanted["build"] or build
    if not build:
        wanted["look"] = time.time()
    threading.Thread(target=work, daemon=True).start()


def go(title, lat, lon, reach=0):
    state.update(dict(title=title, lat=float(lat), lon=float(lon), found=[], **({"reach": int(reach)} if reach else {})))
    again()


@plugin.on("name")
def typed(value):
    state.name = value


def search():
    name = state.name.strip()
    if not name:
        return

    def ask():
        progress(.02, "Looking for it")
        try:
            hits = source.find(name, plugin.cache_dir)
            busy["error"] = "" if hits else "No place by that name."
            busy["text"] = ""
            if len(hits) == 1:
                go(*hits[0])
            else:
                state.found = [list(h) for h in hits]
        except source.Unavailable as e:
            busy["text"], busy["error"] = "", str(e)
        editor.invalidate()
    threading.Thread(target=ask, daemon=True).start()


@plugin.on("map", kind="click")
def move(at):
    """A click on the map makes that the middle."""
    p = current["place"]
    if p is None or not isinstance(at, dict):
        return
    lon, lat = p.to_lonlat((at["x"] * 2 - 1) * p.half, (at["y"] * 2 - 1) * p.half)
    state.update(dict(lat=float(lat), lon=float(lon)))
    again()


@plugin.on("found", kind="select")
def choose(i):
    if isinstance(i, int) and 0 <= i < len(state.found):
        go(*state.found[i])


def sun():
    """The light can change without building anything again."""
    p = current["place"]
    if p is None or "sky" not in current:
        return
    wanted["sun"] = time.time()

    def later(mine):
        time.sleep(.25)
        if wanted["sun"] != mine or not lock.acquire(blocking=False):
            return
        try:
            editor.scene.replace_generated("real-place", environment=maker.light(call, p.lat, p.lon, float(state.hour), state.season, p.half), label="Time of day")
        except agpu.BusError as e:
            busy["error"] = str(e)
        finally:
            lock.release()
            editor.invalidate()
    threading.Thread(target=later, args=(wanted["sun"],), daemon=True).start()


def set_hour(v):
    state.hour = float(v)
    sun()


def set_reach(v):
    state.reach = int(v)
    again()


def set_season(v):
    state.season = v


@plugin.view("main")
def main():
    with ui.column(gap=8) as root:
        with ui.row(gap=8):
            ui.field("name", state.name, placeholder="A street, a square, a town", on_submit=lambda v: (typed(v), search()))
            ui.button("find", "Find", style="ghost" if state.title else None)
        if state.found:
            ui.list("found", [ui.item(h[0].split(",")[0], detail=", ".join(h[0].split(", ")[1:])) for h in state.found])
        if state.map and os.path.exists(state.map):
            ui.image(state.map, height=284, id="map", aspect=1)
        if busy["text"]:
            ui.node("meter", value=busy["at"], text=busy["text"], width=284)
        elif busy["error"]:
            ui.text(busy["error"], style="dim")
        elif state.title:
            ui.text(state.title.split(",")[0], style="title")
            ui.text(state.made, style="dim")
        if state.title:
            ui.button("build", "Build")
            ui.number("reach", state.reach, label="Reach", min=120, max=4000, step=8, slider=True, integer=True, on_change=set_reach)
            ui.number("hour", state.hour, label="Hour", min=0, max=24, step=.1, slider=True, on_change=set_hour)
            ui.dropdown("season", list(paint.SEASONS), state.season, label="Season", on_change=set_season)
        ui.text("© OpenStreetMap contributors" + (", Estonian Land and Spatial Development Board" if current["place"] and current["place"].fine else ""), style="dim")
    return root


@plugin.on("find")
@plugin.command("place.find")
def find():
    search()


@plugin.on("build")
@plugin.command("place.build")
def build():
    again(True)


def show():
    """The panel comes to the front when the project opens."""
    time.sleep(1.5)
    try:
        editor.commands.run("view.show.%s/main" % plugin.id)
    except agpu.BusError:
        pass


threading.Thread(target=show, daemon=True).start()
