//! Libraries (docs/libraries-and-asset-sources.md, section 1; the work is `crates/agpu-project`): what the open
//! project's `agpu.json` resolves to, the Libraries panel, and the commands
//!
//!   library.add <path:folder | git:url[#tag|branch|commit]>      library.remove <name>
//!   library.update [name]      library.list      library.resolve
//!
//! (the palette, `--script`, a plugin's `commands.run`; the same operations as the `agpu` command line).
//! The project is resolved when it opens (`project::open`): a library that does not resolve is that page's error.
//! While the project is open a watcher follows the game code of its `path:` libraries, so an edit there hot-reloads
//! like an edit under the project's own `Code/`. Editor plugins of a library added later load when the project is
//! opened again (the bus reads the plugin folders once).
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
}

impl Libraries {
    /// Resolves the project's `agpu.json` (a project without one has no libraries). `git:` libraries come from the
    /// cache; one that is not there yet is fetched now. Any error is the text for the project's error page.
    pub fn open(root: &Path) -> Result<Libraries, String> {
        let resolution = agpu_project::resolve(root);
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
        Ok(Libraries { listing: ops::listing_of(&resolution), draft: String::new(), message: None, watch })
    }

    /// Resolves again (never fetches) and rebuilds what the panel shows.
    fn refresh(&mut self, root: &Path) {
        let options = Options { offline: true, ..Options::default() };
        self.listing = ops::list(root, &options);
        if self.watch.is_none() && !self.listing.rows.is_empty() {
            self.watch = Some(CodeWatch::start(root, &options, Duration::from_millis(250)));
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
        for row in &self.libraries.listing.rows {
            let name = &row.library.name;
            all.push(CommandInfo { id: format!("library.remove {name}"), title: format!("Libraries: Remove {name}") });
            if !row.library.is_path() {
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
        let writes = matches!(name, "library.add" | "library.remove" | "library.update");
        let result = if writes && self.state.read_only() {
            Err(format!("{name}: not done, the editor is read-only (--read-only): nothing on disk changes"))
        } else {
            let before: Vec<String> = self.libraries.listing.rows.iter().flat_map(|r| r.contributions.plugins.iter().map(|p| p.id.clone())).collect();
            let result = agpu_project::run_command(&self.project.root, name, &args, &Options::default());
            self.libraries.refresh(&self.project.root);
            let after: Vec<String> = self.libraries.listing.rows.iter().flat_map(|r| r.contributions.plugins.iter().map(|p| p.id.clone())).collect();
            result.map(|text| if before == after { text } else { format!("{text}\nthe set of editor plugins changed: open the project again (project.open) to load it") })
        };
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
        true
    }

    /// Once per frame: what the code watcher did.
    pub(crate) fn poll_libraries(&mut self) {
        let events = self.libraries.watch.as_ref().map(CodeWatch::poll).unwrap_or_default();
        for event in events {
            match event {
                WatchEvent::CodeChanged => self.log(EDITOR, "info", "libraries: game code of a library changed, recompiling".into()),
                WatchEvent::Resolved(errors) => {
                    self.libraries.refresh(&self.project.root);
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
        let mut children = vec![json!({ "t": "field", "id": "spec", "label": "Add", "value": libraries.draft, "placeholder": "path:../my-library  or  git:https://host/repo.git#v1.0" }), json!({ "t": "row", "gap": 6, "children": [
            { "t": "button", "id": "add", "text": "Add library" },
            { "t": "button", "id": "update", "text": "Update all", "style": "ghost" },
            { "t": "button", "id": "resolve", "text": "Resolve", "style": "ghost" },
            { "t": "spacer" },
            { "t": "text", "text": count, "style": "dim" }
        ] })];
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
            let mut header = vec![json!({ "t": "badge", "text": if l.is_path() { "path" } else { "git" }, "color": if l.is_path() { "blue" } else { "purple" } })];
            if !l.direct {
                header.push(json!({ "t": "badge", "text": "through another library", "color": "gray" }));
            }
            if !l.is_path() {
                header.push(json!({ "t": "button", "id": format!("update.{}", l.name), "text": "Update", "style": "ghost" }));
            }
            if l.direct {
                header.push(json!({ "t": "button", "id": format!("remove.{}", l.name), "text": "Remove", "style": "ghost" }));
            }
            let title = if l.version.is_empty() { l.name.clone() } else { format!("{}  {}", l.name, l.version) };
            children.push(json!({ "t": "section", "id": format!("library.{}", l.name), "title": title, "header": header, "children": rows }));
        }
        if libraries.listing.rows.is_empty() && libraries.listing.errors.is_empty() {
            children.push(json!({ "t": "text", "style": "dim", "text": "A library is a folder with an agpu.json, game code in Code/, editor plugins in Editor/ and assets in Assets/. Add one by its folder (path:) or its git repository (git:)." }));
        }
        json!({ "t": "scroll", "children": [{ "t": "column", "gap": 6, "children": children }] })
    }

    pub(crate) fn libraries_event(&mut self, id: &str, kind: &str, value: Value) {
        match (id, kind) {
            ("spec", "submit") | ("add", _) => {
                let spec = if id == "spec" { value.as_str().unwrap_or("").trim().to_string() } else { self.libraries.draft.trim().to_string() };
                if !spec.is_empty() {
                    self.run_command(&format!("library.add {spec}"));
                    if self.libraries.message.as_ref().is_some_and(|(level, _)| level == "info") {
                        self.libraries.draft.clear();
                    }
                }
            }
            ("spec", _) => self.libraries.draft = value.as_str().unwrap_or("").to_string(),
            ("update", _) => self.run_command("library.update"),
            ("resolve", _) => self.run_command("library.resolve"),
            (other, _) => {
                if let Some(name) = other.strip_prefix("remove.") {
                    self.run_command(&format!("library.remove {name}"));
                } else if let Some(name) = other.strip_prefix("update.") {
                    self.run_command(&format!("library.update {name}"));
                }
            }
        }
    }
}
