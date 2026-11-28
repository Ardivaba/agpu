package editor

// The SDK's tests (a port of sdk/python/tests/test_sdk.py): the editor wrappers' wire shapes, the asset source and
// importer helper (jobs, cancel, errors), the plugin's place, and the README: every ```go block of README.md is one
// of examples/*/main.go (each with its own test). Builders: ui/ui_test.go.
//
//	(cd sdk/go && lockf -k ../../.build.lock go test ./...)

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"agpu.dev/editor/ui"
)

type none struct{}

func plain(v any) any {
	encoded, _ := json.Marshal(v)
	var out any
	json.Unmarshal(encoded, &out)
	return out
}

func same(t *testing.T, what string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(plain(got), plain(want)) {
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		t.Fatalf("%s:\n got  %s\n want %s", what, g, w)
	}
}

func code(err error) string {
	var bus *BusError
	if errors.As(err, &bus) {
		return bus.Code
	}
	if err == nil {
		return "no error"
	}
	return "not a BusError: " + err.Error()
}

func TestHandlersPrefixToggleSelect(t *testing.T) {
	var seen []string
	p := New(&none{})
	p.View("main", func(*Cx[none]) ui.Node {
		return ui.Column(ui.Section("s", "S", ui.Number("c0.Speed", 1)).Header(ui.Toggle("h", "", true)), ui.List("l", []string{"a", "b"}).Multi())
	})
	p.OnChange("h", func(_ *Cx[none], e Event) error {
		seen = append(seen, "h="+map[bool]string{true: "true", false: "false"}[e.Bool()])
		return nil
	})
	p.OnToggle("s", func(_ *Cx[none], e Event) error { seen = append(seen, "open"); return nil })
	p.OnSelect("l", func(_ *Cx[none], e Event) error {
		seen = append(seen, "l="+string(rune('0'+e.Index()))+":"+e.Mode())
		return nil
	})
	p.OnPrefix("c", func(_ *Cx[none], e Event) error {
		index, field, _ := ui.Indexed(e.ID, "c")
		seen = append(seen, "c"+string(rune('0'+index))+"."+field)
		return nil
	})
	p.OnPrefix("c0.S", func(_ *Cx[none], e Event) error { seen = append(seen, "longest"); return nil })
	h := p.Harness(Setup{})
	h.Event("main", "h", "change", false)
	h.Event("main", "s", "toggle", true)
	h.Event("main", "c0.Speed", "change", 3)
	h.Event("main", "c1.enabled", "change", true)
	h.Event("main", "l", "select", 1)
	h.Event("main", "l", "select", map[string]any{"index": 0, "mode": "toggle"})
	same(t, "what the handlers saw", seen, []string{"h=false", "open", "longest", "c1.enabled", "l=1:", "l=0:toggle"})
}

func TestSceneWrappers(t *testing.T) {
	h := New(&none{}).Harness(Setup{})
	h.Answer("scene.addComponent", map[string]any{"index": 1}).
		Answer("scene.createEntity", map[string]any{"id": 7}).
		Answer("scene.duplicateEntity", map[string]any{"id": 8}).
		Answer("scene.save", map[string]any{"saved": true, "path": "/p/scene.json"}).
		Answer("scene.isDirty", map[string]any{"dirty": true, "unsavedEdits": 2, "readOnly": false}).
		// raw JSON: a Go map would be sent with its keys sorted, and the values must keep the editor's order
		Answer("scene.components", json.RawMessage(`{"entity": 2, "components": [{"index": 0, "type": "Spinner", "ordinal": 0,
			"enabled": true, "title": "Spinner", "runs": "GPU", "values": {"Speed": 120, "Axis": [0, 1, 0]}}]}`)).
		Answer("scene.componentTypes", map[string]any{"types": []any{map[string]any{"type": "Spinner", "title": "Spinner", "category": "Motion",
			"runs": "GPU", "file": "Code/Spinner.gs", "fields": []any{map[string]any{"name": "Speed", "type": "float", "default": 90, "max": 720}}}}})
	e3 := ID(3)
	h.With(func(cx *Cx[none]) {
		s := cx.Scene
		s.SetComponent(e3, Of("Spinner", 0), "Speed", 480)
		same(t, "setComponent by type", h.Last("scene.setComponent"), map[string]any{"plugin": "test", "entity": 3, "type": "Spinner", "field": "Speed", "value": 480})
		s.SetComponentValues(e3, Of("Spinner", 1), map[string]any{"Speed": 1, "enabled": false})
		same(t, "setComponent values", h.Last("scene.setComponent"), map[string]any{"plugin": "test", "entity": 3, "type": "Spinner", "ordinal": 1, "values": map[string]any{"Speed": 1, "enabled": false}})
		s.SetComponent(e3, At(0), "enabled", false)
		same(t, "setComponent by index", h.Last("scene.setComponent"), map[string]any{"plugin": "test", "entity": 3, "index": 0, "field": "enabled", "value": false})
		s.RemoveComponent(e3, At(2))
		same(t, "removeComponent", h.Last("scene.removeComponent"), map[string]any{"plugin": "test", "entity": 3, "index": 2})
		if index, err := s.AddComponentWith(e3, "Bouncer", map[string]any{"Height": 2}, 1); index != 1 || err != nil {
			t.Fatalf("addComponent: %d %v", index, err)
		}
		same(t, "addComponent", h.Last("scene.addComponent"), map[string]any{"plugin": "test", "entity": 3, "type": "Bouncer", "values": map[string]any{"Height": 2}, "index": 1})
		s.AddComponent(e3, "Bouncer")
		same(t, "addComponent plain", h.Last("scene.addComponent"), map[string]any{"plugin": "test", "entity": 3, "type": "Bouncer"})
		s.MoveComponent(e3, 0, 2)
		same(t, "moveComponent", h.Last("scene.moveComponent"), map[string]any{"plugin": "test", "entity": 3, "index": 0, "to": 2})
		made, _ := s.CreateEntity(NewEntity{Name: "Crate", Mesh: "box", Position: &[3]float64{0, 1, 0}, Components: []map[string]any{{"type": "Spinner", "Speed": 90}}})
		if !made.Equal(ID(7)) {
			t.Fatalf("createEntity id %v", made)
		}
		same(t, "createEntity", h.Last("scene.createEntity"), map[string]any{"plugin": "test", "name": "Crate", "mesh": "box", "position": []any{0, 1, 0}, "components": []any{map[string]any{"type": "Spinner", "Speed": 90}}})
		s.DeleteEntity(ID(4))
		same(t, "deleteEntity one", h.Last("scene.deleteEntity"), map[string]any{"plugin": "test", "entity": 4})
		s.DeleteEntity(ID(4), ID(5))
		same(t, "deleteEntity several", h.Last("scene.deleteEntity"), map[string]any{"plugin": "test", "entities": []any{4, 5}})
		if copied, _ := s.DuplicateEntity(ID(4)); !copied.Equal(ID(8)) {
			t.Fatalf("duplicate %v", copied)
		}
		if saved, _ := s.Save(); !saved.Saved || saved.Path != "/p/scene.json" {
			t.Fatalf("save %v", saved)
		}
		if dirty, _ := s.IsDirty(); !dirty.Dirty || dirty.UnsavedEdits != 2 || dirty.ReadOnly {
			t.Fatalf("isDirty %v", dirty)
		}
		s.SetFieldOf(ID(2), "Spinner", 1, "Speed", 3)
		same(t, "set with an ordinal", h.Last("scene.set"), map[string]any{"plugin": "test", "entity": 2, "component": "Spinner", "ordinal": 1, "field": "Speed", "value": 3})
		components, _ := s.Components(ID(2))
		c := components[0]
		if c.Index != 0 || c.Type != "Spinner" || c.Runs != "GPU" || !c.Enabled || string(c.Values.Map["Speed"]) != "120" || strings.Join(c.Values.Keys, ",") != "Speed,Axis" {
			t.Fatalf("a typed component (values in the editor's order): %+v", c)
		}
		types, _ := s.ComponentTypes()
		if types[0].Category != "Motion" || types[0].Fields[0].Name != "Speed" || *types[0].Fields[0].Max != 720 || !strings.Contains(string(types[0].Raw), "Code/Spinner.gs") {
			t.Fatalf("a typed component type: %+v", types[0])
		}
	})
}

func TestAssetsSelectionCommandsTopics(t *testing.T) {
	h := New(&none{}).Harness(Setup{})
	h.Answer("assets.list", map[string]any{"assets": []any{map[string]any{"path": "Assets/a.png", "name": "a", "type": "texture", "size": 12, "modified": 1.5, "usedBy": 2}}, "total": 40}).
		Answer("assets.get", map[string]any{"path": "Assets/a.png", "name": "a", "type": "texture", "usedByList": []any{}}).
		Answer("selection.get", map[string]any{"entities": []any{3, "x"}}).
		Fail("commands.run", "not-found", "no command")
	h.With(func(cx *Cx[none]) {
		list, _ := cx.Assets.List(AssetQuery{Type: "texture", Limit: 10})
		same(t, "assets.list", h.Last("assets.list"), map[string]any{"plugin": "test", "type": "texture", "limit": 10})
		if list.Total != 40 || list.Assets[0].Path != "Assets/a.png" || list.Assets[0].UsedBy != 2 {
			t.Fatalf("asset list %+v", list)
		}
		if entry, _ := cx.Assets.Get("Assets/a.png"); !strings.Contains(string(entry.Raw), "usedByList") {
			t.Fatalf("assets.get keeps the details in Raw: %s", entry.Raw)
		}
		if selected, _ := cx.Selection.Get(); len(selected) != 2 || selected[0].String() != "3" || selected[1].String() != "x" {
			t.Fatalf("selection %v", selected)
		}
		if got := code(cx.Commands.Run("component.set", 2, "Spinner", "Speed", 480, true, 0.5)); got != "not-found" {
			t.Fatalf("an editor error is a BusError with its code: %s", got)
		}
		same(t, "commands.run joins the arguments", h.Last("commands.run"), map[string]any{"plugin": "test", "command": "component.set 2 Spinner Speed 480 true 0.5"})
	})
	same(t, "topics", []string{SceneChanged, SelectionChanged, SceneSaved, AssetsChanged, AssetsProgress},
		[]string{"scene.changed", "selection.changed", "scene.saved", "assets.changed", "assets/progress"})
	var change SceneChange
	json.Unmarshal([]byte(`{"entity": 2, "plugin": "other", "what": "scene.setComponent"}`), &change)
	if change.Entity == nil || !change.Entity.Equal(ID(2)) || change.What != "scene.setComponent" {
		t.Fatalf("a typed payload %+v", change)
	}
}

func TestLibraryProjectCacheDir(t *testing.T) {
	project := t.TempDir()
	h := New(&none{}).Harness(Setup{ID: "hello-library/hello notes", Project: project})
	h.With(func(cx *Cx[none]) {
		if cx.Library() != "hello-library" || cx.LocalID() != "hello notes" {
			t.Fatalf("library %q local %q", cx.Library(), cx.LocalID())
		}
		cache, err := cx.CacheDir()
		if err != nil || cache != filepath.Join(project, ".sgpu", "plugins", "hello-library", "hello_notes") {
			t.Fatalf("cache %s %v", cache, err)
		}
		if info, err := os.Stat(cache); err != nil || !info.IsDir() {
			t.Fatal("the cache folder is made")
		}
		if cx.ProjectPath("Assets", "a.png") != filepath.Join(project, "Assets", "a.png") || cx.ProjectPath("/abs") != "/abs" {
			t.Fatal("project path")
		}
	})
	own := New(&none{}).Harness(Setup{ID: "mine", Project: project})
	own.With(func(cx *Cx[none]) {
		if cx.Library() != "" || cx.LocalID() != "mine" || cx.Project() != project {
			t.Fatal("a project's own plugin")
		}
	})
	if h.Init["sdk"] != "0.2.0" {
		t.Fatalf("sdk %v", h.Init["sdk"])
	}
}

func TestCallJob(t *testing.T) {
	polls := 0
	h := New(&none{}).Harness(Setup{})
	h.AnswerWith("bus.call", func(p map[string]any) (any, error) {
		switch p["method"] {
		case "fetch":
			return map[string]any{"pending": true, "job": "j1"}, nil
		case "poll":
			polls++
			if polls < 2 {
				return map[string]any{"done": false, "progress": map[string]any{"done": 1, "total": 2}}, nil
			}
			return map[string]any{"done": true, "result": map[string]any{"files": []any{}}}, nil
		}
		return map[string]any{}, nil
	})
	h.With(func(cx *Cx[none]) {
		result, err := cx.CallJob("source-x", "fetch", map[string]any{"ids": []string{"a"}}, nil)
		if err != nil || string(result) != `{"files":[]}` || polls != 2 {
			t.Fatalf("polled to the result: %s %v %d", result, err, polls)
		}
	})
	h.AnswerWith("bus.call", func(p map[string]any) (any, error) {
		switch p["method"] {
		case "fetch":
			return map[string]any{"pending": true, "job": "j2"}, nil
		case "poll":
			return map[string]any{"done": false, "progress": map[string]any{"done": 1, "total": 2, "message": "half"}}, nil
		}
		return map[string]any{}, nil
	})
	jobs := NewJobs()
	jobs.Quick = 50 * time.Millisecond
	var editor *Editor
	h.With(func(cx *Cx[none]) { editor = cx.Background() })
	pending, _ := jobs.Run(func(job *Job) (any, error) { return editor.CallJob("source-x", "fetch", nil, job) })
	id := pending.(map[string]any)["job"]
	time.Sleep(400 * time.Millisecond)
	polled, _ := jobs.Poll(map[string]any{"job": id})
	same(t, "their progress is ours", polled, map[string]any{"done": false, "progress": map[string]any{"done": 1, "total": 2, "message": "half"}})
	jobs.Cancel(map[string]any{"job": id})
	time.Sleep(400 * time.Millisecond)
	forwarded := false
	for _, s := range h.Sent() {
		params, _ := s.Params["params"].(map[string]any)
		forwarded = forwarded || (s.Method == "bus.call" && s.Params["method"] == "cancel" && params["job"] == "j2")
	}
	if !forwarded {
		t.Fatal("the cancel is forwarded")
	}
	if _, err := jobs.Poll(map[string]any{"job": id}); code(err) != "cancelled" {
		t.Fatalf("our job ends cancelled: %v", err)
	}
}

func TestHelpers(t *testing.T) {
	for name, want := range map[string]string{"a/B.PNG": "png", "Makefile": "bin", ".txt": "bin"} {
		if FormatOf(name) != want {
			t.Fatalf("FormatOf(%s) = %s", name, FormatOf(name))
		}
	}
	if TypeOf("png") != "texture" || TypeOf("unity.mat") != "material" || TypeOf("xyz") != "other" {
		t.Fatal("TypeOf")
	}
	same(t, "item defaults", NewItem("models/crate.glb"), map[string]any{"id": "models/crate.glb", "name": "crate", "path": "models", "type": "model", "format": "glb"})
	same(t, "item members", NewItem("a.txt").WithDependsOn("b").WithSize(5).WithThumbnail(false).With("metadata", map[string]any{"x": 1}),
		map[string]any{"id": "a.txt", "name": "a", "path": "", "type": "text", "format": "txt", "dependsOn": []any{"b"}, "size": 5, "thumbnail": false, "metadata": map[string]any{"x": 1}})
	license := MakeLicense("CC-BY-4.0")
	license.Attribution = "me"
	same(t, "licence", license, map[string]any{"id": "CC-BY-4.0", "redistributable": true, "attribution": "me"})
	items := []Item{NewItem("a.txt"), NewItem("t/wood.png"), NewItem("t/old/wood dark.png"), NewItem("s/hit.wav")}
	here, folders := Browse(items, "", "", nil)
	same(t, "browse the root", []any{here[0].ID, len(here), folders}, []any{"a.txt", 1, []any{map[string]any{"path": "s", "name": "s", "count": 1}, map[string]any{"path": "t", "name": "t", "count": 2}}})
	found, none := Browse(items, "t", "WOOD", nil)
	if len(found) != 2 || len(none) != 0 {
		t.Fatal("a query at any depth")
	}
	if typed, _ := Browse(items, "t", "", []string{"sound"}); len(typed) != 0 {
		t.Fatal("types")
	}
	page, next, _ := Page(items, "1", 2.0)
	if len(page) != 2 || next != "3" {
		t.Fatalf("page %v %s", page, next)
	}
	if _, next, _ := Page(items, 2.0, 2.0); next != "" {
		t.Fatal("the last page")
	}
	if _, _, err := Page(items, -1.0, 2.0); code(err) != "bad-params" {
		t.Fatal("a negative cursor")
	}
}

// pack is a source over a folder on disk; slow makes each fetch take a while (for jobs and cancel).
type pack struct{ slow time.Duration }

func (pack) Kind() string                { return "pack" }
func (pack) Conformance() map[string]any { return map[string]any{"location": "fixture"} }
func (pack) Open(s *Session) error {
	if _, err := os.Stat(s.Location); err != nil {
		return err // fs.ErrNotExist: unavailable by itself
	}
	license := MakeLicense("CC-BY-4.0")
	s.License = &license
	return nil
}
func (pack) Items(s *Session) ([]Item, error) {
	items := []Item{}
	err := filepath.Walk(s.Location, func(path string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			relative, _ := filepath.Rel(s.Location, path)
			item := NewItem(filepath.ToSlash(relative)).WithSize(info.Size())
			if strings.HasSuffix(relative, ".txt") {
				item = item.WithThumbnail(false)
			}
			items = append(items, item)
		}
		return err
	})
	return items, err
}
func (pack) Describe(s *Session, item Item) (Item, error) {
	return item.With("metadata", map[string]any{"from": "the test"}), nil
}
func (p pack) FetchItem(s *Session, item Item, into string, job *Job) ([]string, error) {
	target := job.Wrote(filepath.Join(into, item.ID))
	os.MkdirAll(filepath.Dir(target), 0o755)
	data, err := os.ReadFile(filepath.Join(s.Location, item.ID))
	if err != nil {
		return nil, err
	}
	os.WriteFile(target, data, 0o644)
	for waited := time.Duration(0); waited < p.slow; waited += 20 * time.Millisecond {
		time.Sleep(20 * time.Millisecond)
		if err := job.Check(); err != nil {
			return nil, err
		}
	}
	return []string{target}, nil
}

type escaping struct{}

func (escaping) Kind() string                   { return "escaping" }
func (escaping) Items(*Session) ([]Item, error) { return []Item{NewItem("a.txt")}, nil }
func (escaping) FetchItem(_ *Session, _ Item, into string, _ *Job) ([]string, error) {
	outside := filepath.Join(into, "..", "escaped.txt")
	return []string{outside}, os.WriteFile(outside, []byte("x"), 0o644)
}

type shout struct{}

func (shout) ID() string        { return "shout" }
func (shout) Formats() []string { return []string{"txt"} }
func (shout) Produces() string  { return "text" }
func (shout) Import(job *ImportJob) error {
	data, err := os.ReadFile(job.File)
	if err != nil {
		return err
	}
	job.WriteMain(".txt", []byte(strings.ToUpper(string(data))+"!"))
	dep := ""
	if d := job.Dep("", "", "texture"); d != nil {
		dep = d.Asset("")
	}
	job.Write(".deps.txt", []byte(dep+" "+job.TargetPath("x.png")))
	if job.Option("loud", false) == true {
		job.Warn("loud")
	}
	return nil
}

type nothing struct{}

func (nothing) ID() string                          { return "nothing" }
func (nothing) Formats() []string                   { return []string{"txt"} }
func (nothing) Probe(string, string) (Probe, error) { return Probe{}, errors.New("unreadable") }
func (nothing) Import(*ImportJob) error             { return nil }

func withPack(t *testing.T, slow time.Duration) (string, *Harness[none]) {
	root := t.TempDir()
	for file, text := range map[string]string{"crate.obj": "o crate", "readme.txt": "hello", "textures/wood.png": "\x89PNG", "textures/old/wood dark.png": "\x89PNG", "sounds/hit.wav": "RIFF"} {
		path := filepath.Join(root, "pack", file)
		os.MkdirAll(filepath.Dir(path), 0o755)
		os.WriteFile(path, []byte(text), 0o644)
	}
	os.MkdirAll(filepath.Join(root, "cache"), 0o755)
	os.MkdirAll(filepath.Join(root, "into"), 0o755)
	p := New(&none{}).Source(pack{slow}).Importer(shout{}).Importer(nothing{}).Quick(100 * time.Millisecond)
	return root, p.Harness(Setup{})
}

func open(t *testing.T, h *Harness[none], root string) any {
	opened, err := h.Call("source-pack", "open", map[string]any{"kind": "pack", "location": filepath.Join(root, "pack"), "options": map[string]any{}, "cache": filepath.Join(root, "cache")})
	if err != nil {
		t.Fatal(err)
	}
	return opened.(map[string]any)["handle"]
}

func ids(listing any) []string {
	out := []string{}
	for _, item := range listing.(map[string]any)["items"].([]any) {
		out = append(out, item.(map[string]any)["id"].(string))
	}
	return out
}

func TestDeclarations(t *testing.T) {
	p := New(&none{}).Source(pack{}).Importer(shout{})
	wanted := p.Declarations()
	same(t, "provides", wanted["provides"], []any{map[string]any{"service": "source-pack", "methods": sourceMethods}, map[string]any{"service": "import-shout", "methods": importerMethods}})
	same(t, "assetSources", wanted["assetSources"], []any{map[string]any{"kind": "pack", "title": "pack", "service": "source-pack", "locations": []any{"folder"}, "conformance": map[string]any{"location": "fixture"}}})
	if wanted["importers"][0]["id"] != "shout" {
		t.Fatal("importers")
	}
	if lacking := New(&none{}).Source(pack{}).Importer(shout{}).Harness(Setup{Manifest: map[string]any{"id": "test"}}).Problems(); len(lacking) != 4 {
		t.Fatalf("lacking %v", lacking)
	}
	full := map[string]any{"id": "test"}
	for k, v := range wanted {
		full[k] = v
	}
	if lacking := New(&none{}).Source(pack{}).Importer(shout{}).Harness(Setup{Manifest: full}).Problems(); len(lacking) != 0 {
		t.Fatalf("the declarations satisfy themselves: %v", lacking)
	}
}

func TestSourceCalls(t *testing.T) {
	root, h := withPack(t, 0)
	handle := open(t, h, root)
	root0, _ := h.Call("source-pack", "list", map[string]any{"handle": handle, "path": ""})
	same(t, "folders with counts", root0.(map[string]any)["folders"], []any{map[string]any{"path": "sounds", "name": "sounds", "count": 1}, map[string]any{"path": "textures", "name": "textures", "count": 2}})
	same(t, "the root's items", ids(root0), []string{"crate.obj", "readme.txt"})
	query, _ := h.Call("source-pack", "list", map[string]any{"handle": handle, "path": "", "query": "WOOD"})
	if len(ids(query)) != 2 || len(query.(map[string]any)["folders"].([]any)) != 0 {
		t.Fatal("query: any depth, no folders")
	}
	if typed, _ := h.Call("source-pack", "list", map[string]any{"handle": handle, "path": "textures", "types": []any{"sound"}}); len(ids(typed)) != 0 {
		t.Fatal("types")
	}
	first, _ := h.Call("source-pack", "list", map[string]any{"handle": handle, "path": "", "limit": 1})
	second, _ := h.Call("source-pack", "list", map[string]any{"handle": handle, "path": "", "limit": 1, "cursor": first.(map[string]any)["next"]})
	if _, more := second.(map[string]any)["next"]; ids(first)[0] != "crate.obj" || ids(second)[0] != "readme.txt" || more {
		t.Fatal("paging")
	}
	described, _ := h.Call("source-pack", "describe", map[string]any{"handle": handle, "id": "readme.txt"})
	same(t, "describe", []any{described.(map[string]any)["dependsOn"], described.(map[string]any)["metadata"]}, []any{[]any{}, map[string]any{"from": "the test"}})
	into := filepath.Join(root, "into")
	thumb, _ := h.Call("source-pack", "thumbnail", map[string]any{"handle": handle, "id": "readme.txt", "size": 64, "into": into})
	same(t, "thumbnail: none", thumb, map[string]any{"path": nil})
	fetched, _ := h.Call("source-pack", "fetch", map[string]any{"handle": handle, "ids": []any{"textures/wood.png"}, "into": into})
	same(t, "fetch", fetched, map[string]any{"files": []any{map[string]any{"id": "textures/wood.png", "path": "textures/wood.png", "format": "png", "role": "main"}}})
	if _, err := os.Stat(filepath.Join(into, "textures", "wood.png")); err != nil {
		t.Fatal("the fetched file")
	}
	closed, _ := h.Call("source-pack", "close", map[string]any{"handle": handle})
	same(t, "close", closed, map[string]any{})
}

func TestSourceErrors(t *testing.T) {
	root, h := withPack(t, 0)
	handle := open(t, h, root)
	cache, into := filepath.Join(root, "cache"), filepath.Join(root, "into")
	for _, c := range []struct {
		want, method string
		params       map[string]any
	}{
		{"not-found", "list", map[string]any{"handle": "nope", "path": ""}},
		{"not-found", "describe", map[string]any{"handle": handle, "id": "nope"}},
		{"not-found", "fetch", map[string]any{"handle": handle, "ids": []any{"readme.txt", "nope"}, "into": into}},
		{"not-found", "poll", map[string]any{"job": "nope"}},
		{"bad-params", "list", map[string]any{}},
		{"bad-params", "open", map[string]any{"kind": "pack", "options": map[string]any{}, "cache": cache}},
		{"bad-params", "open", map[string]any{"kind": "pack", "location": "x", "options": map[string]any{}, "cache": "/no/such/folder"}},
		{"bad-params", "open", map[string]any{"kind": "other", "location": "x", "options": map[string]any{}, "cache": cache}},
		{"unavailable", "open", map[string]any{"kind": "pack", "location": filepath.Join(root, "gone"), "options": map[string]any{}, "cache": cache}},
	} {
		if _, err := h.Call("source-pack", c.method, c.params); code(err) != c.want {
			t.Fatalf("%s %v: %s, want %s", c.method, c.params, code(err), c.want)
		}
	}
	if _, err := os.Stat(filepath.Join(into, "readme.txt")); err == nil {
		t.Fatal("an unknown id fails before anything is written")
	}
}

func TestFetchOutsideInto(t *testing.T) {
	root := t.TempDir()
	into := filepath.Join(root, "into")
	os.Mkdir(into, 0o755)
	h := New(&none{}).Source(escaping{}).Harness(Setup{})
	opened, _ := h.Call("source-escaping", "open", map[string]any{"kind": "escaping", "location": root, "options": map[string]any{}, "cache": root})
	if _, err := h.Call("source-escaping", "fetch", map[string]any{"handle": opened.(map[string]any)["handle"], "ids": []any{"a.txt"}, "into": into}); code(err) != "plugin-error" {
		t.Fatalf("a fetch outside into: %v", err)
	}
}

func TestLongFetchCancel(t *testing.T) {
	root, h := withPack(t, 400*time.Millisecond)
	handle := open(t, h, root)
	into := filepath.Join(root, "into")
	pending, _ := h.Call("source-pack", "fetch", map[string]any{"handle": handle, "ids": []any{"crate.obj", "readme.txt"}, "into": into})
	job := pending.(map[string]any)["job"]
	if pending.(map[string]any)["pending"] != true {
		t.Fatalf("pending %v", pending)
	}
	time.Sleep(500 * time.Millisecond)
	polled, _ := h.Call("source-pack", "poll", map[string]any{"job": job})
	same(t, "progress while it runs", polled, map[string]any{"done": false, "progress": map[string]any{"done": 1, "total": 2, "message": "readme"}})
	h.Call("source-pack", "cancel", map[string]any{"job": job})
	time.Sleep(300 * time.Millisecond)
	if _, err := h.Call("source-pack", "poll", map[string]any{"job": job}); code(err) != "cancelled" {
		t.Fatalf("the next poll: %v", err)
	}
	for _, f := range []string{"crate.obj", "readme.txt"} {
		if _, err := os.Stat(filepath.Join(into, f)); err == nil {
			t.Fatalf("%s is not removed", f)
		}
	}
}

func TestImporter(t *testing.T) {
	root, h := withPack(t, 0)
	raw, into := filepath.Join(root, "pack", "readme.txt"), filepath.Join(root, "into")
	probed, _ := h.Call("import-shout", "probe", map[string]any{"importer": "shout", "file": raw, "format": "txt"})
	same(t, "probe", probed, map[string]any{"ok": true, "type": "text"})
	if gone, _ := h.Call("import-shout", "probe", map[string]any{"importer": "shout", "file": raw + ".gone"}); gone.(map[string]any)["ok"] != false {
		t.Fatal("probe of a missing file")
	}
	result, err := h.Call("import-shout", "import", map[string]any{"importer": "shout", "file": raw, "format": "txt", "into": into, "target": "Assets/pack",
		"options": map[string]any{"loud": true}, "item": map[string]any{"id": "readme.txt", "name": "readme", "path": "", "type": "text"},
		"source": map[string]any{"id": "pack", "kind": "pack"}, "siblings": []any{},
		"deps": []any{map[string]any{"id": "textures/wood.png", "name": "wood", "type": "texture", "assets": []any{map[string]any{"path": "Assets/pack/textures/wood.png", "type": "texture"}}, "raw": []any{}}}})
	if err != nil {
		t.Fatal(err)
	}
	same(t, "import's answer", result, map[string]any{"assets": []any{map[string]any{"path": "readme.txt", "type": "text", "main": true}, map[string]any{"path": "readme.deps.txt", "type": "text"}}, "warnings": []any{"loud"}})
	if data, _ := os.ReadFile(filepath.Join(into, "readme.txt")); string(data) != "HELLO!" {
		t.Fatalf("produced %q", data)
	}
	if data, _ := os.ReadFile(filepath.Join(into, "readme.deps.txt")); string(data) != "Assets/pack/textures/wood.png Assets/pack/x.png" {
		t.Fatalf("Dep and TargetPath: %q", data)
	}
	for _, c := range []struct {
		service, want string
		params        map[string]any
	}{
		{"import-shout", "not-found", map[string]any{"importer": "shout", "file": raw + ".gone", "into": into}},
		{"import-shout", "bad-params", map[string]any{"importer": "nope", "file": raw, "into": into}},
		{"import-nothing", "plugin-error", map[string]any{"importer": "nothing", "file": raw, "into": into, "item": map[string]any{"name": "r"}}},
	} {
		if _, err := h.Call(c.service, "import", c.params); code(err) != c.want {
			t.Fatalf("%v: %s, want %s", c.params, code(err), c.want)
		}
	}
	if probed, _ := h.Call("import-nothing", "probe", map[string]any{"importer": "nothing", "file": raw}); probed.(map[string]any)["ok"] != false {
		t.Fatal("a probe that fails is a no")
	}
}

func TestReadmeBlocksAreTheExamples(t *testing.T) {
	readme, err := os.ReadFile("README.md")
	if err != nil {
		t.Fatal(err)
	}
	var blocks []string
	for _, rest := range strings.Split(string(readme), "```go\n")[1:] {
		blocks = append(blocks, strings.SplitN(rest, "```", 2)[0])
	}
	files, _ := filepath.Glob("examples/*/main.go")
	sort.Strings(files)
	if len(blocks) < 4 || len(files) < 4 {
		t.Fatalf("%d go blocks, %d examples", len(blocks), len(files))
	}
	texts := map[string]bool{}
	for _, f := range files {
		data, _ := os.ReadFile(f)
		texts[string(data)] = true
		found := false
		for _, b := range blocks {
			found = found || b == string(data)
		}
		if !found {
			t.Fatalf("%s is not in the README", f)
		}
	}
	for _, b := range blocks {
		if !texts[b] {
			t.Fatalf("a README block is none of examples/*/main.go:\n%s", b)
		}
	}
}
