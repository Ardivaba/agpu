use agpu_editor_sdk::{json, ui, Api, Plugin};
use serde::{Deserialize, Serialize};

#[derive(Default, Serialize, Deserialize)]
struct Hello { count: u64 }

fn main() {
    Plugin::new(Hello::default())
        .view("main", |cx| ui::column([
            ui::text(format!("count: {}", cx.state().count)),
            ui::button("inc", "+1"),
        ]))
        .on_click("inc", |cx, _| cx.state().count += 1)
        .command("hello.reset", |cx| { cx.state().count = 0; cx.invalidate("main"); })
        .service("echo", "shout", |_cx, p: serde_json::Value| Ok(json!({ "text": p["text"] })))
        .subscribe("scene.changed", |cx, _| cx.invalidate("main"))
        .run()
}
