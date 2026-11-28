package dev.agpu.host;

import dev.agpu.editor.BusException;
import dev.agpu.editor.Json;
import dev.agpu.editor.hosting.BusLink;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * The JVM extension host of the A&GPU editor. Protocol: ../../../CONTRACT.md, "Bus protocol v0".
 * <p>
 * One process loads every JVM plugin of a project, each in a class loader of its own. Threads:
 * the reader (the main thread) reads messages, answers host.ping itself, completes the answers to our own requests
 * and starts a virtual thread for everything else; it never runs plugin code and never blocks. A plugin's code runs
 * one call at a time, in arrival order (its Gate); a call that waits for the editor steps aside meanwhile.
 */
public final class Main {
    static final String SDK_VERSION = "0.1.0";
    static final Map<String, Slot> SLOTS = new ConcurrentHashMap<>();
    static final Link BUS = new Link();

    public static void main(String[] args) {
        // Plugin code that prints must not corrupt the protocol: stdout belongs to the bus.
        System.setOut(System.err);
        String protocol = System.getenv("AGPU_BUS_PROTOCOL");
        if (protocol != null && !protocol.equals("0")) log("AGPU_BUS_PROTOCOL=" + protocol + ": this host speaks protocol 0");

        Map<String, Object> message;
        while ((message = Wire.read()) != null) {
            try { handle(message); }
            catch (Throwable e) { log("reader: " + e); }
        }
        System.exit(0); // the editor closed our stdin
    }

    static void log(String text) { System.err.println("[jvm host] " + text); }

    interface Work { Object run() throws Exception; }

    @SuppressWarnings("unchecked")
    static void handle(Map<String, Object> message) {
        String method = message.get("method") instanceof String s ? s : null;
        Long id = message.get("id") instanceof Number n ? n.longValue() : null;
        if (method == null) {
            if (id != null) BUS.complete(id, message);
            return;
        }
        Map<String, Object> p = message.get("params") instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>();

        switch (method) {
            case "host.ping" -> { reply(id, new LinkedHashMap<>()); return; }
            case "host.shutdown" -> { reply(id, new LinkedHashMap<>()); System.exit(0); return; }
            case "host.init" -> { answer(id, () -> init(p)); return; }
            default -> { }
        }
        if (!method.startsWith("plugin.")) {
            fail(id, "unknown-method", "the jvm host has no method '" + method + "'");
            return;
        }
        Slot slot = p.get("plugin") instanceof String name ? SLOTS.get(name) : null;
        if (slot == null) {
            fail(id, "not-found", "the jvm host has no plugin '" + p.get("plugin") + "'");
            return;
        }
        if (method.equals("plugin.reload")) {
            answer(id, slot::reload);
            return;
        }
        // The place in the plugin's queue is taken here, on the reader, so calls run in the order they arrived.
        Slot.Call call = slot.accept();
        answer(id, () -> slot.dispatch(call, method, p));
    }

    static Object init(Map<String, Object> p) {
        long started = System.nanoTime();
        if (p.get("protocol") instanceof Number n && n.intValue() != 0)
            throw new BusException("bad-params", "protocol " + n + " is not supported (this host speaks 0)");
        BUS.project = p.get("project") instanceof String s ? s : String.valueOf(System.getenv("AGPU_PROJECT"));
        List<Object> results = new ArrayList<>();
        if (p.get("plugins") instanceof List<?> plugins)
            for (Object o : plugins) {
                if (!(o instanceof Map<?, ?> entry)) continue;
                String id = String.valueOf(entry.get("id"));
                @SuppressWarnings("unchecked")
                Map<String, Object> manifest = entry.get("manifest") instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>();
                Slot slot = SLOTS.computeIfAbsent(id, k -> new Slot(id, String.valueOf(entry.get("dir")), manifest, BUS));
                String error = slot.firstLoad();
                results.add(error == null ? Json.object("id", id, "ok", true) : Json.object("id", id, "ok", false, "error", error));
            }
        log("init: " + results.size() + " plugin(s) in " + (System.nanoTime() - started) / 1_000_000 + " ms");
        return Json.object("runtime", "java " + System.getProperty("java.version"), "sdk", SDK_VERSION, "plugins", results);
    }

    /** Runs the work on a virtual thread and sends its answer to request {@code id}; a notification (no id) gets none. */
    static void answer(Long id, Work work) {
        Thread.ofVirtual().start(() -> {
            try {
                Object result = work.run();
                reply(id, result == null ? new LinkedHashMap<>() : result);
            } catch (Throwable e) {
                Throwable t = e instanceof CompletionException && e.getCause() != null ? e.getCause() : e;
                if (t instanceof BusException b) fail(id, b.code, String.valueOf(b.getMessage()));
                else {
                    t.printStackTrace();
                    fail(id, "plugin-error", t.getClass().getSimpleName() + ": " + t.getMessage());
                }
            }
        });
    }

    static void reply(Long id, Object result) {
        if (id != null) Wire.write(Json.object("id", id, "result", result));
    }

    static void fail(Long id, String code, String message) {
        if (id != null) Wire.write(Json.object("id", id, "error", Json.object("code", code, "message", message)));
        else log(code + ": " + message);
    }

    /** Our requests to the editor: ids, and the futures waiting for their answers. */
    static final class Link implements BusLink {
        private final AtomicLong next = new AtomicLong();
        private final Map<Long, CompletableFuture<Object>> pending = new ConcurrentHashMap<>();
        volatile String project = "";

        @Override public String project() { return project; }

        @Override public CompletableFuture<Object> requestAsync(String method, Map<String, Object> params) {
            long id = next.incrementAndGet();
            CompletableFuture<Object> future = new CompletableFuture<>();
            pending.put(id, future);
            Wire.write(Json.object("id", id, "method", method, "params", params));
            return future;
        }

        @Override public Object request(String method, Map<String, Object> params) {
            try {
                return requestAsync(method, params).join();
            } catch (CompletionException e) {
                if (e.getCause() instanceof BusException b) throw new BusException(b.code, b.getMessage()); // a stack trace of this thread
                throw e;
            }
        }

        @Override public void send(String method, Map<String, Object> params) {
            Wire.write(Json.object("method", method, "params", params));
        }

        void complete(long id, Map<String, Object> message) {
            CompletableFuture<Object> future = pending.remove(id);
            if (future == null) return;
            // completeAsync-free: the waiters are parked threads, completing only unparks them (no plugin code runs here)
            if (message.get("error") instanceof Map<?, ?> e)
                future.completeExceptionally(new BusException(String.valueOf(e.get("code")), String.valueOf(e.get("message"))));
            else future.complete(message.get("result"));
        }
    }
}
