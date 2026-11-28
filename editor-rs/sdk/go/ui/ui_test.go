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

func TestV01Nodes(t *testing.T) {
	section := Section("s", "Spinner",
		Vector("v", 1, 2, 3).Label("Axis").Labels("A", "B", "C").Step(0.1).Min(-1).Max(1).MixedEach(false, true, false),
		Color("c", 1, 0.5, 0).Label("Tint"),
		Picker("p", "Add", Option("Spinner").Detail("Motion").Badge("GPU").Color("green"), Option("Bouncer")).Label("Type").Search(false).Placeholder("Find").Wide(),
		Value("Entity", "Cube").Live().Badge("GPU").Color("green"),
		Spacer(),
		New("meter").Prop("value", 0.5),
	).Open(false).Header(Badge("GPU").Color("green"), Toggle("s.enabled", "", true))
	got, _ := json.Marshal(section)
	want := `{"children":[{"id":"v","label":"Axis","labels":["A","B","C"],"max":1,"min":-1,"mixed":[false,true,false],"step":0.1,"t":"vector","value":[1,2,3]},` +
		`{"id":"c","label":"Tint","t":"color","value":[1,0.5,0]},` +
		`{"id":"p","label":"Type","options":[{"badge":"GPU","color":"green","detail":"Motion","text":"Spinner","value":"Spinner"},{"text":"Bouncer","value":"Bouncer"}],"placeholder":"Find","search":false,"t":"picker","text":"Add","wide":true},` +
		`{"badge":"GPU","color":"green","label":"Entity","style":"live","t":"value","text":"Cube"},{"t":"spacer"},{"t":"meter","value":0.5}],` +
		`"header":[{"color":"green","t":"badge","text":"GPU"},{"id":"s.enabled","t":"toggle","text":"","value":true}],"id":"s","open":false,"t":"section","title":"Spinner"}`
	if string(got) != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	v0 := Column(
		Number("n", 2).Slider().Integer().Mixed(true),
		Slider("w", 0.5, 0, 1).Width(120),
		Toggle("t", "On", false).Mixed(true),
		Field("f", "").Placeholder("type here"),
		Button("g", "Ghost").Ghost(), Button("d", "Delete").Danger(),
		ListOf("l", Item("Cube").Detail("box").Badge("GPU").Color("green").Badges(Badge("2").Color("blue")), Item("Sun")).SelectedMany(0, 1).Multi(),
	)
	got, _ = json.Marshal(v0["children"])
	want = `[{"id":"n","integer":true,"mixed":true,"slider":true,"t":"number","value":2},{"id":"w","max":1,"min":0,"t":"slider","value":0.5,"width":120},` +
		`{"id":"t","mixed":true,"t":"toggle","text":"On","value":false},{"id":"f","placeholder":"type here","t":"field","value":""},` +
		`{"id":"g","style":"ghost","t":"button","text":"Ghost"},{"id":"d","style":"danger","t":"button","text":"Delete"},` +
		`{"id":"l","items":[{"badge":"GPU","badges":[{"color":"blue","text":"2"}],"color":"green","detail":"box","text":"Cube"},{"text":"Sun"}],"multi":true,"selected":[0,1],"t":"list"}]`
	if string(got) != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	for id, want := range map[string][3]any{"c3.Speed": {3, "Speed", true}, "c3": {3, "", true}, "count": {-1, "", false}, "c": {-1, "", false}} {
		index, field, ok := Indexed(id, "c")
		if [3]any{index, field, ok} != want {
			t.Fatalf("Indexed(%q) = %v %v %v", id, index, field, ok)
		}
	}
}
