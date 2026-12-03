//! The A&GPU editor: a GPUI shell around the running game.
//!
//!   agpu-editor [project | --project FOLDER] [--scene NAME] [--mode native|texture] [--gallery] [--background] [--points] [--size WxH]
//!               [--read-only] [--ask] [--script "SECONDS:ACTION;..."]
//!
//! --ask         a test run asks about unsaved edits like a person's session (Save / Discard / Cancel over the
//!               window) instead of refusing; the script answers with prompt:LABEL / prompt-key:enter|escape|tab.
//!               Script verbs for the ways out: close-button, menu-quit (Cmd+Q), terminate (the Dock's Quit), crash.
//!
//! --read-only   (or AGPU_READ_ONLY=1; --writable undoes it) nothing of the project is written: scene.save refuses, no
//!               layout, recovery or thumbnail file, no asset file operation. tools/shoot.py passes it for projects
//!               under examples/.
//!
//! The project's `Editor/<part>` plugins run in their hosts through the bus (crates/agpu-bus).
//! --gallery shows an in-process view with every widget instead (for work on the renderer).
//!
//! The window: a top bar (project, Play / Pause / Stop, frame numbers), docks on the left, right and bottom with
//! tabs and draggable splits, the game's viewport in the centre, a status bar with the extension hosts. Plugins'
//! views are UI trees (CONTRACT.md, "UI tree") drawn here with GPUI elements; the hierarchy, the inspector, the
//! console and the host list are the editor's own views on the same services.
//!
//! --background  for tests: no Dock icon, the window is ordered behind every other window and never takes the
//!               keyboard; it sits at the right edge of the screen (macOS does not draw a fully covered window).
//! --script      timed actions for tests, `;`-separated `SECONDS:ACTION`:
//!               pause, play, stop, quit, resize:WxH, palette, palette-type:TEXT, palette-run,
//!               ui:PLUGIN/VIEW/ID:KIND[:VALUE] (a widget event, VALUE as JSON or text), type:PLUGIN/VIEW/ID:TEXT
//!               (keys into a field), tab:PLUGIN/VIEW, tile:PLUGIN/VIEW (its dock: tabs <-> tiles), select:ENTITY,
//!               drag:PLUGIN/VIEW:TARGET:ZONE (TARGET: window, or a view = the dock holding it; ZONE: left, right,
//!               top, bottom, center, tab:N),
//!               pointer-fake:on|off (pretended pointer captures: a scripted click
//!               in the Game view takes the pointer lock through the real handlers), kill:HOST, restart:HOST, command:ID (editor.record, editor.screenshot, layout.reset,
//!               view.close.PLUGIN/VIEW, view.show.PLUGIN/VIEW, ...)
//!
//!               Projects (they work with no project open too): command:project.open FOLDER [--scene NAME],
//!               command:project.open (the project page), command:project.new {"name":..,"location":..,"template":
//!               "empty"|"example:NAME","plugins":["rust","go"]}, command:project.new (the form), command:project.close,
//!               command:project.recent N, command:scene.open NAME, command:scene.next, form:FIELD:VALUE (path, name,
//!               location, template, plugins), form-submit, back
//!
//!               The asset browser: assets:VERB[:ARGS] (folder, click, double-click, focus-search, type, key, scroll,
//!               size, expand, menu, menu-pick, confirm, user, zoom, turn, drag, report: assets/mod.rs) and its
//!               commands (command:asset.rename a.png b.png, command:assets.search type:model, ...)
//!
//! Without a project argument the editor starts on its project page (recent projects, examples, new project).
//! Recent projects, settings and libraries are kept in ~/.agpu (AGPU_HOME moves it; AGPU_DATA_DIR only the recent
//! projects and settings: tests set it).
//!
//! Prints "AGPU_PROJECT {json}" for every project opened, "AGPU_PROJECTS {json}" on quit (page, project, errors),
//! "AGPU_WINDOW <CGWindowID>" once the window exists (for `screencapture -l`) and "AGPU_RESULT {json}" on quit.
#[cfg(feature = "bus")]
mod bus;
mod acoustics;
mod anim_panel;
mod assets;
mod camera;
mod device_preview;
mod docks;
#[cfg(target_os = "macos")]
mod drop_test;
#[cfg(windows)]
#[path = "drop_test_win.rs"]
mod drop_test;
mod export_panel;
mod ext;
mod hierarchy;
mod inspector;
mod json_keep;
mod ops;
mod perf;
mod project;
mod gizmo;
mod layout;
mod libraries_panel;
mod math;
mod mobile_run;
mod multiplayer;
mod qr;
#[cfg(target_os = "macos")]
mod native_input;
#[cfg(windows)]
#[path = "native_input_win.rs"]
mod native_input;
#[cfg(target_os = "macos")]
mod recorder;
#[cfg(windows)]
#[path = "recorder_win.rs"]
mod recorder;
mod scene_view;
mod schema;
mod shell;
mod state;
#[cfg(windows)]
mod surface_win;
mod sys;
mod text_input;
mod ui;
mod welcome;

use gpui::{App, Bounds, WindowBounds, WindowOptions, point, prelude::*, px, size};
#[cfg(target_os = "macos")]
use objc2::msg_send;
#[cfg(target_os = "macos")]
use objc2::runtime::AnyObject;
use std::path::PathBuf;
use std::time::Duration;

gpui::actions!(agpu, [Quit]);

/// Windows: what the system asks of an app that is closed from outside (the taskbar, a logout) goes through the
/// window's close button, which asks about unsaved edits already (welcome::Root::should_close).
#[cfg(not(target_os = "macos"))]
pub fn terminate() {
    project::request(project::Request::Quit);
}

#[cfg(not(target_os = "macos"))]
fn guard_terminate() {}

/// AppKit's `terminate:` (what the Dock's Quit and a logout send; the `terminate` script verb).
#[cfg(target_os = "macos")]
pub fn terminate() {
    // SAFETY: the shared application, on the main thread
    unsafe {
        let app: *mut AnyObject = msg_send![objc2::class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, performSelector: objc2::sel!(terminate:), withObject: std::ptr::null_mut::<AnyObject>(), afterDelay: 0.0f64];
    }
}

/// `applicationShouldTerminate:` for GPUI's application delegate, which has none: every way of ending the
/// application that does not go through the editor's own quit (the Dock's Quit, a logout, `terminate:`) is held back
/// while the scene has unsaved edits, and the editor asks Save / Discard / Cancel instead (welcome::Root).
#[cfg(target_os = "macos")]
extern "C-unwind" fn should_terminate(_: &AnyObject, _: objc2::runtime::Sel, _: *mut AnyObject) -> usize {
    use std::sync::atomic::Ordering::Relaxed;
    if project::TERMINATE_OK.load(Relaxed) || !project::DIRTY.load(Relaxed) {
        return 1; // NSTerminateNow
    }
    project::TERMINATE_HELD.fetch_add(1, Relaxed);
    eprintln!("agpu-editor: quit held back: the scene has unsaved edits");
    project::request(project::Request::Quit);
    0 // NSTerminateCancel
}

#[cfg(target_os = "macos")]
fn guard_terminate() {
    let Some(class) = objc2::runtime::AnyClass::get(c"GPUIApplicationDelegate") else {
        eprintln!("agpu-editor: no GPUIApplicationDelegate class: quitting from the Dock will not ask about unsaved edits");
        return;
    };
    // SAFETY: the method's signature matches its type encoding (NSUInteger, id, SEL, id)
    let added = unsafe {
        objc2::ffi::class_addMethod(
            class as *const _ as *mut _,
            objc2::sel!(applicationShouldTerminate:),
            std::mem::transmute::<extern "C-unwind" fn(&AnyObject, objc2::runtime::Sel, *mut AnyObject) -> usize, unsafe extern "C-unwind" fn()>(should_terminate),
            c"Q@:@".as_ptr(),
        )
    };
    if !added.as_bool() {
        eprintln!("agpu-editor: applicationShouldTerminate: could not be added");
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Native,
    Texture,
}

#[derive(Clone)]
pub struct Options {
    /// The open project's folder (set by `welcome::Root` for each shell it makes).
    pub project: PathBuf,
    /// The scene asked for (`--scene`, `scene.open`): a name of sgpu.scenes, an index or a scene file.
    pub scene: Option<String>,
    pub mode: Mode,
    pub background: bool,
    pub points: bool,
    /// The in-process widget gallery instead of the project's plugins (renderer work).
    pub gallery: bool,
    /// `--read-only` (or AGPU_READ_ONLY=1): no file of the project is written: not the scene, not the layout, not the
    /// recovery file, no asset operation. Edits still change the document in memory and the running game.
    pub read_only: bool,
    /// (seconds, the action's text)
    pub script: Vec<(f64, String)>,
    pub size: (f32, f32),
    /// The window's top-left corner on the screen, in points (default: the right edge of the screen).
    pub origin: Option<(f32, f32)>,
}

pub fn parse_size(text: &str) -> (f32, f32) {
    let (w, h) = text.split_once('x').expect("a size is WxH");
    (w.parse().expect("a width"), h.parse().expect("a height"))
}

/// The options, and the project named on the command line (none: the editor starts on its project page).
fn options() -> (Options, Option<PathBuf>) {
    let mut start = None;
    let mut o = Options { project: PathBuf::new(), scene: None, mode: Mode::Native, background: false, points: false, gallery: false, read_only: std::env::var("AGPU_READ_ONLY").is_ok_and(|v| !v.is_empty() && v != "0"), script: Vec::new(), size: (1280.0, 800.0), origin: None };
    let mut ask = false;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--mode" => {
                o.mode = match args.next().as_deref() {
                    Some("native") => Mode::Native,
                    Some("texture") => Mode::Texture,
                    _ => panic!("--mode native|texture"),
                }
            }
            "--background" => o.background = true,
            "--project" => start = Some(PathBuf::from(args.next().expect("--project FOLDER"))),
            "--scene" => o.scene = Some(args.next().expect("--scene NAME")),
            "--points" => o.points = true,
            "--gallery" => o.gallery = true,
            "--read-only" => o.read_only = true,
            "--ask" => ask = true,
            "--writable" => o.read_only = false,
            "--size" => o.size = parse_size(&args.next().expect("--size WxH")),
            "--origin" => {
                let text = args.next().expect("--origin X,Y");
                let (x, y) = text.split_once(',').expect("--origin X,Y");
                o.origin = Some((x.parse().expect("x"), y.parse().expect("y")));
            }
            "--script" => {
                for step in args.next().expect("--script").split(';').filter(|s| !s.trim().is_empty()) {
                    let (at, action) = step.trim().split_once(':').expect("SECONDS:ACTION");
                    o.script.push((at.parse().expect("seconds"), action.to_string()));
                }
            }
            other if other.starts_with('-') => panic!("unknown option {other}"),
            other => start = Some(PathBuf::from(other)),
        }
    }
    project::SCRIPTED.store(o.background || !o.script.is_empty(), std::sync::atomic::Ordering::Relaxed);
    project::UNATTENDED.store((o.background || !o.script.is_empty()) && !ask, std::sync::atomic::Ordering::Relaxed);
    // a path that is no project is not fatal: the window opens on a page that says why
    (o, start.map(|path| std::path::absolute(&path).unwrap_or(path)))
}

fn main() {
    sys::prepare_env();
    let (options, start) = options();
    let background = options.background;
    project::BACKGROUND.store(background, std::sync::atomic::Ordering::Relaxed);
    project::prepare_home();
    // a test's script may never get a frame (macOS does not draw a window that is fully covered): the clock ends it too
    if let Some((last, _)) = options.script.iter().rev().find(|(_, a)| a == "quit") {
        let limit = Duration::from_secs_f64(*last + 8.0);
        std::thread::spawn(move || {
            std::thread::sleep(limit);
            eprintln!("agpu-editor: the script's quit never ran (no frames: is the window fully covered?)");
            // exit() runs no Drop: the processes the editor started (a web server, net clients, an export) go first
            let children = project::child_processes();
            for pid in &children {
                sys::terminate(*pid);
            }
            if !children.is_empty() {
                eprintln!("agpu-editor: stopped child processes {children:?}");
                std::thread::sleep(Duration::from_millis(300));
            }
            std::process::exit(2);
        });
    }
    guard_terminate();
    // the built-in recorder sees each window frame through GPUI's renderer (recorder.rs; idle until a recording)
    recorder::install();
    let mut application = gpui_platform::application();
    if background {
        // before the run loop: no Dock icon, never the active application (on macOS "headless" is the accessory
        // activation policy; windows still open)
        application = application.with_windowing(gpui::WindowingRequest::Headless);
    }
    application.run(move |cx: &mut App| {
        // Cmd+Q and the application menu's Quit ask about unsaved edits like the close button (welcome::Root)
        cx.on_action(|_: &Quit, _| project::request(project::Request::Quit));
        cx.bind_keys([gpui::KeyBinding::new("cmd-q", Quit, None)]);
        text_input::bind_keys(cx);
        cx.set_menus(vec![gpui::Menu { name: "A&GPU".into(), items: vec![gpui::MenuItem::action("Quit A&GPU", Quit)], disabled: false }]);
        let (w, h) = options.size;
        let screen = cx.primary_display().map(|d| d.bounds()).unwrap_or(Bounds { origin: point(px(0.), px(0.)), size: size(px(1512.), px(982.)) });
        let origin = match options.origin {
            Some((x, y)) => point(px(x), px(y)),
            None => point(screen.origin.x + screen.size.width - px(w), screen.origin.y + px(60.)),
        };
        let window_options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin, size: size(px(w), px(h)) })),
            focus: !background,
            show: !background,
            // the window is not the active one in a test: don't halve its frame rate for that
            inactive_frame_interval: None,
            ..Default::default()
        };
        let window = cx
            .open_window(window_options, |window, cx| {
                window.set_window_title("A&GPU editor");
                let start = start.map(|path| (path, options.scene.clone()));
                cx.new(|cx| welcome::Root::new(options, start, cx))
            })
            .expect("open the window");
        window
            .update(cx, |_, window, _| {
                use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
                #[cfg(windows)]
                if let RawWindowHandle::Win32(handle) = handle.as_raw() {
                    let hwnd = handle.hwnd.get();
                    println!("AGPU_WINDOW {hwnd}");
                    shell::WINDOW_NUMBER.store(hwnd as u32, std::sync::atomic::Ordering::Relaxed);
                    native_input::watch_window(hwnd);
                    return;
                }
                #[cfg(target_os = "macos")]
                let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
                #[cfg(target_os = "macos")]
                // SAFETY: the handle is the window's live NSView, and this is the main thread
                unsafe {
                    let ns_view = handle.ns_view.as_ptr() as *mut AnyObject;
                    let ns_window: *mut AnyObject = msg_send![ns_view, window];
                    let number: isize = msg_send![ns_window, windowNumber];
                    println!("AGPU_WINDOW {number}");
                    shell::WINDOW_NUMBER.store(number as u32, std::sync::atomic::Ordering::Relaxed);
                    if background {
                        // shown without becoming key and without coming forward
                        let _: () = msg_send![ns_window, orderBack: std::ptr::null_mut::<AnyObject>()];
                    }
                }
            })
            .ok();
        // the close button asks about unsaved edits first (welcome::Root::should_close)
        window
            .update(cx, |_, window, cx| {
                let root = cx.entity().downgrade();
                window.on_window_should_close(cx, move |_, cx| root.update(cx, |root, cx| root.should_close(cx)).unwrap_or(true));
            })
            .ok();
        // closing the window ends the editor (the root's shell is dropped with it: the layout is saved, the scene is not)
        cx.on_window_closed(|cx, _| cx.quit()).detach();
        if !background {
            cx.activate(true);
        }
    });
}
