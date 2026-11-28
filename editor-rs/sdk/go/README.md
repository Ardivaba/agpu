# agpu.dev/editor (Go)

Write an A&GPU editor plugin as an ordinary Go program. `main` builds a `Plugin` and calls `Run()`, which speaks bus
protocol v0 (`../../CONTRACT.md`) with the editor on stdin / stdout. One process per plugin (hosts.json mode
`per-plugin`). No dependencies outside the standard library. Owner: **compiled** (SDK 0.2: **sdk2**). Version 0.2.0.

```go
// A complete plugin: a counter, a command, a service and a subscription.
package main

import (
	"encoding/json"
	"fmt"
	"strings"

	"agpu.dev/editor"
	"agpu.dev/editor/ui"
)

type Hello struct {
	Count int `json:"count"` // exported fields survive a hot reload
}

type shout struct {
	Text string `json:"text"`
}

func plugin() *editor.Plugin[Hello] {
	p := editor.New(&Hello{})
	p.View("main", func(cx *editor.Cx[Hello]) ui.Node {
		return ui.Column(ui.Text(fmt.Sprintf("count: %d", cx.State.Count)), ui.Button("inc", "+1"))
	})
	p.OnClick("inc", func(cx *editor.Cx[Hello], _ editor.Event) error { cx.State.Count++; return nil })
	p.Command("hello.reset", func(cx *editor.Cx[Hello]) error { cx.State.Count = 0; cx.Invalidate("main"); return nil })
	editor.Handle(p, "echo", "shout", func(_ *editor.Cx[Hello], in shout) (shout, error) {
		return shout{Text: strings.ToUpper(in.Text)}, nil
	})
	p.Subscribe(editor.SceneChanged, func(cx *editor.Cx[Hello], _ json.RawMessage) error { cx.Invalidate("main"); return nil })
	return p
}

func main() { plugin().Run() }
```

The full demo is `../../hosts/go/demo/hello-go`.

## Surface (CONTRACT.md, "SDK 0.2", in Go's casing)

SDK 0.2.0: bus protocol v0 and its v0.1 additions; `host.init` reports the version.

| | |
|---|---|
| define | `editor.New(&state)`, `p.View(id, render)`, `p.On(id, f)` / `OnClick` / `OnChange` / `OnSelect` / `OnSubmit` / `OnToggle`, `p.OnPrefix(prefix, f)` (ids made at run time: `c0.Speed`, split with `ui.Indexed(event.ID, "c")`), `p.OnEvent(f)` (fallback), `p.Command(id, f)`, `p.Service(name, method, f)` (raw JSON) and `editor.Handle(p, name, method, f)` (typed params and result), `p.Subscribe(topic, f)`, `p.Init(f)`, `p.SaveState(f)` / `p.RestoreState(f)` (overrides), `p.Source(x)`, `p.Importer(x)`, `p.Quick(d)`, `p.Declarations()`, `p.Run()` |
| where it lives (on `cx`) | `PluginID()`, `Library()` (a library's plugin has the id `<library>/<plugin.json id>`; `""` for the project's own), `LocalID()`, `Project()`, `ProjectPath(parts...)`, `CacheDir()` (`<project>/.sgpu/plugins/<plugin id>/`, made on first use), `PluginDir()`, `Manifest()` |
| UI (`agpu.dev/editor/ui`) | `ui.Column Row Scroll Text Button Toggle Field Number Slider Dropdown List Separator`, id first then the main prop; modifiers `.Gap .Label .Title .Dim .Mono .Style .Min .Max .Step .Selected .Add .Prop`; `ui.New(t)` for anything newer |
| v0.1 UI | `ui.Section(id, title, children...).Open(bool).Header(nodes...)`, `ui.Badge(text).Color(c)`, `ui.Vector(id, x, y, z).Labels(..).MixedEach(..)`, `ui.Color(id, r, g, b)`, `ui.Picker(id, text, options...).Search(bool).Placeholder(..).Wide()` with `ui.Option(value).Text(..).Detail(..).Badge(..).Color(..)`, `ui.Value(label, text).Live() / .Warn() / .Dim() / .Badge(..)`, `ui.Spacer()`; on the v0 nodes `.Slider() .Integer() .Mixed(bool)`, `.Width(points)` (a slider in a row, v0.2), `.Placeholder(..)`, `.Ghost() .Danger()`, `ui.ListOf(id, ui.Item(text).Detail(..).Badge(..).Color(..).Badges(..)...).SelectedMany(..).Multi()`; `event.Mode()` for a multi list's click, `event.Numbers()` for a vector, `event.Any()` |
| scene (on `cx`, and on `cx.Background()` for your own goroutines) | `cx.Scene.Entities/Get/Set/Rename/SetPosition/SetField/SetFieldOf`; v0.1: `Components(entity)` (`ComponentInfo`, `Values` keeps the editor's order: `Keys`, `Map`), `ComponentTypes()` (`ComponentType`, `FieldInfo`), `AddComponent(entity, type)` / `AddComponentWith(entity, type, values, index)` (the new index), `RemoveComponent(entity, component)`, `SetComponent(entity, component, field, value)`, `SetComponentValues(entity, component, values)`, `MoveComponent(entity, index, to)`, `CreateEntity(editor.NewEntity{Name, Mesh, Position, Components, ...})` (the new id), `DeleteEntity(ids...)`, `DuplicateEntity(id)`, `Save()` (`SaveResult`), `IsDirty()` (`DirtyState`). A component is `editor.At(index)` or `editor.Of(type, ordinal)`; typed answers keep `Raw` |
| editor | `cx.Log.Info/Warn/Error`, `cx.Selection.Get/Set`, `cx.Assets.List(editor.AssetQuery{Type, Folder, Query, Limit, Hidden})` (`AssetList`) / `Get(path)` (`AssetEntry`; needs `assets.read`), `cx.Call(service, method, params, &out)`, `cx.CallJob(service, method, params, job)` (a call that may answer `{pending, job}`: polled to its result, progress passed on to `job`, cancel forwarded), `cx.Publish(topic, data)`, `cx.Subscribe(topic)`, `cx.Invalidate(view)`, `cx.Commands.Run(id, args...)` (joined with spaces), raw `cx.Request` / `cx.Notify` |
| topics | `editor.SceneChanged SelectionChanged SceneSaved AssetsChanged AssetsProgress`, payloads `SceneChange SelectionChange SceneSave AssetsChange AssetProgress` |
| assets | `Source` (`Kind()` plus optional hooks), `Importer` (`ID()`, `Formats()`, `Import(job)` plus optional ones), `Session`, `Job`, `Jobs`, `ImportJob`, `Dep`, `NewItem`, `MakeLicense`, `CC0`, `TypeOf`, `FormatOf`, `Browse`, `Page`, `Missing`: see below |
| errors | `*editor.BusError{Code, Message}`, `editor.Errorf(code, ...)` (`cancelled` too); any other error a handler returns is `plugin-error` |
| tests | `p.Harness(editor.Setup{...})` plays the editor in memory (`Answer`, `Render`, `Event`, `Call`, `Notify`, `Sent`, `Last`, `With`, `Problems`) |

## The v0.1 scene methods and nodes: a components panel

```go
// A components panel: the selected entity's components, with the v0.1 scene methods and nodes.
package main

import (
	"encoding/json"
	"fmt"

	"agpu.dev/editor"
	"agpu.dev/editor/ui"
)

type Panel struct {
	entity *editor.EntityID // the entity on screen (unexported: not kept across a reload)
}

type cx = editor.Cx[Panel]

var runs = map[string]string{"GPU": "green", "CPU": "blue", "Mixed": "purple"}

func plugin() *editor.Plugin[Panel] {
	p := editor.New(&Panel{})
	p.View("components", draw)
	p.OnClick("save", func(cx *cx, _ editor.Event) error { _, err := cx.Scene.Save(); return err })
	p.OnChange("add", func(cx *cx, event editor.Event) error {
		if cx.State.entity == nil {
			return nil
		}
		_, err := cx.Scene.AddComponent(*cx.State.entity, event.Text())
		return err
	})
	// ids made at run time: c<index>.<field>, c<index>.enabled, c<index>.remove
	p.OnPrefix("c", func(cx *cx, event editor.Event) error {
		index, field, ok := ui.Indexed(event.ID, "c")
		if !ok || cx.State.entity == nil {
			return nil
		}
		switch {
		case field == "remove" && event.Kind == "click":
			return cx.Scene.RemoveComponent(*cx.State.entity, editor.At(index))
		case field != "" && event.Kind == "change":
			return cx.Scene.SetComponent(*cx.State.entity, editor.At(index), field, event.Any())
		}
		return nil
	})
	for _, topic := range []string{editor.SceneChanged, editor.SelectionChanged, editor.SceneSaved} {
		p.Subscribe(topic, func(cx *cx, _ json.RawMessage) error { cx.Invalidate("components"); return nil })
	}
	return p
}

func draw(cx *cx) ui.Node {
	rows, err := rowsOf(cx)
	if err != nil {
		rows = append(rows, ui.Value("Scene", err.Error()).Warn())
	}
	return ui.Column(rows...).Gap(6)
}

func rowsOf(cx *cx) ([]ui.Node, error) {
	dirty, err := cx.Scene.IsDirty()
	if err != nil {
		return nil, err
	}
	badge := ui.Badge("saved").Color("green")
	if dirty.Dirty {
		badge = ui.Badge(fmt.Sprintf("%d unsaved", dirty.UnsavedEdits)).Color("yellow")
	}
	rows := []ui.Node{ui.Row(ui.Text("Components").Title(), ui.Spacer(), badge, ui.Button("save", "Save").Ghost())}
	selected, err := cx.Selection.Get()
	if err != nil || len(selected) == 0 {
		cx.State.entity = nil
		return append(rows, ui.Value("Entity", "none selected").Dim()), err
	}
	entity := selected[0]
	cx.State.entity = &entity
	components, err := cx.Scene.Components(entity)
	if err != nil {
		return rows, err
	}
	for _, c := range components {
		fields := []ui.Node{}
		for _, name := range c.Values.Keys {
			var number float64
			if id := fmt.Sprintf("c%d.%s", c.Index, name); json.Unmarshal(c.Values.Map[name], &number) == nil {
				fields = append(fields, ui.Number(id, number).Label(name))
			} else {
				fields = append(fields, ui.Value(name, string(c.Values.Map[name])))
			}
		}
		fields = append(fields, ui.Button(fmt.Sprintf("c%d.remove", c.Index), "Remove").Danger())
		color := runs[c.Runs]
		if color == "" {
			color = "gray"
		}
		rows = append(rows, ui.Section(fmt.Sprintf("c%d", c.Index), c.Title, fields...).Header(
			ui.Badge(c.Runs).Color(color), ui.Toggle(fmt.Sprintf("c%d.enabled", c.Index), "", c.Enabled)))
	}
	types, err := cx.Scene.ComponentTypes()
	options := []ui.PickerOption{}
	for _, t := range types {
		options = append(options, ui.Option(t.Type).Text(t.Title).Detail(t.Category).Badge(t.Runs))
	}
	return append(rows, ui.Picker("add", "Add component", options...)), err
}

func main() { plugin().Run() }
```

plugin.json needs `"capabilities": ["scene.read", "scene.write"]` and the view. `hosts/go/demo/hello-go` has this view
beside its `main` one (a toggle, number, vector / colour or field per value).

## Write an asset source in 20 lines

A source is something to browse and import from: a folder, an archive, a website (CONTRACT.md, "Asset sources and
importers (v0.1)"). It is any value with a `Kind` method and the hooks it needs, each an optional interface (as
`io.WriterTo` is for `io.Copy`):

```go
// An asset source in 20 lines: a folder of .txt notes.
package main

import (
	"os"
	"path/filepath"
	"strings"

	"agpu.dev/editor"
)

type Notes struct{}

func (Notes) Kind() string  { return "notes" }           // unique among running plugins
func (Notes) Title() string { return "Folder of notes" } // Locations(): "folder" unless you say "file:.zip" or "url"

// Open is optional: check the location, say what it is.
func (Notes) Open(s *editor.Session) error {
	if info, err := os.Stat(s.Location); err != nil || !info.IsDir() {
		return editor.Errorf("unavailable", "%s is not a folder", s.Location)
	}
	s.License = &editor.CC0 // or &editor.License{ID: "CC-BY-4.0", Redistributable: true, Attribution: "..."}
	return nil
}

// Items is every item; the id must be stable across opens and machines.
func (Notes) Items(s *editor.Session) ([]editor.Item, error) {
	entries, err := os.ReadDir(s.Location)
	items := []editor.Item{}
	for _, entry := range entries {
		if info, e := entry.Info(); e == nil && strings.HasSuffix(entry.Name(), ".txt") {
			items = append(items, editor.NewItem(entry.Name()).WithSize(info.Size()).WithThumbnail(false))
		}
	}
	return items, err
}

// FetchItem writes the raw file under into and returns its path.
func (Notes) FetchItem(s *editor.Session, item editor.Item, into string, job *editor.Job) ([]string, error) {
	data, err := os.ReadFile(filepath.Join(s.Location, item.ID))
	if err != nil {
		return nil, err
	}
	target := job.Wrote(filepath.Join(into, item.ID))
	return []string{target}, os.WriteFile(target, data, 0o644)
}

func plugin() *editor.Plugin[struct{}] { return editor.New(&struct{}{}).Source(Notes{}) }

func main() { plugin().Run() }
```

That is the whole source. The SDK answers the contract's eight methods from it:

- **handles**: `open` makes one per call; a method called with one the plugin does not know answers `not-found`
  (after a hot reload or a restart the registry opens again by itself);
- **`list`**: folders (with counts) come from the items' `Path`s (`editor.NewItem("models/crate.glb")` is listed in
  `models`), a query matches every word in the name at any depth, `types` filters, paging is by `cursor` / `limit`
  (200 by default) in a stable order;
- **`describe`**, **`thumbnail`**, **`close`**: defaults (the item as listed, no picture, nothing); implement
  `Describe(s, item)` to add `metadata` / `files` (`item.With(key, value)`) or a complete `DependsOn`,
  `Thumbnail(s, item, size, into)` to write a PNG or JPEG under `into` and return its path, `Close(s)`;
- **`fetch`**: unknown ids fail before anything is written; paths are checked to be under `into` and answered
  relative to it with `format` and `role` (`FetchItem` may return several paths: the first is the main file, the
  others sidecars);
- **errors**: a `*BusError` goes out as it is; an `fs.ErrNotExist` is `unavailable` in `Open`, `not-found`
  elsewhere; a missing member of the params is `bad-params`;
- **long work**: every hook runs as a job on a goroutine of its own, without the plugin's turn. One that takes more
  than 1.5 s (`p.Quick`) answers `{pending: true, job}` and is polled; `job.Progress(done, total, message)`
  reports, `job.Check()` is the `cancelled` error once the job was cancelled (`job.Context()` for anything that
  takes a context), files named with `job.Wrote(path)` are removed on a cancel. In `Open`, the job is `s.Job()`.

A source with an index of its own implements `List(s, path, query, types)` (return the items and folders unpaged, the
SDK pages; `editor.Browse` is the default) and `Item(s, id)`; one that must see a whole batch at once implements
`Fetch(s, items, into, job)` and returns `[]editor.SourceFile`. The declaration is `Title()`, `Locations()`
(`"folder"`, `"file:.zip"`, `"url"`), `Options()`, `Service()` and `Conformance()`, all optional. Keep per-mount files
in `s.Cache` (`s.CacheFile("index.json")`): that folder survives sessions; anything else for one mount goes in
`s.State`.

plugin.json must list what the code offers; the plugin prints the exact entries that are missing when it loads, and
the built binary started with `--declarations` prints them all:

```json
{ "provides":     [{ "service": "source-notes", "methods": ["open", "list", "describe", "thumbnail", "fetch", "close", "poll", "cancel"] }],
  "assetSources": [{ "kind": "notes", "title": "Folder of notes", "service": "source-notes", "locations": ["folder"],
                     "conformance": { "location": "fixture" } }] }
```

Check it: `agpu-assets conformance <plugin folder>`. A working one: `examples/sources-in-seven/Editor/go/zip-source`
(zip archives, with `archive/zip` and a module from the Go proxy).

## Write an importer

An importer turns one foreign format into files the engine reads:

```go
// An importer: upper-cases text files.
package main

import (
	"bytes"
	"os"
	"strings"

	"agpu.dev/editor"
)

type Upper struct{}

func (Upper) ID() string        { return "upper" } // its full name is "<plugin id>/upper"
func (Upper) Title() string     { return "Upper-case text" }
func (Upper) Formats() []string { return []string{"txt"} } // file extensions, or "<family>.<ext>"
func (Upper) Produces() string  { return "text" }          // the main asset type
func (Upper) Version() string   { return "1" }             // change it and old imports are offered again

// Probe is optional and cheap: is this a file for me?
func (Upper) Probe(file, format string) (editor.Probe, error) {
	data, err := os.ReadFile(file)
	return editor.Probe{OK: err == nil && !bytes.Contains(data[:min(len(data), 512)], []byte{0})}, err
}

func (Upper) Import(job *editor.ImportJob) error {
	data, err := os.ReadFile(job.File)
	if err != nil {
		return err
	}
	if _, err := job.WriteMain(".txt", []byte(strings.ToUpper(string(data)))); err != nil { // <into>/<item name>.txt
		return err
	}
	if len(data) == 0 {
		job.Warn("the file is empty")
	}
	return nil
}

func plugin() *editor.Plugin[struct{}] { return editor.New(&struct{}{}).Importer(Upper{}) }

func main() { plugin().Run() }
```

`job` (an `*editor.ImportJob`) carries the call: `job.File`, `job.Format`, `job.Into`, `job.Target` (the project
folder `Into` stands for), `job.Options` / `job.Option(name, fallback)`, `job.Item`, `job.Name`, `job.Source`,
`job.Siblings` / `job.Sibling(format, role)` (the item's sidecar files), `job.Deps` / `job.Dep(id, name, type)` (what
its dependencies became: `dep.Asset("texture")` is the imported file's project path, `dep.Raw("main")` the fetched
raw file). It builds the answer: `job.Write(name, data)`, `WriteMain(name, data)`, `WriteAs(name, data, type, main)`;
`job.Path(name)` / `PathAs(name, type, main)` for a converter that writes the file itself (removed if the job is
cancelled); `job.Asset(path, type, main)` to name a file written some other way; `job.Warn(text)`;
`job.TargetPath("wood.png")` for a produced file that names another one. A name that starts with a dot is an
extension: `".png"` is `<item name>.png`. A `Probe` error is a "no" with its text as the reason; a missing raw file
answers `not-found` before your code runs.

```json
{ "provides":  [{ "service": "import-upper", "methods": ["probe", "import", "poll", "cancel"] }],
  "importers": [{ "id": "upper", "title": "Upper-case text", "service": "import-upper", "version": "1",
                  "formats": ["txt"], "produces": "text", "priority": 0,
                  "conformance": { "files": { "txt": "fixture/hello.txt" } } }] }
```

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
  <plugin>/go.mod         require agpu.dev/editor v0.2.0 and the plugin's own modules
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
(cd sdk/go && $L go vet ./... && $L go test ./...)   # wrappers, sources, importers (editor_test.go), builders (ui), the README's examples
$L python3 hosts/rust/test/drive.py go --runs 10       # 39 protocol checks against hello-go + reload timing
$L target/debug/agpu-bus conformance hosts/go/demo/hello-go
```

The driver (shared with Rust) works on a copy under `target/compiled-test/go/`, laid out like `Editor/go/`.
Every ```go block of this file is one of `examples/*/main.go`, each with a test that loads it through the harness;
`editor_test.go` checks that the README says exactly them, so the examples cannot rot.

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
