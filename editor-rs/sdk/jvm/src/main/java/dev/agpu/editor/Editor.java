package dev.agpu.editor;

import dev.agpu.editor.hosting.BusLink;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import dev.agpu.editor.hosting.Gate;
import java.util.function.Consumer;

/**
 * The plugin's side of the bus: everything a plugin can ask of the editor. Calls block until the answer is there.
 * While a call waits, the plugin lets other calls in (the host runs each call on a virtual thread and a plugin's
 * code one at a time), so plugins never deadlock on each other, or on themselves.
 * <p>
 * The services are fields, so Java and Kotlin read the same: {@code editor.scene.entities()}, {@code editor.log.info("hi")}.
 */
public final class Editor {
    private final BusLink link;
    private final Plugin plugin;
    private final Gate gate;

    public final Log log = new Log();
    public final Scene scene = new Scene();
    public final Selection selection = new Selection();
    public final Commands commands = new Commands();

    /** Internal: the host creates the editor of a plugin. */
    public Editor(BusLink link, Plugin plugin, Gate gate) {
        this.link = link;
        this.plugin = plugin;
        this.gate = gate;
    }

    /** The project's folder (absolute). */
    public String project() { return link.project(); }

    /** Calls a service another plugin provides, in any language. The service must be listed in {@code uses}. */
    public Object call(String service, String method, Object params) {
        return request("bus.call", Json.object("service", service, "method", method, "params", Json.tree(params)));
    }

    /** As {@link #call}, with the answer read into a type (a record, a class, a Map). */
    public <T> T call(String service, String method, Object params, Class<T> answer) {
        return Json.as(call(service, method, params), answer);
    }

    /** As {@link #call}, without waiting: for plugins that prefer futures. */
    public CompletableFuture<Object> callAsync(String service, String method, Object params) {
        Map<String, Object> p = stamp(Json.object("service", service, "method", method, "params", Json.tree(params)));
        // Completed on a thread of its own, so what the plugin chains onto the future never runs on the host's reader.
        return CompletableFuture.supplyAsync(() -> link.request("bus.call", p), work -> Thread.ofVirtual().start(work));
    }

    /** Publishes to a topic. Plugin topics contain a {@code /}. */
    public void publish(String topic, Object data) {
        send("bus.publish", Json.object("topic", topic, "data", Json.tree(data)));
    }

    /** Subscribes to a topic ({@code scene.changed}, {@code selection.changed}, or a plugin topic). */
    public void subscribe(String topic, Consumer<Object> handler) {
        synchronized (plugin.subscriptions) {
            plugin.subscriptions.computeIfAbsent(topic, t -> new ArrayList<>()).add(handler);
        }
        request("bus.subscribe", Json.object("topic", topic));
    }

    /** Asks the editor to render a view again. */
    public void invalidate(String view) { send("ui.invalidate", Json.object("view", view)); }

    /** Any editor request by its wire name, for methods newer than this SDK. {@code plugin} is filled in. */
    public Object request(String method, Map<String, Object> params) {
        stamp(params);
        // Let other calls to this plugin in while this one waits for the editor.
        int depth = gate.release();
        try {
            return link.request(method, params);
        } finally {
            gate.reacquire(depth);
        }
    }

    /** Any editor notification by its wire name. */
    public void send(String method, Map<String, Object> params) { link.send(method, stamp(params)); }

    private Map<String, Object> stamp(Map<String, Object> params) {
        params.put("plugin", plugin.id());
        return params;
    }

    public final class Log {
        public void info(String text) { write("info", text); }
        public void warn(String text) { write("warn", text); }
        public void error(String text) { write("error", text); }
        private void write(String level, String text) { send("log.write", Json.object("level", level, "text", text)); }
    }

    /** One row of {@code scene.entities}. The id is the JSON value the editor gave (a Long or a String): pass it back as it came. */
    public record EntityInfo(Object id, String name, List<String> components) {}

    /** The answer of {@code scene.get}. {@code components} is whatever the editor sent (see the contract). */
    public record Entity(Object id, String name, double[] position, Object components) {}

    public final class Scene {
        /** Every entity of the scene. Needs {@code scene.read}. */
        public List<EntityInfo> entities() {
            List<EntityInfo> out = new ArrayList<>();
            if (request("scene.entities", new LinkedHashMap<>()) instanceof Map<?, ?> r && r.get("entities") instanceof List<?> list)
                for (Object o : list) {
                    if (!(o instanceof Map<?, ?> e)) continue;
                    List<String> components = new ArrayList<>();
                    if (e.get("components") instanceof List<?> cs) for (Object c : cs) components.add(String.valueOf(c));
                    out.add(new EntityInfo(e.get("id"), String.valueOf(e.get("name")), components));
                }
            return out;
        }

        /** One entity with its position and component fields. Needs {@code scene.read}. */
        public Entity get(Object entity) {
            if (!(request("scene.get", Json.object("entity", entity)) instanceof Map<?, ?> r)) throw new BusException("not-found", "scene.get returned nothing");
            double[] position = new double[3];
            if (r.get("position") instanceof List<?> p)
                for (int i = 0; i < 3 && i < p.size(); i++) if (p.get(i) instanceof Number n) position[i] = n.doubleValue();
            return new Entity(r.get("id"), String.valueOf(r.get("name")), position, r.get("components"));
        }

        /** {@code scene.set} with any of its optional members ({@code name}, {@code position}, {@code component} + {@code field} + {@code value}). One undoable step. Needs {@code scene.write}. */
        public void set(Object entity, Map<String, Object> changes) {
            Map<String, Object> p = Json.object("entity", entity);
            p.putAll(changes);
            request("scene.set", p);
        }

        public void setName(Object entity, String name) { set(entity, Json.object("name", name)); }
        public void setPosition(Object entity, double x, double y, double z) { set(entity, Json.object("position", List.of(x, y, z))); }
        public void setField(Object entity, String component, String field, Object value) {
            set(entity, Json.object("component", component, "field", field, "value", Json.tree(value)));
        }
    }

    public final class Selection {
        public List<Object> get() {
            if (request("selection.get", new LinkedHashMap<>()) instanceof Map<?, ?> r && r.get("entities") instanceof List<?> list) return new ArrayList<>(list);
            return new ArrayList<>();
        }
        public void set(List<?> entities) { request("selection.set", Json.object("entities", new ArrayList<>(entities))); }
        public void set(Object... entities) { set(Arrays.asList(entities)); }
    }

    public final class Commands {
        /** Runs any command of the editor or of a plugin by its id. */
        public void run(String command) { request("commands.run", Json.object("command", command)); }
    }
}
