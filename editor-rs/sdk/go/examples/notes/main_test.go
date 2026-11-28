package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"agpu.dev/editor"
)

func TestNotes(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "a.txt"), []byte("hi"), 0o644)
	os.Mkdir(filepath.Join(root, "c"), 0o755)
	h := plugin().Harness(editor.Setup{})
	opened, err := h.Call("source-notes", "open", map[string]any{"kind": "notes", "location": root, "options": map[string]any{}, "cache": filepath.Join(root, "c")})
	if err != nil {
		t.Fatal(err)
	}
	handle := opened.(map[string]any)["handle"]
	listed, _ := h.Call("source-notes", "list", map[string]any{"handle": handle, "path": ""})
	if id := listed.(map[string]any)["items"].([]any)[0].(map[string]any)["id"]; id != "a.txt" {
		t.Fatalf("list: %v", listed)
	}
	fetched, err := h.Call("source-notes", "fetch", map[string]any{"handle": handle, "ids": []any{"a.txt"}, "into": filepath.Join(root, "out")})
	want := map[string]any{"files": []any{map[string]any{"id": "a.txt", "path": "a.txt", "format": "txt", "role": "main"}}}
	if err != nil || !reflect.DeepEqual(fetched, want) {
		t.Fatalf("fetch: %v %v", fetched, err)
	}
}
