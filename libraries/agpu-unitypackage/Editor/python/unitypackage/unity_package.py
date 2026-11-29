"""Reading a .unitypackage.

The file is a gzip-compressed tar. Each asset is a folder named by its GUID:

    <guid>/pathname      one line: where the asset lives in the Unity project ("Assets/City/Models/Crate.fbx")
    <guid>/asset         the asset's bytes (missing for folders)
    <guid>/asset.meta    Unity's import settings for it (YAML)
    <guid>/preview.png   a small picture Unity made on export (not always there)

Assets refer to each other by GUID, never by path: a material names its textures' GUIDs, a prefab its meshes' and
materials'. That is what makes dependencies exact.

A gzip tar cannot be read at random, so the package is read front to back exactly once per need:

- `build_index` (on the first open of a package; the result is kept in the mount's cache folder): every asset's
  path, size, importer and the GUIDs it references; previews are unpacked on the way. Nothing else is extracted.
- `extract` (on fetch): one pass that writes only the asked assets and stops at the last one.

Standard library only.
"""
import json
import os
import re
import tarfile

INDEX_VERSION = 4
TEXT_LIMIT = 24 * 1024 * 1024           # a YAML asset larger than this is not searched for references
YAML_HEAD = b"%YAML"
GUID = re.compile(rb"guid: ([0-9a-fA-F]{32})")
GUID_NAME = re.compile(r"^[0-9a-fA-F]{32}$")

# extension -> (type, format): the asset browser's types; a format is the extension, or unity.<ext> for Unity's own
TYPES = {
    "model": "fbx obj dae blend glb gltf 3ds ply stl",
    "texture": "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds",
    "sound": "wav mp3 ogg flac aiff aif m4a",
    "font": "ttf otf",
    "text": "txt md json xml csv cs js asmdef",
    "shader": "shader shadergraph shadersubgraph cginc hlsl compute",
}
TYPE_OF = {ext: kind for kind, exts in TYPES.items() for ext in exts.split()}
UNITY_FORMATS = {"mat": "material", "prefab": "model", "unity": "scene", "anim": "other", "controller": "other",
                 "asset": "other", "overridecontroller": "other", "physicmaterial": "other", "mask": "other",
                 "playable": "other", "lighting": "other", "rendertexture": "other", "cubemap": "texture", "flare": "other",
                 "fontsettings": "font", "guiskin": "other", "mixer": "other", "terrainlayer": "other", "spriteatlas": "other"}


def detect(pathname):
    """(type, format) of an asset by its path in the Unity project."""
    ext = pathname.rsplit(".", 1)[-1].lower() if "." in os.path.basename(pathname) else ""
    if ext in UNITY_FORMATS:
        return UNITY_FORMATS[ext], "unity." + ext
    return TYPE_OF.get(ext, "other"), ext or "bin"


def revision(package):
    stat = os.stat(package)
    return "%d-%d" % (stat.st_size, stat.st_mtime_ns)


def _members(package, progress=None):
    """(guid, part, tarinfo, tar) for every file of the package, front to back."""
    total = os.path.getsize(package)
    with open(package, "rb") as raw:
        with tarfile.open(fileobj=raw, mode="r|gz") as tar:
            for count, info in enumerate(tar):
                if progress and count % 256 == 0:
                    progress(raw.tell(), total)
                if not info.isfile():
                    continue
                parts = info.name.replace("\\", "/").strip("/").split("/")
                if parts and parts[0] == ".":
                    parts = parts[1:]
                if len(parts) == 2 and GUID_NAME.match(parts[0]):
                    yield parts[0].lower(), parts[1], info, tar


def _importer(meta_text):
    """What the .meta says without parsing it all: the importer's name and a few settings the browser shows."""
    out = {}
    found = re.search(r"^(\w+Importer):", meta_text, re.M)
    if found:
        out["importer"] = found.group(1)
    if re.search(r"^folderAsset: yes", meta_text, re.M):
        out["folder"] = True
    if out.get("importer") == "TextureImporter":
        kind = re.search(r"^\s*textureType: (\d+)", meta_text, re.M)
        if kind and kind.group(1) == "1":
            out["normalMap"] = True
    if out.get("importer") == "ModelImporter":
        scale = re.search(r"^\s*globalScale: ([-0-9.eE]+)", meta_text, re.M)
        if scale and float(scale.group(1)) != 1.0:
            out["globalScale"] = float(scale.group(1))
        if re.search(r"^\s*useFileScale: 0", meta_text, re.M):
            out["useFileScale"] = False
        kind = re.search(r"^\s*animationType: (\d+)", meta_text, re.M)
        if kind:
            out["rig"] = {"0": "none", "1": "legacy", "2": "generic", "3": "humanoid"}.get(kind.group(1), kind.group(1))
    return out


def build_index(package, cache, progress=None, cancelled=lambda: False):
    """{"revision", "assets": {guid: {path, size, type, format, refs: [guid], preview: bool, importer?, ...}},
    "folders": [path]}; written to <cache>/index.json and reused while the package file is unchanged."""
    target = os.path.join(cache, "index.json")
    current = revision(package)
    try:
        with open(target, encoding="utf-8") as f:
            saved = json.load(f)
        if saved.get("revision") == current and saved.get("version") == INDEX_VERSION:
            return saved
    except (OSError, ValueError):
        pass
    previews = os.path.join(cache, "previews")
    os.makedirs(previews, exist_ok=True)
    entries = {}
    for guid, part, info, tar in _members(package, progress):
        if cancelled():
            return None
        entry = entries.setdefault(guid, {"refs": []})
        if part == "pathname":
            entry["path"] = tar.extractfile(info).read().decode("utf-8", "replace").split("\n")[0].strip()
        elif part == "asset":
            entry["size"] = info.size
            entry["stamp"] = "%d-%d" % (info.size, int(info.mtime))      # changes when the asset does: the item's revision
            if info.size <= TEXT_LIMIT:
                stream = tar.extractfile(info)
                head = stream.read(5)
                if head == YAML_HEAD:                     # a text asset: note every GUID it names
                    text = head + stream.read()
                    entry["refs"] += [g.decode().lower() for g in GUID.findall(text)]
                    for marker, flag in ((b"\nSkinnedMeshRenderer:", "skinned"), (b"\nMeshFilter:", "meshes"),
                                         (b"\nPrefabInstance:", "nested"), (b"\nMesh:", "meshData"), (b"\nAnimationClip:", "clip")):
                        if marker in text:
                            entry[flag] = True
        elif part == "asset.meta":
            text = tar.extractfile(info).read(4 * 1024 * 1024).decode("utf-8", "replace")
            entry.update(_importer(text))
            if entry.get("importer") == "ModelImporter":   # externalObjects: materials remapped to .mat assets
                entry["refs"] += [g.decode().lower() for g in GUID.findall(text.encode())]
        elif part == "preview.png":
            with open(os.path.join(previews, guid + ".png"), "wb") as f:
                f.write(tar.extractfile(info).read())
            entry["preview"] = True
    assets, folders = {}, set()
    for guid, entry in entries.items():
        path = entry.get("path")
        if not path:
            continue
        if entry.get("folder") or "size" not in entry:
            folders.add(path)
            continue
        kind, fmt = detect(path)
        if fmt == "unity.prefab" and not (entry.get("meshes") or entry.get("skinned") or entry.get("nested")):
            kind = "other"                                  # a prefab without anything to draw (lights, logic)
        refs, seen = [], {guid}
        for ref in entry["refs"]:
            if ref not in seen and ref in entries and "size" in entries[ref]:
                seen.add(ref)
                refs.append(ref)
        asset = {"path": path, "size": entry["size"], "type": kind, "format": fmt, "refs": refs}
        for key in ("stamp", "preview", "importer", "normalMap", "globalScale", "useFileScale", "rig", "skinned", "meshData", "clip"):
            if key in entry:
                asset[key] = entry[key]
        assets[guid] = asset
        folder = os.path.dirname(path)
        while folder:
            folders.add(folder)
            folder = os.path.dirname(folder)
    index = {"version": INDEX_VERSION, "revision": current, "assets": assets, "folders": sorted(folders)}
    os.makedirs(cache, exist_ok=True)
    with open(target + ".tmp", "w", encoding="utf-8") as f:
        json.dump(index, f, separators=(",", ":"))
    os.replace(target + ".tmp", target)
    return index


def needed(asset):
    """Is this asset something an import can use? Models, textures, materials and prefabs are; the shader graphs,
    scripts, collision meshes and lighting data a prefab or material also references are not, and listing them as
    dependencies would only import files nothing reads."""
    if asset["type"] == "model" and re.search(r"(^|/)Collision/|_Collision\.fbx$", asset.get("path", ""), re.I):
        return False                                        # a MeshCollider's mesh (Synty: Models/Collision/*_Collision.fbx)
    return asset["type"] in ("model", "texture", "material") or asset["format"] == "unity.prefab"


def closure(index, guid):
    """What an asset needs for its import, directly or through what it needs, each once, nearest first."""
    out, queue, seen = [], [guid], {guid}
    while queue:
        for ref in index["assets"].get(queue.pop(0), {}).get("refs", []):
            if ref not in seen and ref in index["assets"] and needed(index["assets"][ref]):
                seen.add(ref)
                out.append(ref)
                queue.append(ref)
    return out


def extract(package, cache, guids, progress=None, cancelled=lambda: False):
    """{guid: {"asset": path, "meta": path or None}} for the asked assets, unpacked under <cache>/raw/<guid>/ (and
    kept there, so a second fetch of the same asset does not read the package again)."""
    raw = os.path.join(cache, "raw")
    found, missing = {}, set()
    for guid in guids:
        folder = os.path.join(raw, guid)
        asset = os.path.join(folder, "asset")
        if os.path.isfile(asset) and os.path.isfile(os.path.join(folder, "done")):
            meta = os.path.join(folder, "asset.meta")
            found[guid] = {"asset": asset, "meta": meta if os.path.isfile(meta) else None}
        else:
            missing.add(guid)
    if not missing:
        return found
    left = {guid: {"asset", "asset.meta"} for guid in missing}
    for guid, part, info, tar in _members(package, progress):
        if cancelled():
            return None
        if guid in left and part in left[guid]:
            folder = os.path.join(raw, guid)
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, part + ".tmp"), "wb") as f:
                stream = tar.extractfile(info)
                while True:
                    block = stream.read(1 << 20)
                    if not block:
                        break
                    f.write(block)
            os.replace(os.path.join(folder, part + ".tmp"), os.path.join(folder, part))
            left[guid].discard(part)
        elif guid not in left and not any(left.values()):
            break
        if not any(left.values()):                          # everything asked for is out: stop reading the package
            break
    for guid in missing:
        folder = os.path.join(raw, guid)
        asset = os.path.join(folder, "asset")
        if os.path.isfile(asset):
            with open(os.path.join(folder, "done"), "w"):
                pass
            meta = os.path.join(folder, "asset.meta")
            found[guid] = {"asset": asset, "meta": meta if os.path.isfile(meta) else None}
    return found
