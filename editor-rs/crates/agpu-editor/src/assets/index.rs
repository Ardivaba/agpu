//! What a project has on disk, and who uses what.
//!
//! One thread per open project walks the project folder (a stat per file, about once a second: this is the watcher
//! too), recognises every file's kind, reads the files that describe other things (scene files, `project.json`,
//! GPU# sources, `plugin.json`) and builds an [`Index`]: the assets, the sub-assets that live inside scene files
//! (materials and meshes), and the references between them. Parsed files are kept by (modified, size), so a pass
//! after one file changed costs a walk plus that file. The UI thread takes finished indexes with [`Indexer::poll`].
//!
//! Paths are project-relative with `/`. A sub-asset's path is `<scene file>#material/<name>` or `#mesh/<name>`.
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Folders that hold caches and build output: hidden unless the browser shows hidden things.
pub const HIDDEN_DIRS: &[&str] = &[".sgpu", ".git", "node_modules", ".venv", "target", "bin", "obj", "lua_modules", "build", "out", "dist", "__pycache__", ".gradle", ".bin", ".idea", ".vscode"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Kind {
    Folder,
    Scene,
    Component,
    Model,
    Mesh,
    Material,
    Texture,
    Sound,
    Shader,
    Plugin,
    Font,
    Project,
    Text,
    Other,
}

impl Kind {
    /// The word used in `type:` filters, the list's Type column and on the bus.
    pub fn word(self) -> &'static str {
        match self {
            Kind::Folder => "folder",
            Kind::Scene => "scene",
            Kind::Component => "component",
            Kind::Model => "model",
            Kind::Mesh => "mesh",
            Kind::Material => "material",
            Kind::Texture => "texture",
            Kind::Sound => "sound",
            Kind::Shader => "shader",
            Kind::Plugin => "plugin",
            Kind::Font => "font",
            Kind::Project => "project",
            Kind::Text => "text",
            Kind::Other => "other",
        }
    }

    pub fn from_word(word: &str) -> Option<Kind> {
        Some(match word.trim_end_matches('s') {
            "folder" => Kind::Folder,
            "scene" => Kind::Scene,
            "component" | "gs" => Kind::Component,
            "model" => Kind::Model,
            "meshe" | "mesh" => Kind::Mesh,
            "material" => Kind::Material,
            "texture" | "image" => Kind::Texture,
            "sound" | "audio" => Kind::Sound,
            "shader" | "glsl" | "pas" => Kind::Shader,
            "plugin" => Kind::Plugin,
            "font" => Kind::Font,
            "project" => Kind::Project,
            "text" => Kind::Text,
            "other" => Kind::Other,
            _ => return None,
        })
    }
}

/// The filter chips of the browser: each covers one or more kinds.
pub const CHIPS: &[(&str, &[Kind])] = &[
    ("Models", &[Kind::Model, Kind::Mesh]),
    ("Textures", &[Kind::Texture]),
    ("Materials", &[Kind::Material]),
    ("Scenes", &[Kind::Scene]),
    ("Components", &[Kind::Component]),
    ("Sounds", &[Kind::Sound]),
    ("Shaders", &[Kind::Shader]),
    ("Editor plugins", &[Kind::Plugin]),
    ("Other", &[Kind::Font, Kind::Project, Kind::Text, Kind::Other]),
];

/// Where a component runs, read from its base class.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Runs {
    Gpu,
    Cpu,
    Mixed,
}

impl Runs {
    pub fn word(self) -> &'static str {
        match self {
            Runs::Gpu => "GPU",
            Runs::Cpu => "CPU",
            Runs::Mixed => "Mixed",
        }
    }
    pub fn color(self) -> u32 {
        match self {
            Runs::Gpu => 0x2da44e,
            Runs::Cpu => 0x2f6fed,
            Runs::Mixed => 0xa371f7,
        }
    }
}

/// What is known about an asset beyond its file: by kind.
#[derive(Debug, Clone, Default)]
pub struct Info {
    /// Component: the class name. Plugin: its display name. Scene: its name in `sgpu.scenes`, if it has one.
    pub title: String,
    pub runs: Option<Runs>,
    /// Component: the first line of its `<summary>`. Plugin: version. Mesh: where it comes from ("primitive box", a file).
    pub note: String,
    /// Plugin: ecosystem (the folder under Editor/), views, services, commands.
    pub eco: String,
    pub views: Vec<String>,
    pub services: Vec<String>,
    pub commands: Vec<String>,
    /// Scene: entities, meshes, materials. `start`: the scene the game starts in.
    pub counts: [u32; 3],
    pub start: bool,
    /// Material: linear rgba, roughness, metallic, emissive (rgb x intensity), texture path.
    pub color: [f32; 4],
    pub roughness: f32,
    pub metallic: f32,
    pub emissive: [f32; 3],
    /// Material: its texture. Mesh: its model file. Both project-relative, "" when none.
    pub file: String,
    /// The sub-asset's own JSON (material, mesh), for the details pane and for copying it into another scene.
    pub json: Option<Arc<Value>>,
}

#[derive(Debug, Clone)]
pub struct Asset {
    pub rel: String,
    pub name: String,
    /// The folder it is in ("" = the project root); for a sub-asset: its scene file.
    pub parent: String,
    pub kind: Kind,
    pub size: u64,
    /// Seconds since the epoch.
    pub modified: f64,
    /// In (or is) a cache / build folder or a dot file.
    pub hidden: bool,
    pub sub: bool,
    pub info: Info,
}

impl Asset {
    pub fn ext(&self) -> &str {
        if self.sub || self.kind == Kind::Folder {
            return "";
        }
        self.name.rsplit_once('.').map(|(_, e)| e).unwrap_or("")
    }
}

/// One use of an asset.
#[derive(Debug, Clone)]
pub struct Ref {
    /// The asset that uses it: a scene file, a sub-asset, a component source, `project.json`.
    pub from: String,
    /// The scene file the use is in, if it is in one.
    pub scene: String,
    /// The entity, when the user is one.
    pub entity: Option<(u64, String)>,
    /// How: "mesh", "material", "component", "texture", "gltf", "pass", "sound 3", "source", ...
    pub via: String,
}

#[derive(Default)]
pub struct Index {
    pub assets: Vec<Asset>,
    pub by_rel: HashMap<String, u32>,
    /// Children of a folder (or the sub-assets of a scene file), sorted by name.
    pub children: HashMap<String, Vec<u32>>,
    pub used_by: HashMap<String, Vec<Ref>>,
    /// Uses including the indirect ones (a model through the meshes made from it).
    pub used_count: HashMap<String, u32>,
    /// Component class name -> its source file.
    pub component_files: HashMap<String, String>,
    pub revision: u64,
    pub files: usize,
    pub hidden_skipped: usize,
    pub scan_ms: f64,
    pub build_ms: f64,
}

impl Index {
    pub fn get(&self, rel: &str) -> Option<&Asset> {
        self.by_rel.get(rel).map(|i| &self.assets[*i as usize])
    }

    pub fn uses(&self, rel: &str) -> u32 {
        self.used_count.get(rel).copied().unwrap_or(0)
    }

    /// Every use of an asset, the indirect ones too: a model file's users are the meshes made from it and then the
    /// entities that have those meshes.
    pub fn users(&self, rel: &str) -> Vec<Ref> {
        let mut out = Vec::new();
        for r in self.used_by.get(rel).into_iter().flatten() {
            out.push(r.clone());
            if r.from.contains('#') {
                for inner in self.used_by.get(&r.from).into_iter().flatten() {
                    let mut inner = inner.clone();
                    inner.via = format!("{} > {}", sub_name(&r.from), inner.via);
                    out.push(inner);
                }
            }
        }
        out
    }

    /// For plugins (`assets.list`) and agents.
    pub fn asset_json(&self, a: &Asset) -> Value {
        let mut j = json!({ "path": a.rel, "name": a.name, "type": a.kind.word(), "size": a.size, "modified": a.modified, "usedBy": self.uses(&a.rel) });
        if a.hidden {
            j["hidden"] = json!(true);
        }
        if let Some(runs) = a.info.runs {
            j["runs"] = json!(runs.word());
        }
        if !a.info.title.is_empty() {
            j["title"] = json!(a.info.title);
        }
        j
    }

    /// `assets.get`: the asset with what the index knows about it and everyone who uses it.
    pub fn details_json(&self, a: &Asset) -> Value {
        let mut j = self.asset_json(a);
        let users: Vec<Value> = self
            .users(&a.rel)
            .iter()
            .map(|r| {
                let mut u = json!({ "from": r.from, "via": r.via });
                if !r.scene.is_empty() {
                    u["scene"] = json!(r.scene);
                }
                if let Some((id, name)) = &r.entity {
                    u["entity"] = json!(id);
                    u["name"] = json!(name);
                }
                u
            })
            .collect();
        j["usedByList"] = json!(users);
        match a.kind {
            Kind::Scene => {
                j["scene"] = json!({ "entities": a.info.counts[0], "meshes": a.info.counts[1], "materials": a.info.counts[2], "start": a.info.start });
                let subs: Vec<Value> = self.children.get(&a.rel).into_iter().flatten().map(|i| self.asset_json(&self.assets[*i as usize])).collect();
                j["subAssets"] = json!(subs);
            }
            Kind::Component => j["component"] = json!({ "type": a.info.title, "runs": a.info.runs.map(Runs::word), "summary": a.info.note }),
            Kind::Plugin => j["plugin"] = json!({ "name": a.info.title, "ecosystem": a.info.eco, "version": a.info.note, "views": a.info.views, "services": a.info.services, "commands": a.info.commands }),
            Kind::Material | Kind::Mesh => {
                if let Some(v) = &a.info.json {
                    j["definition"] = (**v).clone();
                }
            }
            _ => {}
        }
        j
    }
}

/// One pass without the thread (headless tools: the export set, the command line).
pub fn build_once(root: &Path, show_hidden: bool) -> Index {
    let started = Instant::now();
    let (stats, skipped) = walk(root, show_hidden);
    let scan_ms = started.elapsed().as_secs_f64() * 1000.0;
    let build = Instant::now();
    let mut index = build_index(root, &stats, &mut HashMap::new());
    index.revision = 1;
    index.hidden_skipped = skipped;
    index.scan_ms = scan_ms;
    index.build_ms = build.elapsed().as_secs_f64() * 1000.0;
    index
}

impl Index {
    /// The files a game is made of before following references: `project.json`, the scene it starts in (every scene
    /// file when there is no project.json), and all component sources.
    pub fn default_roots(&self) -> Vec<String> {
        let has_project = self.assets.iter().any(|a| a.kind == Kind::Project);
        self.assets.iter().filter(|a| !a.hidden && !a.sub && (a.kind == Kind::Project || a.kind == Kind::Component || (a.kind == Kind::Scene && (!has_project || a.info.start)))).map(|a| a.rel.clone()).collect()
    }

    /// Every file reachable from `roots` (project-relative files) by following references forward, through the
    /// meshes and materials inside scene files; the roots themselves included. What an export has to ship.
    pub fn reachable(&self, roots: &[String]) -> HashSet<String> {
        // target -> users, turned around: user file -> targets
        let mut uses: HashMap<&str, Vec<&str>> = HashMap::new();
        for (target, refs) in &self.used_by {
            for r in refs {
                uses.entry(r.from.as_str()).or_default().push(target.as_str());
            }
        }
        let mut stack: Vec<&str> = roots.iter().map(String::as_str).collect();
        let mut seen: HashSet<String> = HashSet::new();
        while let Some(rel) = stack.pop() {
            if !seen.insert(rel.to_string()) {
                continue;
            }
            stack.extend(uses.get(rel).into_iter().flatten().copied());
            // a scene file reaches what its sub-assets reach
            if !rel.contains('#') {
                for i in self.children.get(rel).into_iter().flatten() {
                    let a = &self.assets[*i as usize];
                    if a.sub {
                        stack.push(a.rel.as_str());
                    }
                }
            }
        }
        seen.retain(|rel| !rel.contains('#'));
        seen
    }
}

pub fn sub_name(rel: &str) -> &str {
    rel.rsplit_once('/').map(|(_, n)| n).filter(|_| rel.contains('#')).unwrap_or(rel)
}

pub fn parent_of(rel: &str) -> &str {
    if let Some((scene, _)) = rel.split_once('#') {
        return scene;
    }
    rel.rsplit_once('/').map(|(p, _)| p).unwrap_or("")
}

pub fn name_of(rel: &str) -> &str {
    rel.rsplit_once('/').map(|(_, n)| n).unwrap_or(rel)
}

fn kind_by_extension(name: &str) -> Kind {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "gs" | "gsx" => Kind::Component,
        "glb" | "gltf" | "obj" | "fbx" | "vmdl" => Kind::Model,
        "png" | "jpg" | "jpeg" | "dds" | "tga" | "bmp" | "hdr" | "exr" | "webp" | "gif" | "ktx2" => Kind::Texture,
        "wav" | "flac" | "ogg" | "mp3" | "sound" => Kind::Sound,
        "glsl" | "frag" | "vert" | "comp" | "hlsl" | "shader" => Kind::Shader,
        "ttf" | "otf" => Kind::Font,
        "md" | "txt" | "json" | "toml" | "yaml" | "yml" | "sh" | "py" | "mjs" | "js" | "ts" | "cs" | "rs" | "go" | "lua" | "java" | "kt" | "css" | "html" | "cpp" | "hpp" | "c" | "h" | "ps1" | "lock" | "gitignore" => Kind::Text,
        _ => Kind::Other,
    }
}

// ------------------------------------------------------------------------------------------ parsed files

/// What a file says about itself and about others. Kept between passes while the file does not change.
#[derive(Clone, Default)]
struct Parsed {
    kind: Option<Kind>,
    info: Info,
    /// Sub-assets: (path suffix after '#', name, kind, info).
    subs: Vec<(String, String, Kind, Info)>,
    /// References out of this file: (target, from suffix ("" = the file itself, "#mesh/x" = a sub-asset), entity, via).
    /// A target is a project-relative file, `#mesh/<name>` / `#material/<name>` (in this same scene), or
    /// `type:<Class>` (a component type).
    refs: Vec<(String, String, Option<(u64, String)>, String)>,
    /// String literals of a source file that could be project paths; resolved against the file list each pass.
    literals: Vec<String>,
    /// Identifiers of a GPU# source (to find uses of other component types).
    words: Vec<String>,
}

fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn f32s<const N: usize>(v: Option<&Value>, default: [f32; N]) -> [f32; N] {
    let mut out = default;
    if let Some(a) = v.and_then(Value::as_array) {
        for (i, x) in a.iter().take(N).enumerate() {
            out[i] = x.as_f64().unwrap_or(default[i] as f64) as f32;
        }
    }
    out
}

/// A scene file: an object with an `entities` array, or `schema` plus one of the scene's tables.
pub fn is_scene(v: &Value) -> bool {
    let has = |k: &str| v.get(k).is_some_and(Value::is_array);
    v.is_object() && (has("entities") || (v.get("schema").is_some() && (has("meshes") || has("materials") || v.get("camera").is_some())))
}

fn parse_scene(v: &Value) -> Parsed {
    let mut p = Parsed { kind: Some(Kind::Scene), ..Default::default() };
    let list = |k: &str| v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let (materials, meshes, entities) = (list("materials"), list("meshes"), list("entities"));
    p.info.counts = [entities.len() as u32, meshes.len() as u32, materials.len() as u32];
    let mut mesh_names = Vec::new();
    let mut material_names = Vec::new();
    for m in materials {
        let Some(name) = str_of(m, "name") else { continue };
        material_names.push(name.to_string());
        let suffix = format!("#material/{name}");
        let info = material_info(m);
        if !info.file.is_empty() {
            p.refs.push((info.file.clone(), suffix.clone(), None, "texture".into()));
        }
        p.subs.push((suffix, name.to_string(), Kind::Material, info));
    }
    for m in meshes {
        let Some(name) = str_of(m, "name") else { continue };
        mesh_names.push(name.to_string());
        let suffix = format!("#mesh/{name}");
        let (note, file) = if let Some(file) = str_of(m, "gltf").or_else(|| str_of(m, "obj")) {
            p.refs.push((file.to_string(), suffix.clone(), None, if m.get("gltf").is_some() { "gltf" } else { "obj" }.into()));
            (match str_of(m, "node") {
                Some(node) => format!("node {node}"),
                None => String::new(),
            }, file.to_string())
        } else {
            (format!("primitive {}", str_of(m, "primitive").unwrap_or("?")), String::new())
        };
        p.subs.push((suffix, name.to_string(), Kind::Mesh, Info { note, file, json: Some(Arc::new(m.clone())), ..Default::default() }));
    }
    for e in entities {
        let id = e.get("id").and_then(Value::as_u64).unwrap_or(0);
        let who = Some((id, str_of(e, "name").unwrap_or("(unnamed)").to_string()));
        let table_ref = |v: Option<&Value>, names: &[String]| match v {
            Some(Value::String(s)) => Some(s.clone()),
            Some(Value::Number(n)) => n.as_u64().and_then(|i| names.get(i as usize).cloned()),
            _ => None,
        };
        if let Some(mesh) = table_ref(e.get("mesh"), &mesh_names) {
            p.refs.push((format!("#mesh/{mesh}"), String::new(), who.clone(), "mesh".into()));
        }
        if let Some(material) = table_ref(e.get("material"), &material_names) {
            p.refs.push((format!("#material/{material}"), String::new(), who.clone(), "material".into()));
        }
        for c in e.get("components").and_then(Value::as_array).into_iter().flatten() {
            let ty = str_of(c, "type").or_else(|| str_of(c, "__type")).unwrap_or("");
            if ty.is_empty() {
                continue;
            }
            p.refs.push((format!("type:{ty}"), String::new(), who.clone(), "component".into()));
            for (field, value) in c.as_object().into_iter().flatten() {
                if let Value::String(s) = value {
                    if field != "type" && looks_like_path(s) {
                        p.refs.push((s.clone(), String::new(), who.clone(), format!("{ty}.{field}")));
                    }
                }
            }
        }
    }
    if let Some(sky) = v.get("environment").and_then(|e| e.get("skybox")) {
        if let Some(file) = sky.as_str().or_else(|| str_of(sky, "texture")).or_else(|| str_of(sky, "file")) {
            p.refs.push((file.to_string(), String::new(), None, "skybox".into()));
        }
    }
    p
}

/// One material entry (`{name, color, roughness, metallic, emissive, emissiveIntensity, texture, ...}`): inside a
/// scene's `materials`, or a `*.material.json` file an importer wrote.
fn material_info(m: &Value) -> Info {
    let color = match m.get("color") {
        Some(Value::String(hex)) => hex_color(hex),
        other => f32s(other, [0.8, 0.8, 0.8, 1.0]),
    };
    let e = f32s(m.get("emissive"), [0.0; 3]);
    let ei = m.get("emissiveIntensity").and_then(Value::as_f64).unwrap_or(1.0) as f32;
    let mut color = color;
    if let Some(opacity) = m.get("opacity").and_then(Value::as_f64) {
        color[3] *= opacity as f32;
    }
    Info {
        title: str_of(m, "name").unwrap_or("").to_string(),
        color,
        roughness: m.get("roughness").and_then(Value::as_f64).unwrap_or(0.5) as f32,
        metallic: m.get("metallic").and_then(Value::as_f64).unwrap_or(0.0) as f32,
        emissive: [e[0] * ei, e[1] * ei, e[2] * ei],
        file: str_of(m, "texture").unwrap_or("").to_string(),
        json: Some(Arc::new(m.clone())),
        ..Default::default()
    }
}

fn hex_color(hex: &str) -> [f32; 4] {
    let h = hex.trim_start_matches('#');
    let byte = |i: usize| u8::from_str_radix(h.get(i * 2..i * 2 + 2).unwrap_or("ff"), 16).unwrap_or(255) as f32 / 255.0;
    let lin = |c: f32| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
    [lin(byte(0)), lin(byte(1)), lin(byte(2)), if h.len() >= 8 { byte(3) } else { 1.0 }]
}

fn looks_like_path(s: &str) -> bool {
    s.len() < 260 && s.contains('.') && !s.contains(' ') && !s.starts_with("http") && s.rsplit_once('.').is_some_and(|(stem, e)| !stem.is_empty() && (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric()))
}

fn parse_project(v: &Value) -> Parsed {
    let mut p = Parsed { kind: Some(Kind::Project), ..Default::default() };
    p.info.title = v.get("info").and_then(|i| str_of(i, "name")).unwrap_or("").to_string();
    for pass in v.get("renderpass").and_then(Value::as_array).into_iter().flatten() {
        let name = str_of(pass, "name").unwrap_or("pass");
        if let Some(file) = str_of(pass, "file").or_else(|| str_of(pass, "code")).filter(|f| looks_like_path(f)) {
            p.refs.push((file.to_string(), String::new(), None, format!("pass {name}")));
        }
        for input in pass.get("inputs").and_then(Value::as_array).into_iter().flatten() {
            if let Some(src) = str_of(input, "src").or_else(|| str_of(input, "filepath")).filter(|f| looks_like_path(f)) {
                p.refs.push((src.to_string(), String::new(), None, format!("pass {name} channel {}", input.get("channel").and_then(Value::as_u64).unwrap_or(0))));
            }
        }
    }
    let sgpu = v.get("sgpu").cloned().unwrap_or(Value::Null);
    let start = str_of(&sgpu, "scene").unwrap_or("");
    match sgpu.get("scenes").and_then(Value::as_object) {
        Some(scenes) => {
            for (i, (name, file)) in scenes.iter().enumerate() {
                if let Some(file) = file.as_str() {
                    let first = if start.is_empty() { i == 0 } else { start == name || start == file };
                    p.refs.push((file.to_string(), String::new(), None, format!("scene {name}{}", if first { " (start)" } else { "" })));
                }
            }
        }
        None if !start.is_empty() => p.refs.push((start.to_string(), String::new(), None, "scene (start)".into())),
        None => {}
    }
    for events in [sgpu.get("events"), v.get("events")].into_iter().flatten() {
        for (i, s) in events.get("sounds").and_then(Value::as_array).into_iter().flatten().enumerate() {
            if let Some(file) = s.as_str() {
                p.refs.push((file.to_string(), String::new(), None, format!("sound {i}")));
            }
        }
    }
    for f in sgpu.get("ui").and_then(|u| u.get("fonts")).and_then(Value::as_array).into_iter().flatten() {
        if let Some(file) = f.as_str() {
            p.refs.push((file.to_string(), String::new(), None, "font".into()));
        }
    }
    p
}

/// A GPU# source: the first class with a component base, its `<summary>`, its string literals and identifiers.
fn parse_component(text: &str) -> Parsed {
    let mut p = Parsed { kind: Some(Kind::Component), ..Default::default() };
    let mut summary = String::new();
    let mut in_summary = false;
    for line in text.lines() {
        let t = line.trim();
        if p.info.title.is_empty() {
            if let Some(doc) = t.strip_prefix("///") {
                let doc = doc.trim();
                if doc.contains("<summary>") {
                    in_summary = true;
                    summary.clear();
                }
                if in_summary {
                    let clean = doc.replace("<summary>", "").replace("</summary>", "");
                    if !clean.trim().is_empty() {
                        if !summary.is_empty() {
                            summary.push(' ');
                        }
                        summary.push_str(clean.trim());
                    }
                }
                if doc.contains("</summary>") {
                    in_summary = false;
                }
                continue;
            }
            if let Some(at) = t.find("class ") {
                let rest = &t[at + 6..];
                let name: String = rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
                let base = rest.split_once(':').map(|(_, b)| b).unwrap_or("");
                let runs = if base.contains("MixedComponent") {
                    Some(Runs::Mixed)
                } else if base.contains("CpuComponent") {
                    Some(Runs::Cpu)
                } else if base.contains("GpuComponent") || base.contains("Component") {
                    Some(Runs::Gpu)
                } else {
                    None
                };
                if !name.is_empty() && runs.is_some() {
                    p.info.title = name;
                    p.info.runs = runs;
                    p.info.note = summary.clone();
                }
            }
        }
    }
    // string literals and identifiers
    let bytes = text.as_bytes();
    let mut i = 0;
    let mut words: HashSet<&str> = HashSet::new();
    while i < bytes.len() {
        let c = bytes[i];
        if c == b'"' {
            let start = i + 1;
            i += 1;
            while i < bytes.len() && bytes[i] != b'"' && bytes[i] != b'\n' {
                i += if bytes[i] == b'\\' { 2 } else { 1 };
            }
            if i <= bytes.len() && i > start {
                if let Some(lit) = text.get(start..i.min(bytes.len())) {
                    if looks_like_path(lit) {
                        p.literals.push(lit.to_string());
                    }
                }
            }
            i += 1;
        } else if c.is_ascii_uppercase() {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            words.insert(&text[start..i]);
        } else if c.is_ascii_alphanumeric() || c == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    p.words = words.into_iter().map(str::to_string).collect();
    if p.info.title.is_empty() {
        // a .gs file without a component class (helpers, a static class): still GPU# source
        p.info.note = summary;
    }
    p
}

/// The files a glTF model names outside itself (textures, buffers), as project-relative paths.
fn parse_model(path: &Path, rel: &str) -> Option<Parsed> {
    use std::io::Read;
    let json: Value = if rel.to_ascii_lowercase().ends_with(".glb") {
        let mut file = std::fs::File::open(path).ok()?;
        let mut head = [0u8; 20];
        file.read_exact(&mut head).ok()?;
        let len = u32::from_le_bytes([head[12], head[13], head[14], head[15]]) as usize;
        if &head[0..4] != b"glTF" || &head[16..20] != b"JSON" || len > 64 << 20 {
            return None;
        }
        let mut chunk = vec![0u8; len];
        file.read_exact(&mut chunk).ok()?;
        serde_json::from_slice(&chunk).ok()?
    } else {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()?
    };
    let mut p = Parsed::default();
    for (key, via) in [("images", "texture of the model"), ("buffers", "buffer of the model")] {
        for item in json.get(key).and_then(Value::as_array).into_iter().flatten() {
            let Some(uri) = str_of(item, "uri").filter(|u| !u.starts_with("data:")) else { continue };
            // relative to the model's folder
            let mut parts: Vec<&str> = parent_of(rel).split('/').filter(|s| !s.is_empty()).collect();
            let uri = uri.replace("%20", " ");
            for part in uri.split('/') {
                match part {
                    "" | "." => {}
                    ".." => {
                        parts.pop();
                    }
                    other => parts.push(other),
                }
            }
            // `parts` borrows `uri`: build the path before it goes
            p.refs.push((parts.join("/"), String::new(), None, via.to_string()));
        }
    }
    Some(p)
}

fn parse_plugin(v: &Value, eco: &str) -> Info {
    let names = |key: &str, field: &str| v.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(|x| str_of(x, field).or_else(|| x.as_str())).map(str::to_string).collect::<Vec<_>>();
    let mut services = Vec::new();
    for s in v.get("provides").and_then(Value::as_array).into_iter().flatten() {
        let methods: Vec<&str> = s.get("methods").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
        services.push(format!("{}({})", str_of(s, "service").unwrap_or("?"), methods.join(", ")));
    }
    Info { title: str_of(v, "name").or_else(|| str_of(v, "id")).unwrap_or("plugin").to_string(), note: str_of(v, "version").unwrap_or("").to_string(), eco: eco.to_string(), views: names("views", "title"), services, commands: names("commands", "title"), ..Default::default() }
}

// ------------------------------------------------------------------------------------------ the walk

#[derive(Clone, PartialEq)]
struct Stat {
    dir: bool,
    size: u64,
    modified: f64,
    hidden: bool,
}

fn seconds(t: SystemTime) -> f64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn walk(root: &Path, show_hidden: bool) -> (BTreeMap<String, Stat>, usize) {
    let mut out = BTreeMap::new();
    let mut skipped = 0;
    let mut stack: Vec<(PathBuf, String, bool)> = vec![(root.to_path_buf(), String::new(), false)];
    while let Some((dir, rel, hidden)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == ".DS_Store" {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let is_hidden = hidden || name.starts_with('.') || (meta.is_dir() && HIDDEN_DIRS.contains(&name.as_str()));
            if is_hidden && !show_hidden {
                skipped += 1;
                continue;
            }
            if name == ".git" {
                skipped += 1;
                continue;
            }
            let child = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            out.insert(child.clone(), Stat { dir: meta.is_dir(), size: if meta.is_dir() { 0 } else { meta.len() }, modified: meta.modified().map(seconds).unwrap_or(0.0), hidden: is_hidden });
            if meta.is_dir() && !meta.file_type().is_symlink() {
                stack.push((entry.path(), child, is_hidden));
            }
        }
    }
    (out, skipped)
}

/// A change on disk between two passes.
#[derive(Debug, Clone)]
pub struct Change {
    pub rel: String,
    /// "added", "modified" or "removed"
    pub kind: &'static str,
}

pub struct Update {
    pub index: Arc<Index>,
    /// Empty for the first index of a project.
    pub changes: Vec<Change>,
}

enum Ask {
    Rescan,
    Hidden(bool),
}

pub struct Indexer {
    ask: Sender<Ask>,
    updates: Receiver<Update>,
    stop: Arc<AtomicBool>,
    /// The newest index, for the bus's threads.
    pub shared: Arc<Mutex<Arc<Index>>>,
}

impl Indexer {
    pub fn start(root: &Path, show_hidden: bool) -> Indexer {
        let (ask, asked) = channel();
        let (send, updates) = channel();
        let stop = Arc::new(AtomicBool::new(false));
        let shared = Arc::new(Mutex::new(Arc::new(Index::default())));
        let (root, stopping, share) = (root.to_path_buf(), stop.clone(), shared.clone());
        let _ = std::thread::Builder::new().name("assets index".into()).spawn(move || run(root, show_hidden, asked, send, stopping, share));
        Indexer { ask, updates, stop, shared }
    }

    pub fn poll(&self) -> Option<Update> {
        let mut last = None;
        let mut changes = Vec::new();
        while let Ok(update) = self.updates.try_recv() {
            changes.extend(update.changes.iter().cloned());
            last = Some(update);
        }
        last.map(|u| Update { index: u.index, changes })
    }

    pub fn rescan(&self) {
        let _ = self.ask.send(Ask::Rescan);
    }

    pub fn show_hidden(&self, on: bool) {
        let _ = self.ask.send(Ask::Hidden(on));
    }
}

impl Drop for Indexer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.ask.send(Ask::Rescan);
    }
}

fn run(root: PathBuf, mut show_hidden: bool, asked: Receiver<Ask>, send: Sender<Update>, stop: Arc<AtomicBool>, shared: Arc<Mutex<Arc<Index>>>) {
    let mut cache: HashMap<String, (f64, u64, Parsed)> = HashMap::new();
    let mut before: Option<BTreeMap<String, Stat>> = None;
    let mut revision = 0;
    let mut wait = Duration::from_millis(0);
    loop {
        let mut force = false;
        match asked.recv_timeout(wait) {
            Ok(Ask::Rescan) => force = true,
            Ok(Ask::Hidden(on)) => {
                show_hidden = on;
                before = None;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let started = Instant::now();
        let (stats, skipped) = walk(&root, show_hidden);
        let scan_ms = started.elapsed().as_secs_f64() * 1000.0;
        // the walk is the watcher: about once a second, and never more than a few percent of one core
        wait = Duration::from_millis(900).max(started.elapsed() * 25);
        let mut changes = Vec::new();
        if let Some(old) = &before {
            for (rel, stat) in &stats {
                match old.get(rel) {
                    None => changes.push(Change { rel: rel.clone(), kind: "added" }),
                    Some(o) if !stat.dir && (o.size != stat.size || o.modified != stat.modified) => changes.push(Change { rel: rel.clone(), kind: "modified" }),
                    _ => {}
                }
            }
            for rel in old.keys().filter(|r| !stats.contains_key(*r)) {
                changes.push(Change { rel: rel.clone(), kind: "removed" });
            }
            if changes.is_empty() && !force {
                continue;
            }
        }
        let build = Instant::now();
        revision += 1;
        let mut index = build_index(&root, &stats, &mut cache);
        index.revision = revision;
        index.hidden_skipped = skipped;
        index.scan_ms = scan_ms;
        index.build_ms = build.elapsed().as_secs_f64() * 1000.0;
        let index = Arc::new(index);
        *shared.lock().unwrap() = index.clone();
        let first = before.is_none();
        before = Some(stats);
        if send.send(Update { index, changes: if first { Vec::new() } else { changes } }).is_err() {
            return;
        }
    }
}

fn build_index(root: &Path, stats: &BTreeMap<String, Stat>, cache: &mut HashMap<String, (f64, u64, Parsed)>) -> Index {
    let mut index = Index::default();
    cache.retain(|rel, _| stats.contains_key(rel));
    // plugin folders: Editor/<part>/plugin.json (or any folder with one)
    let mut parsed_of: HashMap<&str, Parsed> = HashMap::new();
    for (rel, stat) in stats {
        if stat.dir {
            continue;
        }
        let name = name_of(rel);
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
        let model = matches!(ext.as_str(), "glb" | "gltf");
        let wanted = (matches!(ext.as_str(), "json" | "gs" | "gsx") || model) && !stat.hidden && stat.size < 96 << 20;
        if !wanted {
            continue;
        }
        if let Some((m, s, p)) = cache.get(rel) {
            if *m == stat.modified && *s == stat.size {
                parsed_of.insert(rel, p.clone());
                continue;
            }
        }
        if model {
            let parsed = parse_model(&root.join(rel), rel).unwrap_or_default();
            cache.insert(rel.clone(), (stat.modified, stat.size, parsed.clone()));
            parsed_of.insert(rel, parsed);
            continue;
        }
        let Ok(text) = std::fs::read_to_string(root.join(rel)) else { continue };
        let parsed = if ext == "json" {
            // only the files that can be scenes or manifests are parsed as JSON
            let mut cut = text.len().min(65536);
            while !text.is_char_boundary(cut) {
                cut -= 1;
            }
            let head = &text[..cut];
            if name == "plugin.json" {
                serde_json::from_str::<Value>(&text).ok().map(|v| {
                    let eco = str_of(&v, "host").unwrap_or("").to_string();
                    Parsed { info: parse_plugin(&v, &eco), ..Default::default() }
                })
            } else if name.ends_with(".material.json") {
                serde_json::from_str::<Value>(&text).ok().filter(Value::is_object).map(|v| {
                    let info = material_info(&v);
                    let refs = if info.file.is_empty() { Vec::new() } else { vec![(info.file.clone(), String::new(), None, "texture".to_string())] };
                    Parsed { kind: Some(Kind::Material), info, refs, ..Default::default() }
                })
            } else if name == "project.json" && !rel.contains('/') {
                serde_json::from_str::<Value>(&text).ok().map(|v| parse_project(&v))
            } else if head.contains("\"entities\"") || head.contains("\"schema\"") || head.contains("\"meshes\"") || head.contains("\"materials\"") {
                serde_json::from_str::<Value>(&text).ok().filter(is_scene).map(|v| parse_scene(&v))
            } else {
                None
            }
            .unwrap_or_default()
        } else {
            parse_component(&text)
        };
        cache.insert(rel.clone(), (stat.modified, stat.size, parsed.clone()));
        parsed_of.insert(rel, parsed);
    }

    let plugin_dirs: HashSet<&str> = stats.keys().filter(|r| name_of(r) == "plugin.json").map(|r| parent_of(r)).collect();
    let mut push = |index: &mut Index, asset: Asset| {
        let id = index.assets.len() as u32;
        index.by_rel.insert(asset.rel.clone(), id);
        index.children.entry(asset.parent.clone()).or_default().push(id);
        index.assets.push(asset);
    };
    for (rel, stat) in stats {
        let name = name_of(rel).to_string();
        let parent = parent_of(rel).to_string();
        let parsed = parsed_of.get(rel.as_str());
        let mut info = parsed.map(|p| p.info.clone()).unwrap_or_default();
        let kind = if stat.dir {
            if plugin_dirs.contains(rel.as_str()) {
                if let Some(p) = parsed_of.get(format!("{rel}/plugin.json").as_str()) {
                    info = p.info.clone();
                }
                Kind::Plugin
            } else {
                Kind::Folder
            }
        } else {
            match parsed.and_then(|p| p.kind) {
                Some(Kind::Component) if info.title.is_empty() => Kind::Component,
                Some(kind) => kind,
                None => kind_by_extension(&name),
            }
        };
        index.files += !stat.dir as usize;
        if kind == Kind::Component && !info.title.is_empty() {
            index.component_files.insert(info.title.clone(), rel.clone());
        }
        push(&mut index, Asset { rel: rel.clone(), name, parent, kind, size: stat.size, modified: stat.modified, hidden: stat.hidden, sub: false, info });
        if let Some(p) = parsed {
            for (suffix, name, kind, info) in &p.subs {
                push(&mut index, Asset { rel: format!("{rel}{suffix}"), name: name.clone(), parent: rel.clone(), kind: *kind, size: 0, modified: stat.modified, hidden: stat.hidden, sub: true, info: info.clone() });
            }
        }
    }
    // folder sizes: the sum of what is inside
    let mut folder_sizes: HashMap<String, u64> = HashMap::new();
    for a in index.assets.iter().filter(|a| !a.sub && a.kind != Kind::Folder && a.kind != Kind::Plugin) {
        let mut at = a.parent.as_str();
        loop {
            if at.is_empty() {
                break;
            }
            *folder_sizes.entry(at.to_string()).or_default() += a.size;
            at = parent_of(at);
        }
    }
    for a in index.assets.iter_mut().filter(|a| matches!(a.kind, Kind::Folder | Kind::Plugin)) {
        a.size = folder_sizes.get(&a.rel).copied().unwrap_or(0);
    }

    // references
    let mut add = |index: &mut Index, target: String, r: Ref| {
        index.used_by.entry(target).or_default().push(r);
    };
    for (rel, parsed) in &parsed_of {
        let is_scene = parsed.kind == Some(Kind::Scene);
        for (target, from_suffix, entity, via) in &parsed.refs {
            let target = if let Some(ty) = target.strip_prefix("type:") {
                match index.component_files.get(ty) {
                    Some(file) => file.clone(),
                    None => continue,
                }
            } else if target.starts_with('#') {
                format!("{rel}{target}")
            } else {
                resolve(rel, target, stats)
            };
            add(&mut index, target, Ref { from: format!("{rel}{from_suffix}"), scene: if is_scene { rel.to_string() } else { String::new() }, entity: entity.clone(), via: via.clone() });
        }
        if parsed.kind == Some(Kind::Project) {
            // the names the project gives its scenes
            for (target, _, _, via) in &parsed.refs {
                if let Some(name) = via.strip_prefix("scene ") {
                    if let Some(id) = index.by_rel.get(&resolve(rel, target, stats)).copied() {
                        let a = &mut index.assets[id as usize];
                        a.info.start = name.ends_with("(start)");
                        a.info.title = name.trim_end_matches(" (start)").trim_start_matches("(start)").to_string();
                    }
                }
            }
        }
        for lit in &parsed.literals {
            let target = resolve(rel, lit, stats);
            if stats.contains_key(&target) {
                add(&mut index, target, Ref { from: rel.to_string(), scene: String::new(), entity: None, via: "source".into() });
            }
        }
        if parsed.kind == Some(Kind::Component) {
            for word in &parsed.words {
                if let Some(file) = index.component_files.get(word).filter(|f| f.as_str() != *rel).cloned() {
                    add(&mut index, file, Ref { from: rel.to_string(), scene: String::new(), entity: None, via: "source".into() });
                }
            }
        }
    }
    for refs in index.used_by.values_mut() {
        refs.sort_by(|a, b| (&a.from, a.entity.as_ref().map(|e| e.0)).cmp(&(&b.from, b.entity.as_ref().map(|e| e.0))));
        refs.dedup_by(|a, b| a.from == b.from && a.entity == b.entity && a.via == b.via);
    }
    let mut counts: HashMap<String, u32> = HashMap::new();
    for (target, refs) in &index.used_by {
        let mut n = refs.len() as u32;
        for r in refs.iter().filter(|r| r.from.contains('#')) {
            n += index.used_by.get(&r.from).map(|v| v.len() as u32).unwrap_or(0);
        }
        counts.insert(target.clone(), n);
    }
    // a folder is in use when something in it is
    let mut folder_counts: HashMap<String, u32> = HashMap::new();
    for (target, n) in &counts {
        let mut at = parent_of(target);
        while !at.is_empty() {
            *folder_counts.entry(at.to_string()).or_default() += n;
            at = parent_of(at);
        }
    }
    for (folder, n) in folder_counts {
        if index.get(&folder).is_some_and(|a| matches!(a.kind, Kind::Folder | Kind::Plugin)) {
            counts.insert(folder, n);
        }
    }
    index.used_count = counts;
    for children in index.children.values_mut() {
        let assets = &index.assets;
        children.sort_by_key(|i| assets[*i as usize].name.to_lowercase());
    }
    index
}

/// A path written in a file -> the project-relative file it means: relative to the project root (how the runtime
/// reads scene files at the root), else relative to the file that names it.
fn resolve(from: &str, path: &str, stats: &BTreeMap<String, Stat>) -> String {
    let clean = path.trim_start_matches("./").replace('\\', "/");
    if stats.contains_key(&clean) {
        return clean;
    }
    let dir = parent_of(from);
    if !dir.is_empty() {
        let beside = format!("{dir}/{clean}");
        if stats.contains_key(&beside) {
            return beside;
        }
    }
    clean
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scene_references() {
        let v: Value = serde_json::from_str(
            r#"{"schema":1,"materials":[{"name":"red","color":[1,0,0,1],"texture":"tex/a.png"}],"meshes":[{"name":"crate","gltf":"models/crate.glb"},{"name":"box","primitive":"box"}],
            "entities":[{"id":3,"name":"A","mesh":"crate","material":"red","components":[{"type":"Spinner","Speed":2,"Icon":"tex/b.png"}]},{"id":4,"name":"B","mesh":1}]}"#,
        )
        .unwrap();
        assert!(is_scene(&v));
        let p = parse_scene(&v);
        assert_eq!(p.info.counts, [2, 2, 1]);
        assert_eq!(p.subs.len(), 3);
        let targets: Vec<&str> = p.refs.iter().map(|r| r.0.as_str()).collect();
        assert_eq!(targets, ["tex/a.png", "models/crate.glb", "#mesh/crate", "#material/red", "type:Spinner", "tex/b.png", "#mesh/box"]);
    }

    #[test]
    fn component_class() {
        let p = parse_component("/// <summary>Swings.</summary>\n[Title(\"Comet\")]\npublic sealed class Comet : MixedComponent\n{\n [Property] public Spinner Target {get;set;}\n string t = \"textures/ui-kit.png\";\n}");
        assert_eq!(p.info.title, "Comet");
        assert_eq!(p.info.runs, Some(Runs::Mixed));
        assert_eq!(p.info.note, "Swings.");
        assert_eq!(p.literals, ["textures/ui-kit.png"]);
        assert!(p.words.iter().any(|w| w == "Spinner"));
    }

    #[test]
    fn kinds() {
        assert_eq!(kind_by_extension("a.GLB"), Kind::Model);
        assert_eq!(Kind::from_word("models"), Some(Kind::Model));
        assert_eq!(Kind::from_word("meshes"), Some(Kind::Mesh));
        assert_eq!(parent_of("a/b.json#mesh/x"), "a/b.json");
        assert_eq!(sub_name("a/b.json#mesh/x"), "x");
    }
}
