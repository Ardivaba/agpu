//! The hello plugin: a panel with a counter button and the names of the scene's entities. Its state is the counter,
//! which survives a hot reload through save_state / restore_state. The same source builds as a WebAssembly component
//! and as a native plugin.
use agpu_plugin_sdk::{Plugin, Tree, Ui, call_service, log, plugin, scene};

const INCREMENT: u64 = 1;

#[derive(Default)]
struct Hello {
    counter: u64,
    /// What the last rename answered (not kept across a reload).
    rename: String,
    /// Extra rows, to measure a call with a large tree ("big" adds 190: about 200 nodes in all).
    extra: u32,
    /// What the text-tools service (another plugin, in Python) answered.
    shouted: String,
}

impl Plugin for Hello {
    fn init(&mut self) {
        log("hello: ready");
    }

    fn render(&mut self) -> Tree {
        let mut ui = Ui::column();
        ui.label("Hello from a plugin");
        ui.row(|ui| {
            ui.label(format!("Count: {}", self.counter));
            ui.button("count", format!("Add {INCREMENT}"));
        });
        ui.row(|ui| {
            ui.button("rename", "Rename the first entity");
            ui.label(self.rename.clone());
        });
        ui.row(|ui| {
            ui.button("shout", "Ask text-tools to shout");
            ui.label(self.shouted.clone());
        });
        match scene::entity_names() {
            Ok(names) => {
                ui.label(format!("{} entities", names.len()));
                ui.col(|ui| {
                    for name in names {
                        ui.label(name);
                    }
                });
            }
            Err(why) => {
                ui.label(format!("scene: {why}"));
            }
        }
        for row in 0..self.extra {
            ui.label(format!("Row {row} of a long list"));
        }
        ui.finish()
    }

    fn on_event(&mut self, id: &str) {
        if id == "count" {
            self.counter += INCREMENT;
        }
        if id == "shout" {
            // a service of another plugin, called through the editor
            self.shouted = match call_service("text-tools.shout", &format!(r#"{{"text":"count is {}"}}"#, self.counter)) {
                Ok(json) => json.trim_matches('"').to_string(),
                Err(why) => why,
            };
        }
        if id == "bench-shout" {
            let mut micros: Vec<u128> = (0..1000)
                .map(|_| {
                    let start = std::time::Instant::now();
                    let _ = call_service("text-tools.shout", r#"{"text":"ping"}"#);
                    start.elapsed().as_micros()
                })
                .collect();
            micros.sort();
            log(&format!("bench-shout median {} us p99 {} us", micros[500], micros[990]));
        }
        if id == "big" {
            self.extra = 190;
        }
        if id == "rename" {
            // a write: the editor refuses it unless agpu.toml grants scene.write
            self.rename = match scene::rename_entity(0, "Renamed by hello") {
                Ok(()) => "renamed".to_string(),
                Err(why) => why,
            };
        }
    }

    fn save_state(&self) -> Vec<u8> {
        self.counter.to_le_bytes().to_vec()
    }

    fn restore_state(&mut self, state: &[u8]) {
        if let Ok(bytes) = <[u8; 8]>::try_from(state) {
            self.counter = u64::from_le_bytes(bytes);
        }
    }
}

plugin!(Hello);
