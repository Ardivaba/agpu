// Package editor is the A&GPU editor SDK for Go: write an editor plugin as an ordinary Go program whose main builds
// a Plugin and calls Run, which speaks bus protocol v0 with the editor on stdin / stdout (see editor-rs/CONTRACT.md).
//
//	type Hello struct {
//		Count int `json:"count"`
//	}
//
//	func main() {
//		p := editor.New(&Hello{})
//		p.View("main", func(cx *editor.Cx[Hello]) ui.Node {
//			return ui.Column(ui.Text(fmt.Sprintf("count: %d", cx.State.Count)), ui.Button("inc", "+1"))
//		})
//		p.OnClick("inc", func(cx *editor.Cx[Hello], _ editor.Event) error { cx.State.Count++; return nil })
//		p.Run()
//	}
//
// How it runs. One goroutine reads the editor's messages; host.ping is answered there, so it is answered while
// plugin code runs. Every other message runs its handler on its own goroutine, one handler at a time, in arrival order.
// Handlers are plain blocking code: a call to the editor (cx.Scene.Entities(), cx.Call(...)) waits for the answer
// while the reader keeps serving, so a handler can call a service that calls back into this plugin.
//
// State. The plugin's state is one value (cx.State). Handlers run one at a time: the SDK holds the state's lock
// while a handler runs and gives it up while the handler waits for the editor, so other handlers may have changed
// the state when the call returns. The state's exported fields are what a hot reload carries over (encoding/json):
// the editor asks the old process for it, starts the new build and hands it over.
package editor

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"agpu.dev/editor/ui"
)

// Version is this SDK's version, reported in host.init.
const Version = "0.2.0"

// Event is a widget event: Kind is click, change, select, submit or toggle (a section opened or closed).
type Event struct {
	View  string
	ID    string
	Kind  string
	Value json.RawMessage
}

// Text is a field's or dropdown's text.
func (e Event) Text() string {
	var v string
	json.Unmarshal(e.Value, &v)
	return v
}

// Bool is a toggle's value.
func (e Event) Bool() bool {
	var v bool
	json.Unmarshal(e.Value, &v)
	return v
}

// Number is a number's or slider's value.
func (e Event) Number() float64 {
	var v float64
	json.Unmarshal(e.Value, &v)
	return v
}

// Index is a list's selected row (also from {index, mode} of a Multi list).
func (e Event) Index() int {
	var v int
	if json.Unmarshal(e.Value, &v) != nil {
		var picked struct {
			Index int `json:"index"`
		}
		json.Unmarshal(e.Value, &picked)
		v = picked.Index
	}
	return v
}

// Mode is how a Multi list's row was clicked: "toggle" (Cmd), "range" (Shift), or "" for a plain click.
func (e Event) Mode() string {
	var picked struct {
		Mode string `json:"mode"`
	}
	json.Unmarshal(e.Value, &picked)
	return picked.Mode
}

// Numbers is a vector's or colour's value.
func (e Event) Numbers() []float64 {
	var v []float64
	json.Unmarshal(e.Value, &v)
	return v
}

// Any is the value decoded as encoding/json does (bool, float64, string, []any, map[string]any or nil).
func (e Event) Any() any {
	var v any
	json.Unmarshal(e.Value, &v)
	return v
}

// Cx is what a handler works with: the plugin's state and the editor (all of Editor's fields and methods).
type Cx[S any] struct {
	Editor
	// State is the plugin's state; the handler owns it until it returns or calls the editor.
	State  *S
	p      *Plugin[S]
	ticket uint64
	locked bool
}

func (cx *Cx[S]) lock(again bool) {
	cx.p.turns.enter(cx.ticket, again)
	cx.locked = true
}

func (cx *Cx[S]) unlock() {
	if cx.locked {
		cx.locked = false
		cx.p.turns.leave()
	}
}

// request gives up the turn while waiting: the answer may depend on another handler of this plugin running, and
// handlers that arrived later may run meanwhile. This one continues when it is its turn again.
func (cx *Cx[S]) request(method string, params map[string]any, out any) error {
	cx.unlock()
	defer cx.lock(true)
	return cx.p.conn.request(method, params, out)
}

func (cx *Cx[S]) notify(method string, params map[string]any) { cx.p.conn.notify(method, params) }

// Background returns a handle to the editor for goroutines the plugin starts itself (it does not touch the state).
func (cx *Cx[S]) Background() *Editor {
	e := newEditor(cx.p.conn)
	return &e
}

// PluginID is the plugin's id (from plugin.json, as the editor passed it).
func (cx *Cx[S]) PluginID() string { return cx.p.conn.getInfo().id }

// PluginDir is the plugin's folder.
func (cx *Cx[S]) PluginDir() string { return cx.p.conn.getInfo().dir }

// ProjectDir is the project's folder.
func (cx *Cx[S]) ProjectDir() string { return cx.p.conn.getInfo().project }

// Manifest is the plugin's plugin.json.
func (cx *Cx[S]) Manifest() json.RawMessage { return cx.p.conn.getInfo().manifest }

// Project is the open project's folder (absolute): host.init's project, else AGPU_PROJECT.
func (cx *Cx[S]) Project() string { return cx.p.conn.getInfo().projectDir() }

// ProjectPath makes a project-relative path absolute (an absolute one is returned as it is).
func (cx *Cx[S]) ProjectPath(parts ...string) string {
	return cx.p.conn.getInfo().projectPath(parts...)
}

// CacheDir is a folder of this plugin's own inside the project, <project>/.sgpu/plugins/<plugin id>/ (made on first
// use, ignored by version control, safe to delete): for files too big for a message, downloads, indexes.
func (cx *Cx[S]) CacheDir() (string, error) { return cx.p.conn.getInfo().cacheDir() }

// Library is the library this plugin came with (its id on the bus is <library>/<plugin.json id>), or "" for a
// plugin of the project itself.
func (cx *Cx[S]) Library() string { return libraryOf(cx.PluginID()) }

// LocalID is the id as plugin.json says it, without the library.
func (cx *Cx[S]) LocalID() string { return localOf(cx.PluginID()) }

func libraryOf(id string) string {
	if cut := strings.LastIndex(id, "/"); cut >= 0 {
		return id[:cut]
	}
	return ""
}

func localOf(id string) string { return id[strings.LastIndex(id, "/")+1:] }

func (i info) projectDir() string {
	if i.project != "" {
		return i.project
	}
	return os.Getenv("AGPU_PROJECT")
}

func (i info) projectPath(parts ...string) string {
	path := filepath.Join(parts...)
	if filepath.IsAbs(path) || i.projectDir() == "" {
		return path
	}
	return filepath.Join(i.projectDir(), path)
}

var unsafeChars = regexp.MustCompile(`[^A-Za-z0-9._-]`)

func (i info) cacheDir() (string, error) {
	base := i.projectDir()
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, ".cache", "agpu", "detached")
	}
	path := filepath.Join(base, ".sgpu", "plugins")
	for _, part := range strings.Split(i.id, "/") {
		safe := unsafeChars.ReplaceAllString(part, "_")
		if safe == "" {
			safe = "_"
		}
		path = filepath.Join(path, safe)
	}
	if err := os.MkdirAll(path, 0o755); err != nil {
		return "", err
	}
	return path, nil
}

// blocking runs work without holding the plugin's turn: other calls into the plugin (a poll of the job this work
// started) are served meanwhile. The work must not touch the state.
func (cx *Cx[S]) blocking(work func()) {
	cx.unlock()
	defer cx.lock(true)
	work()
}

type eventHandler[S any] struct {
	id, kind string // kind "" = every kind
	run      func(*Cx[S], Event) error
	prefix   bool // id is a prefix (ids made at run time)
}

type topicHandler[S any] struct {
	topic string
	run   func(*Cx[S], json.RawMessage) error
}

// Plugin is a plugin's definition: its state and what it answers to. Build it in main, then Run.
type Plugin[S any] struct {
	state    *S
	turns    *turns
	conn     *conn
	views    map[string]func(*Cx[S]) ui.Node
	events   []eventHandler[S]
	anyEvent func(*Cx[S], Event) error
	commands map[string]func(*Cx[S]) error
	services map[string]map[string]func(*Cx[S], json.RawMessage) (any, error)
	topics   []topicHandler[S]
	init     func(*Cx[S]) error
	save     func(*Cx[S]) (any, error)
	restore  func(*Cx[S], json.RawMessage) error
	assets   *registry
}

// New makes a plugin whose state is *state. The state's exported fields are saved and restored across hot reloads
// with encoding/json; keep what should not survive a reload in unexported fields. Use &struct{}{} for no state.
func New[S any](state *S) *Plugin[S] {
	return &Plugin[S]{
		state:    state,
		turns:    newTurns(),
		views:    map[string]func(*Cx[S]) ui.Node{},
		commands: map[string]func(*Cx[S]) error{},
		services: map[string]map[string]func(*Cx[S], json.RawMessage) (any, error){},
		assets:   newRegistry(),
	}
}

// View registers a view (declared under "views" in plugin.json): a function from the state to a UI tree.
func (p *Plugin[S]) View(id string, render func(cx *Cx[S]) ui.Node) *Plugin[S] {
	p.views[id] = render
	return p
}

// On handles every event of the widget with this id.
func (p *Plugin[S]) On(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, run: handler})
	return p
}

// OnClick: a button was clicked.
func (p *Plugin[S]) OnClick(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, kind: "click", run: handler})
	return p
}

// OnChange: a toggle, field, number, slider or dropdown changed.
func (p *Plugin[S]) OnChange(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, kind: "change", run: handler})
	return p
}

// OnSelect: a list row was selected.
func (p *Plugin[S]) OnSelect(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, kind: "select", run: handler})
	return p
}

// OnSubmit: Enter in a field.
func (p *Plugin[S]) OnSubmit(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, kind: "submit", run: handler})
	return p
}

// OnToggle: a section was opened or closed (the value is true when it is now open).
func (p *Plugin[S]) OnToggle(id string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: id, kind: "toggle", run: handler})
	return p
}

// OnPrefix handles the events of every widget whose id starts with prefix and has no handler of its own: for ids
// made at run time (c0.Speed, c1.enabled, ...). ui.Indexed(event.ID, "c") splits c<index>.<field>. The longest
// matching prefix wins.
func (p *Plugin[S]) OnPrefix(prefix string, handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.events = append(p.events, eventHandler[S]{id: prefix, run: handler, prefix: true})
	return p
}

// OnEvent handles events no other handler took (ids made at run time).
func (p *Plugin[S]) OnEvent(handler func(cx *Cx[S], event Event) error) *Plugin[S] {
	p.anyEvent = handler
	return p
}

// Command registers a command (declared under "commands" in plugin.json).
func (p *Plugin[S]) Command(id string, handler func(cx *Cx[S]) error) *Plugin[S] {
	p.commands[id] = handler
	return p
}

// Service registers one method of a service this plugin provides (declared under "provides"), with raw JSON
// params. Handle is the typed form.
func (p *Plugin[S]) Service(service, method string, handler func(cx *Cx[S], params json.RawMessage) (any, error)) *Plugin[S] {
	if p.services[service] == nil {
		p.services[service] = map[string]func(*Cx[S], json.RawMessage) (any, error){}
	}
	p.services[service][method] = handler
	return p
}

// Handle registers one method of a service with typed params and result (anything encoding/json reads and writes).
func Handle[S, P, R any](p *Plugin[S], service, method string, handler func(cx *Cx[S], params P) (R, error)) {
	p.Service(service, method, func(cx *Cx[S], raw json.RawMessage) (any, error) {
		var params P
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &params); err != nil {
				return nil, Errorf("bad-params", "%s.%s: %v", service, method, err)
			}
		}
		return handler(cx, params)
	})
}

// Subscribe subscribes to a topic once the editor is connected (scene.changed, selection.changed, or a plugin
// topic containing a "/") and runs the handler for each delivery, in order.
func (p *Plugin[S]) Subscribe(topic string, handler func(cx *Cx[S], data json.RawMessage) error) *Plugin[S] {
	p.topics = append(p.topics, topicHandler[S]{topic, handler})
	return p
}

// Init runs once the editor is connected (after host.init).
func (p *Plugin[S]) Init(handler func(cx *Cx[S]) error) *Plugin[S] {
	p.init = handler
	return p
}

// SaveState replaces the default state save (the whole state through encoding/json).
func (p *Plugin[S]) SaveState(save func(cx *Cx[S]) (any, error)) *Plugin[S] {
	p.save = save
	return p
}

// RestoreState replaces the default state restore.
func (p *Plugin[S]) RestoreState(restore func(cx *Cx[S], state json.RawMessage) error) *Plugin[S] {
	p.restore = restore
	return p
}

// Source offers an asset source kind (see Source): the SDK serves open list describe thumbnail fetch close poll cancel
// of its service from it. List the service and the kind in plugin.json (Declarations).
func (p *Plugin[S]) Source(source Source) *Plugin[S] {
	service, fresh := p.assets.addSource(source)
	if fresh {
		p.serveAssets(service.name, sourceMethods, service.call)
	}
	return p
}

// Importer offers an importer (see Importer): the SDK serves probe import poll cancel of its service.
func (p *Plugin[S]) Importer(importer Importer) *Plugin[S] {
	service, fresh := p.assets.addImporter(importer)
	if fresh {
		p.serveAssets(service.name, importerMethods, service.call)
	}
	return p
}

func (p *Plugin[S]) serveAssets(name string, methods []string, call func(method string, params json.RawMessage, editor *Editor) (any, error)) {
	for _, method := range methods {
		method := method
		p.Service(name, method, func(cx *Cx[S], params json.RawMessage) (result any, err error) {
			editor := cx.Background()
			cx.blocking(func() { result, err = call(method, params, editor) })
			return result, err
		})
	}
}

// Quick sets how long a source's or importer's call may take before it answers {pending, job} (default 1.5 s).
func (p *Plugin[S]) Quick(quick time.Duration) *Plugin[S] {
	p.assets.jobs.Quick = quick
	return p
}

// Declarations is what plugin.json must hold for the sources and importers registered so far:
// {"provides": [...], "assetSources": [...], "importers": [...]}. The SDK prints what is missing when the plugin
// loads; a built plugin started with --declarations prints all of it.
func (p *Plugin[S]) Declarations() map[string][]map[string]any { return p.assets.declarations() }

// Run serves the editor until it says host.shutdown or closes the pipe. It does not return. Started by hand with
// --declarations, the program prints Declarations and exits instead.
func (p *Plugin[S]) Run() {
	for _, argument := range os.Args[1:] {
		if argument == "--declarations" {
			encoded, _ := json.MarshalIndent(p.Declarations(), "", "  ")
			fmt.Println(string(encoded))
			os.Exit(0)
		}
	}
	// The protocol keeps the real stdout; anything the plugin or its packages print goes to stderr, which the
	// editor shows in its console.
	in := bufio.NewReaderSize(os.Stdin, 64<<10)
	out := os.Stdout
	os.Stdout = os.Stderr
	p.conn = newConn(out)

	// Notifications keep their order: one goroutine takes them one at a time.
	type note struct {
		ticket uint64
		params json.RawMessage
	}
	notes := make(chan note, 1024)
	go func() {
		for n := range notes {
			p.notification(n.ticket, n.params)
		}
	}()

	for {
		m, err := readMessage(in)
		if err != nil {
			// The editor closed the pipe (or died): do not linger.
			os.Exit(0)
		}
		switch {
		case m.Method == "":
			p.conn.resolve(m)
		case m.ID == nil:
			if m.Method == "plugin.notify" {
				n := note{p.turns.ticket(), m.Params}
				select {
				case notes <- n:
				default:
					go func() { notes <- n }()
				}
			}
		// Answered here, on the reader, whatever plugin code is doing.
		case m.Method == "host.ping":
			p.conn.respond(m.ID, nil, nil)
		case m.Method == "host.shutdown":
			p.conn.respond(m.ID, nil, nil)
			os.Exit(0)
		case m.Method == "host.init":
			result, err := p.hostInit(m.Params)
			p.conn.respond(m.ID, result, err)
			go p.connected()
		default:
			ticket := p.turns.ticket()
			go func() {
				result, err := p.guarded(ticket, func(cx *Cx[S]) (any, error) { return p.dispatch(cx, m.Method, m.Params) })
				p.conn.respond(m.ID, result, err)
			}()
		}
	}
}

// guarded runs plugin code when it is this ticket's turn; a panic becomes plugin-error and the process carries on.
func (p *Plugin[S]) guarded(ticket uint64, work func(cx *Cx[S]) (any, error)) (result any, err error) {
	cx := &Cx[S]{State: p.state, p: p, ticket: ticket}
	cx.Editor = newEditor(cx)
	cx.lock(false)
	defer func() {
		if r := recover(); r != nil {
			fmt.Fprintf(os.Stderr, "panic in a plugin handler: %v\n%s", r, debug.Stack())
			result, err = nil, Errorf("plugin-error", "panic: %v", r)
		}
		cx.unlock()
	}()
	return work(cx)
}

func (p *Plugin[S]) hostInit(raw json.RawMessage) (any, error) {
	var params struct {
		Protocol int    `json:"protocol"`
		Project  string `json:"project"`
		Plugins  []struct {
			ID       string          `json:"id"`
			Dir      string          `json:"dir"`
			Manifest json.RawMessage `json:"manifest"`
		} `json:"plugins"`
	}
	if err := json.Unmarshal(raw, &params); err != nil {
		return nil, Errorf("bad-params", "host.init: %v", err)
	}
	if params.Protocol != 0 {
		return nil, Errorf("bad-params", "this SDK speaks bus protocol 0, the editor asked for %d", params.Protocol)
	}
	answers := []map[string]any{}
	for i, plugin := range params.Plugins {
		if i == 0 {
			p.conn.mu.Lock()
			p.conn.info = info{id: plugin.ID, dir: plugin.Dir, project: params.Project, manifest: plugin.Manifest}
			p.conn.mu.Unlock()
			answers = append(answers, map[string]any{"id": plugin.ID, "ok": true})
		} else {
			answers = append(answers, map[string]any{"id": plugin.ID, "ok": false, "error": "a compiled plugin's process serves one plugin"})
		}
	}
	if len(params.Plugins) > 0 && len(params.Plugins[0].Manifest) > 0 && string(params.Plugins[0].Manifest) != "null" {
		for _, line := range missing(p.assets.declarations(), params.Plugins[0].Manifest) {
			fmt.Fprintf(os.Stderr, "[agpu] plugin %s: plugin.json %s\n", params.Plugins[0].ID, line)
		}
	}
	return map[string]any{
		"runtime": "go " + strings.TrimPrefix(runtime.Version(), "go"),
		"sdk":     Version,
		"plugins": answers,
	}, nil
}

// connected runs after host.init is answered: the subscriptions, then the plugin's own start-up code.
func (p *Plugin[S]) connected() {
	seen := map[string]bool{}
	for _, t := range p.topics {
		if seen[t.topic] {
			continue
		}
		seen[t.topic] = true
		if err := p.conn.request("bus.subscribe", map[string]any{"topic": t.topic}, nil); err != nil {
			fmt.Fprintf(os.Stderr, "agpu editor sdk: subscribing to %s failed: %v\n", t.topic, err)
		}
	}
	if p.init != nil {
		if _, err := p.guarded(p.turns.ticket(), func(cx *Cx[S]) (any, error) { return nil, p.init(cx) }); err != nil {
			newEditor(p.conn).Log.Error("init failed: " + err.Error())
		}
	}
}

func (p *Plugin[S]) notification(ticket uint64, raw json.RawMessage) {
	var params struct {
		Topic string          `json:"topic"`
		Data  json.RawMessage `json:"data"`
	}
	json.Unmarshal(raw, &params)
	// One turn for the whole delivery (also when nobody listens: the ticket must be given back).
	p.guarded(ticket, func(cx *Cx[S]) (any, error) {
		for _, t := range p.topics {
			if t.topic != params.Topic {
				continue
			}
			if err := t.run(cx, params.Data); err != nil {
				cx.Log.Error("handler of " + params.Topic + " failed: " + err.Error())
			}
		}
		return nil, nil
	})
}

func (p *Plugin[S]) dispatch(cx *Cx[S], method string, raw json.RawMessage) (any, error) {
	var params struct {
		Plugin  *string         `json:"plugin"`
		View    string          `json:"view"`
		ID      *string         `json:"id"`
		Kind    string          `json:"kind"`
		Value   json.RawMessage `json:"value"`
		Command string          `json:"command"`
		Service string          `json:"service"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
		State   json.RawMessage `json:"state"`
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &params); err != nil {
			return nil, Errorf("bad-params", "%s: %v", method, err)
		}
	}
	if ours := p.conn.getInfo().id; params.Plugin != nil && ours != "" && *params.Plugin != ours {
		return nil, Errorf("not-found", "this process serves %s, not %s", ours, *params.Plugin)
	}
	switch method {
	case "plugin.render":
		render := p.views[params.View]
		if render == nil {
			return nil, Errorf("not-found", "no view %q", params.View)
		}
		return map[string]any{"tree": render(cx)}, nil
	case "plugin.event":
		if params.ID == nil || params.Kind == "" {
			return nil, Errorf("bad-params", "plugin.event needs id and kind")
		}
		event := Event{View: params.View, ID: *params.ID, Kind: params.Kind, Value: params.Value}
		taken := false
		for _, h := range p.events {
			if !h.prefix && h.id == event.ID && (h.kind == "" || h.kind == event.Kind) {
				taken = true
				if err := h.run(cx, event); err != nil {
					return nil, err
				}
			}
		}
		if !taken {
			var best *eventHandler[S]
			for i := range p.events {
				h := &p.events[i]
				if h.prefix && strings.HasPrefix(event.ID, h.id) && (best == nil || len(h.id) > len(best.id)) {
					best = h
				}
			}
			if best != nil {
				taken = true
				if err := best.run(cx, event); err != nil {
					return nil, err
				}
			}
		}
		if !taken && p.anyEvent != nil {
			if err := p.anyEvent(cx, event); err != nil {
				return nil, err
			}
		}
		return nil, nil
	case "plugin.command":
		handler := p.commands[params.Command]
		if handler == nil {
			return nil, Errorf("not-found", "no command %q", params.Command)
		}
		return nil, handler(cx)
	case "plugin.call":
		methods := p.services[params.Service]
		if methods == nil {
			return nil, Errorf("not-found", "no service %q", params.Service)
		}
		handler := methods[params.Method]
		if handler == nil {
			return nil, Errorf("unknown-method", "%s has no method %q", params.Service, params.Method)
		}
		return handler(cx, params.Params)
	case "plugin.saveState":
		var state any = cx.State
		if p.save != nil {
			var err error
			if state, err = p.save(cx); err != nil {
				return nil, err
			}
		}
		encoded, err := json.Marshal(state)
		if err != nil {
			return nil, Errorf("plugin-error", "the state does not serialise: %v", err)
		}
		return map[string]any{"state": json.RawMessage(encoded)}, nil
	case "plugin.restoreState":
		if len(params.State) == 0 || string(params.State) == "null" {
			return nil, nil
		}
		if p.restore != nil {
			return nil, p.restore(cx, params.State)
		}
		// encoding/json fills what fits and reports the first field that does not: a state saved by older code
		// (a field added, removed or changed type) restores as far as it can.
		if err := json.Unmarshal(params.State, cx.State); err != nil {
			cx.Log.Warn(fmt.Sprintf("state restored in part (it no longer fits the new code): %v", err))
		}
		return nil, nil
	case "plugin.reload":
		return nil, Errorf("unknown-method", "a compiled plugin reloads by a rebuild and a new process")
	}
	return nil, Errorf("unknown-method", "unknown method %q", method)
}
