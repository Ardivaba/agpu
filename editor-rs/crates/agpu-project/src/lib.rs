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
