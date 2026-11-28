//! Projects: what a folder must be for the editor to open it, the list of recent projects, the examples that ship
//! in the repository, creating a new project from a template, and the commands (`project.*`, `scene.open`) that ask
//! the window's root (`welcome::Root`) to open, close or switch.
//!
//! A project is a folder with a `project.json` (the game: passes, scenes, settings) or, without one, a `scene.json`
//! (the runtime loads either: `sg_game_load`). Its scenes are `sgpu.scenes` of project.json (name -> file), or the
//! one file `sgpu.scene` names, or `scene.json`. CONTRACT.md, "Project", is the written rule.
//!
//! Nothing here touches the window: `request` queues what the root does at the start of its next frame, so a
//! command can come from the palette, a toolbar button, a `--script` or a plugin (`commands.run`) alike.
use crate::ext::CommandInfo;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Folders that are never part of a project's sources: caches, build output, installed packages. Skipped when a
/// project is copied (a template, an example) and worth hiding in a file browser.
pub const SKIP_DIRS: &[&str] = &[".sgpu", ".git", "node_modules", ".venv", "target", "bin", "obj", "lua_modules", "build", "out", "dist", "__pycache__", ".gradle", ".bin"];

/// The editor runs as a test (`--background`): nothing may come to the front (no folder dialog, no Finder).
pub static BACKGROUND: AtomicBool = AtomicBool::new(false);

// ---------------------------------------------------------------------------------------------- what a project is

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectInfo {
    /// The project's folder, canonical.
    pub root: PathBuf,
    /// `info.name` of project.json, or the folder's name.
    pub name: String,
    pub description: String,
    /// The scenes: (name, file). One entry named after its file for a single-scene project; empty for a project
    /// without a scene (shader passes only).
    pub scenes: Vec<(String, PathBuf)>,
    /// The scene that is open (an index into `scenes`).
    pub scene: usize,
    /// A scene file open that project.json does not list (it replaces `scenes[scene]` as the document).
    pub loose_scene: Option<PathBuf>,
    /// Whether the scenes have names the runtime knows (`sgpu.scenes`), i.e. `sg_game_load_scene` can switch.
    pub named_scenes: bool,
}

impl ProjectInfo {
    /// The file of the scene document, if the project has a scene.
    pub fn scene_file(&self) -> Option<&Path> {
        self.loose_scene.as_deref().or_else(|| self.scenes.get(self.scene).map(|(_, file)| file.as_path()))
    }

    pub fn scene_name(&self) -> String {
        match &self.loose_scene {
            Some(file) => file.strip_prefix(&self.root).unwrap_or(file).display().to_string(),
            None => self.scenes.get(self.scene).map(|(name, _)| name.clone()).unwrap_or_default(),
        }
    }

    /// The window's title for this project.
    pub fn title(&self) -> String {
        if self.scenes.len() > 1 || self.loose_scene.is_some() { format!("{} ({}) - A&GPU editor", self.name, self.scene_name()) } else { format!("{} - A&GPU editor", self.name) }
    }

    pub fn thumbnail(&self) -> PathBuf {
        thumbnail_of(&self.root)
    }
}

/// Where the editor keeps a project's picture for the project list.
pub fn thumbnail_of(root: &Path) -> PathBuf {
    root.join(".sgpu/editor-thumbnail.png")
}

fn folder_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string())
}

/// Looks at a folder (or at a project.json / scene.json file in it) and says what project it is, or why it is none.
/// Reads only project.json; nothing is loaded.
pub fn detect(path: &Path) -> Result<ProjectInfo, String> {
    let shown = path.display();
    let meta = std::fs::metadata(path).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { format!("{shown} does not exist.") } else { format!("{shown} cannot be read: {e}") })?;
    let folder = if meta.is_dir() {
        path.to_path_buf()
    } else {
        match path.file_name().and_then(|n| n.to_str()) {
            Some("project.json") | Some("scene.json") => path.parent().map(Path::to_path_buf).unwrap_or_default(),
            _ => return Err(format!("{shown} is a file. A project is a folder with a project.json or a scene.json.")),
        }
    };
    let root = folder.canonicalize().map_err(|e| format!("{shown} cannot be read: {e}"))?;
    let project_file = root.join("project.json");
    if !project_file.is_file() {
        if root.join("scene.json").is_file() {
            return Ok(ProjectInfo { name: folder_name(&root), description: String::new(), scenes: vec![("scene".into(), root.join("scene.json"))], scene: 0, loose_scene: None, named_scenes: false, root });
        }
        let mut message = format!("{} is not an A&GPU project: it has no project.json and no scene.json.\nA project is a folder with a project.json (the game: its passes, scenes and settings) or just a scene.json.", root.display());
        let mut inside: Vec<String> = std::fs::read_dir(&root).into_iter().flatten().flatten().filter(|e| e.path().join("project.json").is_file() || e.path().join("scene.json").is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        inside.sort();
        if !inside.is_empty() {
            let more = if inside.len() > 8 { format!(" and {} more", inside.len() - 8) } else { String::new() };
            inside.truncate(8);
            message.push_str(&format!("\nProjects inside it: {}{more}.", inside.join(", ")));
        }
        return Err(message);
    }
    let text = std::fs::read_to_string(&project_file).map_err(|e| format!("{}: {e}", project_file.display()))?;
    let project: Value = serde_json::from_str(&text).map_err(|e| format!("{} is not valid JSON: {e}", project_file.display()))?;
    if !project.is_object() {
        return Err(format!("{} is not a project description (a JSON object is expected).", project_file.display()));
    }
    let name = project["info"]["name"].as_str().filter(|n| !n.trim().is_empty()).map(str::to_string).unwrap_or_else(|| folder_name(&root));
    let description = project["info"]["description"].as_str().unwrap_or("").to_string();
    let sgpu = &project["sgpu"];
    let mut scenes = Vec::new();
    let mut scene = 0;
    let mut named_scenes = false;
    match sgpu["scenes"].as_object().filter(|s| !s.is_empty()) {
        Some(list) => {
            named_scenes = true;
            for (index, (scene_name, file)) in list.iter().enumerate() {
                // an inline scene object has no file of its own
                scenes.push((scene_name.clone(), file.as_str().map(|f| root.join(f)).unwrap_or_default()));
                if sgpu["scene"].as_str() == Some(scene_name) {
                    scene = index;
                }
            }
        }
        None => {
            if let Some(file) = sgpu["scene"].as_str().filter(|f| !f.is_empty()) {
                let stem = Path::new(file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "scene".into());
                scenes.push((stem, root.join(file)));
            }
        }
    }
    Ok(ProjectInfo { root, name, description, scenes, scene, loose_scene: None, named_scenes })
}

/// A loaded project: what `Shell::new` is given.
pub struct Opened {
    pub info: ProjectInfo,
    pub context: agpu::Context,
    pub game: agpu::Game,
    /// What the project's agpu.json resolves to (libraries_panel.rs).
    pub libraries: crate::libraries_panel::Libraries,
}

/// Which scene `scene.open <arg>` means: a name of `sgpu.scenes`, an index, or a scene file.
pub fn resolve_scene(info: &ProjectInfo, arg: &str) -> Result<(usize, Option<PathBuf>), String> {
    if let Some(index) = info.scenes.iter().position(|(name, _)| name == arg) {
        return Ok((index, None));
    }
    if let Some(index) = arg.parse::<usize>().ok().filter(|i| *i < info.scenes.len()) {
        return Ok((index, None));
    }
    let file = if Path::new(arg).is_absolute() { PathBuf::from(arg) } else { info.root.join(arg) };
    if file.is_file() {
        let file = file.canonicalize().unwrap_or(file);
        if let Some(index) = info.scenes.iter().position(|(_, f)| f.canonicalize().ok().as_deref() == Some(file.as_path())) {
            return Ok((index, None));
        }
        return Ok((info.scene, Some(file)));
    }
    let names: Vec<&str> = info.scenes.iter().map(|(n, _)| n.as_str()).collect();
    Err(format!("{} has no scene \"{arg}\" (and no such scene file). Its scenes: {}.", info.name, if names.is_empty() { "none".to_string() } else { names.join(", ") }))
}

/// Loads the project's game, in the scene asked for (`None`: the one project.json starts in).
pub fn open(context: &agpu::Context, mut info: ProjectInfo, scene: Option<&str>, read_only: bool) -> Result<Opened, String> {
    let choice = match scene.filter(|s| !s.is_empty()) {
        Some(arg) => Some(resolve_scene(&info, arg)?),
        None => None,
    };
    // libraries: resolved before the game loads, so the GPU# compiler finds their Code/ (an Err is the error page)
    let libraries = crate::libraries_panel::Libraries::open(&info.root, read_only)?;
    let mut game = agpu::Game::load(context, &info.root, false).map_err(|e| format!("The runtime could not load {}:\n{e}", info.root.display()))?;
    if let Some((index, loose)) = choice {
        match loose {
            Some(file) => {
                let text = std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
                game.replace_scene_json(&text).map_err(|e| format!("The runtime refused the scene {}:\n{e}", file.display()))?;
                info.loose_scene = Some(file);
            }
            None => {
                if index != info.scene {
                    if !info.named_scenes {
                        return Err(format!("{} has one scene.", info.name));
                    }
                    game.load_scene(&info.scenes[index].0).map_err(|e| format!("The runtime could not load the scene \"{}\":\n{e}", info.scenes[index].0))?;
                    info.scene = index;
                }
            }
        }
    }
    Ok(Opened { info, context: context.clone(), game, libraries })
}

// ---------------------------------------------------------------------------------------------- per-user data

/// Where the editor keeps what belongs to the user and not to a project. `AGPU_DATA_DIR` overrides it (tests).
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("AGPU_DATA_DIR").filter(|d| !d.is_empty()) {
        return PathBuf::from(dir);
    }
    if background() {
        // a test run (--background) never writes the developer's own list, whoever started it
        return std::env::temp_dir().join("agpu-editor-test-data");
    }
    let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
    if cfg!(target_os = "macos") { home.join("Library/Application Support/agpu") } else { home.join(".local/share/agpu") }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Recent {
    pub path: PathBuf,
    pub name: String,
    /// Seconds since 1970 when it was last opened.
    pub opened: u64,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
struct UserFile {
    #[serde(default)]
    recent: Vec<Recent>,
    /// The folder the last new project was made in.
    #[serde(default)]
    new_location: Option<PathBuf>,
}

const MAX_RECENT: usize = 20;

fn user_file(dir: &Path) -> PathBuf {
    dir.join("recent-projects.json")
}

fn read_user(dir: &Path) -> UserFile {
    std::fs::read_to_string(user_file(dir)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn write_user(dir: &Path, user: &UserFile) {
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        // written beside and renamed: two editors closing at once leave one whole file
        let temporary = dir.join(format!(".recent-projects.{}.tmp", std::process::id()));
        std::fs::write(&temporary, serde_json::to_string_pretty(user).unwrap_or_default())?;
        std::fs::rename(&temporary, user_file(dir))
    };
    if let Err(e) = write() {
        eprintln!("agpu-editor: the recent projects were not saved ({}): {e}", user_file(dir).display());
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The recent projects, newest first.
pub fn recents() -> Vec<Recent> {
    read_user(&data_dir()).recent
}

fn remember_in(dir: &Path, info: &ProjectInfo) {
    let mut user = read_user(dir);
    user.recent.retain(|r| r.path != info.root);
    user.recent.insert(0, Recent { path: info.root.clone(), name: info.name.clone(), opened: now() });
    user.recent.truncate(MAX_RECENT);
    write_user(dir, &user);
}

/// Puts a project at the top of the recent list.
pub fn remember(info: &ProjectInfo) {
    remember_in(&data_dir(), info);
}

pub fn forget(path: &Path) {
    let dir = data_dir();
    let mut user = read_user(&dir);
    user.recent.retain(|r| r.path != path);
    write_user(&dir, &user);
}

/// Where "New project" suggests making a project: where the last one was made, else `~/Documents/AGPU`.
pub fn new_location() -> PathBuf {
    read_user(&data_dir()).new_location.unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join("Documents/AGPU"))
}

/// "just now", "5 min ago", "3 h ago", "2 d ago".
pub fn ago(opened: u64) -> String {
    let seconds = now().saturating_sub(opened);
    match seconds {
        0..=59 => "just now".into(),
        60..=3599 => format!("{} min ago", seconds / 60),
        3600..=86_399 => format!("{} h ago", seconds / 3600),
        _ => format!("{} d ago", seconds / 86_400),
    }
}

// ---------------------------------------------------------------------------------------------- the repository

/// The repository this editor was built from (examples, templates, hosts, SDKs live in it).
pub fn repo() -> PathBuf {
    let built_from = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    built_from.canonicalize().unwrap_or(built_from)
}

fn examples_dir() -> PathBuf {
    std::env::var_os("AGPU_EXAMPLES_DIR").map(PathBuf::from).unwrap_or_else(|| repo().join("examples"))
}

fn templates_dir() -> PathBuf {
    repo().join("editor-rs/templates")
}

fn hosts_dir() -> PathBuf {
    repo().join("editor-rs/hosts")
}

/// The examples that ship in the repository's `examples/` folder: every folder there that is a project.
pub fn examples() -> &'static [ProjectInfo] {
    static EXAMPLES: OnceLock<Vec<ProjectInfo>> = OnceLock::new();
    EXAMPLES.get_or_init(|| {
        let mut folders: Vec<PathBuf> = std::fs::read_dir(examples_dir()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        folders.sort();
        folders.iter().filter_map(|folder| detect(folder).ok()).collect()
    })
}

/// The ecosystems a hello plugin can be added from: (ecosystem, the demo plugin's folder name).
pub fn plugin_templates() -> &'static [(String, String)] {
    static PLUGINS: OnceLock<Vec<(String, String)>> = OnceLock::new();
    PLUGINS.get_or_init(|| {
        let mut all = Vec::new();
        let mut ecosystems: Vec<PathBuf> = std::fs::read_dir(hosts_dir()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        ecosystems.sort();
        for eco in ecosystems {
            let mut demos: Vec<PathBuf> = std::fs::read_dir(eco.join("demo")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join("plugin.json").is_file()).collect();
            demos.sort();
            if let Some(demo) = demos.first() {
                all.push((folder_name(&eco), folder_name(demo)));
            }
        }
        all
    })
}

// ---------------------------------------------------------------------------------------------- new projects

#[derive(Clone, Debug, PartialEq)]
pub enum Template {
    /// templates/empty: a floor, a sun, a camera, one spinning box.
    Empty,
    /// A copy of a shipped example (its folder name under examples/), or of any project folder (a path).
    Example(String),
}

#[derive(Clone, Debug, PartialEq)]
pub struct NewProject {
    pub name: String,
    /// The folder the project's folder is made in.
    pub location: PathBuf,
    pub template: Template,
    /// Ecosystems to add a hello editor plugin for ("rust", "go", ...).
    pub plugins: Vec<String>,
}

impl NewProject {
    /// The same request as a command line (`project.new {json}`), for a prompt's buttons.
    pub fn to_command(&self) -> String {
        let template = match &self.template {
            Template::Empty => "empty".to_string(),
            Template::Example(name) => format!("example:{name}"),
        };
        format!("project.new {}", json!({ "name": self.name, "location": self.location, "template": template, "plugins": self.plugins }))
    }

    pub fn folder(&self) -> PathBuf {
        self.location.join(self.name.trim())
    }

    /// `project.new`'s argument: JSON (`{"name": "Foo", "location": "/tmp/x", "template": "empty" or
    /// "example:<name>", "plugins": ["rust", "go"]}`) or the same as `key=value` words (no spaces in values).
    pub fn parse(arg: &str) -> Result<NewProject, String> {
        let arg = arg.trim();
        let value: Value = if arg.starts_with('{') {
            serde_json::from_str(arg).map_err(|e| format!("project.new: {e}"))?
        } else {
            let mut map = serde_json::Map::new();
            for word in arg.split_whitespace() {
                let (key, value) = word.split_once('=').ok_or_else(|| format!("project.new: \"{word}\" is not key=value"))?;
                map.insert(key.to_string(), if key == "plugins" { json!(value.split(',').filter(|p| !p.is_empty()).collect::<Vec<_>>()) } else { json!(value) });
            }
            Value::Object(map)
        };
        let name = value["name"].as_str().ok_or("project.new: a name is needed")?.to_string();
        let location = value["location"].as_str().map(PathBuf::from).unwrap_or_else(new_location);
        let template = match value["template"].as_str().unwrap_or("empty") {
            "empty" | "Empty" => Template::Empty,
            other => Template::Example(other.strip_prefix("example:").unwrap_or(other).to_string()),
        };
        let plugins = value["plugins"].as_array().map(|a| a.iter().filter_map(|p| p.as_str().map(str::to_string)).collect()).unwrap_or_default();
        Ok(NewProject { name, location, template, plugins })
    }
}

/// Why a project's name cannot be used (it becomes a folder name), or `None`.
pub fn name_problem(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Some("Give the project a name.".into());
    }
    if trimmed.len() > 64 {
        return Some("The name is too long (64 characters at most).".into());
    }
    if trimmed == "." || trimmed == ".." || trimmed.starts_with('.') {
        return Some("The name cannot start with a dot.".into());
    }
    if let Some(bad) = trimmed.chars().find(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()) {
        return Some(format!("The name cannot contain {bad:?} (it becomes a folder name)."));
    }
    if trimmed.ends_with('.') {
        return Some("The name cannot end with a dot.".into());
    }
    None
}

/// The project's name as agpu.json wants it: lowercase, `[a-z0-9][a-z0-9._-]*` ("My Game" -> "my-game").
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() || (matches!(c, '.' | '_') && !out.is_empty()) {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches(['-', '.']).to_string();
    if out.is_empty() { "project".into() } else { out }
}

fn template_source(template: &Template) -> Result<PathBuf, String> {
    match template {
        Template::Empty => Ok(templates_dir().join("empty")),
        Template::Example(name) => {
            let direct = Path::new(name);
            let folder = if direct.is_absolute() { direct.to_path_buf() } else { examples_dir().join(name) };
            detect(&folder).map(|info| info.root).map_err(|why| format!("The template \"{name}\" cannot be used: {why}"))
        }
    }
}

/// Everything that stops this project from being made, or `None`.
pub fn problem(new: &NewProject) -> Option<String> {
    if let Some(problem) = name_problem(&new.name) {
        return Some(problem);
    }
    if new.location.as_os_str().is_empty() || !new.location.is_absolute() {
        return Some("The location must be an absolute folder path.".into());
    }
    if new.location.is_file() {
        return Some(format!("{} is a file, not a folder.", new.location.display()));
    }
    let folder = new.folder();
    if folder.is_file() {
        return Some(format!("{} exists and is a file.", folder.display()));
    }
    if folder.is_dir() && std::fs::read_dir(&folder).map(|mut d| d.next().is_some()).unwrap_or(true) {
        return Some(format!("{} exists and is not empty.", folder.display()));
    }
    if let Err(why) = template_source(&new.template) {
        return Some(why);
    }
    for eco in &new.plugins {
        if !plugin_templates().iter().any(|(e, _)| e == eco) {
            return Some(format!("There is no hello plugin for \"{eco}\" (known: {}).", plugin_templates().iter().map(|(e, _)| e.as_str()).collect::<Vec<_>>().join(", ")));
        }
    }
    None
}

/// Copies a folder, leaving out [`SKIP_DIRS`], symbolic links and .DS_Store. Returns the number of files.
fn copy_tree(from: &Path, to: &Path) -> std::io::Result<u32> {
    std::fs::create_dir_all(to)?;
    let mut files = 0;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let kind = entry.file_type()?;
        let text = name.to_string_lossy();
        if kind.is_symlink() || text == ".DS_Store" {
            continue;
        }
        if kind.is_dir() {
            if !SKIP_DIRS.contains(&text.as_ref()) {
                files += copy_tree(&entry.path(), &to.join(&name))?;
            }
        } else {
            std::fs::copy(entry.path(), to.join(&name))?;
            files += 1;
        }
    }
    Ok(files)
}

/// The two files the compiled ecosystems need to find the SDK until it is published; the paths are absolute, so they
/// are right wherever the project is.
fn write_plugin_glue(project: &Path) -> std::io::Result<()> {
    let sdk = repo().join("editor-rs/sdk");
    let rust = project.join("Editor/rust");
    if rust.is_dir() {
        std::fs::create_dir_all(rust.join(".cargo"))?;
        std::fs::write(rust.join(".cargo/config.toml"), format!("# Where Rust editor plugins in this folder find the SDK until it is published on crates.io.\n[patch.crates-io]\nagpu-editor-sdk = {{ path = {:?} }}\n", sdk.join("rust").display().to_string()))?;
    }
    let go = project.join("Editor/go");
    if go.is_dir() {
        let mut plugins: Vec<String> = std::fs::read_dir(&go)?.flatten().filter(|e| e.path().join("go.mod").is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        plugins.sort();
        let uses: String = plugins.iter().map(|p| format!("use ./{p}\n")).collect();
        std::fs::write(go.join("go.work"), format!("// Where Go editor plugins in this folder find the SDK until it is published.\ngo 1.22\n\n{uses}\nreplace agpu.dev/editor => {}\n", sdk.join("go").display()))?;
    }
    Ok(())
}

/// Makes the project's folder from its template. Returns the folder; on an error nothing half-made is left behind.
pub fn create(new: &NewProject) -> Result<PathBuf, String> {
    if let Some(problem) = problem(new) {
        return Err(problem);
    }
    let name = new.name.trim();
    let folder = new.folder();
    let existed = folder.is_dir();
    let make = || -> Result<(), String> {
        let io = |what: &str, e: std::io::Error| format!("{what}: {e}");
        std::fs::create_dir_all(&folder).map_err(|e| io(&format!("{} could not be made", folder.display()), e))?;
        let source = template_source(&new.template)?;
        copy_tree(&source, &folder).map_err(|e| io("copying the template", e))?;
        // the project's name: a placeholder in our own template, info.name in a copied example
        for file in ["project.json", "agpu.json", "README.md"] {
            let path = folder.join(file);
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            if text.contains("{{name}}") || text.contains("{{slug}}") {
                let text = text.replace("{{slug}}", &slug(name));
                let escaped = serde_json::to_string(name).unwrap_or_default();
                let shown = if file.ends_with(".json") { &escaped[1..escaped.len() - 1] } else { name };
                std::fs::write(&path, text.replace("{{name}}", shown)).map_err(|e| io(file, e))?;
            } else if file == "project.json" {
                if let Ok(mut project) = serde_json::from_str::<Value>(&text) {
                    if project.is_object() {
                        project["info"]["name"] = json!(name);
                        std::fs::write(&path, serde_json::to_string_pretty(&project).unwrap_or(text) + "\n").map_err(|e| io(file, e))?;
                    }
                }
            }
        }
        // what the project uses (docs/libraries-and-asset-sources.md): nothing yet
        if !folder.join("agpu.json").exists() {
            std::fs::write(folder.join("agpu.json"), serde_json::to_string_pretty(&json!({ "name": slug(name), "libraries": {} })).unwrap_or_default() + "\n").map_err(|e| io("agpu.json", e))?;
        }
        for eco in &new.plugins {
            let Some((_, demo)) = plugin_templates().iter().find(|(e, _)| e == eco) else { continue };
            let to = folder.join("Editor").join(eco).join(demo);
            if !to.exists() {
                copy_tree(&hosts_dir().join(eco).join("demo").join(demo), &to).map_err(|e| io(&format!("copying the {eco} hello plugin"), e))?;
            }
        }
        let templates = templates_dir();
        if folder.join("Editor").is_dir() {
            write_plugin_glue(&folder).map_err(|e| io("writing the plugins' SDK paths", e))?;
            if let Ok(text) = std::fs::read_to_string(templates.join("plugins/Editor.gitignore")) {
                std::fs::write(folder.join("Editor/.gitignore"), text).map_err(|e| io("Editor/.gitignore", e))?;
            }
            if let Ok(text) = std::fs::read_to_string(templates.join("plugins/setup.sh")) {
                let path = folder.join("setup.sh");
                std::fs::write(&path, text.replace("{{hosts}}", &hosts_dir().display().to_string())).map_err(|e| io("setup.sh", e))?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
                }
            }
        }
        if !folder.join(".gitignore").exists() {
            let text = std::fs::read_to_string(templates.join("gitignore")).unwrap_or_else(|_| ".sgpu/\n".into());
            std::fs::write(folder.join(".gitignore"), text).map_err(|e| io(".gitignore", e))?;
        }
        detect(&folder).map(|_| ())
    };
    match make() {
        Ok(()) => {
            let dir = data_dir();
            let mut user = read_user(&dir);
            user.new_location = Some(new.location.clone());
            write_user(&dir, &user);
            Ok(folder.canonicalize().unwrap_or(folder))
        }
        Err(why) => {
            if existed {
                // it was an empty folder: empty it again
                for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                    let _ = if entry.path().is_dir() { std::fs::remove_dir_all(entry.path()) } else { std::fs::remove_file(entry.path()) };
                }
            } else {
                let _ = std::fs::remove_dir_all(&folder);
            }
            Err(why)
        }
    }
}

/// Adds a scene to project.json's `sgpu.scenes` (name -> file, relative to the project). A project that had one
/// scene (`sgpu.scene: "scene.json"`, or only a scene.json and no project.json) gets its first scene listed too.
pub fn add_scene(root: &Path, name: &str, file: &Path) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("A scene needs a name.".into());
    }
    let info = detect(root)?;
    let relative = file.strip_prefix(&info.root).unwrap_or(file).to_string_lossy().replace('\\', "/");
    let path = info.root.join("project.json");
    let mut project: Value = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?,
        Err(_) => json!({ "info": { "name": info.name }, "renderpass": [], "sgpu": {} }),
    };
    if !project["sgpu"].is_object() {
        project["sgpu"] = json!({});
    }
    if !project["sgpu"]["scenes"].is_object() {
        let mut scenes = serde_json::Map::new();
        for (scene_name, scene_file) in &info.scenes {
            scenes.insert(scene_name.clone(), json!(scene_file.strip_prefix(&info.root).unwrap_or(scene_file).to_string_lossy().replace('\\', "/")));
        }
        let first = info.scenes.first().map(|(n, _)| n.clone());
        project["sgpu"]["scenes"] = Value::Object(scenes);
        if let Some(first) = first {
            project["sgpu"]["scene"] = json!(first);
        }
    }
    if project["sgpu"]["scenes"].get(name).is_some() {
        return Err(format!("{} already has a scene named \"{name}\".", info.name));
    }
    project["sgpu"]["scenes"][name] = json!(relative);
    std::fs::write(&path, serde_json::to_string_pretty(&project).unwrap_or_default() + "\n").map_err(|e| format!("{}: {e}", path.display()))
}

// ---------------------------------------------------------------------------------------------- requests and commands

/// What the window's root is asked to do, at the start of its next frame.
#[derive(Clone, Debug, PartialEq)]
pub enum Request {
    /// Open a project (a folder path), in a scene (`None`: its start scene).
    Open { path: PathBuf, scene: Option<String> },
    /// Another scene of the open project: a name, an index or a scene file.
    Scene(String),
    /// Show the project page (recent projects, examples, this project's scenes).
    Projects,
    /// Show the new-project page.
    NewPage,
    /// Make a project and open it.
    Create(NewProject),
    /// Close the open project: back to the project page.
    Close,
    /// Show the project's folder in the Finder.
    Reveal,
    /// The system's folder dialog (never in a test run).
    OpenDialog,
    /// A line for the console / the project page.
    Say(String),
    /// End the editor (`editor.quit`, the window's close button).
    Quit,
    /// What the next request that leaves the open scene (open, switch, close, quit) does with unsaved edits:
    /// `--save` or `--discard` on its command. Without one, such a request is refused in a test run and asked
    /// about (Save / Discard / Cancel) with a person at the window.
    Unsaved(Unsaved),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Unsaved {
    Save,
    Discard,
}

static REQUESTS: Mutex<Vec<Request>> = Mutex::new(Vec::new());

pub fn request(request: Request) {
    REQUESTS.lock().unwrap().push(request);
}

pub fn take_requests() -> Vec<Request> {
    std::mem::take(&mut *REQUESTS.lock().unwrap())
}

/// `~/x` -> the home folder's x.
pub fn expand(path: &str) -> PathBuf {
    let path = path.trim();
    match path.strip_prefix("~/") {
        Some(rest) => PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(rest),
        None => PathBuf::from(path),
    }
}

/// The project commands of the palette. `info`: the open project (the shell passes its own).
pub fn commands(info: &ProjectInfo) -> Vec<CommandInfo> {
    let mut all = vec![
        CommandInfo { id: "project.open".into(), title: "Project: Open... (recent projects, examples; or type: project.open <folder>)".into() },
        CommandInfo { id: "project.recent".into(), title: "Project: Recent projects".into() },
        CommandInfo { id: "project.new".into(), title: "Project: New project...".into() },
        CommandInfo { id: "project.open-folder".into(), title: "Project: Open folder... (the system's dialog)".into() },
        CommandInfo { id: "project.close".into(), title: format!("Project: Close {}", info.name) },
        CommandInfo { id: "project.reveal".into(), title: "Project: Show the project's folder in the Finder".into() },
    ];
    if info.scenes.len() > 1 {
        all.push(CommandInfo { id: "scene.next".into(), title: "Scene: Open the next scene".into() });
        for (name, _) in &info.scenes {
            all.push(CommandInfo { id: format!("scene.open {name}"), title: format!("Scene: Open {name}{}", if *name == info.scene_name() { " (open now)" } else { "" }) });
        }
    }
    all
}

/// A command with an argument typed into the palette, offered as it is.
pub fn typed_command(query: &str) -> Option<CommandInfo> {
    let query = query.trim();
    let (id, arg) = query.split_once(' ')?;
    let arg = arg.trim();
    if arg.is_empty() {
        return None;
    }
    let title = match id {
        "project.open" => format!("Project: Open {arg}"),
        "project.new" => format!("Project: New project {arg}"),
        "scene.open" => format!("Scene: Open {arg}"),
        "project.recent" => format!("Project: Open recent project {arg}"),
        _ => return None,
    };
    Some(CommandInfo { id: format!("{id} {arg}"), title })
}

/// Runs a project command (`project.*`, `scene.open <name>`, `scene.next`) by queueing a request for the root.
/// Returns false for any other id. `info`: the open project, if one is.
pub fn run(id: &str, info: Option<&ProjectInfo>) -> bool {
    // `--save` / `--discard` at the end: what to do with unsaved edits of the scene being left
    let (id, unsaved) = match id.trim_end().rsplit_once(' ') {
        Some((rest, "--save")) => (rest.trim_end(), Some(Unsaved::Save)),
        Some((rest, "--discard")) => (rest.trim_end(), Some(Unsaved::Discard)),
        _ => (id, None),
    };
    let (verb, arg) = id.split_once(' ').map(|(v, a)| (v, a.trim())).unwrap_or((id, ""));
    let need_project = |what: &str| Request::Say(format!("{what}: no project is open"));
    let ask = match verb {
        "editor.quit" => Request::Quit,
        "project.open" if arg.is_empty() => Request::Projects,
        "project.open" => {
            // "project.open <folder> [--scene NAME]"
            match arg.split_once(" --scene ") {
                Some((path, scene)) => Request::Open { path: expand(path), scene: Some(scene.trim().to_string()) },
                None => Request::Open { path: expand(arg), scene: None },
            }
        }
        "project.recent" if arg.is_empty() => Request::Projects,
        "project.recent" => match arg.parse::<usize>().ok().and_then(|n| recents().get(n.wrapping_sub(1)).cloned()) {
            Some(recent) => Request::Open { path: recent.path, scene: None },
            None => Request::Say(format!("project.recent: there is no recent project {arg} (1 = the newest)")),
        },
        "project.new" if arg.is_empty() => Request::NewPage,
        "project.new" => match NewProject::parse(arg) {
            Ok(new) => Request::Create(new),
            Err(why) => Request::Say(why),
        },
        "project.open-folder" => Request::OpenDialog,
        "project.close" => Request::Close,
        "project.reveal" => Request::Reveal,
        "scene.open" if !arg.is_empty() => match info {
            Some(_) => Request::Scene(arg.to_string()),
            None => need_project("scene.open"),
        },
        "scene.next" => match info {
            Some(info) if info.scenes.len() > 1 => Request::Scene(info.scenes[(info.scene + 1) % info.scenes.len()].0.clone()),
            Some(info) => Request::Say(format!("scene.next: {} has one scene", info.name)),
            None => need_project("scene.next"),
        },
        _ => return false,
    };
    if let Some(unsaved) = unsaved {
        request(Request::Unsaved(unsaved));
    }
    request(ask);
    true
}

/// The shell's entry: see [`run`].
pub fn command(id: &str, info: &ProjectInfo) -> bool {
    run(id, Some(info))
}

/// The host processes (and anything else) this editor started that are still alive: its child process ids.
pub fn child_processes() -> Vec<u32> {
    let out = std::process::Command::new("pgrep").args(["-P", &std::process::id().to_string()]).output();
    let mut pids: Vec<u32> = out.map(|o| String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect()).unwrap_or_default();
    // pgrep itself was a child while it ran
    pids.retain(|pid| unsafe { libc::kill(*pid as i32, 0) } == 0);
    pids
}

pub fn background() -> bool {
    BACKGROUND.load(Ordering::Relaxed)
}

/// Nobody is at the window (a `--background` or `--script` run without `--ask`): a question about unsaved edits is
/// refused with a message instead of being asked. `--ask` makes a test run ask like a person's session would, so a
/// script can press the prompt's buttons (`prompt:LABEL`, `prompt-key:KEY`).
pub static UNATTENDED: AtomicBool = AtomicBool::new(false);
/// A test run (`--background` or `--script`), with or without `--ask`: nothing outside the editor's window may open
/// (Finder, a browser, System Settings, the system's permission dialog).
pub static SCRIPTED: AtomicBool = AtomicBool::new(false);

pub fn scripted() -> bool {
    SCRIPTED.load(Ordering::Relaxed)
}

pub fn unattended() -> bool {
    UNATTENDED.load(Ordering::Relaxed)
}

/// The open scene has unsaved edits (kept by the shell each frame; false with no project). Read by the
/// application delegate's `applicationShouldTerminate:` (main.rs), which may run with the app state borrowed.
pub static DIRTY: AtomicBool = AtomicBool::new(false);
/// The editor has decided to end (unsaved edits were saved, discarded or there were none): terminate goes through.
pub static TERMINATE_OK: AtomicBool = AtomicBool::new(false);
/// Times `applicationShouldTerminate:` held a quit back to ask first (for tests).
pub static TERMINATE_HELD: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("agpu-projects-unit-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn a_folder_is_a_project_by_its_project_or_scene_file() {
        let dir = scratch("detect");
        let why = detect(&dir).unwrap_err();
        assert!(why.contains("not an A&GPU project"), "{why}");
        assert!(detect(&dir.join("nope")).unwrap_err().contains("does not exist"));

        std::fs::write(dir.join("scene.json"), "{}").unwrap();
        let info = detect(&dir).unwrap();
        assert_eq!(info.scenes.len(), 1);
        assert_eq!(info.scene_file(), Some(dir.join("scene.json").as_path()));
        assert!(!info.named_scenes);

        std::fs::write(dir.join("project.json"), "{ nope").unwrap();
        assert!(detect(&dir).unwrap_err().contains("not valid JSON"));

        std::fs::write(dir.join("project.json"), r#"{"info":{"name":"Two"},"sgpu":{"scenes":{"red":"red.json","blue":"levels/blue.json"},"scene":"blue"}}"#).unwrap();
        let info = detect(&dir).unwrap();
        assert_eq!(info.name, "Two");
        assert_eq!(info.scenes.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["red", "blue"]);
        assert_eq!(info.scene, 1);
        assert_eq!(info.scene_file(), Some(dir.join("levels/blue.json").as_path()));
        assert_eq!(resolve_scene(&info, "red").unwrap(), (0, None));
        assert_eq!(resolve_scene(&info, "1").unwrap(), (1, None));
        assert!(resolve_scene(&info, "green").unwrap_err().contains("red, blue"));
        // the project.json file itself names its folder
        assert_eq!(detect(&dir.join("project.json")).unwrap().root, dir);

        std::fs::write(dir.join("project.json"), r#"{"renderpass":[]}"#).unwrap();
        let info = detect(&dir).unwrap();
        assert!(info.scenes.is_empty() && info.scene_file().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn names_that_cannot_be_folders_are_refused() {
        for bad in ["", "  ", ".hidden", "a/b", "a:b", "..", "dot.", "a\nb"] {
            assert!(name_problem(bad).is_some(), "{bad:?}");
        }
        for good in ["My Game", "game-2", "Ünïcode", "a.b"] {
            assert!(name_problem(good).is_none(), "{good:?}");
        }
    }

    #[test]
    fn an_empty_project_is_made_and_is_a_project() {
        let dir = scratch("create");
        let user = dir.join("user");
        // the user's file goes where the test says (the only test that touches the variable)
        unsafe { std::env::set_var("AGPU_DATA_DIR", &user) };
        let new = NewProject { name: "My \"Game\"".into(), location: dir.clone(), template: Template::Empty, plugins: vec!["rust".into(), "go".into()] };
        assert!(problem(&NewProject { name: "My \"Game\"".into(), ..new.clone() }).is_some());
        let new = NewProject { name: "My Game".into(), ..new };
        assert_eq!(problem(&new), None);
        let folder = create(&new).unwrap();
        let info = detect(&folder).unwrap();
        assert_eq!(info.name, "My Game");
        assert!(folder.join("Code/Spinner.gs").is_file() && folder.join(".gitignore").is_file());
        assert!(std::fs::read_to_string(folder.join("agpu.json")).unwrap().contains("\"my-game\""));
        assert!(folder.join("Editor/rust/hello-rust/plugin.json").is_file());
        assert!(!folder.join("Editor/rust/hello-rust/target").exists());
        let cargo = std::fs::read_to_string(folder.join("Editor/rust/.cargo/config.toml")).unwrap();
        let sdk = cargo.split('"').nth(1).unwrap();
        assert!(Path::new(sdk).join("Cargo.toml").is_file(), "{cargo}");
        let work = std::fs::read_to_string(folder.join("Editor/go/go.work")).unwrap();
        assert!(work.contains("use ./hello-go") && Path::new(work.rsplit("=> ").next().unwrap().trim()).join("go.mod").is_file(), "{work}");
        // a second time: the folder is there and not empty
        assert!(create(&new).unwrap_err().contains("not empty"));
        assert_eq!(new_location(), dir);

        // recent projects: newest first, one entry per project
        remember_in(&user, &info);
        let other = ProjectInfo { root: dir.join("other"), name: "Other".into(), ..info.clone() };
        remember_in(&user, &other);
        remember_in(&user, &info);
        let list = read_user(&user).recent;
        assert_eq!(list.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["My Game", "Other"]);

        // a scene added to a single-scene project keeps the first one
        std::fs::write(folder.join("second.json"), "{}").unwrap();
        add_scene(&folder, "second", &folder.join("second.json")).unwrap();
        let info = detect(&folder).unwrap();
        assert_eq!(info.scenes.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["scene", "second"]);
        assert_eq!(info.scene, 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn new_project_arguments() {
        let new = NewProject::parse(r#"{"name":"A B","location":"/tmp/x","template":"example:scenes","plugins":["go"]}"#).unwrap();
        assert_eq!(new, NewProject { name: "A B".into(), location: "/tmp/x".into(), template: Template::Example("scenes".into()), plugins: vec!["go".into()] });
        let new = NewProject::parse("name=Foo location=/tmp/y plugins=rust,go").unwrap();
        assert_eq!(new, NewProject { name: "Foo".into(), location: "/tmp/y".into(), template: Template::Empty, plugins: vec!["rust".into(), "go".into()] });
        assert!(NewProject::parse("location=/tmp").is_err());
    }
}
