//! The registry for a UI thread: every request returns at once, the answers are drained with [`Sources::poll`] once
//! a frame (the shape of the asset browser's `Indexer`). Two worker threads: one for looking (listings, thumbnails,
//! states), one for changing (import, re-import, restore, commands), so browsing stays live during a long import.

use crate::commands;
use crate::contract::{Backend, Listing};
use crate::registry::{Config, ImportReport, MountInfo, Registry, RestoreReport, Status};
use agpu_bus::BusError;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};

/// What comes back. `request` is the number the asking method returned.
#[derive(Debug, Clone)]
pub enum SourceEvent {
    /// The mounted sources with their state (after `refresh`, and after anything that changes them).
    Sources { request: u64, sources: Vec<MountInfo> },
    Listing { request: u64, source: String, path: String, listing: Listing },
    /// `path: None`: the item has no picture.
    Thumbnail { request: u64, source: String, item: String, size: u32, path: Option<PathBuf> },
    /// The objects of the topic `assets/progress`: `{op, source, item?, stage, done, total, message?}`.
    Progress(Value),
    /// An import or re-import ended; each `imported[i].main` is the project file to place or select.
    Imported { request: u64, report: ImportReport },
    Restored { request: u64, report: RestoreReport },
    Status { request: u64, status: Vec<Status> },
    /// A command line ended (`commands::run`).
    Command { request: u64, line: String, result: Result<Value, BusError> },
    Failed { request: u64, what: String, error: BusError },
}

type Job = Box<dyn FnOnce(&Registry, &Sender<SourceEvent>) + Send>;

pub struct Sources {
    registry: Arc<Registry>,
    look: Mutex<Sender<Job>>,
    change: Mutex<Sender<Job>>,
    events: Mutex<Receiver<SourceEvent>>,
    next: AtomicU64,
}

impl Sources {
    pub fn start(config: Config, backend: Arc<dyn Backend>) -> Sources {
        let registry = Arc::new(Registry::new(config, backend));
        let (events_tx, events) = channel::<SourceEvent>();
        let progress = Mutex::new(events_tx.clone());
        registry.set_listener(move |value| drop(progress.lock().unwrap().send(SourceEvent::Progress(value.clone()))));
        let worker = |name: &str| {
            let (tx, rx) = channel::<Job>();
            let (registry, events) = (registry.clone(), events_tx.clone());
            std::thread::Builder::new().name(name.into()).spawn(move || rx.into_iter().for_each(|job| job(&registry, &events))).expect("a thread can start");
            Mutex::new(tx)
        };
        Sources { look: worker("asset sources: look"), change: worker("asset sources: change"), registry, events: Mutex::new(events), next: AtomicU64::new(1) }
    }

    /// For what answers from memory or a small file without a plugin: `source_ids()`, `rel()`, `project()`.
    /// Everything else on it blocks: use the methods below from a UI thread.
    pub fn registry(&self) -> &Arc<Registry> {
        &self.registry
    }

    /// Everything that finished since the last call.
    pub fn poll(&self) -> Vec<SourceEvent> {
        self.events.lock().unwrap().try_iter().collect()
    }

    fn send(&self, to: &Mutex<Sender<Job>>, job: impl FnOnce(&Registry, u64) -> SourceEvent + Send + 'static) -> u64 {
        let request = self.next.fetch_add(1, Ordering::Relaxed);
        let _ = to.lock().unwrap().send(Box::new(move |registry, events| drop(events.send(job(registry, request)))));
        request
    }

    /// Asks for the mounted sources and their state.
    pub fn refresh(&self) -> u64 {
        self.send(&self.look, |r, request| match r.list_sources() {
            Ok(sources) => SourceEvent::Sources { request, sources },
            Err(error) => SourceEvent::Failed { request, what: "sources".into(), error },
        })
    }

    /// One page of a source's folder (`cursor`: the `next` of the page before). Items carry `imported`.
    pub fn browse(&self, source: &str, path: &str, query: Option<&str>, cursor: Option<&str>) -> u64 {
        let (source, path, query, cursor) = (source.to_string(), path.to_string(), query.map(str::to_string), cursor.map(str::to_string));
        self.send(&self.look, move |r, request| match r.browse(&source, &path, query.as_deref(), &[], cursor.as_deref(), None) {
            Ok(listing) => SourceEvent::Listing { request, source, path, listing },
            Err(error) => SourceEvent::Failed { request, what: format!("browse {source}/{path}"), error },
        })
    }

    pub fn thumbnail(&self, source: &str, item: &str, size: u32) -> u64 {
        let (source, item) = (source.to_string(), item.to_string());
        self.send(&self.look, move |r, request| match r.thumbnail(&source, &item, size) {
            Ok(path) => SourceEvent::Thumbnail { request, source, item, size, path },
            Err(error) => SourceEvent::Failed { request, what: format!("thumbnail {source}:{item}"), error },
        })
    }

    /// The state of every imported item (`check_sources`: also open each source and compare its revision).
    pub fn status(&self, check_sources: bool) -> u64 {
        self.send(&self.look, move |r, request| match r.status(check_sources) {
            Ok(status) => SourceEvent::Status { request, status },
            Err(error) => SourceEvent::Failed { request, what: "status".into(), error },
        })
    }

    pub fn import(&self, source: &str, items: Vec<String>) -> u64 {
        let source = source.to_string();
        self.send(&self.change, move |r, request| match r.import(&source, &items, serde_json::json!({}), false) {
            Ok(report) => SourceEvent::Imported { request, report },
            Err(error) => SourceEvent::Failed { request, what: format!("import from {source}"), error },
        })
    }

    pub fn reimport(&self, filter: Option<&str>, force: bool) -> u64 {
        let filter = filter.map(str::to_string);
        self.send(&self.change, move |r, request| match r.reimport(filter.as_deref(), force) {
            Ok(report) => SourceEvent::Imported { request, report },
            Err(error) => SourceEvent::Failed { request, what: "reimport".into(), error },
        })
    }

    pub fn restore(&self, force: bool) -> u64 {
        self.send(&self.change, move |r, request| match r.restore(force) {
            Ok(report) => SourceEvent::Restored { request, report },
            Err(error) => SourceEvent::Failed { request, what: "restore".into(), error },
        })
    }

    /// A command line of [`commands::COMMANDS`] (palette, scripts, agents); the result is JSON.
    pub fn command(&self, line: &str) -> u64 {
        let line = line.to_string();
        self.send(&self.change, move |r, request| {
            let result = commands::run(r, &line);
            SourceEvent::Command { request, line, result }
        })
    }

    /// True when a command line belongs here (see [`commands::handles`]). Reads agpu.json for `asset.import`.
    pub fn handles(&self, line: &str) -> bool {
        commands::handles(&self.registry, line)
    }

    /// Stops the import / restore that is running; it ends as `Failed` or with `cancelled` items in its report.
    pub fn cancel(&self) {
        self.registry.cancel();
    }
}
