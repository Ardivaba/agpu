// hello-stamp: a compiled editor plugin that lives in a library (libraries/hello-library). On the bus it is
// `hello-library/hello-stamp`. It numbers texts: the service `hello-stamp.stamp` answers "#<n> <text>", and its
// panel shows how many it has stamped. The library's Python plugin (hello-notes) calls it.
package main

import (
	"fmt"

	"agpu.dev/editor"
	"agpu.dev/editor/ui"
)

// Stamp is the plugin's state; the exported fields survive a hot reload.
type Stamp struct {
	Count int    `json:"count"`
	Last  string `json:"last"`
}

type text struct {
	Text string `json:"text"`
}

type cx = editor.Cx[Stamp]

func main() {
	p := editor.New(&Stamp{})
	p.View("main", func(cx *cx) ui.Node {
		return ui.Column(
			ui.Text("Library Stamp").Title(),
			ui.Text(fmt.Sprintf("stamped: %d", cx.State.Count)),
			ui.Text("last: "+cx.State.Last).Dim(),
			ui.Button("stamp", "Stamp"),
		).Gap(6)
	})
	p.OnClick("stamp", func(cx *cx, _ editor.Event) error {
		cx.State.Count++
		cx.State.Last = fmt.Sprintf("#%d (button)", cx.State.Count)
		return nil
	})
	p.Command("hello-stamp.reset", func(cx *cx) error {
		cx.State.Count, cx.State.Last = 0, ""
		cx.Invalidate("main")
		return nil
	})
	editor.Handle(p, "hello-stamp", "stamp", func(cx *cx, in text) (text, error) {
		cx.State.Count++
		cx.State.Last = fmt.Sprintf("#%d %s", cx.State.Count, in.Text)
		cx.Invalidate("main")
		return text{Text: cx.State.Last}, nil
	})
	p.Run()
}
