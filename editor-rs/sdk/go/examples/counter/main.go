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
