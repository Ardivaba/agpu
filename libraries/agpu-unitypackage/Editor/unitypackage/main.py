"""unitypackage: the bus side. Two services:

- `source-unitypackage`: the asset source (unity_source.py over unity_package.py).
- `import-unity`: two importers. `material` turns a Unity `.mat` into `<name>.material.json` (unity_material.py);
  `prefab` turns a Unity `.prefab` into one `.glb`: unity_prefab.py reads what stands where and wears what, and the
  model work is done by the common importers over the bus (`import-common`, see `uses` in plugin.json): `assemble`
  for static prefabs, `import` with skeleton and clips for a skinned character.
"""
import json
import os
import shutil
import tempfile
import time

import agpu

import jobs
import unity_anim
import unity_material
import unity_prefab
import unity_source
import unity_yaml

plugin = agpu.plugin()
editor = plugin.editor
sources = unity_source.UnityPackages()
running = jobs.Jobs()


def guarded(call):
    try:
        return call()
    except unity_source.SourceError as error:
        raise agpu.BusError(error.code, str(error))
    except jobs.JobError as error:
        raise agpu.BusError(error.code, str(error))
    except TypeError as error:
        raise agpu.BusError("bad-params", str(error))


def source_job(method):
    """open and fetch read the package front to back: quick for a small one, a polled job for a big one."""
    def call(params=None):
        params = dict(params or {})

        def work(job):
            try:
                return method(job=job, **params)
            except unity_source.SourceError as error:
                raise jobs.JobError(error.code, str(error))
        return guarded(lambda: running.run(work))
    return call


def plain(method):
    return lambda params=None: guarded(lambda: method(**(params or {})))


plugin.service("source-unitypackage", {
    "open": source_job(sources.open), "fetch": source_job(sources.fetch),
    "list": plain(sources.list), "describe": plain(sources.describe), "thumbnail": plain(sources.thumbnail),
    "close": plain(sources.close),
    "poll": lambda params: guarded(lambda: running.poll((params or {}).get("job"))),
    "cancel": lambda params: guarded(lambda: running.cancel((params or {}).get("job"))),
})


# ---- importers ---------------------------------------------------------------------------------------------------

def read_text(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()


def probe(params):
    params = params or {}
    file, kind = params.get("file"), params.get("importer")
    if not file or not os.path.isfile(file):
        return {"ok": False, "reason": "no such file: %s" % file}
    with open(file, "rb") as f:
        head = f.read(64)
    if not head.startswith(b"%YAML"):
        return {"ok": False, "reason": "not a Unity text asset (the project must use text serialisation: binary assets are not read)"}
    text = read_text(file)
    if kind == "material":
        material = unity_material.read(text)
        if material is None:
            return {"ok": False, "reason": "no Material object in the file"}
        return {"ok": True, "type": "material", "details": {"name": material["name"], "textures": sorted(material["textures"])}}
    if kind == "prefab":
        objects = unity_yaml.load(text)
        kinds = {}
        for found in objects:
            kinds[found.kind] = kinds.get(found.kind, 0) + 1
        draws = any(k in kinds for k in ("MeshRenderer", "SkinnedMeshRenderer", "PrefabInstance"))
        return {"ok": draws, "type": "model", "details": kinds} if draws else \
               {"ok": False, "reason": "the prefab has no mesh renderer", "details": kinds}
    if kind == "anim":
        try:
            clip = unity_anim.read(text)
        except unity_anim.AnimError as error:
            return {"ok": False, "reason": str(error)}
        return {"ok": True, "type": "other", "details": {"name": clip["name"], "seconds": round(clip["duration"], 3), "transforms": len(clip["tracks"])}}
    raise agpu.BusError("bad-params", "importer: unknown importer '%s'" % kind)


def import_anim(params, job):
    """A generic .anim clip -> `<name>.clips.glb` through `import-common.rig` (unity_anim.py says how)."""
    into = params["into"]
    name = (params.get("item") or {}).get("name") or os.path.splitext(os.path.basename(params["file"]))[0]
    try:
        clip = unity_anim.read(read_text(params["file"]))
    except unity_anim.AnimError as error:
        raise jobs.JobError("plugin-error", "%s: %s" % (name, error))
    work = tempfile.mkdtemp(prefix="agpu-unity-anim-")
    try:
        try:
            counts = unity_anim.write_dump(clip, work, name)
        except unity_anim.AnimError as error:
            raise jobs.JobError("plugin-error", "%s: %s" % (name, error))
        result = call_common("rig", {"dir": work, "into": into, "name": name, "options": params.get("options") or {}}, job) or {}
    finally:
        shutil.rmtree(work, ignore_errors=True)
    for asset in result.get("assets", []):
        job.wrote(os.path.join(into, asset["path"]))
    warnings = ["%d transforms, %.2f s, sampled at 30 Hz%s" % (counts["tracks"], clip["duration"], ", loops" if clip["loop"] else "")]
    if clip["humanoid"]:
        warnings.append("humanoid muscle curves left out: %s" % ", ".join(clip["humanoid"][:4]))
    result["warnings"] = warnings + [w for w in (result.get("warnings") or []) if "animation only (no mesh)" not in w] + \
        ["the clips file is for the `clips` option of a character's import (its bones are matched by path)"]
    return result


class Deps:
    """The item's dependencies by GUID (the source's item ids are GUIDs): raw files and what they were imported as."""

    def __init__(self, deps):
        self.by_id = {d.get("id"): d for d in deps or []}

    def raw(self, guid, role="main"):
        for entry in (self.by_id.get(guid) or {}).get("raw", []):
            if entry.get("role", "main") == role and (role == "main" or entry.get("format") == "unity.meta"):
                return entry.get("path")
        return None

    def format(self, guid):
        for entry in (self.by_id.get(guid) or {}).get("raw", []):
            if entry.get("role", "main") == "main":
                return entry.get("format")
        return None

    def asset(self, guid, kind):
        for entry in (self.by_id.get(guid) or {}).get("assets", []):
            if entry.get("type") == kind:
                return entry.get("path")
        return None

    def lookup(self, guid):
        """What unity_prefab.plan asks about a referenced asset."""
        path = self.raw(guid)
        if not path:
            return None
        fmt = self.format(guid) or ""
        meta = self.raw(guid, "sidecar")
        return {"format": fmt.rsplit(".", 1)[-1] if not fmt.startswith("unity.") else fmt, "name": (self.by_id[guid].get("name") or ""),
                "meta": unity_yaml.load_meta(read_text(meta)) if meta and fmt in ("fbx", "obj") else {},
                "text": read_text(path) if fmt == "unity.prefab" else None}


def import_material(params, job):
    file, into = params["file"], params["into"]
    name = (params.get("item") or {}).get("name") or os.path.splitext(os.path.basename(file))[0]
    material = unity_material.read(read_text(file))
    if material is None:
        raise ValueError("no Material object in the file")
    description, dropped = unity_material.convert(material, name)
    deps = Deps(params.get("deps"))
    warnings = []
    texture = None
    if "base" in description["textures"]:
        texture = deps.asset(description["textures"]["base"], "texture")
        if texture is None:
            warnings.append("the base texture (%s) is not among the imported dependencies: left out" % description["textures"]["base"])
    for key, what in (("normal", "normal map"), ("emission", "emission map")):
        if key in description["textures"]:
            dropped.append("%s (a scene material has a base colour texture only; a prefab import embeds it in the model)" % what)
    if dropped:
        warnings.append("dropped: " + "; ".join(dropped))
    out = name + ".material.json"
    with open(job.wrote(os.path.join(into, out)), "w", encoding="utf-8") as f:
        json.dump(unity_material.scene_entry(description, texture), f, indent=2)
        f.write("\n")
    return {"assets": [{"path": out, "type": "material", "main": True}], "warnings": warnings}


def call_common(method, params, job):
    """A call to the common importers over the bus, waited for like the registry does (poll while pending)."""
    result = editor.call("agpu-importers-common/import-common", method, params)
    while isinstance(result, dict) and result.get("pending"):
        if job.cancelled():
            try:
                editor.call("agpu-importers-common/import-common", "cancel", {"job": result["job"]})
            finally:
                job.check()
        time.sleep(0.15)
        state = editor.call("agpu-importers-common/import-common", "poll", {"job": result["job"]})
        if state.get("done"):
            return state.get("result")
        if state.get("progress"):
            job.state = state["progress"]
    return result


def import_prefab(params, job):
    file, into = params["file"], params["into"]
    options = params.get("options") or {}
    name = (params.get("item") or {}).get("name") or os.path.splitext(os.path.basename(file))[0]
    deps = Deps(params.get("deps"))
    planned = unity_prefab.plan(read_text(file), deps.lookup)
    warnings = list(planned["warnings"])
    materials, index_of = [], {}

    def material(guid):
        """The index of a Unity material in `materials` (as import-common wants them), converted on first use."""
        if guid is None:
            return None
        if guid not in index_of:
            path = deps.raw(guid)
            read = unity_material.read(read_text(path)) if path else None
            if read is None:
                warnings.append("material %s is not in the package: the model's own material is used" % guid)
                index_of[guid] = None
            else:
                description, dropped = unity_material.convert(read, (deps.by_id[guid].get("name") or read["name"]))
                files = {key: deps.raw(texture) for key, texture in description["textures"].items() if deps.raw(texture)}
                missing = sorted(set(description["textures"]) - set(files))
                if missing:
                    warnings.append("%s: %s texture not in the package" % (description["name"], ", ".join(missing)))
                if dropped:
                    warnings.append("%s: dropped %s" % (description["name"], "; ".join(dropped)))
                index_of[guid] = len(materials)
                materials.append(unity_material.glb_material(description, files))
        return index_of[guid]

    if planned["skinned"]:
        # a character: the skinned meshes of ONE model file with its skeleton and takes; clips of other files by option
        files = {}
        for entry in planned["skinned"]:
            files.setdefault(entry["guid"], []).append(entry)
        guid = max(files, key=lambda g: len(files[g]))
        if len(files) > 1:
            warnings.append("skinned meshes of %d model files: only those of %s are imported" % (len(files), deps.by_id[guid].get("name")))
        slots = {}
        for entry in files[guid]:
            slots[entry["node"].lower()] = [materials[material(g)] if material(g) is not None else None for g in entry["materials"]]
        # rigid parts on the character's bones (helmet, shoulder armour, magazines): each rides the nearest bone above it
        attachments = []
        for piece in planned["pieces"]:
            path = deps.raw(piece["guid"])
            if not path or deps.format(piece["guid"]) != "fbx":
                continue
            matrix = piece["matrix"]
            if piece["node"] and piece["scale"] != 1.0:
                matrix = [matrix[i] * (piece["scale"] if i < 12 else 1.0) for i in range(16)]
            attachments.append({"file": path, "node": piece["node"], "matrix": matrix, "bones": piece.get("above") or [],
                                "label": deps.by_id[piece["guid"]].get("name") or os.path.basename(path),
                                "materials": [materials[material(g)] if material(g) is not None else None for g in piece["materials"]]})
        common = dict(options, meshes=[entry["node"] for entry in files[guid]], slotMaterials=slots, attachments=attachments)
        result = call_common("import", {"importer": "model", "file": deps.raw(guid), "format": "fbx", "into": into,
                                        "target": params.get("target"), "options": common,
                                        "item": {"id": (params.get("item") or {}).get("id"), "name": name, "path": "", "type": "model"},
                                        "source": params.get("source"), "siblings": [], "deps": params.get("deps") or []}, job)
    else:
        pieces = []
        for piece in planned["pieces"]:
            path = deps.raw(piece["guid"])
            if not path:
                continue
            entry = {"file": path, "format": deps.format(piece["guid"]), "matrix": piece["matrix"],
                     "materials": [material(g) for g in piece["materials"]]}
            if piece["node"]:
                entry["node"] = piece["node"]
                if piece["scale"] != 1.0:                       # the .meta's globalScale: on the mesh, before the placement
                    s = piece["scale"]
                    m = piece["matrix"]
                    entry["matrix"] = [m[i] * (s if i < 12 else 1.0) for i in range(16)]
            pieces.append(entry)
        if not pieces:
            raise ValueError("the prefab draws nothing that can be converted" + (": " + "; ".join(warnings) if warnings else ""))
        result = call_common("assemble", {"into": into, "name": name, "pieces": pieces, "materials": materials}, job)
    for asset in result.get("assets", []):
        job.wrote(os.path.join(into, asset["path"]))
    result["warnings"] = warnings + list(result.get("warnings") or [])
    return result


def import_(params):
    params = params or {}
    for key in ("importer", "file", "into"):
        if not params.get(key):
            raise agpu.BusError("bad-params", "%s is missing" % key)
    if not os.path.isfile(params["file"]):
        raise agpu.BusError("not-found", "no such file: %s" % params["file"])
    work = {"material": import_material, "prefab": import_prefab, "anim": import_anim}.get(params["importer"])
    if work is None:
        raise agpu.BusError("bad-params", "importer: unknown importer '%s'" % params["importer"])
    os.makedirs(params["into"], exist_ok=True)

    def run(job):
        try:
            return work(params, job)
        except agpu.BusError as error:                          # from import-common: its message is the user's message
            raise jobs.JobError(error.code, str(error))
    return guarded(lambda: running.run(run))


plugin.service("import-unity", {
    "probe": probe, "import": import_,
    "poll": lambda params: guarded(lambda: running.poll((params or {}).get("job"))),
    "cancel": lambda params: guarded(lambda: running.cancel((params or {}).get("job"))),
})
