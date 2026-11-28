package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"agpu.dev/editor"
)

func TestUpper(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "a.txt")
	os.WriteFile(file, []byte("hi"), 0o644)
	h := plugin().Harness(editor.Setup{})
	result, err := h.Call("import-upper", "import", map[string]any{"importer": "upper", "file": file, "format": "txt", "into": filepath.Join(root, "out"), "item": map[string]any{"name": "a"}})
	want := map[string]any{"assets": []any{map[string]any{"path": "a.txt", "type": "text", "main": true}}, "warnings": []any{}}
	if err != nil || !reflect.DeepEqual(result, want) {
		t.Fatalf("import: %v %v", result, err)
	}
	if data, _ := os.ReadFile(filepath.Join(root, "out", "a.txt")); string(data) != "HI" {
		t.Fatalf("wrote %q", data)
	}
	probed, _ := h.Call("import-upper", "probe", map[string]any{"importer": "upper", "file": file, "format": "txt"})
	if probed.(map[string]any)["ok"] != true {
		t.Fatalf("probe: %v", probed)
	}
}
