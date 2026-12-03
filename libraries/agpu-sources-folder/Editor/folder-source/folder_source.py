"""A directory on disk as an asset source: the reference implementation of the asset source contract
(editor-rs/CONTRACT.md, "Asset sources and importers (v0.1)").

This file knows nothing about the bus. `FolderSources` has one method per method of the contract, each taking the
members of the params object as keyword arguments and returning the result object; `main.py` offers them as a service.
Read it top to bottom: the six methods are in the order an import uses them.

    open       a folder becomes a handle
    list       browse one folder of it, or search below it
    describe   one item in full, with what it depends on
    thumbnail  a small picture of an item (images only)
    fetch      copy the raw files of some items out
    close      forget the handle

Choices a source author has to make, and what this one chose:

- **Item id** = the file's path relative to the mounted folder, with `/` separators. Stable across opens and machines.
- **Folders** = the directory tree as it is. Hidden entries (a leading dot) and tool folders are not shown.
- **Dependencies** = what a file names inside itself: a `.gltf`'s or `.glb`'s external buffers and images, an `.obj`'s `.mtl`, an `.mtl`'s
  texture maps. They are items of the same source (`dependsOn`), and on `fetch` they also come along as **sidecars**
  of the file that names them, at the same relative place, so that the raw file still finds them.
- **Licence**: a folder says nothing about its licence, so none is returned; the mount's own `license` applies.

Standard library only, except thumbnails, which use Pillow when it is installed (without it: no thumbnails).
"""
import hashlib
import json
import os
import re
import shutil
import struct
import time
import uuid
from urllib.parse import unquote

try:                                    # pinned in requirements.lock; the source still browses and fetches without it
    from PIL import Image
except ImportError:                     # pragma: no cover
    Image = None

# Extension -> (type, format). Types are the asset browser's words; the format is the lower-case extension.
TYPES = {
    "model": "glb gltf fbx obj dae blend ply stl 3ds usd usda usdc usdz abc",
    "texture": "png jpg jpeg tga bmp gif psd hdr exr tif tiff webp dds ktx ktx2 svg",
    "sound": "wav mp3 ogg flac aiff aif m4a opus",
    "material": "mtl mat",
    "scene": "prefab unity scene",
    "shader": "glsl vert frag comp hlsl wgsl shader",
    "component": "gs",
    "font": "ttf otf woff woff2",
    "text": "txt md json yaml yml xml csv",
}
TYPE_OF = {ext: kind for kind, exts in TYPES.items() for ext in exts.split()}
PICTURES = {"png", "jpg", "jpeg", "tga", "bmp", "gif", "tif", "tiff", "webp", "psd", "dds"}     # what Pillow opens
SKIP_FOLDERS = {"node_modules", "__pycache__", "__MACOSX"}
PAGE = 200                              # items per `list` answer when the caller gives no limit
WALK_SECONDS = 4.0                      # no call may come near the bus timeout (10 s): a walk gives up after this


class SourceError(Exception):
    """An error with one of the contract's codes: bad-params, not-found, unavailable, plugin-error."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def detect(name):
    """(type, format) of a file name."""
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return TYPE_OF.get(ext, "other"), ext or "bin"


def shown(entry):
    return not entry.name.startswith(".") and not (entry.is_dir() and entry.name in SKIP_FOLDERS)


class FolderSources:
    """Every folder currently open: handle -> {root, recursive}."""

    def __init__(self):
        self.handles = {}

    # ---- open -------------------------------------------------------------------------------------------------

    def open(self, location, kind="folder", options=None, cache=None):
        """`location` is an absolute folder path (the registry expanded `~`). Options: `recursive` (default true):
        false shows only the files directly in the folder."""
        if not isinstance(location, str) or not location:
            raise SourceError("bad-params", "location: a folder path is needed")
        root = os.path.realpath(os.path.expanduser(location))
        if not os.path.isdir(root):
            raise SourceError("unavailable", "not a folder: %s" % location)
        options = options or {}
        handle = uuid.uuid4().hex
        self.handles[handle] = {"root": root, "recursive": bool(options.get("recursive", True))}
        counts, newest, complete = {}, 0.0, True
        deadline = time.monotonic() + WALK_SECONDS
        for rel, entry in self._walk(handle, ""):
            kind_of = detect(entry.name)[0]
            counts[kind_of] = counts.get(kind_of, 0) + 1
            newest = max(newest, entry.stat().st_mtime)
            if time.monotonic() > deadline:     # a huge folder: report what was counted, say it is not all
                complete = False
                break
        total = sum(counts.values())
        result = {"handle": handle, "title": os.path.basename(root) or root,
                  # changes when a file is added, removed or touched: the registry then offers a re-import
                  "revision": "%d-%d" % (total, int(newest)) if complete else None,
                  "counts": {"items": total, "byType": counts, "complete": complete}}
        return {k: v for k, v in result.items() if v is not None}

    # ---- list -------------------------------------------------------------------------------------------------

    def list(self, handle, path="", query=None, types=None, cursor=None, limit=None, kind=None):
        """Without `query`: the files directly in `path` and its sub-folders. With `query`: every file below `path`
        whose name contains each word of the query (case-insensitive), no folders. `cursor` is the number of items
        already given: the order (by name, folders first walked depth-first) is the same on every call."""
        source = self._source(handle)
        folder = self._inside(source, path or "")
        if not os.path.isdir(folder):
            raise SourceError("not-found", "no folder '%s' in this source" % path)
        path = self._relative(source, folder)
        start = int(cursor or 0)
        limit = max(1, int(limit or PAGE))
        words = (query or "").lower().split()
        wanted = set(types) if types else None

        def matches(entry):
            return ((not wanted or detect(entry.name)[0] in wanted)
                    and all(word in entry.name.lower() for word in words))

        folders, found = [], []
        if words:                                               # search: any depth
            deadline = time.monotonic() + WALK_SECONDS
            for rel, entry in self._walk(handle, path):
                if matches(entry):
                    found.append((rel, entry))
                if len(found) > start + limit or time.monotonic() > deadline:
                    break
        else:                                                   # browse: one level
            for entry in self._entries(folder):
                rel = (path + "/" if path else "") + entry.name
                if entry.is_dir():
                    if source["recursive"]:
                        folders.append({"path": rel, "name": entry.name, "count": self._count(entry.path)})
                elif matches(entry):
                    found.append((rel, entry))
        page = found[start:start + limit]
        result = {"items": [self._item(rel, entry.stat()) for rel, entry in page],
                  "folders": folders if start == 0 else []}
        if len(found) > start + limit:
            result["next"] = str(start + limit)
        return result

    # ---- describe ---------------------------------------------------------------------------------------------

    def describe(self, handle, id, kind=None):
        """The item with its dependencies resolved (this opens the file, which `list` does not), the files a fetch
        would write, and a few rows of metadata."""
        source = self._source(handle)
        file = self._file(source, id)
        stat = os.stat(file)
        item = self._item(id, stat)
        sidecars = self._dependencies(source, id)
        item["dependsOn"] = sidecars
        item["files"] = [{"name": os.path.basename(id), "format": item["format"], "size": stat.st_size}] + [
            {"name": os.path.basename(dep), "format": detect(dep)[1], "size": os.path.getsize(self._inside(source, dep))}
            for dep in sidecars]
        item["size"] = sum(f["size"] for f in item["files"])
        item["metadata"] = {"file": id, "modified": time.strftime("%Y-%m-%d %H:%M", time.localtime(stat.st_mtime))}
        if item["type"] == "texture" and Image is not None and item["format"] in PICTURES:
            try:
                with Image.open(file) as picture:
                    item["metadata"]["pixels"] = "%d x %d" % picture.size
            except Exception:                   # a broken or unsupported picture is still an item
                pass
        return item

    # ---- thumbnail --------------------------------------------------------------------------------------------

    def thumbnail(self, handle, id, size=128, into=None, kind=None):
        """A PNG no larger than `size` on its longest side, written under `into`. Only pictures have one here: models
        and sounds answer `{path: null}` (the editor draws those itself once they are imported)."""
        source = self._source(handle)
        file = self._file(source, id)
        if Image is None or detect(id)[1] not in PICTURES or not into:
            return {"path": None}
        size = max(16, min(int(size or 128), 1024))
        stat = os.stat(file)
        # the name carries what the picture depends on, so a changed file gets a new thumbnail and an old one is reused
        key = hashlib.sha1(("%s|%d|%d|%d" % (id, stat.st_size, stat.st_mtime_ns, size)).encode()).hexdigest()[:20]
        out = os.path.join(into, key + ".png")
        if not os.path.exists(out):
            try:
                with Image.open(file) as picture:
                    picture = picture.convert("RGBA")
                    picture.thumbnail((size, size))
                    os.makedirs(into, exist_ok=True)
                    picture.save(out + ".tmp", "PNG")
                os.replace(out + ".tmp", out)
            except Exception:
                return {"path": None}
        return {"path": out}

    # ---- fetch ------------------------------------------------------------------------------------------------

    def fetch(self, handle, ids, into, kind=None):
        """Copy each asked item to `<into>/<its id>` (role `main`) and the files it names beside it (role `sidecar`),
        keeping the relative layout so that a `.gltf` still finds its `.bin`. Nothing outside `into` is written."""
        source = self._source(handle)
        if not isinstance(ids, (list, tuple)) or not into:
            raise SourceError("bad-params", "fetch needs ids (a list) and into (a folder)")
        files, written = [], set()

        def copy(owner, rel, role):
            if (owner, rel) in written:
                return
            written.add((owner, rel))
            target = os.path.join(into, *rel.split("/"))
            if not os.path.exists(target):
                os.makedirs(os.path.dirname(target), exist_ok=True)
                shutil.copy2(self._inside(source, rel), target)
            files.append({"id": owner, "path": rel, "format": detect(rel)[1], "role": role})

        for item in ids:
            self._file(source, item)                    # not-found before anything is written
        for item in ids:
            copy(item, item, "main")
            for dep in self._dependencies(source, item):
                copy(item, dep, "sidecar")
            for dep in self._set_maps(source, item):
                copy(item, dep, "sidecar")
        return {"files": files}

    # ---- close ------------------------------------------------------------------------------------------------

    def close(self, handle, kind=None):
        self.handles.pop(handle, None)
        return {}

    # ---- hot reload: open handles are plain data --------------------------------------------------------------

    def save(self):
        return self.handles

    def restore(self, state):
        if isinstance(state, dict):
            self.handles = state

    # ---- helpers ----------------------------------------------------------------------------------------------

    def _source(self, handle):
        if handle not in self.handles:
            raise SourceError("not-found", "unknown handle (the source must be opened again)")
        source = self.handles[handle]
        if not os.path.isdir(source["root"]):
            raise SourceError("unavailable", "the folder is gone: %s" % source["root"])
        return source

    def _inside(self, source, rel):
        """The absolute path of `rel`, refused when it leaves the mounted folder (`..`, an absolute path, a link)."""
        root = source["root"]
        full = os.path.realpath(os.path.join(root, *[p for p in str(rel).replace("\\", "/").split("/") if p]))
        if full != root and not full.startswith(root + os.sep):
            raise SourceError("bad-params", "'%s' is outside the source" % rel)
        return full

    def _relative(self, source, full):
        return "" if full == source["root"] else os.path.relpath(full, source["root"]).replace(os.sep, "/")

    def _file(self, source, id):
        if not isinstance(id, str) or not id:
            raise SourceError("bad-params", "id: an item id is needed")
        full = self._inside(source, id)
        if not os.path.isfile(full):
            raise SourceError("not-found", "no item '%s' in this source" % id)
        return full

    def _entries(self, folder):
        """The shown entries of one folder: folders first, then files, each by name without regard to case."""
        try:
            entries = [e for e in os.scandir(folder) if shown(e)]
        except OSError:
            return []
        return sorted(entries, key=lambda e: (not e.is_dir(), e.name.lower(), e.name))

    def _walk(self, handle, path):
        """Every file below `path` as (id, entry), depth-first in the order of `_entries`."""
        source = self.handles[handle]
        stack = [(path, self._inside(source, path))]
        while stack:
            rel, folder = stack.pop()
            below = []
            for entry in self._entries(folder):
                child = (rel + "/" if rel else "") + entry.name
                if entry.is_dir():
                    if source["recursive"] and not entry.is_symlink():
                        below.append((child, entry.path))
                else:
                    yield child, entry
            stack.extend(reversed(below))

    def _count(self, folder):
        """How many files are directly in a folder (the number beside it in the browser): cheap, not recursive."""
        try:
            return sum(1 for e in os.scandir(folder) if shown(e) and not e.is_dir())
        except OSError:
            return 0

    def _item(self, id, stat):
        folder, _, file = id.rpartition("/")
        kind, fmt = detect(file)
        item = {"id": id, "name": file.rsplit(".", 1)[0] if "." in file else file, "path": folder,
                "type": kind, "format": fmt, "size": stat.st_size,
                # changes when this file changes: the registry then re-imports this item only, not the whole mount
                "revision": "%d-%d" % (stat.st_size, stat.st_mtime_ns)}
        if Image is None or fmt not in PICTURES:
            item["thumbnail"] = False                   # the editor need not ask
        return item

    def _set_maps(self, source, id):
        """A colour map of a texture set (`wall_diff_1k.jpg` beside `wall_nor_gl_1k.jpg`, `wall_rough_1k.jpg`...): the other
        maps of the set in the same folder, which travel with it as sidecars so that the texture importer can make one
        material of them. They stay items of their own (not dependencies: nothing breaks without them)."""
        if detect(id)[1] not in PICTURES:
            return []
        kind, key = _map_of(id.rpartition("/")[2])
        if kind != "color":
            return []
        folder = id.rpartition("/")[0]
        try:
            names = sorted(os.listdir(self._inside(source, folder) if folder else source["root"]))
        except (OSError, SourceError, KeyError):
            return []
        found = []
        for name in names:
            rel = "%s/%s" % (folder, name) if folder else name
            if rel != id and detect(name)[1] in PICTURES and _map_of(name) == ("map", key):
                found.append(rel)
        return found

    def _dependencies(self, source, id):
        """Ids of the files this file names, those that exist inside the source, each once, in the order named."""
        fmt = detect(id)[1]
        try:
            if fmt in ("gltf", "glb"):
                document = _gltf_json(self._inside(source, id))
                names = [unquote(part["uri"]) for key in ("buffers", "images") for part in document.get(key, [])
                         if isinstance(part.get("uri"), str) and not part["uri"].startswith("data:")]
            elif fmt == "obj":
                names = _statements(self._inside(source, id), ("mtllib",))
            elif fmt == "mtl":
                names = _statements(self._inside(source, id), ("map_kd", "map_ks", "map_ka", "map_bump", "bump",
                                                               "map_d", "map_ns", "map_ke", "norm", "map_pr", "map_pm"))
            else:
                return []
        except (OSError, ValueError, SourceError):
            return []
        folder = id.rpartition("/")[0]
        found = []
        for name in names:
            rel = os.path.normpath(os.path.join(folder, name.replace("\\", "/"))).replace(os.sep, "/")
            try:
                if rel not in found and rel != id and os.path.isfile(self._inside(source, rel)):
                    found.append(rel)
            except SourceError:                         # it points outside the mounted folder: not ours to give
                pass
        # an .obj's material library names textures in turn: they must travel with the model too
        for rel in list(found):
            if detect(rel)[1] == "mtl":
                found += [d for d in self._dependencies(source, rel) if d not in found]
        return found


MAP_WORDS = {"color": "color", "colour": "color", "col": "color", "albedo": "color", "diff": "color", "diffuse": "color",
             "basecolor": "color", "basecolour": "color", "normal": "map", "normalgl": "map", "normaldx": "map", "nor": "map",
             "nrm": "map", "norm": "map", "rough": "map", "roughness": "map", "metal": "map", "metalness": "map",
             "metallic": "map", "ao": "map", "ambientocclusion": "map", "occlusion": "map", "arm": "map", "orm": "map"}


def _map_of(name):
    """("color" | "map", set key) of a picture named like a texture set's map (`brick_diff_1k`, `Bricks001_NormalGL`), or
    (None, None). The set key is the name without the map's word (and a `gl` / `dx` after a normal's)."""
    tokens = [t for t in re.split(r"[_\-.\s]+", os.path.splitext(name)[0].lower()) if t]
    for index in range(len(tokens) - 1, -1, -1):
        kind = MAP_WORDS.get(tokens[index])
        if kind:
            drop = {index}
            if index + 1 < len(tokens) and tokens[index + 1] in ("gl", "dx") and tokens[index] in ("nor", "normal", "nrm", "norm"):
                drop.add(index + 1)
            return kind, "_".join(t for i, t in enumerate(tokens) if i not in drop)
    return None, None


def _gltf_json(file):
    """The JSON of a .gltf, or of a .glb (binary glTF: a 12-byte header, then chunks; the first chunk is the JSON).
    A .glb usually carries everything inside, but may name external buffers and images just as a .gltf does."""
    with open(file, "rb") as f:
        head = f.read(20)
        if head[:4] != b"glTF":
            f.seek(0)
            return json.loads(f.read().decode("utf-8-sig"))
        length, kind = struct.unpack_from("<II", head, 12)
        if kind != 0x4E4F534A or length > 64 * 1024 * 1024:
            return {}
        return json.loads(f.read(length).decode("utf-8"))


def _statements(file, keywords):
    """The file names of the given statements of an OBJ / MTL file (`mtllib a.mtl`, `map_Kd -s 1 1 wood.png`)."""
    names = []
    with open(file, encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.split(None, 1)
            if len(parts) == 2 and parts[0].lower() in keywords:
                # options come before the name (`-bm 0.5`, `-s 1 1 1`): drop them, keep the rest (names may hold spaces)
                rest = re.sub(r"-\w+(\s+-?\d[\d.eE+-]*)+\s+", "", parts[1].strip())
                if rest:
                    names.append(rest)
    return names
