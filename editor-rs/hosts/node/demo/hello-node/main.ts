// hello-node: the demo plugin of the npm ecosystem (see CONTRACT.md, "The demo plugin every ecosystem ships").
import { definePlugin, ui, BusError, SCENE_CHANGED, SCENE_SAVED, SELECTION_CHANGED, type EntitySummary } from "@agpu/editor";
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

  // ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----
  const RUNS: Record<string, string> = { GPU: "green", CPU: "blue", Mixed: "purple" };
  const isNumbers = (value: unknown): value is number[] =>
    Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every((n) => typeof n === "number");

  plugin.view("components", async () => {
    const { scene } = editor;
    try {
      const [dirty, selected] = await Promise.all([scene.isDirty(), editor.selection.get()]);
      const head = ui.row({ gap: 6 },
        ui.text("Components (Node)", "title"),
        ui.spacer(),
        dirty.dirty ? ui.badge(`${dirty.unsavedEdits} unsaved`, "yellow") : ui.badge("saved", "green"),
        ui.button("save", "Save", { style: "ghost", onClick: async () => { await scene.save(); } }),
      );
      if (!selected.length) return ui.column({ gap: 6 }, head, ui.value("Entity", "none selected", { style: "dim" }));
      const entity = selected[0];
      const [{ name }, components, types] = await Promise.all([scene.get(entity), scene.components(entity), scene.componentTypes()]);
      return ui.column({ gap: 6 },
        head,
        ui.value("Entity", name),
        components.map((c) => {
          const index = c.index;
          return ui.section(`c${index}`, c.title || c.type, {
            header: [
              ui.badge(c.runs ?? "?", RUNS[c.runs] ?? "gray"),
              ui.toggle(`c${index}.enabled`, "", c.enabled ?? true, (on) => scene.setComponent(entity, index, "enabled", on)),
            ],
          },
            Object.entries(c.values).map(([field, value]) => {
              const id = `c${index}.${field}`;
              const onChange = (changed: unknown) => scene.setComponent(entity, index, field, changed);
              if (typeof value === "boolean") return ui.toggle(id, field, value, onChange);
              if (typeof value === "number") return ui.number(id, value, { label: field, onChange });
              if (isNumbers(value)) return (field.toLowerCase().includes("color") ? ui.color : ui.vector)(id, value, { label: field, onChange });
              if (typeof value === "string") return ui.field(id, value, { label: field, onChange });
              return ui.value(field, typeof value === "object" ? JSON.stringify(value) : value);
            }),
            ui.button(`c${index}.remove`, "Remove", { style: "danger", onClick: () => scene.removeComponent(entity, index) }),
          );
        }),
        ui.picker("add", "Add component",
          types.map((t) => ui.option(t.type, t.title || t.type, { detail: t.category, badge: t.runs, color: RUNS[t.runs] })),
          { placeholder: "Search components", onChange: async (type) => { await scene.addComponent(entity, type); } }),
      );
    } catch (error) {
      if (!(error instanceof BusError)) throw error;
      return ui.column({ gap: 6 }, ui.value("Scene", `${error.code}: ${error.message}`, { style: "warn" }));
    }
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

  const redraw = () => editor.invalidate();                // both views
  plugin.subscribe(SCENE_CHANGED, redraw);
  plugin.subscribe(SELECTION_CHANGED, redraw);
  plugin.subscribe(SCENE_SAVED, redraw);
});
