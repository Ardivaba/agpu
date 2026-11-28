package counter;

import static dev.agpu.editor.Ui.*;
import dev.agpu.editor.*;
import java.util.Map;

public class Counter extends Plugin {
    static class Data { int count; String note = ""; }
    @State Data state = new Data();                 // survives a hot reload: the SDK writes and reads it as JSON

    @Override public void start() {                 // `editor` is available from here on
        subscribe("scene.changed", data -> editor.invalidate("main"));
    }

    @Override public Node render(String view) {     // may call the editor: calls block until answered
        var entities = editor.scene.entities();
        return column(
            text("Counter").title(),
            text("count: " + state.count),
            button("inc", "+1").onClick(() -> state.count++),
            field("note", state.note).label("note").onChange(text -> state.note = text),
            list("entities", entities.stream().map(Editor.EntityInfo::name).toList())
                .onSelect(i -> editor.selection.set(entities.get(i).id())));
    }

    @Command("counter.reset")
    void reset() { state.count = 0; editor.invalidate("main"); }

    record Add(int by) {}
    @Service("counter")                             // counter.add {by: 2} -> {count: N}
    Map<String, Object> add(Add p) { return Map.of("count", state.count += p.by()); }
}
