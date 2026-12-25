#!/usr/bin/env python3
"""Converts the Synty packs of a folder into models the engine loads, and writes a JSON catalog of them.

    python tools/synty-assets/import.py --root <folder with the packs> [--only TEXT] [--force] [--no-sheets] [--jobs N]

Needs trimesh, numpy, pillow and pyyaml (a venv: see README.md), node, and the FBX reader of agpu-importers-common
(python libraries/agpu-importers-common/Editor/common-importers/native/build.py). What it reads:

  *_SourceFiles_*.zip    a POLYGON source pack: unpacked beside the zip into a folder of its name, every FBX converted.
                         Its MaterialList_*.txt says which texture a mesh wears (the FBX files name working titles).
  SIDEKICK_*.unitypackage  the ready characters: each .sk recipe names some thirty skinned part FBX files, joined here on
                         their shared skeleton, wearing the recipe's colour map. The single parts are catalogued, not converted.

and writes into the same folder, which is licensed content and stays out of the repository:

  models/<pack>/<name>.glb        metres, +Y up; textures shared in models/<pack>/textures/
  catalog.json                    every asset of every pack (catalog.mjs), with "model" on the converted ones
  models.json                     the converted models alone, one a line: name, category, file, size, triangles, preview
  previews/<pack>-<category>-N.png  labelled pictures of them, rendered by the engine
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(REPO, "libraries", "agpu-importers-common", "Editor", "common-importers"))
import glb        # noqa: E402
import models     # noqa: E402
import yaml       # noqa: E402
from PIL import Image, ImageDraw, ImageFont   # noqa: E402

PICTURES = (".png", ".tif", ".tiff", ".tga", ".jpg", ".jpeg", ".psd")


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def short(pack):
    """POLYGON_Dungeon_Pack_SourceFiles_v4 -> polygon-dungeon, SIDEKICK_Fantasy_Knights_Unity_2021_3_v1_0_7 -> sidekick-fantasy-knights"""
    return re.sub(r"-pack$", "", slug(re.split(r"_(?:SourceFiles|Source_Files|Unity)\b|_(?:SourceFiles|Unity)_", pack)[0]))


# ---- sources ---------------------------------------------------------------------------------------------------------

def unpack_zip(path):
    """The zip's files in a folder of its name; entries that would land elsewhere are refused."""
    target = path[:-4]
    if os.path.isdir(target):
        return target
    part = target + ".unpacking"
    shutil.rmtree(part, ignore_errors=True)
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            name = entry.filename.replace("\\", "/")
            if name.startswith("/") or ":" in name or ".." in name.split("/"):
                raise SystemExit("%s: refusing the entry %r" % (os.path.basename(path), entry.filename))
        archive.extractall(part)
    os.rename(part, target)
    return target


def read_package(path):
    """{Unity path: (bytes, tar member)} of a .unitypackage."""
    names, assets = {}, {}
    with tarfile.open(path, "r:gz") as tar:
        for member in tar:
            guid, _, what = member.name.lstrip("./").partition("/")
            if what == "pathname":
                names[guid] = tar.extractfile(member).read().decode("utf-8", "replace").split("\n")[0].strip()
            elif what == "asset":
                assets[guid] = (tar.extractfile(member).read(), member.name)
    return {names[g]: a for g, a in assets.items() if g in names}


def material_list(folder):
    """{mesh name (lower case): [{"slot", "albedo", "normal", "emission"} per material slot]} from MaterialList_*.txt"""
    meshes = {}
    for name in sorted(os.listdir(folder)):
        if not re.match(r"materiallist.*\.txt$", name, re.I):
            continue
        slots = None
        with open(os.path.join(folder, name), encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                key, _, value = line.partition(": ")
                value = re.sub(r"\s*\(_\w+\)$", "", value).strip()
                if key == "Mesh Name":
                    fresh = value.lower() not in meshes
                    slots = []
                    if fresh:
                        meshes[value.lower()] = slots
                elif key == "Slot" and slots is not None:
                    slots.append({"slot": value})
                elif key in ("Albedo", "Normal", "Emission") and slots:
                    slots[-1].setdefault(key.lower(), value)
    return meshes


def texture_finder(files):
    """A lookup from the texture names of a MaterialList to the files that were shipped, which are named otherwise
    (PolygonDungeon_01.png is Dungeons_Texture_01.png, FloorTile_09_A.png is Dungeons_Texture_FloorTile_09_01.png)."""
    stems = {os.path.splitext(os.path.basename(f))[0].lower(): f for f in files}

    def key(name):
        name = re.sub(r"normals?", "normal", name.lower())
        name = re.sub(r"^(polygon)?dungeons?_(texture_)?", "", name)
        return re.sub(r"[^a-z0-9]", "", name)
    keyed = {}
    for stem, file in sorted(stems.items()):
        keyed.setdefault(key(stem), file)

    def find(name):
        stem = os.path.splitext(name or "")[0].lower()
        if not stem:
            return None
        letter = re.sub(r"_([a-d])$", lambda m: "_0%d" % (ord(m.group(1)) - 96), stem)
        for candidate in (stem, letter, re.sub(r"_0\d(_normal)", r"\1", stem), re.sub(r"_0\d$", "", stem)):
            if candidate in stems:
                return stems[candidate]
            if key(candidate) in keyed:
                return keyed[key(candidate)]
        return None
    return find


# ---- what a slot looks like ------------------------------------------------------------------------------------------

def dress(slot, find):
    """A MaterialList slot as the importer's material. Synty's effect shaders have no counterpart here: their slots get
    a plain colour of the right kind."""
    name = slot["slot"]
    out = {"name": name, "color": [1, 1, 1, 1], "roughness": 0.85, "metallic": 0.0}
    texture = find(slot.get("albedo"))
    if texture:
        out["texture"] = texture
    if find(slot.get("normal")):
        out["normal"] = find(slot["normal"])
    if find(slot.get("emission")):
        out["emissiveTexture"] = find(slot["emission"])
    if re.search(r"water", name, re.I):
        out.update(color=[0.05, 0.16, 0.12, 0.8], roughness=0.1, alphaMode="BLEND")
    elif re.search(r"flame|fire", name, re.I):
        out.update(color=[1, 0.45, 0.1, 1], emissive=[4, 1.6, 0.3])
    elif re.search(r"^transparent|glass", name, re.I):
        out.update(color=[1, 1, 1, 0.35], roughness=0.1, alphaMode="BLEND")
    elif re.search(r"^ghost", name, re.I):
        out.update(color=[1, 1, 1, 0.65], alphaMode="BLEND", doubleSided=True)
    elif re.search(r"^fx_|^dust|soft", name, re.I):
        out.update(color=[1, 1, 1, 0.4], alphaMode="BLEND", doubleSided=True)
    return out


# ---- one model (runs in a worker process) ----------------------------------------------------------------------------

def share_textures(path, folder):
    """Moves a .glb's pictures into folder/textures (one file per picture, whoever uses it) and measures the model."""
    document, buffers, images = glb.read(path)
    views = document.get("bufferViews", [])
    dead = {i["bufferView"] for i in document.get("images", []) if "bufferView" in i}
    blob, kept, remap = bytearray(), [], {}
    for index, view in enumerate(views):
        if index in dead:
            continue
        blob.extend(b"\0" * (-len(blob) % 4))
        start = view.get("byteOffset", 0)
        remap[index] = len(kept)
        kept.append(dict(view, buffer=0, byteOffset=len(blob)))
        blob.extend(buffers[view["buffer"]][start:start + view["byteLength"]])
    for accessor in document.get("accessors", []):
        if "bufferView" in accessor:
            accessor["bufferView"] = remap[accessor["bufferView"]]
    known = _worker["textures"]
    for image, data in zip(document.get("images", []), images):
        if "bufferView" in image:
            view = views[image["bufferView"]]
            start = view.get("byteOffset", 0)
            data = bytes(buffers[view["buffer"]][start:start + view["byteLength"]])
        digest = hashlib.sha256(data).hexdigest()
        name = known.get(digest)
        if not name:                                            # embedded in the FBX
            name = digest[:16] + (".png" if data[:4] == b"\x89PNG" else ".jpg")
            target = os.path.join(folder, "textures", name)
            if not os.path.exists(target):
                with open(target + ".%d" % os.getpid(), "wb") as f:
                    f.write(data)
                os.replace(target + ".%d" % os.getpid(), target)
        image.pop("bufferView", None)
        image.pop("mimeType", None)
        image["uri"] = "textures/" + name
    document["bufferViews"] = kept
    document["buffers"] = [{"byteLength": len(blob)}]
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)))
        f.write(struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + blob)
    low, high = [math.inf] * 3, [-math.inf] * 3
    for mesh in document["meshes"]:
        for primitive in mesh["primitives"]:
            box = document["accessors"][primitive["attributes"]["POSITION"]]
            low = [min(a, b) for a, b in zip(low, box["min"])]
            high = [max(a, b) for a, b in zip(high, box["max"])]
    facts = glb.summary(document)
    out = {"size": [round(b - a, 3) for a, b in zip(low, high)], "min": [round(v, 3) for v in low], "max": [round(v, 3) for v in high],
           "triangles": facts["triangles"], "materials": [m.get("name", "") for m in document.get("materials", [])]}
    if document.get("skins"):
        out["joints"] = len(document["skins"][0]["joints"])
    if document.get("animations"):
        out["clips"] = [a.get("name", "") for a in document["animations"]]
    return out


_worker = {}


def start_worker(textures):
    _worker["textures"] = textures


def measure(file):
    """(is it skinned, its longest side in metres as the file declares its unit)"""
    try:
        meta, vertices, _ = models._fbx_read(file)
        return bool(meta["skins"]), float((vertices[:, :3].max(0) - vertices[:, :3].min(0)).max()) if len(vertices) else 0.0
    except Exception:
        return False, 0.0


def fix_units(jobs, pool):
    """Older POLYGON packs hold their props in metres in files that say centimetres: a door reads as 2.5 cm. A pack is one
    of those when its middle prop is under 10 cm. Then every static model grows a hundredfold, except the few that were
    exported right: what a character wears (SM_Item_Chr_*, made with the characters) and what would pass LARGEST."""
    LARGEST = 50.0
    sizes = list(pool.map(measure, [j["file"] for j in jobs], chunksize=8))
    static = sorted(size for skinned, size in sizes if not skinned and size > 0)
    if len(static) < 20 or static[len(static) // 2] >= 0.1:
        return
    count = 0
    for job, (skinned, size) in zip(jobs, sizes):
        if not skinned and size * 100 <= LARGEST and not re.search(r"_(Chr|Attach)_", job["name"]):
            job["options"]["scale"] = 100
            count += 1
    print("  the pack's props are in metres but say centimetres: %d corrected" % count)


def convert(job):
    """{"name", "file", "folder", "options", ...} -> (job name, facts or None, warnings or the error)"""
    try:
        options = dict(job["options"])
        file = job["file"]
        if options.get("parts"):
            # the part whose file holds the most bones carries the skeleton for the others
            every = [file] + options["parts"]
            every.sort(key=lambda f: (-sum(1 for n in models._fbx_read(f, rigged=True)[0]["nodes"] if n["bone"]), f))
            file, options["parts"] = every[0], every[1:]
        made = models.convert(file, "fbx", job["folder"], job["name"], options)
        path = os.path.join(job["folder"], made["assets"][0]["path"])
        if made["assets"][0]["type"] != "model":
            os.remove(path)
            return job["name"], None, ["animation only"]
        facts = share_textures(path, job["folder"])
        facts["file"] = os.path.basename(path)
        quiet = re.compile(r"converted to metres|LOD / collision|blend shapes dropped|animation takes? dropped")
        return job["name"], facts, [w for w in made["warnings"] if not quiet.search(w)]
    except Exception as error:                                  # one bad file must not stop eight hundred others
        return job["name"], None, ["%s: %s" % (type(error).__name__, error)]


# ---- the packs -------------------------------------------------------------------------------------------------------

def polygon_jobs(folder, out):
    """(jobs, {texture sha256: file name}) of an unpacked source pack."""
    textures = os.path.join(out, "textures")
    os.makedirs(textures, exist_ok=True)
    shipped, known = [], {}
    for base, _, names in os.walk(folder):
        for name in sorted(names):
            if name.lower().endswith(PICTURES):
                target = os.path.join(textures, os.path.splitext(name)[0] + ".png")
                source = os.path.join(base, name)
                if name.lower().endswith(".png"):
                    shutil.copyfile(source, target)
                else:
                    with Image.open(source) as image:
                        image.convert("RGBA" if "A" in image.mode else "RGB").save(target)
                shipped.append(target)
                with open(target, "rb") as f:
                    known.setdefault(hashlib.sha256(f.read()).hexdigest(), os.path.basename(target))
    find, listed = texture_finder(shipped), material_list(folder)
    slots = [s for slots in listed.values() for s in slots]
    common = max({s["slot"] for s in slots}, key=lambda n: sum(s["slot"] == n for s in slots)) if slots else None
    default = dress(next(s for s in slots if s["slot"] == common), find) if common else {"name": "default"}
    missing = sorted({s["albedo"] for s in slots if s.get("albedo") and not find(s["albedo"])})
    if missing:
        print("  textures the pack names but does not hold: %s" % ", ".join(missing))
    dressed = {mesh: [dress(s, find) for s in slots] for mesh, slots in listed.items() if slots}
    jobs = []
    for base, folders, names in os.walk(folder):
        folders[:] = [f for f in folders if not re.search(r"unreal|collision", f, re.I)]     # the same models again, for Unreal
        for name in sorted(names):
            stem, extension = os.path.splitext(name)
            if extension.lower() == ".fbx" and re.fullmatch(r"(\w+_)?Characters", stem):
                # every character of the pack in one file on one skeleton: a model of each, and of what they can wear
                try:
                    meta = models._fbx_read(os.path.join(base, name), rigged=True)[0]
                except Exception as error:
                    print("  %s: %s" % (name, error))
                    continue
                for mesh in sorted({m for m in dressed if re.match(r"sm_chr_", m)}):
                    named = next((n["name"] for n in meta["nodes"] if n["name"].lower() == mesh), None)
                    if named and not any(j["name"] == named for j in jobs) and not os.path.exists(os.path.join(base, named + ".fbx")):
                        jobs.append({"name": named, "file": os.path.join(base, name), "folder": out, "options": {"meshes": [named], "materials": {"*": dressed[mesh][0]}, "slotMaterials": dressed}})
                continue
            if extension.lower() != ".fbx" or re.search(r"_Characters?(_\w+)?$|_Godot$", stem) and not stem.startswith("Character_"):
                continue                                        # every character of the pack in one file
            jobs.append({"name": stem, "file": os.path.join(base, name), "folder": out,
                         "options": {"materials": {"*": dressed[stem.lower()][0] if stem.lower() in dressed else default}, "slotMaterials": dressed}})
    return jobs, known


def sidekick_jobs(package, out, work):
    """(jobs, {sha: texture}, {character: recipe facts}, {part name: part type}) of a Sidekick package."""
    textures = os.path.join(out, "textures")
    os.makedirs(textures, exist_ok=True)
    parts, known, recipes, types, jobs = {}, {}, {}, {}, []
    for path, (data, _) in package.items():
        if path.lower().endswith(".fbx") and "/Resources/Meshes/" in path:
            name = os.path.splitext(os.path.basename(path))[0]
            parts[name] = os.path.join(work, name + ".fbx")
            with open(parts[name], "wb") as f:
                f.write(data)
    recipes_found = {p: yaml.safe_load(d.decode("utf-8", "replace").replace("\t", " ")) for p, (d, _) in sorted(package.items()) if p.endswith(".sk")}
    for recipe in recipes_found.values():
        for part in recipe["Parts"]:
            types.setdefault(re.search(r"_(\d\d[A-Z]{4})_", part["Name"]).group(1), part["PartType"])
    for path, (data, member) in sorted(package.items()):
        if not path.endswith(".sk"):
            continue
        name = os.path.splitext(os.path.basename(path))[0]
        files, swapped, absent = [], {}, []
        for part in recipes_found[path]["Parts"]:
            wanted = part["Name"]
            if wanted not in parts:                             # a part of a pack that isn't here: the plain human one, if any
                code = re.search(r"_(\d\d[A-Z]{4}_\w+)$", wanted).group(1)
                plain = next((p for p in sorted(parts) if p.startswith("SK_HUMN_BASE_") and p.endswith("_" + code)), None)
                if not plain:
                    absent.append(wanted)
                    continue
                swapped[wanted] = wanted = plain
            files.append(parts[wanted])
        colour = next((d for p, (d, _) in package.items() if p.startswith(path.rsplit("/", 1)[0] + "/") and p.endswith("ColorMap.png")), None)
        material = {"name": name, "color": [1, 1, 1, 1], "roughness": 0.7, "metallic": 0.0}
        if colour:
            # a swatch per few pixels: enlarged without smoothing, or the engine's own resampling runs them together
            with Image.open(io.BytesIO(colour)) as image:
                target = os.path.join(textures, name + ".png")
                image.convert("RGB").resize((1024, 1024), Image.NEAREST).save(target)
            with open(target, "rb") as f:
                known[hashlib.sha256(f.read()).hexdigest()] = name + ".png"
            material["texture"] = target
        recipes[name] = {"recipe": path, "member": member, "bytes": len(data), "parts": [os.path.basename(f)[:-4] for f in files]}
        if swapped:
            recipes[name]["swapped"] = swapped
        if absent:
            recipes[name]["absent"] = absent
        jobs.append({"name": name, "file": files[0], "folder": out, "options": {"parts": files[1:], "materials": {"*": material}, "jointOrder": "name"}})
    return jobs, known, recipes, types


CATEGORY = [(r"^(SK|SM)?_?(Chr|Character)_", "characters"), (r"^SM_Wep_", "weapons"), (r"^FX_|_Particle$|_Flame_|_LightRay_", "effects"), (r"_Trap_", "traps"),
            (r"^SM_Item_Chr_", "characters.attachments"), (r"^SM_Item_", "items"), (r"_(Door|Gate|Portcullis|Window)", "architecture.doors-windows"),
            (r"_(Stair|SpiralStair|Ladder|Railing|Bridge)", "architecture.stairs-bridges"), (r"_(Wall|Alcove|Arch)", "architecture.walls"),
            (r"_(Floor|Tile|Tiles|Ground|Path)", "architecture.floors"), (r"_(Pillar|Column|Beam|Support|Pole)", "architecture.pillars"),
            (r"_(Ceiling|Roof)", "architecture.ceilings"), (r"_(Bone|BonePile|Skull|Rib)", "bones"), (r"_(Crystal|Gem)", "crystals"),
            (r"_(Rock|Rubble|Stalag|Cliff|Cave|Boulder|Pebble|Dirt)", "nature.rocks"), (r"_(Mushroom|Shroom|Root|Vine|Tree|Moss|Plant|Grass)", "nature.plants"),
            (r"_(Candle|Torch|Lantern|Brazier|Chandelier|Lamp)", "lighting"), (r"^SM_Env_", "environment")]


def categorise(name, given):
    return next((category for pattern, category in CATEGORY if re.search(pattern, name, re.I)), given)


# ---- pictures --------------------------------------------------------------------------------------------------------

COLUMNS, ROWS, CELL = 8, 5, 200


def sheets(root, entries, jobs):
    """previews/: every converted model at one size, its name and measures below it, rendered by the engine."""
    player = os.path.join(REPO, "build", "sgpu-player" + (".exe" if os.name == "nt" else ""))
    if not os.path.exists(player):
        print("no previews: build the engine first (node build.mjs)")
        return
    folder = os.path.join(root, "previews")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    groups = {}
    for entry in entries:
        groups.setdefault((entry["pack"].startswith("sidekick") and "sidekick" or entry["pack"], entry["category"].split(".")[0]), []).append(entry)
    pages = []
    for (pack, category), members in sorted(groups.items()):
        members.sort(key=lambda e: (e["category"], e["name"]))
        for page in range(0, len(members), COLUMNS * ROWS):
            pages.append(("%s-%s-%d.png" % (pack, category, page // (COLUMNS * ROWS) + 1), members[page:page + COLUMNS * ROWS]))
    font = ImageFont.load_default(11)
    # the camera looks down on the models from the front right
    yaw, pitch = math.radians(30), math.radians(22)
    forward = (-math.sin(yaw) * math.cos(pitch), -math.sin(pitch), -math.cos(yaw) * math.cos(pitch))
    right = (math.cos(yaw), 0, -math.sin(yaw))
    up = (right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0])

    def draw(page):
        name, members = page
        rows = math.ceil(len(members) / COLUMNS)
        scene = {"schema": 1, "environment": {"sky_top": [0.045, 0.05, 0.06], "sky_horizon": [0.045, 0.05, 0.06], "sky_ground": [0.045, 0.05, 0.06], "ambient": [0.55, 0.55, 0.6],
                 "sun": {"direction": [-0.55, -0.7, -0.45], "color": [1, 0.97, 0.9], "intensity": 2.4, "size": 0, "shadows": False}},
                 "meshes": [], "entities": []}
        for i, entry in enumerate(members):
            x, y = i % COLUMNS - (COLUMNS - 1) / 2, (rows - 1) / 2 - i // COLUMNS + 0.06
            box = entry["size"]
            # as large as fits: the box's extent on screen, not its longest side
            wide = sum(abs(right[k]) * box[k] for k in range(3))
            tall = sum(abs(up[k]) * box[k] for k in range(3))
            scale = 0.8 / max(wide, tall, 1e-3)
            middle = [(a + b) / 2 * scale for a, b in zip(entry["min"], entry["max"])]
            under = entry["category"] == "architecture.ceilings"     # one-sided, made to be seen from below: turned over
            if under:
                middle = [middle[0], -middle[1], -middle[2]]
            at = [right[k] * x + up[k] * y - middle[k] for k in range(3)]
            scene["meshes"].append({"name": "m%d" % i, "gltf": os.path.join(root, entry["file"]).replace("\\", "/")})
            scene["entities"].append({"id": i + 1, "name": entry["name"], "mesh": "m%d" % i, "position": at, "rotation": [1, 0, 0, 0] if under else [0, 0, 0, 1], "scale": [scale] * 3})
        away = 20
        scene["camera"] = {"type": "orthographic", "size": rows / 2, "position": [-forward[k] * away for k in range(3)], "target": [0, 0, 0], "near": 0.1, "far": 60}
        work = tempfile.mkdtemp(prefix="agpu-sheet-")
        try:
            with open(os.path.join(work, "scene.json"), "w") as f:
                json.dump(scene, f)
            # without its coarser levels: a model this small on screen would be drawn as a crumpled stand-in
            with open(os.path.join(work, "project.json"), "w") as f:
                json.dump({"info": {"name": "sheet"}, "renderpass": [], "sgpu": {"scene": "scene.json", "lod": {"enabled": False}}}, f)
            shot = os.path.join(work, "shot.png")
            ran = subprocess.run([player, work, "--tools", os.path.join(REPO, ".toolchain"), "--headless", "--frames", "4", "--width", str(COLUMNS * CELL), "--height", str(rows * CELL),
                                  "--screenshot", shot], capture_output=True, text=True, errors="replace", env=dict(os.environ, SGPU_AUDIO_BACKEND="null"), timeout=240)
            complaints = [line for line in (ran.stdout + ran.stderr).splitlines() if re.search(r"\[error\]|can't|cannot|failed|mesh '", line) and "0 failed" not in line]
            if not os.path.exists(shot):
                return name, members, ["no picture: " + (ran.stdout + ran.stderr)[-500:]]
            with Image.open(shot) as image:
                sheet = image.convert("RGB")
            pen = ImageDraw.Draw(sheet)
            for i, entry in enumerate(members):
                x, y = i % COLUMNS * CELL + 4, (i // COLUMNS + 1) * CELL
                label = re.sub(r"^SM_", "", entry["name"])
                pen.text((x, y - 28), label if len(label) < 34 else label[:32] + "..", font=font, fill=(255, 255, 255))
                pen.text((x, y - 15), "%g x %g x %g m" % tuple(round(v, 2) for v in entry["size"]), font=font, fill=(150, 185, 215))
            sheet.save(os.path.join(folder, name))
            return name, members, complaints
        finally:
            shutil.rmtree(work, ignore_errors=True)
    with concurrent.futures.ThreadPoolExecutor(jobs) as pool:
        for name, members, complaints in pool.map(draw, pages):
            for i, entry in enumerate(members):
                if os.path.exists(os.path.join(folder, name)):
                    entry["preview"] = {"sheet": "previews/" + name, "column": i % COLUMNS + 1, "row": i // COLUMNS + 1}
            for line in complaints[:5]:
                print("  %s: %s" % (name, line[:300]))
    print("previews: %d sheets" % len(pages))


# ---- all of it -------------------------------------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--root", required=True, help="the folder that holds the packs")
    parser.add_argument("--only", default="", help="convert only models whose name contains this")
    parser.add_argument("--force", action="store_true", help="convert models again that are there already")
    parser.add_argument("--no-sheets", action="store_true", help="no preview pictures")
    parser.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 4) // 2))
    options = parser.parse_args()
    root = os.path.abspath(options.root)
    names = sorted(os.listdir(root))
    packs = [n for n in names if re.match(r"(POLYGON|SIDEKICK|SIMPLE|Synty)[_ -]", n, re.I)]
    for name in packs:
        if name.lower().endswith(".zip"):
            unpack_zip(os.path.join(root, name))
    folders = [n for n in sorted(os.listdir(root)) if n in packs and os.path.isdir(os.path.join(root, n)) or n + ".zip" in packs]
    previous = {}
    if os.path.exists(os.path.join(root, "models.json")):
        with open(os.path.join(root, "models.json"), encoding="utf-8") as f:
            previous = {(m["pack"], m["name"]): m for m in json.load(f)["models"]}

    entries, extra, kinds, failed = [], {}, {}, []
    work = tempfile.mkdtemp(prefix="agpu-synty-")
    try:
        for name in folders + [n for n in packs if n.lower().endswith(".unitypackage")]:
            is_package = name.lower().endswith(".unitypackage")
            title = os.path.splitext(name)[0] if is_package else name
            pack, recipes = short(title), {}
            out = os.path.join(root, "models", pack)
            print(title)
            if is_package:
                if not title.upper().startswith("SIDEKICK"):
                    print("  only catalogued: import its prefabs in the editor (agpu-unitypackage)")
                    continue
                parts = os.path.join(work, pack)
                os.makedirs(parts)
                jobs, known, recipes, types = sidekick_jobs(read_package(os.path.join(root, name)), out, parts)
                kinds.update(types)
            else:
                jobs, known = polygon_jobs(os.path.join(root, name), out)
            if not is_package:
                with concurrent.futures.ProcessPoolExecutor(options.jobs) as pool:
                    fix_units(jobs, pool)
            wanted = [j for j in jobs if options.only.lower() in j["name"].lower()]
            kept = []
            for job in list(wanted):
                old = previous.get((pack, job["name"]))
                if old and not options.force and os.path.exists(os.path.join(root, old["file"])):
                    kept.append((job["name"], dict({k: old[k] for k in ("size", "min", "max", "triangles", "materials", "joints", "clips") if k in old}, file=os.path.basename(old["file"])), old.get("notes", [])))
                    wanted.remove(job)
            with concurrent.futures.ProcessPoolExecutor(options.jobs, initializer=start_worker, initargs=(known,)) as pool:
                done = kept + list(pool.map(convert, wanted, chunksize=4))
            for model, facts, warnings in sorted(done):
                if not facts:
                    failed.append((pack, model, warnings))
                    continue
                entry = {"name": model, "pack": pack, "category": categorise(model, "characters" if recipes else "props"), "file": "models/%s/%s" % (pack, facts.pop("file"))}
                entry.update(facts)
                loose = [int(m.group(1)) for m in (re.search(r": (\d+) bones? not in this skeleton", w) for w in warnings) if m]
                notes = [w for w in warnings if "not in this skeleton" not in w]
                if loose:
                    notes.append("%d bones for swinging cloth, straps and hair are folded into the body's: those pieces move with it" % sum(loose))
                recipe = recipes.get(model)
                if recipe:
                    entry["category"], entry["parts"] = "characters", recipe["parts"]
                    for wanted_part, used in recipe.get("swapped", {}).items():
                        notes.append("%s is in another pack: %s instead" % (wanted_part, used))
                    for absent in recipe.get("absent", []):
                        notes.append("%s is in another pack: left out" % absent)
                    extra[model] = {"id": "%s:model:%s" % (slug(title), model.lower()), "pack": slug(title), "name": model, "kind": "model", "category": "characters",
                                    "tags": ["assembled"], "sources": [{"path": recipe["recipe"], "archive": name, "member": recipe["member"], "bytes": recipe["bytes"], "format": "sk"}]}
                if notes:
                    entry["notes"] = list(dict.fromkeys(notes))
                entries.append(entry)
            print("  %d models (%d converted now)" % (len([e for e in entries if e["pack"] == pack]), len(wanted)))
    finally:
        shutil.rmtree(work, ignore_errors=True)

    if options.only:
        print("--only: the catalog is left as it is")
        for entry in entries:
            print(json.dumps(entry))
    else:
        if not options.no_sheets:
            sheets(root, entries, 3)
        else:
            for entry in entries:
                if "preview" in previous.get((entry["pack"], entry["name"]), {}):
                    entry["preview"] = previous[(entry["pack"], entry["name"])]["preview"]
        write_catalogs(root, entries, extra, kinds)
    for pack, model, why in failed:
        print("FAILED %s/%s: %s" % (pack, model, "; ".join(why)[:300]))
    return 1 if failed else 0


def write_catalogs(root, entries, extra, kinds):
    catalog = os.path.join(root, "catalog.json")
    subprocess.run(["node", os.path.join(HERE, "catalog.mjs"), "build", "--root", root, "--catalog", catalog], check=True)
    with open(catalog, encoding="utf-8") as f:
        data = json.load(f)
    by_pack = {}
    for entry in entries:
        by_pack[(entry["pack"], entry["name"].lower())] = entry
    data["assets"] = [a for a in data["assets"] if a["id"] not in {e["id"] for e in extra.values()}] + [
        dict(e, sources=e["sources"] + [s for a in data["assets"] if a["id"] == e["id"] for s in a["sources"]]) for e in extra.values()]
    for asset in data["assets"]:
        if asset["kind"] != "model":
            continue
        part = re.match(r"SK_\w+?_(\d\d[A-Z]{4})_\w+$", asset["name"])
        if part and part.group(1) in kinds:
            asset["category"], asset["part"] = "characters.parts", kinds[part.group(1)]
        entry = by_pack.get((short_id(asset["pack"]), asset["name"].lower()))
        if entry:
            asset["category"] = entry["category"]
            asset["model"] = {k: v for k, v in entry.items() if k not in ("name", "pack", "category")}
    data["assets"].sort(key=lambda a: a["id"])
    for pack in data["packs"]:
        mine = [a for a in data["assets"] if a["pack"] == pack["id"]]
        pack["assets"], pack["categories"], pack["counts"] = len(mine), {}, {}
        for asset in mine:
            pack["categories"][asset["category"]] = pack["categories"].get(asset["category"], 0) + 1
            pack["counts"][asset["kind"]] = pack["counts"].get(asset["kind"], 0) + 1
    with open(catalog, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
        f.write("\n")
    head = {"schemaVersion": 1, "about": "Converted Synty models (agpu tools/synty-assets/import.py). file: relative to this folder, for a scene mesh's \"gltf\". "
            "size, min, max: metres, x y z, +Y up, before any entity transform; the origin is the model's pivot. preview: where its picture is.",
            "counts": {}}
    for entry in entries:
        counts = head["counts"].setdefault(entry["pack"], {})
        counts[entry["category"]] = counts.get(entry["category"], 0) + 1
    with open(os.path.join(root, "models.json"), "w", encoding="utf-8", newline="\n") as f:
        text = json.dumps(head, indent=1)[:-2]
        f.write(text + ",\n \"models\": [\n" + ",\n".join("  " + json.dumps(e, ensure_ascii=False) for e in sorted(entries, key=lambda e: (e["pack"], e["category"], e["name"]))) + "\n ]\n}\n")
    print("catalog.json: %d assets, %d with a converted model; models.json: %d models" % (len(data["assets"]), sum("model" in a for a in data["assets"]), len(entries)))


def short_id(pack_id):
    """The pack name used for models/ from a catalog pack id (polygon-dungeon-pack-sourcefiles-v4 -> polygon-dungeon)"""
    return re.sub(r"-pack$", "", re.split(r"-(?:sourcefiles|source-files|unity)-", pack_id)[0])


if __name__ == "__main__":
    sys.exit(main())
