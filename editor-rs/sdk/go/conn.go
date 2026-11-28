package editor

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sync"
	"time"
)

// writeMessage is the framing, writing side: one JSON object per line. The only place that knows (sockets and
// MessagePack come later).
func writeMessage(w io.Writer, message any) error {
	line, err := json.Marshal(message)
	if err != nil {
		return err
	}
	_, err = w.Write(append(line, '\n'))
	return err
}

// readMessage is the framing, reading side. io.EOF when the editor closed the pipe; lines that are not JSON are
// reported and skipped.
func readMessage(r *bufio.Reader) (*message, error) {
	for {
		line, err := r.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			var m message
			if bad := json.Unmarshal(line, &m); bad == nil {
				return &m, nil
			} else {
				fmt.Fprintf(os.Stderr, "agpu editor sdk: dropped a message that is not JSON (%v)\n", bad)
			}
		}
		if err != nil {
			return nil, err
		}
	}
}

// message is the envelope: a request (id + method), a response (id + result or error) or a notification (method).
type message struct {
	ID     *json.RawMessage `json:"id,omitempty"`
	Method string           `json:"method,omitempty"`
	Params json.RawMessage  `json:"params,omitempty"`
	Result json.RawMessage  `json:"result,omitempty"`
	Error  *BusError        `json:"error,omitempty"`
}

// BusError is an error on the bus: one of the protocol's codes (not-found, denied, plugin-error, timeout, ...) and
// a text. Calls into the editor return it; a handler that returns one decides the code the editor sees (any other
// error becomes plugin-error).
type BusError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *BusError) Error() string { return e.Message + " (" + e.Code + ")" }

// Errorf makes a BusError with a code.
func Errorf(code, format string, args ...any) *BusError {
	return &BusError{Code: code, Message: fmt.Sprintf(format, args...)}
}

type info struct {
	id, dir, project string
	manifest         json.RawMessage
}

type conn struct {
	out     io.Writer
	wmu     sync.Mutex
	mu      sync.Mutex
	nextID  uint64
	pending map[uint64]chan *message
	info    info
	timeout time.Duration
}

func newConn(out io.Writer) *conn {
	return &conn{out: out, nextID: 1, pending: map[uint64]chan *message{}, timeout: 30 * time.Second}
}

func (c *conn) getInfo() info {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.info
}

func (c *conn) write(m any) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if err := writeMessage(c.out, m); err != nil {
		// The editor is gone: nothing left to serve.
		os.Exit(0)
	}
}

func (c *conn) withPlugin(params map[string]any) map[string]any {
	if params == nil {
		params = map[string]any{}
	}
	params["plugin"] = c.getInfo().id
	return params
}

// request sends a request to the editor and blocks this goroutine (only) until the answer arrives. out may be nil.
func (c *conn) request(method string, params map[string]any, out any) error {
	wait := make(chan *message, 1)
	c.mu.Lock()
	id := c.nextID
	c.nextID++
	c.pending[id] = wait
	c.mu.Unlock()
	c.write(map[string]any{"id": id, "method": method, "params": c.withPlugin(params)})
	timer := time.NewTimer(c.timeout)
	defer timer.Stop()
	select {
	case answer := <-wait:
		if answer.Error != nil {
			return answer.Error
		}
		if out != nil && len(answer.Result) > 0 {
			if err := json.Unmarshal(answer.Result, out); err != nil {
				return Errorf("bad-params", "%s: unexpected answer: %v", method, err)
			}
		}
		return nil
	case <-timer.C:
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		return Errorf("timeout", "the editor did not answer %s in %v", method, c.timeout)
	}
}

func (c *conn) notify(method string, params map[string]any) {
	c.write(map[string]any{"method": method, "params": c.withPlugin(params)})
}

func (c *conn) respond(id *json.RawMessage, result any, err error) {
	if err != nil {
		bus, ok := err.(*BusError)
		if !ok {
			bus = &BusError{Code: "plugin-error", Message: err.Error()}
		}
		c.write(map[string]any{"id": id, "error": bus})
		return
	}
	if result == nil {
		result = struct{}{}
	}
	c.write(map[string]any{"id": id, "result": result})
}

// resolve hands an answer from the editor to the goroutine waiting for it.
func (c *conn) resolve(m *message) {
	var id uint64
	if m.ID == nil || json.Unmarshal(*m.ID, &id) != nil {
		return
	}
	c.mu.Lock()
	wait := c.pending[id]
	delete(c.pending, id)
	c.mu.Unlock()
	if wait != nil {
		wait <- m
	}
}
