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
    /** The project's files as the asset browser sees them (v0.1). Needs {@code assets.read}. */
    public final AssetsApi assets = new AssetsApi();

    // ---- topics: the editor's own (subscribe), and the asset registry's ----
    public static final String SCENE_CHANGED = "scene.changed";
    public static final String SELECTION_CHANGED = "selection.changed";
    public static final String SCENE_SAVED = "scene.saved";
    public static final String ASSETS_CHANGED = "assets.changed";
    public static final String ASSETS_PROGRESS = "assets/progress";

    /** Payload of {@link #SCENE_CHANGED}. */
    public record SceneChange(Object entity, String plugin, String what) {}
    /** Payload of {@link #SELECTION_CHANGED}. */
    public record SelectionChange(List<Object> entities) {}
    /** Payload of {@link #SCENE_SAVED}. */
    public record SceneSave(String path, String plugin) {}
    /** One entry of {@link AssetsChange}: kind is added, modified or removed. */
    public record AssetChange(String path, String kind) {}
    /** Payload of {@link #ASSETS_CHANGED}. */
    public record AssetsChange(List<AssetChange> changes, int total) {}
    /** Payload of {@link #ASSETS_PROGRESS}: op import / restore / reimport / browse, stage describe / fetch / import / write / done / failed. */
    public record AssetProgress(String op, String source, String item, String stage, double done, double total, String message) {}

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

    /**
     * Calls a method of another plugin that may answer {@code {pending: true, job}} (an asset source's {@code fetch},
     * an importer's {@code import}) and waits for its result as the registry does: polls until it is done (at most ten
     * minutes). With {@code job} (the job this code itself runs in) the other side's progress is passed on and a
     * cancel is forwarded.
     */
    public Object callJob(String service, String method, Object params, Assets.Job job) {
        Object answer = call(service, method, params);
        if (!(answer instanceof Map<?, ?> first) || !Boolean.TRUE.equals(first.get("pending"))) return answer;
        Object theirs = first.get("job");
        long started = System.nanoTime();
        long pause = 100;
        while (true) {
            double waited = (System.nanoTime() - started) / 1e9;
            BusException stop = job != null && job.cancelled() ? new BusException("cancelled", "the job was cancelled")
                : waited > 600 ? new BusException("timeout", service + "." + method + " did not finish in 600 s") : null;
            if (stop != null) {
                try { call(service, "cancel", Json.object("job", theirs)); } catch (BusException ignored) {}
                throw stop;
            }
            try { Thread.sleep(pause); }
            catch (InterruptedException e) {     // our job was cancelled (a cancel interrupts its thread): pass it on
                try { call(service, "cancel", Json.object("job", theirs)); } catch (BusException ignored) {}
                throw new BusException("cancelled", "the job was cancelled");
            }
            if (waited > 2) pause = 500;
            if (!(call(service, "poll", Json.object("job", theirs)) instanceof Map<?, ?> polled)) continue;
            if (Boolean.TRUE.equals(polled.get("done"))) return polled.get("result");
            if (job != null && polled.get("progress") instanceof Map<?, ?> progress)
                job.progress(num(progress.get("done")), num(progress.get("total")), progress.get("message") instanceof String m ? m : null);
        }
    }

    static double num(Object v) { return v instanceof Number n ? n.doubleValue() : 0; }
    static String text(Object v) { return v == null ? null : String.valueOf(v); }
    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object v) { return v instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>(); }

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

    /** Internal: runs work outside the plugin's gate, so other calls to the plugin (a poll of this very job) are served meanwhile. */
    <T> T outside(java.util.concurrent.Callable<T> work) throws Exception {
        int depth = gate.release();
        try { return work.call(); }
        finally { gate.reacquire(depth); }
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

    /** The answer of {@code scene.get}. {@code components} is whatever the editor sent (see the contract); {@code raw}
     * the whole answer (v0.1: rotation, scale, mesh, material, visible, list). */
    public record Entity(Object id, String name, double[] position, Object components, Map<String, Object> raw) {
        /** Every component in order (v0.1). */
        public List<ComponentInfo> list() {
            List<ComponentInfo> out = new ArrayList<>();
            if (raw.get("list") instanceof List<?> l) for (Object o : l) out.add(ComponentInfo.of(map(o)));
            return out;
        }
    }

    /** One component of an entity ({@code scene.components}, v0.1). runs: GPU, CPU, Mixed or ?. values: the authored
     * ones, the type's default where nothing is authored, in the editor's order. */
    public record ComponentInfo(int index, String type, int ordinal, boolean enabled, String title, String runs, Map<String, Object> values, Map<String, Object> raw) {
        static ComponentInfo of(Map<String, Object> o) {
            String type = String.valueOf(o.get("type"));
            return new ComponentInfo((int) num(o.get("index")), type, (int) num(o.get("ordinal")), !Boolean.FALSE.equals(o.get("enabled")),
                o.get("title") instanceof String t && !t.isEmpty() ? t : type, o.get("runs") instanceof String r ? r : "?", map(o.get("values")), o);
        }
    }

    /** One field of a component type. kind: property or state. */
    public record FieldInfo(String name, String type, String kind, Object defaultValue, String title, Double min, Double max, Double step,
                            boolean color, String group, String description, Map<String, Object> raw) {
        static FieldInfo of(Map<String, Object> o) {
            String name = String.valueOf(o.get("name"));
            return new FieldInfo(name, text(o.get("type")), o.get("kind") instanceof String k ? k : "property", o.get("default"),
                o.get("title") instanceof String t ? t : name, o.get("min") instanceof Number n ? n.doubleValue() : null,
                o.get("max") instanceof Number n ? n.doubleValue() : null, o.get("step") instanceof Number n ? n.doubleValue() : null,
                Boolean.TRUE.equals(o.get("color")), text(o.get("group")), text(o.get("description")), o);
        }
    }

    /** A component type of the project ({@code scene.componentTypes}, v0.1). */
    public record ComponentType(String type, String title, String category, String runs, String description, String file,
                                List<Object> events, List<FieldInfo> fields, Map<String, Object> raw) {
        static ComponentType of(Map<String, Object> o) {
            String type = String.valueOf(o.get("type"));
            List<FieldInfo> fields = new ArrayList<>();
            if (o.get("fields") instanceof List<?> l) for (Object f : l) fields.add(FieldInfo.of(map(f)));
            return new ComponentType(type, o.get("title") instanceof String t && !t.isEmpty() ? t : type, o.get("category") instanceof String c ? c : "",
                o.get("runs") instanceof String r ? r : "?", o.get("description") instanceof String d ? d : "", o.get("file") instanceof String f ? f : "",
                o.get("events") instanceof List<?> e ? new ArrayList<>(e) : new ArrayList<>(), fields, o);
        }
    }

    /** The answer of {@code scene.save}: saved is false when the file already said the same. */
    public record SaveResult(boolean saved, String path, Map<String, Object> raw) {}

    /** The answer of {@code scene.isDirty}. */
    public record DirtyState(boolean dirty, int unsavedEdits, boolean readOnly, Map<String, Object> raw) {}

    /** One file of the project as the asset browser sees it; raw has everything else {@code assets.get} answers. */
    public record AssetEntry(String path, String name, String type, long size, double modified, int usedBy, String runs, String title, Map<String, Object> raw) {
        static AssetEntry of(Map<String, Object> o) {
            return new AssetEntry(String.valueOf(o.get("path")), text(o.get("name")), text(o.get("type")), (long) num(o.get("size")), num(o.get("modified")),
                (int) num(o.get("usedBy")), text(o.get("runs")), text(o.get("title")), o);
        }
    }

    /** The answer of {@code assets.list}: at most limit entries, and how many there are in all. */
    public record AssetList(List<AssetEntry> assets, int total, Map<String, Object> raw) {}

    /** Which component of an entity: its index in the entity's list ({@link #at}), or its type with an ordinal
     * ({@link #of}: which instance of that type, 0 = the first). */
    public record Component(Integer index, String type, int ordinal) {
        public static Component at(int index) { return new Component(index, null, 0); }
        public static Component of(String type) { return new Component(null, type, 0); }
        public static Component of(String type, int ordinal) { return new Component(null, type, ordinal); }
        Map<String, Object> into(Map<String, Object> p) {
            if (index != null) p.put("index", index);
            else if (type != null) { p.put("type", type); if (ordinal != 0) p.put("ordinal", ordinal); }
            else throw new BusException("bad-params", "component: an index or a type name is needed");
            return p;
        }
    }

    /** What {@code scene.createEntity} makes. mesh: a mesh of the scene or a primitive (box, sphere, capsule, cylinder,
     * plane); rotation: a quaternion x, y, z, w; component: a type and its values. */
    public static final class NewEntity {
        final Map<String, Object> props = new LinkedHashMap<>();
        public NewEntity name(String name) { props.put("name", name); return this; }
        public NewEntity mesh(String mesh) { props.put("mesh", mesh); return this; }
        public NewEntity material(String material) { props.put("material", material); return this; }
        public NewEntity position(double x, double y, double z) { props.put("position", List.of(x, y, z)); return this; }
        public NewEntity rotation(double x, double y, double z, double w) { props.put("rotation", List.of(x, y, z, w)); return this; }
        public NewEntity scale(double x, double y, double z) { props.put("scale", List.of(x, y, z)); return this; }
        @SuppressWarnings("unchecked")
        public NewEntity component(String type, Map<String, Object> values) {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("type", type);
            if (values != null) one.putAll(values);
            ((List<Object>) props.computeIfAbsent("components", k -> new ArrayList<>())).add(one);
            return this;
        }
    }

    /** What {@code assets.list} lists. type: folder scene component model mesh material texture sound shader plugin font
     * project text other; folder: everything under it; query: words that must all be in the path. */
    public static final class AssetQuery {
        final Map<String, Object> props = new LinkedHashMap<>();
        public AssetQuery type(String type) { props.put("type", type); return this; }
        public AssetQuery folder(String folder) { props.put("folder", folder); return this; }
        public AssetQuery query(String query) { props.put("query", query); return this; }
        public AssetQuery limit(int limit) { props.put("limit", limit); return this; }
        public AssetQuery hidden(boolean hidden) { props.put("hidden", hidden); return this; }
    }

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
            return new Entity(r.get("id"), String.valueOf(r.get("name")), position, r.get("components"), map(r));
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
        /** {@code setField} on the ordinal-th component of that type (v0.1). */
        public void setField(Object entity, String component, int ordinal, String field, Object value) {
            set(entity, Json.object("component", component, "ordinal", ordinal, "field", field, "value", Json.tree(value)));
        }

        // ---- v0.1: every write is one undo step, applies to the running game and stays unsaved until save() ----

        /** Every component of an entity, in order. */
        public List<ComponentInfo> components(Object entity) {
            List<ComponentInfo> out = new ArrayList<>();
            if (map(request("scene.components", Json.object("entity", entity))).get("components") instanceof List<?> l)
                for (Object o : l) out.add(ComponentInfo.of(map(o)));
            return out;
        }

        /** Every component type of the project. */
        public List<ComponentType> componentTypes() {
            List<ComponentType> out = new ArrayList<>();
            if (map(request("scene.componentTypes", new LinkedHashMap<>())).get("types") instanceof List<?> l)
                for (Object o : l) out.add(ComponentType.of(map(o)));
            return out;
        }

        /** Adds a component at the end of the entity's list; returns its index. */
        public int addComponent(Object entity, String type) { return addComponent(entity, type, null, null); }

        /** Adds a component with values (null: the type's defaults) at index (null: at the end); returns its index. */
        public int addComponent(Object entity, String type, Map<String, Object> values, Integer index) {
            Map<String, Object> p = Json.object("entity", entity, "type", type);
            if (values != null && !values.isEmpty()) p.put("values", Json.tree(values));
            if (index != null) p.put("index", index);
            return (int) num(map(request("scene.addComponent", p)).get("index"));
        }

        public void removeComponent(Object entity, Component component) {
            request("scene.removeComponent", component.into(Json.object("entity", entity)));
        }
        public void removeComponent(Object entity, int index) { removeComponent(entity, Component.at(index)); }

        /** One field: {@code setComponent(3, Component.of("Spinner"), "Speed", 480)}; the field {@code enabled} turns it on / off. */
        public void setComponent(Object entity, Component component, String field, Object value) {
            Map<String, Object> p = component.into(Json.object("entity", entity));
            p.put("field", field);
            p.put("value", Json.tree(value));
            request("scene.setComponent", p);
        }
        public void setComponent(Object entity, int index, String field, Object value) { setComponent(entity, Component.at(index), field, value); }

        /** Several fields in one step. */
        public void setComponent(Object entity, Component component, Map<String, Object> values) {
            Map<String, Object> p = component.into(Json.object("entity", entity));
            p.put("values", Json.tree(values));
            request("scene.setComponent", p);
        }

        public void moveComponent(Object entity, int index, int to) {
            request("scene.moveComponent", Json.object("entity", entity, "index", index, "to", to));
        }

        /** Makes an entity; returns its id. */
        public Object createEntity(NewEntity entity) {
            return map(request("scene.createEntity", new LinkedHashMap<>(entity.props))).get("id");
        }

        /** Deletes one entity, or several in one step. */
        public void deleteEntity(Object... entities) {
            if (entities.length == 1) request("scene.deleteEntity", Json.object("entity", entities[0]));
            else request("scene.deleteEntity", Json.object("entities", new ArrayList<>(Arrays.asList(entities))));
        }

        /** Copies an entity (named "<name> (2)"); returns the copy's id. */
        public Object duplicateEntity(Object entity) {
            return map(request("scene.duplicateEntity", Json.object("entity", entity))).get("id");
        }

        /** Writes the scene file. */
        public SaveResult save() {
            Map<String, Object> r = map(request("scene.save", new LinkedHashMap<>()));
            return new SaveResult(Boolean.TRUE.equals(r.get("saved")), text(r.get("path")), r);
        }

        public DirtyState isDirty() {
            Map<String, Object> r = map(request("scene.isDirty", new LinkedHashMap<>()));
            return new DirtyState(Boolean.TRUE.equals(r.get("dirty")), (int) num(r.get("unsavedEdits")), Boolean.TRUE.equals(r.get("readOnly")), r);
        }
    }

    public final class AssetsApi {
        public AssetList list(AssetQuery query) {
            Map<String, Object> r = map(request("assets.list", new LinkedHashMap<>(query.props)));
            List<AssetEntry> out = new ArrayList<>();
            if (r.get("assets") instanceof List<?> l) for (Object o : l) out.add(AssetEntry.of(map(o)));
            return new AssetList(out, (int) num(r.get("total")), r);
        }
        public AssetList list() { return list(new AssetQuery()); }
        /** One asset by its project-relative path, its details in raw; not-found otherwise. */
        public AssetEntry get(String path) { return AssetEntry.of(map(request("assets.get", Json.object("path", path)))); }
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
        /** Runs any command of the editor or of a plugin by its id, with its arguments after the id:
         * {@code run("component.set", 2, "Spinner", "Speed", 480)} is {@code run("component.set 2 Spinner Speed 480")}. */
        public void run(String command, Object... arguments) {
            StringBuilder line = new StringBuilder(command);
            for (Object a : arguments) {
                line.append(' ');
                line.append(a instanceof String s ? s : a instanceof Double d && d == Math.rint(d) && !Double.isInfinite(d) ? String.valueOf(d.longValue()) : Json.write(Json.tree(a)));
            }
            request("commands.run", Json.object("command", line.toString()));
        }
    }
}
