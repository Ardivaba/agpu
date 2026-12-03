#!/usr/bin/env python3
"""The Python extension host of the A&GPU editor: one process for every Python plugin of a project.

    python3 host.py            (started by the editor; bus protocol v0 on stdin/stdout, logs on stderr)

Standard library only, Python 3.9 or newer. How it works:

- The main thread only reads messages. It answers `host.ping` itself, hands answers to whoever waits for them and
  starts one thread per request, so a plugin that computes for a long time, or waits for the editor, never stops the
  host from reading.
- Each plugin has a turn (a first-come lock): its calls run one at a time, in the order they arrived. While a plugin
  waits for an answer from the editor it gives its turn away, so a call into the same plugin (or into another plugin
  of this host, routed back by the editor) runs meanwhile.
- A plugin is the file named by `entry` in its plugin.json. It is run as a fresh module on load and on
  `plugin.reload`; modules imported from the plugin's own folder are dropped and imported again with it. If the new
  code raises while loading, the old plugin object stays in place and keeps answering.
- Packages come from the virtual environment the editor made for this Editor/ folder (AGPU_PYTHON_ENV, in
  `~/.agpu/cache`), and from `<part>/.venv` when there is one. Their site-packages are added to this interpreter's path.
  `deps.py` beside this file creates and syncs that environment from the plugins' pinned requirements.
"""
import sys

if sys.version_info < (3, 9):
    sys.stderr.write("agpu python host: Python 3.9 or newer is needed, this is %s (%s)\n"
                     % (sys.version.split()[0], sys.executable))
    sys.exit(1)

import collections
import glob
import importlib
import json
import os
import platform
import site
import threading
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
PROTOCOL = 0
CALL_TIMEOUT = float(os.environ.get("AGPU_CALL_TIMEOUT", "30"))

sys.dont_write_bytecode = True      # a stale .pyc must never stand in for freshly edited plugin code

# ---- framing: the only two functions that know how messages travel (v0: one JSON object per line) ----

_wire_in = os.fdopen(os.dup(0), "rb")
_wire_out = os.fdopen(os.dup(1), "wb")
os.dup2(2, 1)                       # anything else that writes to stdout (print, C libraries) lands in the log
sys.stdout = sys.stderr
if os.name == "nt":
    # Windows: while the reader blocks in ReadFile on the pipe, a DLL that starts its own C runtime (numpy, OpenCV,
    # anything with a static CRT) calls GetFileType on the standard input handle, which waits for that read: the
    # import hangs for good. The wire has its own duplicate; the process's standard input becomes NUL.
    import ctypes
    import msvcrt
    _null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(_null, 0)
    os.close(_null)
    ctypes.windll.kernel32.SetStdHandle(-10, msvcrt.get_osfhandle(0))   # STD_INPUT_HANDLE
    sys.stdin = open(os.devnull)
_write_lock = threading.Lock()


def read_message():
    """The next message from the editor, or None when the editor is gone."""
    while True:
        line = _wire_in.readline()
        if not line:
            return None
        line = line.strip()
        if not line:
            continue
        try:
            return json.loads(line.decode("utf-8"))
        except ValueError as error:
            log("dropped a malformed message: %s" % error)


def write_message(message):
    data = json.dumps(message, ensure_ascii=False, separators=(",", ":"), default=_plain).encode("utf-8") + b"\n"
    with _write_lock:
        _wire_out.write(data)
        _wire_out.flush()


def _plain(value):
    """JSON for what plugins return besides dicts and lists."""
    if hasattr(value, "to_dict"):
        return value.to_dict()
    if isinstance(value, (set, frozenset, tuple)):
        return list(value)
    return str(value)


def log(text):
    sys.stderr.write("[python host] %s\n" % text)
    sys.stderr.flush()


# ---- the SDK: the copy that ships with this host, so host and SDK always match ----

sys.path.insert(0, os.environ.get("AGPU_PYTHON_SDK") or os.path.normpath(os.path.join(HERE, "..", "..", "sdk", "python")))
try:
    import agpu
except ImportError as error:
    log("cannot import the agpu SDK (expected in sdk/python beside hosts/, or set AGPU_PYTHON_SDK): %s" % error)
    sys.exit(1)

BusError = agpu.BusError


# ---- turns: one call at a time per plugin, in arrival order ----

class Turn:
    def __init__(self):
        self.mutex = threading.Lock()
        self.waiting = collections.deque()
        self.taken = False

    def ticket(self):
        """Queue up now (called in arrival order); `.wait()` on the result returns when it is this caller's turn."""
        event = threading.Event()
        with self.mutex:
            if self.taken:
                self.waiting.append(event)
            else:
                self.taken = True
                event.set()
        return event

    def release(self):
        with self.mutex:
            if self.waiting:
                self.waiting.popleft().set()
            else:
                self.taken = False


_current = threading.local()        # .turn: the turn this thread holds while it runs plugin code


# ---- requests to the editor ----

class Connection:
    def __init__(self):
        self.lock = threading.Lock()
        self.next_id = 0
        self.pending = {}

    def request(self, method, params, timeout=None):
        """Send a request and wait for its answer. The reader thread keeps running, and the calling plugin's turn is
        given away meanwhile, so the answer may well involve a call back into this host."""
        slot = [threading.Event(), None]
        with self.lock:
            self.next_id += 1
            id = self.next_id
            self.pending[id] = slot
        write_message({"id": id, "method": method, "params": params})
        turn = getattr(_current, "turn", None)
        if turn is not None:
            turn.release()
        try:
            answered = slot[0].wait(timeout or CALL_TIMEOUT)
        finally:
            with self.lock:
                self.pending.pop(id, None)
            if turn is not None:
                turn.ticket().wait()
        if not answered:
            raise BusError("timeout", "%s was not answered in %g s" % (method, timeout or CALL_TIMEOUT))
        message = slot[1]
        if message.get("error") is not None:
            error = message["error"] if isinstance(message["error"], dict) else {"message": str(message["error"])}
            raise BusError(str(error.get("code", "plugin-error")), str(error.get("message", "")))
        return message.get("result")

    def notify(self, method, params):
        write_message({"method": method, "params": params})

    def resolve(self, message):
        with self.lock:
            slot = self.pending.get(message.get("id"))
        if slot is None:
            log("an answer nobody waits for: id %r" % message.get("id"))
            return
        slot[1] = message
        slot[0].set()

    def fail_all(self):
        with self.lock:
            slots = list(self.pending.values())
        for slot in slots:
            slot[1] = {"error": {"code": "unavailable", "message": "the editor closed the connection"}}
            slot[0].set()


connection = Connection()


# ---- plugins ----

class Loaded:
    """One plugin of this host: where it lives, the SDK object its code made, the modules that belong to it."""

    def __init__(self, id, dir, manifest):
        self.id, self.dir, self.manifest = id, os.path.abspath(dir), manifest or {}
        self.plugin = None
        self.modules = {}
        self.turn = Turn()
        self.subscribed = set()


plugins = {}
_project = os.environ.get("AGPU_PROJECT")       # host.init says it too
_load_lock = threading.Lock()
_site_dirs = set()


def add_environments(dirs):
    """Put the site-packages of the virtual environments that belong to these plugins on the path."""
    wanted = "python%d.%d" % sys.version_info[:2]
    candidates = [os.environ["AGPU_PYTHON_ENV"]] if os.environ.get("AGPU_PYTHON_ENV") else []
    candidates += [os.path.join(dir, ".venv") for dir in dirs]
    for venv in candidates:
        # Windows venvs have Lib\site-packages (no version folder: a venv there belongs to the Python that made it)
        found = glob.glob(os.path.join(venv, "lib", "python*", "site-packages"))
        if os.name == "nt":
            found += [p for p in [os.path.join(venv, "Lib", "site-packages")] if os.path.isdir(p) and p not in found]
        for packages in found:
            if packages in _site_dirs:
                continue
            _site_dirs.add(packages)
            made_for = os.path.basename(os.path.dirname(packages))
            if os.name != "nt" and made_for != wanted:
                log("warning: %s was made for %s, the host runs %s: compiled packages may not load" % (venv, made_for, wanted))
            site.addsitedir(packages)
            log("packages from %s" % packages)


def _is_local(module, dir):
    """Whether a module was imported from the plugin's own folder (and not from an environment inside it)."""
    path = getattr(module, "__file__", None)
    if not path:
        return False
    path = os.path.abspath(path)
    if not path.startswith(dir + os.sep):
        return False
    inside = path[len(dir) + 1:].split(os.sep)
    return not any(part in (".venv", "site-packages", "node_modules") for part in inside)


def load(record):
    """Run the plugin's entry file as a fresh module and return (plugin object, its local modules). Raises if the code
    does. Nothing of the record changes here: the caller swaps on success."""
    entry = record.manifest.get("entry") or "main.py"
    path = os.path.join(record.dir, entry)
    with _load_lock:
        with open(path, "rb") as file:
            code = compile(file.read(), path, "exec")       # SyntaxError surfaces here, before anything is touched
        importlib.invalidate_caches()
        mine = {name: module for name, module in sys.modules.items() if _is_local(module, record.dir)}
        for name in mine:
            del sys.modules[name]                           # so the plugin's own modules are imported again
        # a library's plugin is "<library>/<id>": "a/b-c" and "a-b/c" must not share a module name
        name = "agpu_plugin_" + "".join(c if c.isalnum() else ("__" if c == "/" else "_") for c in record.id)
        module = type(sys)(name)
        module.__file__ = path
        previous = sys.modules.get(name)
        sys.modules[name] = module
        sys.path.insert(0, record.dir)
        agpu._loading = {"id": record.id, "manifest": record.manifest, "dir": record.dir, "project": _project}
        agpu._created = None
        try:
            exec(code, module.__dict__)
            plugin = agpu._created
            if plugin is None:
                found = [v for v in module.__dict__.values() if isinstance(v, agpu.Plugin)]
                if not found:
                    raise RuntimeError("%s does not create a plugin: start it with `plugin = agpu.plugin()`" % entry)
                plugin = found[0]
            plugin.id, plugin.manifest, plugin.dir = record.id, record.manifest, record.dir
            fresh = {n: m for n, m in sys.modules.items() if _is_local(m, record.dir)}
            fresh[name] = module
            return plugin, fresh
        except BaseException:
            if previous is not None:
                sys.modules[name] = previous
            else:
                sys.modules.pop(name, None)
            raise
        finally:
            agpu._loading = None
            agpu._created = None
            try:
                sys.path.remove(record.dir)
            except ValueError:
                pass
            # Plugin-local modules live with their plugin, not in sys.modules: two plugins may each have a utils.py.
            for n in [n for n, m in sys.modules.items() if n != name and _is_local(m, record.dir)]:
                del sys.modules[n]


class Transport:
    """What the SDK's editor client talks through."""

    def request(self, method, params):
        return connection.request(method, params)

    def notify(self, method, params):
        connection.notify(method, params)


transport = Transport()


def describe(error):
    if isinstance(error, SyntaxError):
        return "%s (%s, line %s)" % (error.msg, os.path.basename(error.filename or "?"), error.lineno)
    return "%s: %s" % (type(error).__name__, error)


def install(record):
    """Load the record's code and put it in service. Returns None or the error text; on an error the record is as before."""
    try:
        plugin, modules = load(record)
    except BaseException as error:
        if isinstance(error, (SystemExit, KeyboardInterrupt)):
            error = RuntimeError("the plugin tried to exit the host")
        log("plugin %s failed to load:\n%s" % (record.id, traceback.format_exc().rstrip()))
        return describe(error)
    plugin._bind(transport)
    record.plugin, record.modules = plugin, modules
    agpu.assets.report(plugin)          # what plugin.json lacks for the sources and importers the code registered
    return None


def subscribe(record):
    """Tell the editor which topics the plugin's code listens to (after a load or a reload)."""
    for topic in record.plugin._topics():
        if topic in record.subscribed:
            continue
        try:
            connection.request("bus.subscribe", {"plugin": record.id, "topic": topic})
            record.subscribed.add(topic)
        except BusError as error:
            log("plugin %s could not subscribe to %s: %s" % (record.id, topic, error))


# ---- the editor's requests ----

def host_init(params):
    if params.get("protocol", PROTOCOL) != PROTOCOL:
        raise BusError("bad-params", "this host speaks bus protocol %d, the editor asked for %r" % (PROTOCOL, params.get("protocol")))
    global _project
    _project = params.get("project") or _project
    listed = params.get("plugins") or []
    add_environments([os.path.abspath(p["dir"]) for p in listed])
    report = []
    for entry in listed:
        record = Loaded(entry["id"], entry["dir"], entry.get("manifest"))
        plugins[record.id] = record
        error = install(record)
        report.append({"id": record.id, "ok": True} if error is None else {"id": record.id, "ok": False, "error": error})
    return {"runtime": "python " + platform.python_version(), "sdk": agpu.__version__, "plugins": report}


def plugin_reload(record):
    add_environments([record.dir])
    error = install(record)
    if error is not None:
        return {"ok": False, "error": error}
    threading.Thread(target=subscribe, args=(record,), daemon=True).start()
    return {"ok": True}


def serve(message, record, ticket):
    """Run one request of the editor on its own thread and answer it."""
    id, method, params = message.get("id"), message["method"], message.get("params") or {}
    if ticket is not None:
        ticket.wait()
        _current.turn = record.turn
    try:
        try:
            if method == "host.init":
                result = host_init(params)
            elif record is None:
                raise BusError("unknown-method", method)
            elif method == "plugin.reload":
                result = plugin_reload(record)
            elif record.plugin is None:
                raise BusError("unavailable", "plugin %s did not load" % record.id)
            else:
                result = record.plugin._handle(method, params)
        finally:
            if ticket is not None:
                _current.turn = None
                record.turn.release()
        if id is not None:
            write_message({"id": id, "result": result})
        if method == "host.init":
            for loaded in list(plugins.values()):
                if loaded.plugin is not None:
                    subscribe(loaded)
    except BusError as error:
        if id is not None:
            write_message({"id": id, "error": {"code": error.code, "message": error.message}})
        else:
            log("%s: %s" % (method, error))
    except BaseException as error:      # the plugin threw: its problem, never the host's
        log("plugin %s raised in %s:\n%s" % (record.id if record else "?", method, traceback.format_exc().rstrip()))
        if id is not None:
            write_message({"id": id, "error": {"code": "plugin-error", "message": describe(error)}})


def main():
    while True:
        message = read_message()
        if message is None:             # the editor is gone
            connection.fail_all()
            os._exit(0)
        if not isinstance(message, dict):
            continue
        method = message.get("method")
        if method is None:
            connection.resolve(message)
            continue
        id = message.get("id")
        if method == "host.ping":
            write_message({"id": id, "result": {}})
            continue
        if method == "host.shutdown":
            write_message({"id": id, "result": {}})
            sys.stderr.flush()
            os._exit(0)                 # plugin threads may still be busy: do not wait for them
        record = ticket = None
        if method.startswith("plugin."):
            params = message.get("params") or {}
            record = plugins.get(params.get("plugin"))
            if record is None:
                if id is not None:
                    write_message({"id": id, "error": {"code": "not-found", "message": "no plugin %r in the python host" % params.get("plugin")}})
                continue
            ticket = record.turn.ticket()
        threading.Thread(target=serve, args=(message, record, ticket), daemon=True).start()


if __name__ == "__main__":
    main()
