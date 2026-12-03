"""The plugin object, its state and the editor client. No I/O here: the host binds a transport to each plugin."""
import inspect
import os
import re
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from . import ui

SDK_VERSION = "0.2.0"

# The editor's own topics (`bus.subscribe`); plugin topics are anything containing a `/`.
SCENE_CHANGED = "scene.changed"             # {entity, plugin, what}
SELECTION_CHANGED = "selection.changed"     # {entities: [id]}
SCENE_DROP = "scene.drop"                   # {paths, entity?, name?, position?}: dropped on the Scene view
SCENE_SAVED = "scene.saved"                 # {path, plugin?}
ASSETS_CHANGED = "assets.changed"           # {changes: [{path, kind: "added" | "modified" | "removed"}], total}
ASSETS_PROGRESS = "assets/progress"         # {op, source, item?, stage, done, total, message?} (from the registry)


class BusError(Exception):
    """An error answer from the editor or from another plugin. `code` is one of the protocol's error codes:
    unknown-method, bad-params, not-found, denied, plugin-error, timeout, unavailable, cancelled."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__("%s: %s" % (code, message) if message else code)
        self.code = code
        self.message = message


def _invoke(fn: Callable[..., Any], *args: Any) -> Any:
    """Call fn with as many of args as it takes without a default: handlers may ignore the value they are offered."""
    try:
        parameters = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return fn(*args)
    if any(p.kind == p.VAR_POSITIONAL for p in parameters):
        return fn(*args)
    # parameters with a default are the handler's own (`lambda value, i=index: ...`), never filled from the event
    count = sum(1 for p in parameters if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD) and p.default is p.empty)
    return fn(*args[:count])


def _invoke_service(fn: Callable[..., Any], params: Any) -> Any:
    """A service method written as `def shout(text)` gets the params object's members as keyword arguments;
    one written as `def shout(params)` gets the object itself."""
    if isinstance(params, dict):
        try:
            parameters = list(inspect.signature(fn).parameters.values())
        except (TypeError, ValueError):
            return fn(params)
        if len(parameters) == 1 and parameters[0].name == "params":
            return fn(params)
        return fn(**params)
    if params is None:
        return _invoke(fn, None)
    return fn(params)


class State:
    """The plugin's saved state: attributes that survive a hot reload. Assigning one marks the plugin's views
    for a re-render."""

    def __init__(self, defaults: Dict[str, Any]) -> None:
        object.__setattr__(self, "_data", dict(defaults))
        object.__setattr__(self, "_dirty", False)

    def __getattr__(self, name: str) -> Any:
        try:
            return self._data[name]
        except KeyError:
            raise AttributeError(name) from None

    def __setattr__(self, name: str, value: Any) -> None:
        self._data[name] = value
        object.__setattr__(self, "_dirty", True)

    def __getitem__(self, name: str) -> Any:
        return self._data[name]

    def __setitem__(self, name: str, value: Any) -> None:
        setattr(self, name, value)

    def update(self, values: Dict[str, Any]) -> None:
        self._data.update(values)
        object.__setattr__(self, "_dirty", True)

    def to_dict(self) -> Dict[str, Any]:
        return dict(self._data)

    def __repr__(self) -> str:
        return "State(%r)" % (self._data,)


class _Log:
    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def info(self, *text: Any) -> None:
        self._write("info", text)

    def warn(self, *text: Any) -> None:
        self._write("warn", text)

    def error(self, *text: Any) -> None:
        self._write("error", text)

    def _write(self, level: str, parts: Any) -> None:
        self._editor.notify("log.write", level=level, text=" ".join(str(p) for p in parts))


def _component(params: Dict[str, Any], component: Any, ordinal: Optional[int]) -> Dict[str, Any]:
    """A component of an entity is addressed by its index in the entity's list (an int) or by its type (a string)
    plus `ordinal` (which instance of that type, 0 = the first)."""
    if isinstance(component, bool) or not isinstance(component, (int, str)):
        raise BusError("bad-params", "component: an index (int) or a type name (str), got %r" % (component,))
    if isinstance(component, int):
        params["index"] = component
    else:
        params["type"] = component
        if ordinal:
            params["ordinal"] = ordinal
    return params


class _Scene:
    """Needs the `scene.read` capability (`scene.write` for everything that edits) in plugin.json. Every edit is one
    undo step, applies to the running game and stays unsaved until `save()`."""

    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def entities(self) -> List[Dict[str, Any]]:
        """`[{"id", "name", "components": ["Spinner", ...]}, ...]`"""
        return self._editor.request("scene.entities")["entities"]

    def get(self, entity: Any) -> Dict[str, Any]:
        """`{"id", "name", "position", "rotation", "scale", "mesh", "material", "visible",
        "components": {"Spinner": {"Speed": 120}}, "list": [{"index", "type", "ordinal", "enabled", "values"}]}`"""
        return self._editor.request("scene.get", entity=entity)

    def set(self, entity: Any, name: Optional[str] = None, position: Optional[List[float]] = None,
            component: Optional[str] = None, field: Optional[str] = None, value: Any = None,
            ordinal: Optional[int] = None) -> None:
        """One undoable step: rename, move, or set one field of one component."""
        params = {"entity": entity, "name": name, "position": position, "component": component, "field": field,
                  "ordinal": ordinal}
        params = {k: v for k, v in params.items() if v is not None}
        if field is not None:
            params["value"] = value
        self._editor.request("scene.set", **params)

    def components(self, entity: Any) -> List[Dict[str, Any]]:
        """Every component of an entity, in order:
        `[{"index", "type", "ordinal", "enabled", "title", "runs": "GPU" | "CPU" | "Mixed" | "?", "values": {...}}]`"""
        return self._editor.request("scene.components", entity=entity)["components"]

    def component_types(self) -> List[Dict[str, Any]]:
        """Every component type of the project: `[{"type", "title", "category", "runs", "description", "file",
        "events", "fields": [{"name", "type", "kind", "default", "title", "min"?, "max"?, "step"?, ...}]}]`"""
        return self._editor.request("scene.componentTypes")["types"]

    def add_component(self, entity: Any, type: str, values: Optional[Dict[str, Any]] = None,
                      index: Optional[int] = None) -> int:
        """Returns the new component's index in the entity's list."""
        params: Dict[str, Any] = {"entity": entity, "type": type}
        if values:
            params["values"] = values
        if index is not None:
            params["index"] = index
        return self._editor.request("scene.addComponent", params)["index"]

    def remove_component(self, entity: Any, component: Any, ordinal: Optional[int] = None) -> None:
        """`component`: the index (int), or the type (str) with `ordinal`."""
        self._editor.request("scene.removeComponent", _component({"entity": entity}, component, ordinal))

    def set_component(self, entity: Any, component: Any, field: Any = None, value: Any = None,
                      ordinal: Optional[int] = None, values: Optional[Dict[str, Any]] = None) -> None:
        """`set_component(3, "Spinner", "Speed", 480)`, or several at once: `set_component(3, 0, values={...})`.
        The field `"enabled"` turns the component on / off."""
        params = _component({"entity": entity}, component, ordinal)
        if isinstance(field, dict) and values is None:
            field, values = None, field
        if values is not None:
            params["values"] = values
        if field is not None:
            params["field"], params["value"] = field, value
        self._editor.request("scene.setComponent", params)

    def move_component(self, entity: Any, index: int, to: int) -> None:
        self._editor.request("scene.moveComponent", entity=entity, index=index, to=to)

    def create_entity(self, name: Optional[str] = None, mesh: Optional[str] = None, material: Optional[str] = None,
                      position: Optional[List[float]] = None, rotation: Optional[List[float]] = None,
                      scale: Optional[List[float]] = None, components: Optional[List[Dict[str, Any]]] = None) -> Any:
        """Returns the new entity's id. `mesh`: a mesh of the scene or a primitive (box, sphere, capsule, cylinder,
        plane); `rotation`: a quaternion x, y, z, w; `components`: `[{"type": "Spinner", "Speed": 90}]`."""
        params = {"name": name, "mesh": mesh, "material": material, "position": position, "rotation": rotation,
                  "scale": scale, "components": components}
        return self._editor.request("scene.createEntity", {k: v for k, v in params.items() if v is not None})["id"]

    def replace_generated(self, by: str, entities: Optional[List[Dict[str, Any]]] = None, meshes: Optional[List[Dict[str, Any]]] = None,
                          materials: Optional[List[Dict[str, Any]]] = None, environment: Optional[Dict[str, Any]] = None,
                          camera: Optional[Dict[str, Any]] = None, positions: Optional[Dict[Any, List[float]]] = None,
                          label: Optional[str] = None, assign: Optional[Dict[Any, Dict[str, str]]] = None,
                          ensure: Optional[List[Dict[str, Any]]] = None) -> List[Any]:
        """Swap everything the tool `by` made before for what it made now, as one step of undo; nothing else is removed.
        `entities`, `meshes` and `materials` as a scene file writes them, `positions` moves other entities
        (`{player_id: [x, y, z]}`),
        `assign` gives them a mesh or material (`{id: {"material": "oak"}}`). `ensure` lists things the
        scene must have by name (a player): made when missing, otherwise only moved. A list left out stays as it is. Returns the new entities' ids."""
        params = {"by": by, "entities": entities, "meshes": meshes, "materials": materials, "environment": environment,
                  "camera": camera, "label": label,
                  "ensure": ensure,
                  "assign": {str(k): v for k, v in assign.items()} if assign else None,
                  "positions": {str(k): v for k, v in positions.items()} if positions else None}
        return self._editor.request("scene.replaceGenerated", {k: v for k, v in params.items() if v is not None})["ids"]

    def delete_entity(self, entity: Any) -> None:
        """One entity id, or a list of them."""
        if isinstance(entity, (list, tuple, set)):
            self._editor.request("scene.deleteEntity", entities=list(entity))
        else:
            self._editor.request("scene.deleteEntity", entity=entity)

    def duplicate_entity(self, entity: Any) -> Any:
        """Returns the copy's id."""
        return self._editor.request("scene.duplicateEntity", entity=entity)["id"]

    def save(self) -> Dict[str, Any]:
        """Write the scene file: `{"saved": bool, "path"?}` (`saved` is False when the file already says the same)."""
        return self._editor.request("scene.save")

    def is_dirty(self) -> Dict[str, Any]:
        """`{"dirty": bool, "unsavedEdits": n, "readOnly": bool}`"""
        return self._editor.request("scene.isDirty")


class _Assets:
    """The project's files as the asset browser sees them. Needs the `assets.read` capability in plugin.json."""

    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def list(self, type: Optional[str] = None, folder: Optional[str] = None, query: Optional[str] = None,
             limit: Optional[int] = None, hidden: Optional[bool] = None) -> Dict[str, Any]:
        """`{"assets": [{"path", "name", "type", "size", "modified", "usedBy", ...}], "total"}`. `type`: folder scene
        component model mesh material texture sound shader plugin font project text other."""
        params = {"type": type, "folder": folder, "query": query, "limit": limit, "hidden": hidden}
        return self._editor.request("assets.list", {k: v for k, v in params.items() if v is not None})

    def get(self, path: str) -> Dict[str, Any]:
        """One asset by its project-relative path, with `usedByList` and its details by type. `not-found` otherwise."""
        return self._editor.request("assets.get", path=path)


class _Selection:
    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def get(self) -> List[Any]:
        return self._editor.request("selection.get")["entities"]

    def set(self, entities: List[Any]) -> None:
        self._editor.request("selection.set", entities=list(entities))


class _Commands:
    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def run(self, command: str, *arguments: Any) -> None:
        """A plugin's command by its id, or one of the editor's own with its arguments after the id:
        `run("component.set", 2, "Spinner", "Speed", 480)` (the same as `run("component.set 2 Spinner Speed 480")`)."""
        self._editor.request("commands.run", command=" ".join([command] + [_argument(a) for a in arguments]))


def _argument(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (dict, list)):
        import json
        return json.dumps(value, separators=(",", ":"))
    return str(value)


class Editor:
    """The plugin's side of the bus: `plugin.editor`. Calls wait for the answer; the host keeps serving meanwhile."""

    def __init__(self, plugin: "Plugin") -> None:
        self._plugin = plugin
        self.log = _Log(self)
        self.scene = _Scene(self)
        self.selection = _Selection(self)
        self.commands = _Commands(self)
        self.assets = _Assets(self)

    def request(self, _method: str, _params: Optional[Dict[str, Any]] = None, **params: Any) -> Any:
        """Any editor method by name (for methods newer than this SDK). Raises BusError."""
        params = dict(_params or {}, **params)
        transport = self._plugin._transport
        if transport is None:
            raise BusError("unavailable", "the plugin is not connected to an editor")
        return transport.request(_method, dict(params, plugin=self._plugin.id))

    def notify(self, _method: str, _params: Optional[Dict[str, Any]] = None, **params: Any) -> None:
        transport = self._plugin._transport
        if transport is not None:
            transport.notify(_method, dict(_params or {}, plugin=self._plugin.id, **params))

    def call(self, service: str, method: str, params: Optional[Dict[str, Any]] = None, **more: Any) -> Any:
        """Call a service of another plugin, in any language (it must be listed in `uses` in plugin.json):
        `editor.call("echo-lua", "shout", text="hi")`."""
        return self.request("bus.call", {"service": service, "method": method, "params": dict(params or {}, **more)})

    def call_job(self, service: str, method: str, params: Optional[Dict[str, Any]] = None, job: Any = None,
                 timeout: float = 600.0) -> Any:
        """Call a method of another plugin that may answer `{"pending": true, "job"}` (an asset source's `fetch`,
        an importer's `import`) and wait for its result as the registry does: poll until it is done. With `job` (the
        job this code itself runs in) the other side's progress is passed on and a cancel is forwarded."""
        answer = self.call(service, method, params)
        if not (isinstance(answer, dict) and answer.get("pending") is True):
            return answer
        theirs, started, pause = answer.get("job"), time.monotonic(), 0.1
        while True:
            if job is not None and job.cancelled():
                try:
                    self.call(service, "cancel", {"job": theirs})
                except BusError:
                    pass
                raise BusError("cancelled", "the job was cancelled")
            if time.monotonic() - started > timeout:
                try:
                    self.call(service, "cancel", {"job": theirs})
                except BusError:
                    pass
                raise BusError("timeout", "%s.%s did not finish in %g s" % (service, method, timeout))
            time.sleep(pause)
            if time.monotonic() - started > 2:
                pause = 0.5
            polled = self.call(service, "poll", {"job": theirs})
            if polled.get("done"):
                return polled.get("result")
            progress = polled.get("progress")
            if job is not None and progress:
                job.progress(progress.get("done", 0), progress.get("total", 0), progress.get("message"))

    def publish(self, topic: str, data: Any = None) -> None:
        self.notify("bus.publish", topic=topic, data=data)

    def subscribe(self, topic: str, handler: Callable[..., Any]) -> None:
        self._plugin._subscriptions.setdefault(topic, []).append(handler)
        self.request("bus.subscribe", topic=topic)

    def invalidate(self, view: Optional[str] = None) -> None:
        """Ask the editor to render a view again (all of the plugin's views without an argument)."""
        for id in ([view] if view else list(self._plugin._views)):
            self.notify("ui.invalidate", view=id)


class Plugin:
    """One editor plugin. Create it with `agpu.plugin()` at the top of the entry file, then register things on it."""

    def __init__(self, id: str, manifest: Optional[Dict[str, Any]] = None, dir: Optional[str] = None,
                 project: Optional[str] = None) -> None:
        self.id = id                    # on the bus; a library's plugin is "<library>/<plugin.json id>"
        self.manifest: Dict[str, Any] = manifest or {}
        self.dir = dir
        self._project = project
        self.editor = Editor(self)
        self._transport: Any = None
        self._views: Dict[str, Callable[..., Any]] = {}
        self._inline: Dict[str, Dict[Any, Callable[..., Any]]] = {}      # view -> (node id, kind) -> handler
        self._handlers: Dict[Any, Callable[..., Any]] = {}               # (node id, kind or None) -> handler
        self._commands: Dict[str, Callable[..., Any]] = {}
        self._services: Dict[str, Dict[str, Callable[..., Any]]] = {}
        self._subscriptions: Dict[str, List[Callable[..., Any]]] = {}
        self._state: Optional[State] = None
        self._save: Optional[Callable[[], Any]] = None
        self._restore: Optional[Callable[[Any], None]] = None
        self._lock = threading.Lock()

    # ---- where the plugin lives ----

    @property
    def project(self) -> Optional[str]:
        """The open project's folder (absolute), or None outside an editor."""
        return self._project or os.environ.get("AGPU_PROJECT") or None

    @property
    def library(self) -> Optional[str]:
        """The library this plugin came with (its id on the bus is `<library>/<local id>`), or None for a plugin of
        the project itself."""
        return self.id.rsplit("/", 1)[0] if "/" in self.id else None

    @property
    def local_id(self) -> str:
        """The id as plugin.json says it, without the library."""
        return self.id.rsplit("/", 1)[-1]

    @property
    def cache_dir(self) -> str:
        """A folder of this plugin's own inside the project, `<project>/.sgpu/plugins/<plugin id>/` (made on first
        use, ignored by version control, safe to delete): for files too big for a message, downloads, indexes."""
        base = self.project or os.path.join(os.path.expanduser("~"), ".cache", "agpu", "detached")
        parts = [re.sub(r"[^A-Za-z0-9._-]", "_", part) or "_" for part in self.id.split("/")]
        path = os.path.join(base, ".sgpu", "plugins", *parts)
        os.makedirs(path, exist_ok=True)
        return path

    def project_path(self, *parts: str) -> str:
        """A project-relative path made absolute (an absolute one is returned as it is)."""
        path = os.path.join(*parts) if parts else ""
        if os.path.isabs(path) or not self.project:
            return path
        return os.path.join(self.project, path)

    # ---- what a plugin author registers ----

    def state(self, defaults: Optional[Dict[str, Any]] = None, **more: Any) -> State:
        """`state = plugin.state(count=0)`: saved before a hot reload and restored after it, automatically."""
        self._state = State(dict(defaults or {}, **more))
        return self._state

    def view(self, id: str, render: Optional[Callable[..., Any]] = None) -> Any:
        """`@plugin.view("main")` on a function that returns the view's tree (the views are listed in plugin.json)."""
        def register(fn: Callable[..., Any]) -> Callable[..., Any]:
            self._views[id] = fn
            return fn
        return register(render) if render else register

    def on(self, node_id: str, handler: Optional[Callable[..., Any]] = None, kind: Optional[str] = None) -> Any:
        """`@plugin.on("inc")`: handle the events of the node with that id (any kind, or only `kind`).
        The handler gets the event's value if it takes an argument."""
        def register(fn: Callable[..., Any]) -> Callable[..., Any]:
            self._handlers[(node_id, kind)] = fn
            return fn
        return register(handler) if handler else register

    def command(self, id: str, run: Optional[Callable[..., Any]] = None) -> Any:
        """`@plugin.command("my-plugin.reset")` (the commands are listed in plugin.json)."""
        def register(fn: Callable[..., Any]) -> Callable[..., Any]:
            self._commands[id] = fn
            return fn
        return register(run) if run else register

    def service(self, name: str, methods: Any = None) -> Any:
        """Provide a service to every plugin on the bus (list it in `provides` in plugin.json). Three forms:
        `plugin.service("echo", {"shout": fn})`, `@plugin.service("echo")` on a class (its public methods), or
        `@plugin.service("echo")` on a function (a method with the function's name)."""
        table = self._services.setdefault(name, {})

        def register(target: Any) -> Any:
            if isinstance(target, dict):
                table.update(target)
            elif inspect.isclass(target):
                instance = target()
                for key in dir(instance):
                    if not key.startswith("_") and callable(getattr(instance, key)):
                        table[key] = getattr(instance, key)
            elif callable(target):
                table[target.__name__] = target
            else:
                for key in dir(target):
                    if not key.startswith("_") and callable(getattr(target, key)):
                        table[key] = getattr(target, key)
            return target
        return register(methods) if methods is not None else register

    def subscribe(self, topic: str, handler: Optional[Callable[..., Any]] = None) -> Any:
        """`@plugin.subscribe("scene.changed")`: the handler gets the event's data if it takes an argument."""
        def register(fn: Callable[..., Any]) -> Callable[..., Any]:
            self._subscriptions.setdefault(topic, []).append(fn)
            return fn
        return register(handler) if handler else register

    def source(self, source: Any) -> Any:
        """Offer an asset source kind: an instance (or a subclass, also as a decorator) of `agpu.assets.Source`."""
        from . import assets
        return assets._register_source(self, source)

    def importer(self, importer: Any) -> Any:
        """Offer an importer: an instance (or a subclass, also as a decorator) of `agpu.assets.Importer`."""
        from . import assets
        return assets._register_importer(self, importer)

    def save_state(self, fn: Callable[[], Any]) -> Callable[[], Any]:
        """`@plugin.save_state`: return any JSON value to keep across a hot reload (instead of `plugin.state`)."""
        self._save = fn
        return fn

    def restore_state(self, fn: Callable[[Any], None]) -> Callable[[Any], None]:
        """`@plugin.restore_state`: receives what `save_state` returned."""
        self._restore = fn
        return fn

    # ---- what the host calls (protocol methods `plugin.*`) ----

    def _bind(self, transport: Any) -> None:
        self._transport = transport

    def _topics(self) -> List[str]:
        return list(self._subscriptions)

    def _handle(self, method: str, params: Dict[str, Any]) -> Any:
        if method == "plugin.render":
            return {"tree": self._render(params.get("view"))}
        if method == "plugin.saveState":
            return {"state": self._save() if self._save else (self._state.to_dict() if self._state else None)}
        if method == "plugin.restoreState":
            state = params.get("state")
            if self._restore:
                self._restore(state)
            elif self._state is not None and isinstance(state, dict):
                self._state.update(state)
            self._clean()
            return {}
        self._clean()
        skip = None
        if method == "plugin.event":
            skip = params.get("view")
            self._event(skip, params.get("id"), params.get("kind"), params.get("value"))
            result: Any = {}
        elif method == "plugin.command":
            run = self._commands.get(params.get("command"))
            if run is None:
                raise BusError("not-found", "plugin %s has no command %r" % (self.id, params.get("command")))
            _invoke(run)
            result = {}
        elif method == "plugin.call":
            service = self._services.get(params.get("service"))
            if service is None:
                raise BusError("not-found", "plugin %s does not provide %r" % (self.id, params.get("service")))
            fn = service.get(params.get("method"))
            if fn is None:
                raise BusError("unknown-method", "%s has no method %r" % (params.get("service"), params.get("method")))
            result = _invoke_service(fn, params.get("params"))
        elif method == "plugin.notify":
            for fn in list(self._subscriptions.get(params.get("topic"), [])):
                _invoke(fn, params.get("data"))
            result = None
        else:
            raise BusError("unknown-method", method)
        if self._state is not None and self._state._dirty:      # the state changed: draw the views again
            self._clean()
            for view in self._views:
                if view != skip:        # the editor renders the event's own view again by itself
                    self.editor.notify("ui.invalidate", view=view)
        return result

    def _clean(self) -> None:
        if self._state is not None:
            object.__setattr__(self._state, "_dirty", False)

    def _render(self, view: Any) -> Any:
        render = self._views.get(view)
        if render is None:
            raise BusError("not-found", "plugin %s has no view %r" % (self.id, view))
        ui._reset()
        try:
            tree = _invoke(render, self.editor)
        finally:
            ui._reset()
        if not isinstance(tree, dict):
            raise TypeError("view %r must return a ui node, got %s" % (view, type(tree).__name__))
        inline: Dict[Any, Callable[..., Any]] = {}
        _collect(tree, inline)
        self._inline[view] = inline
        return tree

    def _event(self, view: Any, node_id: Any, kind: Any, value: Any) -> None:
        if view in self._views and view not in self._inline:
            self._render(view)          # fresh code after a reload: learn the tree's inline handlers first
        fn = self._inline.get(view, {}).get((node_id, kind)) or self._handlers.get((node_id, kind)) \
            or self._handlers.get((node_id, None))
        if fn is not None:
            _invoke(fn, value)


def _collect(tree: Any, into: Dict[Any, Callable[..., Any]]) -> None:
    handlers = getattr(tree, "_handlers", None)
    if handlers and "id" in tree:
        for kind, fn in handlers.items():
            into[(tree["id"], kind)] = fn
    if isinstance(tree, dict):
        for key in ("header", "children"):          # a section's `header` holds nodes too
            for child in tree.get(key) or ():
                _collect(child, into)
