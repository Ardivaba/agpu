//! The registry over the real bus: [`Backend`] for [`agpu_bus::Hub`], and a headless hub for tools.

use crate::contract::{Backend, PluginDecl, Result};
use agpu_bus::{BusError, EditorServices, Hub, HubConfig};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;

impl Backend for Hub {
    /// Every plugin its host loaded, with `plugin.json` as it is on disk (the hub's typed manifest leaves out
    /// `assetSources` and `importers`).
    fn plugins(&self) -> Vec<PluginDecl> {
        Hub::plugins(self)
            .into_iter()
            .filter(|p| p.loaded)
            .filter_map(|p| {
                let manifest = serde_json::from_str(&std::fs::read_to_string(p.dir.join("plugin.json")).ok()?).ok()?;
                Some(PluginDecl { id: p.id, dir: p.dir, manifest })
            })
            .collect()
    }

    fn call(&self, service: &str, method: &str, params: Value) -> Result<Value> {
        self.call_service(service, method, params)
    }

    fn publish(&self, topic: &str, data: &Value) {
        Hub::publish(self, topic, data.clone());
    }
}

/// The editor services of a tool without a scene: every scene request answers `unavailable`.
pub struct NoScene;

impl EditorServices for NoScene {
    fn scene_entities(&self) -> std::result::Result<Value, BusError> {
        Err(BusError::unavailable("this tool has no scene"))
    }
    fn scene_get(&self, _entity: u64) -> std::result::Result<Value, BusError> {
        Err(BusError::unavailable("this tool has no scene"))
    }
    fn scene_set(&self, _params: &Value) -> std::result::Result<(), BusError> {
        Err(BusError::unavailable("this tool has no scene"))
    }
    fn selection_get(&self) -> Vec<u64> {
        Vec::new()
    }
    fn selection_set(&self, _ids: Vec<u64>) {}
}

/// Starts the hosts of a project headless and waits until they are up, as `agpu-bus run` does.
/// `plugins`: `Some` = exactly these instead of the project's own (conformance, tests).
pub fn start_hub(project: &Path, hosts_json: Option<PathBuf>, plugins: Option<Vec<agpu_bus::Plugin>>, trace: bool) -> std::result::Result<Arc<Hub>, String> {
    let mut config = HubConfig::new(project, Arc::new(NoScene));
    if let Some(hosts) = hosts_json {
        config.hosts_json = hosts;
    }
    config.plugins = plugins;
    config.trace |= trace;
    let hub = Hub::start(config)?;
    hub.wait_started();
    Ok(Arc::new(hub))
}
