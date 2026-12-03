//! Where libraries live on this machine, and which copy of a name wins. `~/.agpu` (or `AGPU_HOME`) is the user's:
//! `libraries/` (drop a folder in), `settings.json` (`libraryFolders`, `alwaysOn`), `cache/`.

use crate::file::{FILE_NAME, is_slug};
use crate::json::Json;
use crate::resolve::expand_path;
use std::path::{Path, PathBuf};

/// `AGPU_HOME`, else `~/.agpu`.
pub fn home() -> PathBuf {
    match std::env::var_os("AGPU_HOME").filter(|d| !d.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        // (Windows has no HOME unless a shell set one: the profile folder)
        None => PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default()).join(".agpu"),
    }
}

/// Makes `~/.agpu/libraries`. The editor does it when a person starts it.
pub fn create_home() -> std::io::Result<PathBuf> {
    let home = home();
    std::fs::create_dir_all(home.join("libraries"))?;
    Ok(home)
}

/// `AGPU_SHIPPED_LIBRARIES`, else `libraries/` of the source tree this was built from.
pub fn shipped() -> PathBuf {
    match std::env::var_os("AGPU_SHIPPED_LIBRARIES").filter(|d| !d.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => {
            let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../libraries");
            dir.canonicalize().map(crate::plain_path).unwrap_or(dir)
        }
    }
}

/// The machine's libraries: the folders that are searched, nearest first, and the tools that are always on.
#[derive(Debug, Clone, Default)]
pub struct Shelf {
    /// What to call it (`your libraries`, `shipped`, a folder), and the folder.
    pub roots: Vec<(String, PathBuf)>,
    /// `alwaysOn` of settings.json: their editor half loads in every project.
    pub always_on: Vec<String>,
    /// settings.json could not be read.
    pub problems: Vec<String>,
}

impl Shelf {
    /// This machine's.
    pub fn of_user() -> Shelf {
        Shelf::of(&home(), &shipped())
    }

    pub fn of(home: &Path, shipped: &Path) -> Shelf {
        let mut shelf = Shelf::default();
        let path = home.join("settings.json");
        let doc = match std::fs::read_to_string(&path) {
            Ok(text) => Json::parse(&text).unwrap_or_else(|e| {
                shelf.problems.push(format!("{}: {e}", path.display()));
                Json::Obj(Vec::new())
            }),
            Err(_) => Json::Obj(Vec::new()),
        };
        let list = |key: &str| -> Vec<String> { doc.get(key).and_then(Json::as_array).unwrap_or(&[]).iter().filter_map(|v| v.as_str().map(str::to_string)).collect() };
        for folder in list("libraryFolders") {
            shelf.roots.push((folder.clone(), expand_path(&folder, home)));
        }
        shelf.roots.push(("your libraries".into(), home.join("libraries")));
        shelf.roots.push(("shipped".into(), shipped.to_path_buf()));
        shelf.always_on = list("alwaysOn");
        shelf
    }

    /// Every copy of a library, the one that wins first: (where, folder).
    pub fn find(&self, name: &str) -> Vec<(String, PathBuf)> {
        let here = |(place, root): &(String, PathBuf)| Some((place.clone(), root.join(name))).filter(|(_, dir)| dir.join(FILE_NAME).is_file());
        self.roots.iter().filter_map(here).collect()
    }

    /// The names of all libraries on the shelf, sorted.
    pub fn names(&self) -> Vec<String> {
        let mut out: Vec<String> = self.roots.iter().flat_map(|(_, root)| folders(root)).filter(|d| d.join(FILE_NAME).is_file()).map(|d| name_of(&d)).filter(|n| is_slug(n)).collect();
        out.sort();
        out.dedup();
        out
    }
}

/// Where what is built and installed for a part lives: one folder per `Editor/` folder, `~/.agpu/cache/parts/<owner>-<hash>`.
pub fn part_cache(part: &Path) -> PathBuf {
    let editor = part.parent().unwrap_or(part);
    let mut hash = crate::hash::Sha256::default();
    hash.update(editor.to_string_lossy().as_bytes());
    let owner = editor.ancestors().map(name_of).find(|n| !n.is_empty() && n != "Editor").unwrap_or_default();
    home().join("cache/parts").join(format!("{owner}-{}", &hash.hex()[..10]))
}

/// Turns a tool of the machine always on, or off again: `alwaysOn` of settings.json, everything else in it kept.
pub fn set_always_on(name: &str, on: bool) -> Result<(), String> {
    let path = create_home().map_err(|e| e.to_string())?.join("settings.json");
    let mut doc = match std::fs::read_to_string(&path) {
        Ok(text) => Json::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?,
        Err(_) => Json::Obj(Vec::new()),
    };
    let mut list: Vec<String> = doc.get("alwaysOn").and_then(Json::as_array).unwrap_or(&[]).iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
    list.retain(|n| n != name);
    if on {
        list.push(name.to_string());
    }
    doc.set("alwaysOn", Json::Arr(list.iter().map(crate::json::str).collect()));
    std::fs::write(&path, doc.pretty()).map_err(|e| format!("{}: {e}", path.display()))
}

/// Makes `~/.agpu/libraries/<name>`: an agpu.json and one Python part with a panel.
pub fn create_library(name: &str) -> Result<PathBuf, String> {
    if !is_slug(name) {
        return Err(format!("`{name}`: a library's name is lowercase letters, digits, `.`, `_`, `-`"));
    }
    let dir = create_home().map_err(|e| e.to_string())?.join("libraries").join(name);
    if dir.exists() {
        return Err(format!("{} is already there", dir.display()));
    }
    let title: String = name.split(['-', '_', '.']).map(|w| w[..1.min(w.len())].to_uppercase() + w.get(1..).unwrap_or("")).collect::<Vec<_>>().join(" ");
    let write = |rel: &str, text: String| -> Result<(), String> {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).and_then(|_| std::fs::write(&path, text)).map_err(|e| format!("{}: {e}", path.display()))
    };
    write(FILE_NAME, format!("{{\n  \"name\": \"{name}\",\n  \"version\": \"0.1.0\",\n  \"description\": \"\",\n  \"libraries\": []\n}}\n"))?;
    write("Editor/panel/plugin.json", format!("{{ \"id\": \"panel\", \"host\": \"python\", \"name\": \"{title}\", \"version\": \"0.1.0\", \"entry\": \"main.py\",\n  \"capabilities\": [\"scene.read\", \"scene.write\"],\n  \"views\": [{{ \"id\": \"main\", \"title\": \"{title}\", \"dock\": \"right\" }}] }}\n"))?;
    write("Editor/panel/main.py", format!("import agpu\nfrom agpu import ui\n\nplugin = agpu.plugin()\n\n\n@plugin.view(\"main\")\ndef main():\n    with ui.column(gap=8) as root:\n        ui.text(\"{title}\", style=\"title\")\n    return root\n"))?;
    Ok(dir)
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)?.flatten() {
        let (path, target) = (entry.path(), to.join(entry.file_name()));
        if path.is_dir() {
            copy_all(&path, &target)?;
        } else {
            std::fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

/// A whole tool of a project's `Editor/` becomes a library of the machine: copied to `~/.agpu/libraries/<name>`, then
/// taken out of the project (it would win over the library otherwise).
pub fn move_to_library(project: &Path, name: &str) -> Result<PathBuf, String> {
    let (_, from, library) = units(&project.join("Editor")).into_iter().find(|(n, ..)| n == name).ok_or_else(|| format!("the project's Editor/ has no whole tool `{name}`"))?;
    let to = create_home().map_err(|e| e.to_string())?.join("libraries").join(name);
    if to.exists() {
        return Err(format!("{} is already there", to.display()));
    }
    let io = |e: std::io::Error| format!("{}: {e}", to.display());
    let made = if library {
        copy_all(&from, &to)
    } else {
        copy_all(&from, &to.join("Editor")).and_then(|_| std::fs::write(to.join(FILE_NAME), format!("{{\n  \"name\": \"{name}\",\n  \"version\": \"0.1.0\",\n  \"libraries\": []\n}}\n")))
    };
    if let Err(e) = made {
        let _ = std::fs::remove_dir_all(&to);
        return Err(io(e));
    }
    std::fs::remove_dir_all(&from).map_err(|e| format!("{}: {e}", from.display()))?;
    Ok(to)
}

pub(crate) fn name_of(dir: &Path) -> String {
    dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

pub(crate) fn folders(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir() && !name_of(p).starts_with('.')).collect();
    out.sort();
    out
}

/// One part of an `Editor/` folder: a folder with a `plugin.json`, and the host that runs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Part {
    pub dir: PathBuf,
    pub host: String,
}

/// `None`: no plugin.json. `Some(None)`: one that names no host (or can't be read).
fn host_of(dir: &Path) -> Option<Option<String>> {
    let text = std::fs::read_to_string(dir.join("plugin.json")).ok()?;
    Some(Json::parse(&text).ok().and_then(|doc| doc.get("host").and_then(Json::as_str).map(str::to_string)))
}

/// The parts of one `Editor/` folder: `<part>/plugin.json` with a `"host"` (one without is run by host "", which says so).
pub fn parts(editor: &Path) -> Vec<Part> {
    let mut out = Vec::new();
    for dir in folders(editor) {
        match host_of(&dir) {
            Some(host) => out.push(Part { host: host.unwrap_or_default(), dir }),
            None => {}
        }
    }
    out
}

/// A folder of parts (each says its host) that is no part itself: a whole tool.
pub fn is_unit(dir: &Path) -> bool {
    !dir.join("plugin.json").is_file() && folders(dir).iter().any(|sub| matches!(host_of(sub), Some(Some(_))))
}

/// The whole tools inside a project's `Editor/`: (name, folder, is it a library with an agpu.json).
pub fn units(editor: &Path) -> Vec<(String, PathBuf, bool)> {
    let mut out = Vec::new();
    for dir in folders(editor) {
        let library = dir.join(FILE_NAME).is_file();
        if host_of(&dir).is_none() && (library || is_unit(&dir)) {
            out.push((name_of(&dir), dir, library));
        }
    }
    out
}
