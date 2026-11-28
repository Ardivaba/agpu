package dev.agpu.host;

import dev.agpu.editor.BusException;
import dev.agpu.editor.Json;
import dev.agpu.editor.Plugin;
import dev.agpu.editor.hosting.BusLink;
import dev.agpu.editor.hosting.Gate;
import dev.agpu.editor.hosting.PluginBinding;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.lang.reflect.Modifier;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

/** A plugin of the project: its folder and the code currently loaded for it. */
final class Slot {
    /** One load of a plugin: its class loader and the SDK's handle on the instance. */
    record Loaded(URLClassLoader loader, PluginBinding binding, Path classes) {}

    /** A call the reader accepted: which load answers it, and its place in that plugin's queue. */
    record Call(Loaded loaded, Gate.Ticket ticket) {}

    final String id, dir;
    final Map<String, Object> manifest;
    private final BusLink link;
    private volatile Loaded current;   // answers the calls
    private Loaded previous;           // the code before the last reload, kept until the new code has taken the state
    private volatile String error;
    private int generation;

    Slot(String id, String dir, Map<String, Object> manifest, BusLink link) {
        this.id = id; this.dir = dir; this.manifest = manifest; this.link = link;
    }

    /** host.init: build if the output is missing or stale, then load. Returns the error text, or null. */
    String firstLoad() {
        try {
            Builder.Result build = Builder.build(this, false);
            if (!build.ok()) return error = build.error();
            current = load(build);
            Builder.warmUp(this);
            return error = null;
        } catch (Throwable e) {
            e.printStackTrace();
            return error = e.getClass().getSimpleName() + ": " + e.getMessage();
        }
    }

    /** A fresh class loader over the built classes and the plugin's Maven dependencies; the plugin instance; start(). */
    private Loaded load(Builder.Result build) throws Exception {
        List<URL> urls = new ArrayList<>();
        for (Path p : build.classpath()) urls.add(p.toUri().toURL());
        // Parent: the host's loader, which has the SDK (one Plugin type for the host and every plugin) and the JDK.
        URLClassLoader loader = new URLClassLoader(id + "#" + (++generation), urls.toArray(new URL[0]), Main.class.getClassLoader());
        try {
            Class<?> type = findPluginClass(loader, build.classes());
            PluginBinding binding = PluginBinding.create(type, id, dir, manifest, link);
            binding.start();
            return new Loaded(loader, binding, build.classes());
        } catch (Throwable e) {
            try { loader.close(); } catch (IOException ignored) { }
            if (e instanceof Exception x) throw x;
            throw new RuntimeException(e.getClass().getSimpleName() + ": " + e.getMessage(), e); // NoClassDefFoundError and friends
        }
    }

    /** The class named by plugin.json "class", or the one concrete class under the build output that extends Plugin. */
    private Class<?> findPluginClass(ClassLoader loader, Path classes) throws Exception {
        if (manifest.get("class") instanceof String name) return Class.forName(name, true, loader);
        List<Class<?>> found = new ArrayList<>();
        try (Stream<Path> files = Files.walk(classes)) {
            for (Path f : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".class"))::iterator) {
                String name = classes.relativize(f).toString();
                name = name.substring(0, name.length() - ".class".length()).replace('/', '.').replace('\\', '.');
                if (name.equals("module-info") || name.endsWith("package-info")) continue;
                Class<?> c = Class.forName(name, false, loader);
                if (Plugin.class.isAssignableFrom(c) && !Modifier.isAbstract(c.getModifiers())) found.add(c);
            }
        }
        if (found.size() == 1) return found.get(0);
        throw new IllegalStateException(found.isEmpty()
            ? "no class extends dev.agpu.editor.Plugin"
            : found.size() + " classes extend Plugin; name one in plugin.json: \"class\": \"<class name>\"");
    }

    /**
     * plugin.reload: build (the old code keeps answering meanwhile), load the new classes beside the old ones, then
     * switch. Any failure leaves the old code in place and is reported as ok: false.
     */
    Object reload() {
        synchronized (reloading) { return reloadNow(); } // one reload of a plugin at a time; calls are not held up
    }

    private final Object reloading = new Object();

    private Object reloadNow() {
        long started = System.nanoTime();
        Builder.Result build;
        try { build = Builder.build(this, true); }
        catch (Throwable e) { build = new Builder.Result(false, null, List.of(), e.toString(), 0, ""); }
        if (!build.ok()) {
            Main.log(id + ": reload: build failed after " + build.ms() + " ms, the old code stays");
            return Json.object("ok", false, "error", build.error(), "buildMs", build.ms());
        }
        long swapStarted = System.nanoTime();
        Loaded fresh;
        try { fresh = load(build); }
        catch (Throwable e) {
            Main.log(id + ": reload: the new code failed to load, the old code stays: " + e);
            return Json.object("ok", false, "error", e.getClass().getSimpleName() + ": " + e.getMessage(), "buildMs", build.ms());
        }
        Loaded old = current;
        try {
            // Switch inside the old code's gate: calls it already accepted finish on it first.
            if (old != null) old.binding().run(null, () -> { swap(fresh); return null; });
            else swap(fresh);
        } catch (Exception e) {
            swap(fresh);
        }
        double swapMs = (System.nanoTime() - swapStarted) / 1e6;
        long totalMs = (System.nanoTime() - started) / 1_000_000;
        Main.log(String.format("%s: reloaded (%s): build %d ms, swap %.1f ms, total %d ms", id, build.how(), build.ms(), swapMs, totalMs));
        return Json.object("ok", true, "buildMs", build.ms(), "swapMs", Math.round(swapMs * 10) / 10.0, "build", build.how());
    }

    private synchronized void swap(Loaded fresh) {
        retirePrevious();
        previous = current;
        current = fresh;
        error = null;
    }

    /** Called by the reader for every other plugin.* call: fixes which load answers and its turn. */
    Call accept() {
        Loaded l = current;
        return new Call(l, l == null ? null : l.binding().ticket());
    }

    /** Every other plugin.* call. Runs on a virtual thread. */
    Object dispatch(Call call, String method, Map<String, Object> p) throws Exception {
        Loaded l = call.loaded();
        if (l == null) throw new BusException("unavailable", "plugin '" + id + "' is not loaded: " + error);
        PluginBinding b = l.binding();
        return b.run(call.ticket(), () -> {
            if (method.equals("plugin.restoreState")) {
                try { b.restoreState(null, p.get("state")); }
                catch (Exception e) {
                    synchronized (this) {
                        if (previous == null || current != l) throw e;
                        // The new code cannot take the state: back to the old code, which still has it.
                        current = previous;
                        previous = null;
                        close(l);
                    }
                    throw new BusException("plugin-error", "restoreState failed, the previous code is back: " + e.getClass().getSimpleName() + ": " + e.getMessage());
                }
                synchronized (this) { if (current == l) retirePrevious(); }
                return null;
            }
            synchronized (this) { if (current == l) retirePrevious(); }
            switch (method) {
                case "plugin.render": return Json.object("tree", b.render(null, view(p)));
                case "plugin.event": b.event(null, view(p), need(p, "id"), need(p, "kind"), p.get("value")); return null;
                case "plugin.command": b.command(null, need(p, "command")); return null;
                case "plugin.call": return b.call(null, need(p, "service"), need(p, "method"), p.get("params"));
                case "plugin.notify": b.notify(null, need(p, "topic"), p.get("data")); return null;
                case "plugin.saveState": return Json.object("state", b.saveState(null));
                default: throw new BusException("unknown-method", "the jvm host has no method '" + method + "'");
            }
        });
    }

    private static String view(Map<String, Object> p) { return p.get("view") instanceof String s ? s : "main"; }

    private static String need(Map<String, Object> p, String name) {
        if (p.get(name) instanceof String s) return s;
        throw new BusException("bad-params", "'" + name + "' is missing");
    }

    private void retirePrevious() {
        Loaded old = previous;
        previous = null;
        if (old == null) return;
        try { old.binding().plugin().stop(); }
        catch (Throwable e) { Main.log(id + ": stop: " + e); }
        close(old);
    }

    /** Closes a load's class loader (its jars and class files are released; the classes go when nothing refers to them). */
    private void close(Loaded loaded) {
        try { loaded.loader().close(); }
        catch (IOException e) { Main.log(id + ": closing the old class loader: " + e); }
        Builder.discard(this, loaded.classes());
        watchUnload(id, new WeakReference<>(loaded.loader()));
    }

    /** Reports whether the old classes really left memory (their loader was collected). Holds only a weak reference. */
    private static void watchUnload(String id, WeakReference<ClassLoader> weak) {
        Thread.ofVirtual().start(() -> {
            try {
                for (int i = 0; i < 40; i++) {
                    Thread.sleep(250);
                    System.gc();
                    if (weak.get() == null) { Main.log(id + ": the old code is unloaded"); return; }
                }
                Main.log(id + ": the old code (" + weak.get() + ") is still referenced after 10 s; it stays in memory");
            } catch (InterruptedException e) { /* shutting down */ }
        });
    }
}
