//! The resolver against real folders and real (local, bare) git repositories under the temp folder. Nothing here
//! touches the per-user cache or the network: every run gets its own cache folder.

use agpu_project::{Lock, Options, ProjectFile, ops, resolve_with};
use std::path::{Path, PathBuf};
use std::process::Command;

struct Sandbox {
    root: PathBuf,
}

impl Sandbox {
    fn new(name: &str) -> Sandbox {
        let root = std::env::temp_dir().join(format!("agpu-project-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        Sandbox { root: root.canonicalize().unwrap() }
    }

    fn write(&self, rel: &str, text: &str) -> PathBuf {
        let path = self.root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    fn dir(&self, rel: &str) -> PathBuf {
        let path = self.root.join(rel);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    fn options(&self) -> Options {
        Options { cache_dir: self.root.join("cache"), shelf: agpu_project::Shelf::of(&self.root.join("home"), &self.root.join("shipped")), ..Options::default() }
    }

    /// A library folder with a component, as `<root>/<rel>`.
    fn library(&self, rel: &str, name: &str, libraries: &str) -> PathBuf {
        self.write(&format!("{rel}/agpu.json"), &format!("{{ \"name\": \"{name}\", \"version\": \"1.0.0\", \"libraries\": {{ {libraries} }} }}"));
        self.write(&format!("{rel}/Code/{name}.gs"), "public sealed class Thing : GpuComponent { }\n");
        self.root.join(rel)
    }

    fn git(&self, dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"])
            .args(args)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// Commits everything in a work folder and mirrors it into `<root>/<name>.git` (bare). Returns the commit.
    fn publish(&self, work: &Path, bare: &str, message: &str) -> String {
        if !work.join(".git").exists() {
            self.git(work, &["init", "--quiet", "-b", "main"]);
        }
        self.git(work, &["add", "-A"]);
        self.git(work, &["commit", "--quiet", "-m", message]);
        let bare_dir = self.root.join(bare);
        if bare_dir.exists() {
            self.git(&bare_dir, &["fetch", "--quiet", &work.to_string_lossy(), "+refs/heads/*:refs/heads/*", "+refs/tags/*:refs/tags/*"]);
        } else {
            self.git(&self.root, &["clone", "--quiet", "--bare", &work.to_string_lossy(), &bare_dir.to_string_lossy()]);
        }
        self.git(work, &["rev-parse", "HEAD"])
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_project_without_agpu_json_has_no_libraries_and_gets_no_files() {
    let s = Sandbox::new("plain");
    let project = s.dir("game");
    let r = resolve_with(&project, &s.options());
    assert!(r.ok() && r.libraries.is_empty());
    assert_eq!(r.project_name, "game");
    assert_eq!(std::fs::read_dir(&project).unwrap().count(), 0, "nothing may be written into a project without agpu.json");
}

#[test]
fn path_libraries_resolve_in_place_and_transitively() {
    let s = Sandbox::new("path");
    let a = s.library("libs/alpha", "alpha", "\"beta\": \"path:../beta\"");
    let b = s.library("libs/beta", "beta", "");
    s.write("libs/beta/Editor/tool/plugin.json", r#"{ "id": "tool", "host": "python", "views": [{ "id": "main" }], "assetSources": [{ "kind": "folder" }], "importers": [{ "formats": ["fbx", "obj"] }] }"#);
    s.write("libs/beta/Assets/logo.png", "png");
    let project = s.dir("game");
    s.write("game/agpu.json", r#"{ "name": "game", "libraries": { "alpha": "path:../libs/alpha" } }"#);
    let r = resolve_with(&project, &s.options());
    assert!(r.ok(), "{:?}", r.errors);
    let names: Vec<&str> = r.libraries.iter().map(|l| l.name.as_str()).collect();
    assert_eq!(names, ["alpha", "beta"]);
    assert_eq!(r.libraries[0].dir, a);
    assert_eq!(r.libraries[1].dir, b);
    assert!(r.libraries[0].direct && !r.libraries[1].direct);
    assert_eq!(r.libraries[1].required_by, ["alpha"]);
    assert_eq!(r.libraries[0].uses, ["beta"]);
    assert_eq!(r.code_roots().len(), 2);
    assert_eq!(r.editor_roots(), [("beta".to_string(), b.join("Editor"))]);

    let lock = Lock::load(&project);
    assert_eq!(lock.libraries.len(), 2);
    assert_eq!(lock.get("beta").unwrap().source, "path:../beta");
    assert_eq!(lock.get("beta").unwrap().rev, None);
    let generated: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(project.join(".sgpu/libraries.json")).unwrap()).unwrap();
    assert_eq!(generated["libraries"][0]["code"], a.join("Code").to_string_lossy().as_ref());
    assert_eq!(generated["libraries"][0]["editor"], serde_json::Value::Null);
    assert_eq!(generated["libraries"][1]["assets"], b.join("Assets").to_string_lossy().as_ref());

    // a second run changes no file
    let stamp = |p: &str| std::fs::metadata(project.join(p)).unwrap().modified().unwrap();
    let before = (stamp("agpu.lock"), stamp(".sgpu/libraries.json"));
    std::thread::sleep(std::time::Duration::from_millis(20));
    assert!(resolve_with(&project, &s.options()).ok());
    assert_eq!(before, (stamp("agpu.lock"), stamp(".sgpu/libraries.json")));

    let listing = ops::list(&project, &s.options());
    let beta = &listing.rows[1].contributions;
    assert_eq!(beta.components, ["Thing"]);
    assert_eq!(beta.plugins[0].id, "beta/tool");
    assert_eq!(beta.plugins[0].sources, ["folder"]);
    assert_eq!(beta.plugins[0].importers, ["fbx", "obj"]);
    assert_eq!(beta.assets, 1);
    let text = ops::format_listing(&listing);
    assert!(text.contains("plugins: beta/tool (python)") && text.contains("asset sources: folder") && text.contains("required by: alpha"), "{text}");
}

#[test]
fn two_versions_of_one_library_are_an_error_that_names_both_requirers() {
    let s = Sandbox::new("conflict");
    s.library("libs/alpha", "alpha", "\"shared\": \"path:../shared-new\"");
    s.library("libs/shared-old", "shared", "");
    s.library("libs/shared-new", "shared", "");
    let project = s.dir("game");
    s.write("game/agpu.json", r#"{ "name": "game", "libraries": { "shared": "path:../libs/shared-old", "alpha": "path:../libs/alpha" } }"#);
    let r = resolve_with(&project, &s.options());
    assert_eq!(r.errors.len(), 1, "{:?}", r.errors);
    let e = &r.errors[0];
    assert!(e.contains("`shared` is required in two versions"), "{e}");
    assert!(e.contains("`path:../libs/shared-old` by `game`") && e.contains("`path:../shared-new` by `alpha`"), "{e}");
    assert!(!project.join("agpu.lock").exists(), "a failed resolve writes no lock");

    // the same folder through two different relative paths is one version
    s.write("libs/alpha/agpu.json", r#"{ "name": "alpha", "libraries": { "shared": "path:../../libs/shared-old" } }"#);
    let r = resolve_with(&project, &s.options());
    assert!(r.ok(), "{:?}", r.errors);
    assert_eq!(r.library("shared").unwrap().required_by, ["game", "alpha"]);
}

#[test]
fn bad_entries_say_what_is_wrong() {
    let s = Sandbox::new("bad");
    s.library("libs/alpha", "alpha", "");
    s.dir("libs/empty");
    let project = s.dir("game");
    s.write(
        "game/agpu.json",
        r#"{ "libraries": { "wrong-name": "path:../libs/alpha", "empty": "path:../libs/empty", "gone": "path:../libs/gone", "odd": "npm:odd", "Bad Name": "path:../libs/alpha" } }"#,
    );
    let r = resolve_with(&project, &s.options());
    let all = r.errors.join("\n");
    assert_eq!(r.errors.len(), 5, "{all}");
    assert!(all.contains("is the library `alpha`, not `wrong-name`"), "{all}");
    assert!(all.contains("is not a library: it has no agpu.json"), "{all}");
    assert!(all.contains("libs/gone does not exist"), "{all}");
    assert!(all.contains("`npm:odd` is not a library source"), "{all}");
    assert!(all.contains("library `Bad Name` (required by `game`)"), "{all}");
    s.write("game/agpu.json", "{ \"libraries\": ");
    assert!(resolve_with(&project, &s.options()).errors[0].contains("agpu.json: line 1"));
}

#[test]
fn git_libraries_are_fetched_pinned_and_updated() {
    let s = Sandbox::new("git");
    let work = s.library("work/gamma", "gamma", "");
    let first = s.publish(&work, "gamma.git", "one");
    s.git(&work, &["tag", "v1"]);
    s.publish_tag(&work, "gamma.git");
    let url = s.root.join("gamma.git").to_string_lossy().into_owned();
    let project = s.dir("game");
    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "gamma": "git:{url}#main" }} }}"#));
    let options = s.options();

    let r = resolve_with(&project, &options);
    assert!(r.ok(), "{:?}", r.errors);
    let gamma = r.library("gamma").unwrap();
    assert_eq!(gamma.rev.as_deref(), Some(first.as_str()));
    assert_eq!(gamma.dir, options.cache_dir.join("gamma").join(&first));
    assert!(gamma.dir.join("Code/gamma.gs").is_file() && !gamma.dir.join(".git").exists());
    assert_eq!(r.fetched, ["gamma"]);
    let lock = Lock::load(&project);
    let locked = lock.get("gamma").unwrap();
    assert_eq!(locked.rev.as_deref(), Some(first.as_str()));
    assert!(locked.hash.as_deref().unwrap().starts_with("sha256:") && locked.hash == gamma.hash);
    assert_eq!(locked.source, format!("git:{url}#main"));

    // the repository moves on: the project stays where it is pinned, without git
    s.write("work/gamma/Code/More.gs", "public sealed class More : GpuComponent { }\n");
    let second = s.publish(&work, "gamma.git", "two");
    assert_ne!(first, second);
    let r = resolve_with(&project, &Options { offline: true, ..options.clone() });
    assert!(r.ok() && r.fetched.is_empty());
    assert_eq!(r.library("gamma").unwrap().rev.as_deref(), Some(first.as_str()));

    // an empty cache: the pinned commit is fetched again, not the newest; offline says why it cannot
    std::fs::remove_dir_all(&options.cache_dir).unwrap();
    let offline = resolve_with(&project, &Options { offline: true, ..options.clone() });
    assert!(offline.errors[0].contains("is not in the cache") && offline.errors[0].contains("offline"), "{:?}", offline.errors);
    let r = resolve_with(&project, &options);
    assert!(r.ok(), "{:?}", r.errors);
    assert_eq!(r.library("gamma").unwrap().rev.as_deref(), Some(first.as_str()));
    assert!(!r.library("gamma").unwrap().dir.join("Code/More.gs").exists());

    // update pins the newest commit of the branch
    let (changes, r) = ops::update(&project, Some("gamma"), &options).unwrap();
    assert!(r.ok(), "{:?}", r.errors);
    assert_eq!(r.library("gamma").unwrap().rev.as_deref(), Some(second.as_str()));
    assert!(r.library("gamma").unwrap().dir.join("Code/More.gs").is_file());
    assert_eq!(changes.len(), 1);
    assert_eq!(Lock::load(&project).get("gamma").unwrap().rev.as_deref(), Some(second.as_str()));
    assert!(ops::update(&project, Some("nope"), &options).unwrap_err().contains("no library `nope`"));

    // a tag, and a revision that does not exist
    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "gamma": "git:{url}#v1" }} }}"#));
    let r = resolve_with(&project, &options);
    assert_eq!(r.library("gamma").unwrap().rev.as_deref(), Some(first.as_str()));
    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "gamma": "git:{url}#v9" }} }}"#));
    let r = resolve_with(&project, &options);
    assert!(r.errors[0].contains("has no tag, branch or commit `v9`"), "{:?}", r.errors);
    assert_eq!(Lock::load(&project).get("gamma").unwrap().source, format!("git:{url}#v1"), "a failed resolve keeps the lock");

    // a lock whose hash does not match what the commit holds
    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "gamma": "git:{url}#v1" }} }}"#));
    let lock_text = std::fs::read_to_string(project.join("agpu.lock")).unwrap();
    let hash = Lock::load(&project).get("gamma").unwrap().hash.clone().unwrap();
    std::fs::write(project.join("agpu.lock"), lock_text.replace(&hash, "sha256:0000")).unwrap();
    std::fs::remove_dir_all(&options.cache_dir).unwrap();
    let r = resolve_with(&project, &options);
    assert!(r.errors[0].contains("does not have the content agpu.lock recorded"), "{:?}", r.errors);
}

impl Sandbox {
    fn publish_tag(&self, work: &Path, bare: &str) {
        self.git(&self.root.join(bare), &["fetch", "--quiet", &work.to_string_lossy(), "+refs/tags/*:refs/tags/*"]);
    }
}

#[test]
fn git_libraries_bring_their_own_dependencies_and_conflicts_name_revisions() {
    let s = Sandbox::new("gitdeps");
    let base = s.library("work/base", "base", "");
    let v1 = s.publish(&base, "base.git", "one");
    s.git(&base, &["tag", "v1"]);
    s.write("work/base/Code/Two.gs", "// two\n");
    let v2 = s.publish(&base, "base.git", "two");
    s.git(&base, &["tag", "v2"]);
    s.publish_tag(&base, "base.git");
    let base_url = s.root.join("base.git").to_string_lossy().into_owned();
    let top = s.library("work/top", "top", &format!("\"base\": \"git:{base_url}#v1\""));
    s.publish(&top, "top.git", "one");
    let top_url = s.root.join("top.git").to_string_lossy().into_owned();
    let project = s.dir("game");
    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "top": "git:{top_url}" }} }}"#));
    let options = s.options();
    let r = resolve_with(&project, &options);
    assert!(r.ok(), "{:?}", r.errors);
    assert_eq!(r.library("base").unwrap().rev.as_deref(), Some(v1.as_str()));
    assert_eq!(r.library("base").unwrap().required_by, ["top"]);
    assert_eq!(Lock::load(&project).libraries.len(), 2);

    s.write("game/agpu.json", &format!(r#"{{ "name": "game", "libraries": {{ "top": "git:{top_url}", "base": "git:{base_url}#v2" }} }}"#));
    let r = resolve_with(&project, &options);
    let e = r.errors.join("\n");
    assert!(e.contains("`base` is required in two versions") && e.contains("#v2` by `game`") && e.contains("#v1` by `top`"), "{e}");
    let _ = v2;
}

#[test]
fn add_remove_and_the_commands() {
    let s = Sandbox::new("ops");
    s.library("libs/alpha", "alpha", "");
    let work = s.library("work/gamma", "gamma", "");
    let commit = s.publish(&work, "gamma.git", "one");
    let url = s.root.join("gamma.git").to_string_lossy().into_owned();
    let project = s.dir("game");
    let options = s.options();

    // a project without agpu.json gets one
    let said = ops::run_command(&project, "library.add", &["path:../libs/alpha"], &options).unwrap();
    assert!(said.starts_with("added library `alpha`"), "{said}");
    let file = ProjectFile::load(&project).unwrap();
    assert_eq!(file.libraries(), [("alpha".to_string(), "path:../libs/alpha".to_string())]);
    assert_eq!(file.name(), Some("game"));

    let said = ops::run_command(&project, "library.add", &[&format!("git:{url}")], &options).unwrap();
    assert!(said.contains("added library `gamma` at ") && said.contains(&commit[..10]), "{said}");
    assert_eq!(Lock::load(&project).libraries.len(), 2);
    let list = ops::run_command(&project, "library.list", &[], &options).unwrap();
    assert!(list.contains("alpha 1.0.0  path:../libs/alpha") && list.contains(&format!("gamma 1.0.0  git:{url} @ {}", &commit[..10])), "{list}");

    // failures leave agpu.json as it was
    let before = std::fs::read_to_string(project.join("agpu.json")).unwrap();
    assert!(ops::run_command(&project, "library.add", &["path:../libs/nope"], &options).unwrap_err().contains("does not exist"));
    assert!(ops::run_command(&project, "library.add", &["path:../work/gamma"], &options).unwrap_err().contains("already uses `gamma`"));
    assert!(ops::run_command(&project, "library.add", &[], &options).unwrap_err().starts_with("usage:"));
    assert_eq!(before, std::fs::read_to_string(project.join("agpu.json")).unwrap());

    assert!(ops::run_command(&project, "library.update", &[], &options).unwrap().contains("newest revision"));
    assert!(ops::run_command(&project, "library.remove", &["alpha"], &options).unwrap().contains("removed library `alpha`; 1 left"));
    assert!(ops::run_command(&project, "library.remove", &["alpha"], &options).unwrap_err().contains("no library `alpha` (it has: gamma)"));
    assert!(ops::run_command(&project, "library.remove", &["gamma"], &options).is_ok());
    assert!(!project.join("agpu.lock").exists(), "no libraries: no lock");
    assert_eq!(ops::run_command(&project, "library.resolve", &[], &options).unwrap(), "0 libraries resolved");
    let generated: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(project.join(".sgpu/libraries.json")).unwrap()).unwrap();
    assert_eq!(generated["libraries"].as_array().unwrap().len(), 0);
}

#[test]
fn the_command_line() {
    let s = Sandbox::new("cli");
    s.library("libs/alpha", "alpha", "");
    let project = s.dir("game");
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_agpu")).args(args).arg("--project").arg(&project).env("AGPU_LIBRARIES_DIR", s.root.join("cache")).output().unwrap();
        (out.status.code().unwrap(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
    };
    let (code, out, _) = run(&["library", "add", "path:../libs/alpha"]);
    assert_eq!(code, 0);
    assert!(out.contains("added library `alpha`"), "{out}");
    let (code, out, _) = run(&["library", "list", "--json"]);
    assert_eq!(code, 0);
    let json: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(json["ok"], true);
    assert_eq!(json["libraries"][0]["name"], "alpha");
    assert_eq!(json["libraries"][0]["components"][0], "Thing");
    let (code, out, _) = run(&["resolve"]);
    assert_eq!((code, out.trim()), (0, "1 libraries resolved: alpha"));
    let (code, _, err) = run(&["library", "add", "path:../libs/none"]);
    assert_eq!(code, 1);
    assert!(err.contains("error:") && err.contains("does not exist"), "{err}");
    assert_eq!(run(&["library", "frobnicate"]).0, 2);
    assert_eq!(run(&["library", "remove"]).0, 2);
    let (code, out, _) = run(&["library", "remove", "alpha", "--json"]);
    assert_eq!(code, 0);
    assert_eq!(serde_json::from_str::<serde_json::Value>(&out).unwrap()["libraries"].as_array().unwrap().len(), 0);
}

#[test]
fn library_code_changes_reach_the_project_through_the_stamp() {
    let s = Sandbox::new("stamp");
    let alpha = s.library("libs/alpha", "alpha", "");
    s.write("libs/noCode/agpu.json", r#"{ "name": "nocode" }"#);
    let project = s.dir("game");
    s.write("game/agpu.json", r#"{ "name": "game", "libraries": { "alpha": "path:../libs/alpha", "nocode": "path:../libs/noCode" } }"#);
    let options = s.options();
    assert!(resolve_with(&project, &options).ok());
    let stamp = project.join(agpu_project::CODE_STAMP);
    let first = std::fs::read_to_string(&stamp).unwrap();
    assert!(first.starts_with("// Generated by the agpu resolver") && first.contains("\n// alpha ") && !first.contains("nocode"), "{first}");
    assert!(first.lines().all(|l| l.starts_with("//")), "the stamp declares nothing");

    // the watcher: an edit in the library's Code rewrites the stamp; other files of the library do not
    let watch = agpu_project::CodeWatch::start(&project, &options, std::time::Duration::from_millis(40));
    std::thread::sleep(std::time::Duration::from_millis(150));
    std::fs::write(alpha.join("notes.txt"), "not code").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));
    assert_eq!(watch.poll(), []);
    std::fs::write(alpha.join("Code/alpha.gs"), "public sealed class Thing : GpuComponent { [State] public float New; }\n").unwrap();
    assert_eq!(watch.wait(std::time::Duration::from_secs(10)), Some(agpu_project::WatchEvent::CodeChanged));
    let second = std::fs::read_to_string(&stamp).unwrap();
    assert_ne!(first, second);

    // a change of agpu.json resolves again: without libraries that have code the stamp goes
    s.write("game/agpu.json", r#"{ "name": "game", "libraries": { "nocode": "path:../libs/noCode" } }"#);
    assert_eq!(watch.wait(std::time::Duration::from_secs(10)), Some(agpu_project::WatchEvent::Resolved(vec![])));
    assert!(!stamp.exists());
    // a file of the project's own with that name is never removed
    std::fs::write(&stamp, "// mine\n").unwrap();
    assert!(resolve_with(&project, &options).ok());
    assert!(stamp.exists());
}

/// A library with one editor part and one component.
fn tool(s: &Sandbox, rel: &str, name: &str, version: &str) -> PathBuf {
    s.write(&format!("{rel}/agpu.json"), &format!(r#"{{ "name": "{name}", "version": "{version}" }}"#));
    s.write(&format!("{rel}/Code/{name}.gs"), "public sealed class Thing : GpuComponent { }\n");
    s.write(&format!("{rel}/Editor/panel/plugin.json"), r#"{ "id": "panel", "host": "python" }"#);
    s.root.join(rel)
}

#[test]
fn the_nearest_copy_of_a_name_wins() {
    let s = Sandbox::new("nearest");
    let game = s.dir("game");
    s.write("game/agpu.json", r#"{ "name": "game", "libraries": ["world"] }"#);
    let found = || {
        let r = resolve_with(&game, &s.options());
        assert!(r.ok(), "{:?}", r.errors);
        let l = r.library("world").unwrap().clone();
        (l.dir, l.place, l.hides.len())
    };
    let missing = resolve_with(&game, &s.options());
    assert!(missing.ok() && missing.missing[0].0 == "world" && missing.missing[0].1.contains("isn't on this computer"), "{:?}", missing.missing);
    let shipped = tool(&s, "shipped/world", "world", "1");
    assert_eq!(found(), (shipped, "shipped".into(), 0));
    let mine = tool(&s, "home/libraries/world", "world", "2");
    assert_eq!(found(), (mine, "your libraries".into(), 1));
    let team = tool(&s, "team/world", "world", "3");
    s.write("home/settings.json", &format!(r#"{{ "libraryFolders": ["{}"] }}"#, s.root.join("team").display()));
    assert_eq!(found().0, team);
    let local = tool(&s, "game/Libraries/world", "world", "4");
    assert_eq!(found(), (local, "this project".into(), 3));
    let editor = tool(&s, "game/Editor/world", "world", "5");
    assert_eq!(found().0, editor);
    // a copy in ./Editor is on without being listed, and is not a part of the project's own editor code
    s.write("game/agpu.json", r#"{ "name": "game" }"#);
    assert_eq!(found().0, editor);
    assert!(agpu_project::parts(&game.join("Editor")).is_empty());
    std::fs::remove_file(game.join("agpu.json")).unwrap();
    assert_eq!(found().0, editor);
    assert!(!game.join("agpu.lock").exists());
}

#[test]
fn only_the_editor_half_can_be_replaced() {
    let s = Sandbox::new("half");
    let (game, library) = (s.dir("game"), tool(&s, "shipped/world", "world", "1"));
    s.write("game/agpu.json", r#"{ "libraries": ["world"] }"#);
    s.write("game/Editor/world/panel/plugin.json", r#"{ "id": "panel", "host": "node" }"#);
    s.write("game/Editor/my-part/plugin.json", r#"{ "id": "my-part", "host": "lua" }"#);
    s.write("game/Editor/alone/a/plugin.json", r#"{ "id": "a", "host": "lua" }"#);
    let r = resolve_with(&game, &s.options());
    assert!(r.ok(), "{:?}", r.errors);
    let l = r.library("world").unwrap();
    assert_eq!((l.editor_dir().unwrap(), l.code_dir().unwrap()), (game.join("Editor/world"), library.join("Code")));
    assert_eq!(r.editor_roots(), [("world".to_string(), game.join("Editor/world")), ("alone".to_string(), game.join("Editor/alone"))]);
    let own: Vec<(String, String)> = agpu_project::parts(&game.join("Editor")).into_iter().map(|p| (p.dir.file_name().unwrap().to_string_lossy().into_owned(), p.host)).collect();
    assert_eq!(own, [("my-part".to_string(), "lua".to_string())]);
}

#[test]
fn always_on_tools_bring_no_game_code() {
    let s = Sandbox::new("always");
    let game = s.dir("game");
    tool(&s, "home/libraries/lab", "lab", "1");
    s.write("home/settings.json", r#"{ "alwaysOn": ["lab", "gone"] }"#);
    let r = resolve_with(&game, &s.options());
    assert!(r.ok(), "{:?}", r.errors);
    let l = r.library("lab").unwrap();
    assert!(l.always_on && l.editor_dir().is_some() && l.code_dir().is_none());
    s.write("game/agpu.json", r#"{ "libraries": ["lab"] }"#);
    let r = resolve_with(&game, &s.options());
    let l = r.library("lab").unwrap();
    assert!(!l.always_on && l.code_dir().is_some());
}

#[test]
fn libraries_are_added_and_removed_by_name() {
    let s = Sandbox::new("byname");
    let game = s.dir("game");
    tool(&s, "shipped/lab", "lab", "1");
    ops::add(&game, "lab", &s.options()).unwrap();
    assert_eq!(ProjectFile::load(&game).unwrap().get("libraries"), Some(serde_json::json!(["lab"])));
    assert!(ops::add(&game, "nope", &s.options()).is_err());
    assert_eq!(ProjectFile::load(&game).unwrap().libraries().len(), 1);
    ops::remove(&game, "lab", &s.options()).unwrap();
    assert!(ProjectFile::load(&game).unwrap().libraries().is_empty());
}
