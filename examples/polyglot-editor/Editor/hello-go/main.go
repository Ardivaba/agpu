// The demo plugin of the Go modules ecosystem: a counter, a shout through the next language's echo service
// (TypeScript), the scene's entities, and a line made with a module from the Go ecosystem (go-humanize).
package main

import (
	"encoding/json"
	"fmt"
	"strings"

	"agpu.dev/editor"
	"agpu.dev/editor/ui"
	"github.com/dustin/go-humanize"
)

// Hello is the plugin's state. The exported fields survive a hot reload; Counter and Shouted are shared with the six
// other hello plugins.
type Hello struct {
	Counter counter `json:"counter"`
	Shouted shouted `json:"shouted"`
	Say     string  `json:"say"`

	entities  []editor.EntityID // ids of the rows of the entity list, as last drawn
	inspected *editor.EntityID  // the entity the components view shows, as last drawn
}

// ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
// hello/count carries a counter, hello/shout a shouted. Every plugin keeps the newest value it has seen, in whatever
// order messages arrive: more resets win, then the higher count; the later shout wins (a tie goes to the greater
// name). A plugin that hears an older value answers with its own, so one that has just (re)started catches up as soon
// as it says what it has (Init below).

type counter struct {
	Count  int `json:"count"`
	Resets int `json:"resets"`
}

type shouted struct {
	Text string `json:"text"`
	From string `json:"from"`
	N    int    `json:"n"`
}

func (a counter) newerThan(b counter) bool {
	return a.Resets > b.Resets || (a.Resets == b.Resets && a.Count > b.Count)
}

func (a shouted) newerThan(b shouted) bool { return a.N > b.N || (a.N == b.N && a.From > b.From) }

func onCount(cx *cx, data json.RawMessage) error {
	var theirs counter
	if err := json.Unmarshal(data, &theirs); err != nil {
		return err
	}
	if theirs.newerThan(cx.State.Counter) {
		cx.State.Counter = theirs
		cx.Invalidate("main")
	} else if cx.State.Counter.newerThan(theirs) {
		cx.Publish("hello/count", cx.State.Counter) // the sender is behind: tell it
	}
	return nil
}

func onShout(cx *cx, data json.RawMessage) error {
	var theirs shouted
	if err := json.Unmarshal(data, &theirs); err != nil {
		return err
	}
	if theirs.newerThan(cx.State.Shouted) {
		cx.State.Shouted = theirs
		cx.Invalidate("main")
	} else if cx.State.Shouted.newerThan(theirs) {
		cx.Publish("hello/shout", cx.State.Shouted)
	}
	return nil
}

type shout struct {
	Text string `json:"text"`
}

type cx = editor.Cx[Hello]

func main() {
	p := editor.New(&Hello{})
	p.View("main", render)
	p.View("components", components)
	p.OnClick("save", func(cx *cx, _ editor.Event) error { _, err := cx.Scene.Save(); return err })
	p.OnChange("add", func(cx *cx, event editor.Event) error {
		if cx.State.inspected == nil {
			return nil
		}
		_, err := cx.Scene.AddComponent(*cx.State.inspected, event.Text())
		return err
	})
	p.OnPrefix("c", componentEvent)
	p.OnClick("inc", func(cx *cx, _ editor.Event) error {
		cx.State.Counter.Count++
		cx.Publish("hello/count", cx.State.Counter)
		return nil
	})
	p.On("say", func(cx *cx, event editor.Event) error {
		cx.State.Say = event.Text()
		return nil
	})
	p.OnClick("shout", func(cx *cx, _ editor.Event) error {
		var answer shout
		if err := cx.Call("echo-node", "shout", shout{Text: cx.State.Say}, &answer); err != nil {
			answer.Text = "echo-node: " + err.Error()
		}
		cx.State.Shouted = shouted{Text: answer.Text, From: "Go", N: cx.State.Shouted.N + 1}
		cx.Publish("hello/shout", cx.State.Shouted)
		return nil
	})
	p.OnSelect("entities", func(cx *cx, event editor.Event) error {
		row := event.Index()
		if row < 0 || row >= len(cx.State.entities) {
			return editor.Errorf("not-found", "no such row")
		}
		return cx.Selection.Set(cx.State.entities[row])
	})
	p.Command("hello-go.reset", func(cx *cx) error {
		cx.State.Counter = counter{Resets: cx.State.Counter.Resets + 1} // a reset beats every count made before it
		cx.Publish("hello/count", cx.State.Counter)
		cx.Invalidate("main")
		return nil
	})
	editor.Handle(p, "echo-go", "shout", func(_ *cx, in shout) (shout, error) {
		return shout{Text: strings.ToUpper(in.Text) + " (go)"}, nil
	})
	// Both views draw the scene: draw them again when it changes, when the selection changes, when it is saved.
	for _, topic := range []string{editor.SceneChanged, editor.SelectionChanged, editor.SceneSaved} {
		p.Subscribe(topic, func(cx *cx, _ json.RawMessage) error {
			cx.Invalidate("main")
			cx.Invalidate("components")
			return nil
		})
	}
	p.Subscribe("hello/count", onCount)
	p.Subscribe("hello/shout", onShout)
	// Connected and subscribed: say what we have; whoever has something newer answers.
	p.Init(func(cx *cx) error {
		cx.Publish("hello/count", cx.State.Counter)
		cx.Publish("hello/shout", cx.State.Shouted)
		return nil
	})
	p.Run()
}

func render(cx *cx) ui.Node {
	entities, err := cx.Scene.Entities()
	state := cx.State
	var list ui.Node
	if err != nil {
		list = ui.Text("scene: " + err.Error()).Dim()
	} else {
		names := make([]string, len(entities))
		state.entities = state.entities[:0]
		for i, entity := range entities {
			names[i] = entity.Name
			state.entities = append(state.entities, entity.ID)
		}
		list = ui.List("entities", names)
	}
	line := ""
	if state.Shouted.Text != "" {
		line = state.Shouted.Text + "  · from " + state.Shouted.From
	}
	return ui.Column(
		ui.Text("Hello from Go").Title(),
		ui.Text(fmt.Sprintf("count: %d", state.Counter.Count)),
		ui.Button("inc", "+1"),
		ui.Field("say", state.Say).Label("Say"),
		ui.Button("shout", "Shout (through TypeScript)"),
		ui.Text(line),
		ui.Separator(),
		list,
		ui.Text(fmt.Sprintf("humanize: the %s click is next; %s bytes typed", humanize.Ordinal(state.Counter.Count+1), humanize.Comma(int64(len(state.Say))))).Dim(),
	).Gap(6)
}

// ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

var runsColor = map[string]string{"GPU": "green", "CPU": "blue", "Mixed": "purple"}

func components(cx *cx) ui.Node {
	rows, err := componentRows(cx)
	if err != nil {
		rows = append(rows, ui.Value("Scene", err.Error()).Warn())
	}
	return ui.Column(rows...).Gap(6)
}

func componentRows(cx *cx) ([]ui.Node, error) {
	dirty, err := cx.Scene.IsDirty()
	if err != nil {
		return nil, err
	}
	badge := ui.Badge("saved").Color("green")
	if dirty.Dirty {
		badge = ui.Badge(fmt.Sprintf("%d unsaved", dirty.UnsavedEdits)).Color("yellow")
	}
	rows := []ui.Node{ui.Row(ui.Text("Components (Go)").Title(), ui.Spacer(), badge, ui.Button("save", "Save").Ghost()).Gap(6)}
	selected, err := cx.Selection.Get()
	if err != nil {
		return rows, err
	}
	if len(selected) == 0 {
		cx.State.inspected = nil
		return append(rows, ui.Value("Entity", "none selected").Dim()), nil
	}
	entity := selected[0]
	cx.State.inspected = &entity
	about, err := cx.Scene.Get(entity)
	if err != nil {
		return rows, err
	}
	rows = append(rows, ui.Value("Entity", about.Name))
	list, err := cx.Scene.Components(entity)
	if err != nil {
		return rows, err
	}
	for _, c := range list {
		fields := []ui.Node{}
		for _, name := range c.Values.Keys {
			fields = append(fields, valueRow(c.Index, name, c.Values.Map[name]))
		}
		fields = append(fields, ui.Button(fmt.Sprintf("c%d.remove", c.Index), "Remove").Danger())
		color := runsColor[c.Runs]
		if color == "" {
			color = "gray"
		}
		rows = append(rows, ui.Section(fmt.Sprintf("c%d", c.Index), c.Title, fields...).Header(
			ui.Badge(c.Runs).Color(color), ui.Toggle(fmt.Sprintf("c%d.enabled", c.Index), "", c.Enabled)))
	}
	types, err := cx.Scene.ComponentTypes()
	if err != nil {
		return rows, err
	}
	options := []ui.PickerOption{}
	for _, t := range types {
		option := ui.Option(t.Type).Text(t.Title).Detail(t.Category).Badge(t.Runs)
		if color := runsColor[t.Runs]; color != "" {
			option = option.Color(color)
		}
		options = append(options, option)
	}
	return append(rows, ui.Picker("add", "Add component", options...).Placeholder("Search components")), nil
}

// valueRow is one value of a component: a toggle, number, vector / colour or field by its JSON type.
func valueRow(index int, field string, raw json.RawMessage) ui.Node {
	id := fmt.Sprintf("c%d.%s", index, field)
	var value any
	json.Unmarshal(raw, &value)
	switch v := value.(type) {
	case bool:
		return ui.Toggle(id, field, v)
	case float64:
		return ui.Number(id, v).Label(field)
	case string:
		return ui.Field(id, v).Label(field)
	case []any:
		numbers := make([]float64, 0, len(v))
		for _, n := range v {
			if number, ok := n.(float64); ok {
				numbers = append(numbers, number)
			}
		}
		if len(numbers) == len(v) && len(v) >= 2 && len(v) <= 4 {
			if strings.Contains(strings.ToLower(field), "color") {
				return ui.Color(id, numbers...).Label(field)
			}
			return ui.Vector(id, numbers...).Label(field)
		}
	}
	return ui.Value(field, string(raw))
}

// componentEvent handles the components view's rows: c<index>.<field> (change), c<index>.enabled, c<index>.remove.
func componentEvent(cx *cx, event editor.Event) error {
	index, field, ok := ui.Indexed(event.ID, "c")
	if !ok || cx.State.inspected == nil {
		return nil
	}
	switch {
	case field == "remove" && event.Kind == "click":
		return cx.Scene.RemoveComponent(*cx.State.inspected, editor.At(index))
	case field != "" && event.Kind == "change":
		return cx.Scene.SetComponent(*cx.State.inspected, editor.At(index), field, event.Any())
	}
	return nil // the section opened or closed: for information only
}
