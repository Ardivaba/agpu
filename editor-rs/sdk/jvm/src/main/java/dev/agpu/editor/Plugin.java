package dev.agpu.editor;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * An editor plugin. The host creates one instance per load: a hot reload compiles the sources, makes a new instance
 * from the new classes (in a class loader of its own) and carries the state over through {@link #saveState} and
 * {@link #restoreState}. A plugin's code runs one call at a time; a call that waits for the editor lets others in.
 * <pre>
 * public class Hello extends Plugin {
 *     static class Counter { int count; }
 *     {@literal @}State Counter state = new Counter();
 *
 *     {@literal @}Override public Node render(String view) {
 *         return column(text("count: " + state.count), button("inc", "+1").onClick(() -> state.count++));
 *     }
 * }
 * </pre>
 */
public abstract class Plugin {
    /** The editor's services. Available from {@link #start} on (not in the constructor). */
    protected Editor editor;

    String id = "";
    String directory = "";
    Map<String, Object> manifest = new LinkedHashMap<>();

    final Map<String, List<Consumer<Object>>> subscriptions = new LinkedHashMap<>();
    final Map<String, Ui.Action> commands = new LinkedHashMap<>();
    final Map<String, Function<Object, Object>> services = new LinkedHashMap<>();
    final Map<String, Ui.Handler> events = new LinkedHashMap<>();

    /** The plugin's id from plugin.json. */
    public final String id() { return id; }

    /** The plugin's folder. */
    public final String directory() { return directory; }

    /** plugin.json as the editor read it. */
    public final Map<String, Object> manifest() { return manifest; }

    public final Editor editor() { return editor; }

    /** Called once after the plugin is created: subscribe to topics, register commands and services here. */
    public void start() throws Exception {}

    /** Called before the plugin's classes are dropped (hot reload), after {@link #saveState}. */
    public void stop() {}

    /** The view's UI tree, built from the plugin's current state. May call the editor. */
    public abstract Ui.Node render(String view) throws Exception;

    /** An event no handler took ({@code .onClick} and friends on the node, then {@link #on}, are tried first). */
    public void onEvent(String view, String id, String kind, Object value) throws Exception {}

    /** What survives a hot reload: any object {@link Json#tree} understands, null for nothing. Default: the {@link State} field. */
    public Object saveState() throws Exception {
        Field f = stateField();
        return f == null ? null : f.get(this);
    }

    /** Receives what {@link #saveState} of the previous code returned, as a JSON value. Default: read into the {@link State} field. */
    public void restoreState(Object state) throws Exception {
        Field f = stateField();
        if (f == null || state == null) return;
        Object value = Json.as(state, f.getGenericType());
        if (value != null) f.set(this, value);
    }

    private Field stateField() {
        for (Class<?> c = getClass(); c != null && c != Plugin.class; c = c.getSuperclass())
            for (Field f : c.getDeclaredFields())
                if (f.isAnnotationPresent(State.class)) {
                    f.setAccessible(true);
                    return f;
                }
        return null;
    }

    /** Registers a command in code (the alternative to {@link Command}). */
    protected final void command(String id, Ui.Action run) { commands.put(id, run); }

    /** Registers a service method in code (the alternative to {@link Service}); it receives the call's params as a JSON value. */
    protected final void service(String service, String method, Function<Object, Object> run) { services.put(service + "\n" + method, run); }

    /** Handles an event of the node with this id in any view (the alternative to {@code .onClick} on the node). */
    protected final void on(String nodeId, Ui.Handler handler) { events.put(nodeId, handler); }

    /** Subscribes to a topic; the same as {@code editor.subscribe}. */
    protected final void subscribe(String topic, Consumer<Object> handler) { editor.subscribe(topic, handler); }

    /** Internal: the host's access to a plugin, see {@link dev.agpu.editor.hosting.PluginBinding}. */
    public static final class Internals {
        private Internals() {}
        public static void bind(Plugin p, String id, String directory, Map<String, Object> manifest, Editor editor) {
            p.id = id; p.directory = directory; p.manifest = manifest; p.editor = editor;
        }
        public static Map<String, Ui.Action> commands(Plugin p) { return p.commands; }
        public static Map<String, Function<Object, Object>> services(Plugin p) { return p.services; }
        public static Map<String, Ui.Handler> events(Plugin p) { return p.events; }
        public static List<Consumer<Object>> subscribers(Plugin p, String topic) {
            synchronized (p.subscriptions) {
                List<Consumer<Object>> list = p.subscriptions.get(topic);
                return list == null ? List.of() : new ArrayList<>(list);
            }
        }
    }
}
