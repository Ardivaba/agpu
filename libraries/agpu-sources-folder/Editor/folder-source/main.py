"""folder-source: the bus side of the folder asset source.

Everything that knows about folders is in folder_source.py, which has no idea a bus exists (so it is tested as plain
functions). This file only offers it as the service `source-folder` and turns its errors into bus errors.
"""
import agpu

import folder_source

plugin = agpu.plugin()
sources = folder_source.FolderSources()


def bus(method):
    """A service method: the params object's members arrive as keyword arguments; a SourceError becomes a BusError."""
    def call(params=None):
        try:
            return method(**(params or {}))
        except folder_source.SourceError as error:
            raise agpu.BusError(error.code, str(error))
        except TypeError as error:                  # a missing or unknown member of the params object
            raise agpu.BusError("bad-params", str(error))
    return call


plugin.service("source-folder", {name: bus(getattr(sources, name))
                                 for name in ("open", "list", "describe", "thumbnail", "fetch", "close")})


@plugin.save_state
def save():
    return sources.save()           # open handles survive a hot reload of this plugin


@plugin.restore_state
def restore(state):
    sources.restore(state)
