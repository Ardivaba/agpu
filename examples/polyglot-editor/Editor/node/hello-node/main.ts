// hello-node: the demo plugin of the npm ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships").
import { definePlugin, ui, BusError, type EntitySummary } from "@agpu/editor";
import { stringify } from "yaml";               // a real package from npm, pinned in package-lock.json

export default definePlugin((plugin) => {
  const { editor } = plugin;
  // Kept across a hot reload. Everything but `say` is shared with the six other hello plugins (see "Shared" below).
  const state = plugin.state({ count: 0, resets: 0, say: "", answer: "", shouter: "", shouts: 0 });
  let entities: EntitySummary[] = [];                     // the scene's entities as last drawn
  let joined = false;                                     // true once this code listens to the other hello plugins

  // ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
  // hello/count carries {count, resets}, hello/shout carries {text, from, n}. Every plugin keeps the newest value it
  // has seen, in whatever order messages arrive: more resets win, then the higher count; the later shout wins (a tie
  // goes to the greater name). A plugin that hears an older value answers with its own, so one that has just
  // (re)started catches up as soon as it says what it has.
  const shareCount = () => editor.publish("hello/count", { count: state.count, resets: state.resets });
  const shareShout = () => editor.publish("hello/shout", { text: state.answer, from: state.shouter, n: state.shouts });

  const onCount = (m: { count: number; resets: number }) => {
    if (m.resets > state.resets || (m.resets === state.resets && m.count > state.count)) {
      Object.assign(state, { resets: m.resets, count: m.count });     // assigning to the state draws the view again
    } else if (m.resets !== state.resets || m.count !== state.count) {
      shareCount();                                                   // the sender is behind: tell it
    }
  };
  const onShout = (m: { text: string; from: string; n: number }) => {
    if (m.n > state.shouts || (m.n === state.shouts && m.from > state.shouter)) {
      Object.assign(state, { shouts: m.n, shouter: m.from, answer: m.text });
    } else if (m.n !== state.shouts || m.from !== state.shouter) {
      shareShout();
    }
  };

  /** On the first draw: listen (the editor confirms each subscription), then say what we have. */
  const join = async () => {
    joined = true;
    await editor.subscribe("hello/count", onCount);
    await editor.subscribe("hello/shout", onShout);
    shareCount();
    shareShout();
  };

  plugin.view("main", async () => {
    if (!joined) await join();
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
      state.answer && ui.text(`${state.answer}  · from ${state.shouter}`, "mono"),
      ui.separator(),
      ui.list("entities", entities.map((entity) => entity.name), chosen < 0 ? null : chosen),
      ui.text(`yaml: ${summary}`, "dim"),
    );
  });

  plugin.on("inc", () => { state.count += 1; shareCount(); });
  plugin.on("say", (value: string) => { state.say = value; });
  plugin.on("shout", async () => {
    let answer: string;
    try {
      answer = (await editor.call<{ text: string }>("echo-python", "shout", { text: state.say })).text;
    } catch (error) {
      answer = `echo-python: ${error instanceof BusError ? `${error.code}: ${error.message}` : error}`;
    }
    Object.assign(state, { answer, shouter: "Node", shouts: state.shouts + 1 });
    shareShout();
  });
  plugin.on("entities", async (index: number) => {
    if (entities[index]) await editor.selection.set([entities[index].id]);
  }, "select");

  plugin.command("hello-node.reset", () => {
    Object.assign(state, { resets: state.resets + 1, count: 0 });     // a reset beats every count made before it
    shareCount();
  });

  plugin.service("echo-node", {
    shout: ({ text = "" }: { text?: string }) => ({ text: `${String(text).toUpperCase()} (node)` }),
  });

  const redraw = () => editor.invalidate("main");
  plugin.subscribe("scene.changed", redraw);
  plugin.subscribe("selection.changed", redraw);
});
