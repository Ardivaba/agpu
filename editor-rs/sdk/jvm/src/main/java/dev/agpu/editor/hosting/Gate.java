package dev.agpu.editor.hosting;

import java.util.ArrayDeque;
import java.util.concurrent.CompletableFuture;

/**
 * One plugin's turnstile: its code runs one call at a time, in the order the calls arrived. The host's reader takes
 * a {@link Ticket} for each call as it reads it (that fixes the order), the thread that runs the call waits for its
 * turn. A call that waits for the editor steps out ({@link #release}) and queues again when the answer is there, so
 * a plugin can be called while it waits, also by itself.
 */
public final class Gate {
    /** A place in the queue. */
    public static final class Ticket {
        final CompletableFuture<Void> turn = new CompletableFuture<>();
    }

    private final ArrayDeque<Ticket> waiting = new ArrayDeque<>();
    private boolean busy;
    private Thread owner;
    private int depth;

    /** Takes the next place in the queue. Never blocks. */
    public synchronized Ticket ticket() {
        Ticket t = new Ticket();
        if (!busy) { busy = true; t.turn.complete(null); }
        else waiting.add(t);
        return t;
    }

    /** Waits for the ticket's turn and enters. Re-entrant: the thread inside enters again at once (pass null). */
    public void enter(Ticket ticket) {
        synchronized (this) {
            if (owner == Thread.currentThread()) {
                depth++;
                if (ticket != null) cancel(ticket);
                return;
            }
        }
        if (ticket == null) ticket = ticket();
        ticket.turn.join();
        synchronized (this) { owner = Thread.currentThread(); depth = 1; }
    }

    /** Leaves; the next ticket's turn comes when the outermost enter is left. */
    public synchronized void leave() {
        if (owner != Thread.currentThread()) return;
        if (--depth > 0) return;
        pass();
    }

    /** Steps out completely, whatever the depth, and returns the depth for {@link #reacquire}. 0 when the thread is not inside. */
    public synchronized int release() {
        if (owner != Thread.currentThread()) return 0;
        int d = depth;
        depth = 0;
        pass();
        return d;
    }

    /** Queues again and comes back in at the depth {@link #release} returned. */
    public void reacquire(int depth) {
        if (depth == 0) return;
        ticket().turn.join();
        synchronized (this) { owner = Thread.currentThread(); this.depth = depth; }
    }

    private void pass() {
        owner = null;
        Ticket next = waiting.poll();
        if (next == null) busy = false;
        else next.turn.complete(null);
    }

    // A ticket that turned out not to be needed: its thread was already inside, so it is still waiting. Drop it.
    private void cancel(Ticket ticket) {
        waiting.remove(ticket);
    }
}
