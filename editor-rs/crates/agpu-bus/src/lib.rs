//! The message hub of the A&GPU editor (bus protocol v0, see `editor-rs/CONTRACT.md`).
//!
//! [`Hub`] starts the extension hosts of a project, routes requests between the editor and the plugins and between
//! plugins, and reports what the UI must react to as [`BusEvent`]s. No GUI dependencies: threads and channels only.
//! See the crate's README for the embedding API.

pub mod conformance;
mod host;
mod hub;
pub mod manifest;
pub mod protocol;
mod services;
pub mod ui;

pub use host::kill_all_hosts;
pub use hub::{BusEvent, CommandInfo, EDITOR_TOPICS, HostInfo, HostStatus, Hub, HubConfig, LocalService, PluginInfo, ReloadReport, ShutdownReport, ViewInfo};
pub use manifest::{HostDef, HostMode, HostsConfig, Manifest, Plugin, ToolchainStatus, discover};
pub use protocol::{BusError, RpcResult};
pub use services::{EditorServices, JsonScene, component_index, replace_generated};
