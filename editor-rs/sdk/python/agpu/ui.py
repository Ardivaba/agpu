"""Builders for the editor's UI tree (bus protocol v0 vocabulary).

Every builder returns a `Node` (a dict, ready for JSON). Two styles, freely mixed:

    ui.column(ui.text("Hello", style="title"), ui.button("inc", "Increment"), gap=8)

    with ui.column(gap=8) as root:          # nodes made inside the block become its children
        ui.text("Hello", style="title")
        ui.button("inc", "Increment")

Argument order is the same in every A&GPU SDK: the id first, then the main property.
Inline handlers (`on_click`, `on_change`, `on_select`, `on_submit`) receive the event's value if they take an argument.
"""
import builtins
import threading
from typing import Any, Callable, Iterable, Optional, Sequence, Union

__all__ = ["Node", "node", "column", "row", "scroll", "text", "button", "toggle", "field", "number", "slider",
           "dropdown", "list", "separator"]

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


def text(text: Any, style: Optional[str] = None, **props: Any) -> Node:
    """`style`: "title", "dim" or "mono"."""
    return Node("text", text=str(text), style=style, **props)


def button(id: str, text: Any, on_click: Optional[Handler] = None, **props: Any) -> Node:
    return Node("button", id=id, text=str(text), on_click=on_click, **props)


def toggle(id: str, text: Any, value: bool, on_change: Optional[Handler] = None, **props: Any) -> Node:
    return Node("toggle", id=id, text=str(text), value=bool(value), on_change=on_change, **props)


def field(id: str, value: Any = "", label: Optional[str] = None, on_change: Optional[Handler] = None,
          on_submit: Optional[Handler] = None, **props: Any) -> Node:
    return Node("field", id=id, label=label, value=str(value), on_change=on_change, on_submit=on_submit, **props)


def number(id: str, value: float, label: Optional[str] = None, min: Optional[float] = None,
           max: Optional[float] = None, step: Optional[float] = None, on_change: Optional[Handler] = None,
           **props: Any) -> Node:
    return Node("number", id=id, label=label, value=value, min=min, max=max, step=step, on_change=on_change, **props)


def slider(id: str, value: float, min: float, max: float, label: Optional[str] = None,
           on_change: Optional[Handler] = None, **props: Any) -> Node:
    return Node("slider", id=id, label=label, value=value, min=min, max=max, on_change=on_change, **props)


def dropdown(id: str, options: Iterable[Any], value: Any, label: Optional[str] = None,
             on_change: Optional[Handler] = None, **props: Any) -> Node:
    return Node("dropdown", id=id, label=label, options=[str(o) for o in options], value=str(value),
                on_change=on_change, **props)


def list(id: str, items: Iterable[Any], selected: Optional[int] = None, on_select: Optional[Handler] = None,
         **props: Any) -> Node:
    return Node("list", id=id, items=[str(i) for i in items], selected=selected, on_select=on_select, **props)


def separator(**props: Any) -> Node:
    return Node("separator", **props)
