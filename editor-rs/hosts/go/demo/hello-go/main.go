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

// Hello is the plugin's state. The exported fields survive a hot reload.
type Hello struct {
	Count int    `json:"count"`
	Say   string `json:"say"`

	answer   string            // the echo service's last answer
	entities []editor.EntityID // ids of the rows of the entity list, as last drawn
}

type shout struct {
	Text string `json:"text"`
}

type cx = editor.Cx[Hello]

func main() {
	p := editor.New(&Hello{})
	p.View("main", render)
	p.OnClick("inc", func(cx *cx, _ editor.Event) error {
		cx.State.Count++ // inc
		return nil
	})
	p.On("say", func(cx *cx, event editor.Event) error {
		cx.State.Say = event.Text()
		return nil
	})
	p.OnClick("shout", func(cx *cx, _ editor.Event) error {
		var answer shout
		if err := cx.Call("echo-node", "shout", shout{Text: cx.State.Say}, &answer); err != nil {
			cx.State.answer = "echo-node: " + err.Error()
		} else {
			cx.State.answer = answer.Text
		}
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
		cx.State.Count = 0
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
	return ui.Column(
		ui.Text("Hello from Go").Title(),
		ui.Text(fmt.Sprintf("count: %d", state.Count)),
		ui.Button("inc", "+1"),
		ui.Field("say", state.Say).Label("Say"),
		ui.Button("shout", "Shout (through TypeScript)"),
		ui.Text(state.answer),
		ui.Separator(),
		list,
		ui.Text(fmt.Sprintf("humanize: the %s click is next; %s bytes typed", humanize.Ordinal(state.Count+1), humanize.Comma(int64(len(state.Say))))).Dim(),
	).Gap(6)
}
