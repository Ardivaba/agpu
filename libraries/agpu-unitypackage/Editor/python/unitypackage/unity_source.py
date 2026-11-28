"""A .unitypackage as an asset source (contract: editor-rs/CONTRACT.md, "Asset sources and importers (v0.1)").

Plain functions, no bus: `UnityPackages` has the six methods of the contract. Reading the package is in
unity_package.py; this file turns its index into folders, items and dependencies.

- **Item id** = the asset's GUID: what Unity itself uses, stable wherever the package is and whatever it is called.
- **Folders** = the package's own tree (`Assets/...`), as in Unity's Project window.
- **Types**: from the extension; Unity's own formats are `unity.mat` (material), `unity.prefab` (model, when it
  draws something), `unity.unity` (scene), `unity.anim`, `unity.controller`, `unity.asset`...
- **Dependencies**: every asset of the package that the item references by GUID, directly or through another one
  (a prefab -> its models and materials -> their textures). An FBX's are the materials its .meta remaps.
- **Thumbnails**: the `preview.png` Unity put in the package for the asset, when there is one.
- **Fetch** writes `<guid>/<file name>` (main) and `<guid>/<file name>.meta` (sidecar, format `unity.meta`).
- **Licence**: a .unitypackage carries none. The source reports "unknown, not redistributable" with a note about the
  Unity Asset Store EULA, so that the editor proposes keeping the files out of git; set the mount's `license` in
  agpu.json to what the pack's terms really are.
"""
import os
import shutil
import uuid

import unity_package

PAGE = 200
LICENSE = {
    "id": "unknown",
    "name": "Unknown: a .unitypackage carries no licence. Packs bought on the Unity Asset Store are under the Asset "
            "Store EULA (use in your own games; the assets themselves must not be passed on): check this pack's terms "
            "and set `license` on the mount.",
    "url": "https://unity.com/legal/as-terms",
    "redistributable": False,
}


class SourceError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class UnityPackages:
    def __init__(self):
        self.handles = {}                   # handle -> {package, cache, index}

    # ---- open: `job` is given when the caller can wait for a long first read (jobs.py) -------------------------

    def open(self, location, cache, kind="unitypackage", options=None, job=None):
        if not isinstance(location, str) or not location:
            raise SourceError("bad-params", "location: the path of a .unitypackage is needed")
        package = os.path.realpath(os.path.expanduser(location))
        if not os.path.isfile(package):
            raise SourceError("unavailable", "no such file: %s" % location)
        if not cache:
            raise SourceError("bad-params", "cache: a folder to keep the package's index in is needed")
        try:
            index = unity_package.build_index(
                package, cache,
                progress=(lambda done, total: job.progress(done, total, "reading the package")) if job else None,
                cancelled=job.cancelled if job else (lambda: False))
        except (OSError, EOFError, ValueError) as error:
            raise SourceError("unavailable", "not a readable .unitypackage (a gzip tar): %s" % error)
        except Exception as error:          # tarfile.ReadError and friends
            raise SourceError("unavailable", "not a readable .unitypackage (a gzip tar): %s" % error)
        if index is None:
            return None                     # cancelled
        if not index["assets"]:
            raise SourceError("unavailable", "the file holds no Unity assets (no <guid>/pathname entries)")
        handle = uuid.uuid4().hex
        self.handles[handle] = {"package": package, "cache": cache, "index": index}
        counts = {}
        for asset in index["assets"].values():
            counts[asset["type"]] = counts.get(asset["type"], 0) + 1
        return {"handle": handle, "title": os.path.splitext(os.path.basename(package))[0], "revision": index["revision"],
                "license": LICENSE, "counts": {"items": len(index["assets"]), "byType": counts}}

    # ---- list -------------------------------------------------------------------------------------------------

    def list(self, handle, path="", query=None, types=None, cursor=None, limit=None, kind=None):
        index = self._source(handle)["index"]
        path = (path or "").strip("/")
        if path and path not in index["folders"]:
            raise SourceError("not-found", "no folder '%s' in this package" % path)
        start, limit = int(cursor or 0), max(1, int(limit or PAGE))
        wanted = set(types) if types else None
        words = (query or "").lower().split()
        prefix = path + "/" if path else ""
        found = []
        for guid, asset in index["assets"].items():
            if wanted and asset["type"] not in wanted:
                continue
            folder, _, name = asset["path"].rpartition("/")
            if words:
                if (asset["path"] + "/").startswith(prefix) and all(word in name.lower() for word in words):
                    found.append((asset["path"].lower(), guid))
            elif folder == path:
                found.append((asset["path"].lower(), guid))
        found.sort()
        result = {"items": [self._item(index, guid) for _, guid in found[start:start + limit]], "folders": []}
        if not words and start == 0:
            depth = path.count("/") + 1 if path else 0
            counts = {}
            for asset in index["assets"].values():
                folder = asset["path"].rpartition("/")[0]
                counts[folder] = counts.get(folder, 0) + 1
            result["folders"] = [{"path": f, "name": f.rpartition("/")[2], "count": counts.get(f, 0)}
                                 for f in index["folders"] if f.startswith(prefix) and f.count("/") == depth and f != path]
        if len(found) > start + limit:
            result["next"] = str(start + limit)
        return result

    # ---- describe ---------------------------------------------------------------------------------------------

    def describe(self, handle, id, kind=None):
        index = self._source(handle)["index"]
        asset = self._asset(index, id)
        item = self._item(index, id)
        item["dependsOn"] = unity_package.closure(index, id)
        name = os.path.basename(asset["path"])
        item["files"] = [{"name": name, "format": asset["format"], "size": asset["size"]},
                         {"name": name + ".meta", "format": "unity.meta"}]
        metadata = {"unity path": asset["path"], "guid": id}
        for key, label in (("importer", "importer"), ("rig", "rig"), ("globalScale", "import scale")):
            if key in asset:
                metadata[label] = asset[key]
        if asset.get("normalMap"):
            metadata["texture type"] = "normal map"
        if asset.get("skinned"):
            metadata["skinned"] = "yes"
        by_type = {}
        for dep in item["dependsOn"]:
            by_type.setdefault(index["assets"][dep]["type"], []).append(os.path.basename(index["assets"][dep]["path"]))
        for dep_type, names in sorted(by_type.items()):
            metadata["uses %ss" % dep_type] = ", ".join(sorted(names)[:8]) + (" (+%d)" % (len(names) - 8) if len(names) > 8 else "")
        item["metadata"] = metadata
        return item

    # ---- thumbnail --------------------------------------------------------------------------------------------

    def thumbnail(self, handle, id, size=128, into=None, kind=None):
        source = self._source(handle)
        self._asset(source["index"], id)
        preview = os.path.join(source["cache"], "previews", id + ".png")
        if not into or not os.path.isfile(preview):
            return {"path": None}
        os.makedirs(into, exist_ok=True)
        out = os.path.join(into, id + ".png")              # Unity's previews are small (128 px): given as they are
        if not os.path.exists(out):
            shutil.copyfile(preview, out)
        return {"path": out}

    # ---- fetch ------------------------------------------------------------------------------------------------

    def fetch(self, handle, ids, into, kind=None, job=None):
        source = self._source(handle)
        index = source["index"]
        if not isinstance(ids, (list, tuple)) or not into:
            raise SourceError("bad-params", "fetch needs ids (a list) and into (a folder)")
        for guid in ids:
            self._asset(index, guid)
        if not os.path.isfile(source["package"]):
            raise SourceError("unavailable", "the package is gone: %s" % source["package"])
        found = unity_package.extract(
            source["package"], source["cache"], list(ids),
            progress=(lambda done, total: job.progress(done, total, "unpacking")) if job else None,
            cancelled=job.cancelled if job else (lambda: False))
        if found is None:
            return None
        files = []
        for guid in ids:
            if guid not in found:
                raise SourceError("unavailable", "the package no longer holds %s (it changed since it was opened)" % guid)
            asset = index["assets"][guid]
            name = os.path.basename(asset["path"])
            os.makedirs(os.path.join(into, guid), exist_ok=True)
            target = os.path.join(into, guid, name)
            if not os.path.exists(target):
                shutil.copyfile(found[guid]["asset"], target)
            if job:
                job.wrote(target)
            files.append({"id": guid, "path": "%s/%s" % (guid, name), "format": asset["format"], "role": "main"})
            if found[guid]["meta"]:
                if not os.path.exists(target + ".meta"):
                    shutil.copyfile(found[guid]["meta"], target + ".meta")
                files.append({"id": guid, "path": "%s/%s.meta" % (guid, name), "format": "unity.meta", "role": "sidecar"})
        return {"files": files}

    # ---- close ------------------------------------------------------------------------------------------------

    def close(self, handle, kind=None):
        self.handles.pop(handle, None)
        return {}

    # ---- helpers ----------------------------------------------------------------------------------------------

    def _source(self, handle):
        if handle not in self.handles:
            raise SourceError("not-found", "unknown handle (the source must be opened again)")
        return self.handles[handle]

    def _asset(self, index, id):
        if not isinstance(id, str) or id not in index["assets"]:
            raise SourceError("not-found", "no item '%s' in this package" % id)
        return index["assets"][id]

    def _item(self, index, guid):
        asset = index["assets"][guid]
        folder, _, file = asset["path"].rpartition("/")
        item = {"id": guid, "name": file.rsplit(".", 1)[0] if "." in file else file, "path": folder,
                "type": asset["type"], "format": asset["format"], "size": asset["size"],
                "dependsOn": [r for r in asset["refs"] if unity_package.needed(index["assets"][r])]}
        if asset.get("stamp"):
            item["revision"] = asset["stamp"]                   # per item: one changed asset does not mark the whole mount
        if not asset.get("preview"):
            item["thumbnail"] = False
        return item
