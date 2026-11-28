# The Python extension host

One process for every Python plugin of a project. Python 3.9+, standard library only.

| file | what |
|---|---|
| `host.py` | the host: `python3 host.py`, bus protocol v0 on stdin/stdout, logs on stderr |
| `deps.py` | `sync <Editor/python>` makes `.venv` there from every plugin's `requirements.lock`; `lock <plugin>` writes one from `pyproject.toml` |
| `demo/hello-python/` | the contract's demo plugin; uses `humanize` 4.9.0 from PyPI |
| `tests/driver.py` | a stand-in editor that checks a host end to end (also drives the Node and Lua hosts) |
| `tests/probe-python/` | a plugin for the driver: throws, computes for 1.5 s, calls its neighbour's service |
| `agpu_host.py` | the earlier spike host (Unix socket, one plugin). Not used by the bus; kept for `plugins/pytools` |

The SDK is `../../sdk/python` (`import agpu`); the host puts it on the path (`AGPU_PYTHON_SDK` overrides).

## How it works

- The main thread only reads. It answers `host.ping` and `host.shutdown` itself, hands answers to whoever waits
  for them and starts a thread per request.
- Each plugin has a turn (a first-come lock): its calls run one at a time, in arrival order. A plugin that waits
  for the editor gives its turn away, so a call back into it, or into another plugin of this host, runs meanwhile.
- Framing is `read_message` / `write_message` at the top of `host.py`. The real stdout is kept for messages; file
  descriptor 1 is pointed at stderr, so `print` and C libraries cannot corrupt the protocol.
- A plugin that raises answers `plugin-error` with the text (traceback in the log). The host goes on.
- `plugin.reload` compiles the entry file first (a syntax error touches nothing), drops the plugin's own modules
  from `sys.modules`, runs the entry as a fresh module and swaps the plugin object only on success.
- Packages: site-packages of `<plugin>/.venv`, `<folder holding the plugins>/.venv` and
  `$AGPU_PROJECT/Editor/python/.venv` are added with `site.addsitedir` at init and at reload.
- Exits 0 on `host.shutdown` and when stdin closes.

## Run and test

```
python3 hosts/python/deps.py sync hosts/python/demo                 # once: demo/.venv with humanize (under the build lock)
python3 hosts/python/tests/driver.py --eco python                   # 47 checks, timings; --verbose prints every message
target/debug/agpu-bus conformance hosts/python/demo/hello-python    # 15 checks from the bus
```

Measured here (28 Nov 2026, Python 3.9.12): driver 47/47, conformance 15/15. Start to init answered 65 ms; save
state + reload + restore + render 2 ms; ping while a plugin is in a busy loop 7 ms; ping round trip 30 us; a render
with two editor calls inside 0.8 ms (driver), 200 us (bus bench, 10 nodes).

## Not done

- Lazy imports of a plugin's own modules inside functions (after load) are not found: import them at the top.
- A plugin stuck in a C call that holds the GIL blocks the reader too; the editor's ping timeout restarts the host.
- No per-plugin virtual environments with conflicting versions: one environment per project.
