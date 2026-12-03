"""Material Lab: drop a picture on something in the scene and it becomes what that thing is made of."""
import json
import os
import sys
import threading
import time
import traceback

import agpu
import numpy as np
from agpu import ui
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import intake                               # noqa: E402
import surface                              # noqa: E402

plugin = agpu.plugin()
editor = plugin.editor
home = os.path.join(plugin.project, "Materials")
index = os.path.join(home, "materials.json")
state = plugin.state(entity=0)
work, queue = threading.Lock(), []              # (material id, the moment it was asked for)
now = {"text": "", "error": "", "at": 0.0}
cache = {}                                      # material id -> the last colour map and what it was made with
WAYS = ["Auto", "Whole picture", "As it is", "Blend", "Grow"]


# What is on what is written in the scene alone: an entity with the material `lab-<id>-<version>`. So undo, and closing
# without saving, take everything back. The library only knows how each version was made, and what a thing was before.
def library():
    """{"materials": {id: {name, seamless, next, looks: {version: {options, way, ratio, aspect, files}}}}, "before": {entity: {mesh, material}}}"""
    try:
        lib = json.load(open(index, encoding="utf-8"))
    except (OSError, ValueError):
        lib = {}
    lib.setdefault("materials", {})
    lib.setdefault("before", {})
    lib.pop("on", None)
    for m in lib["materials"].values():                 # as it was written at first: one version, beside its name
        if "looks" not in m:
            v = m.get("version", 0)
            m["looks"] = {str(v): {k: m[k] for k in ("options", "way", "aspect", "files") if k in m}} if m.get("files") else {}
            m["looks"].get(str(v), {}).setdefault("ratio", m.get("ratio", 1))
            m["next"] = v + 1
    return lib


def on_entity(lib, raw):
    """(material id, version) of what the scene says is on a thing, or None."""
    part = str(raw.get("material") or "").split("-")
    if len(part) == 3 and part[0] == "lab" and part[2] in lib["materials"].get(part[1], {}).get("looks", {}):
        return part[1], part[2]
    return None


def keep(lib):
    os.makedirs(home, exist_ok=True)
    with open(index + ".new", "w", encoding="utf-8") as f:
        json.dump(lib, f, indent=1)
    os.replace(index + ".new", index)


def say(text="", error=""):
    now.update(text=text, error=error)
    editor.invalidate()


def meshes_of_scene():
    try:
        about = json.load(open(os.path.join(plugin.project, "project.json"), encoding="utf-8")).get("sgpu", {})
    except (OSError, ValueError):
        about = {}
    d = json.load(open(os.path.join(plugin.project, about.get("scene") or "scene.json"), encoding="utf-8"))
    return {m["name"]: m for m in d.get("meshes", []) if m.get("generatedBy") != "material-lab"}


def plane_of(lib, raw):
    """(width, height) in metres if it is a flat plane, else None."""
    name = raw.get("mesh") or ""
    if name.startswith("lab-"):
        name = lib["before"].get(str(raw["id"]), {}).get("mesh")
    m = meshes_of_scene().get(name)
    if not m or m.get("primitive") != "plane":
        return None
    size = list(m.get("size", [10, 10]))
    return float(size[0]), float(size[-1])


def put(lib, label, changes=None, back=None):
    """`changes` {entity: (material, version)} go onto things, `back` come off; whatever else the scene has on stays."""
    changes, back = changes or {}, back or []
    materials, meshes, assign, used = {}, {}, {}, set()
    for e in editor.scene.entities():
        i = e["id"]
        raw = dict(editor.scene.get(i), id=i)
        has = on_entity(lib, raw)
        want = None if i in back else changes.get(i, has)
        if i in back or (want and want != has):
            if not str(raw.get("material") or "").startswith("lab-"):
                lib["before"][str(i)] = {"mesh": raw.get("mesh"), "material": raw.get("material")}
        before = lib["before"].get(str(i), {})
        if i in back:
            assign[str(i)] = {k: before[k] for k in ("mesh", "material") if before.get(k)}
        if not want or want[1] not in lib["materials"][want[0]]["looks"]:
            continue
        look = lib["materials"][want[0]]["looks"][want[1]]
        name = "lab-%s-%s" % want
        used.add(want)
        materials[name] = {"name": name, "color": [1, 1, 1, 1], "roughness": 1, "metallic": 1, "texture": look["files"]["color"], "normalTexture": look["files"]["normal"], "ormTexture": look["files"]["orm"]}
        flat, mesh = plane_of(lib, raw), before.get("mesh") or raw.get("mesh")
        if flat and look["way"] != "Whole picture":
            k = max(.05, look["options"]["metres"])
            mesh = "lab-mesh-%s-%d-%d" % (i, int(round(k * 100)), int(round(look["ratio"] * 1000)))
            meshes[mesh] = {"name": mesh, "primitive": "plane", "size": list(flat), "uvScale": [round(flat[0] / k, 4), round(flat[1] / k * look["ratio"], 4)]}
        if want != has or mesh != raw.get("mesh"):
            assign[str(i)] = {"material": name, "mesh": mesh}
    keep(lib)
    if any(t.get("name", t.get("type")) == "Matter" for t in editor.scene.component_types()):
        # bumps and shine show on things that a component draws
        for what in assign.values():
            if str(what.get("material", "")).startswith("lab-"):
                what["component"] = "Matter"
    editor.scene.replace_generated("material-lab", meshes=list(meshes.values()), materials=list(materials.values()), assign=assign, label=label)
    return used


def grow(i, seed):
    def run(a):
        there, out = os.path.join(plugin.cache_dir, "grow-%s.png" % i), os.path.join(plugin.cache_dir, "grown-%s.png" % i)
        for f in (out, out + ".done"):
            if os.path.exists(f):
                os.remove(f)
        Image.fromarray(np.clip(a, 0, 255).astype("u1")).save(there)
        for attempt in range(90):                       # the first time it may still be compiling
            try:
                editor.call("seamless", "grow", file=there, out=out, size=512, seed=seed)
                break
            except agpu.BusError as e:
                if e.code != "unavailable" or attempt == 89:
                    raise
                say("Getting ready")
                time.sleep(2)
        say("Growing the surface")
        end = time.time() + 180
        while not os.path.exists(out + ".done"):
            if time.time() > end:
                raise RuntimeError("it took too long")
            time.sleep(.1)
        why = open(out + ".done").read()
        if why:
            raise RuntimeError(why)
        return np.asarray(Image.open(out).convert("RGB"))
    return run


def make(i, options, label, entity=None):
    lib = library()
    m = lib["materials"][i]
    o = dict(surface.START, **options)
    folder = os.path.join(home, i)
    im = Image.open(os.path.join(folder, "picture.png")).convert("RGB")
    way = surface.way_of(o, m["seamless"])
    key = json.dumps([way, o["piece"], o["x"], o["y"], o["even"], o["seed"]])
    if cache.get(i, ("",))[0] != key:
        say("Making the surface")
        cache[i] = (key, surface.colour(im, o, m["seamless"], grow(i, int(o["seed"]))))
    c, ratio = cache[i][1]
    say("Reading its bumps and shine")
    h, n, orm = surface.maps(c, o)
    v = m["next"]
    full = surface.save(c, n, orm, folder, v)
    surface.preview(c, n, orm, h, way != "Whole picture", os.path.join(folder, "preview-%d.png" % v))
    aspect = surface.source_picture(im, o, os.path.join(folder, "source-%d.png" % v), way in ("Blend", "Grow"))
    lib = library()
    m = lib["materials"][i]
    m["next"] = v + 1
    m["looks"][str(v)] = {"options": o, "way": way, "ratio": ratio, "aspect": aspect, "files": {k: os.path.relpath(f, plugin.project) for k, f in full.items()}}
    changes = {}
    if entity:
        changes[entity] = (i, str(v))
    else:                                               # everything that wears this material follows
        for e in editor.scene.entities():
            has = on_entity(lib, editor.scene.get(e["id"]))
            if has and has[0] == i:
                changes[e["id"]] = (i, str(v))
    used = put(lib, label, changes)
    # many versions stay, for undo; none that the scene wears goes
    for old in sorted(m["looks"], key=int)[:-40]:
        if (i, old) not in used:
            for name in ("color", "normal", "orm", "preview", "source"):
                f = os.path.join(folder, "%s-%s.png" % (name, old))
                os.path.exists(f) and os.remove(f)
            del m["looks"][old]
    keep(lib)


def worker():
    if not work.acquire(blocking=False):
        return
    try:
        while queue:
            job = queue[0]
            if job["entity"] is None:
                wait = job["at"] + .18 - time.time()
                if wait > 0:                            # a slider still moving
                    time.sleep(wait)
                    continue
            queue.pop(0)
            try:
                make(job["id"], job["options"], job["label"], job["entity"])
                say()
            except agpu.BusError as e:
                say(error=str(e))
                editor.log.error(traceback.format_exc())
            except Exception as e:
                say(error="It went wrong: %s" % e)
                editor.log.error(traceback.format_exc())
    finally:
        work.release()
    if queue:
        worker()


def again(i, options, label, entity=None):
    waiting = next((q for q in queue if q["id"] == i and q["entity"] is None), None) if entity is None else None
    if waiting:
        waiting.update(options=options, at=time.time())
    else:
        queue.append({"id": i, "options": options, "label": label, "entity": entity, "at": time.time()})
    threading.Thread(target=worker, daemon=True).start()


@plugin.subscribe("scene.drop")
def dropped(data):
    entity, paths = data.get("entity"), data.get("paths") or []
    if not paths:
        return
    if not entity:
        return say(error="Drop it on something: the floor, a wall, a board.")

    def run():
        say("Fetching the picture")
        try:
            im, name = intake.take(paths[0])
            e = next((e for e in editor.scene.entities() if e["id"] == entity), None)
            if e is None:
                return say(error="That thing isn't there any more.")
            lib = library()
            i = "%x" % int(time.time() * 10)
            os.makedirs(os.path.join(home, i), exist_ok=True)
            im.save(os.path.join(home, i, "picture.png"), compress_level=2)
            lib["materials"][i] = {"name": name, "seamless": bool(surface.repeats(im)), "next": 1, "looks": {}}
            keep(lib)
            state.entity = entity
            editor.selection.set([entity])
            again(i, dict(surface.START), "Drop a picture", entity)
        except intake.NoPicture as e:
            say(error=str(e))
        except Exception as e:
            say(error="It went wrong: %s" % e)
            editor.log.error(traceback.format_exc())
    threading.Thread(target=run, daemon=True).start()


@plugin.subscribe("selection.changed")
def selected(data):
    ids = data.get("entities") or []
    state.entity = ids[0] if len(ids) == 1 else 0
    now["error"] = ""
    editor.invalidate()


@plugin.subscribe("scene.changed")
def changed():
    editor.invalidate()


def current():
    """(material id, version, the version's look, the library, the entity) of what is selected."""
    lib = library()
    try:
        raw = dict(editor.scene.get(state.entity), id=state.entity) if state.entity else {}
    except agpu.BusError:
        raw = {}
    has = on_entity(lib, raw)
    return (has[0], has[1], lib["materials"][has[0]]["looks"][has[1]], lib, raw) if has else (None, None, None, lib, raw)


def option(**new):
    i, _, look, _, _ = current()
    if i:
        waiting = next((q for q in queue if q["id"] == i and q["entity"] is None), None)
        again(i, dict(waiting["options"] if waiting else look["options"], **new), "Change the material")


@plugin.on("source", kind="click")
def pick(at):
    _, _, look, _, _ = current()
    if look and look["way"] in ("Blend", "Grow"):
        option(x=float(at["x"]), y=float(at["y"]))


@plugin.on("used", kind="select")
def use(k):
    """Another material, for the thing that is selected."""
    _, _, _, lib, raw = current()
    ids = [j for j, m in reversed(list(lib["materials"].items())) if m["looks"]]
    if raw and isinstance(k, int) and 0 <= k < len(ids):
        put(lib, "Use a material", {raw["id"]: (ids[k], max(lib["materials"][ids[k]]["looks"], key=int))})


@plugin.on("off")
def off():
    i, _, _, lib, raw = current()
    if i:
        put(lib, "Take the material off", back=[raw["id"]])


@plugin.view("main")
def main():
    i, v, look, lib, raw = current()
    with ui.column(gap=8) as root:
        if now["text"]:
            ui.node("meter", value=.5, text=now["text"], width=284)
        if now["error"]:
            ui.text(now["error"], style="dim")
        if not i:
            ui.text("Drop a picture on something", style="title")
            ui.text("From Finder, or straight from a web page. The floor, a wall, a board, the things on the plinths.", style="dim")
        else:
            m = lib["materials"][i]
            waiting = next((q for q in queue if q["id"] == i and q["entity"] is None), None)
            o, way = dict(surface.START, **(waiting["options"] if waiting else look["options"])), look["way"]
            folder = os.path.join(home, i)
            ui.text(m["name"], style="title")
            ui.image(os.path.join(folder, "preview-%s.png" % v), height=357)
            ui.dropdown("way", WAYS, o["way"], label="Pattern", on_change=lambda x: option(way=x))
            if way == "Whole picture":
                ui.text("Stretched over the surface once.", style="dim")
            elif way == "As it is" and m["seamless"]:
                ui.text("This picture already repeats.", style="dim")
            if way != "Whole picture" and plane_of(lib, raw):
                ui.number("metres", o["metres"], label="Size", min=.1, max=10, step=.05, slider=True, unit="m", on_change=lambda x: option(metres=float(x)))
            ui.number("bumps", o["bumps"], label="Bumps", min=0, max=1.5, step=.01, slider=True, on_change=lambda x: option(bumps=float(x)))
            ui.toggle("flip", "Dark parts stand out", o["flip"], on_change=lambda x: option(flip=bool(x)))
            ui.number("rough", o["rough"], label="Roughness", min=.05, max=1, step=.01, slider=True, on_change=lambda x: option(rough=float(x)))
            ui.number("vary", o["vary"], label="Variation", min=0, max=1, step=.01, slider=True, on_change=lambda x: option(vary=float(x)))
            ui.number("metal", o["metal"], label="Metal", min=0, max=1, step=.01, slider=True, on_change=lambda x: option(metal=float(x)))
            if way in ("Blend", "Grow"):
                with ui.section("cut", "Which piece", open=o["piece"] < 1):
                    ui.image(os.path.join(folder, "source-%s.png" % v), height=284 / look["aspect"], id="source", aspect=look["aspect"])
                    ui.number("piece", o["piece"], label="Piece", min=.15, max=1, step=.01, slider=True, on_change=lambda x: option(piece=float(x)))
                    ui.number("even", o["even"], label="Even light", min=0, max=1, step=.01, slider=True, on_change=lambda x: option(even=float(x)))
                    if way == "Grow":
                        ui.button("seed", "Another one", on_click=lambda: option(seed=int(o["seed"]) + 1))
            ui.button("off", "Take it off", style="ghost")
        made = [(j, x) for j, x in reversed(list(lib["materials"].items())) if x["looks"]]
        if made and state.entity:
            with ui.section("all", "Made so far", open=not i):
                ui.list("used", [ui.item(x["name"], detail=x["looks"][max(x["looks"], key=int)]["way"]) for _, x in made], selected=next((k for k, (j, _) in enumerate(made) if j == i), None))
    return root


def show():
    time.sleep(1.5)
    try:
        editor.commands.run("view.show.%s/main" % plugin.id)
    except agpu.BusError:
        pass


threading.Thread(target=show, daemon=True).start()
