"""ref-assets: the smallest asset source and importer that keep the contract (editor-rs/CONTRACT.md, "Asset sources
and importers (v0.1)"), for the reference host (crates/agpu-bus/tests/refhost/host.py). Standard library only.

Source kind `textfolder`: every file under a folder is an item; its id is its path relative to the folder. A text
file whose first line is `#needs a.txt b.txt` depends on those items. A file with `slow` in its name is fetched as a
pending job (three polls), to show long work. Importer `upper`: writes a .txt file in upper case.
"""
import hashlib, itertools, os, shutil, threading


def error(code, message):
    return BusError(code, message)          # BusError is put into this file's scope by the host


TYPES = {"txt": "text", "png": "texture", "jpg": "texture", "wav": "sound", "glb": "model"}


class Plugin:
    def __init__(self, editor, manifest):
        self.editor, self.handles, self.jobs = editor, {}, {}
        self.ids, self.lock = itertools.count(1), threading.Lock()

    def render(self, view):
        return {"t": "text", "text": "ref-assets has no view"}

    def call(self, service, method, params):
        table = {"source-text": ("open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"),
                 "import-upper": ("probe", "import")}
        if method not in table.get(service, ()):
            raise error("unknown-method", "%s has no method %s" % (service, method))
        return getattr(self, method)(params)

    # ---- the source ----

    def root(self, p):
        try:
            return self.handles[p.get("handle")]
        except KeyError:
            raise error("not-found", "unknown handle %r" % p.get("handle"))

    def files(self, root, folder="", deep=False):
        """(items, folders) of a folder, as paths relative to the root, sorted."""
        items, folders = [], []
        base = os.path.join(root, folder) if folder else root
        if not os.path.isdir(base):
            raise error("not-found", "no folder %r" % folder)
        for name in sorted(os.listdir(base)):
            if name.startswith(".") or name == "LICENSE.json":
                continue
            rel = folder + "/" + name if folder else name
            if os.path.isdir(os.path.join(base, name)):
                folders.append(rel)
                if deep:
                    more = self.files(root, rel, True)
                    items += more[0]
            else:
                items.append(rel)
        return items, folders

    def item(self, root, id):
        path = os.path.join(root, id)
        if not id or ".." in id.split("/") or not os.path.isfile(path):
            raise error("not-found", "no item %r" % id)
        name, ext = os.path.splitext(os.path.basename(id))
        ext = ext[1:].lower()
        needs = []
        if ext == "txt":
            with open(path, encoding="utf-8", errors="replace") as f:
                first = f.readline().strip()
            if first.startswith("#needs "):
                needs = first.split()[1:]
        return {"id": id, "name": name, "path": os.path.dirname(id), "type": TYPES.get(ext, "other"), "format": ext or "bin",
                "size": os.path.getsize(path), "dependsOn": needs, "thumbnail": False}

    def revision(self, root):
        digest = hashlib.sha256()
        for id in self.files(root, "", True)[0]:
            stat = os.stat(os.path.join(root, id))
            digest.update(("%s:%d:%d\n" % (id, stat.st_size, stat.st_mtime_ns)).encode())
        return digest.hexdigest()[:16]

    def open(self, p):
        root = p.get("location") or ""
        if not os.path.isdir(root):
            raise error("unavailable", "%s is not a folder" % root)
        if not os.path.isdir(p.get("cache") or ""):
            raise error("bad-params", "`cache` must be an existing folder")
        with self.lock:
            handle = "h%d" % next(self.ids)
            self.handles[handle] = root
        answer = {"handle": handle, "title": os.path.basename(root.rstrip("/")), "revision": self.revision(root),
                  "counts": {"items": len(self.files(root, "", True)[0])}}
        license = os.path.join(root, "LICENSE.json")
        if os.path.isfile(license):
            import json
            with open(license, encoding="utf-8") as f:
                answer["license"] = json.load(f)
        return answer

    def list(self, p):
        root, folder, query = self.root(p), p.get("path") or "", (p.get("query") or "").lower()
        ids, folders = self.files(root, folder, deep=bool(query))
        items = [self.item(root, id) for id in ids]
        if query:
            items, folders = [i for i in items if query in i["name"].lower()], []
        if p.get("types"):
            items = [i for i in items if i["type"] in p["types"]]
        start, limit = int(p.get("cursor") or 0), int(p.get("limit") or 200)
        answer = {"items": items[start:start + limit], "folders": [{"path": f, "name": os.path.basename(f)} for f in folders]}
        if start + limit < len(items):
            answer["next"] = str(start + limit)
        return answer

    def describe(self, p):
        item = self.item(self.root(p), p.get("id") or "")
        item["metadata"] = {"from": "the reference source"}
        return item

    def thumbnail(self, p):
        self.item(self.root(p), p.get("id") or "")
        return {"path": None}

    def fetch(self, p):
        root, into, files = self.root(p), p["into"], []
        for id in p.get("ids") or []:
            self.item(root, id)
        for id in p["ids"]:
            os.makedirs(os.path.dirname(os.path.join(into, id)), exist_ok=True)
            shutil.copyfile(os.path.join(root, id), os.path.join(into, id))
            files.append({"id": id, "path": id, "format": self.item(root, id)["format"], "role": "main"})
        result = {"files": files}
        if any("slow" in id for id in p["ids"]):
            with self.lock:
                job = "job%d" % next(self.ids)
                self.jobs[job] = {"polls": 0, "result": result, "cancelled": False, "into": into}
            return {"pending": True, "job": job}
        return result

    def poll(self, p):
        with self.lock:
            job = self.jobs.get(p.get("job"))
            if job is None:
                raise error("not-found", "no job %r" % p.get("job"))
            if job["cancelled"]:
                del self.jobs[p["job"]]
                raise error("cancelled", "cancelled")
            job["polls"] += 1
            if job["polls"] < 3:
                return {"done": False, "progress": {"done": job["polls"], "total": 3, "message": "fetching slowly"}}
            del self.jobs[p["job"]]
            return {"done": True, "result": job["result"]}

    def cancel(self, p):
        with self.lock:
            job = self.jobs.get(p.get("job"))
            if job:
                job["cancelled"] = True
                for f in job["result"]["files"]:            # remove what was half written
                    try:
                        os.remove(os.path.join(job["into"], f["path"]))
                    except OSError:
                        pass
        return {}

    def close(self, p):
        self.handles.pop(p.get("handle"), None)
        return {}

    # ---- the importer ----

    def probe(self, p):
        try:
            with open(p["file"], encoding="utf-8") as f:
                text = f.read()
        except (OSError, UnicodeDecodeError) as e:
            return {"ok": False, "reason": "not UTF-8 text (%s)" % type(e).__name__}
        return {"ok": True, "type": "text", "details": {"lines": text.count("\n")}}

    def do_import(self, p):
        try:
            with open(p["file"], encoding="utf-8") as f:
                text = f.read()
        except OSError as e:
            raise error("not-found", str(e))
        out = text.upper() + (p.get("options") or {}).get("suffix", "")
        for dep in p.get("deps") or []:
            for asset in dep.get("assets") or []:
                out += "\nDEP " + asset["path"]
        name = p["item"]["name"] + ".txt"
        with open(os.path.join(p["into"], name), "w", encoding="utf-8") as f:
            f.write(out)
        return {"assets": [{"path": name, "type": "text", "main": True}], "warnings": [] if text else ["the file is empty"]}


setattr(Plugin, "import", Plugin.do_import)     # `import` is a keyword: the method is set by name
