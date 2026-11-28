// A components panel: the selected entity's components, with the v0.1 scene methods and nodes.
package main

import (
	"encoding/json"
	"fmt"

	"agpu.dev/editor"
	"agpu.dev/editor/ui"
)

type Panel struct {
	entity *editor.EntityID // the entity on screen (unexported: not kept across a reload)
}

type cx = editor.Cx[Panel]

var runs = map[string]string{"GPU": "green", "CPU": "blue", "Mixed": "purple"}

func plugin() *editor.Plugin[Panel] {
	p := editor.New(&Panel{})
	p.View("components", draw)
	p.OnClick("save", func(cx *cx, _ editor.Event) error { _, err := cx.Scene.Save(); return err })
	p.OnChange("add", func(cx *cx, event editor.Event) error {
		if cx.State.entity == nil {
			return nil
		}
		_, err := cx.Scene.AddComponent(*cx.State.entity, event.Text())
		return err
	})
	// ids made at run time: c<index>.<field>, c<index>.enabled, c<index>.remove
	p.OnPrefix("c", func(cx *cx, event editor.Event) error {
		index, field, ok := ui.Indexed(event.ID, "c")
		if !ok || cx.State.entity == nil {
			return nil
		}
		switch {
		case field == "remove" && event.Kind == "click":
			return cx.Scene.RemoveComponent(*cx.State.entity, editor.At(index))
		case field != "" && event.Kind == "change":
			return cx.Scene.SetComponent(*cx.State.entity, editor.At(index), field, event.Any())
		}
		return nil
	})
	for _, topic := range []string{editor.SceneChanged, editor.SelectionChanged, editor.SceneSaved} {
		p.Subscribe(topic, func(cx *cx, _ json.RawMessage) error { cx.Invalidate("components"); return nil })
	}
	return p
}

func draw(cx *cx) ui.Node {
	rows, err := rowsOf(cx)
	if err != nil {
		rows = append(rows, ui.Value("Scene", err.Error()).Warn())
	}
	return ui.Column(rows...).Gap(6)
}

func rowsOf(cx *cx) ([]ui.Node, error) {
	dirty, err := cx.Scene.IsDirty()
	if err != nil {
		return nil, err
	}
	badge := ui.Badge("saved").Color("green")
	if dirty.Dirty {
		badge = ui.Badge(fmt.Sprintf("%d unsaved", dirty.UnsavedEdits)).Color("yellow")
	}
	rows := []ui.Node{ui.Row(ui.Text("Components").Title(), ui.Spacer(), badge, ui.Button("save", "Save").Ghost())}
	selected, err := cx.Selection.Get()
	if err != nil || len(selected) == 0 {
		cx.State.entity = nil
		return append(rows, ui.Value("Entity", "none selected").Dim()), err
	}
	entity := selected[0]
	cx.State.entity = &entity
	components, err := cx.Scene.Components(entity)
	if err != nil {
		return rows, err
	}
	for _, c := range components {
		fields := []ui.Node{}
		for _, name := range c.Values.Keys {
			var number float64
			if id := fmt.Sprintf("c%d.%s", c.Index, name); json.Unmarshal(c.Values.Map[name], &number) == nil {
				fields = append(fields, ui.Number(id, number).Label(name))
			} else {
				fields = append(fields, ui.Value(name, string(c.Values.Map[name])))
			}
		}
		fields = append(fields, ui.Button(fmt.Sprintf("c%d.remove", c.Index), "Remove").Danger())
		color := runs[c.Runs]
		if color == "" {
			color = "gray"
		}
		rows = append(rows, ui.Section(fmt.Sprintf("c%d", c.Index), c.Title, fields...).Header(
			ui.Badge(c.Runs).Color(color), ui.Toggle(fmt.Sprintf("c%d.enabled", c.Index), "", c.Enabled)))
	}
	types, err := cx.Scene.ComponentTypes()
	options := []ui.PickerOption{}
	for _, t := range types {
		options = append(options, ui.Option(t.Type).Text(t.Title).Detail(t.Category).Badge(t.Runs))
	}
	return append(rows, ui.Picker("add", "Add component", options...)), err
}

func main() { plugin().Run() }
