//! What the hub reads from disk: `plugin.json` of every plugin of a project, and `hosts/hosts.json`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ViewDecl {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub dock: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CommandDecl {
    pub id: String,
    #[serde(default)]
    pub title: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ProvideDecl {
    pub service: String,
    #[serde(default)]
    pub methods: Vec<String>,
    /// Other tools may call it too (as `<tool>/<service>`); without this only the parts of the same tool can.
    #[serde(default)]
    pub export: bool,
}

/// `plugin.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Manifest {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub version: String,
    /// What runs it: a key of hosts.json.
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub entry: Option<String>,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub views: Vec<ViewDecl>,
    #[serde(default)]
    pub commands: Vec<CommandDecl>,
    #[serde(default)]
    pub provides: Vec<ProvideDecl>,
    #[serde(default)]
    pub uses: Vec<String>,
}

/// One plugin found on disk.
#[derive(Debug, Clone)]
pub struct Plugin {
    pub id: String,
    /// The host that runs it: `host` of plugin.json, a key in hosts.json .
    pub eco: String,
    /// Absolute folder of the plugin.
    pub dir: PathBuf,
    pub manifest: Manifest,
    /// `plugin.json` as it is on disk (sent to the host in `host.init`, unknown members included).
    pub raw: Value,
}

impl Plugin {
    /// Reads `<dir>/plugin.json`.
    pub fn load(dir: &Path, eco: &str) -> Result<Plugin, String> {
        let path = dir.join("plugin.json");
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let raw: Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        let manifest: Manifest = serde_json::from_value(raw.clone()).map_err(|e| format!("{}: {e}", path.display()))?;
        if manifest.id.is_empty() {
            return Err(format!("{}: `id` is empty", path.display()));
        }
        if eco.is_empty() {
            return Err(format!("{}: `host` is missing: which host runs it (a key of hosts.json, like \"python\")", path.display()));
        }
        let dir = dir.canonicalize().map(plain).unwrap_or_else(|_| dir.to_path_buf());
        Ok(Plugin { id: manifest.id.clone(), eco: eco.to_string(), dir, manifest, raw })
    }

    /// The library a plugin comes from (`None` = the project's own `Editor/`): the part of the id before the `/`.
    pub fn library(&self) -> Option<&str> {
        self.id.rsplit_once('/').map(|(library, _)| library)
    }

    /// The id as `plugin.json` has it, without the library: what `{id}` of hosts.json stands for.
    pub fn local_id(&self) -> &str {
        self.id.rsplit_once('/').map(|(_, id)| id).unwrap_or(&self.id)
    }

    /// Where what is built and installed for this part's `Editor/` folder lives: `~/.agpu/cache/parts/<name>-<hash>`.
    pub fn cache(&self) -> PathBuf {
        agpu_project::shelf::part_cache(&self.dir)
    }

    pub fn has_capability(&self, capability: &str) -> bool {
        self.manifest.capabilities.iter().any(|c| c == capability)
    }
}

/// Every plugin of a project: the parts of its own `Editor/` (`<part>/plugin.json`), then those of each tool it has:
/// its libraries and the whole tools in `Editor/<tool>/` (agpu_project::shelf says which copy wins). The id of a
/// tool's part is `<tool>/<plugin.json id>`.
/// Sorted by root (the project first, libraries by name), ecosystem, folder. The second value lists what could not
/// be read (bad JSON, duplicate ids, libraries that did not resolve).
pub fn discover(project: &Path) -> (Vec<Plugin>, Vec<String>) {
    let (mut plugins, mut problems) = (Vec::<Plugin>::new(), Vec::new());
    discover_root(&project.join("Editor"), None, &mut plugins, &mut problems);
    let resolution = agpu_project::resolve(project);
    for (library, editor) in resolution.editor_roots() {
        discover_root(&editor, Some(&library), &mut plugins, &mut problems);
    }
    problems.extend(resolution.missing.iter().map(|(_, text)| text.clone()));
    problems.extend(resolution.errors.iter().map(|e| format!("libraries: {e}")));
    (plugins, problems)
}

/// The plugins under one `Editor/` folder. `library`: the library the folder belongs to (`None` = the project).
pub fn discover_root(editor: &Path, library: Option<&str>, plugins: &mut Vec<Plugin>, problems: &mut Vec<String>) {
    {
        for agpu_project::Part { dir, host: eco } in agpu_project::parts(editor) {
            let loaded = Plugin::load(&dir, &eco).map(|mut p| {
                if let Some(library) = library {
                    p.id = format!("{library}/{}", p.id);
                }
                p
            });
            match loaded {
                Ok(p) if plugins.iter().any(|q| q.id == p.id) => {
                    problems.push(format!("{}: plugin id `{}` is already taken, skipped", dir.display(), p.id))
                }
                Ok(p) => plugins.push(p),
                Err(e) => problems.push(e),
            }
        }
    }
}

/// One thing to install before a part first runs, and again when its lock file changed.
#[derive(Debug, Clone, Deserialize)]
pub struct Setup {
    /// A lock file of the part: without it there is nothing to do; its text is what "already done" means.
    #[serde(default)]
    pub when: Option<String>,
    /// A path that exists afterwards.
    #[serde(default)]
    pub needs: Option<String>,
    pub run: Vec<String>,
    /// Default: the part's folder.
    #[serde(default)]
    pub cwd: Option<String>,
}

/// `shared`: one process loads every plugin of the ecosystem. `per-plugin`: one process per plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HostMode {
    #[default]
    Shared,
    PerPlugin,
}

/// A program the ecosystem needs, and what to tell the user when it is missing.
#[derive(Debug, Clone, Deserialize)]
pub struct Tool {
    pub name: String,
    /// A command that prints the version (first output line is shown), e.g. `["python3", "--version"]`.
    #[serde(default)]
    pub probe: Vec<String>,
    #[serde(default)]
    pub hint: Option<String>,
}

/// One entry of hosts.json. Placeholders in `command`, `build`, `cwd` and `env` values: `{hosts}` (the folder of
/// hosts.json), `{project}`, and for per-plugin hosts `{plugin}` (its folder) and `{id}`. A leading `~/` is the home.
#[derive(Debug, Clone, Deserialize)]
pub struct HostDef {
    pub command: Vec<String>,
    #[serde(default)]
    pub mode: HostMode,
    /// Per-plugin hosts: run in the plugin's folder before the first start and before every reload.
    #[serde(default)]
    pub build: Option<Vec<String>>,
    /// What to install for a part before its host starts.
    #[serde(default)]
    pub setup: Vec<Setup>,
    /// Files written before the build (path: text), outside the part's folder.
    #[serde(default)]
    pub files: BTreeMap<String, String>,
    /// Default when empty: `command[0]` and `build[0]` must be on PATH.
    #[serde(default)]
    pub toolchain: Vec<Tool>,
    /// Working folder of the host. Default: the plugin's folder (per-plugin), inherited (shared).
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Extra folder or file names the watcher skips inside a plugin's folder.
    #[serde(default)]
    pub watch_ignore: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct ToolStatus {
    pub name: String,
    pub found: bool,
    pub version: Option<String>,
    pub hint: Option<String>,
}

/// The result of looking for an ecosystem's runtime.
#[derive(Debug, Clone)]
pub struct ToolchainStatus {
    pub eco: String,
    pub ok: bool,
    pub tools: Vec<ToolStatus>,
    /// Set when `ok` is false: what is missing and how to get it.
    pub message: Option<String>,
}

/// hosts.json: how to start the host of each ecosystem.
#[derive(Debug, Clone, Default)]
pub struct HostsConfig {
    /// The folder of hosts.json (`{hosts}`).
    pub dir: PathBuf,
    pub hosts: BTreeMap<String, HostDef>,
    pub problems: Vec<String>,
}

impl HostsConfig {
    /// `AGPU_HOSTS_JSON` if set, else `editor-rs/hosts/hosts.json` of the source tree this crate was built from.
    pub fn default_path() -> PathBuf {
        match std::env::var_os("AGPU_HOSTS_JSON") {
            Some(p) => PathBuf::from(p),
            None => Path::new(env!("CARGO_MANIFEST_DIR")).join("../../hosts/hosts.json"),
        }
    }

    pub fn load(path: &Path) -> Result<HostsConfig, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let dir = path.parent().unwrap_or(Path::new("."));
        let mut config = Self::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        config.dir = dir.canonicalize().map(plain).unwrap_or_else(|_| dir.to_path_buf());
        Ok(config)
    }

    /// Entries whose key starts with `$` or `_` are comments. A bad entry is reported in `problems`, not fatal.
    pub fn parse(text: &str) -> Result<HostsConfig, String> {
        let all: BTreeMap<String, Value> = serde_json::from_str(text).map_err(|e| e.to_string())?;
        let mut config = HostsConfig::default();
        for (eco, value) in all {
            if eco.starts_with('$') || eco.starts_with('_') {
                continue;
            }
            match serde_json::from_value::<HostDef>(value) {
                Ok(def) if def.command.is_empty() => config.problems.push(format!("hosts.json `{eco}`: empty command")),
                Ok(def) => {
                    config.hosts.insert(eco, def);
                }
                Err(e) => config.problems.push(format!("hosts.json `{eco}`: {e}")),
            }
        }
        Ok(config)
    }

    /// Fills the placeholders of one string.
    pub fn expand(&self, text: &str, project: &Path, plugin: Option<&Plugin>) -> String {
        let mut s = text.replace("{hosts}", &self.dir.to_string_lossy()).replace("{project}", &project.to_string_lossy());
        if let Some(p) = plugin {
            s = s.replace("{plugin}", &p.dir.to_string_lossy()).replace("{id}", p.local_id()).replace("{cache}", &p.cache().to_string_lossy());
        }
        if let (Some(rest), Some(home)) = (s.strip_prefix("~/"), std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))) {
            s = Path::new(&home).join(rest).to_string_lossy().into_owned();
        }
        s
    }

    /// Looks for the runtime of an ecosystem. Never starts the host.
    pub fn detect(&self, eco: &str) -> ToolchainStatus {
        let Some(def) = self.hosts.get(eco) else {
            let message = format!("no host is registered for ecosystem `{eco}` in {}", self.dir.join("hosts.json").display());
            return ToolchainStatus { eco: eco.into(), ok: false, tools: vec![], message: Some(message) };
        };
        let mut tools = def.toolchain.clone();
        if tools.is_empty() {
            // A program with a placeholder is something the build produces: nothing to look for.
            let firsts = [def.build.as_ref().and_then(|b| b.first()), def.command.first()];
            for name in firsts.into_iter().flatten().filter(|n| !n.contains('{')) {
                if !tools.iter().any(|t| &t.name == name) {
                    tools.push(Tool { name: name.clone(), probe: vec![], hint: None });
                }
            }
        }
        let mut status = Vec::new();
        for tool in tools {
            let program = self.expand(&tool.name, Path::new(""), None);
            let found = which(&program).is_some();
            let version = if found && !tool.probe.is_empty() { probe(&self.expand_all(&tool.probe)) } else { None };
            status.push(ToolStatus { name: tool.name, found, version, hint: tool.hint });
        }
        let missing: Vec<String> = status
            .iter()
            .filter(|t| !t.found)
            .map(|t| match &t.hint {
                Some(hint) => format!("`{}` was not found ({hint})", t.name),
                None => format!("`{}` was not found on PATH", t.name),
            })
            .collect();
        let message = (!missing.is_empty()).then(|| format!("the {eco} runtime is missing: {}", missing.join("; ")));
        ToolchainStatus { eco: eco.into(), ok: missing.is_empty(), tools: status, message }
    }

    fn expand_all(&self, words: &[String]) -> Vec<String> {
        words.iter().map(|w| self.expand(w, Path::new(""), None)).collect()
    }
}

/// A canonical path without Windows' verbatim prefix (`\\?\C:\...`), which scripts and runtimes given it as an
/// argument do not all take.
pub fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path,
    }
}

/// The file a program name resolves to: a path as is, a bare name through PATH.
#[cfg(not(windows))]
pub fn which(program: &str) -> Option<PathBuf> {
    if program.contains('/') {
        return Path::new(program).is_file().then(|| PathBuf::from(program));
    }
    std::env::split_paths(&std::env::var_os("PATH")?).map(|dir| dir.join(program)).find(|p| p.is_file())
}

/// The file a program name resolves to, the way a Windows shell finds it: PATHEXT's extensions (`npm` is npm.cmd),
/// and `python3` / `python` as a real interpreter (AGPU_PYTHON, else the `py` launcher's Python 3, else one on PATH
/// that is not the Store's stub in WindowsApps).
#[cfg(windows)]
pub fn which(program: &str) -> Option<PathBuf> {
    const EXTENSIONS: [&str; 4] = [".exe", ".cmd", ".bat", ".com"];
    let with_extensions = |base: &Path| -> Option<PathBuf> {
        if base.extension().is_some() && base.is_file() {
            return Some(base.to_path_buf());
        }
        EXTENSIONS.iter().map(|e| PathBuf::from(format!("{}{e}", base.display()))).find(|p| p.is_file())
    };
    if program.contains('/') || program.contains('\\') {
        return with_extensions(Path::new(program));
    }
    let python = matches!(program, "python3" | "python");
    if python {
        static PYTHON: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
        let found = PYTHON.get_or_init(|| {
            if let Some(p) = std::env::var_os("AGPU_PYTHON").map(PathBuf::from).filter(|p| p.is_file()) {
                return Some(p);
            }
            let out = Command::new("py").args(["-3", "-c", "import sys; print(sys.executable)"]).stdin(Stdio::null()).output().ok()?;
            let exe = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
            (out.status.success() && exe.is_file()).then_some(exe)
        });
        if found.is_some() {
            return found.clone();
        }
    }
    std::env::split_paths(search_path())
        .filter(|dir| !(python && dir.to_string_lossy().contains("WindowsApps")))
        .find_map(|dir| with_extensions(&dir.join(program)))
}

/// The PATH to search and to give hosts: the process's own, then the folders of the user's and the machine's PATH in
/// the registry that it lacks. A runtime installed after the editor's parent (a shell, Explorer) started is on the
/// registry's PATH only, and `npm` needs `node` on the PATH it runs with.
#[cfg(windows)]
fn search_path() -> &'static std::ffi::OsStr {
    static PATH: std::sync::OnceLock<std::ffi::OsString> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        use std::os::windows::process::CommandExt;
        let own = std::env::var_os("PATH").unwrap_or_default();
        let mut dirs: Vec<PathBuf> = std::env::split_paths(&own).collect();
        let keys = [r"HKCU\Environment", r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment"];
        for key in keys {
            let Ok(out) = Command::new("reg").args(["query", key, "/v", "Path"]).stdin(Stdio::null()).creation_flags(0x0800_0000).output() else { continue };
            let text = String::from_utf8_lossy(&out.stdout);
            // "    Path    REG_EXPAND_SZ    C:\a;%USERPROFILE%\b"
            let Some(value) = text.lines().find_map(|l| l.split_once("REG_EXPAND_SZ").or_else(|| l.split_once("REG_SZ")).map(|(_, v)| v.trim().to_string())) else { continue };
            for dir in value.split(';').filter(|d| !d.is_empty()) {
                let dir = PathBuf::from(expand(dir));
                if !dirs.iter().any(|d| d.as_os_str().eq_ignore_ascii_case(dir.as_os_str())) {
                    dirs.push(dir);
                }
            }
        }
        std::env::join_paths(dirs).unwrap_or(own)
    })
}

/// `%NAME%` replaced by the environment variable's value (left as is when there is none).
#[cfg(windows)]
fn expand(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find('%') {
        let Some(len) = rest[start + 1..].find('%') else { break };
        let name = &rest[start + 1..start + 1 + len];
        out.push_str(&rest[..start]);
        match std::env::var(name) {
            Ok(value) => out.push_str(&value),
            Err(_) => out.push_str(&rest[start..start + len + 2]),
        }
        rest = &rest[start + len + 2..];
    }
    out.push_str(rest);
    out
}

/// A command for a program name of hosts.json: resolved through [`which`] (on Windows that finds `.cmd` scripts and
/// a real Python, which a bare `Command::new` would not, and runs with [`search_path`]).
pub fn program(name: &str) -> Command {
    #[cfg(windows)]
    {
        let mut command = Command::new(which(name).unwrap_or_else(|| PathBuf::from(name)));
        command.env("PATH", search_path());
        command
    }
    #[cfg(not(windows))]
    Command::new(name)
}

fn probe(command: &[String]) -> Option<String> {
    let out = program(&command[0]).args(&command[1..]).stdin(Stdio::null()).output().ok()?;
    let text = if out.stdout.is_empty() { out.stderr } else { out.stdout };
    String::from_utf8_lossy(&text).lines().next().map(|l| l.trim().to_string()).filter(|l| !l.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts_json() {
        let text = r#"{ "$comment": "x",
            "python": { "command": ["python3", "{hosts}/python/host.py"], "mode": "shared" },
            "rust": { "mode": "per-plugin", "build": ["cargo", "build"], "command": ["{plugin}/target/debug/{id}"] },
            "nope": { "command": ["agpu-no-such-runtime"], "toolchain": [{"name": "agpu-no-such-runtime", "hint": "brew install nope"}] },
            "bad": { "mode": "shared" } }"#;
        let mut config = HostsConfig::parse(text).unwrap();
        config.dir = PathBuf::from("/h");
        assert_eq!(config.hosts.len(), 3);
        assert_eq!(config.problems.len(), 1);
        assert_eq!(config.hosts["rust"].mode, HostMode::PerPlugin);
        let plugin = Plugin { id: "hello".into(), eco: "rust".into(), dir: "/p/Editor/hello".into(), manifest: Manifest::default(), raw: Value::Null };
        assert_eq!(config.expand("{plugin}/target/debug/{id}", Path::new("/p"), Some(&plugin)), "/p/Editor/hello/target/debug/hello");
        assert_eq!(config.expand("{hosts}/python/host.py", Path::new("/p"), None), "/h/python/host.py");
        // a library plugin: `{id}` is the id of its plugin.json (a file name), not the id on the bus
        let plugin = Plugin { id: "some-lib/hello".into(), ..plugin };
        assert_eq!((plugin.library(), plugin.local_id()), (Some("some-lib"), "hello"));
        assert_eq!(config.expand("{plugin}/.bin/{id}", Path::new("/p"), Some(&plugin)), "/p/Editor/hello/.bin/hello");
        let missing = config.detect("nope");
        assert!(!missing.ok);
        assert!(missing.message.unwrap().contains("brew install nope"));
        assert!(!config.detect("lisp").ok);
    }

    #[test]
    fn manifest_defaults() {
        let m: Manifest = serde_json::from_str(r#"{"id": "a", "views": [{"id": "main"}], "provides": [{"service": "s"}]}"#).unwrap();
        assert_eq!(m.views[0].title, "");
        assert!(m.uses.is_empty() && m.provides[0].methods.is_empty());
    }
}
