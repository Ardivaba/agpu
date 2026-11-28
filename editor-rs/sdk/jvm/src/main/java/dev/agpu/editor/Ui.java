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
            if (header != null) {
                List<Object> list = new ArrayList<>(header.size());
                for (Node c : header) list.add(c.toJson());
                out.put("header", list);
            }
            if (children != null) {
                List<Object> list = new ArrayList<>(children.size());
                for (Node c : children) list.add(c.toJson());
                out.put("children", list);
            }
            return out;
        }

        /** Internal: gathers the handlers of this subtree as "id\nkind" -> handler (a section's header holds nodes too). */
        public void collectHandlers(Map<String, Handler> into) {
            if (handlers != null && id() != null)
                for (Map.Entry<String, Handler> e : handlers.entrySet()) into.put(id() + "\n" + e.getKey(), e.getValue());
            if (header != null) for (Node c : header) c.collectHandlers(into);
            if (children != null) for (Node c : children) c.collectHandlers(into);
        }

        /** Nodes drawn in a section's title row. */
        List<Node> header;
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
        /** {@code ghost} or {@code danger} (v0.1). */
        public Button style(String style) { props.put("style", style); return this; }
        public Button ghost() { return style("ghost"); }
        public Button danger() { return style("danger"); }
    }

    public static final class Toggle extends Node {
        Toggle(String id, String text, boolean value) { super("toggle"); props.put("id", id); props.put("text", text); props.put("value", value); }
        public Toggle onChange(On<Boolean> handler) { on("change", v -> handler.accept(Boolean.TRUE.equals(v))); return this; }
        /** The value differs across a multi-selection (v0.1). */
        public Toggle mixed(boolean mixed) { props.put("mixed", mixed); return this; }
    }

    public static final class Field extends Node {
        Field(String id, String value) { super("field"); props.put("id", id); props.put("value", value); }
        public Field label(String label) { props.put("label", label); return this; }
        /** Grey text in an empty field (v0.1). */
        public Field placeholder(String placeholder) { props.put("placeholder", placeholder); return this; }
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
        /** A box to type in plus a track, with min and max (v0.1). */
        public Num slider() { props.put("slider", true); return this; }
        /** Whole numbers only (v0.1). */
        public Num integer() { props.put("integer", true); return this; }
        /** The value differs across a multi-selection (v0.1). */
        public Num mixed(boolean mixed) { props.put("mixed", mixed); return this; }
        /** A slider's width in points (v0.2): without it a slider inside a row gets no room. */
        public Num width(double width) { props.put("width", width); return this; }
        public Num onChange(On<Double> handler) { on("change", v -> handler.accept(v instanceof Number n ? n.doubleValue() : 0.0)); return this; }
    }

    public static final class Dropdown extends Node {
        Dropdown(String id, List<String> options, String value) { super("dropdown"); props.put("id", id); props.put("options", new ArrayList<>(options)); props.put("value", value); }
        public Dropdown label(String label) { props.put("label", label); return this; }
        public Dropdown onChange(On<String> handler) { on("change", v -> handler.accept(str(v))); return this; }
    }

    public static final class ListNode extends Node {
        ListNode(String id, List<?> items) {
            super("list");
            props.put("id", id);
            List<Object> rows = new ArrayList<>();
            for (Object item : items) rows.add(item instanceof ListItem li ? li.toJson() : String.valueOf(item));
            props.put("items", rows);
        }
        /** The selected row; a negative index means none. */
        public ListNode selected(int index) { if (index >= 0) props.put("selected", index); else props.remove("selected"); return this; }
        /** Several selected rows (v0.1). */
        public ListNode selectedMany(int... indices) {
            List<Integer> list = new ArrayList<>();
            for (int i : indices) list.add(i);
            props.put("selected", list);
            return this;
        }
        /** Cmd-click and Shift-click send select with {@code {index, mode}} (v0.1): see {@link #onPick}. */
        public ListNode multi() { props.put("multi", true); return this; }
        public ListNode onSelect(On<Integer> handler) { on("select", v -> handler.accept(index(v))); return this; }
        /** The row and how it was clicked: null for a plain click, {@code toggle} (Cmd) or {@code range} (Shift) on a multi list. */
        public ListNode onPick(Pick handler) {
            on("select", v -> handler.accept(index(v), v instanceof Map<?, ?> m && m.get("mode") instanceof String mode ? mode : null));
            return this;
        }
        private static int index(Object v) {
            if (v instanceof Map<?, ?> m) v = m.get("index");
            return v instanceof Number n ? n.intValue() : -1;
        }
    }

    /** A handler of a multi list's select: the row and the mode. */
    @FunctionalInterface
    public interface Pick {
        void accept(int index, String mode) throws Exception;
    }

    // ---- v0.1 vocabulary (CONTRACT.md, "UI vocabulary v0.1 additions") ----

    /** A collapsible section: children below a title row, {@link #header} nodes at the right of it. */
    public static final class Section extends Node {
        Section(String id, String title, Iterable<? extends Node> kids) {
            super("section");
            props.put("id", id);
            props.put("title", title);
            children = new ArrayList<>();
            for (Node k : kids) if (k != null) children.add(k);
        }
        /** How it starts (default open); the editor keeps the open state itself. */
        public Section open(boolean open) { props.put("open", open); return this; }
        /** Nodes drawn at the right of the title row: badges, toggles, buttons, a picker. Their handlers work as anywhere. */
        public Section header(Node... nodes) {
            header = new ArrayList<>();
            for (Node n : nodes) if (n != null) header.add(n);
            return this;
        }
        public Section add(Node... kids) { for (Node k : kids) if (k != null) children.add(k); return this; }
        /** The section was opened (true) or closed: for information. */
        public Section onToggle(On<Boolean> handler) { on("toggle", v -> handler.accept(Boolean.TRUE.equals(v))); return this; }
    }

    /** A small coloured label: green, blue, purple, red, yellow, orange, gray or #rrggbb (green = GPU, blue = CPU, purple = Mixed). */
    public static final class Badge extends Node {
        Badge(String text) { super("badge"); props.put("text", text); }
        public Badge color(String color) { props.put("color", color); return this; }
    }

    /** {@code vector} (2 to 4 numbers, each scrubbed by its label) and {@code color} ([r, g, b] or [r, g, b, a], 0..1). */
    public static final class Vector extends Node {
        Vector(String t, String id, double[] value) {
            super(t);
            props.put("id", id);
            List<Double> list = new ArrayList<>();
            for (double d : value) list.add(d);
            props.put("value", list);
        }
        public Vector label(String label) { props.put("label", label); return this; }
        public Vector labels(String... labels) { props.put("labels", List.of(labels)); return this; }
        public Vector step(double step) { props.put("step", step); return this; }
        public Vector min(double min) { props.put("min", min); return this; }
        public Vector max(double max) { props.put("max", max); return this; }
        /** The numbers that differ across a multi-selection (shown as a dash). */
        public Vector mixed(boolean... mixed) {
            List<Boolean> list = new ArrayList<>();
            for (boolean b : mixed) list.add(b);
            props.put("mixed", list);
            return this;
        }
        /** The whole array. */
        public Vector onChange(On<double[]> handler) {
            on("change", v -> {
                double[] out = v instanceof List<?> l ? new double[l.size()] : new double[0];
                if (v instanceof List<?> l) for (int i = 0; i < l.size(); i++) out[i] = l.get(i) instanceof Number n ? n.doubleValue() : 0;
                handler.accept(out);
            });
            return this;
        }
    }

    /** One option of a picker: the value its change event carries, and what the row shows. */
    public static final class Option {
        final Map<String, Object> props = new LinkedHashMap<>();
        Option(String value) { props.put("value", value); props.put("text", value); }
        public Option text(String text) { props.put("text", text); return this; }
        public Option detail(String detail) { props.put("detail", detail); return this; }
        public Option badge(String badge) { props.put("badge", badge); return this; }
        public Option color(String color) { props.put("color", color); return this; }
        Map<String, Object> toJson() { return new LinkedHashMap<>(props); }
    }

    /** A button that opens a searchable list; {@code text} is its caption (the current choice, or an action). */
    public static final class Picker extends Node {
        Picker(String id, String text, List<?> options) {
            super("picker");
            props.put("id", id);
            props.put("text", text);
            List<Object> list = new ArrayList<>();
            for (Object o : options) list.add(o instanceof Option op ? op.toJson() : String.valueOf(o));
            props.put("options", list);
        }
        public Picker label(String label) { props.put("label", label); return this; }
        public Picker search(boolean search) { props.put("search", search); return this; }
        public Picker placeholder(String placeholder) { props.put("placeholder", placeholder); return this; }
        public Picker wide() { props.put("wide", true); return this; }
        /** The option's value. */
        public Picker onChange(On<String> handler) { on("change", v -> handler.accept(str(v))); return this; }
    }

    /** A read-only labelled value in line with the editable rows. */
    public static final class Value extends Node {
        Value(String label, String text) { super("value"); props.put("label", label); props.put("text", text); }
        public Value style(String style) { props.put("style", style); return this; }
        public Value live() { return style("live"); }
        public Value warn() { return style("warn"); }
        public Value dim() { return style("dim"); }
        public Value badge(String badge) { props.put("badge", badge); return this; }
        public Value color(String color) { props.put("color", color); return this; }
    }

    /** A list row with more than its text. */
    public static final class ListItem {
        final Map<String, Object> props = new LinkedHashMap<>();
        ListItem(String text) { props.put("text", text); }
        public ListItem detail(String detail) { props.put("detail", detail); return this; }
        public ListItem badge(String badge) { props.put("badge", badge); return this; }
        public ListItem color(String color) { props.put("color", color); return this; }
        /** Small labels: badge nodes (their text and colour). */
        public ListItem badges(Badge... badges) {
            List<Object> list = new ArrayList<>();
            for (Badge b : badges) {
                Map<String, Object> one = new LinkedHashMap<>();
                one.put("text", b.props.get("text"));
                if (b.props.containsKey("color")) one.put("color", b.props.get("color"));
                list.add(one);
            }
            props.put("badges", list);
            return this;
        }
        Map<String, Object> toJson() { return new LinkedHashMap<>(props); }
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
    /** Rows are strings or {@link #item}s. */
    public static ListNode list(String id, List<?> items) { return new ListNode(id, items); }
    public static Node separator() { return new Node("separator"); }

    public static Section section(String id, String title, Node... children) { return new Section(id, title, java.util.Arrays.asList(children)); }
    public static Section section(String id, String title, List<? extends Node> children) { return new Section(id, title, children); }
    public static Badge badge(String text) { return new Badge(text); }
    public static Vector vector(String id, double... value) { return new Vector("vector", id, value); }
    public static Vector color(String id, double... value) { return new Vector("color", id, value); }
    /** Options are strings or {@link #option}s. */
    public static Picker picker(String id, String text, List<?> options) { return new Picker(id, text, options); }
    public static Picker picker(String id, String text, Option... options) { return new Picker(id, text, java.util.Arrays.asList(options)); }
    public static Option option(String value) { return new Option(value); }
    public static Value value(String label, String text) { return new Value(label, text); }
    public static Node spacer() { return new Node("spacer"); }
    public static ListItem item(String text) { return new ListItem(text); }

    /** A raw node: any type, for vocabulary newer than this SDK ({@code node("meter", null).prop("value", 0.5)}). */
    public static Node node(String t, String id) { return custom(t, id); }

    /** Splits an id made at run time: {@code indexed("c3.Speed", "c")} is {@code [3, "Speed"]}, {@code indexed("c3", "c")}
     * {@code [3, ""]}, anything else null. For ids made at run time (handled in {@link Plugin#onEvent}). */
    public static Object[] indexed(String id, String prefix) {
        if (id == null || !id.startsWith(prefix)) return null;
        String rest = id.substring(prefix.length()), field = "";
        int dot = rest.indexOf('.');
        if (dot >= 0) { field = rest.substring(dot + 1); rest = rest.substring(0, dot); }
        if (rest.isEmpty() || !rest.chars().allMatch(Character::isDigit)) return null;
        return new Object[] { Integer.parseInt(rest), field };
    }

    /** A node of a type this SDK has no builder for yet. */
    public static Node custom(String t, String id) {
        Node n = new Node(t);
        if (id != null) n.props.put("id", id);
        return n;
    }
}
