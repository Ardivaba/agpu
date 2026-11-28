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

	entities []editor.EntityID // ids of the rows of the entity list, as last drawn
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
	p.Subscribe("scene.changed", func(cx *cx, _ json.RawMessage) error {
		cx.Invalidate("main")
		return nil
	})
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
