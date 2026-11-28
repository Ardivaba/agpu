package dev.agpu.editor;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The builders of the UI vocabulary, named after the wire types. With {@code import static dev.agpu.editor.Ui.*}
 * (Kotlin: {@code import dev.agpu.editor.Ui.*}) a view reads as a tree:
 * <pre>
 * column(
 *     text("Hello").title(),
 *     button("inc", "+1").onClick(() -> state.count++))
 * </pre>
 * Handlers are functional interfaces, so in Kotlin they are trailing lambdas: {@code button("inc", "+1").onClick { state.count++ }}.
 */
public final class Ui {
    private Ui() {}

    /** What a handler on a node receives: the event's value as JSON (null for a click). */
    @FunctionalInterface
    public interface Handler {
        void handle(Object value) throws Exception;
    }

    /** A handler without a value, that may throw (so it can call the editor without try/catch). */
    @FunctionalInterface
    public interface Action {
        void run() throws Exception;
    }

    /** A handler with a typed value, that may throw. */
    @FunctionalInterface
    public interface On<T> {
        void accept(T value) throws Exception;
    }

    /** One node of a UI tree: {@code {"t": type, "id"?: string, ...props, "children"?: [node]}}. */
    public static class Node {
        final Map<String, Object> props = new LinkedHashMap<>();
        List<Node> children;
        Map<String, Handler> handlers;

        Node(String t) { props.put("t", t); }

        public String type() { return (String) props.get("t"); }

        /** The node's id, or null. Required on anything that sends events; must be stable between renders. */
        public String id() { return (String) props.get("id"); }

        /** Sets any property by its wire name. For vocabulary newer than this SDK. */
        public Node prop(String name, Object value) { props.put(name, value); return this; }

        /** Attaches a handler for an event kind by its wire name ({@code click}, {@code change}, {@code select}, {@code submit}). */
        public Node on(String kind, Handler handler) {
            if (handlers == null) handlers = new LinkedHashMap<>();
            handlers.put(kind, handler);
            return this;
        }

        /** The node as the JSON value the editor draws. */
        public Map<String, Object> toJson() {
            Map<String, Object> out = new LinkedHashMap<>(props);
            if (children != null) {
                List<Object> list = new ArrayList<>(children.size());
                for (Node c : children) list.add(c.toJson());
                out.put("children", list);
            }
            return out;
        }

        /** Internal: gathers the handlers of this subtree as "id\nkind" -> handler. */
        public void collectHandlers(Map<String, Handler> into) {
            if (handlers != null && id() != null)
                for (Map.Entry<String, Handler> e : handlers.entrySet()) into.put(id() + "\n" + e.getKey(), e.getValue());
            if (children != null) for (Node c : children) c.collectHandlers(into);
        }
    }

    /** {@code column}, {@code row}, {@code scroll}. */
    public static final class Container extends Node {
        Container(String t, Iterable<? extends Node> kids) {
            super(t);
            children = new ArrayList<>();
            for (Node k : kids) if (k != null) children.add(k);
        }
        /** The space between children. */
        public Container gap(double gap) { props.put("gap", gap); return this; }
        /** Appends children; nulls are skipped, so {@code cond ? node : null} works. */
        public Container add(Node... kids) { for (Node k : kids) if (k != null) children.add(k); return this; }
    }

    public static final class Text extends Node {
        Text(String text) { super("text"); props.put("text", text); }
        public Text style(String style) { props.put("style", style); return this; }
        public Text title() { return style("title"); }
        public Text dim() { return style("dim"); }
        public Text mono() { return style("mono"); }
    }

    public static final class Button extends Node {
        Button(String id, String text) { super("button"); props.put("id", id); props.put("text", text); }
        public Button onClick(Action handler) { on("click", v -> handler.run()); return this; }
    }

    public static final class Toggle extends Node {
        Toggle(String id, String text, boolean value) { super("toggle"); props.put("id", id); props.put("text", text); props.put("value", value); }
        public Toggle onChange(On<Boolean> handler) { on("change", v -> handler.accept(Boolean.TRUE.equals(v))); return this; }
    }

    public static final class Field extends Node {
        Field(String id, String value) { super("field"); props.put("id", id); props.put("value", value); }
        public Field label(String label) { props.put("label", label); return this; }
        public Field onChange(On<String> handler) { on("change", v -> handler.accept(str(v))); return this; }
        public Field onSubmit(On<String> handler) { on("submit", v -> handler.accept(str(v))); return this; }
    }

    /** {@code number} and {@code slider}. */
    public static final class Num extends Node {
        Num(String t, String id, double value) { super(t); props.put("id", id); props.put("value", value); }
        public Num label(String label) { props.put("label", label); return this; }
        public Num min(double min) { props.put("min", min); return this; }
        public Num max(double max) { props.put("max", max); return this; }
        public Num step(double step) { props.put("step", step); return this; }
        public Num onChange(On<Double> handler) { on("change", v -> handler.accept(v instanceof Number n ? n.doubleValue() : 0.0)); return this; }
    }

    public static final class Dropdown extends Node {
        Dropdown(String id, List<String> options, String value) { super("dropdown"); props.put("id", id); props.put("options", new ArrayList<>(options)); props.put("value", value); }
        public Dropdown label(String label) { props.put("label", label); return this; }
        public Dropdown onChange(On<String> handler) { on("change", v -> handler.accept(str(v))); return this; }
    }

    public static final class ListNode extends Node {
        ListNode(String id, List<String> items) { super("list"); props.put("id", id); props.put("items", new ArrayList<>(items)); }
        /** The selected row; a negative index means none. */
        public ListNode selected(int index) { if (index >= 0) props.put("selected", index); else props.remove("selected"); return this; }
        public ListNode onSelect(On<Integer> handler) { on("select", v -> handler.accept(v instanceof Number n ? n.intValue() : -1)); return this; }
    }

    static String str(Object v) { return v == null ? "" : v instanceof String s ? s : Json.write(v); }

    public static Container column(Node... children) { return new Container("column", java.util.Arrays.asList(children)); }
    public static Container column(List<? extends Node> children) { return new Container("column", children); }
    public static Container row(Node... children) { return new Container("row", java.util.Arrays.asList(children)); }
    public static Container row(List<? extends Node> children) { return new Container("row", children); }
    public static Container scroll(Node... children) { return new Container("scroll", java.util.Arrays.asList(children)); }
    public static Text text(String text) { return new Text(text); }
    public static Button button(String id, String text) { return new Button(id, text); }
    public static Toggle toggle(String id, String text, boolean value) { return new Toggle(id, text, value); }
    public static Field field(String id, String value) { return new Field(id, value); }
    public static Num number(String id, double value) { return new Num("number", id, value); }
    public static Num slider(String id, double value, double min, double max) { return new Num("slider", id, value).min(min).max(max); }
    public static Dropdown dropdown(String id, List<String> options, String value) { return new Dropdown(id, options, value); }
    public static ListNode list(String id, List<String> items) { return new ListNode(id, items); }
    public static Node separator() { return new Node("separator"); }

    /** A node of a type this SDK has no builder for yet. */
    public static Node custom(String t, String id) {
        Node n = new Node(t);
        if (id != null) n.props.put("id", id);
        return n;
    }
}
