//! Follows the game code of a project's `path:` libraries: when a file under a library's `Code/` changes, the
//! project's `Code/_libraries.gs` is rewritten, which the runtime notices like any edit under the project's own
//! `Code/` (it recompiles and hot-reloads). A change of an `agpu.json` (the project's or a library's) resolves again.

use crate::file::FILE_NAME;
use crate::resolve::{Options, Resolution, resolve_with, write_code_stamp};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, SystemTime};

type Snapshot = BTreeMap<PathBuf, (SystemTime, u64)>;

fn stat(path: &Path, out: &mut Snapshot) {
    if let Ok(meta) = std::fs::metadata(path) {
        if let Ok(modified) = meta.modified() {
            out.insert(path.to_path_buf(), (modified, meta.len()));
        }
    }
}

fn code_snapshot(resolution: &Resolution) -> Snapshot {
    let mut out = Snapshot::new();
    for (_, code) in resolution.code_roots() {
        for rel in crate::hash::files(&code) {
            stat(&code.join(rel), &mut out);
        }
    }
    out
}

fn manifest_snapshot(resolution: &Resolution) -> Snapshot {
    let mut out = Snapshot::new();
    stat(&resolution.project.join(FILE_NAME), &mut out);
    for library in &resolution.libraries {
        stat(&library.dir.join(FILE_NAME), &mut out);
    }
    out
}

/// What the watcher did, for a console.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchEvent {
    /// A library's code changed and the project's stamp was rewritten: the runtime recompiles.
    CodeChanged,
    /// An `agpu.json` changed and the project was resolved again; the errors of that resolve.
    Resolved(Vec<String>),
}

/// The running watcher. Dropping it stops the thread.
pub struct CodeWatch {
    stop: Arc<AtomicBool>,
    events: mpsc::Receiver<WatchEvent>,
}

impl CodeWatch {
    /// Starts a thread that looks at the libraries' `Code/` folders every `interval` (250 ms is what the bus uses).
    /// It never fetches: `options.offline` is forced.
    pub fn start(project: &Path, options: &Options, interval: Duration) -> CodeWatch {
        let (stop, project) = (Arc::new(AtomicBool::new(false)), project.to_path_buf());
        let options = Options { offline: true, ..options.clone() };
        let (tx, events) = mpsc::channel();
        let stopped = stop.clone();
        let _ = std::thread::Builder::new().name("library code watch".into()).spawn(move || {
            let mut resolution = resolve_with(&project, &options);
            let (mut code, mut manifests) = (code_snapshot(&resolution), manifest_snapshot(&resolution));
            let mut dirty = false;
            while !stopped.load(Ordering::SeqCst) {
                std::thread::sleep(interval);
                let now = manifest_snapshot(&resolution);
                if now != manifests {
                    resolution = resolve_with(&project, &options);
                    manifests = manifest_snapshot(&resolution);
                    code = code_snapshot(&resolution);
                    let _ = tx.send(WatchEvent::Resolved(resolution.errors.clone()));
                    continue;
                }
                let now = code_snapshot(&resolution);
                if now != code {
                    code = now;
                    dirty = true; // wait for one quiet interval: the editor may still be writing
                } else if std::mem::take(&mut dirty) && write_code_stamp(&resolution) == Ok(true) {
                    let _ = tx.send(WatchEvent::CodeChanged);
                }
            }
        });
        CodeWatch { stop, events }
    }

    /// What happened since the last call.
    pub fn poll(&self) -> Vec<WatchEvent> {
        self.events.try_iter().collect()
    }

    /// Waits for the next event.
    pub fn wait(&self, timeout: Duration) -> Option<WatchEvent> {
        self.events.recv_timeout(timeout).ok()
    }
}

impl Drop for CodeWatch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}
