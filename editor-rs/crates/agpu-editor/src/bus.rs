//! The bus in the editor: `agpu_bus::Hub` behind the shell's [`Extensions`] trait, and the editor's services
//! (scene, selection, commands) for the hub to answer plugins with.
//!
//! Threads: the hub runs its own; the shell calls only its non-blocking methods and drains `poll()` once a frame.
//! The services are called on the hub's threads and touch only [`EditorState`], which is behind a mutex; what must
//! reach the game (an edit) or the window (a command) is queued there and picked up by the UI thread next frame.
use crate::ext::{CommandInfo, ExtEvent, Extensions, HostStatus, ViewInfo, ViewKey};
use crate::state::EditorState;
use agpu_bus::{BusError, BusEvent, EditorServices, Hub, HubConfig};
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;

struct Services(Arc<EditorState>);

fn error(code: &str, message: impl Into<String>) -> BusError {
    BusError { code: code.to_string(), message: message.into() }
}

impl EditorServices for Services {
    fn scene_entities(&self) -> Result<Value, BusError> {
        Ok(self.0.entities())
    }
    fn scene_get(&self, entity: u64) -> Result<Value, BusError> {
        self.0.entity(entity).ok_or_else(|| error("not-found", format!("no entity {entity}")))
    }
    fn scene_set(&self, params: &Value) -> Result<(), BusError> {
        self.0.set(params).map_err(|why| error("bad-params", why))
    }
    fn selection_get(&self) -> Vec<u64> {
        self.0.selection()
    }
    fn selection_set(&self, ids: Vec<u64>) {
        self.0.select(ids)
    }
    fn command_run(&self, id: &str) -> Result<(), BusError> {
        if !id.starts_with("editor.") {
            return Err(error("not-found", format!("{id} is not an editor command")));
        }
        self.0.queue_command(id);
        Ok(())
    }
}

pub struct BusExtensions {
    hub: Hub,
}

pub fn connect(project: &Path, state: Arc<EditorState>) -> Option<Box<dyn Extensions>> {
    let config = HubConfig::new(project.to_path_buf(), Arc::new(Services(state.clone())));
    match Hub::start(config) {
        Ok(hub) => {
            hub.watch(true); // hot reload on save
            Some(Box::new(BusExtensions { hub }))
        }
        Err(why) => {
            eprintln!("agpu-editor: the bus did not start: {why}");
            None
        }
    }
}

impl Extensions for BusExtensions {
    fn poll(&mut self) -> Vec<ExtEvent> {
        let mut events = Vec::new();
        for event in self.hub.poll() {
            events.push(match event {
                BusEvent::HostStatus { host, status, runtime, .. } => ExtEvent::Host {
                    host,
                    runtime,
                    status: match status {
                        agpu_bus::HostStatus::Starting => HostStatus::Starting,
                        agpu_bus::HostStatus::Running => HostStatus::Running,
                        agpu_bus::HostStatus::Restarting => HostStatus::Restarting,
                        agpu_bus::HostStatus::Disabled(why) => HostStatus::Disabled(why),
                        agpu_bus::HostStatus::Failed(why) => HostStatus::Disabled(format!("did not start: {why}")),
                        agpu_bus::HostStatus::Stopped => HostStatus::Disabled("stopped".into()),
                    },
                },
                BusEvent::Views(views) => ExtEvent::Views(views.into_iter().map(|v| ViewInfo { key: ViewKey::new(&v.plugin, &v.view), title: v.title, dock: v.dock.unwrap_or_else(|| "left".into()), host: v.host }).collect()),
                BusEvent::Commands(commands) => ExtEvent::Commands(commands.into_iter().map(|c| CommandInfo { id: c.id, title: c.title }).collect()),
                BusEvent::Tree { plugin, view, tree } => ExtEvent::Tree { key: ViewKey::new(&plugin, &view), tree },
                BusEvent::RenderError { plugin, view, code, message } => ExtEvent::Tree {
                    key: ViewKey::new(&plugin, &view),
                    tree: serde_json::json!({ "t": "column", "children": [{ "t": "text", "text": format!("This view could not be drawn ({code})"), "style": "title" }, { "t": "text", "text": message, "style": "mono" }] }),
                },
                BusEvent::Log { source, level, text } => ExtEvent::Log { source, level, text },
                BusEvent::Reload { plugin, ok, ms, error } => ExtEvent::Reload { plugin, ok, ms, error },
            });
        }
        events
    }

    fn open_view(&mut self, key: &ViewKey) {
        self.hub.open_view(&key.plugin, &key.view);
    }

    fn ui_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value) {
        self.hub.ui_event(&key.plugin, &key.view, id, kind, value);
    }

    fn run_command(&mut self, id: &str) {
        self.hub.run_command(id);
    }

    fn restart_host(&mut self, host: &str) {
        self.hub.restart_host(host);
    }

    fn kill_host(&mut self, host: &str) {
        self.hub.kill_host(host);
    }

    fn publish(&mut self, topic: &str, data: Value) {
        self.hub.publish(topic, data);
    }
}
