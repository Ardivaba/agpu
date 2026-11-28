package editor

import (
	"bytes"
	"encoding/json"
)

// EntityID is an entity's id as the editor gave it (a number or a string: plugins hold ids, never pointers).
type EntityID struct{ raw json.RawMessage }

func (e EntityID) MarshalJSON() ([]byte, error) {
	if len(e.raw) == 0 {
		return []byte("null"), nil
	}
	return e.raw, nil
}

func (e *EntityID) UnmarshalJSON(data []byte) error {
	e.raw = append(json.RawMessage(nil), data...)
	return nil
}

func (e EntityID) String() string {
	var text string
	if json.Unmarshal(e.raw, &text) == nil {
		return text
	}
	return string(e.raw)
}

// Equal reports whether two ids name the same entity.
func (e EntityID) Equal(other EntityID) bool { return bytes.Equal(e.raw, other.raw) }

// ID makes an EntityID from a number or a string.
func ID(value any) EntityID {
	raw, _ := json.Marshal(value)
	return EntityID{raw}
}

// EntitySummary is a row of scene.entities.
type EntitySummary struct {
	ID         EntityID `json:"id"`
	Name       string   `json:"name"`
	Components []string `json:"components"`
}

// Entity is the answer of scene.get.
type Entity struct {
	ID       EntityID   `json:"id"`
	Name     string     `json:"name"`
	Position [3]float64 `json:"position"`
	// Component name -> its fields.
	Components map[string]map[string]any `json:"components"`
}

// caller is how the typed API reaches the editor: directly (Editor from Background) or giving up the state's lock
// while waiting (inside a handler).
type caller interface {
	request(method string, params map[string]any, out any) error
	notify(method string, params map[string]any)
}

// Editor is typed access to the editor. Requests block the calling goroutine until the editor answers; the SDK
// keeps reading and serving meanwhile. A handler's Cx has all of it (cx.Scene.Entities(), cx.Call(...)).
type Editor struct {
	// Log writes lines to the editor's console.
	Log Log
	// Scene reads and writes entities (capabilities scene.read / scene.write).
	Scene Scene
	// Selection reads and sets the selected entities.
	Selection Selection
	// Commands runs editor commands.
	Commands Commands
	c        caller
}

func newEditor(c caller) Editor {
	return Editor{Log: Log{c}, Scene: Scene{c}, Selection: Selection{c}, Commands: Commands{c}, c: c}
}

// Request is a raw request: Request("scene.entities", nil, &out). The plugin's id is added to the params.
func (e *Editor) Request(method string, params map[string]any, out any) error {
	return e.c.request(method, params, out)
}

// Notify is a raw notification (no answer).
func (e *Editor) Notify(method string, params map[string]any) { e.c.notify(method, params) }

// Call calls a service another plugin provides (in any language); it must be listed under "uses" in plugin.json.
// The answer is decoded into out (a pointer, or nil).
func (e *Editor) Call(service, method string, params any, out any) error {
	return e.c.request("bus.call", map[string]any{"service": service, "method": method, "params": params}, out)
}

// Publish publishes to a topic (plugin topics contain a "/").
func (e *Editor) Publish(topic string, data any) {
	e.c.notify("bus.publish", map[string]any{"topic": topic, "data": data})
}

// Subscribe subscribes at run time; deliveries go to the handler registered with Plugin.Subscribe for that topic.
func (e *Editor) Subscribe(topic string) error {
	return e.c.request("bus.subscribe", map[string]any{"topic": topic}, nil)
}

// Invalidate asks the editor to render a view again.
func (e *Editor) Invalidate(view string) { e.c.notify("ui.invalidate", map[string]any{"view": view}) }

type Log struct{ c caller }

func (l Log) write(level, text string) {
	l.c.notify("log.write", map[string]any{"level": level, "text": text})
}
func (l Log) Info(text string)  { l.write("info", text) }
func (l Log) Warn(text string)  { l.write("warn", text) }
func (l Log) Error(text string) { l.write("error", text) }

type Scene struct{ c caller }

// Entities lists the scene (needs scene.read).
func (s Scene) Entities() ([]EntitySummary, error) {
	var out struct {
		Entities []EntitySummary `json:"entities"`
	}
	err := s.c.request("scene.entities", nil, &out)
	return out.Entities, err
}

// Get reads one entity (needs scene.read).
func (s Scene) Get(entity EntityID) (Entity, error) {
	var out Entity
	err := s.c.request("scene.get", map[string]any{"entity": entity}, &out)
	return out, err
}

// Set changes an entity in one undoable step (needs scene.write). changes holds any of "name", "position",
// "component" + "field" + "value".
func (s Scene) Set(entity EntityID, changes map[string]any) error {
	params := map[string]any{"entity": entity}
	for key, value := range changes {
		params[key] = value
	}
	return s.c.request("scene.set", params, nil)
}

func (s Scene) Rename(entity EntityID, name string) error {
	return s.Set(entity, map[string]any{"name": name})
}

func (s Scene) SetPosition(entity EntityID, position [3]float64) error {
	return s.Set(entity, map[string]any{"position": position})
}

func (s Scene) SetField(entity EntityID, component, field string, value any) error {
	return s.Set(entity, map[string]any{"component": component, "field": field, "value": value})
}

type Selection struct{ c caller }

func (s Selection) Get() ([]EntityID, error) {
	var out struct {
		Entities []EntityID `json:"entities"`
	}
	err := s.c.request("selection.get", nil, &out)
	return out.Entities, err
}

func (s Selection) Set(entities ...EntityID) error {
	if entities == nil {
		entities = []EntityID{}
	}
	return s.c.request("selection.set", map[string]any{"entities": entities}, nil)
}

type Commands struct{ c caller }

func (c Commands) Run(command string) error {
	return c.c.request("commands.run", map[string]any{"command": command}, nil)
}
