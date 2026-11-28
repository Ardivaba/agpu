package ui

import (
	"encoding/json"
	"testing"
)

func TestTreeShape(t *testing.T) {
	tree := Column(
		Text("Hello").Title(),
		Row(Button("inc", "+1"), Field("say", "hi").Label("Say")).Gap(8),
		List("entities", nil).Selected(0),
		Scroll(),
	)
	got, err := json.Marshal(tree)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"children":[{"style":"title","t":"text","text":"Hello"},` +
		`{"children":[{"id":"inc","t":"button","text":"+1"},{"id":"say","label":"Say","t":"field","value":"hi"}],"gap":8,"t":"row"},` +
		`{"id":"entities","items":[],"selected":0,"t":"list"},{"children":[],"t":"scroll"}],"t":"column"}`
	if string(got) != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
}
