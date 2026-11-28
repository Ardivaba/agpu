package editor

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// The editor's own topics (Plugin.Subscribe); plugin topics are anything containing a "/".
const (
	SceneChanged     = "scene.changed"     // SceneChange: {entity, plugin, what}
	SelectionChanged = "selection.changed" // SelectionChange: {entities}
	SceneSaved       = "scene.saved"       // SceneSave: {path, plugin?}
	AssetsChanged    = "assets.changed"    // AssetsChange: {changes: [{path, kind}], total}
	AssetsProgress   = "assets/progress"   // AssetProgress: published by the asset registry for every operation
)

// SceneChange is the data of SceneChanged.
type SceneChange struct {
	Entity *EntityID `json:"entity,omitempty"`
	Plugin string    `json:"plugin,omitempty"`
	What   string    `json:"what,omitempty"`
}

// SelectionChange is the data of SelectionChanged.
type SelectionChange struct {
	Entities []EntityID `json:"entities"`
}

// SceneSave is the data of SceneSaved.
type SceneSave struct {
	Path   string `json:"path"`
	Plugin string `json:"plugin,omitempty"`
}

// AssetChange is one entry of AssetsChange: Kind is added, modified or removed.
type AssetChange struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
}

// AssetsChange is the data of AssetsChanged.
type AssetsChange struct {
	Changes []AssetChange `json:"changes"`
	Total   int           `json:"total"`
}

// AssetProgress is the data of AssetsProgress: Op is import, restore, reimport or browse; Stage describe, fetch,
// import, write, done or failed.
type AssetProgress struct {
	Op      string  `json:"op"`
	Source  string  `json:"source"`
	Item    string  `json:"item,omitempty"`
	Stage   string  `json:"stage"`
	Done    float64 `json:"done"`
	Total   float64 `json:"total"`
	Message string  `json:"message,omitempty"`
}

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
	// Component name -> its fields (the first component of each type).
	Components map[string]map[string]any `json:"components"`
	// v0.1
	Rotation *[4]float64 `json:"rotation,omitempty"`
	Scale    *[3]float64 `json:"scale,omitempty"`
	Mesh     string      `json:"mesh,omitempty"`
	Material string      `json:"material,omitempty"`
	Visible  *bool       `json:"visible,omitempty"`
	// Every component in order.
	List []ComponentInfo `json:"list,omitempty"`
}

// ComponentInfo is one component of an entity (scene.components). Runs: GPU, CPU, Mixed or ?. Values: the authored
// values, the type's default where nothing is authored. Raw is the whole JSON object as it came.
type ComponentInfo struct {
	Index   int             `json:"index"`
	Type    string          `json:"type"`
	Ordinal int             `json:"ordinal"`
	Enabled bool            `json:"enabled"`
	Title   string          `json:"title"`
	Runs    string          `json:"runs"`
	Values  Object          `json:"values"`
	Raw     json.RawMessage `json:"-"`
}

// Object is a JSON object whose members keep the order the editor sent them in: range over Keys, read Map.
type Object struct {
	Keys []string
	Map  map[string]json.RawMessage
}

func (o *Object) UnmarshalJSON(data []byte) error {
	o.Map = map[string]json.RawMessage{}
	o.Keys = nil
	decoder := json.NewDecoder(bytes.NewReader(data))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return fmt.Errorf("values: an object is needed")
	}
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return err
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return err
		}
		name, _ := key.(string)
		if _, seen := o.Map[name]; !seen {
			o.Keys = append(o.Keys, name)
		}
		o.Map[name] = value
	}
	return nil
}

func (o Object) MarshalJSON() ([]byte, error) {
	var b strings.Builder
	b.WriteByte('{')
	for i, key := range o.Keys {
		if i > 0 {
			b.WriteByte(',')
		}
		name, _ := json.Marshal(key)
		b.Write(name)
		b.WriteByte(':')
		b.Write(o.Map[key])
	}
	b.WriteByte('}')
	return []byte(b.String()), nil
}

// FieldInfo is one field of a component type. Kind: property or state.
type FieldInfo struct {
	Name        string          `json:"name"`
	Type        string          `json:"type"`
	Kind        string          `json:"kind"`
	Default     json.RawMessage `json:"default"`
	Title       string          `json:"title"`
	Min         *float64        `json:"min,omitempty"`
	Max         *float64        `json:"max,omitempty"`
	Step        *float64        `json:"step,omitempty"`
	Color       bool            `json:"color,omitempty"`
	Group       string          `json:"group,omitempty"`
	Description string          `json:"description,omitempty"`
}

// ComponentType is a component type of the project (scene.componentTypes).
type ComponentType struct {
	Type        string            `json:"type"`
	Title       string            `json:"title"`
	Category    string            `json:"category"`
	Runs        string            `json:"runs"`
	Description string            `json:"description"`
	File        string            `json:"file"`
	Events      []json.RawMessage `json:"events"`
	Fields      []FieldInfo       `json:"fields"`
	Raw         json.RawMessage   `json:"-"`
}

// SaveResult is the answer of scene.save: Saved is false when the file already said the same.
type SaveResult struct {
	Saved bool   `json:"saved"`
	Path  string `json:"path,omitempty"`
}

// DirtyState is the answer of scene.isDirty.
type DirtyState struct {
	Dirty        bool `json:"dirty"`
	UnsavedEdits int  `json:"unsavedEdits"`
	ReadOnly     bool `json:"readOnly"`
}

// AssetEntry is one file of the project as the asset browser sees it (assets.list, assets.get). Raw has
// everything else assets.get answers (usedByList, scene, component, plugin, definition).
type AssetEntry struct {
	Path     string          `json:"path"`
	Name     string          `json:"name"`
	Type     string          `json:"type"`
	Size     int64           `json:"size"`
	Modified float64         `json:"modified"`
	UsedBy   int             `json:"usedBy"`
	Runs     string          `json:"runs,omitempty"`
	Title    string          `json:"title,omitempty"`
	Raw      json.RawMessage `json:"-"`
}

// AssetList is the answer of assets.list.
type AssetList struct {
	Assets []AssetEntry `json:"assets"`
	Total  int          `json:"total"`
}

// AssetQuery narrows assets.list. Type: folder scene component model mesh material texture sound shader plugin font
// project text other; Folder: everything under it; Query: words that must all be in the path; Limit: default 500.
type AssetQuery struct {
	Type   string `json:"type,omitempty"`
	Folder string `json:"folder,omitempty"`
	Query  string `json:"query,omitempty"`
	Limit  int    `json:"limit,omitempty"`
	Hidden bool   `json:"hidden,omitempty"`
}

// Component says which component of an entity: its index in the entity's list (At), or its type with an ordinal
// (Of: which instance of that type, 0 = the first).
type Component struct {
	index   int
	typ     string
	ordinal int
}

// At is the component at this index of the entity's list.
func At(index int) Component { return Component{index: index} }

// Of is the ordinal-th component of this type (0 = the first).
func Of(typeName string, ordinal int) Component {
	return Component{index: -1, typ: typeName, ordinal: ordinal}
}

func (c Component) into(params map[string]any) map[string]any {
	if c.typ != "" {
		params["type"] = c.typ
		if c.ordinal != 0 {
			params["ordinal"] = c.ordinal
		}
	} else {
		params["index"] = c.index
	}
	return params
}

// NewEntity is what scene.createEntity makes. Mesh: a mesh of the scene or a primitive (box, sphere, capsule,
// cylinder, plane); Rotation: a quaternion x, y, z, w; Components: {"type": "Spinner", "Speed": 90}, ...
type NewEntity struct {
	Name       string           `json:"name,omitempty"`
	Mesh       string           `json:"mesh,omitempty"`
	Material   string           `json:"material,omitempty"`
	Position   *[3]float64      `json:"position,omitempty"`
	Rotation   *[4]float64      `json:"rotation,omitempty"`
	Scale      *[3]float64      `json:"scale,omitempty"`
	Components []map[string]any `json:"components,omitempty"`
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
	// Assets lists the project's files as the asset browser sees them (capability assets.read).
	Assets Assets
	c      caller
}

func newEditor(c caller) Editor {
	return Editor{Log: Log{c}, Scene: Scene{c}, Selection: Selection{c}, Commands: Commands{c}, Assets: Assets{c}, c: c}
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

// CallJob calls a method of another plugin that may answer {"pending": true, "job"} (an asset source's fetch, an
// importer's import) and waits for its result as the registry does: polls until it is done (at most ten minutes).
// With job (the job this code itself runs in) the other side's progress is passed on and a cancel is forwarded.
func (e *Editor) CallJob(service, method string, params any, job *Job) (json.RawMessage, error) {
	var answer json.RawMessage
	if err := e.Call(service, method, params, &answer); err != nil {
		return nil, err
	}
	var pending struct {
		Pending bool            `json:"pending"`
		Job     json.RawMessage `json:"job"`
	}
	if json.Unmarshal(answer, &pending) != nil || !pending.Pending {
		return answer, nil
	}
	started, pause := time.Now(), 100*time.Millisecond
	stop := func(err error) (json.RawMessage, error) {
		e.Call(service, "cancel", map[string]any{"job": pending.Job}, nil)
		return nil, err
	}
	for {
		if job != nil && job.Cancelled() {
			return stop(errCancelled())
		}
		if time.Since(started) > 10*time.Minute {
			return stop(Errorf("timeout", "%s.%s did not finish in 600 s", service, method))
		}
		time.Sleep(pause)
		if time.Since(started) > 2*time.Second {
			pause = 500 * time.Millisecond
		}
		var polled struct {
			Done     bool            `json:"done"`
			Result   json.RawMessage `json:"result"`
			Progress *struct {
				Done    float64 `json:"done"`
				Total   float64 `json:"total"`
				Message string  `json:"message"`
			} `json:"progress"`
		}
		if err := e.Call(service, "poll", map[string]any{"job": pending.Job}, &polled); err != nil {
			return nil, err
		}
		if polled.Done {
			return polled.Result, nil
		}
		if job != nil && polled.Progress != nil {
			job.report(polled.Progress.Done, polled.Progress.Total, polled.Progress.Message)
		}
	}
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

// SetFieldOf is SetField on the ordinal-th component of that type (0 = the first).
func (s Scene) SetFieldOf(entity EntityID, component string, ordinal int, field string, value any) error {
	return s.Set(entity, map[string]any{"component": component, "ordinal": ordinal, "field": field, "value": value})
}

// ---- v0.1: every write is one undo step, applies to the running game and stays unsaved until Save ----

func decodeWithRaw(data json.RawMessage, out any) error { return json.Unmarshal(data, out) }

// Components lists every component of an entity, in order (needs scene.read).
func (s Scene) Components(entity EntityID) ([]ComponentInfo, error) {
	var out struct {
		Components []json.RawMessage `json:"components"`
	}
	if err := s.c.request("scene.components", map[string]any{"entity": entity}, &out); err != nil {
		return nil, err
	}
	list := make([]ComponentInfo, 0, len(out.Components))
	for _, raw := range out.Components {
		c := ComponentInfo{Enabled: true, Runs: "?"}
		if err := decodeWithRaw(raw, &c); err != nil {
			return nil, Errorf("bad-params", "scene.components: unexpected answer: %v", err)
		}
		if c.Title == "" {
			c.Title = c.Type
		}
		c.Raw = raw
		list = append(list, c)
	}
	return list, nil
}

// ComponentTypes lists every component type of the project (needs scene.read).
func (s Scene) ComponentTypes() ([]ComponentType, error) {
	var out struct {
		Types []json.RawMessage `json:"types"`
	}
	if err := s.c.request("scene.componentTypes", nil, &out); err != nil {
		return nil, err
	}
	list := make([]ComponentType, 0, len(out.Types))
	for _, raw := range out.Types {
		var t ComponentType
		if err := decodeWithRaw(raw, &t); err != nil {
			return nil, Errorf("bad-params", "scene.componentTypes: unexpected answer: %v", err)
		}
		if t.Title == "" {
			t.Title = t.Type
		}
		t.Raw = raw
		list = append(list, t)
	}
	return list, nil
}

// AddComponent adds a component at the end of the entity's list and returns its index (needs scene.write).
func (s Scene) AddComponent(entity EntityID, typeName string) (int, error) {
	return s.AddComponentWith(entity, typeName, nil, -1)
}

// AddComponentWith adds a component with values (nil: the type's defaults) at index (-1: at the end).
func (s Scene) AddComponentWith(entity EntityID, typeName string, values map[string]any, index int) (int, error) {
	params := map[string]any{"entity": entity, "type": typeName}
	if len(values) > 0 {
		params["values"] = values
	}
	if index >= 0 {
		params["index"] = index
	}
	var out struct {
		Index int `json:"index"`
	}
	err := s.c.request("scene.addComponent", params, &out)
	return out.Index, err
}

// RemoveComponent removes a component (needs scene.write).
func (s Scene) RemoveComponent(entity EntityID, component Component) error {
	return s.c.request("scene.removeComponent", component.into(map[string]any{"entity": entity}), nil)
}

// SetComponent sets one field of a component: SetComponent(e, editor.Of("Spinner", 0), "Speed", 480). The field
// "enabled" turns the component on / off. Numbers are clamped to the property's range by the editor.
func (s Scene) SetComponent(entity EntityID, component Component, field string, value any) error {
	params := component.into(map[string]any{"entity": entity})
	params["field"], params["value"] = field, value
	return s.c.request("scene.setComponent", params, nil)
}

// SetComponentValues sets several fields of a component in one step.
func (s Scene) SetComponentValues(entity EntityID, component Component, values map[string]any) error {
	params := component.into(map[string]any{"entity": entity})
	params["values"] = values
	return s.c.request("scene.setComponent", params, nil)
}

// MoveComponent moves a component within the entity's list.
func (s Scene) MoveComponent(entity EntityID, index, to int) error {
	return s.c.request("scene.moveComponent", map[string]any{"entity": entity, "index": index, "to": to}, nil)
}

// CreateEntity makes an entity and returns its id (needs scene.write).
func (s Scene) CreateEntity(entity NewEntity) (EntityID, error) {
	encoded, _ := json.Marshal(entity)
	params := map[string]any{}
	json.Unmarshal(encoded, &params)
	var out struct {
		ID EntityID `json:"id"`
	}
	err := s.c.request("scene.createEntity", params, &out)
	return out.ID, err
}

// DeleteEntity deletes one entity, or several in one step.
func (s Scene) DeleteEntity(entities ...EntityID) error {
	if len(entities) == 1 {
		return s.c.request("scene.deleteEntity", map[string]any{"entity": entities[0]}, nil)
	}
	if entities == nil {
		entities = []EntityID{}
	}
	return s.c.request("scene.deleteEntity", map[string]any{"entities": entities}, nil)
}

// DuplicateEntity copies an entity (named "<name> (2)") and returns the copy's id.
func (s Scene) DuplicateEntity(entity EntityID) (EntityID, error) {
	var out struct {
		ID EntityID `json:"id"`
	}
	err := s.c.request("scene.duplicateEntity", map[string]any{"entity": entity}, &out)
	return out.ID, err
}

// Save writes the scene file (needs scene.write; denied when the scene is read-only).
func (s Scene) Save() (SaveResult, error) {
	var out SaveResult
	err := s.c.request("scene.save", nil, &out)
	return out, err
}

// IsDirty says whether the scene has unsaved edits.
func (s Scene) IsDirty() (DirtyState, error) {
	var out DirtyState
	err := s.c.request("scene.isDirty", nil, &out)
	return out, err
}

// Assets is the project's files as the asset browser sees them (needs assets.read).
type Assets struct{ c caller }

// List lists the project's assets.
func (a Assets) List(query AssetQuery) (AssetList, error) {
	encoded, _ := json.Marshal(query)
	params := map[string]any{}
	json.Unmarshal(encoded, &params)
	var out struct {
		Assets []json.RawMessage `json:"assets"`
		Total  int               `json:"total"`
	}
	if err := a.c.request("assets.list", params, &out); err != nil {
		return AssetList{}, err
	}
	list := AssetList{Assets: make([]AssetEntry, 0, len(out.Assets)), Total: out.Total}
	for _, raw := range out.Assets {
		var entry AssetEntry
		json.Unmarshal(raw, &entry)
		entry.Raw = raw
		list.Assets = append(list.Assets, entry)
	}
	return list, nil
}

// Get is one asset by its project-relative path, with its details in Raw; not-found otherwise.
func (a Assets) Get(path string) (AssetEntry, error) {
	var raw json.RawMessage
	if err := a.c.request("assets.get", map[string]any{"path": path}, &raw); err != nil {
		return AssetEntry{}, err
	}
	var entry AssetEntry
	json.Unmarshal(raw, &entry)
	entry.Raw = raw
	return entry, nil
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

// Run runs a plugin's command by its id, or one of the editor's own with its arguments after the id:
// Run("component.set", 2, "Spinner", "Speed", 480) is the same as Run("component.set 2 Spinner Speed 480").
func (c Commands) Run(command string, arguments ...any) error {
	parts := []string{command}
	for _, argument := range arguments {
		switch v := argument.(type) {
		case string:
			parts = append(parts, v)
		case fmt.Stringer:
			parts = append(parts, v.String())
		default:
			encoded, _ := json.Marshal(v)
			parts = append(parts, string(encoded))
		}
	}
	return c.c.request("commands.run", map[string]any{"command": strings.Join(parts, " ")}, nil)
}
