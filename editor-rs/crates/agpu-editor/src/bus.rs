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

fn edit<T>(result: Result<T, crate::state::EditError>) -> Result<T, BusError> {
    result.map_err(|e| error(e.code, e.message))
}

impl Services {
    fn entity(&self, params: &Value) -> Result<u64, BusError> {
        params.get("entity").and_then(Value::as_u64).ok_or_else(|| error("bad-params", "`entity` (an id) is required"))
    }

    /// `{index}` or `{type, ordinal?}` -> (entity, type, ordinal) of a component the entity has.
    fn slot(&self, params: &Value) -> Result<(u64, String, u32), BusError> {
        let id = self.entity(params)?;
        let entity = self.0.entity_raw(id).ok_or_else(|| error("not-found", format!("no entity {id}")))?;
        let index = agpu_bus::component_index(&entity, params)?;
        Ok((id, crate::state::type_of(&crate::state::components_of(&entity)[index]).to_string(), crate::state::ordinal_of(&entity, index)))
    }

    fn assets(&self, method: &str, params: &Value) -> Result<Value, BusError> {
        match self.0.asset_source() {
            Some(source) => source(method, params).map_err(|(code, message)| error(code, message)),
            None => Err(error("unavailable", "this editor has no asset index")),
        }
    }
}

impl EditorServices for Services {
    fn scene_entities(&self) -> Result<Value, BusError> {
        Ok(self.0.entities())
    }
    fn scene_get(&self, entity: u64) -> Result<Value, BusError> {
        self.0.entity(entity).ok_or_else(|| error("not-found", format!("no entity {entity}")))
    }
    fn scene_set(&self, params: &Value) -> Result<(), BusError> {
        edit(self.0.set(params))
    }
    fn scene_components(&self, entity: u64) -> Result<Value, BusError> {
        edit(self.0.components(entity))
    }
    fn scene_component_types(&self) -> Result<Value, BusError> {
        Ok(serde_json::json!({ "types": self.0.schema().types.iter().map(|t| t.to_json()).collect::<Vec<_>>() }))
    }
    fn scene_add_component(&self, params: &Value) -> Result<Value, BusError> {
        let ty = params.get("type").and_then(Value::as_str).ok_or_else(|| error("bad-params", "`type` (a component type) is required"))?;
        let values = params.get("values").filter(|v| !v.is_null());
        if values.is_some_and(|v| !v.is_object()) {
            return Err(error("bad-params", "`values` must be an object"));
        }
        let at = params.get("index").and_then(Value::as_u64).map(|i| i as usize);
        let index = edit(self.0.component_add(&[self.entity(params)?], ty, values, at))?;
        Ok(serde_json::json!({ "index": index }))
    }
    fn scene_remove_component(&self, params: &Value) -> Result<(), BusError> {
        let (id, ty, ordinal) = self.slot(params)?;
        edit(self.0.component_remove(&[id], &ty, ordinal))
    }
    fn scene_set_component(&self, params: &Value) -> Result<(), BusError> {
        let (id, ty, ordinal) = self.slot(params)?;
        let mut any = false;
        if let Some(field) = params.get("field").and_then(Value::as_str) {
            let value = params.get("value").ok_or_else(|| error("bad-params", "`value` is required with `field`"))?;
            edit(self.0.component_set(&[id], &ty, ordinal, field, value))?;
            any = true;
        }
        for (field, value) in params.get("values").and_then(Value::as_object).into_iter().flatten() {
            edit(self.0.component_set(&[id], &ty, ordinal, field, value))?;
            any = true;
        }
        if any { Ok(()) } else { Err(error("bad-params", "`field` + `value`, or `values`, is required")) }
    }
    fn scene_move_component(&self, params: &Value) -> Result<(), BusError> {
        let id = self.entity(params)?;
        let entity = self.0.entity_raw(id).ok_or_else(|| error("not-found", format!("no entity {id}")))?;
        let index = agpu_bus::component_index(&entity, params)?;
        let to = params.get("to").and_then(Value::as_u64).ok_or_else(|| error("bad-params", "`to` (a position) is required"))? as usize;
        edit(self.0.component_move(id, index, to))
    }
    fn scene_create_entity(&self, params: &Value) -> Result<Value, BusError> {
        Ok(serde_json::json!({ "id": edit(self.0.entity_create(params))? }))
    }
    fn scene_replace_generated(&self, params: &Value) -> Result<Value, BusError> {
        let label = params.get("label").and_then(Value::as_str).unwrap_or("Generate").to_string();
        let ids = edit(self.0.replace_generated(&label, params))?;
        Ok(serde_json::json!({ "ids": ids }))
    }
    fn scene_delete_entity(&self, params: &Value) -> Result<(), BusError> {
        let ids: Vec<u64> = match params.get("entities").and_then(Value::as_array) {
            Some(list) => list.iter().map(Value::as_u64).collect::<Option<_>>().ok_or_else(|| error("bad-params", "`entities` is an array of ids"))?,
            None => vec![self.entity(params)?],
        };
        edit(self.0.entity_delete(&ids))
    }
    fn scene_duplicate_entity(&self, params: &Value) -> Result<Value, BusError> {
        let made = edit(self.0.entity_duplicate(&[self.entity(params)?]))?;
        Ok(serde_json::json!({ "id": made[0] }))
    }
    fn scene_save(&self) -> Result<Value, BusError> {
        match self.0.save_now() {
            Ok(Some(path)) => Ok(serde_json::json!({ "saved": true, "path": path })),
            Ok(None) => Ok(serde_json::json!({ "saved": false })),
            Err(why) => Err(error(if self.0.read_only() { "denied" } else { "unavailable" }, why)),
        }
    }
    fn scene_is_dirty(&self) -> Result<Value, BusError> {
        Ok(serde_json::json!({ "dirty": self.0.is_dirty(), "unsavedEdits": self.0.unsaved_edits(), "readOnly": self.0.read_only() }))
    }
    fn assets_list(&self, params: &Value) -> Result<Value, BusError> {
        self.assets("list", params)
    }
    fn assets_get(&self, params: &Value) -> Result<Value, BusError> {
        self.assets("get", params)
    }
    fn selection_get(&self) -> Vec<u64> {
        self.0.selection()
    }
    fn selection_set(&self, ids: Vec<u64>) {
        self.0.select(ids)
    }
    fn command_run(&self, id: &str) -> Result<(), BusError> {
        // the editor's own commands, arguments after the id: they run on the UI thread next frame
        const OWN: &[&str] = &["editor.", "entity.", "component.", "scene.", "gizmo.", "project.", "asset.", "assets.", "view.", "layout."];
        if !OWN.iter().any(|prefix| id.starts_with(prefix)) {
            return Err(error("not-found", format!("{id} is not an editor command")));
        }
        self.0.queue_command(id);
        Ok(())
    }
}

/// The sounds of the game's list tuned through the `audio` service (`tune`: `{id, volume, pitch}`), by id, for the
/// shell to hand the running game (it applies them when they change and every 2 s, so a reset game has them too).
pub static SOUND_TUNES: std::sync::Mutex<std::collections::BTreeMap<u32, (f32, f32)>> = std::sync::Mutex::new(std::collections::BTreeMap::new());
pub static SOUND_TUNES_REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn audio_service(_caller: Option<&str>, method: &str, params: &Value) -> Result<Value, BusError> {
    match method {
        "tune" => {
            let id = params.get("id").and_then(Value::as_u64).ok_or_else(|| error("bad-params", "`id` (a sound id) is required"))? as u32;
            let volume = params.get("volume").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            let pitch = params.get("pitch").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            SOUND_TUNES.lock().unwrap().insert(id, (volume.max(0.0), if pitch > 0.0 { pitch } else { 1.0 }));
            SOUND_TUNES_REVISION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            Ok(serde_json::json!({}))
        }
        _ => Err(error("unknown-method", format!("`audio` has no method `{method}`"))),
    }
}

pub struct BusExtensions {
    /// Shared with whoever asks through [`Extensions::hub`] (the asset sources): the hosts are shut down when the
    /// last owner lets go, which is when the shell is dropped.
    hub: Arc<Hub>,
}

pub fn connect(project: &Path, state: Arc<EditorState>) -> Option<Box<dyn Extensions>> {
    let config = HubConfig::new(project.to_path_buf(), Arc::new(Services(state.clone())));
    match Hub::start(config) {
        Ok(hub) => {
            hub.watch(true); // hot reload on save
            hub.register_service("audio", Arc::new(audio_service));
            Some(Box::new(BusExtensions { hub: Arc::new(hub) }))
        }
        Err(why) => {
            eprintln!("agpu-editor: the bus did not start: {why}");
            None
        }
    }
}

impl Extensions for BusExtensions {
    fn hub(&self) -> Option<Arc<Hub>> {
        Some(self.hub.clone())
    }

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
