//! The demo plugin of the crates.io ecosystem: a counter, a shout through the next language's echo service (Go), the
//! scene's entities, and a line made with a crate from crates.io (`heck`).
use agpu_editor_sdk::{json, ui, Api, BusError, Cx, EntityId, Node, Plugin};
use heck::{ToKebabCase, ToUpperCamelCase};
use serde::{Deserialize, Serialize};

#[derive(Default, Serialize, Deserialize)]
struct Hello {
    count: u64,
    say: String,
    /// The echo service's last answer: not kept across a reload.
    #[serde(skip)]
    answer: String,
    /// Ids of the rows of the entity list, as last drawn.
    #[serde(skip)]
    entities: Vec<EntityId>,
}

#[derive(Deserialize)]
struct Shout {
    text: String,
}

fn main() {
    Plugin::new(Hello::default())
        .view("main", render)
        .on_click("inc", |cx, _| cx.state().count += 1)
        .on("say", |cx, event| cx.state().say = event.text().to_string())
        .on_click("shout", |cx, _| {
            let text = cx.state().say.clone();
            let answer = match cx.call::<Shout>("echo-go", "shout", json!({ "text": text })) {
                Ok(answer) => answer.text,
                Err(error) => format!("echo-go: {} ({})", error.message, error.code),
            };
            cx.state().answer = answer;
        })
        .on_select("entities", |cx, event| {
            let Some(entity) = cx.state().entities.get(event.index()).cloned() else {
                return Err(BusError::new("not-found", "no such row"));
            };
            cx.selection().set(&[entity])
        })
        .command("hello-rust.reset", |cx| {
            cx.state().count = 0;
            cx.invalidate("main");
        })
        .service("echo-rust", "shout", |_cx, shout: Shout| {
            Ok(json!({ "text": format!("{} (rust)", shout.text.to_uppercase()) }))
        })
        .subscribe("scene.changed", |cx, _| cx.invalidate("main"))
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
        ui::text(format!("count: {}", state.count)),
        ui::button("inc", "+1"),
        ui::field("say", state.say.clone()).label("Say"),
        ui::button("shout", "Shout (through Go)"),
        ui::text(state.answer.clone()),
        ui::separator(),
        list,
        ui::text(format!("heck: {} / {}", words.to_upper_camel_case(), words.to_kebab_case())).dim(),
    ])
    .gap(6)
}
