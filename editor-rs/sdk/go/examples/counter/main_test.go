package main

import (
	"reflect"
	"testing"

	"agpu.dev/editor"
)

func TestCounter(t *testing.T) {
	h := plugin().Harness(editor.Setup{})
	h.Event("main", "inc", "click", nil)
	tree, _ := h.Render("main")
	if text := tree["children"].([]any)[0].(map[string]any)["text"]; text != "count: 1" {
		t.Fatalf("tree: %v", tree)
	}
	if got, _ := h.Call("echo", "shout", map[string]any{"text": "hi"}); !reflect.DeepEqual(got, map[string]any{"text": "HI"}) {
		t.Fatalf("shout: %v", got)
	}
	if h.Last("bus.subscribe")["topic"] != editor.SceneChanged {
		t.Fatalf("subscribed: %v", h.Sent())
	}
}
