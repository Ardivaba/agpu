"""Asset sources and importers (CONTRACT.md, "Asset sources and importers (v0.1)"): write only your logic.

A source in full:

    import agpu
    from agpu import assets

    plugin = agpu.plugin()

    @plugin.source
    class Notes(assets.Source):
        kind = "notes"
        title = "Folder of notes"

        def items(self, session):                       # every item of the opened location
            for name in sorted(os.listdir(session.location)):
                yield assets.item(name, type="text")

        def fetch_item(self, session, item, into, job): # write the raw file under `into`, return its path
            return shutil.copy(os.path.join(session.location, item["id"]), into)

The SDK does the rest of the contract: handles (`not-found` for one it does not know), `list` with folders derived
from the items' paths, the query, the `types` filter and paging, `describe`, the shape of `fetch`'s answer, the
licence object, params checks (`bad-params`), a missing location (`unavailable`), and long work: every call runs as
a job that answers in place when it is quick and `{pending, job}` when it is not, with `poll` and `cancel`.

An importer:

    @plugin.importer
    class Upper(assets.Importer):
        id = "upper"
        formats = ["txt"]
        produces = "text"

        def import_file(self, job):
            text = open(job.file, encoding="utf-8").read()
            job.write(".txt", text.upper(), type="text")

plugin.json must list what the code offers; the SDK checks it when the plugin loads and prints the exact entries
that are missing. `python3 -m agpu manifest <plugin folder>` prints them all, `--write` puts them into plugin.json.
"""
import json
import os
import sys
import threading
import time
import uuid
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from ._plugin import BusError

__all__ = ["Source", "Importer", "Session", "Job", "ImportJob", "Dep", "Jobs", "Cancelled", "item", "license",
           "folder", "type_of", "format_of", "TYPES", "CC0", "SOURCE_METHODS", "IMPORTER_METHODS", "PAGE"]

TYPES = ("model", "texture", "material", "sound", "scene", "shader", "component", "font", "text", "other")
SOURCE_METHODS = ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"]
IMPORTER_METHODS = ["probe", "import", "poll", "cancel"]
PAGE = 200                      # items per `list` answer when the caller gives no limit
QUICK_SECONDS = 1.5             # a call that takes longer answers {pending, job}; well under the bus timeout (10 s)

_BY_TYPE = {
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
_TYPE_OF = {ext: kind for kind, exts in _BY_TYPE.items() for ext in exts.split()}


def format_of(name: str) -> str:
    """The format token of a file name: its extension in lower case without the dot (`bin` when it has none)."""
    base = name.replace("\\", "/").rsplit("/", 1)[-1]
    return base.rsplit(".", 1)[-1].lower() if "." in base.strip(".") else "bin"


def type_of(format: str) -> str:
    """The asset type usual for a format or a file name (`png` -> `texture`), `other` when unknown. The same table in
    every A&GPU SDK."""
    format = format.lower()
    return _TYPE_OF.get(format) or _TYPE_OF.get(format.rsplit(".", 1)[-1], "other")


def license(id: str, redistributable: bool = True, name: Optional[str] = None, url: Optional[str] = None,
            text: Optional[str] = None, attribution: Optional[str] = None) -> Dict[str, Any]:
    """A licence object. `id`: an SPDX id where one exists (`CC0-1.0`, `CC-BY-4.0`), else a name of your own.
    `redistributable=False`: the files may ship inside a built game but must not be passed on as assets.
    `attribution`: the line a credits list must show."""
    made = {"id": id, "name": name, "url": url, "text": text, "redistributable": bool(redistributable),
            "attribution": attribution}
    return {k: v for k, v in made.items() if v is not None}


CC0 = license("CC0-1.0", True, name="Creative Commons Zero 1.0", url="https://creativecommons.org/publicdomain/zero/1.0/")


def item(id: str, name: Optional[str] = None, type: Optional[str] = None, format: Optional[str] = None,
         path: Optional[str] = None, size: Optional[int] = None, depends_on: Optional[Iterable[str]] = None,
         revision: Optional[str] = None, license: Optional[Dict[str, Any]] = None, thumbnail: Optional[bool] = None,
         **more: Any) -> Dict[str, Any]:
    """One item of a source. Only `id` is required (stable: a path inside the pack, a GUID; never a counter). Left
    out: `format` = the id's extension, `type` = the usual one for that format, `name` = the id's last part without
    its extension, `path` (the folder it is listed in) = the id's folder. `thumbnail=False`: do not ask for one."""
    id = str(id)
    last = id.replace("\\", "/").rsplit("/", 1)[-1]
    format = format or format_of(last)
    made: Dict[str, Any] = {
        "id": id,
        "name": name if name is not None else (last.rsplit(".", 1)[0] if "." in last.strip(".") else last),
        "path": path if path is not None else (id.replace("\\", "/").rsplit("/", 1)[0] if "/" in id else ""),
        "type": type or type_of(format),
        "format": format,
    }
    if size is not None:
        made["size"] = int(size)
    if depends_on is not None:
        made["dependsOn"] = list(depends_on)
    if revision is not None:
        made["revision"] = str(revision)
    if license is not None:
        made["license"] = license
    if thumbnail is not None:
        made["thumbnail"] = bool(thumbnail)
    made.update(more)
    return made


def folder(path: str, name: Optional[str] = None, count: Optional[int] = None) -> Dict[str, Any]:
    made: Dict[str, Any] = {"path": path, "name": name if name is not None else path.rsplit("/", 1)[-1]}
    if count is not None:
        made["count"] = count
    return made


# ---- long work: {pending, job}, poll, cancel ----

class Cancelled(Exception):
    """Raised inside a job by `job.check()` / `job.progress()` once the job was cancelled."""


class Job:
    """What long work is given: report with `progress`, look at `cancelled()` (or let `check()` / `progress()` raise)
    between steps, and name the files it writes with `wrote(path)` so that a cancel removes them."""

    def __init__(self) -> None:
        self.id = uuid.uuid4().hex[:12]
        self._done = threading.Event()
        self._stop = threading.Event()
        self._result: Any = None
        self._error: Optional[Tuple[str, str]] = None
        self._progress: Optional[Dict[str, Any]] = None
        self._files: List[str] = []

    def progress(self, done: float, total: float, message: Optional[str] = None) -> None:
        state: Dict[str, Any] = {"done": done, "total": total}
        if message:
            state["message"] = str(message)
        self._progress = state
        self.check()

    def cancelled(self) -> bool:
        return self._stop.is_set()

    def check(self) -> None:
        if self._stop.is_set():
            raise Cancelled()

    def wrote(self, path: str) -> str:
        self._files.append(path)
        return path


def _failure(error: BaseException, missing: str = "not-found") -> Tuple[str, str]:
    if isinstance(error, BusError):
        return error.code, error.message
    if isinstance(error, Cancelled):
        return "cancelled", "the job was cancelled"
    code = getattr(error, "code", None)             # an author's own error class with a contract code
    if isinstance(code, str) and code:
        return code, str(error)
    if isinstance(error, (FileNotFoundError, NotADirectoryError)):
        return missing, str(error)
    return "plugin-error", "%s: %s" % (type(error).__name__, error) if str(error) else type(error).__name__


class Jobs:
    """Runs work on a thread of its own (so a long import never blocks `probe` or `poll` of the same plugin).
    `run(work)` answers the work's result when it finishes within `quick` seconds, else `{pending, job}`."""

    def __init__(self, quick: float = QUICK_SECONDS) -> None:
        self.quick = quick
        self._jobs: Dict[str, Job] = {}
        self._lock = threading.Lock()

    def run(self, work: Callable[[Job], Any], job: Optional[Job] = None, missing: str = "not-found",
            quick: Optional[float] = None) -> Any:
        job = job or Job()

        def body() -> None:
            try:
                result = work(job)
                job.check()
                job._result = result
            except BaseException as error:          # the caller gets the message as it is
                job._error = _failure(error, missing)
                if job._error[0] == "cancelled":
                    for path in job._files:         # remove what was half written
                        try:
                            os.remove(path)
                        except OSError:
                            pass
                elif job._error[0] == "plugin-error":
                    import traceback
                    sys.stderr.write("".join(traceback.format_exception(type(error), error, error.__traceback__)))
            job._done.set()

        threading.Thread(target=body, daemon=True).start()
        if job._done.wait(self.quick if quick is None else quick):
            return self._finish(job)
        with self._lock:
            self._jobs[job.id] = job
        return {"pending": True, "job": job.id}

    @staticmethod
    def _finish(job: Job) -> Any:
        if job._error:
            raise BusError(*job._error)
        return job._result

    def _find(self, id: Any) -> Job:
        with self._lock:
            job = self._jobs.get(id)
        if job is None:
            raise BusError("not-found", "unknown job %r" % (id,))
        return job

    def poll(self, params: Any = None) -> Dict[str, Any]:
        job = self._find((params or {}).get("job") if isinstance(params, dict) else params)
        if not job._done.is_set():
            return {"done": False, "progress": job._progress} if job._progress else {"done": False}
        with self._lock:
            self._jobs.pop(job.id, None)
        return {"done": True, "result": self._finish(job)}

    def cancel(self, params: Any = None) -> Dict[str, Any]:
        self._find((params or {}).get("job") if isinstance(params, dict) else params)._stop.set()
        return {}


def _need(params: Dict[str, Any], name: str, kind: Any = str, empty: bool = False) -> Any:
    value = params.get(name)
    if value is None or not isinstance(value, kind) or (not empty and value == ""):
        raise BusError("bad-params", "%s: %s" % (name, "is missing" if value is None else "has the wrong type"))
    return value


def _inside(base: str, path: str, what: str) -> str:
    """`path` (absolute, or relative to `base`) as a `/` path relative to `base`; refuses one outside it."""
    full = path if os.path.isabs(path) else os.path.join(base, path)
    relative = os.path.relpath(os.path.realpath(full), os.path.realpath(base))
    if relative == os.pardir or relative.startswith(os.pardir + os.sep) or os.path.isabs(relative):
        raise BusError("plugin-error", "%s wrote outside its folder: %s" % (what, path))
    return relative.replace(os.sep, "/")


# ---- sources ----

class Session:
    """One opened location: what `open` was given, what it answers, and anything your source keeps for it (set your
    own attributes: an index, an archive, a client)."""

    def __init__(self, handle: str, kind: str, location: str, options: Dict[str, Any], cache: str) -> None:
        self.handle, self.kind, self.location, self.options, self.cache = handle, kind, location, options, cache
        self.title: Optional[str] = None            # default: the location's last part
        self.revision: Optional[str] = None         # changes when the source's content may have changed
        self.license: Optional[Dict[str, Any]] = None
        self.counts: Optional[Dict[str, Any]] = None
        self.job: Optional["Job"] = None            # set while `open` runs: progress for a long open
        self._items: Optional[List[Dict[str, Any]]] = None
        self._index: Dict[str, Dict[str, Any]] = {}
        self._lock = threading.Lock()

    def option(self, name: str, default: Any = None) -> Any:
        value = self.options.get(name)
        return default if value is None else value

    def cache_file(self, *parts: str) -> str:
        """A path inside this mount's cache folder (it survives sessions); its folders are made."""
        path = os.path.join(self.cache, *parts)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        return path


class Source:
    """An asset source kind. Subclass, set `kind`, and override what your source needs:

    - `open(session)`: check the location, set `session.title / revision / license / counts`, keep what you need on
      the session. Raise `BusError("unavailable", ...)` when the location cannot be reached (a missing file raised
      as `FileNotFoundError` becomes that by itself) and `BusError("denied", ...)` when credentials are missing.
    - `items(session)`: every item (`assets.item(...)`), for sources small enough to list whole; the SDK keeps the
      list for the session and answers `list` and `describe` from it. A source with an index of its own overrides
      `list(session, path, query, types)` (and `item(session, id)`) instead and still gets the SDK's paging.
    - `describe(session, item)`: the item in full (`dependsOn` complete, `metadata`, `files`); default: as listed.
    - `thumbnail(session, item, size, into)`: write a PNG or JPEG under `into`, return its path; default: none.
    - `fetch_item(session, item, into, job)`: write the item's raw files under `into`; return a path, or a list of
      paths / `{"path", "format"?, "role"?}` (the first is the main file, the others sidecars). A source that must
      see the whole batch at once (one pass over an archive, one download queue) overrides
      `fetch(session, items, into, job)` and returns `[{"id", "path", "format"?, "role"?}]`.
    - `close(session)`.
    """

    kind: str = ""
    title: str = ""
    locations: List[str] = ["folder"]          # "folder", "file:.<ext>", "url"
    options: List[Dict[str, Any]] = []          # [{"name", "type", "default", "title"}]: the mount's options
    service: Optional[str] = None               # default: "source-<kind>"
    conformance: Optional[Dict[str, Any]] = None    # {"location": "<relative to the plugin folder>"} for the check

    # ---- what an author overrides ----

    def open(self, session: Session) -> None:
        if "url" not in self.locations and not os.path.exists(session.location):
            raise BusError("unavailable", "%s does not exist" % session.location)

    def items(self, session: Session) -> Iterable[Dict[str, Any]]:
        raise NotImplementedError("%s: write items(session), or list(session, path, query, types) and item(session, id)"
                                  % type(self).__name__)

    def list(self, session: Session, path: str, query: Optional[str], types: Optional[List[str]]) \
            -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """(items, folders) for one folder of the source, unpaged, in a stable order. Without `query`: the items
        directly in `path` and its sub-folders; with it: every match at any depth under `path`, no folders."""
        return browse(self._all(session), path, query, types)

    def item(self, session: Session, id: str) -> Dict[str, Any]:
        """The item with this id as `list` gives it; `not-found` otherwise."""
        self._all(session)
        found = session._index.get(id)
        if found is None:
            raise BusError("not-found", "no item %r in this source" % (id,))
        return found

    def describe(self, session: Session, item: Dict[str, Any]) -> Dict[str, Any]:
        return item

    def thumbnail(self, session: Session, item: Dict[str, Any], size: int, into: str) -> Optional[str]:
        return None

    def fetch(self, session: Session, items: List[Dict[str, Any]], into: str, job: Job) -> List[Dict[str, Any]]:
        files: List[Dict[str, Any]] = []
        for done, one in enumerate(items):
            job.progress(done, len(items), one.get("name"))
            produced = self.fetch_item(session, one, into, job)
            if isinstance(produced, (str, bytes, os.PathLike)) or isinstance(produced, dict):
                produced = [produced]
            for position, entry in enumerate(produced or []):
                entry = dict(entry) if isinstance(entry, dict) else {"path": os.fspath(entry)}
                entry.setdefault("id", one["id"])
                entry.setdefault("role", "main" if position == 0 else "sidecar")
                files.append(entry)
        return files

    def fetch_item(self, session: Session, item: Dict[str, Any], into: str, job: Job) -> Any:
        raise NotImplementedError("%s: write fetch_item(session, item, into, job)" % type(self).__name__)

    def close(self, session: Session) -> None:
        pass

    # ---- what the SDK does with it ----

    def _all(self, session: Session) -> List[Dict[str, Any]]:
        with session._lock:
            if session._items is None:
                found = sorted((dict(i) for i in self.items(session)),
                               key=lambda i: (i.get("path", ""), str(i.get("name", "")).lower(), i["id"]))
                session._index = {i["id"]: i for i in found}
                session._items = found
            return session._items

    def declaration(self) -> Dict[str, Any]:
        """This kind's entry of `assetSources` in plugin.json."""
        made: Dict[str, Any] = {"kind": self.kind, "title": self.title or self.kind, "service": self._service(),
                                "locations": list(self.locations)}
        if self.options:
            made["options"] = list(self.options)
        if self.conformance:
            made["conformance"] = self.conformance
        return made

    def _service(self) -> str:
        return self.service or "source-" + self.kind


def browse(items: List[Dict[str, Any]], path: str, query: Optional[str] = None,
           types: Optional[Iterable[str]] = None) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """The contract's `list` over a whole list of items: (items, folders) for the folder `path`. Folders come from
    the items' `path`s, each with the number of items below it; a query matches every word in the name, at any depth."""
    path = (path or "").strip("/")
    prefix = path + "/" if path else ""
    wanted = set(types) if types else None
    words = (query or "").lower().split()
    below = [i for i in items if i.get("path", "") == path or i.get("path", "").startswith(prefix)]
    if words:
        return [i for i in below if (not wanted or i.get("type") in wanted)
                and all(w in str(i.get("name", "")).lower() for w in words)], []
    counts: Dict[str, int] = {}
    here = []
    for i in below:
        own = i.get("path", "")
        if own == path:
            if not wanted or i.get("type") in wanted:
                here.append(i)
        else:
            first = own[len(prefix):].split("/", 1)[0]
            counts[first] = counts.get(first, 0) + 1
    return here, [folder(prefix + name, name, count) for name, count in sorted(counts.items())]


def page(items: List[Any], cursor: Any, limit: Any) -> Tuple[List[Any], Optional[str]]:
    """One page of a stable list: the cursor is the number of items already given."""
    try:
        start = int(cursor or 0)
        size = int(limit or PAGE)
    except (TypeError, ValueError):
        raise BusError("bad-params", "cursor / limit: not a number") from None
    if start < 0 or size < 1:
        raise BusError("bad-params", "cursor / limit: out of range")
    return items[start:start + size], (str(start + size) if start + size < len(items) else None)


class _SourceService:
    """The bus service of one or more source kinds (every call carries `kind`)."""

    def __init__(self, name: str, jobs: Jobs) -> None:
        self.name, self.jobs = name, jobs
        self.kinds: Dict[str, Source] = {}
        self.sessions: Dict[str, Tuple[Source, Session]] = {}
        self.lock = threading.Lock()

    def methods(self) -> Dict[str, Callable[[Any], Any]]:
        def bound(method: Callable[[Dict[str, Any], Job], Any], missing: str = "not-found") -> Callable[[Any], Any]:
            def call(params: Any = None) -> Any:
                params = params if isinstance(params, dict) else {}
                return self.jobs.run(lambda job: method(params, job), missing=missing)
            return call
        return {"open": bound(self.open, "unavailable"), "list": bound(self.list), "describe": bound(self.describe),
                "thumbnail": bound(self.thumbnail), "fetch": bound(self.fetch), "close": bound(self.close),
                "poll": lambda params=None: self.jobs.poll(params), "cancel": lambda params=None: self.jobs.cancel(params)}

    def session(self, params: Dict[str, Any]) -> Tuple[Source, Session]:
        handle = _need(params, "handle")
        with self.lock:
            found = self.sessions.get(handle)
        if found is None:
            raise BusError("not-found", "unknown handle %r" % (handle,))
        return found

    def open(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        kind = params.get("kind")
        source = self.kinds.get(kind) if kind is not None else (next(iter(self.kinds.values())) if len(self.kinds) == 1 else None)
        if source is None:
            raise BusError("bad-params", "kind: %s offers %s, not %r" % (self.name, ", ".join(sorted(self.kinds)), kind))
        location = _need(params, "location")
        options = params.get("options") or {}
        if not isinstance(options, dict):
            raise BusError("bad-params", "options: an object is needed")
        cache = _need(params, "cache")
        if not os.path.isdir(cache):
            raise BusError("bad-params", "cache: must be an existing folder")
        session = Session("%s-%s" % (source.kind, uuid.uuid4().hex[:16]), source.kind, location, options, cache)
        session.job = job                           # for progress while a long open runs
        answered = source.open(session)
        session.job = None
        if isinstance(answered, dict):              # open may also answer the members as an object
            for key in ("title", "revision", "license", "counts"):
                if answered.get(key) is not None:
                    setattr(session, key, answered[key])
        job.check()
        with self.lock:
            self.sessions[session.handle] = (source, session)
        result = {"handle": session.handle,
                  "title": session.title or os.path.basename(location.rstrip("/")) or location,
                  "revision": None if session.revision is None else str(session.revision),
                  "license": session.license, "counts": session.counts}
        if result["counts"] is None and session._items is not None:
            by_type: Dict[str, int] = {}
            for one in session._items:
                by_type[one["type"]] = by_type.get(one["type"], 0) + 1
            result["counts"] = {"items": len(session._items), "byType": by_type}
        return {k: v for k, v in result.items() if v is not None}

    def list(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        source, session = self.session(params)
        path = params.get("path") or ""
        types = params.get("types") or None
        if not isinstance(path, str) or (types is not None and not isinstance(types, list)):
            raise BusError("bad-params", "path: a string, types: an array")
        items, folders = source.list(session, path.strip("/"), params.get("query") or None, types)
        items, following = page(list(items), params.get("cursor"), params.get("limit"))
        answer: Dict[str, Any] = {"items": items, "folders": list(folders)}
        if following is not None:
            answer["next"] = following
        return answer

    def describe(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        source, session = self.session(params)
        described = dict(source.describe(session, source.item(session, _need(params, "id"))))
        described.setdefault("dependsOn", [])
        return described

    def thumbnail(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        source, session = self.session(params)
        found = source.item(session, _need(params, "id"))
        into = _need(params, "into")
        if found.get("thumbnail") is False:
            return {"path": None}
        size = params.get("size")
        path = source.thumbnail(session, found, int(size) if isinstance(size, (int, float)) else 256, into)
        if not path:
            return {"path": None}
        full = os.path.join(into, os.fspath(path))
        _inside(into, full, "thumbnail")
        return {"path": full}

    def fetch(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        source, session = self.session(params)
        ids = _need(params, "ids", list, empty=True)
        into = _need(params, "into")
        items = [source.item(session, id) for id in ids]       # an unknown id fails before anything is written
        os.makedirs(into, exist_ok=True)
        files = []
        for entry in source.fetch(session, items, into, job) or []:
            relative = _inside(into, os.fspath(entry["path"]), "fetch")
            job.wrote(os.path.join(into, relative))
            files.append({"id": entry["id"], "path": relative, "format": entry.get("format") or format_of(relative),
                          "role": entry.get("role") or "main"})
        return {"files": files}

    def close(self, params: Dict[str, Any], job: Job) -> Dict[str, Any]:
        with self.lock:
            found = self.sessions.pop(params.get("handle"), None)
        if found is not None:
            found[0].close(found[1])
        return {}


# ---- importers ----

class Dep:
    """What one dependency of the imported item became: `dep.asset("texture")` is the project-relative path of its
    imported file, `dep.raw()` its fetched raw file (absolute, in the cache)."""

    def __init__(self, data: Dict[str, Any]) -> None:
        self.data = data
        self.id, self.name, self.type = data.get("id"), data.get("name"), data.get("type")
        self.assets: List[Dict[str, Any]] = data.get("assets") or []
        self.raws: List[Dict[str, Any]] = data.get("raw") or []

    def asset(self, type: Optional[str] = None) -> Optional[str]:
        for one in self.assets:
            if type is None or one.get("type") == type:
                return one.get("path")
        return None

    def raw(self, role: str = "main", format: Optional[str] = None) -> Optional[str]:
        for one in self.raws:
            if (one.get("role") or "main") == role and (format is None or one.get("format") == format):
                return one.get("path")
        return None


class ImportJob(Job):
    """What `import_file` is given: the contract's params as attributes, and helpers that build the answer."""

    def __init__(self, params: Dict[str, Any]) -> None:
        super().__init__()
        self.params = params
        self.importer: str = params.get("importer") or ""
        self.file: str = params["file"]                      # the raw file (read-only: it lives in the cache)
        self.format: str = (params.get("format") or format_of(self.file)).lower()
        self.into: str = params["into"]                      # write the engine files here
        self.target: str = (params.get("target") or "").strip("/")       # the project folder `into` stands for
        self.options: Dict[str, Any] = params.get("options") or {}
        self.item: Dict[str, Any] = params.get("item") or {}
        self.source: Dict[str, Any] = params.get("source") or {}
        self.siblings: List[Dict[str, Any]] = params.get("siblings") or []   # the item's other raw files (sidecars)
        self.deps: List[Dep] = [Dep(d) for d in params.get("deps") or []]
        self.name: str = self.item.get("name") or os.path.splitext(os.path.basename(self.file))[0]
        self.assets: List[Dict[str, Any]] = []
        self.warnings: List[str] = []

    def option(self, name: str, default: Any = None) -> Any:
        value = self.options.get(name)
        return default if value is None else value

    def path(self, name: str, type: Optional[str] = None, main: bool = False) -> str:
        """The absolute path of a file to write: `path(".png")` is `<into>/<item name>.png` (every produced file is
        named after the item), `path("textures/a.png")` a name of your own. It is removed if the job is cancelled;
        with `type` it is also named in the answer (`main=True`: the asset that stands for the item)."""
        relative = self.name + name if name.startswith(".") else name
        full = os.path.join(self.into, relative)
        _inside(self.into, full, "import")
        os.makedirs(os.path.dirname(full), exist_ok=True)
        self.wrote(full)
        if type is not None:
            self.asset(relative, type, main)
        return full

    def write(self, name: str, data: Any, type: Optional[str] = None, main: bool = False) -> str:
        """Write bytes or text as `path(name)`; `type` defaults to the usual one for the extension."""
        full = self.path(name, type or type_of(format_of("x" + name)), main)
        if isinstance(data, str):
            data = data.encode("utf-8")
        with open(full, "wb") as file:
            file.write(data)
        return full

    def asset(self, path: str, type: str, main: bool = False) -> None:
        """Name a produced file (absolute, or relative to `into`) in the answer."""
        entry: Dict[str, Any] = {"path": _inside(self.into, path, "import"), "type": type}
        if main:
            entry["main"] = True
        self.assets = [a for a in self.assets if a["path"] != entry["path"]] + [entry]

    def warn(self, text: Any) -> None:
        self.warnings.append(str(text))

    def target_path(self, relative: str) -> str:
        """How a produced file names another one: project-relative (`<target>/wood.png`)."""
        return (self.target + "/" + relative.lstrip("/")) if self.target else relative.lstrip("/")

    def sibling(self, format: Optional[str] = None, role: Optional[str] = None) -> Optional[str]:
        for one in self.siblings:
            if (format is None or one.get("format") == format) and (role is None or one.get("role") == role):
                return one.get("path")
        return None

    def dep(self, id: Optional[str] = None, name: Optional[str] = None, type: Optional[str] = None) -> Optional[Dep]:
        """The dependency with this item id (or name, or type), or None."""
        for one in self.deps:
            if (id is None or one.id == id) and (type is None or one.type == type) \
                    and (name is None or str(one.name).lower() == name.lower()):
                return one
        return None


class Importer:
    """An importer: one foreign format into engine files. Subclass, set `id`, `formats` and `produces`, write
    `import_file(job)` (see `ImportJob`) and, where the extension does not say enough, `probe(file, format)`."""

    id: str = ""
    title: str = ""
    formats: List[str] = []
    produces: str = "other"
    version: str = "1"                          # change it and assets imported with the old one are offered again
    priority: int = 0
    service: Optional[str] = None               # default: "import-<id>"; several importers may share one service
    conformance: Optional[Dict[str, Any]] = None    # {"files": {"<format>": "<relative to the plugin folder>"}}

    def probe(self, file: str, format: str) -> Any:
        """Cheap: look at the header, do not convert. Return True / False, `(False, "reason")`, or the contract's
        object `{"ok", "type"?, "details"?, "reason"?}`."""
        return True

    def import_file(self, job: ImportJob) -> Any:
        raise NotImplementedError("%s: write import_file(job)" % type(self).__name__)

    def declaration(self) -> Dict[str, Any]:
        """This importer's entry of `importers` in plugin.json."""
        made: Dict[str, Any] = {"id": self.id, "title": self.title or self.id, "service": self._service(),
                                "version": str(self.version), "formats": list(self.formats), "produces": self.produces,
                                "priority": self.priority}
        if self.conformance:
            made["conformance"] = self.conformance
        return made

    def _service(self) -> str:
        return self.service or "import-" + self.id


class _ImporterService:
    def __init__(self, name: str, jobs: Jobs) -> None:
        self.name, self.jobs = name, jobs
        self.importers: Dict[str, Importer] = {}

    def methods(self) -> Dict[str, Callable[[Any], Any]]:
        return {"probe": lambda params=None: self.probe(params if isinstance(params, dict) else {}),
                "import": lambda params=None: self.run(params if isinstance(params, dict) else {}),
                "poll": lambda params=None: self.jobs.poll(params), "cancel": lambda params=None: self.jobs.cancel(params)}

    def pick(self, params: Dict[str, Any]) -> Importer:
        id = params.get("importer")
        found = self.importers.get(id) if id is not None else (next(iter(self.importers.values())) if len(self.importers) == 1 else None)
        if found is None:
            raise BusError("bad-params", "importer: %s offers %s, not %r" % (self.name, ", ".join(sorted(self.importers)), id))
        return found

    def probe(self, params: Dict[str, Any]) -> Dict[str, Any]:
        importer = self.pick(params)
        file = _need(params, "file")
        if not os.path.isfile(file):
            return {"ok": False, "reason": "no such file: %s" % file}
        try:
            answer = importer.probe(file, (params.get("format") or format_of(file)).lower())
        except BusError:
            raise
        except Exception as error:                  # a file the importer cannot read is a "no", not a failure
            return {"ok": False, "reason": str(error) or type(error).__name__}
        if isinstance(answer, dict):
            return answer
        if isinstance(answer, tuple):
            return {"ok": bool(answer[0]), "reason": str(answer[1])} if not answer[0] else {"ok": True, "type": importer.produces, "details": answer[1]}
        return {"ok": True, "type": importer.produces} if answer else {"ok": False, "reason": "not a file this importer reads"}

    def run(self, params: Dict[str, Any]) -> Any:
        importer = self.pick(params)
        file, into = _need(params, "file"), _need(params, "into")
        if not os.path.isfile(file):
            raise BusError("not-found", "no such file: %s" % file)
        os.makedirs(into, exist_ok=True)
        job = ImportJob(params)

        def work(_: Job) -> Dict[str, Any]:
            answered = importer.import_file(job)
            if isinstance(answered, dict) and "assets" in answered:
                for one in answered["assets"]:
                    job.asset(one["path"], one["type"], bool(one.get("main")))
                job.warnings += [str(w) for w in answered.get("warnings") or []]
            if not job.assets:
                raise BusError("plugin-error", "importer %s produced no asset" % importer.id)
            if not any(a.get("main") for a in job.assets):
                job.assets[0]["main"] = True
            return {"assets": job.assets, "warnings": job.warnings}

        return self.jobs.run(work, job=job)


# ---- registering on a plugin, and plugin.json ----

def _instance(target: Any, base: type) -> Any:
    made = target() if isinstance(target, type) else target
    if not isinstance(made, base):
        raise TypeError("expected %s (an instance or a subclass), got %r" % (base.__name__, target))
    return made


def _shared(plugin: Any) -> Dict[str, Any]:
    shared = getattr(plugin, "_assets", None)
    if shared is None:
        shared = plugin._assets = {"jobs": Jobs(), "sources": {}, "importers": {}}
    return shared


def _register_source(plugin: Any, target: Any) -> Any:
    source = _instance(target, Source)
    if not source.kind:
        raise ValueError("%s: set `kind`" % type(source).__name__)
    shared = _shared(plugin)
    service = shared["sources"].get(source._service())
    if service is None:
        service = shared["sources"][source._service()] = _SourceService(source._service(), shared["jobs"])
        plugin.service(service.name, service.methods())
    service.kinds[source.kind] = source
    _check(plugin)
    return target


def _register_importer(plugin: Any, target: Any) -> Any:
    importer = _instance(target, Importer)
    if not importer.id or not importer.formats:
        raise ValueError("%s: set `id` and `formats`" % type(importer).__name__)
    shared = _shared(plugin)
    service = shared["importers"].get(importer._service())
    if service is None:
        service = shared["importers"][importer._service()] = _ImporterService(importer._service(), shared["jobs"])
        plugin.service(service.name, service.methods())
    service.importers[importer.id] = importer
    _check(plugin)
    return target


def declarations(plugin: Any) -> Dict[str, List[Dict[str, Any]]]:
    """What plugin.json must hold for the sources and importers registered on this plugin: its `provides` entries
    (services with their methods), `assetSources` and `importers`."""
    shared = _shared(plugin)
    provides, sources, importers = [], [], []
    for name, service in shared["sources"].items():
        provides.append({"service": name, "methods": list(SOURCE_METHODS)})
        sources += [s.declaration() for s in service.kinds.values()]
    for name, service in shared["importers"].items():
        provides.append({"service": name, "methods": list(IMPORTER_METHODS)})
        importers += [i.declaration() for i in service.importers.values()]
    return {"provides": provides, "assetSources": sources, "importers": importers}


def missing(plugin: Any, manifest: Optional[Dict[str, Any]] = None) -> List[str]:
    """What plugin.json lacks or says differently from the code, one line each (empty = it matches)."""
    manifest = plugin.manifest if manifest is None else manifest
    wanted, problems = declarations(plugin), []
    provided = {p.get("service"): set(p.get("methods") or []) for p in manifest.get("provides") or [] if isinstance(p, dict)}
    for entry in wanted["provides"]:
        lacking = [m for m in entry["methods"] if m not in provided.get(entry["service"], set())]
        if entry["service"] not in provided:
            problems.append('"provides" needs %s' % json.dumps(entry))
        elif lacking:
            problems.append('"provides": service %s needs the methods %s' % (entry["service"], ", ".join(lacking)))
    declared = {s.get("kind"): s for s in manifest.get("assetSources") or [] if isinstance(s, dict)}
    for entry in wanted["assetSources"]:
        have = declared.get(entry["kind"])
        if have is None:
            problems.append('"assetSources" needs %s' % json.dumps(entry))
        elif have.get("service") != entry["service"]:
            problems.append('"assetSources": kind %s must name the service %s' % (entry["kind"], entry["service"]))
    declared = {i.get("id"): i for i in manifest.get("importers") or [] if isinstance(i, dict)}
    for entry in wanted["importers"]:
        have = declared.get(entry["id"])
        if have is None:
            problems.append('"importers" needs %s' % json.dumps(entry))
            continue
        for key in ("service", "version", "formats", "produces"):
            if have.get(key, entry[key] if key == "version" else None) != entry[key] and \
                    not (key == "formats" and sorted(have.get(key) or []) == sorted(entry[key])):
                problems.append('"importers": %s must say "%s": %s' % (entry["id"], key, json.dumps(entry[key])))
    return problems


def _check(plugin: Any) -> None:
    """Called after every registration; the report is printed once per load, when the last one registered. The host
    prints it to the editor's console (stderr)."""
    if not plugin.manifest:
        return
    plugin._assets["problems"] = missing(plugin)


def report(plugin: Any) -> None:
    """Print what plugin.json lacks for the registered sources and importers (the host calls this after a load)."""
    shared = getattr(plugin, "_assets", None)
    for line in (shared or {}).get("problems") or []:
        sys.stderr.write("[agpu] plugin %s: plugin.json %s\n" % (plugin.id, line))


def merge(manifest: Dict[str, Any], wanted: Dict[str, List[Dict[str, Any]]]) -> Dict[str, Any]:
    """plugin.json with the declarations put in: entries of the same service / kind / id are replaced (their
    `conformance`, `options` and `title` are kept where the code says nothing), others stay."""
    out = dict(manifest)
    for key, name in (("provides", "service"), ("assetSources", "kind"), ("importers", "id")):
        existing = [e for e in out.get(key) or [] if isinstance(e, dict)]
        for entry in wanted[key]:
            old = next((e for e in existing if e.get(name) == entry[name]), None)
            if old is None:
                existing.append(entry)
                continue
            fresh = dict(old, **entry)
            if key == "provides":
                fresh["methods"] = list(old.get("methods") or []) + [m for m in entry["methods"] if m not in (old.get("methods") or [])]
            existing[existing.index(old)] = fresh
        if existing:
            out[key] = existing
    return out


def _main(argv: List[str]) -> int:
    """`python3 -m agpu manifest <plugin folder> [--write]`"""
    import agpu
    folders = [a for a in argv if not a.startswith("--")]
    if len(folders) != 1:
        sys.stderr.write("usage: python3 -m agpu manifest <plugin folder> [--write]\n")
        return 2
    folder_path = os.path.abspath(folders[0])
    manifest_path = os.path.join(folder_path, "plugin.json")
    with open(manifest_path, encoding="utf-8") as file:
        manifest = json.load(file)
    entry = os.path.join(folder_path, manifest.get("entry") or "main.py")
    sys.path.insert(0, folder_path)
    agpu._loading = {"id": manifest.get("id"), "manifest": manifest, "dir": folder_path}
    agpu._created = None
    scope: Dict[str, Any] = {"__name__": "agpu_plugin_manifest", "__file__": entry}
    with open(entry, encoding="utf-8") as file:
        exec(compile(file.read(), entry, "exec"), scope)
    plugin = agpu._created
    agpu._loading = None
    if plugin is None:
        sys.stderr.write("%s does not create a plugin\n" % entry)
        return 1
    wanted = declarations(plugin)
    if "--write" in argv:
        merged = merge(manifest, wanted)
        temporary = manifest_path + ".tmp"
        with open(temporary, "w", encoding="utf-8") as file:
            json.dump(merged, file, indent=2)
            file.write("\n")
        os.replace(temporary, manifest_path)
        print("wrote %s" % manifest_path)
        return 0
    print(json.dumps(wanted, indent=2))
    problems = missing(plugin, manifest)
    for line in problems:
        sys.stderr.write("plugin.json %s\n" % line)
    return 1 if problems else 0

