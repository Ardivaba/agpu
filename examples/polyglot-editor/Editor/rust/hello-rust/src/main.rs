//! The demo plugin of the crates.io ecosystem: a counter, a shout through the next language's echo service (Go), the
//! scene's entities, and a line made with a crate from crates.io (`heck`).
use agpu_editor_sdk::{json, ui, Api, BusError, Cx, EntityId, Node, Plugin, Value};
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
        .subscribe("scene.changed", |cx, _| cx.invalidate("main"))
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
