//! The operations on a project's libraries: what the `agpu` command line, the editor's palette commands
//! (`library.add`, `library.remove`, `library.update`, `library.list`) and its Libraries panel all call.

use crate::file::{ProjectFile, Spec};
use crate::json::Json;
use crate::resolve::{Library, Options, Resolution, Update, expand_path, fetch, read_library, resolve_with};
use std::path::{Path, PathBuf};

/// One editor plugin a library brings.
#[derive(Debug, Clone, Default)]
pub struct PluginSummary {
    /// The id on the bus: `<library>/<plugin.json id>`.
    pub id: String,
    pub eco: String,
    pub name: String,
    pub dir: PathBuf,
    pub views: Vec<String>,
    pub commands: Vec<String>,
    pub services: Vec<String>,
    /// `assetSources[].kind`.
    pub sources: Vec<String>,
    /// `importers[].formats`, flattened.
    pub importers: Vec<String>,
}

/// What a library brings into a project.
#[derive(Debug, Clone, Default)]
pub struct Contributions {
    /// Component types declared in `Code/` (`class X : ...Component`).
    pub components: Vec<String>,
    pub plugins: Vec<PluginSummary>,
    /// Number of files under `Assets/`.
    pub assets: usize,
}

/// The names of the component classes a GPU# source declares: `class Name : <base ending in Component>`.
pub fn component_names(source: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = source;
    while let Some(at) = rest.find("class ") {
        let before_ok = rest[..at].chars().next_back().is_none_or(|c| !c.is_alphanumeric() && c != '_');
        rest = &rest[at + 6..];
        if !before_ok {
            continue;
        }
        let name: String = rest.trim_start().chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        let after = rest.trim_start()[name.len()..].trim_start();
        let Some(bases) = after.strip_prefix(':') else { continue };
        let first: String = bases.trim_start().chars().take_while(|c| c.is_alphanumeric() || matches!(c, '_' | '.')).collect();
        if !name.is_empty() && first.ends_with("Component") {
            out.push(name);
        }
    }
    out
}

pub fn contributions(library: &Library) -> Contributions {
    let mut out = Contributions::default();
    if let Some(code) = library.code_dir() {
        for rel in crate::hash::files(&code) {
            if rel.ends_with(".gs") || rel.ends_with(".gsx") {
                out.components.extend(component_names(&std::fs::read_to_string(code.join(&rel)).unwrap_or_default()));
            }
        }
        out.components.sort();
    }
    if let Some(editor) = library.editor_dir() {
        {
            for crate::shelf::Part { dir, host } in crate::shelf::parts(&editor) {
                let Ok(text) = std::fs::read_to_string(dir.join("plugin.json")) else { continue };
                let Ok(doc) = Json::parse(&text) else { continue };
                let Some(id) = doc.get("id").and_then(Json::as_str) else { continue };
                let list = |key: &str, member: &str| -> Vec<String> {
                    let items = doc.get(key).and_then(Json::as_array).unwrap_or(&[]);
                    items.iter().filter_map(|i| i.get(member).and_then(Json::as_str).map(str::to_string)).collect()
                };
                let importers = doc.get("importers").and_then(Json::as_array).unwrap_or(&[]);
                let formats = importers.iter().flat_map(|i| i.get("formats").and_then(Json::as_array).unwrap_or(&[]).iter().filter_map(|f| f.as_str().map(str::to_string)));
                out.plugins.push(PluginSummary {
                    id: format!("{}/{id}", library.name),
                    eco: host,
                    name: doc.get("name").and_then(Json::as_str).unwrap_or(id).to_string(),
                    views: list("views", "id"),
                    commands: list("commands", "id"),
                    services: list("provides", "service"),
                    sources: list("assetSources", "kind"),
                    importers: formats.collect(),
                    dir,
                });
            }
        }
    }
    if let Some(assets) = library.assets_dir() {
        out.assets = crate::hash::files(&assets).len();
    }
    out
}

/// One row of the Libraries panel and of `agpu library list`.
#[derive(Debug, Clone)]
pub struct Row {
    pub library: Library,
    pub contributions: Contributions,
}

/// Everything the Libraries panel shows: a row per resolved library, and the errors.
#[derive(Debug, Clone, Default)]
pub struct Listing {
    pub project_name: String,
    pub rows: Vec<Row>,
    pub errors: Vec<String>,
}

pub fn listing_of(resolution: &Resolution) -> Listing {
    let rows = resolution.libraries.iter().map(|l| Row { library: l.clone(), contributions: contributions(l) }).collect();
    Listing { project_name: resolution.project_name.clone(), rows, errors: resolution.errors.iter().cloned().chain(resolution.missing.iter().map(|(_, text)| text.clone())).collect() }
}

/// Resolves and lists. Fetches nothing when `options.offline`.
pub fn list(project: &Path, options: &Options) -> Listing {
    listing_of(&resolve_with(project, options))
}

/// Adds a library to the project's `agpu.json` and resolves. `spec`: `path:<folder>` (relative to the project
/// folder, absolute or `~/`) or `git:<url>[#<rev>]`; the library's name is read from its own `agpu.json`.
/// On a failed resolve the project's file is put back as it was.
pub fn add(project: &Path, spec: &str, options: &Options) -> Result<(String, Resolution), String> {
    // a bare name is a library of this machine
    let parsed = if crate::file::is_slug(spec.trim()) { Spec::Named } else { Spec::parse(spec)? };
    let mut file = ProjectFile::load(project)?;
    let before = file.exists.then(|| std::fs::read_to_string(file.path()).unwrap_or_default());
    let name = match &parsed {
        Spec::Named => spec.trim().to_string(),
        Spec::Path(path) => read_library(&expand_path(path, project), None)?.name().unwrap().to_string(),
        Spec::Git { url, rev } if !options.offline => fetch(url, rev.as_deref(), None, &options.cache_dir, None)?.file.name().unwrap().to_string(),
        Spec::Git { .. } => return Err("adding a `git:` library needs git: this run is offline".into()),
    };
    if let Some(old) = file.library(&name).filter(|old| *old != parsed.to_string()) {
        return Err(format!("the project already uses `{name}` from `{old}`: remove it first, or edit agpu.json"));
    }
    if !file.exists && file.name().is_none() {
        file.set_string("name", &file.display_name().to_lowercase().replace(' ', "-"));
    }
    file.set_library(&name, &parsed);
    file.save()?;
    let resolution = resolve_with(project, options);
    let gone = resolution.missing.iter().find(|(n, _)| *n == name).map(|(_, text)| text.clone());
    if !resolution.ok() || gone.is_some() {
        match before {
            Some(text) => drop(std::fs::write(file.path(), text)),
            None => drop(std::fs::remove_file(file.path())),
        }
        let errors = resolution.errors.iter().cloned().chain(gone).collect::<Vec<_>>().join("\n");
        resolve_with(project, &Options { offline: true, ..options.clone() });
        return Err(format!("`{name}` was not added:\n{errors}"));
    }
    Ok((name, resolution))
}

/// Removes a library from the project's `agpu.json` and resolves (its lock entry and whatever only it needed go too).
pub fn remove(project: &Path, name: &str, options: &Options) -> Result<Resolution, String> {
    let mut file = ProjectFile::load(project)?;
    if !file.remove_library(name) {
        let known: Vec<String> = file.libraries().into_iter().map(|(n, _)| n).collect();
        return Err(format!("the project's agpu.json has no library `{name}` (it has: {})", if known.is_empty() { "none".into() } else { known.join(", ") }));
    }
    file.save()?;
    Ok(resolve_with(project, options))
}

/// Looks up `git:` revisions again (all, or one library) and pins what is found. `path:` libraries need no update.
pub fn update(project: &Path, name: Option<&str>, options: &Options) -> Result<(Vec<String>, Resolution), String> {
    let before = resolve_with(project, &Options { offline: true, write: false, ..options.clone() });
    if let Some(name) = name {
        if ProjectFile::load(project)?.library(name).is_none() && before.library(name).is_none() {
            return Err(format!("the project has no library `{name}`"));
        }
    }
    let update = name.map(|n| Update::Only(n.to_string())).unwrap_or(Update::All);
    let after = resolve_with(project, &Options { update, ..options.clone() });
    let mut changes = Vec::new();
    for library in &after.libraries {
        let old = before.library(&library.name).and_then(|l| l.rev.clone());
        if let (Some(new), true) = (&library.rev, old != library.rev) {
            changes.push(format!("{}: {} -> {}", library.name, old.as_deref().map(short).unwrap_or("(not pinned)"), short(new)));
        }
    }
    Ok((changes, after))
}

pub fn short(rev: &str) -> &str {
    &rev[..rev.len().min(10)]
}

/// The listing as text: one block per library, errors last.
pub fn format_listing(listing: &Listing) -> String {
    let mut out = String::new();
    if listing.rows.is_empty() && listing.errors.is_empty() {
        out.push_str("no libraries\n");
    }
    for row in &listing.rows {
        let (l, c) = (&row.library, &row.contributions);
        let version = if l.version.is_empty() { String::new() } else { format!(" {}", l.version) };
        let rev = l.rev.as_deref().map(|r| format!(" @ {}", short(r))).unwrap_or_default();
        out.push_str(&format!("{}{version}  {}{rev}\n", l.name, l.spec));
        out.push_str(&format!("  folder: {}\n", l.dir.display()));
        if !l.place.is_empty() {
            let hides: Vec<String> = l.hides.iter().map(|d| d.display().to_string()).collect();
            out.push_str(&format!("  from: {}{}\n", l.place, if hides.is_empty() { String::new() } else { format!(" (hides {})", hides.join(", ")) }));
        }
        out.push_str(&format!("  required by: {}\n", l.required_by.join(", ")));
        if !c.components.is_empty() {
            out.push_str(&format!("  components: {}\n", c.components.join(", ")));
        }
        if !c.plugins.is_empty() {
            let plugins: Vec<String> = c.plugins.iter().map(|p| format!("{} ({})", p.id, p.eco)).collect();
            out.push_str(&format!("  plugins: {}\n", plugins.join(", ")));
        }
        let sources: Vec<String> = c.plugins.iter().flat_map(|p| p.sources.clone()).collect();
        if !sources.is_empty() {
            out.push_str(&format!("  asset sources: {}\n", sources.join(", ")));
        }
        let importers: Vec<String> = c.plugins.iter().flat_map(|p| p.importers.clone()).collect();
        if !importers.is_empty() {
            out.push_str(&format!("  importers: {}\n", importers.join(", ")));
        }
        if c.assets > 0 {
            out.push_str(&format!("  assets: {} file(s)\n", c.assets));
        }
    }
    for error in &listing.errors {
        out.push_str(&format!("error: {error}\n"));
    }
    out
}

/// The listing as JSON (for agents and scripts).
pub fn listing_json(listing: &Listing) -> serde_json::Value {
    use serde_json::json;
    let rows: Vec<serde_json::Value> = listing
        .rows
        .iter()
        .map(|row| {
            let (l, c) = (&row.library, &row.contributions);
            let plugins: Vec<serde_json::Value> = c
                .plugins
                .iter()
                .map(|p| json!({ "id": p.id, "eco": p.eco, "name": p.name, "dir": p.dir, "views": p.views, "commands": p.commands, "services": p.services, "assetSources": p.sources, "importers": p.importers }))
                .collect();
            json!({
                "name": l.name, "version": l.version, "description": l.description, "license": l.license,
                "source": l.spec.to_string(), "rev": l.rev, "hash": l.hash, "dir": l.dir,
                "requiredBy": l.required_by, "direct": l.direct, "uses": l.uses,
                "components": c.components, "plugins": plugins, "assets": c.assets,
            })
        })
        .collect();
    json!({ "project": listing.project_name, "libraries": rows, "errors": listing.errors })
}

/// Runs one of the editor's library commands and returns what to show: `library.add <spec>`,
/// `library.remove <name>`, `library.update [name]`, `library.list`, `library.resolve`.
/// The palette, `--script` and `commands.run` all come here.
pub fn run_command(project: &Path, command: &str, args: &[&str], options: &Options) -> Result<String, String> {
    let tail = |resolution: &Resolution| match resolution.errors.is_empty() {
        true => String::new(),
        false => format!("\n{}", resolution.errors.iter().map(|e| format!("error: {e}")).collect::<Vec<_>>().join("\n")),
    };
    match (command, args) {
        ("library.add", [spec]) => {
            let (name, resolution) = add(project, spec, options)?;
            let library = resolution.library(&name).unwrap();
            let rev = library.rev.as_deref().map(|r| format!(" at {}", short(r))).unwrap_or_default();
            Ok(format!("added library `{name}`{rev} ({})", library.dir.display()))
        }
        ("library.remove", [name]) => {
            let resolution = remove(project, name, options)?;
            Ok(format!("removed library `{name}`; {} left{}", resolution.libraries.len(), tail(&resolution)))
        }
        ("library.update", [] | [_]) => {
            let (changes, resolution) = update(project, args.first().copied(), options)?;
            let what = if changes.is_empty() { "every library is at its newest revision".to_string() } else { changes.join("\n") };
            Ok(format!("{what}{}", tail(&resolution)))
        }
        ("library.new", [name]) => {
            let dir = crate::shelf::create_library(name)?;
            add(project, name, options)?;
            Ok(format!("made the library `{name}` ({})", dir.display()))
        }
        ("library.move", [name]) => {
            let dir = crate::shelf::move_to_library(project, name)?;
            if ProjectFile::load(project)?.library(name).is_none() {
                add(project, name, options)?;
            }
            Ok(format!("`{name}` is a library now ({})", dir.display()))
        }
        ("library.always", [name, on @ ("on" | "off")]) => {
            if *on == "on" && options.shelf.find(name).is_empty() {
                return Err(format!("there is no library `{name}` on this computer"));
            }
            crate::shelf::set_always_on(name, *on == "on")?;
            // the options were read before the change
            let resolution = resolve_with(project, &Options { shelf: crate::shelf::Shelf::of_user(), ..options.clone() });
            Ok(format!("`{name}` is {}{}", if *on == "on" { "always on" } else { "no longer always on" }, tail(&resolution)))
        }
        ("library.list", []) => Ok(format_listing(&list(project, options)).trim_end().to_string()),
        ("library.resolve", []) => {
            let resolution = resolve_with(project, options);
            let names: Vec<&str> = resolution.libraries.iter().map(|l| l.name.as_str()).collect();
            match resolution.ok() {
                true => Ok(format!("{} libraries resolved{}", names.len(), if names.is_empty() { String::new() } else { format!(": {}", names.join(", ")) })),
                false => Err(resolution.errors.join("\n")),
            }
        }
        ("library.add", _) => Err("usage: library.add <name | path:folder>".into()),
        ("library.remove", _) => Err("usage: library.remove <name>".into()),
        ("library.update", _) => Err("usage: library.update [name]".into()),
        ("library.new" | "library.move", _) => Err(format!("usage: {command} <name>")),
        ("library.always", _) => Err("usage: library.always <name> on|off".into()),
        ("library.list" | "library.resolve", _) => Err(format!("usage: {command}")),
        _ => Err(format!("no library command `{command}`")),
    }
}

/// The commands [`run_command`] knows, with titles for a palette.
pub const COMMANDS: &[(&str, &str)] = &[
    ("library.add", "Libraries: Add a library (a name, or path:<folder>)"),
    ("library.remove", "Libraries: Remove a library"),
    ("library.update", "Libraries: Update git libraries to their newest revision"),
    ("library.new", "Libraries: New library (a name)"),
    ("library.move", "Libraries: Make a tool of Editor/ a library (its name)"),
    ("library.always", "Libraries: Always on (a name, on or off)"),
    ("library.list", "Libraries: List"),
    ("library.resolve", "Libraries: Resolve again"),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_component_classes() {
        let source = "public sealed class Spinner : CpuComponent { }\n// subclass Foo : Bar\nclass Helper { }\npublic class Glow:Sandbox.GpuComponent{}\nclass Data : IThing {}";
        assert_eq!(component_names(source), ["Spinner", "Glow"]);
    }
}
