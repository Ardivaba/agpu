// Package ui builds trees in the UI vocabulary of bus protocol v0. A Node is plain data
// ({"t": ..., ...props, "children": [...]}); one function per node type, named as on the wire, id first, then the
// main property:
//
//	ui.Column(
//		ui.Text("Hello").Title(),
//		ui.Row(ui.Button("inc", "+1"), ui.Field("say", "hi").Label("Say")).Gap(8),
//		ui.List("entities", []string{"Cube", "Light"}).Selected(0),
//	)
package ui

// Node is one node of a UI tree.
type Node map[string]any

// New makes a node of any type, for vocabulary newer than this SDK: ui.New("canvas").Prop("id", "graph").
func New(t string) Node { return Node{"t": t} }

// Prop sets any property (the renderer ignores what it does not know).
func (n Node) Prop(key string, value any) Node {
	n[key] = value
	return n
}

// Add appends children (column, row, scroll).
func (n Node) Add(children ...Node) Node {
	list, _ := n["children"].([]Node)
	n["children"] = append(list, children...)
	return n
}

// Gap is the space between the children of a column or row.
func (n Node) Gap(gap int) Node { return n.Prop("gap", gap) }

// Label is the caption of a field, number, slider or dropdown.
func (n Node) Label(label string) Node { return n.Prop("label", label) }

// Style sets a text node's style: "title", "dim" or "mono".
func (n Node) Style(style string) Node { return n.Prop("style", style) }

func (n Node) Title() Node { return n.Style("title") }
func (n Node) Dim() Node   { return n.Style("dim") }
func (n Node) Mono() Node  { return n.Style("mono") }

// Min, Max and Step bound a number.
func (n Node) Min(min float64) Node   { return n.Prop("min", min) }
func (n Node) Max(max float64) Node   { return n.Prop("max", max) }
func (n Node) Step(step float64) Node { return n.Prop("step", step) }

// Selected is the selected row of a list.
func (n Node) Selected(index int) Node { return n.Prop("selected", index) }

func container(t string, children []Node) Node {
	if children == nil {
		children = []Node{}
	}
	return Node{"t": t, "children": children}
}

func Column(children ...Node) Node { return container("column", children) }
func Row(children ...Node) Node    { return container("row", children) }
func Scroll(children ...Node) Node { return container("scroll", children) }

func Text(text string) Node { return Node{"t": "text", "text": text} }

// Button sends click.
func Button(id, text string) Node { return Node{"t": "button", "id": id, "text": text} }

// Toggle sends change (bool).
func Toggle(id, text string, value bool) Node {
	return Node{"t": "toggle", "id": id, "text": text, "value": value}
}

// Field sends change and submit (string).
func Field(id, value string) Node { return Node{"t": "field", "id": id, "value": value} }

// Number sends change (number). Optional Label, Min, Max, Step.
func Number(id string, value float64) Node { return Node{"t": "number", "id": id, "value": value} }

// Slider sends change (number).
func Slider(id string, value, min, max float64) Node {
	return Node{"t": "slider", "id": id, "value": value, "min": min, "max": max}
}

// Dropdown sends change (string).
func Dropdown(id string, options []string, value string) Node {
	if options == nil {
		options = []string{}
	}
	return Node{"t": "dropdown", "id": id, "options": options, "value": value}
}

// List sends select (index).
func List(id string, items []string) Node {
	if items == nil {
		items = []string{}
	}
	return Node{"t": "list", "id": id, "items": items}
}

func Separator() Node { return Node{"t": "separator"} }
