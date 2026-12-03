//! The export set: exactly the files of a project a built game needs, and what is left out.
//!
//! It is the reference index (`index.rs`, owned by **assets**: the same one the asset browser shows as "Used by")
//! followed forward from the game's roots: `project.json`, the scene it starts in (every scene file when there is
//! no project.json), every GPU# source; through scenes to meshes, models, materials, textures, sounds, components,
//! look passes. An imported asset no scene uses is left out like any other unused file. What the index cannot see
//! (a path built at run time) is added with `"export": { "include": ["Data/", "*.csv"], "exclude": [...] }` in
//! `agpu.json`.

use crate::contract::{License, Result};
use crate::index::{self, Kind};
use crate::lock::Lock;
use crate::project_file;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct ExportFile {
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub size: u64,
    /// `root` (project.json, a start scene, a component source), `referenced`, `imported-with` (another file of an
    /// imported item that ships), `included` (an `export.include` pattern), `runtime: code` / `runtime: component ids`
    /// / `runtime: input bindings` (read by the runtime whether or not anything names it), `named by <file>` (a
    /// shipped file names it in a way the index does not follow).
    pub why: String,
    /// `<source id>:<item id>` when the file was imported.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LeftOut {
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub size: u64,
    /// `unused` (an asset nothing reaches), `not-game` (editor plugins, notes, lock files, ...), `excluded` (an
    /// `export.exclude` pattern).
    pub why: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

/// One line of the credits a game has to show: a licence of a source, and what of it ships.
#[derive(Debug, Clone, Serialize)]
pub struct Attribution {
    pub source: String,
    pub license: License,
    pub items: Vec<String>,
    pub files: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct ExportSet {
    pub files: Vec<ExportFile>,
    #[serde(rename = "leftOut")]
    pub left_out: Vec<LeftOut>,
    pub attribution: Vec<Attribution>,
    pub warnings: Vec<String>,
    pub bytes: u64,
    #[serde(rename = "leftOutBytes")]
    pub left_out_bytes: u64,
}

impl ExportSet {
    /// The credits as text, one block per source and licence.
    pub fn attribution_text(&self) -> String {
        let mut out = String::new();
        for a in &self.attribution {
            let l = &a.license;
            out.push_str(&format!("{} ({})", a.source, if l.id.is_empty() { "licence not stated" } else { &l.id }));
            if let Some(line) = &l.attribution {
                out.push_str(&format!(": {line}"));
            }
            if let Some(url) = &l.url {
                out.push_str(&format!("\n  {url}"));
            }
            out.push_str(&format!("\n  {} file{} of: {}\n", a.files, if a.files == 1 { "" } else { "s" }, a.items.join(", ")));
        }
        out
    }
}

/// `*` matches any run of characters; a pattern ending in `/` covers a folder; otherwise the whole path must match,
/// or, for a pattern without `/`, the file name.
pub fn matches(pattern: &str, path: &str) -> bool {
    fn glob(p: &[u8], s: &[u8]) -> bool {
        match p.split_first() {
            None => s.is_empty(),
            Some((b'*', rest)) => (0..=s.len()).any(|i| glob(rest, &s[i..])),
            Some((c, rest)) => s.first() == Some(c) && glob(rest, &s[1..]),
        }
    }
    if let Some(folder) = pattern.strip_suffix('/') {
        return path.starts_with(pattern) || glob(format!("{folder}/*").as_bytes(), path.as_bytes());
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    glob(pattern.as_bytes(), path.as_bytes()) || (!pattern.contains('/') && glob(pattern.as_bytes(), name.as_bytes()))
}

fn is_asset(kind: Kind) -> bool {
    matches!(kind, Kind::Scene | Kind::Component | Kind::Model | Kind::Mesh | Kind::Material | Kind::Texture | Kind::Sound | Kind::Shader | Kind::Font)
}

/// The export set of a project, from its files as they are now.
pub fn export_set(project: &Path) -> Result<ExportSet> {
    let project = project.canonicalize().map(crate::plain_path).unwrap_or_else(|_| project.to_path_buf());
    let index = index::build_once(&project, false);
    let lock = Lock::load(&project)?;
    let (include, exclude) = project_file::export_patterns(&project)?;
    let reached: HashSet<String> = index.reachable(&index.default_roots());
    let roots: HashSet<String> = index.default_roots().into_iter().collect();
    let owner_of = |rel: &str| lock.owner(rel).map(|e| format!("{}:{}", e.source, e.item.id));

    // An imported item ships whole: when one of its files is reached, the files produced with it go along.
    let mut with: HashSet<String> = HashSet::new();
    for entry in &lock.imports {
        if entry.files.iter().any(|f| reached.contains(&f.path)) {
            with.extend(entry.files.iter().map(|f| f.path.clone()));
        }
    }

    let mut set = ExportSet::default();
    for asset in index.assets.iter().filter(|a| !a.sub && !a.hidden && a.kind != Kind::Folder) {
        let rel = &asset.rel;
        let kind = asset.kind.word().to_string();
        let from = owner_of(rel);
        let excluded = exclude.iter().any(|p| matches(p, rel));
        let why = if excluded {
            None
        } else if roots.contains(rel) {
            Some("root")
        } else if reached.contains(rel) {
            Some("referenced")
        } else if with.contains(rel) {
            Some("imported-with")
        } else if include.iter().any(|p| matches(p, rel)) {
            Some("included")
        } else {
            None
        };
        match why {
            Some(why) => {
                set.bytes += asset.size;
                set.files.push(ExportFile { path: rel.clone(), kind, size: asset.size, why: why.into(), from });
            }
            None => {
                let why = if excluded { "excluded" } else if is_asset(asset.kind) || from.is_some() { "unused" } else { "not-game" };
                if excluded && reached.contains(rel) {
                    set.warnings.push(format!("{rel} is referenced but an export.exclude pattern leaves it out"));
                }
                set.left_out_bytes += asset.size;
                set.left_out.push(LeftOut { path: rel.clone(), kind, size: asset.size, why: why.into(), from });
            }
        }
    }
    add_runtime_files(&project, &mut set);
    set.files.sort_by(|a, b| a.path.cmp(&b.path));
    set.left_out.sort_by(|a, b| a.path.cmp(&b.path));
    set.bytes = set.files.iter().map(|f| f.size).sum();
    set.left_out_bytes = set.left_out.iter().map(|f| f.size).sum();

    // Licences of what ships, and imported files that should be there and are not.
    let shipped: HashSet<&str> = set.files.iter().map(|f| f.path.as_str()).collect();
    let mut credits: BTreeMap<(String, String, Option<bool>), Attribution> = BTreeMap::new();
    for entry in &lock.imports {
        let n = entry.files.iter().filter(|f| shipped.contains(f.path.as_str())).count();
        for f in entry.files.iter().filter(|f| !project.join(&f.path).is_file()) {
            set.warnings.push(format!("{} (imported from `{}`) is not in the project: run `asset restore` before exporting, in case a scene uses it", f.path, entry.source));
        }
        if n == 0 {
            continue;
        }
        let license = entry.license.clone().unwrap_or_default();
        if license.redistributable == Some(false) {
            set.warnings.push(format!("{} (from `{}`, licence {}) ships, and its source says it is not redistributable: check that the licence allows it inside a built game", entry.item.name, entry.source, if license.id.is_empty() { "not stated" } else { &license.id }));
        }
        let slot = credits.entry((entry.source.clone(), license.id.clone(), license.redistributable)).or_insert_with(|| Attribution { source: entry.source.clone(), license, items: Vec::new(), files: 0 });
        slot.items.push(entry.item.name.clone());
        slot.files += n;
    }
    set.attribution = credits.into_values().collect();
    Ok(set)
}

/// A project-relative path tidied by its parts; `None` when it is absolute, climbs out, or has a dot file / folder.
fn tidy(rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for part in rel.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => drop(parts.pop()?),
            p if p.starts_with('.') => return None,
            p => parts.push(p),
        }
    }
    (!parts.is_empty() && !Path::new(rel).is_absolute()).then(|| parts.join("/"))
}

/// What the RUNTIME reads whether or not the index sees a reference (found by **export** with real web exports):
/// - every input of the GPU# cache key (`src/components/comp_gsharp.c`): the `.gs` / `.gsx` / `.glsl` / `.css` files
///   of the components folder (`project.json` `sgpu.components`, a string or `{dir}`; default `Code`) and
///   `ProjectSettings/Input.config`: a shipped game finds its generated code by that hash;
/// - `<components folder>/component-ids.json` (the stable type ids);
/// - what shipped files name that the index does not follow: `#include "x"` of a `.glsl`, strings of a `.json` /
///   `.scene` / `.gltf` / `.sound` that resolve to project files (a scene's `.sgvg`, a pass's `data:file.bin`), the
///   external images and buffers of a `.glb`, a sound named under one extension that exists under another.
/// Files an `export.exclude` pattern removed stay out.
fn add_runtime_files(project: &Path, set: &mut ExportSet) {
    let mut shipped: HashSet<String> = set.files.iter().map(|f| f.path.clone()).collect();
    let mut queue: Vec<String> = set.files.iter().map(|f| f.path.clone()).collect();
    fn add(project: &Path, set: &mut ExportSet, shipped: &mut HashSet<String>, queue: &mut Vec<String>, rel: &str, why: &str) {
        let Some(rel) = tidy(rel) else { return };
        if shipped.contains(&rel) {
            return;
        }
        let Ok(meta) = std::fs::metadata(project.join(&rel)) else { return };
        if !meta.is_file() {
            return;
        }
        let was = set.left_out.iter().position(|f| f.path == rel);
        if was.is_some_and(|i| set.left_out[i].why == "excluded") {
            return;
        }
        let was = was.map(|i| set.left_out.remove(i));
        set.files.push(ExportFile { path: rel.clone(), kind: was.as_ref().map(|f| f.kind.clone()).unwrap_or_else(|| "other".into()), size: meta.len(), why: why.into(), from: was.and_then(|f| f.from) });
        shipped.insert(rel.clone());
        queue.push(rel);
    }

    // ---- what the runtime reads by itself
    let settings: Option<Value> = std::fs::read_to_string(project.join("project.json")).ok().and_then(|t| serde_json::from_str(&t).ok());
    let components = settings.as_ref().and_then(|p| p.get("sgpu")).and_then(|s| s.get("components"));
    let code = components.and_then(Value::as_str).or_else(|| components.and_then(|c| c.get("dir")).and_then(Value::as_str)).filter(|c| !c.is_empty()).unwrap_or("Code").to_string();
    if let Some(code) = tidy(&code) {
        fn walk(project: &Path, rel: &str, out: &mut Vec<String>) {
            let mut entries: Vec<_> = std::fs::read_dir(project.join(rel)).map(|rd| rd.flatten().collect()).unwrap_or_default();
            entries.sort_by_key(|e| e.file_name());
            for entry in entries {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    continue;
                }
                let child = format!("{rel}/{name}");
                if entry.path().is_dir() {
                    walk(project, &child, out);
                } else if ["gs", "gsx", "glsl", "css"].iter().any(|e| name.to_ascii_lowercase().ends_with(&format!(".{e}"))) {
                    out.push(child);
                }
            }
        }
        let mut inputs = Vec::new();
        walk(project, &code, &mut inputs);
        for rel in inputs {
            add(project, set, &mut shipped, &mut queue, &rel, "runtime: code");
        }
        add(project, set, &mut shipped, &mut queue, &format!("{code}/component-ids.json"), "runtime: component ids");
    }
    add(project, set, &mut shipped, &mut queue, "ProjectSettings/Input.config", "runtime: input bindings");

    // ---- what shipped files name
    fn strings(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) if s.len() <= 300 && !s.contains('\n') && (s.contains('.') || s.contains('/')) => out.push(s.strip_prefix("data:").unwrap_or(s).to_string()),
            Value::Array(a) => a.iter().for_each(|x| strings(x, out)),
            Value::Object(o) => o.values().for_each(|x| strings(x, out)),
            _ => {}
        }
    }
    let named = |rel: &str| -> Vec<String> {
        let full = project.join(rel);
        let lower = rel.to_ascii_lowercase();
        let mut out = Vec::new();
        if [".json", ".scene", ".gltf", ".sound"].iter().any(|e| lower.ends_with(e)) {
            if let Some(v) = std::fs::read_to_string(&full).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                strings(&v, &mut out);
            }
        } else if lower.ends_with(".glsl") {
            for line in std::fs::read_to_string(&full).unwrap_or_default().lines() {
                let Some(rest) = line.trim_start().strip_prefix('#').map(str::trim_start).and_then(|l| l.strip_prefix("include")) else { continue };
                let rest = rest.trim_start();
                if let Some(name) = rest.strip_prefix(['"', '<']).and_then(|r| r.split(['"', '>']).next()) {
                    out.push(name.to_string());
                }
            }
        } else if lower.ends_with(".glb") {
            // the JSON chunk of a binary glTF: magic, version, length, chunk length, chunk type, then the text
            use std::io::Read;
            if let Ok(mut f) = std::fs::File::open(&full) {
                let mut head = [0u8; 20];
                if f.read_exact(&mut head).is_ok() && &head[..4] == b"glTF" {
                    let n = u32::from_le_bytes([head[12], head[13], head[14], head[15]]) as u64;
                    let mut text = Vec::new();
                    if n < (64 << 20) && f.take(n).read_to_end(&mut text).is_ok() {
                        if let Ok(g) = serde_json::from_slice::<Value>(&text) {
                            for key in ["images", "buffers"] {
                                for x in g.get(key).and_then(Value::as_array).into_iter().flatten() {
                                    if let Some(uri) = x.get("uri").and_then(Value::as_str).filter(|u| !u.starts_with("data:")) {
                                        out.push(uri.replace("%20", " "));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        // a sound named under one extension is looked for under the others (src/audio/audio.c)
        const SOUNDS: [&str; 4] = ["wav", "mp3", "flac", "ogg"];
        for s in out.clone() {
            if let Some((stem, ext)) = s.rsplit_once('.') {
                if SOUNDS.contains(&ext.to_ascii_lowercase().as_str()) {
                    out.extend(SOUNDS.iter().map(|e| format!("{stem}.{e}")));
                }
            }
        }
        let base = rel.rsplit_once('/').map(|(b, _)| b).unwrap_or("");
        out.iter().filter(|s| !Path::new(s.as_str()).is_absolute() && !s.contains("://")).flat_map(|s| [if base.is_empty() { s.clone() } else { format!("{base}/{s}") }, s.clone()]).collect()
    };
    while let Some(rel) = queue.pop() {
        for to in named(&rel) {
            add(project, set, &mut shipped, &mut queue, &to, &format!("named by {rel}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::matches;

    #[test]
    fn patterns() {
        assert!(matches("Data/", "Data/a/b.csv"));
        assert!(!matches("Data/", "Other/Data.csv"));
        assert!(matches("*.csv", "Data/a/b.csv"));
        assert!(matches("Data/*.csv", "Data/a/b.csv"));
        assert!(matches("notes.txt", "x/notes.txt"));
        assert!(!matches("a/notes.txt", "x/notes.txt"));
        assert!(!matches("*.csv", "b.csvx"));
    }
}
