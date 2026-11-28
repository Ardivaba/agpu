"""The plugin object, its state and the editor client. No I/O here: the host binds a transport to each plugin."""
import inspect
import threading
from typing import Any, Callable, Dict, List, Optional

from . import ui

SDK_VERSION = "0.1.0"


class BusError(Exception):
    """An error answer from the editor or from another plugin. `code` is one of the protocol's error codes:
    unknown-method, bad-params, not-found, denied, plugin-error, timeout, unavailable."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__("%s: %s" % (code, message) if message else code)
        self.code = code
        self.message = message


def _invoke(fn: Callable[..., Any], *args: Any) -> Any:
    """Call fn with as many of args as it takes: handlers may ignore the value they are offered."""
    try:
        parameters = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return fn(*args)
    if any(p.kind == p.VAR_POSITIONAL for p in parameters):
        return fn(*args)
    count = sum(1 for p in parameters if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD))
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


class _Scene:
    """Needs the `scene.read` capability (`scene.write` for `set`) in plugin.json."""

    def __init__(self, editor: "Editor") -> None:
        self._editor = editor

    def entities(self) -> List[Dict[str, Any]]:
        """`[{"id", "name", "components": ["Spinner", ...]}, ...]`"""
        return self._editor.request("scene.entities")["entities"]

    def get(self, entity: Any) -> Dict[str, Any]:
        """`{"id", "name", "position": [x, y, z], "components": {"Spinner": {"Speed": 120}}}`"""
        return self._editor.request("scene.get", entity=entity)

    def set(self, entity: Any, name: Optional[str] = None, position: Optional[List[float]] = None,
            component: Optional[str] = None, field: Optional[str] = None, value: Any = None) -> None:
        """One undoable step: rename, move, or set one field of one component."""
        params = {"entity": entity, "name": name, "position": position, "component": component, "field": field}
        params = {k: v for k, v in params.items() if v is not None}
        if field is not None:
            params["value"] = value
        self._editor.request("scene.set", **params)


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

    def run(self, command: str) -> None:
        self._editor.request("commands.run", command=command)


class Editor:
    """The plugin's side of the bus: `plugin.editor`. Calls wait for the answer; the host keeps serving meanwhile."""

    def __init__(self, plugin: "Plugin") -> None:
        self._plugin = plugin
        self.log = _Log(self)
        self.scene = _Scene(self)
        self.selection = _Selection(self)
        self.commands = _Commands(self)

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

    def __init__(self, id: str, manifest: Optional[Dict[str, Any]] = None, dir: Optional[str] = None) -> None:
        self.id = id
        self.manifest: Dict[str, Any] = manifest or {}
        self.dir = dir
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
    for child in tree.get("children", ()) if isinstance(tree, dict) else ():
        _collect(child, into)
