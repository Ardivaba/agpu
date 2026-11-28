package hello;

import static dev.agpu.editor.Ui.*;

import dev.agpu.editor.BusException;
import dev.agpu.editor.Command;
import dev.agpu.editor.Editor;
import dev.agpu.editor.Plugin;
import dev.agpu.editor.Service;
import dev.agpu.editor.State;
import java.util.List;
import java.util.Locale;
import org.apache.commons.text.WordUtils;
import org.apache.commons.text.similarity.LevenshteinDistance;

/** The demo plugin of the JVM ecosystem (CONTRACT.md, "The demo plugin every ecosystem ships"). */
public class Hello extends Plugin {
    /** What survives a hot reload: the SDK writes this object as JSON and reads it back into the new code. */
    static class Counter {
        int count;
        String say = "";
    }

    /** The parameters and the answer of echo services. */
    record Shout(String text) {}

    @State Counter state = new Counter();

    private List<Editor.EntityInfo> entities = List.of();
    private int selected = -1;
    private String answer = "";

    @Override
    public void start() {
        subscribe("scene.changed", data -> editor.invalidate("main"));
        editor.log.info("hello-jvm started on Java " + Runtime.version());
    }

    @Override
    public Node render(String view) {
        entities = editor.scene.entities();
        return column(
            text("Hello from the JVM").title(),
            text("count: " + state.count),
            button("inc", "+1").onClick(() -> state.count++),
            field("say", state.say).label("say").onChange(text -> state.say = text),
            button("shout", "Shout (via Rust)").onClick(this::shout),
            answer.isEmpty() ? null : text(answer).mono(),
            list("entities", entities.stream().map(Editor.EntityInfo::name).toList()).selected(selected).onSelect(this::select),
            separator(),
            // One line from a Maven package: Apache Commons Text.
            text("commons-text: " + WordUtils.capitalizeFully(state.say.isEmpty() ? "nothing said yet" : state.say)
                + ", " + LevenshteinDistance.getDefaultInstance().apply(state.say, "hello") + " edits away from hello").dim());
    }

    /** Asks the next language of the ring to shout the field's text. */
    private void shout() {
        try {
            answer = editor.call("echo-rust", "shout", new Shout(state.say), Shout.class).text();
        } catch (BusException e) {
            answer = "echo-rust: " + e.code + ": " + e.getMessage();
        }
    }

    private void select(int index) {
        if (index < 0 || index >= entities.size()) return;
        selected = index;
        editor.selection.set(entities.get(index).id());
    }

    @Command("hello-jvm.reset")
    void reset() {
        state.count = 0;
        editor.invalidate("main");
    }

    @Service("echo-jvm")
    Shout shout(Shout params) {
        return new Shout(params.text().toUpperCase(Locale.ROOT) + " (jvm)");
    }
}
