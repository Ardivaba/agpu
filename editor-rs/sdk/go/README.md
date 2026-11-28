# agpu.dev/editor (Go)

Write an A&GPU editor plugin as an ordinary Go program. `main` builds a `Plugin` and calls `Run()`, which speaks bus
protocol v0 (`../../CONTRACT.md`) with the editor on stdin / stdout. One process per plugin (hosts.json mode
`per-plugin`). No dependencies outside the standard library. Owner: **compiled**.

```go
type Hello struct {
	Count int `json:"count"`
}

func main() {
	p := editor.New(&Hello{})
	p.View("main", func(cx *editor.Cx[Hello]) ui.Node {
		return ui.Column(ui.Text(fmt.Sprintf("count: %d", cx.State.Count)), ui.Button("inc", "+1"))
	})
	p.OnClick("inc", func(cx *editor.Cx[Hello], _ editor.Event) error { cx.State.Count++; return nil })
	p.Run()
}
```

The full demo is `../../hosts/go/demo/hello-go`.

## Surface (the names agreed in CONTRACT.md Status, in Go's casing)

| | |
|---|---|
| define | `editor.New(&state)`, `p.View(id, render)`, `p.On(id, f)` / `OnClick` / `OnChange` / `OnSelect` / `OnSubmit`, `p.OnEvent(f)` (fallback), `p.Command(id, f)`, `p.Service(name, method, f)` (raw JSON) and `editor.Handle(p, name, method, f)` (typed params and result), `p.Subscribe(topic, f)`, `p.Init(f)`, `p.SaveState(f)` / `p.RestoreState(f)` (overrides), `p.Run()` |
| UI (`agpu.dev/editor/ui`) | `ui.Column Row Scroll Text Button Toggle Field Number Slider Dropdown List Separator`, id first then the main prop; modifiers `.Gap .Label .Title .Dim .Mono .Style .Min .Max .Step .Selected .Add .Prop`; `ui.New(t)` for anything newer |
| editor (on `cx`, and on `cx.Background()` for your own goroutines) | `cx.Log.Info/Warn/Error`, `cx.Scene.Entities/Get/Set/Rename/SetPosition/SetField`, `cx.Selection.Get/Set`, `cx.Call(service, method, params, &out)`, `cx.Publish(topic, data)`, `cx.Subscribe(topic)`, `cx.Invalidate(view)`, `cx.Commands.Run(id)`, raw `cx.Request` / `cx.Notify` |
| errors | `*editor.BusError{Code, Message}`, `editor.Errorf(code, ...)`; any other error a handler returns is `plugin-error` |

## How it works

- One goroutine reads; `host.ping` and `host.shutdown` are answered on it. Every other message runs a handler on
  its own goroutine, **one handler at a time, in the order the messages arrived** (events sent back to back are
  applied in order); a handler gives its turn up only while it waits for the editor.
- **Calling the editor from a handler** blocks that goroutine until the answer arrives; the reader keeps serving, so
  a handler can call a service whose provider calls back into this plugin (tested).
- **State** is one value, `cx.State`. Handlers run one at a time: the SDK holds the state's lock while a handler
  runs and gives it up while the handler waits for the editor, so the state may have changed when the call returns.
- **Hot reload**: `plugin.saveState` = the state through `encoding/json` (exported fields; unexported fields are
  not kept); `plugin.restoreState` unmarshals into the new state. A saved state that no longer fits restores every
  field that does and logs a warning.
- **Panics** in a handler are recovered: the editor gets `plugin-error` with the panic's text, the stack goes to
  stderr, the process serves on.
- **stdout**: the SDK keeps the real stdout for the protocol and sets `os.Stdout = os.Stderr`, so `fmt.Println` in
  the plugin or a package lands in the editor's console. (C code writing to fd 1 through cgo would still reach the
  protocol; no demo does that.)
- **Shutdown**: `host.shutdown` is answered and the process exits 0 at once (1 ms measured); a closed stdin exits 0.
- Framing is two functions in `conn.go` (`writeMessage`, `readMessage`).

## A plugin's files

```
Editor/go/
  go.work                 where the SDK is, until it is published (below)
  <plugin>/plugin.json    "entry": "main.go"
  <plugin>/go.mod         require agpu.dev/editor v0.1.0 and the plugin's own modules
  <plugin>/go.sum         pins them
  <plugin>/main.go
  <plugin>/.bin/<id>      the built binary (ignored by the watcher and by git)
```

`Editor/go/go.work` (paths absolute, or relative to this file; one `use` line per plugin):

```
go 1.22

use ./hello-go

replace agpu.dev/editor => /abs/path/to/editor-rs/sdk/go
```

For `examples/editor-demo/Editor/go/` that path is `../../../../editor-rs/sdk/go`. It has to be a `replace`, not a
second `use`: with `use`, go 1.22 still tries to download `agpu.dev/editor@v0.1.0` to read its go.mod. The plugin's
go.mod then has no machine paths. `hosts/go/demo/go.work` is this file for the demo. Adding a module to a plugin:
`go get <module>@<version>` in the plugin folder; if go writes the checksums to `go.work.sum` instead of the
plugin's go.sum, move those lines into go.sum (that is how hello-go's go.sum was made).

hosts.json: build `go build -ldflags=-w -o {plugin}/.bin/{id} .` in the plugin folder, run `{plugin}/.bin/{id}`.
go replaces the binary file, so the old process keeps running through a rebuild.

## Build, test

```bash
L="lockf -k /Users/ardivaba/workspace/agpu/editor-rs/.build.lock"
(cd sdk/go && $L go vet ./... && $L go test ./...)
$L python3 hosts/rust/test/drive.py go --runs 10       # 39 protocol checks against hello-go + reload timing
$L target/debug/agpu-bus conformance hosts/go/demo/hello-go
```

The driver (shared with Rust) works on a copy under `target/compiled-test/go/`, laid out like `Editor/go/`.

## Numbers (M1 Pro, go 1.22.5)

- First build of hello-go (standard library already in go's cache): 1.0 s; binary 2.4 MB (3.3 MB with DWARF).
- One-line edit to live, state kept: median 432 ms over 10 edits (406-531) = build 239 ms + swap 194 ms.
  - build: the go command's own up-to-date checks about 110 ms (a build with nothing to do takes that long), link
    90 ms, compile 40 ms. `-ldflags=-w` (no DWARF) saves 35 ms of link; `-s` and `-gcflags=-N -l` change nothing.
  - swap: about 135 ms is macOS checking the new binary's code signature on its first start; the protocol part is
    a few ms.
- `host.ping` answered in 0.15 ms while a handler waits; shutdown 1 ms.

## Missing

- Never built on Windows or Linux (nothing platform-specific is used).
- No cancellation of a running handler; requests to the editor time out after 30 s.
- Inline handlers on nodes, `bind:`, patches instead of whole trees: not in protocol v0.
