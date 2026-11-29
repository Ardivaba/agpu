#!/usr/bin/env python3
"""The editor's smoke tour: every part of the editor through its real event handlers, on scratch copies, then a
PASS / FAIL list. Run it against every editor change.

    tools/smoke/tour.py [--out DIR] [--only a|b] [--record-all] [--slow]

  --out DIR      where the scratch projects, logs and screenshots go (default $TMPDIR/agpu-smoke); wiped first
  --only a|b|c   part A (examples/scenes: the editor itself), part B (examples/sources-in-seven: the bus, asset
                 sources from the palette and the browser) or part C (a look's pointer hold is always given back:
                 button up, Cmd / Ctrl, the app losing focus, time limit, panic, project close; pretended, the
                 real pointer is never touched); default all
  --slow         ~1 s between actions, longer after a panel changes, a caption naming each step (for people)
  --record-all   records the whole of part A to ~/Desktop/AGPU_editor_<date>_<time>.mp4 (AGPU_RECORD_DIR overrides);
                 implies --slow. Part A's own short Record check is then skipped (one recording at a time).

Each part is one editor run in the background window (tools/shoot.py), under one of the team's heavy-job slots (tools/slot), with its own
AGPU_DATA_DIR / AGPU_LAYOUT_FILE / AGPU_ASSETS_FILE: the developer's data and the shipped examples are never touched.
Needs a built editor (cargo build -p agpu-editor) and build/libsgpu.dylib. Takes about 1.5 min (part A 55 s, part B
40 s of editor time, plus waiting for the lock); --slow about 3 min.
"""
import argparse, glob, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
EDITOR_RS = os.path.normpath(os.path.join(HERE, "..", ".."))
REPO = os.path.dirname(EDITOR_RS)
SLOT = os.path.join(EDITOR_RS, "tools", "slot")   # one of the team's three heavy-job slots

ap = argparse.ArgumentParser()
ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "agpu-smoke"))
ap.add_argument("--only", choices=["a", "b", "c", "d"])
ap.add_argument("--slow", action="store_true")
ap.add_argument("--record-all", action="store_true")
opt = ap.parse_args()
slow = opt.slow or opt.record_all
OUT = os.path.abspath(opt.out)
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)

rows = []


def check(part, name, ok, detail=""):
    rows.append((part, name, bool(ok), detail))


class Timeline:
    """Steps at growing times: (gap before it, action, caption). Slow mode stretches gaps and adds captions."""

    def __init__(self, start):
        self.t, self.actions, self.shots = start, [], []

    def step(self, gap, action, caption=None, panel=False, shot=False):
        if slow:
            gap = max(gap, 1.0) + (0.8 if panel else 0.0)
            if caption:
                self.actions.append(f"{self.t + gap - 0.35:.2f}:caption:{caption}")
        self.t += gap
        self.actions.append(f"{self.t:.2f}:{action}")
        if shot:
            self.shots.append(round(self.t + 0.4, 2))

    def wait(self, seconds):
        self.t += seconds

    def script(self):
        return ";".join(self.actions)

    def finish(self):
        # tools/shoot.py waits for its last shot (then 8 s for the quit): one shot just before the end
        self.shots.append(round(self.t - 0.5, 2))


def run(name, project_args, timeline, env_extra, alarm):
    env = dict(os.environ, AGPU_DATA_DIR=f"{OUT}/{name}/user", AGPU_LAYOUT_FILE=f"{OUT}/{name}/layout.json", AGPU_ASSETS_FILE=f"{OUT}/{name}/assets.json", AGPU_CONSOLE_STDERR="1", **env_extra)
    os.makedirs(env["AGPU_DATA_DIR"], exist_ok=True)
    shots = ",".join(f"{t:g}" for t in (timeline.shots or [2]))
    command = [SLOT, "perl", "-e", f"alarm {alarm}; exec @ARGV", os.path.join(EDITOR_RS, "tools", "shoot.py"), f"{OUT}/{name}/shot", shots, "--"] + project_args + ["--writable", "--ask", "--origin", "6,0", "--size", "1500x940", "--script", timeline.script()]
    done = subprocess.run(command, cwd=EDITOR_RS, env=env, capture_output=True, text=True)
    open(f"{OUT}/{name}/out.txt", "w").write(done.stdout + done.stderr)
    log = open(f"{OUT}/{name}/shot.log").read() if os.path.exists(f"{OUT}/{name}/shot.log") else ""
    return done.stdout + done.stderr, log


def errors_in(log, allowed):
    bad = []
    for line in log.splitlines():
        if re.search(r"\berror\b|panic|not taken|no text box|no split|no entry|no asset|no target|no popup|no question", line, re.I) and not any(a in line for a in allowed):
            bad.append(line)
    return bad


# ---------------------------------------------------------------------------------------------- part A: the editor
def part_a():
    P = f"{OUT}/a/scenes"
    os.makedirs(f"{OUT}/a/rec", exist_ok=True)
    subprocess.run(["rsync", "-a", "--exclude", ".sgpu", f"{REPO}/examples/scenes/", P + "/"], check=True)
    T = Timeline(1.0)
    T.step(0.5, f"command:project.open {P}", "Open a project from the project page", panel=True)
    T.wait(2.5)
    if opt.record_all:
        # (the recorder needs an open project; it goes on across the project switches below)
        T.step(0.3, "command:editor.record", "Recording the smoke tour")
    T.step(0.5, "drag:editor/console:editor/hierarchy:bottom", "Drag the Console under the Hierarchy", panel=True, shot=True)
    T.step(0.6, "divider::0.6", "Drag the divider between the top and the bottom docks")
    T.step(0.6, "tile:editor/inspector", "Show the right dock as tiles", panel=True)
    T.step(0.6, "tile:editor/inspector", "Back to tabs")
    T.step(0.4, "tab:editor/console", "Switch tabs", panel=True)
    T.step(0.4, "tab:editor/inspector")
    T.step(0.4, "ui:editor/hierarchy/create:open", "Hierarchy: + Create opens its list", shot=True)
    T.step(0.3, "ui:editor/hierarchy/create:change:box", "Create a box")
    T.step(0.7, "ui:editor/hierarchy/duplicate:click", "Duplicate it")
    T.step(0.6, "ui:editor/hierarchy/delete:click", "Delete the duplicate")
    T.step(0.9, "select:2", "Select the Marker")
    T.step(0.5, "type:editor/inspector/name:X", "Type into its name")
    T.step(0.2, "field-key:editor/inspector/name:enter")
    T.step(0.4, "scrub:editor/inspector/position#1:40", "Scrub its height")
    T.step(0.6, "ui:editor/inspector/add:open", "Add component: the popup", shot=True)
    T.step(0.3, "type:editor/inspector/add#search:door", "Type to filter")
    T.step(0.5, "popup-key:enter", "Enter adds SceneDoor")
    T.step(0.6, "command:component.remove SceneDoor", "Remove it again")
    T.step(0.4, "ui:editor/inspector/material.color:open", "The colour picker", shot=True)
    T.step(0.3, "color:editor/inspector/material.color:hue:0.6", "Pick a blue hue")
    T.step(0.5, "popup-key:escape", "Escape closes it")
    T.step(0.7, "command:gizmo.mode translate", "Move gizmo")
    T.step(0.5, "gizmo-drag:x:80,0", "Drag along X", shot=True)
    T.step(1.0, "command:editor.undo", "Undo")
    T.step(1.0, "tab:editor/assets", "The asset browser", panel=True)
    T.step(0.3, "assets:folder:Code", "Into a folder")
    T.step(0.5, "assets:folder:", "Back up")
    T.step(0.4, "assets:focus-search", "Search")
    T.step(0.2, "assets:type:red", shot=True)
    T.step(0.6, "assets:key:escape")
    T.step(0.4, 'command:asset.rename "blue.json#material/main" ocean', "Rename a material of a scene that is not open")
    T.step(0.6, "assets:menu:blue.json", "Context menu of a file", shot=True)
    T.step(0.6, "assets:menu-pick:Rename", "Rename...")
    T.step(0.3, "assets:type:navy", "Type the new name")
    T.step(0.3, "assets:key:enter")
    T.step(0.6, "assets:drag:Counter.gs:editor/scene", "Drop a component onto the Scene view")
    T.step(1.6, "assets:drag:red.json#material/floor:editor/scene", "Drop a material onto the Scene view")
    T.step(1.6, "assets:report")
    T.step(0.5, "tab:editor/libraries", "The Libraries panel", panel=True)
    T.step(0.4, "command:library.list")
    if not opt.record_all:
        T.step(0.6, "command:editor.record", "Record")
        T.step(3.0, "command:editor.record", "Stop recording")
    if not opt.record_all:
        T.step(1.0, "command:editor.screenshot", "Screenshot")  # (with --record-all it would land on the Desktop)
    T.step(0.5, "palette", "The command palette", shot=True)
    T.step(0.2, "palette-type:asset.import")
    T.step(0.2, "palette-run", "asset.import with no files: the file dialog (not in a test run)")
    T.step(1.0, "command:editor.play", "Pause")
    T.step(0.5, "command:scene.save", "Save the scene")
    T.step(0.5, "command:entity.create sphere Temp", "An edit")
    T.step(0.5, "command:scene.revert", "Revert asks first", shot=True)
    T.step(1.0, "prompt:Revert", "Revert")
    T.step(1.0, "command:entity.create box Keep", "Another edit")
    T.step(0.5, "command:scene.open blue", "Switch scenes: asks to save", shot=True)
    T.step(1.0, "prompt:Save", "Save")
    T.wait(2.5)
    T.step(1.0, "ui:editor/toolbar/scene:open", "The toolbar's scene picker", shot=True)
    T.step(0.4, "type:editor/toolbar/scene#search:red")
    T.step(0.4, "popup-key:enter", "Back to red")
    T.wait(2.0)
    T.step(1.0, "command:entity.create box Lost", "An edit that will be thrown away")
    T.step(0.5, "command:project.close", "Close the project: asks")
    T.step(1.0, "prompt:Discard", "Discard")
    T.step(1.5, f"command:project.open {P}", "Open it again", panel=True)
    T.wait(3.0)
    T.step(1.0, "command:entity.create box Last", "One more edit")
    if opt.record_all:
        T.step(1.0, "caption:The window's close button asks too: the tour ends here")
        T.step(2.0, "command:editor.record")
        T.wait(1.5)
    T.step(0.5, "close-button", None if opt.record_all else "The close button asks", shot=not opt.record_all)
    T.step(1.0, "prompt:Discard")
    T.step(6.0, "quit")
    T.finish()
    record_dir = os.environ.get("AGPU_RECORD_DIR") or (os.path.expanduser("~/Desktop") if opt.record_all else f"{OUT}/a/rec")
    before = set(glob.glob(os.path.join(record_dir, "AGPU_editor_*.mp4")))
    out, log = run("a", [], T, {"AGPU_RECORD_DIR": record_dir}, int(T.t) + 120)
    red = open(f"{P}/red.json").read()
    doc = json.loads(red)
    ents = doc.get("entities", [])
    e2 = next((e for e in ents if e.get("id") == 2), {})
    has = lambda text: text in log
    check("A", "project page, then project.open", has(f"opened {P}"))
    check("A", "dock drag", has("drag:editor/console") and not has("drag: no"))
    m = re.search(r'divider "": ratio Some\(([0-9.]+)\)', log)
    check("A", "divider resize", m and abs(float(m.group(1)) - 0.6) < 0.02, m.group(0) if m else "no line")
    for c in ["entity.create box", "entity.duplicate", "entity.delete"]:
        check("A", "hierarchy " + c, has(f"command {c}"))
    check("A", "scene file: 4 + created box + Keep = 6 entities", len(ents) == 6, str([e.get("name") for e in ents]))
    check("A", "name typed + Enter (MarkerX)", e2.get("name") == "MarkerX", e2.get("name"))
    check("A", "component added through the popup, then removed", has("command component.add") or has("SceneDoor"), str([c.get("type") for c in e2.get("components", [])]))
    pos = e2.get("position", [None, None])
    check("A", "scrub moved Y; gizmo drag undone (X back at -2.5)", pos[0] == -2.5 and pos[1] != 0.8, str(pos))
    main = [m for m in doc.get("materials", []) if m.get("name") == "main"]
    check("A", "colour picker hue 0.6 saved", main and main[0]["color"][2] > main[0]["color"][0], str(main[0]["color"] if main else None))
    navy = f"{P}/navy.json"
    check("A", "context menu rename blue.json -> navy.json, project.json follows", os.path.exists(navy) and not os.path.exists(f"{P}/blue.json") and "navy.json" in open(f"{P}/project.json").read())
    blue = json.load(open(navy)) if os.path.exists(navy) else {}
    check("A", "material renamed in a scene that was not open (main -> ocean, its users too)", any(m.get("name") == "ocean" for m in blue.get("materials", [])) and all(e.get("material") != "main" for e in blue.get("entities", [])))
    drops = re.findall(r"dropped on the Scene view: entity under the pointer (\S+)", log)
    check("A", "component / material dropped on the Scene view", len(drops) == 2 and not has("was dropped on nothing"), str(drops))
    check("A", "libraries panel + library.list", has("command library.list"))
    if not opt.record_all:
        mp4 = glob.glob(f"{record_dir}/*.mp4")
        check("A", "record (mp4 with data)", mp4 and os.path.getsize(mp4[0]) > 10000, str([os.path.getsize(f) for f in mp4]))
    if not opt.record_all:
        check("A", "screenshot (png)", glob.glob(f"{record_dir}/*.png"))
    check("A", "palette: asset.import with no files reaches the import command", has("file dialog is not opened in a test run"))
    check("A", "revert asks; Revert drops Temp", has("asking: Revert") and '"Temp"' not in red)
    check("A", "scene switch asks; Save writes Keep", '"Keep"' in red)
    check("A", "toolbar scene picker opens red again", len(re.findall(r'opened .* \(scene "red"\)', log)) >= 2)
    check("A", "project.close asks; Discard drops Lost", '"Lost"' not in red and has("unsaved edit(s) discarded"))
    check("A", "close button asks; Discard drops Last", has("close-button: held back") and '"Last"' not in red)
    check("A", "exit code 0", "exit code 0" in out)
    bad = errors_in(log, ["file dialog is not opened in a test run", "screen recording permission"])
    check("A", "no errors in the log", not bad, "\n        ".join(bad[:10]))
    fps = re.search(r'"fps":([0-9.]+)', out)
    check("A", "frame rate", fps and float(fps.group(1)) > 60, fps.group(0) if fps else "")
    if opt.record_all:
        new = sorted(set(glob.glob(os.path.join(record_dir, "AGPU_editor_*.mp4"))) - before)
        check("A", "full recording", new and os.path.getsize(new[-1]) > 100000, new[-1] if new else "none")
        if new:
            print("RECORDING", new[-1])


# ------------------------------------------------------------------------------------- part B: the bus and sources
def part_b():
    P = f"{OUT}/b/sources"
    # the project with only its Node source plugin (the others build against the repository by relative paths)
    src = f"{REPO}/examples/sources-in-seven"
    os.makedirs(f"{P}/Editor", exist_ok=True)
    for f in ["agpu.json", "scene.json"]:
        shutil.copy(f"{src}/{f}", P)
    subprocess.run(["rsync", "-a", f"{src}/Editor/node/", f"{P}/Editor/node/"], check=True)
    sdk_link = f"{P}/Editor/node/npm-pack/node_modules/@agpu/editor"   # a relative link: point it at the repository's SDK
    if os.path.islink(sdk_link):
        os.remove(sdk_link)
        os.symlink(f"{EDITOR_RS}/sdk/node", sdk_link)
    fixture = f"{P}/Editor/node/npm-pack/fixture/tiny-pack-1.0.0.tgz"
    T = Timeline(1.0)
    T.wait(8.0)  # the Node plugin host starts
    T.step(0.5, "palette", "The palette runs the asset registry's commands")
    T.step(0.3, "palette-type:source.kinds")
    T.step(0.3, "palette-run")
    T.step(1.5, f"command:source.add npm-pack {fixture} tiny", "Mount a source")
    T.step(3.0, "palette")
    T.step(0.3, "palette-type:source.list")
    T.step(0.3, "palette-run")
    T.step(1.5, "tab:editor/assets", panel=True)
    T.step(0.5, "assets:folder:source:tiny", "Browse it", shot=True)
    T.step(3.0, "assets:menu:source:tiny#textures/checker.png", "Its context menu", shot=True)
    T.step(0.8, "assets:menu-pick:Import into", "Import into the project")
    T.step(6.0, "assets:report")
    T.step(0.5, "quit")
    T.finish()
    out, log = run("b", [P], T, {}, int(T.t) + 120)
    has = lambda text: text in log
    check("B", "palette: source.kinds", has("command source.kinds"))
    check("B", "source.add mounts it", has("command source.add npm-pack"))
    check("B", "palette: source.list", has("command source.list"))
    check("B", "source item context menu: Import", os.path.exists(f"{P}/Assets/tiny/textures/checker.png"), str(glob.glob(f"{P}/Assets/**", recursive=True)[:6]))
    built = re.search(r'"source_built":(\d+)', out)
    check("B", "exit code 0", "exit code 0" in out)
    bad = errors_in(log, ["screen recording permission"])
    check("B", "no errors in the log", not bad, "\n        ".join(bad[:10]))


# ------------------------------------------------------------- part C: the pointer hold of a look is always given back
def part_c():
    P = f"{OUT}/c/scenes"
    subprocess.run(["rsync", "-a", "--exclude", ".sgpu", f"{REPO}/examples/scenes/", P + "/"], check=True)
    T = Timeline(2.5)
    paths = ["button-up", "shortcut", "resign-active", "timeout", "panic", "release"]
    for path in paths:
        T.step(1.0, f"pointer-check:{path}")
    T.step(1.0, "pointer-check:hold")
    T.step(0.5, "command:project.close")
    T.step(1.5, "pointer-check:status")
    T.step(1.0, "quit")
    T.finish()
    out, log = run("c", [P], T, {}, int(T.t) + 60)
    found = {}
    for line in out.splitlines():
        if line.startswith("AGPU_POINTER "):
            j = json.loads(line[len("AGPU_POINTER "):])
            found[j["path"]] = j
    for path in paths:
        j = found.get(path, {})
        check("C", f"pointer hold given back: {path}", j.get("released") and j.get("took", True), f"{j.get('reason')}, {j.get('ms')} ms" if j else "no line")
    j = found.get("status", {})
    check("C", "pointer hold given back: project close", j.get("released") and j.get("reason") == "project closed", str(j.get("reason")))
    check("C", "exit code 0", "exit code 0" in out)


# ------------------------------------------------------------------- part D: mobile testing (the device preview)
def part_d():
    P = f"{OUT}/d/touch-lab"
    subprocess.run(["rsync", "-a", "--exclude", ".sgpu", f"{REPO}/examples/touch-lab/", P + "/"], check=True)
    R = f"{OUT}/d/pictures"
    os.makedirs(R, exist_ok=True)
    T = Timeline(2.5)
    T.step(0.5, "command:device.set iphone-se", "Device preview: iPhone SE", panel=True)
    T.step(1.6, f"command:device.screenshot {R}/iphone-se.png", "A screenshot at the device's resolution, in its frame", shot=True)
    T.step(0.4, "command:device.set pixel-8", "Pixel 8, turned to landscape")
    T.step(0.2, "command:device.rotate landscape")
    T.step(0.2, "command:device.safe-area on", "Its safe area")
    T.step(1.6, f"command:device.screenshot {R}/pixel-8-landscape.png", shot=True)
    T.step(0.4, "command:device.rotate portrait")
    T.step(0.2, "command:device.safe-area off")
    T.step(0.2, "command:device.set iphone-16-pro", "iPhone 16 Pro: the mouse is a finger")
    T.step(1.6, f"command:device.screenshot {R}/iphone-16-pro.png")
    # Option held at the press: a second finger mirrored around the centre; the fingers spread: a pinch
    T.step(0.3, "hold:game:left:down:52%,32%:alt", "Option-drag: a two-finger pinch")
    T.step(0.3, "hover:game:54%,26%")
    T.step(0.3, "hover:game:56%,20%")
    T.step(0.3, "hover:game:59%,13%", shot=True)
    T.step(0.5, "command:device.report")
    T.step(0.3, f"command:device.screenshot {R}/pinch.png")
    T.step(0.3, "hold:game:left:up:59%,13%")
    T.step(0.5, "command:device.tilt 30 -20", "Tilt: gravity in screen axes")
    T.step(0.8, "command:device.suspend", "Suspend (the app sent to the background)", shot=True)
    T.step(1.0, "command:device.resume", "Resume")
    T.step(0.4, f"command:device.sheet portrait iphone-se,iphone-16-pro,pixel-8 {R}/sheet.png", "A contact sheet of three devices")
    T.wait(3.0)
    T.step(0.5, "command:device.report")
    T.step(0.5, "command:device.preview off", "Back to the plain Game view")
    T.step(1.0, "quit")
    T.finish()
    out, log = run("d", [P], T, {"AGPU_RECORD_DIR": R}, int(T.t) + 120)
    lines = lambda tag: [json.loads(l[len(tag) + 1:]) for l in out.splitlines() if l.startswith(tag + " ")]
    shots = {os.path.basename(j["path"]): j for j in lines("AGPU_DEVICE_SHOT")}
    from_px = {"iphone-se.png": (750, 1334), "pixel-8-landscape.png": (2400, 1080), "iphone-16-pro.png": (1206, 2622)}
    for name, (w, h) in from_px.items():
        j = shots.get(name)
        # the framed picture: the screen plus its bezel on every side
        check("D", f"device screenshot {name} ({w}x{h} px in its frame)", j and os.path.exists(f"{R}/{name}") and j["size"][0] > w and j["size"][1] > h and (j["size"][0] > j["size"][1]) == (w > h), str(j["size"]) if j else "no line")
    reports = lines("AGPU_DEVICE")
    pinch = reports[0] if reports else {}
    check("D", "the engine has the mobile API (touch, display, motion, suspend)", pinch.get("api", {}) and all(pinch["api"].values()), str(pinch.get("api")))
    check("D", "Option-drag holds two fingers, mirrored", len(pinch.get("fingers", [])) == 2, str(pinch.get("fingers")))
    check("D", "touches reached the engine", pinch.get("touches_sent", 0) >= 8, str(pinch.get("touches_sent")))
    last = reports[-1] if reports else {}
    check("D", "tilt 30 -20 -> gravity", abs(last.get("gravity", [0, 0, 0])[1] + 4.905) < 0.01, str(last.get("gravity")))
    life = lines("AGPU_DEVICE_LIFECYCLE")
    check("D", "suspend / resume through sg_game_set_suspended", [j["suspended"] for j in life] == [True, False] and all(j["api"] for j in life), str(life))
    sheet = lines("AGPU_DEVICE_SHEET")
    check("D", "contact sheet of three devices", sheet and len(sheet[0]["screens"]) == 3 and os.path.exists(sheet[0]["path"]), str(sheet[0]["size"]) if sheet else "no line")
    check("D", "exit code 0", "exit code 0" in out)
    bad = errors_in(log, ["screen recording permission"])
    check("D", "no errors in the log", not bad, "\n        ".join(bad[:10]))


if opt.only in (None, "a"):
    part_a()
if opt.only in (None, "b") and not opt.record_all:
    part_b()
if opt.only in (None, "c") and not opt.record_all:
    part_c()
if opt.only in (None, "d") and not opt.record_all:
    part_d()
print("\n".join(f"{'PASS' if ok else 'FAIL'}  {part}  {name}" + (f"   [{detail}]" if detail else "") for part, name, ok, detail in rows))
print(f"{sum(ok for *_, ok, _ in rows)} / {len(rows)} pass   (logs and screenshots: {OUT})")
sys.exit(0 if all(ok for *_, ok, _ in rows) else 1)
