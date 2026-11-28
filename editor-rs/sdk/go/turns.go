package editor

import "sync"

// turns says whose turn it is. Plugin code runs one handler at a time, in the order the editor's messages arrived
// (four change events sent back to back must leave the last value in the state); a handler gives its turn up while
// it waits for the editor and takes it back, oldest first, when the answer is there.
type turns struct {
	mu      sync.Mutex
	wake    *sync.Cond
	busy    bool
	next    uint64
	waiting map[uint64]bool
}

func newTurns() *turns {
	t := &turns{waiting: map[uint64]bool{}}
	t.wake = sync.NewCond(&t.mu)
	return t
}

// ticket is called by the reader as a message arrives, so tickets are in arrival order whatever the goroutines do
// next.
func (t *turns) ticket() uint64 {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.next++
	t.waiting[t.next] = true
	return t.next
}

func (t *turns) first() uint64 {
	var first uint64
	for ticket := range t.waiting {
		if first == 0 || ticket < first {
			first = ticket
		}
	}
	return first
}

// enter waits for this ticket's turn. again: the ticket gave its turn up earlier and queues once more.
func (t *turns) enter(ticket uint64, again bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if again {
		t.waiting[ticket] = true
	}
	for t.busy || t.first() != ticket {
		t.wake.Wait()
	}
	delete(t.waiting, ticket)
	t.busy = true
}

func (t *turns) leave() {
	t.mu.Lock()
	t.busy = false
	t.mu.Unlock()
	t.wake.Broadcast()
}
