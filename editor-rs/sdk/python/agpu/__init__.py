"""A&GPU editor plugins in Python.

    import agpu
    from agpu import ui

    plugin = agpu.plugin()
    state = plugin.state(count=0)

    @plugin.view("main")
    def main():
        return ui.column(ui.text("count: %d" % state.count), ui.button("inc", "Increment"))

    @plugin.on("inc")
    def inc():
        state.count += 1

The editor's Python host (`hosts/python/host.py`) loads the file named by `entry` in plugin.json. See README.md.
"""
from typing import Any, Dict, Optional

from . import ui
from ._plugin import SDK_VERSION as __version__
from ._plugin import BusError, Editor, Plugin, State

__all__ = ["plugin", "ui", "Plugin", "Editor", "State", "BusError", "__version__"]

_loading: Optional[Dict[str, Any]] = None       # set by the host while it runs a plugin's entry file
_created: Optional[Plugin] = None


def plugin(id: Optional[str] = None) -> Plugin:
    """The plugin this file defines. The id, manifest and folder come from plugin.json through the host."""
    global _created
    context = _loading or {}
    created = Plugin(id or context.get("id") or "detached", context.get("manifest"), context.get("dir"))
    if _loading is not None:
        _created = created
    return created
