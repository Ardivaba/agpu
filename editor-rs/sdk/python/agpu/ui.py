"""Builders for the editor's UI tree (bus protocol v0 vocabulary and its v0.1 additions).

Every builder returns a `Node` (a dict, ready for JSON). Two styles, freely mixed:

    ui.column(ui.text("Hello", style="title"), ui.button("inc", "Increment"), gap=8)

    with ui.column(gap=8) as root:          # nodes made inside the block become its children
        ui.text("Hello", style="title")
        ui.button("inc", "Increment")

Argument order is the same in every A&GPU SDK: the id first, then the main property.
Inline handlers (`on_click`, `on_change`, `on_select`, `on_submit`, `on_toggle`) receive the event's value if they take an argument.
"""
import builtins
import threading
from typing import Any, Callable, Iterable, Optional, Sequence, Union

__all__ = ["Node", "node", "column", "row", "scroll", "text", "button", "toggle", "field", "number", "slider",
           "dropdown", "list", "separator",
           "section", "badge", "vector", "color", "picker", "value", "spacer", "item", "option"]

Handler = Callable[..., Any]
Child = Union["Node", str, None, Iterable[Any]]

_local = threading.local()


def _stack() -> "builtins.list[Node]":
    stack = getattr(_local, "stack", None)
    if stack is None:
        stack = _local.stack = []
    return stack


class Node(dict):
    """One node of a UI tree: `{"t": type, ...props, "children": [...]}`. Usable as a `with` block."""

    __slots__ = ("_parent", "_handlers")

    def __init__(self, t: str, **props: Any) -> None:
        super().__init__(t=t)
        self._parent: Optional[Node] = None
        self._handlers: dict = {}
        for key, value in props.items():
            if value is None:
                continue
            if key.startswith("on_") and callable(value):
                self._handlers[key[3:]] = value
            else:
                self[key.rstrip("_")] = value
        stack = _stack()
        if stack:
            stack[-1]._adopt(self)

    def add(self, *children: Child) -> "Node":
        """Append children: nodes, strings (become text nodes), lists of those; None is skipped."""
        for child in children:
            if child is None:
                continue
            if isinstance(child, Node):
                self._adopt(child)
            elif isinstance(child, str):
                self._adopt(_detached("text", text=child))
            elif isinstance(child, dict):
                self.setdefault("children", []).append(child)
            else:
                self.add(*child)
        return self

    def _adopt(self, child: "Node") -> None:
        parent = child._parent
        if parent is not None:      # made inside a `with` block, then passed to a builder: it moves
            siblings = parent.get("children", [])
            for i, sibling in enumerate(siblings):
                if sibling is child:
                    del siblings[i]
                    break
        child._parent = self
        self.setdefault("children", []).append(child)

    def __enter__(self) -> "Node":
        self.setdefault("children", [])
        _stack().append(self)
        return self

    def __exit__(self, *exc: Any) -> None:
        _stack().pop()


def _detached(t: str, **props: Any) -> Node:
    stack = _stack()
    saved, stack[:] = stack[:], []
    try:
        return Node(t, **props)
    finally:
        stack[:] = saved


def _reset() -> None:
    """Forget open `with` blocks (the SDK calls this before each render, so one failed render cannot leak into the next)."""
    _stack()[:] = []


def node(t: str, *children: Child, **props: Any) -> Node:
    """A node of any type: for vocabulary newer than this SDK."""
    return Node(t, **props).add(*children)


def _container(t: str, children: Sequence[Child], props: dict) -> Node:
    n = Node(t, **props)
    n.setdefault("children", [])
    return n.add(*children)


def column(*children: Child, gap: Optional[float] = None, **props: Any) -> Node:
    return _container("column", children, dict(props, gap=gap))


def row(*children: Child, gap: Optional[float] = None, **props: Any) -> Node:
    return _container("row", children, dict(props, gap=gap))


def scroll(*children: Child, **props: Any) -> Node:
    return _container("scroll", children, props)


def _take(nodes: Any) -> "builtins.list[Any]":
    """Nodes for a property that holds nodes (a section's `header`): made inside a `with` block they were adopted by
    the open container, so they move out of it."""
    taken = []
    for n in nodes or ():
        if isinstance(n, str):
            n = _detached("text", text=n)
        parent = getattr(n, "_parent", None)
        if parent is not None:
            siblings = parent.get("children", [])
            for i, sibling in enumerate(siblings):
                if sibling is n:
                    del siblings[i]
                    break
            n._parent = None
        taken.append(n)
    return taken


def text(text: Any, style: Optional[str] = None, **props: Any) -> Node:
    """`style`: "title", "dim" or "mono"."""
    return Node("text", text=str(text), style=style, **props)


def button(id: str, text: Any, on_click: Optional[Handler] = None, style: Optional[str] = None, **props: Any) -> Node:
    """`style`: "ghost" or "danger"."""
    return Node("button", id=id, text=str(text), on_click=on_click, style=style, **props)


def toggle(id: str, text: Any, value: bool, on_change: Optional[Handler] = None, mixed: Optional[bool] = None,
           **props: Any) -> Node:
    return Node("toggle", id=id, text=str(text), value=bool(value), on_change=on_change, mixed=mixed, **props)


def field(id: str, value: Any = "", label: Optional[str] = None, on_change: Optional[Handler] = None,
          on_submit: Optional[Handler] = None, placeholder: Optional[str] = None, **props: Any) -> Node:
    return Node("field", id=id, label=label, value=str(value), on_change=on_change, on_submit=on_submit,
                placeholder=placeholder, **props)


def number(id: str, value: float, label: Optional[str] = None, min: Optional[float] = None,
           max: Optional[float] = None, step: Optional[float] = None, on_change: Optional[Handler] = None,
           slider: Optional[bool] = None, integer: Optional[bool] = None, mixed: Optional[bool] = None,
           **props: Any) -> Node:
    """The label is a scrub handle (drag sideways). `slider=True` with `min` and `max`: a box plus a track."""
    return Node("number", id=id, label=label, value=value, min=min, max=max, step=step, on_change=on_change,
                slider=slider, integer=integer, mixed=mixed, **props)


def slider(id: str, value: float, min: float, max: float, label: Optional[str] = None,
           on_change: Optional[Handler] = None, width: Optional[float] = None, **props: Any) -> Node:
    """`width` in points (v0.2): without it a slider inside a `row` gets no room."""
    return Node("slider", id=id, label=label, value=value, min=min, max=max, on_change=on_change, width=width, **props)


def dropdown(id: str, options: Iterable[Any], value: Any, label: Optional[str] = None,
             on_change: Optional[Handler] = None, **props: Any) -> Node:
    return Node("dropdown", id=id, label=label, options=[str(o) for o in options], value=str(value),
                on_change=on_change, **props)


def list(id: str, items: Iterable[Any], selected: Any = None, on_select: Optional[Handler] = None,
         multi: Optional[bool] = None, **props: Any) -> Node:
    """Items are strings or `ui.item(...)`. `selected`: an index or a list of indices. `multi=True`: Cmd-click and
    Shift-click send `select` with `{"index", "mode": "toggle" | "range"}` (a plain click still sends the index)."""
    return Node("list", id=id, items=[i if isinstance(i, dict) else str(i) for i in items], selected=selected,
                on_select=on_select, multi=multi, **props)


def item(text: Any, detail: Optional[str] = None, badge: Optional[str] = None, color: Optional[str] = None,
         badges: Optional[Iterable[Any]] = None, icon: Optional[str] = None, icon_color: Optional[str] = None) -> dict:
    """A `list` item with more than its text. `badges`: `ui.badge(...)` nodes or `{"text", "color"}`. `icon`: a glyph
    before the text (`"sound"`; `""` keeps the place empty), `icon_color` as a badge colour (default green)."""
    made = {"text": str(text), "detail": detail, "badge": badge, "color": color,
            "badges": [{k: v for k, v in b.items() if k in ("text", "color")} for b in badges] if badges else None,
            "icon": icon, "iconColor": icon_color}
    return {k: v for k, v in made.items() if v is not None}


def option(value: Any, text: Optional[str] = None, detail: Optional[str] = None, badge: Optional[str] = None,
           color: Optional[str] = None) -> dict:
    """A `picker` option: the `value` its `change` event carries, and what the row shows."""
    made = {"value": value, "text": str(value) if text is None else text, "detail": detail, "badge": badge, "color": color}
    return {k: v for k, v in made.items() if v is not None}


def separator(**props: Any) -> Node:
    return Node("separator", **props)


# ---- v0.1 vocabulary ----

def section(id: str, title: Any, *children: Child, open: Optional[bool] = None, header: Optional[Iterable[Any]] = None,
            on_toggle: Optional[Handler] = None, **props: Any) -> Node:
    """A collapsible section. `header`: nodes drawn at the right of the title row (badges, toggles, buttons, a
    picker). `open` is how it starts; the editor keeps the open state itself, `toggle` (bool) is for information."""
    return _container("section", children, dict(props, id=id, title=str(title), open=open,
                                                header=_take(header) if header else None, on_toggle=on_toggle))


def badge(text: Any, color: Optional[str] = None, **props: Any) -> Node:
    """`color`: green, blue, purple, red, yellow, orange, gray or `#rrggbb` (the editor: green = GPU, blue = CPU,
    purple = Mixed)."""
    return Node("badge", text=str(text), color=color, **props)


def vector(id: str, value: Iterable[float], label: Optional[str] = None, labels: Optional[Iterable[str]] = None,
           step: Optional[float] = None, min: Optional[float] = None, max: Optional[float] = None,
           mixed: Optional[Iterable[bool]] = None, on_change: Optional[Handler] = None, **props: Any) -> Node:
    """Two to four numbers in a row, each scrubbed by its label. `change` carries the whole array."""
    return Node("vector", id=id, label=label, value=builtins.list(value),
                labels=builtins.list(labels) if labels is not None else None, step=step, min=min, max=max,
                mixed=builtins.list(mixed) if mixed is not None else None, on_change=on_change, **props)


def color(id: str, value: Iterable[float], label: Optional[str] = None, on_change: Optional[Handler] = None,
          **props: Any) -> Node:
    """A colour swatch: `value` is `[r, g, b]` or `[r, g, b, a]`, 0..1. `change` carries an array of the same length."""
    return Node("color", id=id, label=label, value=builtins.list(value), on_change=on_change, **props)


def picker(id: str, text: Any, options: Iterable[Any], label: Optional[str] = None, search: Optional[bool] = None,
           placeholder: Optional[str] = None, wide: Optional[bool] = None, on_change: Optional[Handler] = None,
           **props: Any) -> Node:
    """A button that opens a searchable list. `text` is the caption (the current choice, or an action such as
    "Add component"); options are strings or `ui.option(...)`. `change` carries the option's value."""
    return Node("picker", id=id, label=label, text=str(text),
                options=[o if isinstance(o, dict) else str(o) for o in options], search=search,
                placeholder=placeholder, wide=wide, on_change=on_change, **props)


def value(label: Any, text: Any, style: Optional[str] = None, badge: Optional[str] = None, color: Optional[str] = None,
          **props: Any) -> Node:
    """A read-only labelled value in line with the editable rows. `style`: "live", "warn" or "dim"."""
    return Node("value", label=str(label), text=str(text), style=style, badge=badge, color=color, **props)


def image(path: Any, height: float = 240, id: Optional[str] = None, aspect: Optional[float] = None,
          on_click: Optional[Handler] = None, **props: Any) -> Node:
    """A picture from a file. With an `id` and its `aspect` (width / height) a click sends `{"x", "y"}`, 0..1 from its
    top left. Write a changed picture under a new name: the editor keeps what it has read."""
    return Node("image", path=str(path), height=height, id=id, aspect=aspect, on_click=on_click, **props)


def spacer(**props: Any) -> Node:
    """Takes the free room of a row."""
    return Node("spacer", **props)
