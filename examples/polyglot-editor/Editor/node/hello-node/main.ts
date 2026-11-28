// hello-node: the demo plugin of the npm ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships").
import { definePlugin, ui, BusError, type EntitySummary } from "@agpu/editor";
import { stringify } from "yaml";               // a real package from npm, pinned in package-lock.json

export default definePlugin((plugin) => {
  const { editor } = plugin;
  const state = plugin.state({ count: 0, say: "" });      // kept across a hot reload
  let answer = "";                                        // what the next language's echo service said
  let entities: EntitySummary[] = [];                     // the scene's entities as last drawn

  plugin.view("main", async () => {
    let selected: (number | string)[] = [];
    try {
      [entities, selected] = await Promise.all([editor.scene.entities(), editor.selection.get()]);
    } catch (error) {
      entities = [];
      editor.log.warn("no scene:", error);
    }
    const chosen = entities.findIndex((entity) => selected.includes(entity.id));
    const summary = stringify({ clicks: state.count, entities: entities.length }, { collectionStyle: "flow" }).trim();
    return ui.column({ gap: 6 },
      ui.text("Hello Node", "title"),
      ui.text(`count: ${state.count}`),
      ui.button("inc", "Increment"),
      ui.row({ gap: 6 }, ui.field("say", state.say, { label: "Say" }), ui.button("shout", "Shout (Python)")),
      answer && ui.text(answer, "mono"),
      ui.separator(),
      ui.list("entities", entities.map((entity) => entity.name), chosen < 0 ? null : chosen),
      ui.text(`yaml: ${summary}`, "dim"),
    );
  });

  plugin.on("inc", () => { state.count += 1; });
  plugin.on("say", (value: string) => { state.say = value; });
  plugin.on("shout", async () => {
    try {
      answer = (await editor.call<{ text: string }>("echo-python", "shout", { text: state.say })).text;
    } catch (error) {
      answer = `echo-python: ${error instanceof BusError ? `${error.code}: ${error.message}` : error}`;
    }
  });
  plugin.on("entities", async (index: number) => {
    if (entities[index]) await editor.selection.set([entities[index].id]);
  }, "select");

  plugin.command("hello-node.reset", () => { state.count = 0; });

  plugin.service("echo-node", {
    shout: ({ text = "" }: { text?: string }) => ({ text: `${String(text).toUpperCase()} (node)` }),
  });

  const redraw = () => editor.invalidate("main");
  plugin.subscribe("scene.changed", redraw);
  plugin.subscribe("selection.changed", redraw);
});
