"""Models: glTF / GLB, OBJ, PLY, STL, OFF and FBX into ONE self-contained .glb the scene loader reads
(metres, +Y up, right-handed; textures embedded as PNG / JPEG).

    gltf, glb        read, checked against what the loader decodes, repacked (glb.py). Geometry is not touched:
                     skins and animations stay.
    obj ply stl off  trimesh (PyPI) loads them, with the .mtl and its textures found among the sidecars, and exports GLB.
    fbx              native/fbx_extract (ufbx, the reader the repository's Synty converters use) bakes the static
                     geometry; this file welds the vertices and writes the GLB with the FBX materials.
"""
import fnmatch
import io
import json
import math
import os
import re
import shutil
import subprocess
import tempfile

import numpy
import trimesh

import glb
import rig
import textures

HERE = os.path.dirname(os.path.abspath(__file__))
FBX_HELPER = os.path.join(HERE, "native", ".build", "fbx_extract.exe" if os.name == "nt" else "fbx_extract")
TRIMESH_FORMATS = {"obj", "ply", "stl", "off"}
GENERATOR = "agpu-importers-common 0.1.0"
HEAVY_TRIANGLES = 500000


class ModelError(Exception):
    pass


class Files:
    """The files that came with a model, found by the name a model file uses for them: the exact relative path
    first, then the bare file name (case-insensitive), then the name without its extension (a .tga named by an FBX
    that was shipped as .png)."""

    def __init__(self, file, siblings=(), deps=(), project=None):
        self.folder = os.path.dirname(os.path.abspath(file))
        self.by_name, self.by_stem = {}, {}
        paths = [s.get("path") for s in siblings or ()]
        for dep in deps or ():
            paths += [r.get("path") for r in dep.get("raw", [])]
            if project:
                paths += [os.path.join(project, a["path"]) for a in dep.get("assets", []) if a.get("path")]
        for path in paths:
            if path and os.path.isfile(path):
                base = os.path.basename(path).lower()
                self.by_name.setdefault(base, path)
                self.by_stem.setdefault(base.rsplit(".", 1)[0], path)
        self.beside = None                              # the model's own folder by stem, listed on first need

    def find(self, name):
        name = str(name).replace("\\", "/")
        direct = os.path.join(self.folder, name)
        if os.path.isfile(direct):
            return direct
        base = os.path.basename(name).lower()
        stem = base.rsplit(".", 1)[0]
        found = self.by_name.get(base) or self.by_stem.get(stem)
        if not found:
            if self.beside is None:
                self.beside = {}
                try:
                    for entry in sorted(os.listdir(self.folder)):
                        kind = entry.rsplit(".", 1)[-1].lower()
                        if kind in ("png", "jpg", "jpeg", "tga", "bmp", "tif", "tiff", "webp", "psd", "dds"):
                            self.beside.setdefault(entry.lower().rsplit(".", 1)[0], os.path.join(self.folder, entry))
                except OSError:
                    pass
            found = self.beside.get(stem) if "." in base else None
        return found

    def read(self, name):
        found = self.find(name)
        if not found:
            return None
        with open(found, "rb") as f:
            return f.read()


def image_bytes(data):
    """Picture bytes as something stb_image decodes: PNG and JPEG as they are, anything else through Pillow."""
    if data is None:
        return None
    return data if glb.sniff(data) else textures.to_png(data)


def probe(file, format):
    format = (format or "").lower().rsplit(".", 1)[-1]
    try:
        if format in ("gltf", "glb"):
            with open(file, "rb") as f:
                head = f.read(12)
            if format == "glb" and head[:4] != b"glTF":
                return {"ok": False, "reason": "not a binary glTF file (no glTF header)"}
            document, _, _ = glb.read(file, find=lambda name: None) if format == "glb" else (_json(file), None, None)
            errors, _ = glb.check(document)
            if errors:
                return {"ok": False, "reason": "; ".join(errors), "details": glb.summary(document)}
            return {"ok": True, "type": "model", "details": glb.summary(document)}
        if format == "fbx":
            with open(file, "rb") as f:
                head = f.read(4096)
            binary = head.startswith(b"Kaydara FBX Binary")
            if not binary and b"FBXHeaderExtension" not in head:
                return {"ok": False, "reason": "not an FBX file (neither the binary header nor an ASCII FBX header)"}
            if not os.path.exists(FBX_HELPER):
                return {"ok": False, "reason": "the FBX reader is not built: run `python3 native/build.py` in the plugin's folder"}
            return {"ok": True, "type": "model", "details": {"encoding": "binary" if binary else "ascii"}}
        if format in TRIMESH_FORMATS:
            with open(file, "rb") as f:
                head = f.read(65536)
            looks = {"obj": any(line.startswith((b"v ", b"f ", b"vn ", b"o ", b"mtllib ")) for line in head.splitlines()),
                     "ply": head.startswith(b"ply"), "off": head.lstrip().startswith((b"OFF", b"COFF", b"NOFF")),
                     "stl": len(head) >= 84 or head.lstrip().startswith(b"solid")}[format]
            return {"ok": True, "type": "model", "details": {"bytes": os.path.getsize(file)}} if looks else \
                   {"ok": False, "reason": "does not look like a .%s file" % format}
    except glb.ModelError as error:
        return {"ok": False, "reason": str(error)}
    except (OSError, ValueError) as error:
        return {"ok": False, "reason": "cannot read: %s" % error}
    return {"ok": False, "reason": "no model importer for '.%s'" % format}


def _json(file):
    with open(file, encoding="utf-8-sig") as f:
        return json.load(f)


def placement(options):
    """The 4 x 4 matrix (row-major nested lists) of the `scale` and `upAxis` options, or None when they change nothing."""
    scale = float(options.get("scale", 1.0) or 1.0)
    up = str(options.get("upAxis", "y")).lower()
    if up not in ("y", "z"):
        raise ModelError("option upAxis: 'y' or 'z'")
    if scale == 1.0 and up == "y":
        return None
    m = [[scale, 0, 0, 0], [0, scale, 0, 0], [0, 0, scale, 0], [0, 0, 0, 1]]
    if up == "z":                                   # +Z up, right-handed -> +Y up: (x, y, z) -> (x, z, -y)
        m = [[scale, 0, 0, 0], [0, 0, scale, 0], [0, -scale, 0, 0], [0, 0, 0, 1]]
    return m


def convert(file, format, into, name, options=None, siblings=(), deps=(), project=None, job=None):
    """Writes `<into>/<name>.glb`. Options: `scale` (number, default 1), `upAxis` ("y" | "z": the file's up axis),
    `lods` (FBX: keep _LOD1.. and collision nodes, default false). Returns the contract's {assets, warnings}."""
    options = options or {}
    format = (format or "").lower().rsplit(".", 1)[-1]
    files = Files(file, siblings, deps, project)
    kind = "model"
    step = (lambda done, message: job.progress(done, 3, message)) if job else (lambda done, message: None)
    step(0, "reading")
    if format in ("gltf", "glb"):
        document, buffers, images, warnings = _from_gltf(file, files, options)
    elif format in TRIMESH_FORMATS:
        document, buffers, images, warnings = _from_trimesh(file, format, files, options)
    elif format == "fbx":
        document, buffers, images, warnings, kind = _from_fbx(file, files, options, name, project)
    elif format == "rigdump":
        document, buffers, images, warnings, kind = _from_fbx_rig(file, files, options, name, project, read_rig_dump(os.path.dirname(file)))
    else:
        raise ModelError("no model importer for '.%s'" % format)
    step(1, "packing")
    data, more = glb.pack(document, buffers, images, convert=textures.to_png)
    warnings += more
    step(2, "writing")
    out = name + ".glb"
    if kind == "clips":
        out = name + ".clips.glb"
        warnings.append("animation only (no mesh): written as %s; name it in the `clips` option of the character's import "
                        "to give the character these clips (the runtime plays clips that are in the character's own file)" % out)
    target = os.path.join(into, out)
    if job:
        job.wrote(target)
    with open(target, "wb") as f:
        f.write(data)
    details = glb.summary(document)
    details.update(document.get("extras", {}).get("agpu", {}))
    if details["triangles"] > HEAVY_TRIANGLES:
        warnings.append("%d triangles: consider cooking it to virtual geometry (tools/virtual-geometry)" % details["triangles"])
    return {"assets": [{"path": out, "type": "model" if kind == "model" else "other", "main": True}], "warnings": warnings, "details": details}


# ---- glTF ---------------------------------------------------------------------------------------------------------

def _from_gltf(file, files, options):
    try:
        document, buffers, images = glb.read(file, find=files.find)
    except glb.ModelError as error:
        raise ModelError(str(error))
    errors, warnings = glb.check(document)
    if errors:
        raise ModelError("; ".join(errors))
    matrix = placement(options)
    if matrix:                                      # one new root node above the scene's roots carries the change
        nodes = document.setdefault("nodes", [])
        for scene in document.get("scenes", []) or [document.setdefault("scenes", [{"nodes": []}])[0]]:
            roots = scene.get("nodes", [])
            nodes.append({"name": "import", "children": roots, "matrix": [matrix[r][c] for c in range(4) for r in range(4)]})
            scene["nodes"] = [len(nodes) - 1]
        if document.get("skins"):
            warnings.append("scale / upAxis applied above a skinned model: check its animation")
    return document, buffers, images, warnings


# ---- OBJ, PLY, STL, OFF through trimesh -----------------------------------------------------------------------------

class _Resolver(trimesh.resolvers.Resolver):
    """Gives trimesh the .mtl and the textures an OBJ names, from wherever the sidecars are."""

    def __init__(self, files):
        self.files = files
        self.missing = []

    def get(self, name):
        data = self.files.read(name)
        if data is None:
            self.missing.append(name)
            raise ValueError("'%s' did not come with the model" % name)     # trimesh carries on without it
        return data

    def namespaced(self, namespace):
        return self

    def keys(self):
        return list(self.files.by_name)

    def write(self, name, data):
        raise NotImplementedError()


def _triangulated_obj(data):
    """An OBJ's text with every polygon cut into a fan of triangles. trimesh 4.4 loses the texture coordinates of
    a file that has faces with more than three corners, and most OBJ files are quads."""
    out = []
    for line in data.split(b"\n"):
        if line.startswith(b"f ") or line.startswith(b"f\t"):
            corners = line.split()[1:]
            if len(corners) > 3:
                out += [b"f " + b" ".join((corners[0], corners[i], corners[i + 1])) for i in range(1, len(corners) - 1)]
                continue
        out.append(line)
    return b"\n".join(out)


def _from_trimesh(file, format, files, options):
    warnings = []
    resolver = _Resolver(files)
    try:
        with open(file, "rb") as f:
            source = io.BytesIO(_triangulated_obj(f.read())) if format == "obj" else f
            scene = trimesh.load(source, file_type=format, force="scene", resolver=resolver, process=False, maintain_order=True)
    except Exception as error:
        raise ModelError("cannot read the .%s: %s" % (format, error))
    meshes = [g for g in scene.geometry.values() if isinstance(g, trimesh.Trimesh) and len(g.faces)]
    if not meshes:
        raise ModelError("the file holds no triangles")
    for name in resolver.missing:
        warnings.append("'%s' did not come with the model: the material or texture it holds is missing" % name)
    matrix = placement(options)
    if matrix:
        scene.apply_transform(numpy.array(matrix, dtype=float))
    try:
        data = scene.export(file_type="glb")
    except Exception as error:
        raise ModelError("cannot write the model as glTF: %s" % error)
    handle, temp = tempfile.mkstemp(suffix=".glb")
    try:
        with os.fdopen(handle, "wb") as f:
            f.write(data)
        document, buffers, images = glb.read(temp)
    finally:
        os.remove(temp)
    document["asset"]["generator"] = "%s (trimesh %s)" % (GENERATOR, trimesh.__version__)
    # None of these formats knows metalness, and a glTF material without the factor is fully metallic (the default
    # is 1): written out, or an .obj's plain Phong material would render nearly black.
    for material in document.get("materials", []):
        pbr = material.setdefault("pbrMetallicRoughness", {})
        pbr.setdefault("metallicFactor", 0.0)
        pbr.setdefault("roughnessFactor", 0.8)
    if format in ("stl", "ply", "off") and not document.get("materials"):
        warnings.append(".%s carries no material: the entity's material is used" % format)
    return document, buffers, images, warnings


# ---- FBX through ufbx ------------------------------------------------------------------------------------------------

def _fbx_read(file, lods=False, local=False, rigged=False):
    """(meta, vertices, embedded textures) from native/fbx_extract. `vertices` is an (n, 8) float array: position,
    normal, uv; `meta["parts"]` slices it by node and material slot. `local`: nothing baked (see fbx_extract.c).
    `rigged`: the --rig mode; meta then also holds "joints" (n, 4 node indices), "weights" (n, 4) and "keys"."""
    if not os.path.exists(FBX_HELPER):
        raise ModelError("the FBX reader is not built: run `python3 native/build.py` in the plugin's folder "
                         "(it fetches ufbx at a pinned commit and compiles it)")
    work = tempfile.mkdtemp(prefix="agpu-fbx-")
    try:
        command = [FBX_HELPER, file, work] + (["--lods"] if lods else []) + (["--local"] if local else []) + (["--rig"] if rigged else [])
        ran = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if ran.returncode != 0:
            raise ModelError("ufbx cannot read the FBX: %s" % ran.stderr.decode("utf-8", "replace").strip()[:400])
        meta = json.loads(ran.stdout.decode("utf-8", "replace"))
        vertices = numpy.fromfile(os.path.join(work, "vertices.bin"), dtype="<f4").reshape(-1, 8).astype("f8")
        embedded = {}
        for index in meta["textures"]:
            with open(os.path.join(work, "texture%d.bin" % index), "rb") as f:
                embedded[index] = f.read()
        if rigged:
            skin = numpy.fromfile(os.path.join(work, "skin.bin"), dtype=numpy.dtype([("j", "<u4", 4), ("w", "<f4", 4)]))
            meta["joints"], meta["weights"] = skin["j"].astype("i8"), skin["w"].astype("f8")
            meta["keys"] = numpy.fromfile(os.path.join(work, "anim.bin"), dtype="<f4")
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return meta, vertices, embedded


def read_rig_dump(folder):
    """A character as `fbx_extract --rig` writes it, read back from a folder: meta.json, vertices.bin, skin.bin and
    (optional) anim.bin. Other plugins that parse a format of their own (Unreal's skeletal meshes, in C#) write this
    and call `import-common.rig`, so that one glTF writer, one retargeter and one set of options serve them all.
    Everything is already in metres, +Y up, right-handed; the layout is described in native/fbx_extract.c."""
    with open(os.path.join(folder, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    vertices = numpy.fromfile(os.path.join(folder, "vertices.bin"), dtype="<f4").reshape(-1, 8).astype("f8")
    skin = numpy.fromfile(os.path.join(folder, "skin.bin"), dtype=numpy.dtype([("j", "<u4", 4), ("w", "<f4", 4)]))
    if len(skin) != len(vertices):
        raise ModelError("the rig dump is damaged: %d vertices, %d skin records" % (len(vertices), len(skin)))
    meta["joints"], meta["weights"] = skin["j"].astype("i8"), skin["w"].astype("f8")
    keys = os.path.join(folder, "anim.bin")
    meta["keys"] = numpy.fromfile(keys, dtype="<f4") if os.path.exists(keys) else numpy.zeros(0, dtype="<f4")
    meta.setdefault("takes", [])
    meta.setdefault("textures", [])
    return meta, vertices, {}


def _given_material(given, index, project, warnings, cache):
    """A material handed over by another plugin or by an option (colours, numbers, picture FILE paths) as
    glb.build wants it (picture bytes)."""
    material = {k: given[k] for k in ("name", "color", "roughness", "metallic", "emissive", "alphaMode", "alphaCutoff", "doubleSided") if k in given}
    material.setdefault("name", "material%d" % index)
    for key, what in (("texture", "texture"), ("normal", "normal map"), ("orm", "roughness / metallic map"), ("emissiveTexture", "emissive map")):
        path = given.get(key)
        if not path:
            continue
        if path not in cache:
            full = path if os.path.isabs(path) or not project else os.path.join(project, path)
            try:
                with open(full, "rb") as f:
                    cache[path] = image_bytes(f.read())
            except Exception as error:
                warnings.append("%s: %s '%s' cannot be read (%s)" % (material["name"], what, os.path.basename(path), error))
                cache[path] = None
        material[key] = cache[path]
    return material


def _fbx_materials(meta, embedded, files, options, project, warnings, parts=None):
    """(materials for glb.build, {FBX material index: index into them}) for the materials the kept parts use.
    Option `materials`: {"<FBX material name>" or "*": {name, color, roughness, metallic, texture: <file>, ...}}
    replaces the file's own (how a Unity package says which texture a model wears)."""
    given = options.get("materials") or {}
    if not isinstance(given, dict):
        raise ModelError("option materials: an object {material name: {...}}")
    lowered = {str(k).lower(): v for k, v in given.items()}
    # option slotMaterials: {"<mesh node name>": [material or null per material slot]}: how a Unity renderer dresses a mesh
    by_slot = {}
    for node, slots in (options.get("slotMaterials") or {}).items():
        for part in (meta["parts"] if parts is None else parts):
            if part["node"].lower() == str(node).lower() and part["slot"] < len(slots) and isinstance(slots[part["slot"]], dict):
                by_slot.setdefault(part["material"], slots[part["slot"]])
    materials, remap, cache = [], {}, {}
    for index, source in enumerate(meta["materials"]):
        if not any(p["material"] == index for p in (meta["parts"] if parts is None else parts)):
            continue
        override = by_slot.get(index, lowered.get(source["name"].lower(), lowered.get("*")))
        remap[index] = len(materials)
        if isinstance(override, dict):
            materials.append(_given_material(dict({"name": source["name"]}, **override), index, project, warnings, cache))
            if override.get("alphaMode"):
                materials[-1]["alphaMode"] = override["alphaMode"]
        else:
            materials.append(_fbx_material(source, index, embedded, files, warnings))
    return materials, remap


def _fbx_material(source, index, embedded, files, warnings):
    """One material of the FBX as glb.build wants it, its textures loaded."""
    def picture(slot, what):
        if not slot:
            return None
        data = embedded.get(slot["embedded"]) if slot["embedded"] >= 0 else files.read(slot["file"])
        if data is None:
            warnings.append("%s: %s texture '%s' did not come with the model"
                            % (source["name"], what, os.path.basename(slot["file"].replace("\\", "/"))))
            return None
        try:
            return image_bytes(data)
        except Exception as error:
            warnings.append("%s: %s texture cannot be decoded (%s)" % (source["name"], what, error))
            return None

    albedo = picture(source.get("albedo"), "base colour")
    opacity = float(source.get("opacity", 1.0))
    material = {"name": source["name"] or "material%d" % index,
                "color": ([1.0, 1.0, 1.0] if albedo else [float(c) for c in source["color"]]) + [opacity],
                "roughness": min(1.0, max(0.0, float(source["roughness"]))),
                "metallic": min(1.0, max(0.0, float(source["metallic"]))),
                "texture": albedo, "normal": picture(source.get("normal"), "normal")}
    if any(source.get("emissive", [0, 0, 0])):
        material["emissive"] = [min(1.0, float(c)) for c in source["emissive"]]
    if opacity < 0.999:
        material["alphaMode"] = "BLEND"
    return material


def _weld(groups, name):
    """{material index: [vertex arrays]} -> the parts glb.build wants: identical corners share a vertex."""
    parts = []
    for material, chunks in groups.items():
        soup = numpy.concatenate(chunks)
        soup = soup[: len(soup) - len(soup) % 3].astype("f4")
        welded, indices = numpy.unique(soup, axis=0, return_inverse=True)
        parts.append({"name": name, "material": material, "positions": welded[:, 0:3].ravel(),
                      "normals": welded[:, 3:6].ravel(), "uvs": welded[:, 6:8].ravel(), "indices": indices.ravel()})
    return parts


def _fbx_notes(meta, warnings, lods_note=True):
    if meta.get("skins"):
        warnings.append("the FBX is skinned (%d skin%s): imported as a static mesh in its bind pose; the skeleton is dropped"
                        % (meta["skins"], "" if meta["skins"] == 1 else "s"))
    if meta.get("animations"):
        warnings.append("%d animation take%s dropped (static import)" % (meta["animations"], "" if meta["animations"] == 1 else "s"))
    if meta.get("blendShapes"):
        warnings.append("blend shapes dropped")
    if meta.get("skippedNodes") and lods_note:
        warnings.append("%d LOD / collision node%s skipped (option lods keeps them)" % (meta["skippedNodes"], "" if meta["skippedNodes"] == 1 else "s"))


def _transform(vertices, matrix):
    """Positions and normals of an (n, 8) vertex array through a 4 x 4 matrix; a mirroring matrix turns the triangles
    over so that they keep facing outwards."""
    m = numpy.asarray(matrix, dtype=float)
    out = vertices.copy()
    out[:, 0:3] = vertices[:, 0:3] @ m[:3, :3].T + m[:3, 3]
    try:
        normal = numpy.linalg.inv(m[:3, :3]).T
    except numpy.linalg.LinAlgError:
        normal = m[:3, :3]
    normals = vertices[:, 3:6] @ normal.T
    lengths = numpy.linalg.norm(normals, axis=1, keepdims=True)
    out[:, 3:6] = normals / numpy.where(lengths > 1e-20, lengths, 1.0)
    if numpy.linalg.det(m[:3, :3]) < 0:
        out = out[: len(out) - len(out) % 3].reshape(-1, 3, 8)[:, ::-1, :].reshape(-1, 8)
    return out


def _from_fbx(file, files, options, name, project=None):
    """(document, buffers, images, warnings, kind): kind is "model", or "clips" for a file with takes but no mesh."""
    warnings = []
    meta, vertices, embedded = _fbx_read(file, lods=bool(options.get("lods")))
    wants_rig = not options.get("static") and (meta.get("skins") or meta.get("animations") or options.get("clips"))
    if wants_rig:
        rigged = _fbx_read(file, lods=bool(options.get("lods")), rigged=True)
        if meta.get("skins") or options.get("clips") or rig.animated(rigged[0]):
            return _from_fbx_rig(file, files, options, name, project, rigged)
    if not meta["parts"]:
        raise ModelError("the FBX holds no mesh" + (" (%d LOD / collision nodes were skipped: option lods)" % meta["skippedNodes"]
                                                    if meta.get("skippedNodes") else ""))
    parts = _chosen_parts(meta, options)
    matrix = placement(options)
    if matrix:
        vertices = _transform(vertices, matrix)
    materials, remap = _fbx_materials(meta, embedded, files, options, project, warnings, parts)
    # every part of one material becomes one primitive (transforms are baked, so nodes need not stay apart)
    groups = {}
    for part in parts:
        groups.setdefault(remap.get(part["material"]), []).append(vertices[part["first"]:part["first"] + part["count"]])
    _fbx_notes(meta, warnings)
    unit = meta.get("sourceUnitMeters", 1.0)
    if not math.isclose(unit, 1.0, rel_tol=1e-6):
        warnings.append("converted to metres (the file's unit is %g m)" % unit)
    try:
        document, buffers, images = glb.build(_weld(groups, name), materials, GENERATOR + " (ufbx)", name=name)
    except glb.ModelError as error:
        raise ModelError(str(error))
    return document, buffers, images, warnings, "model"


def _list(value):
    """An option that is a list, also when it came from a command line as one string: "a.fbx, b.fbx"."""
    return [part.strip() for part in value.split(",") if part.strip()] if isinstance(value, str) else list(value or [])


def _chosen_parts(meta, options):
    """The mesh parts the option `meshes` keeps ([node name patterns]; default: all)."""
    patterns = options.get("meshes")
    if not patterns:
        return meta["parts"]
    if isinstance(patterns, str):
        patterns = [patterns]
    wanted = [str(p).lower() for p in patterns]
    parts = [p for p in meta["parts"] if any(fnmatch.fnmatchcase(p["node"].lower(), w) for w in wanted)]
    if not parts:
        raise ModelError("no mesh matches %s; the file has: %s" % (", ".join(patterns), ", ".join(sorted({p["node"] for p in meta["parts"]})[:40])))
    return parts


def _from_fbx_rig(file, files, options, name, project, rigged):
    """A character: skeleton, skinned meshes and clips (rig.py). Clips of other files named by the option `clips`
    ([FBX or .clips.glb paths: absolute, project-relative, or the name of a file that came along]) are merged by
    bone name."""
    warnings = []
    meta, vertices, embedded = rigged
    if placement(options):
        warnings.append("scale / upAxis are not applied to a rigged model (ufbx already converts it to metres, +Y up)")
    parts = _chosen_parts(meta, options) if meta["parts"] else []
    materials, remap = _fbx_materials(meta, embedded, files, options, project, warnings, parts)
    stem = os.path.splitext(os.path.basename(file))[0]
    clips = rig.clips_of(meta, meta["keys"], name or stem)
    for clip in clips:
        clip["own"] = True                                      # its channels name this file's nodes by index
    extra = _list(options.get("clips"))
    for entry in extra:
        path = entry if os.path.isabs(entry) else None
        if path is None and project and os.path.isfile(os.path.join(project, entry)):
            path = os.path.join(project, entry)
        path = path or files.find(entry)
        if not path or not os.path.isfile(path):
            warnings.append("clips: '%s' was not found" % entry)
            continue
        label = os.path.basename(path)
        for suffix in (".clips.glb", ".glb", ".fbx", ".FBX"):
            if label.endswith(suffix):
                label = label[: -len(suffix)]
                break
        try:
            if path.lower().endswith((".glb", ".gltf")):
                found = rig.clips_of_glb(path)
            else:
                other = _fbx_read(path, rigged=True)[0]
                found = rig.clips_of(other, other["keys"], label)
        except (ModelError, rig.RigError, glb.ModelError) as error:
            warnings.append("clips: %s: %s" % (os.path.basename(path), error))
            continue
        if not found:
            warnings.append("clips: %s holds no animation" % os.path.basename(path))
        clips += found
    # option clipRename: [[regular expression, replacement], ...] applied to every clip's name in turn
    for pattern, replacement in options.get("clipRename") or []:
        for clip in clips:
            clip["name"] = re.sub(pattern, replacement, clip["name"]) or clip["name"]
    # option parts: more skinned FBX files made on the same skeleton, joined into this character
    others = []
    extra_parts = options.get("parts") or []
    for entry in _list(extra_parts):
        path = entry if os.path.isabs(entry) else (os.path.join(project, entry) if project and os.path.isfile(os.path.join(project, entry)) else files.find(entry))
        if not path or not os.path.isfile(path):
            warnings.append("parts: '%s' was not found" % entry)
            continue
        try:
            other_meta, other_vertices, other_embedded = _fbx_read(path, lods=bool(options.get("lods")), rigged=True)
        except ModelError as error:
            warnings.append("parts: %s: %s" % (os.path.basename(path), error))
            continue
        other_files = Files(path, [{"path": p} for p in files.by_name.values()], (), project)
        found, other_remap = _fbx_materials(other_meta, other_embedded, other_files, options, project, warnings)
        # the same material (by name) of several parts is one material of the character
        final = {}
        for index, position in other_remap.items():
            same = next((i for i, m in enumerate(materials) if m.get("name") == found[position].get("name")), None)
            if same is None:
                same = len(materials)
                materials.append(found[position])
            final[index] = same
        others.append({"meta": other_meta, "vertices": other_vertices, "materials": final, "label": os.path.basename(path)})
    # option attachments: rigid models that ride on a bone (how a Unity prefab puts a helmet on a head):
    # [{"file", "node"?, "matrix"? (16, column-major, in the character's model space at its bind pose), "unitScale"?,
    #   "bones": [bone names, nearest first], "materials"?: [material or null per slot]}]
    attached, cache = [], {}

    def material_index(description, fallback_name):
        entry = _given_material(dict({"name": fallback_name}, **description), len(materials), project, warnings, cache) if isinstance(description, dict) else description
        same = next((i for i, m in enumerate(materials) if m.get("name") == entry.get("name")), None)
        if same is None:
            materials.append(entry)
            same = len(materials) - 1
        return same
    for number, piece in enumerate(options.get("attachments") or []):
        path = piece.get("file")
        if not path or not os.path.isfile(path):
            warnings.append("attachments: '%s' was not found" % path)
            continue
        try:
            a_meta, a_vertices, a_embedded = _fbx_read(path, local=bool(piece.get("node")))
        except ModelError as error:
            warnings.append("attachments: %s: %s" % (os.path.basename(path), error))
            continue
        matrix = numpy.array(piece.get("matrix") or [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], dtype=float).reshape(4, 4).T
        chosen = a_meta["parts"]
        if piece.get("node"):
            wanted = str(piece["node"]).lower()
            named_parts = [p for p in chosen if p["node"].lower() == wanted or p.get("mesh", "").lower() == wanted]
            chosen = named_parts or (chosen if len({p["node"] for p in chosen}) == 1 else [])
            if piece.get("unitScale", True):
                matrix = matrix @ numpy.diag([a_meta["sourceUnitMeters"]] * 3 + [1.0])
        if not chosen:
            warnings.append("attachments: %s has no mesh node '%s'" % (os.path.basename(path), piece.get("node")))
            continue
        a_files = Files(path, [{"path": p} for p in files.by_name.values()], (), project)
        slots = piece.get("materials") or []
        for part in chosen:
            given = slots[part["slot"]] if part["slot"] < len(slots) else None
            if isinstance(given, dict):
                index = material_index(given, "material%d" % len(materials))
            elif part["material"] >= 0:
                index = material_index(_fbx_material(a_meta["materials"][part["material"]], part["material"], a_embedded, a_files, warnings), "")
            else:
                index = None
            attached.append({"vertices": _transform(a_vertices[part["first"]:part["first"] + part["count"]], matrix),
                             "bones": [str(b) for b in piece.get("bones") or []], "material": index,
                             "label": piece.get("label") or os.path.basename(path)})
    patterns = options.get("meshes")
    try:
        document, buffers, images, more, details = rig.build(
            meta, vertices, meta["joints"], meta["weights"], materials, remap, name, GENERATOR + " (ufbx)", clips,
            [patterns] if isinstance(patterns, str) else patterns, others,
            {"fold": _list(options.get("foldBones")), "drop": _list(options.get("dropBones")), "order": options.get("jointOrder", "file")},
            attached)
    except rig.RigError as error:
        raise ModelError(str(error))
    warnings += more
    if meta.get("blendShapes"):
        warnings.append("blend shapes dropped (the runtime has no morph targets)")
    if meta.get("skippedNodes"):
        warnings.append("%d LOD / collision node%s skipped (option lods keeps them)" % (meta["skippedNodes"], "" if meta["skippedNodes"] == 1 else "s"))
    if parts and len({p["node"] for p in parts}) > 1 and meta.get("skins", 0) > 1 and not options.get("meshes"):
        warnings.append("%d skinned meshes share the skeleton and all were kept (%s): the option meshes picks some"
                        % (len({p["node"] for p in parts}), ", ".join(sorted({p["node"] for p in parts})[:6])))
    document.setdefault("extras", {})["agpu"] = details
    return document, buffers, images, warnings, "model" if parts or others else "clips"


# ---- assemble: one model from pieces of several files ---------------------------------------------------------------

def assemble(into, name, pieces, materials=(), project=None, job=None):
    """One self-contained `<name>.glb` from pieces of model files, each placed by a matrix and dressed in given
    materials. This is what a source with its own notion of a composed object needs (a Unity prefab: these meshes
    of those FBX files, here, with these materials); such a plugin calls it over the bus as `import-common.assemble`.

    pieces: [{ "file": <model file>, "format"?: "fbx",
               "node"?: <name of one mesh node: only that node, taken in its own space; without it the whole file,
                         every node where the file puts it, in metres, +Y up>,
               "matrix"?: [16 numbers, column-major, right-handed] applied to the piece (default: identity),
               "unitScale"?: bool (with `node`: scale the file's units to metres first; default true),
               "materials"?: [index into `materials` or null per material slot of the node],
               "siblings"?: [{path}] where the file's own textures may be found }]
    materials: [{ "name", "color": [r, g, b, a] linear, "roughness", "metallic", "emissive": [r, g, b],
                  "texture", "normal", "orm", "emissiveTexture": <picture file paths>,
                  "alphaMode": "MASK" | "BLEND", "alphaCutoff", "doubleSided" }]
    FBX pieces go through ufbx; OBJ / PLY / STL / OFF pieces through trimesh (whole file only)."""
    warnings = []
    out_materials, cache = [], {}

    for index, given in enumerate(materials or ()):
        out_materials.append(_given_material(given, index, project, warnings, cache))
    own = {}                                                    # (file, FBX material index) -> index in out_materials
    groups = {}
    total = len(pieces or ())
    if not total:
        raise ModelError("assemble: no pieces")
    read = {}
    for number, piece in enumerate(pieces):
        if job:
            job.progress(number, total, os.path.basename(piece.get("file", "")))
        file = piece.get("file")
        if not file or not os.path.isfile(file):
            raise ModelError("assemble: piece %d: no such file: %s" % (number, file))
        format = (piece.get("format") or os.path.splitext(file)[1][1:]).lower().rsplit(".", 1)[-1]
        matrix = numpy.array(piece.get("matrix") or [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], dtype=float).reshape(4, 4).T
        slots = piece.get("materials") or []
        files = Files(file, piece.get("siblings") or (), (), project)
        if format == "fbx":
            node = piece.get("node")
            key = (file, bool(node))
            if key not in read:
                read[key] = _fbx_read(file, local=bool(node))
                _fbx_notes(read[key][0], warnings, lods_note=False)
            meta, vertices, embedded = read[key]
            chosen = meta["parts"]
            if node:
                wanted = str(node).lower()
                chosen = [p for p in meta["parts"] if p["node"].lower() == wanted or p.get("mesh", "").lower() == wanted]
                if not chosen:
                    names = sorted({p["node"] for p in meta["parts"]})
                    if len(names) == 1:
                        chosen = meta["parts"]              # a file with one mesh: the name does not matter
                    else:
                        raise ModelError("assemble: %s has no mesh node '%s' (it has: %s)" % (os.path.basename(file), node, ", ".join(names[:12])))
                if piece.get("unitScale", True):
                    matrix = matrix @ numpy.diag([meta["sourceUnitMeters"]] * 3 + [1.0])
            for part in chosen:
                given = slots[part["slot"]] if part["slot"] < len(slots) else None
                if given is None:                               # the file's own material
                    if part["material"] < 0:
                        material = None
                    else:
                        if (file, part["material"]) not in own:
                            own[(file, part["material"])] = len(out_materials)
                            out_materials.append(_fbx_material(meta["materials"][part["material"]], part["material"], embedded, files, warnings))
                        material = own[(file, part["material"])]
                else:
                    material = int(given)
                    if not 0 <= material < len(out_materials):
                        raise ModelError("assemble: piece %d names material %d of %d" % (number, material, len(materials or ())))
                groups.setdefault(material, []).append(_transform(vertices[part["first"]:part["first"] + part["count"]], matrix))
        elif format in TRIMESH_FORMATS:
            if piece.get("node"):
                warnings.append("%s: .%s pieces are taken whole (node '%s' ignored)" % (os.path.basename(file), format, piece["node"]))
            with open(file, "rb") as f:
                source = io.BytesIO(_triangulated_obj(f.read())) if format == "obj" else f
                mesh = trimesh.load(source, file_type=format, force="mesh", resolver=_Resolver(files), process=False)
            uv = getattr(mesh.visual, "uv", None)
            corners = mesh.faces.ravel()
            soup = numpy.zeros((len(corners), 8))
            soup[:, 0:3] = mesh.vertices[corners]
            # area-weighted vertex normals with numpy alone (trimesh's own need scipy)
            tri = mesh.vertices[mesh.faces]
            face = numpy.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
            smooth = numpy.zeros_like(mesh.vertices, dtype=float)
            for corner in range(3):
                numpy.add.at(smooth, mesh.faces[:, corner], face)
            soup[:, 3:6] = smooth[corners]
            if uv is not None and len(uv) == len(mesh.vertices):
                soup[:, 6] = uv[corners, 0]
                soup[:, 7] = 1.0 - uv[corners, 1]
            material = int(slots[0]) if slots and slots[0] is not None else None
            groups.setdefault(material, []).append(_transform(soup, matrix))
        else:
            raise ModelError("assemble: piece %d: '.%s' pieces are not supported (FBX, OBJ, PLY, STL, OFF)" % (number, format))
    used = sorted(m for m in groups if m is not None)
    remap = {m: i for i, m in enumerate(used)}
    groups = {remap.get(m): chunks for m, chunks in groups.items()}
    try:
        document, buffers, images = glb.build(_weld(groups, name), [out_materials[m] for m in used], GENERATOR + " (assemble)", name=name)
    except glb.ModelError as error:
        raise ModelError(str(error))
    data, more = glb.pack(document, buffers, images, convert=textures.to_png)
    out = name + ".glb"
    target = os.path.join(into, out)
    if job:
        job.wrote(target)
    with open(target, "wb") as f:
        f.write(data)
    return {"assets": [{"path": out, "type": "model", "main": True}], "warnings": warnings + more, "details": glb.summary(document)}
