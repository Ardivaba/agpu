//! The window's root: the open project's [`Shell`] and, over it, the project pages (the project list shown at start
//! and from the toolbar, "New project", an error, "Opening ...").
//!
//! Switching project (or scene) happens here, in the same window and process: the shell entity is dropped, which
//! writes the scene document and the layout and drops the game, its views and the bus hub (the hub shuts its host
//! processes down and kills what is left); the frame after the old shell is really gone, the new project's game is
//! loaded and a new shell is made. The runtime's context (the GPU device) is made once and kept. Every project-bound
//! thing lives in a Shell field, so nothing has to be reset by hand and nothing of the old project stays.
//!
//! The test script's clock and loop are here too, so a `--script` goes on across switches and works on the pages.
use crate::project::{self, NewProject, ProjectInfo, Recent, Request, Template};
use crate::shell::{ACCENT, BAD, BG, DIM, GOOD, LINE, PANEL, RAISED, Shell, TEXT, WARN};
use crate::{Mode, Options};
use gpui::{AnyElement, Context, Entity, FocusHandle, KeyDownEvent, SharedString, Task, WeakEntity, Window, div, img, prelude::*, px, rgb};
use std::path::PathBuf;
use std::time::Instant;

#[derive(Clone, Debug, PartialEq)]
enum Page {
    /// The project's shell is what the window shows.
    None,
    Projects,
    New,
    Error { title: String, detail: String, retry: Option<(PathBuf, Option<String>)> },
    Opening(String),
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Field {
    Path,
    Name,
    Location,
}

/// A switch in progress.
struct Pending {
    info: ProjectInfo,
    scene: Option<String>,
    /// Frames since it was asked for: the old shell is dropped in the first, the game is loaded once it is gone.
    frames: u32,
    children_before: Vec<u32>,
    closed: Option<String>,
}

struct RecentRow {
    recent: Recent,
    exists: bool,
    thumbnail: Option<PathBuf>,
}

pub struct Root {
    options: Options,
    context: Option<agpu::Context>,
    shell: Option<Entity<Shell>>,
    info: Option<ProjectInfo>,
    closing: Option<WeakEntity<Shell>>,
    pending: Option<Pending>,
    page: Page,
    page_was_open: bool,
    prompt_was_open: bool,
    /// A project being made on a worker thread (the request, its result, when it started), and the page under it.
    creating: Option<(NewProject, std::sync::mpsc::Receiver<Result<PathBuf, String>>, Instant)>,
    page_before_create: Option<Page>,
    focus: FocusHandle,
    /// Lines for the project page (a command that could not run).
    notes: Vec<String>,
    recent: Vec<RecentRow>,

    // the fields of the pages: the text boxes (text_input.rs; Path, Name, Location) and what they hold
    inputs: Vec<gpui::Entity<crate::text_input::TextInput>>,
    /// The field to give the keyboard to in the next frame (a page just opened, Tab).
    focus_wanted: Option<Field>,
    field: Field,
    path: String,
    name: String,
    location: String,
    /// 0 = Empty, n = the n-th example.
    template: usize,
    plugins: Vec<bool>,
    create_error: Option<String>,

    started: Instant,
    next_action: usize,
    quitting: bool,
    /// `--save` / `--discard` of the command being handled: what a request that leaves the scene does with
    /// unsaved edits.
    unsaved: Option<project::Unsaved>,
    opened: u32,
    errors: u32,
    dialog: Option<Task<()>>,
    /// The open project's picture for the project list: when it is due, when it was asked for, the window
    /// screenshot's file and the small picture made from it.
    thumbnail: Option<(Instant, Option<Instant>, PathBuf, PathBuf)>,
}

impl Root {
    /// `start`: the project named on the command line, if one was.
    pub fn new(options: Options, start: Option<(PathBuf, Option<String>)>, cx: &mut Context<Self>) -> Self {
        let mut root = Root {
            options,
            context: None,
            shell: None,
            info: None,
            closing: None,
            pending: None,
            page: Page::Projects,
            page_was_open: false,
            prompt_was_open: false,
            creating: None,
            page_before_create: None,
            focus: cx.focus_handle(),
            notes: Vec::new(),
            recent: Vec::new(),
            inputs: (0..3)
                .map(|_| {
                    cx.new(|cx| {
                        let mut input = crate::text_input::TextInput::new("", cx);
                        input.height = 30.0;
                        input
                    })
                })
                .collect(),
            focus_wanted: Some(Field::Path),
            field: Field::Path,
            path: String::new(),
            name: String::new(),
            location: String::new(),
            template: 0,
            plugins: vec![false; project::plugin_templates().len()],
            create_error: None,
            started: Instant::now(),
            next_action: 0,
            quitting: false,
            unsaved: None,
            opened: 0,
            errors: 0,
            dialog: None,
            thumbnail: None,
        };
        root.refresh_recent();
        if let Some((path, scene)) = start {
            project::request(Request::Open { path, scene });
        }
        root
    }

    fn refresh_recent(&mut self) {
        self.recent = project::recents()
            .into_iter()
            .map(|recent| {
                let thumbnail = Some(project::thumbnail_of(&recent.path)).filter(|t| t.is_file());
                RecentRow { exists: recent.path.is_dir(), thumbnail, recent }
            })
            .collect();
    }

    fn show(&mut self, page: Page) {
        if page == Page::Projects {
            self.refresh_recent();
            self.field = Field::Path;
            self.focus_wanted = Some(Field::Path);
        }
        if page == Page::New {
            if self.location.is_empty() {
                self.location = project::new_location().display().to_string();
            }
            self.field = Field::Name;
            self.focus_wanted = Some(Field::Name);
        }
        self.page = page;
    }

    fn fail(&mut self, title: String, detail: String, retry: Option<(PathBuf, Option<String>)>) {
        eprintln!("agpu-editor: {title}\n{detail}");
        self.errors += 1;
        self.page = Page::Error { title, detail, retry };
    }

    /// The page to go back to: the project when one is open, else the project list.
    fn back(&mut self) {
        if self.shell.is_some() { self.page = Page::None } else { self.show(Page::Projects) }
    }

    fn say(&mut self, text: String, cx: &mut Context<Self>) {
        eprintln!("agpu-editor: {text}");
        if let Some(shell) = &self.shell {
            shell.update(cx, |shell, _| shell.log("editor", "warn", text.clone()));
        }
        self.notes.push(text);
        let extra = self.notes.len().saturating_sub(4);
        self.notes.drain(..extra);
    }

    /// Before the open scene is left (another project or scene, close, quit): its unsaved edits are saved or
    /// discarded as the command said (`--save`, `--discard`). With neither, a test run refuses and says so (an
    /// agent has to choose); with a person at the window the editor asks Save / Discard / Cancel and the request
    /// comes again from the answer. True: go on.
    fn may_leave(&mut self, request: &Request, cx: &mut Context<Self>) -> bool {
        let choice = self.unsaved.take();
        let Some(shell) = self.shell.clone() else { return true };
        let state = shell.read(cx).state.clone();
        if !state.is_dirty() {
            return true;
        }
        let edits = state.unsaved_edits();
        // the request as a command, for the message and for the buttons
        let command = match request {
            Request::Open { path, scene: Some(scene) } => format!("project.open {} --scene {scene}", path.display()),
            Request::Open { path, scene: None } => format!("project.open {}", path.display()),
            Request::Scene(arg) => format!("scene.open {arg}"),
            Request::Close => "project.close".to_string(),
            Request::Quit => "editor.quit".to_string(),
            Request::Create(new) => new.to_command(),
            _ => "project.new".to_string(),
        };
        match choice {
            Some(project::Unsaved::Save) => match state.save_now() {
                Ok(saved) => {
                    eprintln!("agpu-editor: {command}: saved {}", saved.map(|p| p.display().to_string()).unwrap_or_else(|| "(the file already says the same)".into()));
                    true
                }
                Err(why) => {
                    self.say(format!("{command}: not done, the scene could not be saved: {why}"), cx);
                    false
                }
            },
            Some(project::Unsaved::Discard) => {
                eprintln!("agpu-editor: {command}: {edits} unsaved edit(s) discarded");
                state.discard_unsaved();
                true
            }
            None if project::unattended() => {
                self.say(format!("{command}: refused, the scene has {edits} unsaved edit(s): add --save or --discard (or run scene.save / scene.revert --discard first)"), cx);
                false
            }
            None => {
                shell.update(cx, |shell, _| {
                    shell.ask(
                        format!("The scene has {edits} unsaved edit{}.", if edits == 1 { "" } else { "s" }),
                        vec![("Save".into(), format!("{command} --save")), ("Discard".into(), format!("{command} --discard")), ("Cancel".into(), String::new())],
                    )
                });
                false
            }
        }
    }

    /// The window's close button: true = close now. With unsaved edits the editor asks first.
    pub fn should_close(&mut self, cx: &mut Context<Self>) -> bool {
        if self.quitting || self.may_leave(&Request::Quit, cx) {
            if let Some(shell) = &self.shell {
                shell.read(cx).state.discard_unsaved();
            }
            // the window closes, then the application ends: nothing is left to ask
            project::TERMINATE_OK.store(true, std::sync::atomic::Ordering::Relaxed);
            return true;
        }
        false
    }

    fn handle(&mut self, request: Request, cx: &mut Context<Self>) {
        if let Request::Unsaved(choice) = request {
            self.unsaved = Some(choice);
            return;
        }
        if matches!(request, Request::Open { .. } | Request::Scene(_) | Request::Create(_) | Request::Close | Request::Quit) && !self.may_leave(&request, cx) {
            return;
        }
        self.unsaved = None;
        match request {
            Request::Unsaved(_) => {}
            Request::Quit => self.quit(cx),
            Request::Open { path, scene } => match project::detect(&path) {
                // a folder that is no project never costs the open project: it stays as it is under the message
                Err(why) => self.fail(format!("Cannot open {}", path.display()), why, None),
                Ok(info) => self.begin(info, scene),
            },
            Request::Scene(arg) => {
                let Some(info) = self.info.clone() else { return self.say("scene.open: no project is open".into(), cx) };
                // read the project again: its scenes may have changed on disk
                match project::detect(&info.root) {
                    Ok(fresh) => self.begin(fresh, Some(arg)),
                    Err(why) => self.fail(format!("Cannot open the scene {arg}"), why, None),
                }
            }
            Request::Projects => self.show(Page::Projects),
            Request::NewPage => {
                self.create_error = None;
                self.show(Page::New)
            }
            Request::Create(new) => {
                // the copy of a template or an example can be large: a worker thread makes the project
                let (send, result) = std::sync::mpsc::channel();
                let job = new.clone();
                let _ = std::thread::Builder::new().name("project.new".into()).spawn(move || drop(send.send(project::create(&job))));
                self.creating = Some((new.clone(), result, Instant::now()));
                self.page_before_create = Some(std::mem::replace(&mut self.page, Page::Opening(format!("Creating {} ...", new.name.trim()))));
            }
            Request::Close => {
                if let Some(shell) = self.shell.take() {
                    eprintln!("agpu-editor: closing {}", self.info.as_ref().map(|i| i.root.display().to_string()).unwrap_or_default());
                    self.closing = Some(shell.downgrade());
                    self.info = None;
                }
                self.show(Page::Projects);
            }
            Request::Reveal => match &self.info {
                Some(info) if project::background() => self.say(format!("project.reveal: {} (the Finder is not opened in a test run)", info.root.display()), cx),
                Some(info) => cx.reveal_path(&info.root),
                None => self.say("project.reveal: no project is open".into(), cx),
            },
            Request::OpenDialog => {
                if project::background() {
                    return self.say("project.open-folder: the folder dialog is not opened in a test run; use project.open <folder>".into(), cx);
                }
                let paths = cx.prompt_for_paths(gpui::PathPromptOptions { files: false, directories: true, multiple: false, prompt: Some("Open project".into()) });
                self.dialog = Some(cx.spawn(async move |_, _| {
                    if let Ok(Ok(Some(paths))) = paths.await {
                        if let Some(path) = paths.into_iter().next() {
                            project::request(Request::Open { path, scene: None });
                        }
                    }
                }));
            }
            Request::Say(text) => self.say(text, cx),
        }
    }

    /// Starts a switch to `info` (the same project again for another scene). A scene that does not exist is said
    /// before anything is closed.
    fn begin(&mut self, info: ProjectInfo, scene: Option<String>) {
        if let Some(Err(why)) = scene.as_deref().filter(|s| !s.is_empty()).map(|arg| project::resolve_scene(&info, arg)) {
            return self.fail(format!("Cannot open the scene {}", scene.unwrap_or_default()), why, None);
        }
        let what = match &scene {
            Some(scene) => format!("Opening {} ({scene}) ...", info.name),
            None => format!("Opening {} ...", info.name),
        };
        self.page = Page::Opening(what);
        self.pending = Some(Pending { info, scene, frames: 0, children_before: Vec::new(), closed: None });
    }

    /// The project being made on its worker thread: when it is there, it opens; when it failed, the form says why.
    fn created(&mut self, cx: &mut Context<Self>) {
        let Some((_, result, started)) = &self.creating else { return };
        let result = match result.try_recv() {
            Ok(result) => result,
            Err(std::sync::mpsc::TryRecvError::Empty) => {
                if let Page::Opening(text) = &mut self.page {
                    let name = self.creating.as_ref().map(|c| c.0.name.trim().to_string()).unwrap_or_default();
                    *text = format!("Creating {name} ...  {:.0} s", started.elapsed().as_secs_f64());
                }
                return;
            }
            Err(std::sync::mpsc::TryRecvError::Disconnected) => Err("the worker thread ended without an answer".to_string()),
        };
        let (new, _, started) = self.creating.take().unwrap();
        if let Some(page) = self.page_before_create.take() {
            self.page = page;
        }
        match result {
            Ok(folder) => {
                eprintln!("agpu-editor: made the project {} in {:.2} s", folder.display(), started.elapsed().as_secs_f64());
                self.name.clear();
                self.create_error = None;
                self.handle(Request::Open { path: folder, scene: None }, cx);
            }
            Err(why) => {
                eprintln!("agpu-editor: project.new: {why}");
                self.errors += 1;
                // the form, filled in with what was asked for, and why it cannot be made
                self.name = new.name.clone();
                self.location = new.location.display().to_string();
                self.template = match &new.template {
                    Template::Empty => 0,
                    Template::Example(name) => project::examples().iter().position(|e| e.root.file_name().is_some_and(|f| f.to_string_lossy() == *name)).map_or(0, |i| i + 1),
                };
                self.plugins = project::plugin_templates().iter().map(|(eco, _)| new.plugins.contains(eco)).collect();
                self.create_error = Some(why);
                self.show(Page::New);
            }
        }
    }

    /// One step of a switch per frame.
    fn advance(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(pending) = self.pending.as_mut() else { return };
        pending.frames += 1;
        if pending.frames == 1 {
            // the frame that shows "Opening ...": the old project goes
            pending.children_before = project::child_processes();
            if let Some(shell) = self.shell.take() {
                pending.closed = self.info.take().map(|i| i.root.display().to_string());
                self.closing = Some(shell.downgrade());
            }
            return;
        }
        if self.closing.as_ref().is_some_and(|old| old.upgrade().is_some()) {
            return; // the old shell (its game, its hosts) is not gone yet
        }
        self.closing = None;
        let pending = self.pending.take().unwrap();
        if let Some(closed) = &pending.closed {
            eprintln!("agpu-editor: closed {closed}: child processes before {:?}, after {:?}", pending.children_before, project::child_processes());
        }
        let retry = Some((pending.info.root.clone(), pending.scene.clone()));
        let context = match &self.context {
            Some(context) => context.clone(),
            None => {
                let options = agpu::ContextOptions { headless: self.options.mode == Mode::Texture, tool_dir: Some(project::repo().join(".toolchain")), log: true, ..Default::default() };
                match agpu::Context::new(&options) {
                    Ok(context) => {
                        self.context = Some(context.clone());
                        context
                    }
                    Err(e) => return self.fail("The runtime did not start".into(), e.to_string(), retry),
                }
            }
        };
        let started = Instant::now();
        let title = format!("Cannot open {}", pending.info.root.display());
        match project::open(&context, pending.info, pending.scene.as_deref(), self.options.read_only) {
            Err(why) => self.fail(title, why, retry),
            Ok(opened) => {
                let info = opened.info.clone();
                let mut options = self.options.clone();
                options.project = info.root.clone();
                options.scene = pending.scene.clone();
                let shell = cx.new(|cx| Shell::new(options, opened, window, cx));
                window.set_window_title(&info.title());
                let focus = shell.read(cx).focus.clone();
                window.focus(&focus, cx);
                project::remember(&info);
                self.opened += 1;
                eprintln!("agpu-editor: opened {} (scene {:?}) in {:.0} ms", info.root.display(), info.scene_name(), started.elapsed().as_secs_f64() * 1000.0);
                println!("AGPU_PROJECT {}", serde_json::json!({ "path": info.root, "name": info.name, "scene": info.scene_name(), "scenes": info.scenes.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>() }));
                // a picture of the project for the project list, once it has had time to draw
                let out = info.thumbnail();
                self.thumbnail = Some((Instant::now() + std::time::Duration::from_secs(4), None, out.with_extension("window.png"), out));
                self.shell = Some(shell);
                self.info = Some(info);
                self.page = Page::None;
                self.page_was_open = true; // the shell was just given the keyboard
            }
        }
    }

    /// The project's picture for the project list: the window as the window server has it (`screencapture -l`, a
    /// short child process), made small; all of it on a thread. Only with the Screen Recording permission (never asked).
    fn take_thumbnail(&mut self) {
        let Some((due, _, window_shot, out)) = self.thumbnail.clone() else { return };
        if self.shell.is_none() || self.options.read_only {
            self.thumbnail = None;
            return;
        }
        if Instant::now() < due || self.page != Page::None {
            return;
        }
        self.thumbnail = None;
        let window = crate::shell::WINDOW_NUMBER.load(std::sync::atomic::Ordering::Relaxed);
        if !crate::recorder::permitted() || window == 0 || std::fs::create_dir_all(out.parent().unwrap_or(&out)).is_err() {
            return;
        }
        std::thread::spawn(move || {
            let shot = std::process::Command::new("/usr/sbin/screencapture").args(["-x", "-o", "-l", &window.to_string()]).arg(&window_shot).status();
            match shot.map_err(|e| e.to_string()).and_then(|_| image::open(&window_shot).and_then(|picture| picture.thumbnail(432, 264).save(&out)).map_err(|e| e.to_string())) {
                Ok(()) => eprintln!("agpu-editor: project picture {}", out.display()),
                Err(e) => eprintln!("agpu-editor: no project picture: {e}"),
            }
            let _ = std::fs::remove_file(&window_shot);
        });
    }

    fn new_project(&self) -> NewProject {
        let template = match self.template.checked_sub(1).and_then(|i| project::examples().get(i)) {
            Some(example) => Template::Example(example.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()),
            None => Template::Empty,
        };
        let plugins = project::plugin_templates().iter().zip(&self.plugins).filter(|(_, on)| **on).map(|((eco, _), _)| eco.clone()).collect();
        NewProject { name: self.name.clone(), location: project::expand(&self.location), template, plugins }
    }

    /// Enter in a field, or the page's main button.
    fn submit(&mut self) {
        match self.page {
            Page::Projects if !self.path.trim().is_empty() => {
                project::request(Request::Open { path: project::expand(&self.path), scene: None });
                self.path.clear();
            }
            Page::New => project::request(Request::Create(self.new_project())),
            _ => {}
        }
    }

    fn field_text(&mut self, field: Field) -> &mut String {
        match field {
            Field::Path => &mut self.path,
            Field::Name => &mut self.name,
            Field::Location => &mut self.location,
        }
    }

    fn script(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let t = self.started.elapsed().as_secs_f64();
        while self.next_action < self.options.script.len() && self.options.script[self.next_action].0 <= t {
            let action = self.options.script[self.next_action].1.clone();
            self.next_action += 1;
            eprintln!("agpu-editor: {t:.2} s: {action}");
            let (verb, rest) = action.split_once(':').unwrap_or((&action, ""));
            match verb {
                // a test run that just quits discards its unsaved edits; `quit:--save` saves them first
                "quit" => {
                    if let Some(shell) = &self.shell {
                        let state = shell.read(cx).state.clone();
                        if state.is_dirty() {
                            if rest == "--save" {
                                match state.save_now() {
                                    Ok(_) => eprintln!("agpu-editor: quit: the scene was saved"),
                                    Err(why) => eprintln!("agpu-editor: quit: the scene could not be saved: {why}"),
                                }
                            } else {
                                eprintln!("agpu-editor: quit: {} unsaved edit(s) discarded", state.unsaved_edits());
                            }
                        }
                        state.discard_unsaved();
                    }
                    self.quit(cx)
                }
                // the project commands work with and without an open project
                "command" if project::run(rest, self.info.as_ref()) => {}
                // form:FIELD:VALUE fills the pages' fields (path, name, location, template = empty or an example's
                // folder name, plugins = rust,go); form-submit is Enter / the page's main button; back leaves a page
                "form" => {
                    let (field, value) = rest.split_once(':').unwrap_or((rest, ""));
                    match field {
                        "path" => self.path = value.to_string(),
                        "name" => self.name = value.to_string(),
                        "location" => self.location = value.to_string(),
                        "template" => self.template = project::examples().iter().position(|e| e.root.file_name().is_some_and(|f| f.to_string_lossy() == value)).map_or(0, |i| i + 1),
                        "plugins" => self.plugins = project::plugin_templates().iter().map(|(eco, _)| value.split(',').any(|v| v == eco)).collect(),
                        other => eprintln!("agpu-editor: form: no field {other}"),
                    }
                    self.create_error = None;
                }
                "form-submit" => self.submit(),
                // pointer-check:PATH (native_input.rs): also with no project open (after project.close)
                _ if action.starts_with("pointer-check:") => crate::native_input::pointer_check(&action["pointer-check:".len()..]),
                // the window's close button: the same question the real button's handler asks (main.rs)
                "close-button" => {
                    if self.should_close(cx) {
                        eprintln!("agpu-editor: close-button: the window may close");
                        self.quit(cx);
                    } else {
                        eprintln!("agpu-editor: close-button: held back (unsaved edits)");
                    }
                }
                // Cmd+Q / the Quit menu item: the Quit action through GPUI's own dispatch
                "menu-quit" => window.dispatch_action(Box::new(crate::Quit), cx),
                // the Dock's Quit, a logout: AppKit's terminate:, answered by applicationShouldTerminate: (main.rs)
                "terminate" => crate::terminate(),
                // the editor dies without closing anything (a crash): what the recovery file is for
                "crash" => {
                    eprintln!("agpu-editor: crash: exiting without closing");
                    std::process::exit(9);
                }
                "back" => self.back(),
                _ => match self.shell.clone() {
                    Some(shell) => shell.update(cx, |shell, cx| shell.script_action(&action, window, cx)),
                    None => eprintln!("agpu-editor: {action}: no project is open, ignored"),
                },
            }
        }
    }

    /// The script's quit: the numbers, then the project is closed like on a switch, then the process ends.
    fn quit(&mut self, cx: &mut Context<Self>) {
        match &self.shell {
            Some(shell) => shell.read(cx).report(),
            None => println!("AGPU_RESULT {{\"mode\":\"welcome\",\"seconds\":{:.2},\"frames\":0,\"views\":0,\"hosts\":0}}", self.started.elapsed().as_secs_f64()),
        }
        let page = match &self.page {
            Page::None => "project",
            Page::Projects => "projects",
            Page::New => "new",
            Page::Error { .. } => "error",
            Page::Opening(_) => "opening",
        };
        let error = match &self.page {
            Page::Error { title, detail, .. } => Some(format!("{title}: {detail}")),
            _ => self.create_error.clone(),
        };
        println!(
            "AGPU_PROJECTS {}",
            serde_json::json!({ "page": page, "project": self.info.as_ref().map(|i| i.root.clone()), "scene": self.info.as_ref().map(|i| i.scene_name()), "opened": self.opened, "errors": self.errors,
                "error": error, "children": project::child_processes(), "recent": project::recents().iter().map(|r| r.path.clone()).collect::<Vec<_>>() })
        );
        if let Some(shell) = self.shell.take() {
            self.closing = Some(shell.downgrade());
        }
        self.pending = None;
        self.quitting = true;
        project::TERMINATE_OK.store(true, std::sync::atomic::Ordering::Relaxed);
    }

    fn key(&mut self, event: &KeyDownEvent, cx: &mut Context<Self>) {
        let stroke = &event.keystroke;
        // a question over the window has the keyboard, whatever is under it
        if let Some(shell) = self.shell.clone() {
            if shell.update(cx, |shell, _| shell.prompt_key(&stroke.key, stroke.modifiers.shift)) {
                return;
            }
        }
        // a key that went to a focused text box is typing: the box edits itself and says Enter / Escape as events
        let typing = crate::text_input::typing();
        let fields: &[Field] = match self.page {
            Page::Projects => &[Field::Path],
            Page::New => &[Field::Name, Field::Location],
            Page::None | Page::Opening(_) => return,
            Page::Error { .. } => &[],
        };
        match stroke.key.as_str() {
            "escape" if !typing => self.back(),
            "enter" if !typing => self.submit(),
            "tab" if !fields.is_empty() => {
                let at = fields.iter().position(|f| *f == self.field).unwrap_or(0);
                let step = if stroke.modifiers.shift { fields.len() - 1 } else { 1 };
                self.field = fields[(at + step) % fields.len()];
                self.focus_wanted = Some(self.field);
            }
            _ => {}
        }
    }

    /// Once a frame: the pages' text boxes and the strings they edit follow each other (a script's `form:` writes
    /// the strings; typing writes the boxes), Enter submits, Escape leaves the page.
    fn sync_fields(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        use crate::text_input::InputEvent;
        for field in [Field::Path, Field::Name, Field::Location] {
            let input = self.inputs[field as usize].clone();
            let focused = input.read(cx).focus().is_focused(window);
            if focused {
                self.field = field;
            }
            let value = self.field_text(field).clone();
            let events = input.update(cx, |input, _| {
                input.sync(&value, focused);
                input.take_events()
            });
            for event in events {
                match event {
                    InputEvent::Change(text) => {
                        *self.field_text(field) = text;
                        self.create_error = None;
                    }
                    InputEvent::Submit(_) => self.submit(),
                    InputEvent::Cancel => self.back(),
                }
            }
            // what a script or a failed creation wrote into the string shows in the box
            let value = self.field_text(field).clone();
            if input.read(cx).text() != value {
                input.update(cx, |input, _| input.set_text(&value));
            }
        }
        if let Some(field) = self.focus_wanted.take() {
            if matches!(self.page, Page::Projects | Page::New) {
                window.focus(&self.inputs[field as usize].read(cx).focus(), cx);
            }
        }
    }

    // ------------------------------------------------------------------ drawing

    fn text_field(&self, field: Field, label: &str, hint: &str, cx: &mut Context<Self>) -> AnyElement {
        let input = self.inputs[field as usize].clone();
        input.update(cx, |input, _| input.set_placeholder(hint));
        div().flex().items_center().gap_2().child(div().flex_none().w(px(76.)).text_sm().text_color(rgb(DIM)).child(SharedString::from(label.to_string()))).child(div().flex_1().flex().text_sm().child(input)).into_any_element()
    }

    fn header(&self, title: &str, cx: &mut Context<Self>) -> AnyElement {
        let mut bar = div()
            .flex_none()
            .h(px(52.))
            .px_5()
            .flex()
            .items_center()
            .gap_3()
            .bg(rgb(0x1f2329))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(div().font_weight(gpui::FontWeight::BOLD).child("A&GPU"))
            .child(div().text_color(rgb(DIM)).child(SharedString::from(title.to_string())))
            .child(div().flex_1());
        if let Some(info) = &self.info {
            bar = bar.child(button("back", format!("Back to {}", info.name), RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.page = Page::None;
                cx.notify();
            })));
        }
        bar.into_any_element()
    }

    fn project_row(&self, id: String, name: &str, detail: &str, right: &str, thumbnail: Option<&PathBuf>, dim: bool, selected: bool) -> gpui::Stateful<gpui::Div> {
        let mut row = div().id(SharedString::from(id)).flex_none().px_3().py_2().flex().items_center().gap_3().rounded_md().cursor_pointer().when(selected, |d| d.bg(rgb(ACCENT))).hover(|d| d.bg(rgb(RAISED)));
        if let Some(thumbnail) = thumbnail {
            row = row.child(img(thumbnail.clone()).flex_none().w(px(72.)).h(px(44.)).rounded_sm().object_fit(gpui::ObjectFit::Cover));
        }
        row.child(
            div()
                .flex_1()
                .min_w_0()
                .flex()
                .flex_col()
                .overflow_hidden()
                .child(div().text_sm().text_color(rgb(if dim { DIM } else { TEXT })).child(SharedString::from(name.to_string())))
                .child(div().text_xs().text_color(rgb(if selected { TEXT } else { DIM })).whitespace_nowrap().overflow_hidden().child(SharedString::from(detail.to_string()))),
        )
        .child(div().flex_none().text_xs().text_color(rgb(DIM)).child(SharedString::from(right.to_string())))
    }

    fn render_projects(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let mut left = div().w(px(520.)).flex_none().flex().flex_col().gap_3().overflow_hidden();
        left = left.child(
            div()
                .flex()
                .gap_2()
                .child(button("new-project", "New project...".into(), ACCENT).on_click(cx.listener(|this, _, _, cx| {
                    this.handle(Request::NewPage, cx);
                    cx.notify();
                })))
                .child(button("open-folder", "Open folder...".into(), RAISED).on_click(cx.listener(|this, _, _, cx| {
                    this.handle(Request::OpenDialog, cx);
                    cx.notify();
                }))),
        );
        left = left.child(self.text_field(Field::Path, "Open path", "a project folder, then Enter (or the command: project.open <folder>)", cx));
        for note in &self.notes {
            left = left.child(div().text_xs().text_color(rgb(WARN)).child(SharedString::from(note.clone())));
        }
        if let Some(info) = self.info.clone() {
            let mut card = div().flex().flex_col().gap_2().p_3().rounded_md().bg(rgb(PANEL)).border_1().border_color(rgb(LINE));
            card = card.child(div().flex().items_center().gap_2().child(div().size(px(8.)).rounded_full().bg(rgb(GOOD))).child(div().font_weight(gpui::FontWeight::BOLD).child(SharedString::from(info.name.clone()))).child(div().text_xs().text_color(rgb(DIM)).child("open now")));
            card = card.child(div().text_xs().text_color(rgb(DIM)).child(SharedString::from(info.root.display().to_string())));
            if info.scenes.len() > 1 || info.loose_scene.is_some() {
                let mut scenes = div().flex().flex_wrap().items_center().gap_1().child(div().text_xs().text_color(rgb(DIM)).mr_1().child("Scenes"));
                let current = info.scene_name();
                for (name, _) in &info.scenes {
                    let target = name.clone();
                    scenes = scenes.child(button_owned(format!("scene-{name}"), name.clone(), if *name == current { ACCENT } else { RAISED }).on_click(cx.listener(move |this, _, _, cx| {
                        this.handle(Request::Scene(target.clone()), cx);
                        cx.notify();
                    })));
                }
                if info.loose_scene.is_some() {
                    scenes = scenes.child(button_owned("scene-loose".into(), current, ACCENT));
                }
                card = card.child(scenes);
            }
            card = card.child(
                div()
                    .flex()
                    .gap_2()
                    .child(button("reveal", "Show in Finder".into(), RAISED).on_click(cx.listener(|this, _, _, cx| {
                        this.handle(Request::Reveal, cx);
                        cx.notify();
                    })))
                    .child(button("close-project", "Close project".into(), RAISED).on_click(cx.listener(|this, _, _, cx| {
                        this.handle(Request::Close, cx);
                        cx.notify();
                    }))),
            );
            left = left.child(card);
        }
        left = left.child(div().mt_2().text_sm().text_color(rgb(DIM)).child(SharedString::from(format!("Recent projects ({})", self.recent.len()))));
        let mut recent = div().id("recent").flex_1().min_h_0().flex().flex_col().overflow_y_scroll();
        if self.recent.is_empty() {
            recent = recent.child(div().px_3().py_2().text_sm().text_color(rgb(DIM)).child("None yet. Open an example on the right, a folder by its path, or make a new project."));
        }
        for (index, row) in self.recent.iter().enumerate() {
            let path = row.recent.path.clone();
            let right = if row.exists { project::ago(row.recent.opened) } else { "missing".to_string() };
            let selected = self.info.as_ref().is_some_and(|i| i.root == row.recent.path);
            recent = recent.child(self.project_row(format!("recent-{index}"), &row.recent.name, &row.recent.path.display().to_string(), &right, row.thumbnail.as_ref(), !row.exists, selected).on_click(cx.listener(move |this, _, _, cx| {
                this.handle(Request::Open { path: path.clone(), scene: None }, cx);
                cx.notify();
            })));
        }
        left = left.child(recent);

        let examples = project::examples();
        let mut list = div().id("examples").flex_1().min_h_0().flex().flex_col().overflow_y_scroll();
        for (index, example) in examples.iter().enumerate() {
            let path = example.root.clone();
            let folder = example.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let scenes = if example.scenes.len() > 1 { format!("{} scenes", example.scenes.len()) } else { String::new() };
            let detail = if example.description.is_empty() { format!("examples/{folder}") } else { format!("examples/{folder}   {}", example.description) };
            let selected = self.info.as_ref().is_some_and(|i| i.root == example.root);
            list = list.child(self.project_row(format!("example-{index}"), &example.name, &detail, &scenes, None, false, selected).on_click(cx.listener(move |this, _, _, cx| {
                this.handle(Request::Open { path: path.clone(), scene: None }, cx);
                cx.notify();
            })));
        }
        let right = div().flex_1().min_w_0().flex().flex_col().gap_2().overflow_hidden().child(div().text_sm().text_color(rgb(DIM)).child(SharedString::from(format!("Examples ({}): the projects in the repository's examples/ folder", examples.len())))).child(list);

        div().flex_1().min_h_0().flex().flex_col().child(self.header("Projects", cx)).child(div().flex_1().min_h_0().p_5().flex().gap_6().child(left).child(right)).into_any_element()
    }

    fn render_new(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let new = self.new_project();
        let problem = self.create_error.clone().or_else(|| project::problem(&new));
        let mut form = div().w(px(520.)).flex_none().flex().flex_col().gap_3();
        form = form.child(self.text_field(Field::Name, "Name", "the project's name (it becomes its folder)", cx));
        form = form.child(self.text_field(Field::Location, "Location", "the folder to make it in", cx));
        form = form.child(div().text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("Folder: {}", if new.name.trim().is_empty() { new.location.display().to_string() } else { new.folder().display().to_string() }))));
        form = form.child(div().mt_2().text_sm().text_color(rgb(DIM)).child("Editor plugins: a hello plugin to start from (optional)"));
        let mut toggles = div().flex().flex_wrap().gap_2();
        for (index, (eco, _)) in project::plugin_templates().iter().enumerate() {
            let on = self.plugins.get(index).copied().unwrap_or(false);
            toggles = toggles.child(
                div()
                    .id(SharedString::from(format!("plugin-{eco}")))
                    .px_2()
                    .py_1()
                    .flex()
                    .items_center()
                    .gap_2()
                    .rounded_md()
                    .bg(rgb(RAISED))
                    .cursor_pointer()
                    .text_sm()
                    .child(div().size(px(12.)).rounded_sm().border_1().border_color(rgb(if on { ACCENT } else { DIM })).bg(rgb(if on { ACCENT } else { 0x0f1114 })))
                    .child(SharedString::from(eco.clone()))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        if let Some(on) = this.plugins.get_mut(index) {
                            *on = !*on;
                        }
                        this.create_error = None;
                        cx.notify();
                    })),
            );
        }
        form = form.child(toggles);
        form = form.child(div().text_xs().text_color(rgb(DIM)).child("Python, Node and Lua plugins need their packages: run the project's setup.sh once. Rust, Go, C# and Java fetch theirs on the first build."));
        form = form.child(match &problem {
            Some(problem) => div().text_sm().text_color(rgb(BAD)).child(SharedString::from(problem.clone())),
            None => div().text_sm().text_color(rgb(GOOD)).child("Ready to make."),
        });
        form = form.child(
            div()
                .flex()
                .gap_2()
                .child(button("create", "Create project".into(), if problem.is_none() { ACCENT } else { RAISED }).on_click(cx.listener(|this, _, _, cx| {
                    this.submit();
                    cx.notify();
                })))
                .child(button("cancel", "Cancel".into(), RAISED).on_click(cx.listener(|this, _, _, cx| {
                    this.back();
                    cx.notify();
                }))),
        );

        let mut list = div().id("templates").flex_1().min_h_0().flex().flex_col().overflow_y_scroll();
        list = list.child(self.project_row("template-empty".into(), "Empty", "A floor, a sun, a camera and one spinning box with a GPU# component.", "", None, false, self.template == 0).on_click(cx.listener(|this, _, _, cx| {
            this.template = 0;
            this.create_error = None;
            cx.notify();
        })));
        for (index, example) in project::examples().iter().enumerate() {
            let folder = example.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let detail = if example.description.is_empty() { format!("a copy of examples/{folder}") } else { format!("a copy of examples/{folder}   {}", example.description) };
            list = list.child(self.project_row(format!("template-{index}"), &example.name, &detail, "", None, false, self.template == index + 1).on_click(cx.listener(move |this, _, _, cx| {
                this.template = index + 1;
                this.create_error = None;
                cx.notify();
            })));
        }
        let right = div().flex_1().min_w_0().flex().flex_col().gap_2().overflow_hidden().child(div().text_sm().text_color(rgb(DIM)).child("Template (an example is copied without caches, build output and installed packages)")).child(list);
        div().flex_1().min_h_0().flex().flex_col().child(self.header("New project", cx)).child(div().flex_1().min_h_0().p_5().flex().gap_6().child(form).child(right)).into_any_element()
    }

    fn render_error(&mut self, title: &str, detail: &str, retry: Option<(PathBuf, Option<String>)>, cx: &mut Context<Self>) -> AnyElement {
        let mut lines = div().flex().flex_col().text_xs().font_family("Menlo");
        for line in detail.lines().take(40) {
            lines = lines.child(div().child(SharedString::from(line.to_string())));
        }
        let mut buttons = div().flex().gap_2().child(button("to-projects", "Projects".into(), ACCENT).on_click(cx.listener(|this, _, _, cx| {
            this.show(Page::Projects);
            cx.notify();
        })));
        if let Some((path, scene)) = retry {
            buttons = buttons.child(button("retry", "Try again".into(), RAISED).on_click(cx.listener(move |this, _, _, cx| {
                this.handle(Request::Open { path: path.clone(), scene: scene.clone() }, cx);
                cx.notify();
            })));
        }
        if let Some(info) = &self.info {
            buttons = buttons.child(button("back-to-project", format!("Back to {}", info.name), RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.page = Page::None;
                cx.notify();
            })));
        }
        let card = div().w(px(760.)).max_h(px(620.)).overflow_hidden().flex().flex_col().gap_3().p_5().rounded_lg().bg(rgb(PANEL)).border_1().border_color(rgb(BAD)).child(div().font_weight(gpui::FontWeight::BOLD).text_color(rgb(BAD)).child(SharedString::from(title.to_string()))).child(lines).child(buttons);
        div().flex_1().min_h_0().flex().flex_col().child(self.header("Projects", cx)).child(div().flex_1().flex().items_center().justify_center().child(card)).into_any_element()
    }
}

fn button(id: &'static str, label: String, color: u32) -> gpui::Stateful<gpui::Div> {
    button_owned(id.to_string(), label, color)
}

fn button_owned(id: String, label: String, color: u32) -> gpui::Stateful<gpui::Div> {
    div().id(SharedString::from(id)).flex_none().px_3().py_1().rounded_md().bg(rgb(color)).cursor_pointer().text_sm().child(SharedString::from(label))
}

/// The project's part of the shell's toolbar: the project's name (opens the project page) and, in a project with
/// several scenes, the open scene (the same page lists them; `scene.next` and `scene.open <name>` switch too).
pub fn toolbar_buttons(info: &ProjectInfo) -> Vec<AnyElement> {
    let mut all = vec![
        button("project", format!("{}  v", info.name), RAISED)
            .on_click(|_, window, _| {
                project::request(Request::Projects);
                window.refresh();
            })
            .into_any_element(),
    ];
    // the scene button is a picker of the project's scenes: Shell::toolbar_scene_picker (ui.rs)
    all
}

impl Render for Root {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.quitting {
            // the shell was dropped a frame ago: its hosts are gone when the process ends
            if !self.closing.as_ref().is_some_and(|old| old.upgrade().is_some()) {
                eprintln!("agpu-editor: quitting, child processes left: {:?}", project::child_processes());
                crate::native_input::release_because("quit");
                if crate::recorder::state() != crate::recorder::State::Idle && crate::recorder::finish_before_quit(std::time::Duration::from_secs(4)) {
                    eprintln!("agpu-editor: the running recording was finished before quitting");
                }
                cx.quit();
            }
        } else {
            self.script(window, cx);
            if !self.quitting {
                for request in project::take_requests() {
                    self.handle(request, cx);
                }
                self.created(cx);
                self.advance(window, cx);
                self.take_thumbnail();
            }
        }
        self.sync_fields(window, cx);
        // the keyboard: the pages' fields while a page is open, the shell otherwise
        let page_open = self.page != Page::None;
        let prompt_open = self.shell.as_ref().is_some_and(|shell| shell.read(cx).prompt.is_some());
        if prompt_open != self.prompt_was_open {
            self.prompt_was_open = prompt_open;
            if prompt_open {
                // away from a native viewport or a text box: Enter / Escape answer the question
                window.focus(&self.focus, cx);
            } else if !page_open {
                if let Some(shell) = &self.shell {
                    let focus = shell.read(cx).focus.clone();
                    window.focus(&focus, cx);
                }
            }
        }
        if page_open != self.page_was_open {
            self.page_was_open = page_open;
            if page_open {
                match self.page {
                    Page::Projects => window.focus(&self.inputs[Field::Path as usize].read(cx).focus(), cx),
                    Page::New => window.focus(&self.inputs[Field::Name as usize].read(cx).focus(), cx),
                    _ => window.focus(&self.focus, cx),
                }
            } else if let Some(shell) = &self.shell {
                let focus = shell.read(cx).focus.clone();
                window.focus(&focus, cx);
            }
        }
        window.request_animation_frame();

        let page = match self.page.clone() {
            Page::None => None,
            Page::Projects => Some(self.render_projects(cx)),
            Page::New => Some(self.render_new(cx)),
            Page::Error { title, detail, retry } => Some(self.render_error(&title, &detail, retry, cx)),
            Page::Opening(what) => Some(div().flex_1().flex().items_center().justify_center().text_color(rgb(DIM)).child(SharedString::from(what)).into_any_element()),
        };
        div()
            .size_full()
            .relative()
            .bg(rgb(BG))
            .text_color(rgb(TEXT))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                this.key(event, cx);
                cx.notify();
            }))
            .children(self.shell.clone())
            // a page covers the whole window, the game's native view too (GPUI draws its elements over native views)
            .children(page.map(|page| div().absolute().top_0().left_0().size_full().flex().flex_col().bg(rgb(BG)).occlude().child(page)))
    }
}
