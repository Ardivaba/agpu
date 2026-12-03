//! Libraries (docs/libraries-and-asset-sources.md, section 1; the work is `crates/agpu-project`): what the open
//! project's `agpu.json` resolves to, the Libraries panel, and the commands
//!
//!   library.add <path:folder | git:url[#tag|branch|commit]>      library.remove <name>
//!   library.update [name]      library.list      library.resolve
//!
//! (the palette, `--script`, a plugin's `commands.run`; the same operations as the `agpu` command line).
//! The project is resolved when it opens (`project::open`): a library that does not resolve is that page's error.
//! While the project is open a watcher follows the game code of its `path:` libraries, so an edit there hot-reloads
//! like an edit under the project's own `Code/`.
//!
//! Nothing here blocks the window: add / remove / update / resolve run on a worker thread (`Job`), a `git:` clone
//! reports its progress line and can be cancelled (`library.cancel`, the Cancel button in the panel and in the
//! status bar); the result is applied when it arrives (`poll_libraries`). When the set of editor plugins changed,
//! the bus is started again on the new set, so a library's views appear or disappear without reopening the project.
//! A read-only session resolves in memory: `agpu.lock`, `.sgpu/libraries.json` and `Code/_libraries.gs` stay as
//! they are (`agpu_project::set_read_only`).
use crate::ext::CommandInfo;
use crate::shell::Shell;
use agpu_project::{CodeWatch, Listing, Options, WatchEvent, ops};
use serde_json::{Value, json};
use std::path::Path;
use std::time::Duration;

const EDITOR: &str = "editor";

/// The open project's libraries. A field of `project::Opened`, then of the `Shell`.
pub struct Libraries {
    pub listing: Listing,
    /// The text in the panel's "add" field.
    draft: String,
    /// What the last operation said: (level, text).
    message: Option<(String, String)>,
    watch: Option<CodeWatch>,
    /// The library plugins the running bus was started with.
    listed_plugins: Vec<String>,
    /// The operation running on its worker thread.
    job: Option<Job>,
    /// Operations finished since the project opened, and how many of them restarted the bus (for tests).
    pub(crate) finished: u32,
    pub(crate) rescans: u32,
}

struct Job {
    /// The command as it was asked ("library.add git:...").
    command: String,
    started: std::time::Instant,
    task: agpu_project::Task,
    result: std::sync::mpsc::Receiver<Result<String, String>>,
}

impl Libraries {
    /// Resolves the project's `agpu.json` (a project without one has no libraries). `git:` libraries come from the
    /// cache; one that is not there yet is fetched now. Any error is the text for the project's error page.
    pub fn open(root: &Path, read_only: bool) -> Result<Libraries, String> {
        // a read-only session writes neither agpu.lock nor .sgpu/libraries.json: the resolution stays in memory
        agpu_project::set_read_only(read_only);
        let resolution = agpu_project::resolve(root);
        if read_only && resolution.ok() && !resolution.libraries.is_empty() {
            let generated = root.join(agpu_project::GENERATED);
            if std::fs::read_to_string(&generated).ok().as_deref() != Some(agpu_project::generated_text(&resolution).as_str()) {
                eprintln!("agpu-editor: read-only: {} is missing or out of date and is not written; the game code of this project's libraries compiles from what that file says (open the project once without --read-only, or run `agpu resolve`)", generated.display());
            }
        }
        if !resolution.ok() {
            let errors: Vec<String> = resolution.errors.iter().map(|e| format!("- {e}")).collect();
            return Err(format!(
                "The libraries of {} do not resolve:\n{}\n\nFix agpu.json (or run `agpu library remove <name> --project {}`), then try again.",
                root.display(),
                errors.join("\n"),
                root.display()
            ));
        }
        // nothing to follow without libraries; a library added later starts the watcher (`refresh`)
        let watch = (!resolution.libraries.is_empty()).then(|| CodeWatch::start(root, &Options::default(), Duration::from_millis(250)));
        Ok(Libraries { listing: ops::listing_of(&resolution), draft: String::new(), message: None, watch, listed_plugins: Vec::new(), job: None, finished: 0, rescans: 0 }.listed())
    }

    /// Resolves again (never fetches) and rebuilds what the panel shows.
    fn refresh(&mut self, root: &Path) {
        let options = Options { offline: true, ..Options::default() };
        self.listing = ops::list(root, &options);
        self.listed_plugins = self.plugin_ids();
        if self.watch.is_none() && !self.listing.rows.is_empty() {
            self.watch = Some(CodeWatch::start(root, &options, Duration::from_millis(250)));
        }
    }
}

impl Libraries {
    fn plugin_ids(&self) -> Vec<String> {
        self.listing.rows.iter().flat_map(|r| r.contributions.plugins.iter().map(|p| format!("{}/{}", r.library.name, p.id))).collect()
    }

    fn listed(mut self) -> Self {
        self.listed_plugins = self.plugin_ids();
        self
    }

    /// The running operation for the panel and the status bar: (the command, git's progress line, seconds so far).
    pub(crate) fn busy(&self) -> Option<(String, String, f64)> {
        self.job.as_ref().map(|job| (job.command.clone(), job.task.progress.lock().unwrap().clone(), job.started.elapsed().as_secs_f64()))
    }

    pub(crate) fn cancel(&mut self) -> bool {
        match &self.job {
            Some(job) => {
                job.task.cancel.store(true, std::sync::atomic::Ordering::SeqCst);
                true
            }
            None => false,
        }
    }
}

/// `<plugin>/<view>/<node id>` of a script address, where the plugin id of a library plugin has a `/` of its own
/// (`hello-library/hello-notes/main/add`): the known views are matched first.
pub fn split_target(views: &[crate::ext::ViewInfo], target: &str) -> Option<(String, String, String)> {
    let known = views.iter().find_map(|v| {
        let rest = target.strip_prefix(v.key.plugin.as_str())?.strip_prefix('/')?.strip_prefix(v.key.view.as_str())?.strip_prefix('/')?;
        Some((v.key.plugin.clone(), v.key.view.clone(), rest.to_string()))
    });
    known.or_else(|| {
        let mut path = target.splitn(3, '/');
        Some((path.next()?.to_string(), path.next()?.to_string(), path.next()?.to_string()))
    })
}

impl Shell {
    pub(crate) fn library_commands(&self) -> Vec<CommandInfo> {
        let mut all: Vec<CommandInfo> = agpu_project::COMMANDS.iter().map(|(id, title)| CommandInfo { id: id.to_string(), title: title.to_string() }).collect();
        if self.libraries.busy().is_some() {
            all.push(CommandInfo { id: "library.cancel".into(), title: "Libraries: Cancel the running operation".into() });
        }
        for row in &self.libraries.listing.rows {
            let name = &row.library.name;
            all.push(CommandInfo { id: format!("library.remove {name}"), title: format!("Libraries: Remove {name}") });
            if row.library.rev.is_some() {
                all.push(CommandInfo { id: format!("library.update {name}"), title: format!("Libraries: Update {name} to its newest revision") });
            }
        }
        all
    }

    /// Runs `library.*`. False: not a library command.
    pub(crate) fn library_command(&mut self, id: &str) -> bool {
        let (name, rest) = id.split_once(char::is_whitespace).unwrap_or((id, ""));
        if !name.starts_with("library.") {
            return false;
        }
        let rest = rest.trim();
        // a source may hold spaces (a folder name): `library.add` takes the whole rest; the others take words
        let args: Vec<&str> = if name == "library.add" { Some(rest).filter(|r| !r.is_empty()).into_iter().collect() } else { rest.split_whitespace().collect() };
        if name == "library.cancel" {
            match self.libraries.cancel() {
                true => self.log(EDITOR, "info", "libraries: cancelling".into()),
                false => self.log(EDITOR, "info", "library.cancel: nothing is running".into()),
            }
            return true;
        }
        let writes = matches!(name, "library.add" | "library.remove" | "library.update" | "library.new" | "library.move" | "library.always");
        if writes && self.state.read_only() {
            self.library_done(name, Err(format!("{name}: not done, the editor is read-only (--read-only): nothing on disk changes")));
            return true;
        }
        if name == "library.list" {
            // what is known now: never a fetch, never a write
            let listing = ops::list(&self.project.root, &Options { offline: true, write: false, ..Options::default() });
            self.log(EDITOR, "info", ops::format_listing(&listing).trim_end().to_string());
            return true;
        }
        if let Some((running, _, _)) = self.libraries.busy() {
            self.library_done(name, Err(format!("{name}: not started, `{running}` is still running (library.cancel stops it)")));
            return true;
        }
        // everything else may run git or walk folders: a worker thread does it, `poll_libraries` takes the result
        let task = agpu_project::Task::default();
        task.say("starting");
        let (send, result) = std::sync::mpsc::channel();
        let (root, command, args, worker) = (self.project.root.clone(), name.to_string(), args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), task.clone());
        let spawned = std::thread::Builder::new().name("library operation".into()).spawn(move || {
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let out = agpu_project::with_task(&worker, || agpu_project::run_command(&root, &command, &args, &Options::default()));
            let _ = send.send(out);
        });
        match spawned {
            Ok(_) => {
                eprintln!("agpu-editor: libraries: {id} started on a worker thread");
                self.libraries.message = None;
                self.libraries.job = Some(Job { command: id.trim().to_string(), started: std::time::Instant::now(), task, result });
            }
            Err(e) => self.library_done(name, Err(format!("{name}: no worker thread: {e}"))),
        }
        true
    }

    /// The end of a library operation: the panel's line and the console.
    fn library_done(&mut self, name: &str, result: Result<String, String>) {
        match result {
            Ok(text) => {
                self.libraries.message = (name != "library.list").then(|| ("info".to_string(), text.lines().next().unwrap_or("").to_string()));
                self.log(EDITOR, "info", text);
            }
            Err(text) => {
                self.libraries.message = Some(("error".to_string(), text.clone()));
                self.log(EDITOR, "error", text);
            }
        }
    }

    /// The set of library plugins changed: the bus starts again on what the project resolves to now (its hosts are
    /// shut down off the UI thread), so new views appear and removed ones go without reopening the project.
    fn rescan_plugins(&mut self) {
        let old = std::mem::replace(&mut self.extensions, Box::new(crate::ext::NoExtensions));
        self.assets.sources = None;
        // a hub's shutdown waits for its hosts: not on the UI thread
        let old = SendBox(old);
        let _ = std::thread::Builder::new().name("old bus shutdown".into()).spawn(move || drop(old));
        self.hosts.clear();
        self.trees.retain(|key, _| key.plugin == EDITOR);
        self.forget_plugin_views();
        if !self.options.gallery {
            if let Some(extensions) = crate::ext::connect(&self.options.project, self.state.clone()) {
                self.extensions = extensions;
            }
        }
        #[cfg(feature = "bus")]
        self.attach_sources();
        self.libraries.rescans += 1;
        self.log(EDITOR, "info", "libraries: the set of editor plugins changed, the extension hosts were started again".into());
    }

    /// Once per frame: what the code watcher did.
    pub(crate) fn poll_libraries(&mut self) {
        if let Some(job) = &self.libraries.job {
            let done = match job.result.try_recv() {
                Ok(result) => Some(result),
                Err(std::sync::mpsc::TryRecvError::Disconnected) => Some(Err("the worker thread ended without an answer".to_string())),
                Err(std::sync::mpsc::TryRecvError::Empty) => None,
            };
            if let Some(result) = done {
                let job = self.libraries.job.take().unwrap();
                let name = job.command.split_whitespace().next().unwrap_or("library").to_string();
                let seconds = job.started.elapsed().as_secs_f64();
                let result = match result {
                    Err(text) if job.task.cancelled() => Err(format!("{}: cancelled after {seconds:.1} s ({})", job.command, text.lines().next().unwrap_or(""))),
                    other => other,
                };
                eprintln!("agpu-editor: libraries: {} finished in {seconds:.2} s: {}", job.command, if result.is_ok() { "ok" } else { "failed" });
                let before = self.libraries.listed_plugins.clone();
                self.libraries.refresh(&self.project.root);
                self.libraries.finished += 1;
                self.library_done(&name, result);
                if before != self.libraries.listed_plugins {
                    self.rescan_plugins();
                }
            }
        }
        let events = self.libraries.watch.as_ref().map(CodeWatch::poll).unwrap_or_default();
        for event in events {
            match event {
                WatchEvent::CodeChanged => self.log(EDITOR, "info", "libraries: game code of a library changed, recompiling".into()),
                WatchEvent::Resolved(errors) => {
                    let before = self.libraries.listed_plugins.clone();
                    self.libraries.refresh(&self.project.root);
                    // agpu.json edited by hand or by an agent: the same as an operation from the panel
                    if before != self.libraries.listed_plugins && self.libraries.job.is_none() {
                        self.rescan_plugins();
                    }
                    match errors.is_empty() {
                        true => self.log(EDITOR, "info", "libraries: agpu.json changed, resolved again".into()),
                        false => self.log(EDITOR, "error", format!("libraries: agpu.json changed and does not resolve:\n{}", errors.join("\n"))),
                    }
                }
            }
        }
    }

    pub(crate) fn libraries_tree(&self) -> Value {
        let libraries = &self.libraries;
        let count = match libraries.listing.rows.len() {
            0 => "no libraries".to_string(),
            1 => "1 library".to_string(),
            n => format!("{n} libraries"),
        };
        let mut children = vec![json!({ "t": "field", "id": "spec", "label": "Add", "value": libraries.draft, "placeholder": "a library's name, or path:../my-library" }), json!({ "t": "row", "gap": 6, "children": [
            { "t": "button", "id": "add", "text": "Add" },
            { "t": "button", "id": "new", "text": "New library", "style": "ghost" },
            { "t": "button", "id": "open-home", "text": "Open folder", "style": "ghost" },
            { "t": "spacer" },
            { "t": "text", "text": count, "style": "dim" }
        ] })];
        if let Some((command, progress, seconds)) = libraries.busy() {
            children.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "badge", "text": "working", "color": "yellow" },
                { "t": "text", "text": format!("{command}   {progress}   {seconds:.0} s") },
                { "t": "spacer" },
                { "t": "button", "id": "cancel", "text": "Cancel", "style": "danger" }
            ] }));
        }
        if let Some((level, text)) = &libraries.message {
            for line in text.lines() {
                children.push(json!({ "t": "value", "label": if level == "error" { "Error" } else { "Done" }, "text": line, "style": if level == "error" { "warn" } else { "dim" } }));
            }
        }
        for error in &libraries.listing.errors {
            children.push(json!({ "t": "value", "label": "Error", "text": error, "style": "warn" }));
        }
        for row in &libraries.listing.rows {
            let (l, c) = (&row.library, &row.contributions);
            let value = |label: &str, text: String| json!({ "t": "value", "label": label, "text": text });
            let mut rows = vec![value("Source", l.spec.to_string())];
            if let Some(rev) = &l.rev {
                rows.push(value("Revision", rev.clone()));
            }
            rows.push(value("Folder", l.dir.display().to_string()));
            for hidden in &l.hides {
                rows.push(json!({ "t": "value", "label": "Hides", "text": hidden.display().to_string(), "style": "dim" }));
            }
            // what its hosts are doing: packages being installed, a build, an error
            for host in self.hosts.iter().filter(|h| h.name.split_once(':').is_some_and(|(_, of)| of == l.name || of.starts_with(&format!("{}/", l.name)))) {
                let text = match &host.status {
                    crate::ext::HostStatus::Running => continue,
                    crate::ext::HostStatus::Starting => "setting up".to_string(),
                    crate::ext::HostStatus::Restarting => "starting again".to_string(),
                    crate::ext::HostStatus::Disabled(why) => why.clone(),
                };
                rows.push(json!({ "t": "value", "label": host.name, "text": text, "style": "warn" }));
            }
            if !l.description.is_empty() {
                rows.push(value("About", l.description.clone()));
            }
            if !l.license.is_empty() {
                rows.push(value("Licence", l.license.clone()));
            }
            rows.push(value("Required by", l.required_by.join(", ")));
            if !l.uses.is_empty() {
                rows.push(value("Uses", l.uses.join(", ")));
            }
            let list = |label: &str, items: Vec<String>, rows: &mut Vec<Value>| {
                if !items.is_empty() {
                    rows.push(json!({ "t": "value", "label": label, "text": items.join(", "), "badge": items.len().to_string() }));
                }
            };
            list("Components", c.components.clone(), &mut rows);
            list("Plugins", c.plugins.iter().map(|p| format!("{} ({})", p.id, p.eco)).collect(), &mut rows);
            list("Asset sources", c.plugins.iter().flat_map(|p| p.sources.clone()).collect(), &mut rows);
            list("Importers", c.plugins.iter().flat_map(|p| p.importers.clone()).collect(), &mut rows);
            if c.assets > 0 {
                rows.push(value("Assets", format!("{} file(s) in Assets/", c.assets)));
            }
            let place = if !l.place.is_empty() { l.place.as_str() } else if l.is_path() { "path" } else { "git" };
            let mut header = vec![json!({ "t": "badge", "text": place, "color": if place == "this project" { "green" } else { "blue" } })];
            if l.always_on {
                header.push(json!({ "t": "badge", "text": "always on", "color": "purple" }));
            }
            if l.editor_override.is_some() {
                header.push(json!({ "t": "badge", "text": "editor from this project", "color": "green" }));
            }
            if !l.direct && !l.always_on {
                header.push(json!({ "t": "badge", "text": "through another library", "color": "gray" }));
            }
            if l.rev.is_some() {
                header.push(json!({ "t": "button", "id": format!("update.{}", l.name), "text": "Update", "style": "ghost" }));
            }
            if l.direct {
                header.push(json!({ "t": "button", "id": format!("remove.{}", l.name), "text": "Remove", "style": "ghost" }));
            }
            let title = if l.version.is_empty() { l.name.clone() } else { format!("{}  {}", l.name, l.version) };
            children.push(json!({ "t": "section", "id": format!("library.{}", l.name), "title": title, "header": header, "children": rows }));
        }
        // a whole tool of the project's own Editor/ can become a library
        for (name, _, _) in agpu_project::units(&self.project.root.join("Editor")) {
            children.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "text", "text": name }, { "t": "badge", "text": "in Editor/", "color": "green" }, { "t": "spacer" },
                { "t": "button", "id": format!("move.{name}"), "text": "Make it a library", "style": "ghost" }
            ] }));
        }
        let shelf = agpu_project::Shelf::of_user();
        let mut available = Vec::new();
        for name in shelf.names() {
            let on = libraries.listing.rows.iter().any(|r| r.library.name == name && r.library.direct);
            let always = shelf.always_on.contains(&name);
            let Some((place, _)) = shelf.find(&name).into_iter().next() else { continue };
            available.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "toggle", "id": format!("on.{name}"), "text": name, "value": on },
                { "t": "spacer" },
                { "t": "text", "text": place, "style": "dim" },
                { "t": "button", "id": format!("always.{name}"), "text": if always { "Always on" } else { "Make always on" }, "style": "ghost" }
            ] }));
        }
        if !available.is_empty() {
            children.push(json!({ "t": "section", "id": "shelf", "title": "On this computer", "children": available }));
        }
        json!({ "t": "scroll", "children": [{ "t": "column", "gap": 6, "children": children }] })
    }

    pub(crate) fn libraries_event(&mut self, id: &str, kind: &str, value: Value) {
        match (id, kind) {
            ("spec", "submit") | ("add", _) => {
                let spec = if id == "spec" { value.as_str().unwrap_or("").trim().to_string() } else { self.libraries.draft.trim().to_string() };
                if !spec.is_empty() {
                    self.run_command(&format!("library.add {spec}"));
                    if self.libraries.job.is_some() {
                        self.libraries.draft.clear();
                    }
                }
            }
            ("spec", _) => self.libraries.draft = value.as_str().unwrap_or("").to_string(),
            ("cancel", _) => self.run_command("library.cancel"),
            ("new", _) => {
                let name = self.libraries.draft.trim().to_string();
                if name.is_empty() {
                    self.libraries.message = Some(("info".into(), "Type the new library's name above, then press New library.".into()));
                } else {
                    self.run_command(&format!("library.new {name}"));
                    self.libraries.draft.clear();
                }
            }
            ("open-home", _) => {
                if let Ok(home) = agpu_project::shelf::create_home() {
                    let _ = std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(home.join("libraries")).spawn();
                }
            }
            ("update", _) => self.run_command("library.update"),
            ("resolve", _) => self.run_command("library.resolve"),
            (other, _) => {
                if let Some(name) = other.strip_prefix("on.") {
                    self.run_command(&format!("library.{} {name}", if value.as_bool() == Some(true) { "add" } else { "remove" }));
                } else if let Some(name) = other.strip_prefix("always.") {
                    let on = agpu_project::Shelf::of_user().always_on.iter().any(|n| n == name);
                    self.run_command(&format!("library.always {name} {}", if on { "off" } else { "on" }));
                } else if let Some(name) = other.strip_prefix("move.") {
                    self.run_command(&format!("library.move {name}"));
                } else if let Some(name) = other.strip_prefix("remove.") {
                    self.run_command(&format!("library.remove {name}"));
                } else if let Some(name) = other.strip_prefix("update.") {
                    self.run_command(&format!("library.update {name}"));
                }
            }
        }
    }
}

/// The old bus, handed to a thread only to be dropped there (its Drop shuts the hosts down and waits for them).
struct SendBox(Box<dyn crate::ext::Extensions>);
// SAFETY: the box is not used again on the thread that made it; the hub inside is `Arc`-shared and thread-safe, and
// dropping it is all the other thread does
unsafe impl Send for SendBox {}
