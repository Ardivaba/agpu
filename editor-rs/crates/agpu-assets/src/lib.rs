//! Asset sources and importers of the A&GPU editor, headless.
//!
//! Design: `docs/libraries-and-asset-sources.md` section 2; the contract with plugins: `editor-rs/CONTRACT.md`,
//! "Asset sources and importers (v0.1)". See the crate's README for the API and the command line.

pub mod commands;
pub mod conformance;
pub mod contract;
pub mod export;
pub mod hash;
pub mod hub;
pub mod lock;
pub mod project_file;
pub mod registry;
pub mod sources;
/// The project's files and who uses what. Owned by **assets**; the file lives in the editor crate until it is
/// called stable, and is compiled here as it is (std + serde_json only): one index for the browser and the export set.
#[path = "../../agpu-editor/src/assets/index.rs"]
#[allow(dead_code, unused_imports, clippy::all)]
pub mod index;

pub use contract::{Backend, Item, License, Listing, PluginDecl};
pub use registry::{Config, Registry};
pub use sources::{SourceEvent, Sources};
