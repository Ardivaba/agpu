package dev.agpu.editor.hosting;

import dev.agpu.editor.BusException;
import dev.agpu.editor.Command;
import dev.agpu.editor.Editor;
import dev.agpu.editor.Json;
import dev.agpu.editor.Plugin;
import dev.agpu.editor.Service;
import dev.agpu.editor.Ui;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * The host's handle on one loaded plugin instance: the protocol's plugin.* calls as methods. Every method goes
 * through the plugin's {@link Gate}, so a plugin's code runs one call at a time, in arrival order;
 * {@link Editor#request} steps out of the gate while it waits.
 * Holds no static state: dropping the binding and the plugin's class loader frees the plugin's classes.
 */
public final class PluginBinding {
    private final Plugin plugin;
    private final Gate gate = new Gate();
    private final Map<String, Map<String, Ui.Handler>> handlers = new HashMap<>();

    private PluginBinding(Plugin plugin) { this.plugin = plugin; }

    /** Creates the plugin (its constructor runs here) and wires it to the editor. Call {@link #start} next. */
    public static PluginBinding create(Class<?> type, String id, String directory, Map<String, Object> manifest, BusLink link) throws Exception {
        if (!Plugin.class.isAssignableFrom(type)) throw new IllegalArgumentException(type.getName() + " does not extend dev.agpu.editor.Plugin");
        Plugin plugin;
        try {
            var ctor = type.getDeclaredConstructor();
            ctor.setAccessible(true);
            plugin = (Plugin) ctor.newInstance();
        } catch (InvocationTargetException e) {
            throw unwrap(e);
        } catch (NoSuchMethodException e) {
            throw new IllegalArgumentException(type.getName() + " needs a constructor without parameters");
        }
        PluginBinding b = new PluginBinding(plugin);
        Plugin.Internals.bind(plugin, id, directory, manifest, new Editor(link, plugin, b.gate));
        b.scan();
        return b;
    }

    private static Exception unwrap(InvocationTargetException e) {
        Throwable t = e.getCause() != null ? e.getCause() : e;
        if (t instanceof Exception x) return x;
        return new RuntimeException(t);
    }

    private void scan() {
        for (Class<?> c = plugin.getClass(); c != null && c != Plugin.class; c = c.getSuperclass())
            for (Method m : c.getDeclaredMethods()) {
                Command command = m.getAnnotation(Command.class);
                Service service = m.getAnnotation(Service.class);
                if (command == null && service == null) continue;
                m.setAccessible(true);
                if (command != null) Plugin.Internals.commands(plugin).putIfAbsent(command.value(), () -> invoke(m, null));
                if (service != null) {
                    String name = service.method().isEmpty() ? m.getName() : service.method();
                    Plugin.Internals.services(plugin).putIfAbsent(service.value() + "\n" + name, p -> {
                        try { return invoke(m, p); }
                        catch (RuntimeException e) { throw e; }
                        catch (Exception e) { throw new Thrown(e); }
                    });
                }
            }
    }

    /** Carries a checked exception out of a Function. */
    private static final class Thrown extends RuntimeException {
        Thrown(Exception cause) { super(cause); }
    }

    private Object invoke(Method m, Object params) throws Exception {
        Object[] args = new Object[m.getParameterCount()];
        if (args.length == 1) {
            try { args[0] = Json.as(params, m.getGenericParameterTypes()[0]); }
            catch (IllegalArgumentException e) { throw new BusException("bad-params", m.getName() + ": " + e.getMessage()); }
        } else if (args.length > 1) {
            throw new BusException("plugin-error", m.getName() + ": a command or service method takes at most one parameter (the params)");
        }
        try { return m.invoke(plugin, args); }
        catch (InvocationTargetException e) { throw unwrap(e); }
    }

    /** Work done inside the plugin's gate. */
    public interface Body<T> { T run() throws Exception; }

    /** Runs anything inside the plugin's gate, on the ticket's turn. Every ticket taken must end up here (or in a method below). */
    public <T> T run(Gate.Ticket ticket, Body<T> body) throws Exception { return gated(ticket, body); }

    private <T> T gated(Gate.Ticket ticket, Body<T> body) throws Exception {
        gate.enter(ticket);
        try { return body.run(); }
        catch (Thrown t) { throw (Exception) t.getCause(); }
        finally { gate.leave(); }
    }

    /** A place in this plugin's queue: the host's reader takes one per call, in arrival order, and passes it to the call. */
    public Gate.Ticket ticket() { return gate.ticket(); }

    public Plugin plugin() { return plugin; }

    /** Starts the plugin, then says on the host's log what plugin.json lacks for the sources and importers it registered. */
    public void start() throws Exception {
        gated(null, () -> { plugin.start(); return null; });
        if (!plugin.manifest().isEmpty())
            for (String line : dev.agpu.editor.Assets.missing(plugin, plugin.manifest()))
                System.err.println("[agpu] plugin " + plugin.id() + ": plugin.json " + line);
    }

    public void stop() throws Exception { gated(null, () -> { plugin.stop(); return null; }); }

    /** plugin.render: the tree as a JSON value; the handlers of its nodes are kept for {@link #event}. */
    public Map<String, Object> render(Gate.Ticket ticket, String view) throws Exception {
        return gated(ticket, () -> {
            Ui.Node node = plugin.render(view);
            if (node == null) throw new IllegalStateException("render(\"" + view + "\") returned null");
            Map<String, Ui.Handler> map = new HashMap<>();
            node.collectHandlers(map);
            handlers.put(view, map);
            return node.toJson();
        });
    }

    /** plugin.event. */
    public void event(Gate.Ticket ticket, String view, String id, String kind, Object value) throws Exception {
        gated(ticket, () -> {
            // After a reload the new code has not rendered yet: render once to learn the handlers.
            if (!handlers.containsKey(view)) render(null, view);
            Ui.Handler h = handlers.get(view).get(id + "\n" + kind);
            if (h == null) h = Plugin.Internals.events(plugin).get(id);
            if (h != null) h.handle(value);
            else plugin.onEvent(view, id, kind, value);
            return null;
        });
    }

    /** plugin.command. */
    public void command(Gate.Ticket ticket, String command) throws Exception {
        gated(ticket, () -> {
            Ui.Action run = Plugin.Internals.commands(plugin).get(command);
            if (run == null) throw new BusException("not-found", "plugin '" + plugin.id() + "' has no command '" + command + "'");
            run.run();
            return null;
        });
    }

    /** plugin.call. */
    public Object call(Gate.Ticket ticket, String service, String method, Object params) throws Exception {
        return gated(ticket, () -> {
            Function<Object, Object> run = Plugin.Internals.services(plugin).get(service + "\n" + method);
            if (run == null) throw new BusException("not-found", "plugin '" + plugin.id() + "' does not provide " + service + "." + method);
            return Json.tree(run.apply(params));
        });
    }

    /** plugin.notify. */
    public void notify(Gate.Ticket ticket, String topic, Object data) throws Exception {
        gated(ticket, () -> {
            for (Consumer<Object> h : Plugin.Internals.subscribers(plugin, topic)) h.accept(data);
            return null;
        });
    }

    public Object saveState(Gate.Ticket ticket) throws Exception { return gated(ticket, () -> Json.tree(plugin.saveState())); }

    public void restoreState(Gate.Ticket ticket, Object state) throws Exception { gated(ticket, () -> { plugin.restoreState(state); return null; }); }

    /** A fresh, empty JSON object. */
    public static Map<String, Object> object() { return new LinkedHashMap<>(); }
}
