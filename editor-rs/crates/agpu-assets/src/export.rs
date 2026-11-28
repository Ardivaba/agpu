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
use std::collections::{BTreeMap, HashSet};
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct ExportFile {
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub size: u64,
    /// `root` (project.json, a start scene, a component source), `referenced`, `imported-with` (another file of an
    /// imported item that ships), `included` (an `export.include` pattern).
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
    let project = project.canonicalize().unwrap_or_else(|_| project.to_path_buf());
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
    set.files.sort_by(|a, b| a.path.cmp(&b.path));
    set.left_out.sort_by(|a, b| a.path.cmp(&b.path));

    // Licences of what ships, and imported files that should be there and are not.
    let shipped: HashSet<&str> = set.files.iter().map(|f| f.path.as_str()).collect();
    let mut credits: BTreeMap<(String, String), Attribution> = BTreeMap::new();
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
        let slot = credits.entry((entry.source.clone(), license.id.clone())).or_insert_with(|| Attribution { source: entry.source.clone(), license, items: Vec::new(), files: 0 });
        slot.items.push(entry.item.name.clone());
        slot.files += n;
    }
    set.attribution = credits.into_values().collect();
    Ok(set)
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
