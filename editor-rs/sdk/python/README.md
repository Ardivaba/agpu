# agpu (Python): write A&GPU editor plugins in Python

The SDK a Python editor plugin imports. Python 3.9 or newer, standard library only. The editor's Python host
(`hosts/python/host.py`) loads every plugin of a project into one process and puts this package on the path, so a
plugin needs nothing installed to `import agpu`. To get completion and type checking in your own tools:
`pip install -e editor-rs/sdk/python` (distribution name `agpu-editor`, typed, `py.typed` included).

## A complete plugin

`<project>/Editor/python/notes/plugin.json`:

```json
{ "id": "notes", "name": "Notes", "version": "0.1.0", "entry": "main.py",
  "capabilities": ["scene.read"],
  "views":    [{ "id": "main", "title": "Notes", "dock": "left" }],
  "commands": [{ "id": "notes.clear", "title": "Notes: Clear" }],
  "provides": [{ "service": "notes", "methods": ["add"] }] }
```

`<project>/Editor/python/notes/main.py`:

```python
import agpu
from agpu import ui

plugin = agpu.plugin()                       # id, manifest and folder come from plugin.json
editor = plugin.editor
state = plugin.state(notes=[], draft="")     # saved before a hot reload, restored after it


@plugin.view("main")
def main():
    with ui.column(gap=6) as root:           # nodes made inside the block become its children
        ui.text("Notes", style="title")
        with ui.row(gap=6):
            ui.field("draft", state.draft, label="New note")
            ui.button("add", "Add")
        ui.list("notes", state.notes)
        ui.text("%d entities in the scene" % len(editor.scene.entities()), style="dim")
    return root


@plugin.on("draft")                          # events of the node with id "draft"; the value if you take an argument
def draft(value):
    state.draft = value


@plugin.on("add")
def add():
    state.notes = state.notes + [state.draft]
    state.draft = ""


@plugin.command("notes.clear")
def clear():
    state.notes = []                         # assigning to the state re-renders the views


@plugin.service("notes")                     # other plugins, in any language: call("notes", "add", {"text": "hi"})
class Notes:
    def add(self, text):
        state.notes = state.notes + [text]
        return {"count": len(state.notes)}


@plugin.subscribe("scene.changed")
def scene_changed():
    editor.invalidate("main")
```

## The surface (the same names in every A&GPU SDK)

| | |
|---|---|
| `agpu.plugin()` | the plugin object of this file |
| `plugin.state(count=0)` | the saved state: attributes; assigning one marks the views for a re-render. For anything else: `@plugin.save_state` (return any JSON value) and `@plugin.restore_state` |
| `@plugin.view(id)` | a function returning the view's tree |
| `@plugin.on(node_id, kind=None)` | an event handler; takes the value (bool, string, number, index) or nothing |
| `@plugin.command(id)` | a command |
| `@plugin.service(name)` | on a class (its public methods), a function, or `plugin.service(name, {"method": fn})`. A method written `def shout(text)` receives the members of the params object as keyword arguments; `def shout(params)` receives the object |
| `@plugin.subscribe(topic)` | `scene.changed`, `selection.changed`, or a plugin topic (contains a `/`) |
| `ui.column row scroll text button toggle field number slider dropdown list separator` | builders, id first, then the main property: `ui.button(id, text)`, `ui.field(id, value, label=)`, `ui.list(id, items, selected=)`, `ui.text(text, style=)`. Children as arguments or with a `with` block. Inline handlers: `on_click=`, `on_change=`, `on_select=`, `on_submit=`. `ui.node(t, **props)` for vocabulary newer than the SDK |
| `editor.log.info / warn / error(text)` | the editor's console (`print` goes to the host's log) |
| `editor.scene.entities()`, `.get(entity)`, `.set(entity, name=, position=, component=, field=, value=)` | needs `scene.read` / `scene.write` in plugin.json |
| `editor.selection.get()`, `.set([ids])` | |
| `editor.call(service, method, params)` | a service of another plugin; also `editor.call("echo-lua", "shout", text="hi")` |
| `editor.publish(topic, data)`, `editor.subscribe(topic, fn)`, `editor.invalidate(view)`, `editor.commands.run(id)` | |
| `agpu.BusError` | raised by every editor call that fails; `.code` (`not-found`, `denied`, `timeout`, ...) and `.message` |

Calls to the editor wait for the answer. The host runs each request on its own thread and one piece of a plugin's
code at a time; while your code waits for the editor, other calls into your plugin run (so a service of yours can
be called by the plugin you are calling). Do not call the editor at import time: register things, call later.

## Packages from PyPI

One virtual environment per project, `<project>/Editor/python/.venv`. A plugin states what it needs in its
`pyproject.toml` and pins it in `requirements.lock`:

```toml
[project]
name = "notes"
version = "0.1.0"
requires-python = ">=3.9"
dependencies = ["humanize==4.9.0"]
```

```
python3 editor-rs/hosts/python/deps.py lock <project>/Editor/python/notes     # resolve, write requirements.lock
python3 editor-rs/hosts/python/deps.py sync <project>/Editor/python           # install every plugin's lock
```

The host adds the environment's site-packages to its path when it starts (it looks for `.venv` in the plugin's
folder and in the folder that holds the plugins), so the plugin just imports what it pinned. After changing
dependencies: `lock`, `sync`, restart the host.

## Hot reload

The editor calls save state, reload, restore state. The host runs the entry file again as a fresh module, together
with the modules imported from the plugin's own folder. If the new code raises while loading (a syntax error, a
failing import) the old plugin keeps answering and the editor shows the error. Import the plugin's own modules at
the top of the file (they are private to the plugin: two plugins may each have a `utils.py`).
