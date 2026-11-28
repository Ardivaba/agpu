package editor

// Test a plugin without an editor: a Harness plays the editor in memory.
//
//	p := editor.New(&Counter{}).View("main", render).OnClick("inc", inc)
//	h := p.Harness(editor.Setup{})
//	h.Event("main", "inc", "click", nil)
//	tree, _ := h.Render("main")
//
// Every request the plugin sends is recorded (Sent) and answered from a table (Answer, AnswerWith, Fail; {} when
// nothing is said). Plugin code runs on the calling goroutine, one call at a time, as under the editor; sources and
// importers run their jobs on goroutines as they do there.

import (
	"bytes"
	"encoding/json"
	"sync"
)

// Setup is how the stub editor introduces the plugin in host.init.
type Setup struct {
	ID       string // the id on the bus ("<library>/<id>" for a library's plugin); default "test"
	Manifest any    // plugin.json; nil: none, the declarations are not checked
	Dir      string // the plugin's folder
	Project  string // the project's folder
}

// Sent is one request or notification the plugin sent.
type Sent struct {
	Method string
	Params map[string]any
}

// Harness is a plugin connected to a stub editor. Made by Plugin.Harness.
type Harness[S any] struct {
	p       *Plugin[S]
	mu      sync.Mutex
	sent    []Sent
	answers map[string]func(params map[string]any) (any, error)
	// Init is the answer of host.init.
	Init map[string]any
}

type stubWire[S any] struct {
	h      *Harness[S]
	buffer []byte
}

func (w *stubWire[S]) Write(data []byte) (int, error) {
	w.buffer = append(w.buffer, data...)
	for {
		end := bytes.IndexByte(w.buffer, '\n')
		if end < 0 {
			break
		}
		line := w.buffer[:end]
		w.buffer = w.buffer[end+1:]
		var m message
		if json.Unmarshal(line, &m) != nil || m.Method == "" {
			continue
		}
		params := map[string]any{}
		json.Unmarshal(m.Params, &params)
		w.h.mu.Lock()
		w.h.sent = append(w.h.sent, Sent{m.Method, params})
		answer := w.h.answers[m.Method]
		w.h.mu.Unlock()
		if m.ID == nil {
			continue
		}
		var result any = map[string]any{}
		var err error
		if answer != nil {
			result, err = answer(params)
		}
		reply := &message{ID: m.ID}
		if err != nil {
			bus := failure(err, "not-found")
			reply.Error = bus
		} else {
			reply.Result, _ = json.Marshal(result)
		}
		w.h.p.conn.resolve(reply)
	}
	return len(data), nil
}

// Harness connects the plugin to a stub editor (its subscriptions and Init run before this returns).
func (p *Plugin[S]) Harness(setup Setup) *Harness[S] {
	if setup.ID == "" {
		setup.ID = "test"
	}
	h := &Harness[S]{p: p, answers: map[string]func(map[string]any) (any, error){}}
	p.conn = newConn(&stubWire[S]{h: h})
	manifest, _ := json.Marshal(setup.Manifest)
	init, _ := json.Marshal(map[string]any{"protocol": 0, "project": setup.Project,
		"plugins": []map[string]any{{"id": setup.ID, "dir": setup.Dir, "manifest": json.RawMessage(manifest)}}})
	result, _ := p.hostInit(init)
	encoded, _ := json.Marshal(result)
	json.Unmarshal(encoded, &h.Init)
	p.connected()
	return h
}

// Answer says what the stub editor answers to a method of the plugin (scene.entities, bus.call, ...).
func (h *Harness[S]) Answer(method string, result any) *Harness[S] {
	return h.AnswerWith(method, func(map[string]any) (any, error) { return result, nil })
}

// AnswerWith answers from the request's params.
func (h *Harness[S]) AnswerWith(method string, answer func(params map[string]any) (any, error)) *Harness[S] {
	h.mu.Lock()
	h.answers[method] = answer
	h.mu.Unlock()
	return h
}

// Fail answers with an error.
func (h *Harness[S]) Fail(method, code, message string) *Harness[S] {
	return h.AnswerWith(method, func(map[string]any) (any, error) { return nil, Errorf(code, "%s", message) })
}

// Sent is every request and notification the plugin sent so far, in order.
func (h *Harness[S]) Sent() []Sent {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]Sent{}, h.sent...)
}

// Last is the params of the last request or notification of this method (nil if none).
func (h *Harness[S]) Last(method string) map[string]any {
	sent := h.Sent()
	for i := len(sent) - 1; i >= 0; i-- {
		if sent[i].Method == method {
			return sent[i].Params
		}
	}
	return nil
}

// Request sends any plugin.* method as the editor does; the answer as plain JSON values (map[string]any, ...).
func (h *Harness[S]) Request(method string, params map[string]any) (any, error) {
	raw, _ := json.Marshal(params)
	result, err := h.p.guarded(h.p.turns.ticket(), func(cx *Cx[S]) (any, error) { return h.p.dispatch(cx, method, raw) })
	if err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		return nil, err
	}
	var plain any
	json.Unmarshal(encoded, &plain)
	return plain, nil
}

// Render is plugin.render: the view's tree.
func (h *Harness[S]) Render(view string) (map[string]any, error) {
	answer, err := h.Request("plugin.render", map[string]any{"view": view})
	if err != nil {
		return nil, err
	}
	tree, _ := answer.(map[string]any)["tree"].(map[string]any)
	return tree, nil
}

// Event is plugin.event (value nil for an event without one).
func (h *Harness[S]) Event(view, id, kind string, value any) error {
	params := map[string]any{"view": view, "id": id, "kind": kind}
	if value != nil {
		params["value"] = value
	}
	_, err := h.Request("plugin.event", params)
	return err
}

// Command is plugin.command.
func (h *Harness[S]) Command(command string) error {
	_, err := h.Request("plugin.command", map[string]any{"command": command})
	return err
}

// Call is plugin.call: a method of a service the plugin provides.
func (h *Harness[S]) Call(service, method string, params any) (any, error) {
	return h.Request("plugin.call", map[string]any{"service": service, "method": method, "params": params})
}

// Notify is plugin.notify: a delivery on a topic the plugin subscribed to.
func (h *Harness[S]) Notify(topic string, data any) {
	raw, _ := json.Marshal(map[string]any{"topic": topic, "data": data})
	h.p.notification(h.p.turns.ticket(), raw)
}

// SaveState is plugin.saveState.
func (h *Harness[S]) SaveState() (any, error) {
	answer, err := h.Request("plugin.saveState", nil)
	if err != nil {
		return nil, err
	}
	return answer.(map[string]any)["state"], nil
}

// With runs code with a handler's context: the state and every call to the (stub) editor.
func (h *Harness[S]) With(work func(cx *Cx[S])) {
	h.p.guarded(h.p.turns.ticket(), func(cx *Cx[S]) (any, error) {
		work(cx)
		return nil, nil
	})
}

// Problems is what plugin.json (Setup.Manifest) lacks for the registered sources and importers.
func (h *Harness[S]) Problems() []string {
	return missing(h.p.assets.declarations(), h.p.conn.getInfo().manifest)
}
