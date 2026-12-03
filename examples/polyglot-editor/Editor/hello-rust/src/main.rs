//! The demo plugin of the crates.io ecosystem: a counter, a shout through the next language's echo service (Go), the
//! scene's entities, and a line made with a crate from crates.io (`heck`).
use agpu_editor_sdk::{json, ui, Api, BusError, Cx, EntityId, Event, Node, Plugin, Value, SCENE_CHANGED, SCENE_SAVED, SELECTION_CHANGED};
use heck::{ToKebabCase, ToUpperCamelCase};
use serde::{Deserialize, Serialize};

/// Kept across a hot reload. `counter` and `shouted` are shared with the six other hello plugins.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Hello {
    counter: Counter,
    shouted: Shouted,
    say: String,
    /// Ids of the rows of the entity list, as last drawn.
    #[serde(skip)]
    entities: Vec<EntityId>,
    /// The entity the `components` view shows, as last drawn.
    #[serde(skip)]
    inspected: Option<EntityId>,
}

// ---- Shared: one counter and one shout line for all seven hello plugins, over two bus topics ----
// hello/count carries a `Counter`, hello/shout a `Shouted`. Every plugin keeps the newest value it has seen, in
// whatever order messages arrive: more resets win, then the higher count; the later shout wins (a tie goes to the
// greater name). That order is the derived `PartialOrd`: fields compare in the order they are written here. A plugin
// that hears an older value answers with its own, so one that has just (re)started catches up as soon as it says
// what it has (`init` below).

#[derive(Clone, Default, PartialEq, PartialOrd, Serialize, Deserialize)]
struct Counter {
    resets: u64,
    count: u64,
}

#[derive(Clone, Default, PartialEq, PartialOrd, Serialize, Deserialize)]
struct Shouted {
    n: u64,
    from: String,
    text: String,
}

fn share_count(cx: &mut Cx<Hello>) {
    let counter = cx.state().counter.clone();
    cx.publish("hello/count", counter);
}

fn share_shout(cx: &mut Cx<Hello>) {
    let shouted = cx.state().shouted.clone();
    cx.publish("hello/shout", shouted);
}

fn on_count(cx: &mut Cx<Hello>, data: &Value) -> Result<(), BusError> {
    let theirs = Counter::deserialize(data)?;
    if theirs > cx.state().counter {
        cx.state().counter = theirs;
        cx.invalidate("main");
    } else if theirs < cx.state().counter {
        share_count(cx); // the sender is behind: tell it
    }
    Ok(())
}

fn on_shout(cx: &mut Cx<Hello>, data: &Value) -> Result<(), BusError> {
    let theirs = Shouted::deserialize(data)?;
    if theirs > cx.state().shouted {
        cx.state().shouted = theirs;
        cx.invalidate("main");
    } else if theirs < cx.state().shouted {
        share_shout(cx);
    }
    Ok(())
}

#[derive(Deserialize)]
struct Shout {
    text: String,
}

fn main() {
    Plugin::new(Hello::default())
        .view("main", render)
        .view("components", components)
        .on_click("save", |cx, _| cx.scene().save().map(drop))
        .on_change("add", |cx, event| match cx.state().inspected.clone() {
            Some(entity) => cx.scene().add_component(&entity, event.text()).map(drop),
            None => Ok(()),
        })
        .on_prefix("c", component_event)
        .on_click("inc", |cx, _| {
            cx.state().counter.count += 1;
            share_count(cx);
        })
        .on("say", |cx, event| cx.state().say = event.text().to_string())
        .on_click("shout", |cx, _| {
            let text = cx.state().say.clone();
            let answer = match cx.call::<Shout>("echo-go", "shout", json!({ "text": text })) {
                Ok(answer) => answer.text,
                Err(error) => format!("echo-go: {} ({})", error.message, error.code),
            };
            let n = cx.state().shouted.n + 1;
            cx.state().shouted = Shouted { n, from: "Rust".into(), text: answer };
            share_shout(cx);
        })
        .on_select("entities", |cx, event| {
            let Some(entity) = cx.state().entities.get(event.index()).cloned() else {
                return Err(BusError::new("not-found", "no such row"));
            };
            cx.selection().set(&[entity])
        })
        .command("hello-rust.reset", |cx| {
            let resets = cx.state().counter.resets + 1; // a reset beats every count made before it
            cx.state().counter = Counter { resets, count: 0 };
            share_count(cx);
            cx.invalidate("main");
        })
        .service("echo-rust", "shout", |_cx, shout: Shout| {
            Ok(json!({ "text": format!("{} (rust)", shout.text.to_uppercase()) }))
        })
        // Both views draw the scene: draw them again when it changes, when the selection changes, when it is saved.
        .subscribe(SCENE_CHANGED, |cx, _| invalidate_both(cx))
        .subscribe(SELECTION_CHANGED, |cx, _| invalidate_both(cx))
        .subscribe(SCENE_SAVED, |cx, _| invalidate_both(cx))
        .subscribe("hello/count", on_count)
        .subscribe("hello/shout", on_shout)
        // Connected and subscribed: say what we have; whoever has something newer answers.
        .init(|cx| {
            share_count(cx);
            share_shout(cx);
        })
        .run()
}

fn render(cx: &mut Cx<Hello>) -> Node {
    let entities = cx.scene().entities();
    let state = cx.state();
    let list = match entities {
        Ok(entities) => {
            state.entities = entities.iter().map(|entity| entity.id.clone()).collect();
            ui::list("entities", entities.into_iter().map(|entity| entity.name))
        }
        Err(error) => ui::text(format!("scene: {} ({})", error.message, error.code)).dim(),
    };
    let words = if state.say.is_empty() { "hello from crates io" } else { state.say.as_str() };
    ui::column([
        ui::text("Hello from Rust").title(),
        ui::text(format!("count: {}", state.counter.count)),
        ui::button("inc", "+1"),
        ui::field("say", state.say.clone()).label("Say"),
        ui::button("shout", "Shout (through Go)"),
        ui::text(if state.shouted.text.is_empty() { String::new() } else { format!("{}  · from {}", state.shouted.text, state.shouted.from) }),
        ui::separator(),
        list,
        ui::text(format!("heck: {} / {}", words.to_upper_camel_case(), words.to_kebab_case())).dim(),
    ])
    .gap(6)
}

fn invalidate_both(cx: &mut Cx<Hello>) {
    cx.invalidate("main");
    cx.invalidate("components");
}

// ---- The second view: the selected entity's components, with the v0.1 scene methods and nodes ----

fn runs_color(runs: &str) -> Option<&'static str> {
    [("GPU", "green"), ("CPU", "blue"), ("Mixed", "purple")].into_iter().find(|(r, _)| *r == runs).map(|(_, color)| color)
}

fn components(cx: &mut Cx<Hello>) -> Node {
    let mut rows = Vec::new();
    if let Err(error) = component_rows(cx, &mut rows) {
        rows.push(ui::value("Scene", format!("{}: {}", error.code, error.message)).warn());
    }
    ui::column(rows).gap(6)
}

fn component_rows(cx: &mut Cx<Hello>, rows: &mut Vec<Node>) -> Result<(), BusError> {
    let dirty = cx.scene().is_dirty()?;
    let selected = cx.selection().get()?;
    rows.push(
        ui::row([
            ui::text("Components (Rust)").title(),
            ui::spacer(),
            if dirty.dirty { ui::badge(format!("{} unsaved", dirty.unsaved_edits)).color("yellow") } else { ui::badge("saved").color("green") },
            ui::button("save", "Save").ghost(),
        ])
        .gap(6),
    );
    cx.state().inspected = selected.first().cloned();
    let Some(entity) = selected.first().cloned() else {
        rows.push(ui::value("Entity", "none selected").dim());
        return Ok(());
    };
    rows.push(ui::value("Entity", cx.scene().get(&entity)?.name));
    for c in cx.scene().components(&entity)? {
        let index = c.index;
        let mut fields: Vec<Node> = c.values.iter().map(|(field, value)| value_row(index, field, value)).collect();
        fields.push(ui::button(&format!("c{index}.remove"), "Remove").danger());
        let title = if c.title.is_empty() { c.type_name.clone() } else { c.title.clone() };
        rows.push(ui::section(&format!("c{index}"), title, fields).header([
            ui::badge(c.runs.clone()).color(runs_color(&c.runs).unwrap_or("gray")),
            ui::toggle(&format!("c{index}.enabled"), "", c.enabled),
        ]));
    }
    let options = cx.scene().component_types()?.into_iter().map(|t| {
        let title = if t.title.is_empty() { t.type_name.clone() } else { t.title.clone() };
        let option = ui::option(t.type_name.clone()).text(title).detail(t.category.clone()).badge(t.runs.clone());
        match runs_color(&t.runs) {
            Some(color) => option.color(color),
            None => option,
        }
    });
    rows.push(ui::picker("add", "Add component", options).placeholder("Search components"));
    Ok(())
}

/// One value of a component: a toggle, number, vector / colour or field by its JSON type.
fn value_row(index: usize, field: &str, value: &Value) -> Node {
    let id = format!("c{index}.{field}");
    match value {
        Value::Bool(on) => ui::toggle(&id, field, *on),
        Value::Number(number) => ui::number(&id, number.as_f64().unwrap_or(0.0)).label(field),
        Value::String(text) => ui::field(&id, text.clone()).label(field),
        Value::Array(items) if (2..=4).contains(&items.len()) && items.iter().all(Value::is_number) => {
            let numbers = items.iter().filter_map(Value::as_f64);
            let node = if field.to_lowercase().contains("color") { ui::color(&id, numbers) } else { ui::vector(&id, numbers) };
            node.label(field)
        }
        other => ui::value(field, other.to_string()),
    }
}

/// The events of the components view's rows: `c<index>.<field>` (change), `c<index>.enabled`, `c<index>.remove`.
fn component_event(cx: &mut Cx<Hello>, event: &Event) -> Result<(), BusError> {
    let (Some((index, field)), Some(entity)) = (ui::indexed(&event.id, "c"), cx.state().inspected.clone()) else {
        return Ok(());
    };
    match (field, event.kind.as_str()) {
        ("", _) => Ok(()), // the section opened or closed: for information only
        ("remove", "click") => cx.scene().remove_component(&entity, index),
        (field, "change") => cx.scene().set_component(&entity, index, field, event.value.clone()),
        _ => Ok(()),
    }
}
