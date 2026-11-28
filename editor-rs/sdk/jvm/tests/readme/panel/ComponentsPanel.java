package panel;

import static dev.agpu.editor.Ui.*;
import dev.agpu.editor.*;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class ComponentsPanel extends Plugin {
    static final Map<String, String> RUNS = Map.of("GPU", "green", "CPU", "blue", "Mixed", "purple");

    @Override public void start() {
        for (String topic : List.of(Editor.SCENE_CHANGED, Editor.SELECTION_CHANGED, Editor.SCENE_SAVED))
            subscribe(topic, data -> editor.invalidate("components"));
    }

    @Override public Node render(String view) {
        var scene = editor.scene;
        var dirty = scene.isDirty();
        List<Node> rows = new ArrayList<>(List.of(row(
            text("Components").title(),
            spacer(),
            dirty.dirty() ? badge(dirty.unsavedEdits() + " unsaved").color("yellow") : badge("saved").color("green"),
            button("save", "Save").ghost().onClick(scene::save)).gap(6)));
        List<Object> selected = editor.selection.get();
        if (selected.isEmpty()) {
            rows.add(value("Entity", "none selected").dim());
            return column(rows).gap(6);
        }
        Object entity = selected.get(0);
        for (var c : scene.components(entity)) {
            List<Node> fields = new ArrayList<>();
            c.values().forEach((name, v) -> fields.add(v instanceof Number n
                ? number("c" + c.index() + "." + name, n.doubleValue()).label(name).onChange(x -> scene.setComponent(entity, c.index(), name, x))
                : value(name, Json.write(v))));
            fields.add(button("c" + c.index() + ".remove", "Remove").danger().onClick(() -> scene.removeComponent(entity, c.index())));
            rows.add(section("c" + c.index(), c.title(), fields).header(
                badge(c.runs()).color(RUNS.getOrDefault(c.runs(), "gray")),
                toggle("c" + c.index() + ".enabled", "", c.enabled()).onChange(on -> scene.setComponent(entity, c.index(), "enabled", on))));
        }
        rows.add(picker("add", "Add component", scene.componentTypes().stream()
                .map(t -> option(t.type()).text(t.title()).detail(t.category()).badge(t.runs())).toList())
            .onChange(type -> scene.addComponent(entity, type)));
        return column(rows).gap(6);
    }
}
