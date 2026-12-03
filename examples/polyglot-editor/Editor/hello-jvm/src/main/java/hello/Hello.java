package hello;

import static dev.agpu.editor.Ui.*;

import dev.agpu.editor.BusException;
import dev.agpu.editor.Command;
import dev.agpu.editor.Editor;
import dev.agpu.editor.Json;
import dev.agpu.editor.Plugin;
import dev.agpu.editor.Service;
import dev.agpu.editor.State;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.apache.commons.text.WordUtils;
import org.apache.commons.text.similarity.LevenshteinDistance;

/** The demo plugin of the JVM ecosystem (CONTRACT.md, "The demo plugin every ecosystem ships"). */
public class Hello extends Plugin {
    /** What survives a hot reload: the SDK writes this object as JSON and reads it back into the new code. */
    static class Kept {
        Count counter = new Count(0, 0);                // these two are shared with the six other hello plugins
        Shouted shouted = new Shouted("", "", 0);
        String say = "";
    }

    /** The parameters and the answer of echo services. */
    record Shout(String text) {}

    @State Kept state = new Kept();

    private List<Editor.EntityInfo> entities = List.of();
    private int selected = -1;
    private boolean joined;

    // ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
    // hello/count carries a Count, hello/shout a Shouted. Every plugin keeps the newest value it has seen, in whatever
    // order messages arrive: more resets win, then the higher count; the later shout wins (a tie goes to the greater
    // name). A plugin that hears an older value answers with its own, so one that has just (re)started catches up as
    // soon as it says what it has (on its first draw: from then on it is being listened to).

    record Count(int count, int resets) {
        boolean newerThan(Count o) { return resets > o.resets || (resets == o.resets && count > o.count); }
    }

    record Shouted(String text, String from, int n) {
        boolean newerThan(Shouted o) { return n > o.n || (n == o.n && from.compareTo(o.from) > 0); }
    }

    private void onCount(Count theirs) {
        if (theirs.newerThan(state.counter)) {
            state.counter = theirs;
            editor.invalidate("main");
        } else if (state.counter.newerThan(theirs)) {
            editor.publish("hello/count", state.counter);       // the sender is behind: tell it
        }
    }

    private void onShout(Shouted theirs) {
        if (theirs.newerThan(state.shouted)) {
            state.shouted = theirs;
            editor.invalidate("main");
        } else if (state.shouted.newerThan(theirs)) {
            editor.publish("hello/shout", state.shouted);
        }
    }

    @Override
    public void start() {
        // Both views draw the scene: draw them again when it changes, when the selection changes, when it is saved.
        for (String topic : List.of(Editor.SCENE_CHANGED, Editor.SELECTION_CHANGED, Editor.SCENE_SAVED))
            subscribe(topic, data -> { editor.invalidate("main"); editor.invalidate("components"); });
        subscribe("hello/count", data -> onCount(Json.as(data, Count.class)));
        subscribe("hello/shout", data -> onShout(Json.as(data, Shouted.class)));
        editor.log.info("hello-jvm started on Java " + Runtime.version());
    }

    @Override
    public Node render(String view) {
        if (view.equals("components")) return components();
        if (!joined) {
            joined = true;
            editor.publish("hello/count", state.counter);
            editor.publish("hello/shout", state.shouted);
        }
        entities = editor.scene.entities();
        Shouted said = state.shouted;
        return column(
            text("Hello from the JVM").title(),
            text("count: " + state.counter.count()),
            button("inc", "+1").onClick(this::increment),
            field("say", state.say).label("say").onChange(text -> state.say = text),
            button("shout", "Shout (via Rust)").onClick(this::shout),
            said.text().isEmpty() ? null : text(said.text() + "  · from " + said.from()).mono(),
            list("entities", entities.stream().map(Editor.EntityInfo::name).toList()).selected(selected).onSelect(this::select),
            separator(),
            // One line from a Maven package: Apache Commons Text.
            text("commons-text: " + WordUtils.capitalizeFully(state.say.isEmpty() ? "nothing said yet" : state.say)
                + ", " + LevenshteinDistance.getDefaultInstance().apply(state.say, "hello") + " edits away from hello").dim());
    }

    // ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

    private static final Map<String, String> RUNS = Map.of("GPU", "green", "CPU", "blue", "Mixed", "purple");

    private Node components() {
        List<Node> rows = new ArrayList<>();
        try {
            Editor.DirtyState dirty = editor.scene.isDirty();
            List<Object> chosen = editor.selection.get();
            rows.add(row(
                text("Components (JVM)").title(),
                spacer(),
                dirty.dirty() ? badge(dirty.unsavedEdits() + " unsaved").color("yellow") : badge("saved").color("green"),
                button("save", "Save").ghost().onClick(() -> editor.scene.save())).gap(6));
            if (chosen.isEmpty()) {
                rows.add(value("Entity", "none selected").dim());
                return column(rows).gap(6);
            }
            Object entity = chosen.get(0);
            rows.add(value("Entity", editor.scene.get(entity).name()));
            for (Editor.ComponentInfo c : editor.scene.components(entity)) {
                int index = c.index();
                List<Node> fields = new ArrayList<>();
                c.values().forEach((name, v) -> fields.add(valueRow(entity, index, name, v)));
                fields.add(button("c" + index + ".remove", "Remove").danger().onClick(() -> editor.scene.removeComponent(entity, index)));
                rows.add(section("c" + index, c.title(), fields).header(
                    badge(c.runs()).color(RUNS.getOrDefault(c.runs(), "gray")),
                    toggle("c" + index + ".enabled", "", c.enabled()).onChange(on -> editor.scene.setComponent(entity, index, "enabled", on))));
            }
            List<Option> options = new ArrayList<>();
            for (Editor.ComponentType t : editor.scene.componentTypes()) {
                Option o = option(t.type()).text(t.title()).detail(t.category()).badge(t.runs());
                if (RUNS.containsKey(t.runs())) o.color(RUNS.get(t.runs()));
                options.add(o);
            }
            rows.add(picker("add", "Add component", options).placeholder("Search components")
                .onChange(type -> editor.scene.addComponent(entity, type)));
        } catch (BusException e) {
            rows.add(value("Scene", e.code + ": " + e.getMessage()).warn());
        }
        return column(rows).gap(6);
    }

    /** One value of a component: a toggle, number, vector / colour or field by its JSON type. */
    private Node valueRow(Object entity, int index, String name, Object v) {
        String id = "c" + index + "." + name;
        if (v instanceof Boolean on) return toggle(id, name, on).onChange(x -> editor.scene.setComponent(entity, index, name, x));
        if (v instanceof Number n) return number(id, n.doubleValue()).label(name).onChange(x -> editor.scene.setComponent(entity, index, name, x));
        if (v instanceof String s) return field(id, s).label(name).onChange(x -> editor.scene.setComponent(entity, index, name, x));
        if (v instanceof List<?> l && l.size() >= 2 && l.size() <= 4 && l.stream().allMatch(x -> x instanceof Number)) {
            double[] numbers = l.stream().mapToDouble(x -> ((Number) x).doubleValue()).toArray();
            Vector node = name.toLowerCase(Locale.ROOT).contains("color") ? color(id, numbers) : vector(id, numbers);
            return node.label(name).onChange(x -> editor.scene.setComponent(entity, index, name, Arrays.stream(x).boxed().toList()));
        }
        return value(name, Json.write(v));
    }

    private void increment() {
        state.counter = new Count(state.counter.count() + 1, state.counter.resets());
        editor.publish("hello/count", state.counter);
    }

    /** Asks the next language of the ring to shout the field's text. */
    private void shout() {
        String answer;
        try {
            answer = editor.call("echo-rust", "shout", new Shout(state.say), Shout.class).text();
        } catch (BusException e) {
            answer = "echo-rust: " + e.code + ": " + e.getMessage();
        }
        state.shouted = new Shouted(answer, "JVM", state.shouted.n() + 1);
        editor.publish("hello/shout", state.shouted);
    }

    private void select(int index) {
        if (index < 0 || index >= entities.size()) return;
        selected = index;
        editor.selection.set(entities.get(index).id());
    }

    @Command("hello-jvm.reset")
    void reset() {
        state.counter = new Count(0, state.counter.resets() + 1);   // a reset beats every count made before it
        editor.publish("hello/count", state.counter);
        editor.invalidate("main");
    }

    @Service("echo-jvm")
    Shout shout(Shout params) {
        return new Shout(params.text().toUpperCase(Locale.ROOT) + " (jvm)");
    }
}
