package main

import (
	"reflect"
	"testing"

	"agpu.dev/editor"
)

func TestPanel(t *testing.T) {
	h := plugin().Harness(editor.Setup{})
	h.Answer("selection.get", map[string]any{"entities": []any{1}}).
		Answer("scene.isDirty", map[string]any{"dirty": false, "unsavedEdits": 0, "readOnly": false}).
		Answer("scene.components", map[string]any{"entity": 1, "components": []any{map[string]any{"index": 0, "type": "Spinner", "ordinal": 0,
			"enabled": true, "title": "Spinner", "runs": "GPU", "values": map[string]any{"Speed": 2, "Axis": []any{0, 1, 0}}}}}).
		Answer("scene.componentTypes", map[string]any{"types": []any{map[string]any{"type": "Spinner", "title": "Spinner", "category": "Motion", "runs": "GPU"}}}).
		Answer("scene.addComponent", map[string]any{"index": 1})
	tree, err := h.Render("components")
	if err != nil {
		t.Fatal(err)
	}
	header := tree["children"].([]any)[1].(map[string]any)["header"].([]any)[0]
	if !reflect.DeepEqual(header, map[string]any{"t": "badge", "text": "GPU", "color": "green"}) {
		t.Fatalf("header: %v", header)
	}
	h.Event("components", "c0.Speed", "change", 9)
	if got := h.Last("scene.setComponent"); !reflect.DeepEqual(got, map[string]any{"plugin": "test", "entity": 1.0, "index": 0.0, "field": "Speed", "value": 9.0}) {
		t.Fatalf("setComponent: %v", got)
	}
	h.Event("components", "add", "change", "Spinner")
	if got := h.Last("scene.addComponent"); !reflect.DeepEqual(got, map[string]any{"plugin": "test", "entity": 1.0, "type": "Spinner"}) {
		t.Fatalf("addComponent: %v", got)
	}
	h.Event("components", "c0.enabled", "change", false)
	if got := h.Last("scene.setComponent")["field"]; got != "enabled" {
		t.Fatalf("enabled: %v", got)
	}
}
