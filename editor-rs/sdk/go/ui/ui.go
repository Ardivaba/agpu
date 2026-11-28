// Package ui builds trees in the UI vocabulary of bus protocol v0 and its v0.1 additions. A Node is plain data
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

// ---- v0.1 vocabulary (CONTRACT.md, "UI vocabulary v0.1 additions") ----

// Section is a collapsible section: children below a title row, Header nodes at the right of it (badges, toggles,
// buttons, a picker). It sends toggle (bool: now open); the editor keeps the open state itself.
func Section(id, title string, children ...Node) Node {
	if children == nil {
		children = []Node{}
	}
	return Node{"t": "section", "id": id, "title": title, "children": children}
}

// Open says how a section starts (default open).
func (n Node) Open(open bool) Node { return n.Prop("open", open) }

// Header sets the nodes drawn at the right of a section's title row.
func (n Node) Header(nodes ...Node) Node {
	if nodes == nil {
		nodes = []Node{}
	}
	return n.Prop("header", nodes)
}

// Badge is a small coloured label. Color: green, blue, purple, red, yellow, orange, gray or #rrggbb (the editor uses
// green = GPU, blue = CPU, purple = Mixed).
func Badge(text string) Node { return Node{"t": "badge", "text": text} }

// Color sets a badge's, value's or list item's colour.
func (n Node) Color(color string) Node { return n.Prop("color", color) }

// Vector is 2 to 4 numbers in a row, each scrubbed by its label. It sends change (the whole array).
func Vector(id string, value ...float64) Node {
	return Node{"t": "vector", "id": id, "value": numbers(value)}
}

// Color is a colour swatch: [r, g, b] or [r, g, b, a], 0..1. It sends change (an array of the same length).
func Color(id string, value ...float64) Node {
	return Node{"t": "color", "id": id, "value": numbers(value)}
}

func numbers(value []float64) []float64 {
	if value == nil {
		return []float64{}
	}
	return value
}

// Labels names a vector's numbers (default X Y Z W).
func (n Node) Labels(labels ...string) Node { return n.Prop("labels", labels) }

// MixedEach marks the numbers of a vector that differ across a multi-selection (shown as a dash).
func (n Node) MixedEach(mixed ...bool) Node { return n.Prop("mixed", mixed) }

// Mixed marks a number or toggle whose value differs across a multi-selection.
func (n Node) Mixed(mixed bool) Node { return n.Prop("mixed", mixed) }

// PickerOption is one option of a Picker: the value its change event carries, and what the row shows.
type PickerOption map[string]any

// Option makes a picker option; its text is the value unless Text says otherwise.
func Option(value string) PickerOption { return PickerOption{"value": value, "text": value} }

func (o PickerOption) Text(text string) PickerOption     { o["text"] = text; return o }
func (o PickerOption) Detail(detail string) PickerOption { o["detail"] = detail; return o }
func (o PickerOption) Badge(badge string) PickerOption   { o["badge"] = badge; return o }
func (o PickerOption) Color(color string) PickerOption   { o["color"] = color; return o }

// Picker is a button that opens a searchable list. Text is the caption (the current choice, or an action such as
// "Add component"). It sends change (the option's value).
func Picker(id, text string, options ...PickerOption) Node {
	if options == nil {
		options = []PickerOption{}
	}
	return Node{"t": "picker", "id": id, "text": text, "options": options}
}

// Search turns a picker's search box on or off (default on).
func (n Node) Search(search bool) Node { return n.Prop("search", search) }

// Placeholder is grey text in an empty field or in a picker's search box.
func (n Node) Placeholder(placeholder string) Node { return n.Prop("placeholder", placeholder) }

// Wide makes a picker's list wider.
func (n Node) Wide() Node { return n.Prop("wide", true) }

// Value is a read-only labelled value in line with the editable rows.
func Value(label, text string) Node { return Node{"t": "value", "label": label, "text": text} }

func (n Node) Live() Node { return n.Style("live") }
func (n Node) Warn() Node { return n.Style("warn") }

// Badge on a value or a list item: a small label at its right.
func (n Node) Badge(badge string) Node { return n.Prop("badge", badge) }

// Spacer takes the free room of a row.
func Spacer() Node { return Node{"t": "spacer"} }

// ---- v0.1 props of the v0 nodes ----

// Slider draws a number with Min and Max as a box to type in plus a track.
func (n Node) Slider() Node { return n.Prop("slider", true) }

// Integer makes a number hold whole numbers.
func (n Node) Integer() Node { return n.Prop("integer", true) }

// Ghost and Danger are a button's styles.
func (n Node) Ghost() Node  { return n.Style("ghost") }
func (n Node) Danger() Node { return n.Style("danger") }

// Width in points (v0.2): a slider inside a row gets no room without one; also meter and spark.
func (n Node) Width(width float64) Node { return n.Prop("width", width) }

// ListItem is a list row with more than its text.
type ListItem map[string]any

// Item makes a list row.
func Item(text string) ListItem { return ListItem{"text": text} }

func (i ListItem) Detail(detail string) ListItem { i["detail"] = detail; return i }
func (i ListItem) Badge(badge string) ListItem   { i["badge"] = badge; return i }
func (i ListItem) Color(color string) ListItem   { i["color"] = color; return i }

// Badges adds small labels to a row (ui.Badge nodes: their text and colour).
func (i ListItem) Badges(badges ...Node) ListItem {
	made := make([]map[string]any, 0, len(badges))
	for _, b := range badges {
		one := map[string]any{"text": b["text"]}
		if color, ok := b["color"]; ok {
			one["color"] = color
		}
		made = append(made, one)
	}
	i["badges"] = made
	return i
}

// ListOf is a list whose rows are ListItems. It sends select (index); with Multi, Cmd-click and Shift-click send
// {index, mode: "toggle" | "range"}.
func ListOf(id string, items ...ListItem) Node {
	if items == nil {
		items = []ListItem{}
	}
	return Node{"t": "list", "id": id, "items": items}
}

// SelectedMany selects several rows of a list.
func (n Node) SelectedMany(indices ...int) Node {
	if indices == nil {
		indices = []int{}
	}
	return n.Prop("selected", indices)
}

// Multi lets a list's rows be picked with Cmd-click and Shift-click.
func (n Node) Multi() Node { return n.Prop("multi", true) }

// Indexed splits an id made at run time: Indexed("c3.Speed", "c") is 3, "Speed", true; Indexed("c3", "c") is 3, "",
// true; anything else -1, "", false. For rows of generated widgets (see Plugin.OnPrefix).
func Indexed(id, prefix string) (int, string, bool) {
	if len(id) <= len(prefix) || id[:len(prefix)] != prefix {
		return -1, "", false
	}
	rest, field := id[len(prefix):], ""
	for i := 0; i < len(rest); i++ {
		if rest[i] == '.' {
			rest, field = rest[:i], rest[i+1:]
			break
		}
	}
	index := 0
	for i := 0; i < len(rest); i++ {
		if rest[i] < '0' || rest[i] > '9' {
			return -1, "", false
		}
		index = index*10 + int(rest[i]-'0')
	}
	if rest == "" {
		return -1, "", false
	}
	return index, field, true
}
