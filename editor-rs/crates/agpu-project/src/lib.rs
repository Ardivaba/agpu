//! `agpu.json`, libraries and the resolver: what a project or a library says about itself, which libraries a project
//! uses (directly and through other libraries), where their folders are, and `agpu.lock`. See README.md.

pub mod file;
pub mod hash;
pub mod json;
pub mod ops;
pub mod resolve;
pub mod shelf;
pub mod watch;

pub use file::{FILE_NAME, ProjectFile, SourceMount, Spec, is_slug};
pub use ops::{COMMANDS, Contributions, Listing, PluginSummary, Row, contributions, list, listing_of, run_command};
pub use shelf::{Part, Shelf, parts, units};
pub use watch::{CodeWatch, WatchEvent};
pub use resolve::{CODE_STAMP, GENERATED, LOCK_NAME, Library, Lock, Locked, Options, Resolution, Update, default_cache_dir, generated_text, read_only, resolve, resolve_with, set_read_only, with_task, Task};

/// A canonical path without Windows' verbatim prefix (`\\?\C:\...`), which the engine, scripts and runtimes given it
/// do not all take.
pub fn plain_path(path: std::path::PathBuf) -> std::path::PathBuf {
    match path.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => std::path::PathBuf::from(rest),
        _ => path,
    }
}