//! The editor's window: the game's viewport, the docks, the top bar, the palette, and the frame loop that ties the
//! game, the extensions and the UI together.
use crate::ext::{CommandInfo, ExtEvent, Extensions, Gallery, HostStatus, ViewInfo, ViewKey};
use crate::state::EditorState;
use crate::ui::WidgetStates;
use crate::{Mode, Options};
use gpui::{
    AnyElement, Bounds, Context, FocusHandle, KeyDownEvent, KeyUpEvent, NativeView, Pixels, RenderImage, SharedString, Window,
    deferred, div, prelude::*, px, rgb, size,
};
#[cfg(target_os = "macos")]
use objc2::encode::{Encode, Encoding};
#[cfg(target_os = "macos")]
use objc2::rc::{Allocated, Retained};
#[cfg(target_os = "macos")]
use objc2::runtime::AnyObject;
#[cfg(target_os = "macos")]
use objc2::{class, msg_send};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::path::PathBuf;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

#[cfg(target_os = "macos")]
#[link(name = "QuartzCore", kind = "framework")]
unsafe extern "C" {}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGSize {
    width: f64,
    height: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGPoint {
    x: f64,
    y: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CGRect {
    origin: CGPoint,
    size: CGSize,
}
#[cfg(target_os = "macos")]
unsafe impl Encode for CGSize {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}
#[cfg(target_os = "macos")]
unsafe impl Encode for CGPoint {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
#[cfg(target_os = "macos")]
unsafe impl Encode for CGRect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[CGPoint::ENCODING, CGSize::ENCODING]);
}

// the palette of the shell
pub const BG: u32 = 0x14161a;
pub const PANEL: u32 = 0x1b1e24;
pub const RAISED: u32 = 0x262b33;
pub const LINE: u32 = 0x2c313a;
pub const TEXT: u32 = 0xe6edf3;
pub const DIM: u32 = 0x8b949e;
pub const ACCENT: u32 = 0x2f6fed;
pub const GOOD: u32 = 0x2da44e;
pub const BAD: u32 = 0xff7b72;
pub const WARN: u32 = 0xd29922;

/// The Game panel's surface in native mode (scene_view.rs: an NSView that hosts a CAMetalLayer and queues its events).
pub(crate) use crate::scene_view::Surface;

struct LogLine {
    source: String,
    level: String,
    text: String,
}

pub(crate) struct HostRow {
    pub(crate) name: String,
    pub(crate) status: HostStatus,
    pub(crate) runtime: String,
}

#[derive(Default)]
struct Numbers {
    intervals_ms: Vec<f64>,
    step_ms: Vec<f64>,
    readback_ms: Vec<f64>,
    gpu_ms: Vec<f64>,
}

/// A question over the window (ops.rs: `ask`, `prompt_pick`, `prompt_key`, `render_prompt`).
#[derive(Clone)]
pub(crate) struct Prompt {
    /// The question; after a line break, the smaller print under it.
    pub(crate) text: String,
    /// (label, the command the button runs; empty = just close).
    pub(crate) buttons: Vec<(String, String)>,
    /// The button Enter presses.
    pub(crate) focused: usize,
}

pub struct Shell {
    pub(crate) options: Options,
    /// The open project: its root, name and scenes (crate::project).
    pub project: crate::project::ProjectInfo,
    name: SharedString,
    /// The Scene view (scene_view.rs): its surface, the editor camera, gizmos. Above `game`: its views drop first.
    pub(crate) scene: crate::scene_view::SceneView,
    /// Where each frame's time goes (perf.rs): the `perf` script action and the AGPU_PERF line.
    pub(crate) perf: crate::perf::Perf,
    // view, game: dropped in this order, each keeps the context alive
    pub(crate) view: agpu::View,
    pub(crate) game: agpu::Game,
    pub(crate) surface: Option<Surface>,
    /// texture mode: the viewport element's bounds as of the last paint, and the frame shown
    pub(crate) viewport: Rc<Cell<Option<Bounds<Pixels>>>>,
    pub(crate) frame: Option<Arc<RenderImage>>,
    pixels: Vec<u8>,
    pub(crate) playing: bool,
    pub focus: FocusHandle,
    pub(crate) started: Instant,
    last_frame: Option<Instant>,
    /// Steps the game when the window gets no frames (covered, inactive, minimised: macOS stops drawing it, and the
    /// game only advanced in render(): ~1 s a frame in a background window). Started on the first render.
    ticker: Option<gpui::Task<()>>,
    /// A scripted file drag (`drop:`, scene_view.rs): where to, and the file.
    pub(crate) drop_test: Option<(gpui::Point<Pixels>, std::path::PathBuf)>,
    /// Held while playing: App Nap would throttle the ticker's timer in a background app.
    no_nap: Option<gpui::ActivityGuard>,
    /// The Game view alone in the window (`editor.fill-window`, the Game view's Full screen button), and with
    /// `whole_screen` the window full screen too (`editor.fullscreen`, F11). Esc leaves either. `full_screen_sync`: the window is to follow at the next frame.
    pub(crate) full_screen: bool,
    pub(crate) whole_screen: bool,
    full_screen_sync: bool,
    /// Unseen steps since `unseen_since` (one stderr line every 5 s while the window gets no frames).
    unseen: (u32, Option<Instant>),
    /// When the last render() returned its elements.
    render_end: Option<Instant>,
    /// Frames forced while the window got none (forced_draw).
    forced: (u64,),
    numbers: Numbers,
    shown: String,
    shown_at: Instant,
    frames_since_shown: u32,
    cpu_start: f64,

    pub state: Arc<EditorState>,
    pub extensions: Box<dyn Extensions>,
    pub(crate) views: Vec<ViewInfo>,
    plugin_commands: Vec<CommandInfo>,
    /// Plugins' UI trees, shared with the frame that draws them (a tree with a row per entity is not copied per frame).
    pub trees: HashMap<ViewKey, std::rc::Rc<Value>>,
    /// `scene.changed` to the plugins: owed, and when it last went (at most 10 a second: a gizmo drag changes the
    /// scene every frame, and each one makes a plugin that lists entities ask for all of them again).
    scene_changed: (bool, Option<Instant>),
    /// `audio.heard` to the plugins: the voice slots last announced as heard, and when (checked 5 times a second,
    /// announced when the set changes and every 2 s besides, for a plugin that subscribed since).
    heard: ((Vec<u32>, Vec<u32>), Option<Instant>, Option<Instant>),
    /// The `audio` service's sound tunes last handed the game (bus.rs SOUND_TUNES_REVISION).
    tunes_given: u64,
    pub docks: crate::docks::Docks,
    console: Vec<LogLine>,
    pub(crate) hosts: Vec<HostRow>,
    pub widgets: WidgetStates,
    /// The inspector and hierarchy panels' own state (inspector.rs).
    pub(crate) inspector: crate::inspector::InspectorState,
    /// A question over the window (ops.rs): its text and its buttons as (label, the command it runs).
    pub(crate) prompt: Option<Prompt>,
    /// The asset browser (assets/): the project's index, thumbnails, the panel's state. Its threads stop on drop.
    pub(crate) assets: crate::assets::Browser,
    /// The project's libraries: the Libraries panel and the library.* commands (libraries_panel.rs).
    pub(crate) libraries: crate::libraries_panel::Libraries,
    /// The Animation panel: the watched character's Animate calls and bones (anim_panel.rs).
    pub(crate) anim: crate::anim_panel::AnimState,
    /// The Scene view's acoustics drawing (acoustics.rs, teammate audio-lab).
    pub(crate) acoustics: crate::acoustics::AcousticsView,
    /// The Export panel and the export.* commands (export_panel.rs).
    pub(crate) export: crate::export_panel::ExportState,
    /// The Game view's device preview: phone / tablet sizes, touch, tilt, lifecycle (device_preview.rs).
    pub(crate) device: crate::device_preview::DevicePreview,
    /// Multiplayer playtesting: the session, local clients, conditions, the net debugger (multiplayer.rs).
    pub(crate) net: crate::multiplayer::Multiplayer,
    pub(crate) palette: Option<String>,
    ui_events: u32,
    reloads: u32,
    /// The recording in progress: when it started and its file.
    recording: Option<(Instant, PathBuf)>,
    /// It is of the game alone.
    recording_game: bool,
    /// The file being finished, and the screenshot being written.
    finishing: Option<PathBuf>,
    shot: Option<PathBuf>,
    recorded: u32,
    /// The frame count when the recording started (for the frame rate while recording).
    recording_from: usize,
}

fn cpu_seconds() -> f64 {
    crate::sys::cpu_seconds()
}

fn percentile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[((v.len() - 1) as f64 * p).round() as usize]
}

fn mean(values: &[f64]) -> f64 {
    if values.is_empty() { 0.0 } else { values.iter().sum::<f64>() / values.len() as f64 }
}

/// GPUI key name -> JavaScript keyCode (the runtime's convention).
fn js_key(key: &str) -> Option<u32> {
    Some(match key {
        "left" => 37,
        "up" => 38,
        "right" => 39,
        "down" => 40,
        "space" => 32,
        "enter" => 13,
        "escape" => 27,
        "tab" => 9,
        "shift" => 16,
        k if k.len() == 1 => {
            let c = k.chars().next()?.to_ascii_uppercase();
            if c.is_ascii_alphanumeric() { c as u32 } else { return None }
        }
        _ => return None,
    })
}

pub(crate) const EDITOR: &str = "editor";

/// The window's CGWindowID (what the recorder captures), set once the window exists.
pub static WINDOW_NUMBER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

impl Shell {
    /// The shell of one open project. `opened` comes from `welcome::Root`, which makes the runtime's context once per
    /// process and loads the game before the shell exists (a project that does not load is an error page there).
    /// A project or scene switch drops this entity and makes a new one: everything project-bound is a field here.
    pub fn new(options: Options, opened: crate::project::Opened, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let crate::project::Opened { info: project, context, game, libraries } = opened;
        // the toolbar carries the editor's name, not the project's
        let name: SharedString = "A&GPU".into();

        let net_context = context.clone();
        let project_root = project.root.clone();
        let (view, surface) = match options.mode {
            Mode::Native => {
                let surface = Surface::new(crate::native_input::Panel::Game, window, cx);
                // the drawable gets its real size on the first frame, when GPUI has laid the view out
                let mut view = unsafe { agpu::View::for_surface(&context, surface.layer_ptr(), 64, 64) }.unwrap_or_else(|e| panic!("{e}"));
                // GPUI's frame callback paces the loop; a present that waits for the display would hold the UI thread
                view.set_vsync(false).unwrap_or_else(|e| eprintln!("agpu-editor: vsync off: {e}"));
                (view, Some(surface))
            }
            Mode::Texture => (agpu::View::offscreen(&context, 64, 64).unwrap_or_else(|e| panic!("{e}")), None),
        };

        let scene = crate::scene_view::SceneView::new(&context, (options.mode == Mode::Native).then(|| Surface::new(crate::native_input::Panel::Scene, window, cx)));
        let state = Arc::new(EditorState::load_file(project.scene_file()));
        let extensions: Box<dyn Extensions> = if options.gallery { Box::new(Gallery::new()) } else { crate::ext::connect(&options.project, state.clone()).unwrap_or_else(|| Box::new(crate::ext::NoExtensions)) };

        // the editor's own views
        let views = vec![
            ViewInfo { key: ViewKey::new(EDITOR, "viewport"), title: "Game".into(), dock: "center".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "scene"), title: "Scene".into(), dock: "center".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "hierarchy"), title: "Hierarchy".into(), dock: "left".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "inspector"), title: "Inspector".into(), dock: "right".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "console"), title: "Console".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "assets"), title: "Assets".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "hosts"), title: "Hosts".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "libraries"), title: "Libraries".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "animation"), title: "Animation".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "export"), title: "Export".into(), dock: "bottom".into(), host: String::new() },
            ViewInfo { key: ViewKey::new(EDITOR, "network"), title: "Network".into(), dock: "right".into(), host: String::new() },
        ];
        let docks = crate::docks::Docks::open(&options.project);
        // the asset browser; plugins read it through the bus (assets.list / assets.get)
        let assets = crate::assets::Browser::new(&project.root, options.background);
        let service = assets.service();
        state.set_asset_source(Arc::new(move |method: &str, params: &Value| if method == "list" { service.list(params) } else { service.get(params) }));

        let mut shell = Shell {
            options,
            project,
            name,
            scene,
            perf: Default::default(),
            view,
            game,
            surface,
            viewport: Rc::default(),
            frame: None,
            pixels: Vec::new(),
            playing: true,
            focus: cx.focus_handle(),
            started: Instant::now(),
            last_frame: None,
            ticker: None,
            drop_test: None,
            no_nap: None,
            full_screen: false,
            whole_screen: false,
            full_screen_sync: false,
            unseen: (0, None),
            render_end: None,
            forced: (0,),
            numbers: Numbers::default(),
            shown: String::new(),
            shown_at: Instant::now(),
            frames_since_shown: 0,
            cpu_start: cpu_seconds(),
            state,
            extensions,
            views: Vec::new(),
            plugin_commands: Vec::new(),
            trees: HashMap::new(),
            scene_changed: (false, None),
            heard: ((Vec::new(), Vec::new()), None, None),
            tunes_given: 0,
            docks,
            console: Vec::new(),
            hosts: Vec::new(),
            widgets: WidgetStates::default(),
            inspector: Default::default(),
            prompt: None,
            assets,
            libraries,
            anim: Default::default(),
            acoustics: Default::default(),
            export: Default::default(),
            device: Default::default(),
            net: crate::multiplayer::Multiplayer::new(net_context, project_root),
            palette: None,
            ui_events: 0,
            reloads: 0,
            recording: None,
            recording_game: false,
            finishing: None,
            shot: None,
            recorded: 0,
            recording_from: 0,
        };
        shell.set_views(EDITOR, views);
        // the project's mounted asset sources, over the bus's hub (assets/sources.rs)
        #[cfg(feature = "bus")]
        shell.attach_sources();
        shell.log(EDITOR, "info", format!("opened {}", shell.options.project.display()));
        if crate::recorder::use_screencapturekit() {
            // only the fallback looks at the permission (and never asks here)
            if !crate::recorder::permitted() {
                shell.log(EDITOR, "warn", "recording through ScreenCaptureKit (the fallback) without Screen Recording permission: Record and the screenshot button will ask for it (command editor.screen-permission-settings; editor.record-source goes back to the built-in recorder)".into());
            }
            eprintln!("agpu-editor: recorder: ScreenCaptureKit, screen recording permission: {}", crate::recorder::permitted());
        } else {
            eprintln!("agpu-editor: recorder: built in (no screen recording permission needed)");
        }
        shell
    }

    pub fn log(&mut self, source: &str, level: &str, text: String) {
        // AGPU_CONSOLE_STDERR=1: the console's lines also go to stderr (a test's log can check what the panel says)
        static ECHO: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        let echo = *ECHO.get_or_init(|| std::env::var_os("AGPU_CONSOLE_STDERR").is_some_and(|v| v == "1"));
        for line in text.lines() {
            if echo {
                eprintln!("console [{source}] {level}: {line}");
            }
            self.console.push(LogLine { source: source.to_string(), level: level.to_string(), text: line.to_string() });
        }
        let extra = self.console.len().saturating_sub(2000);
        self.console.drain(..extra);
    }

    /// Replaces the views that come from one source (the editor itself, or the plugins); new ones get a place in
    /// the layout.
    fn set_views(&mut self, source: &str, views: Vec<ViewInfo>) {
        let builtin = source == EDITOR;
        self.views.retain(|v| (v.key.plugin == EDITOR) != builtin);
        self.views.extend(views);
        self.place_views();
    }

    /// The bus is being started again (libraries_panel.rs): its views and commands go until the new one names them.
    pub(crate) fn forget_plugin_views(&mut self) {
        self.set_views("plugins", Vec::new());
        self.plugin_commands.clear();
    }

    fn set_playing(&mut self, playing: bool) {
        self.playing = playing;
        self.game.set_paused(!playing);
    }

    /// The commands of the palette: the editor's own, then every plugin's.
    fn commands(&self) -> Vec<CommandInfo> {
        let mut all = vec![
            CommandInfo { id: "editor.play".into(), title: "Editor: Play / Pause".into() },
            CommandInfo { id: "editor.stop".into(), title: "Editor: Stop (start the scene over, paused)".into() },
            CommandInfo { id: "editor.record".into(), title: "Editor: Record the window to a video (start / stop)".into() },
            CommandInfo { id: "editor.fill-window".into(), title: "Editor: The game fills the window (on / off; Esc leaves)".into() },
            CommandInfo { id: "editor.fullscreen".into(), title: "Editor: The game fills the whole screen (F11; Esc or F11 leaves)".into() },
            CommandInfo { id: "editor.record-game".into(), title: "Editor: Record only the game to a video (start / stop)".into() },
            CommandInfo { id: "editor.screenshot".into(), title: "Editor: Screenshot of the window".into() },
            CommandInfo { id: "editor.record-source".into(), title: "Editor: Record through ScreenCaptureKit instead of the built-in recorder (on / off; needs Screen Recording permission)".into() },
            CommandInfo { id: "editor.screen-permission-settings".into(), title: "Editor: Open System Settings at Screen Recording (permission for record / screenshot)".into() },
        ];
        for host in &self.hosts {
            all.push(CommandInfo { id: format!("editor.restart-host.{}", host.name), title: format!("Editor: Restart the {} host", host.name) });
        }
        all.extend(crate::project::commands(&self.project));
        all.extend(self.entity_commands());
        all.extend(self.scene_commands());
        all.extend(self.asset_commands());
        all.extend(self.library_commands());
        all.extend(self.anim_commands());
        all.extend(self.export_commands());
        all.extend(self.device_commands());
        all.extend(self.net_commands());
        all.extend(self.layout_commands());
        all.extend(self.plugin_commands.iter().cloned());
        all
    }

    pub fn run_command(&mut self, id: &str) {
        self.log(EDITOR, "info", format!("command {id}"));
        if crate::project::command(id, &self.project) {
            return;
        }
        match id {
            "editor.play" => self.set_playing(!self.playing),
            "editor.stop" => {
                // from the document: the game starts over where the scene file has things, not where they moved to
                if self.state.has_file() {
                    let _ = self.game.set_scene_json(&self.state.document_text());
                }
                if let Err(e) = self.game.reset() {
                    self.log(EDITOR, "error", e.to_string());
                }
                self.set_playing(false);
            }
            "editor.fullscreen" => self.set_full_screen(!self.whole_screen, true),
            "editor.fill-window" => self.set_full_screen(!self.full_screen || self.whole_screen, false),
            "editor.record" => self.toggle_recording(false),
            "editor.record-game" => self.toggle_recording(true),
            "editor.screen-permission-settings" => self.open_screen_permission_settings(),
            "editor.record-source" => {
                let on = !crate::recorder::use_screencapturekit();
                match crate::recorder::set_use_screencapturekit(on) {
                    Ok(()) if on => self.log(EDITOR, "info", "recording through ScreenCaptureKit (needs Screen Recording permission)".into()),
                    Ok(()) => self.log(EDITOR, "info", "recording with the built-in recorder (no permission needed)".into()),
                    Err(e) => self.log(EDITOR, "error", format!("the setting could not be saved: {e}")),
                }
            }
            "editor.screenshot" => {
                let window = WINDOW_NUMBER.load(std::sync::atomic::Ordering::Relaxed);
                let path = crate::recorder::output_path("png");
                if !crate::recorder::ready() {
                    self.screen_permission_missing("A screenshot");
                } else if self.shot.is_none() && crate::recorder::screenshot(window, &path) {
                    self.shot = Some(path);
                }
            }
            // editor.undo / editor.redo, entity.*, component.* (ops.rs)
            _ if self.entity_command(id) => {}
            _ if self.scene_command(id) => {}
            _ if self.asset_command(id) => {}
            _ if self.library_command(id) => {}
            _ if self.anim_command(id) => {}
            _ if self.export_command(id) => {}
            _ if self.device_command(id) => {}
            _ if self.net_command(id) => {}
            _ if self.layout_command(id) => {}
            _ => match id.strip_prefix("editor.restart-host.") {
                Some(host) => self.extensions.restart_host(host),
                None => self.extensions.run_command(id),
            },
        }
    }

    /// The game alone in the window (`whole`: and the window full screen), or back to the panels. The window follows
    /// at the next frame (render).
    pub(crate) fn set_full_screen(&mut self, on: bool, whole: bool) {
        self.full_screen = on;
        let whole = on && whole;
        if self.whole_screen != whole {
            self.whole_screen = whole;
            self.full_screen_sync = true;
        }
    }

    /// The record button: starts a recording of the whole window, or stops the running one and saves it.
    /// `game`: the game view alone, without the editor round it.
    fn toggle_recording(&mut self, game: bool) {
        use crate::recorder::{self, State};
        match recorder::state() {
            State::Recording => {
                recorder::stop();
                self.finishing = self.recording.take().map(|(_, path)| path);
                // the editor's own frame rate with the capture running, against the frames just before it
                let all = &self.numbers.intervals_ms;
                let from = self.recording_from.min(all.len());
                let (during, before) = (mean(&all[from..]), mean(&all[from.saturating_sub(300)..from]));
                if during > 0.0 && before > 0.0 {
                    let line = format!("editor frame rate while recording: {:.1} fps (p99 interval {:.1} ms); before: {:.1} fps", 1000.0 / during, percentile(&all[from..], 0.99), 1000.0 / before);
                    eprintln!("agpu-editor: {line}");
                    self.log(EDITOR, "info", line);
                }
            }
            State::Idle => {
                if !game && !recorder::ready() {
                    // the ScreenCaptureKit fallback only; never silent: macOS is asked once on a person's click, and a question says what to switch on
                    self.screen_permission_missing("Recording a video");
                    return;
                }
                let path = recorder::named_path(if game { "game" } else { "editor" }, "mp4");
                let window = WINDOW_NUMBER.load(std::sync::atomic::Ordering::Relaxed);
                let started = if game { recorder::start_game(window, &path, 60) } else { recorder::start(window, &path, 60) };
                if started {
                    self.recording_game = game;
                    if game {
                        self.run_command("view.show.editor/viewport");
                    }
                    self.log(EDITOR, "info", format!("recording the {} to {}", if game { "game" } else { "window" }, path.display()));
                    self.recording = Some((Instant::now(), path));
                    self.recording_from = self.numbers.intervals_ms.len();
                }
            }
            State::Starting | State::Finishing => {}
        }
    }

    /// What the recorder did since the last frame: a start that failed, a file that is written, a screenshot.
    fn poll_recorder(&mut self) {
        use crate::recorder::{self, State};
        let state = recorder::state();
        if state == State::Idle {
            if let Some(path) = self.finishing.take() {
                let error = recorder::error();
                if error.is_empty() {
                    self.recorded += 1;
                    self.log(EDITOR, "info", format!("saved {} ({} frames, {:.2} s of sound, {})", path.display(), recorder::frames(), recorder::audio_frames() as f64 / 48000.0, recorder::info()));
                    eprintln!("agpu-editor: saved {}", path.display());
                } else {
                    self.log(EDITOR, "error", format!("recording {}: {error}", path.display()));
                }
            }
            if let Some((_, path)) = self.recording.take() {
                // it never started, or the capture stopped by itself
                self.log(EDITOR, "error", format!("recording {}: {}", path.display(), recorder::error()));
                eprintln!("agpu-editor: recording failed: {}", recorder::error());
            }
        }
        if let Some(saved) = recorder::screenshot_done() {
            if let Some(path) = self.shot.take() {
                if saved {
                    self.log(EDITOR, "info", format!("saved {}", path.display()));
                    eprintln!("agpu-editor: saved {}", path.display());
                } else {
                    self.log(EDITOR, "error", format!("screenshot {}: {}", path.display(), recorder::error()));
                }
            }
        }
    }

    /// A command typed into the palette with its arguments ("scene.move 0 1 0"): the first word is a command's
    /// name and more follows. It runs as typed instead of the first match.
    pub(crate) fn typed_command(&self) -> Option<String> {
        let query = self.palette.as_deref()?.trim();
        let (name, rest) = query.split_once(char::is_whitespace)?;
        (!rest.trim().is_empty() && self.commands().iter().any(|c| c.id.split_whitespace().next() == Some(name))).then(|| query.to_string())
    }

    pub(crate) fn filtered_commands(&self) -> Vec<CommandInfo> {
        let query = self.palette.clone().unwrap_or_default().to_lowercase();
        // a command with an argument, typed out ("project.open /path/to/folder"), is offered as it is
        let typed = crate::project::typed_command(self.palette.as_deref().unwrap_or(""));
        typed.into_iter().chain(self.commands().into_iter().filter(|c| query.split_whitespace().all(|word| c.title.to_lowercase().contains(word) || c.id.contains(word)))).collect()
    }

    /// What the extensions said since the last frame.
    fn poll_extensions(&mut self) {
        for event in self.extensions.poll() {
            match event {
                ExtEvent::Host { host, status, runtime } => {
                    let line = match &status {
                        HostStatus::Starting => "starting".to_string(),
                        HostStatus::Running => format!("running ({runtime})"),
                        HostStatus::Restarting => "restarting".to_string(),
                        HostStatus::Disabled(why) => format!("disabled: {why}"),
                    };
                    self.log(&host, if matches!(status, HostStatus::Disabled(_)) { "error" } else { "info" }, format!("host {line}"));
                    match self.hosts.iter_mut().find(|h| h.name == host) {
                        Some(row) => {
                            row.status = status;
                            if !runtime.is_empty() {
                                row.runtime = runtime;
                            }
                        }
                        None => self.hosts.push(HostRow { name: host, status, runtime }),
                    }
                }
                ExtEvent::Views(views) => self.set_views("plugins", views),
                ExtEvent::Commands(commands) => self.plugin_commands = commands,
                ExtEvent::Tree { key, tree } => {
                    self.trees.insert(key, std::rc::Rc::new(tree));
                }
                ExtEvent::Log { source, level, text } => self.log(&source, &level, text),
                ExtEvent::Reload { plugin, ok, ms, error } => {
                    self.reloads += ok as u32;
                    let text = if ok { format!("reloaded in {ms:.0} ms, state kept") } else { format!("reload failed, the old code keeps running: {}", error.unwrap_or_default()) };
                    self.log(&plugin, if ok { "info" } else { "error" }, text);
                }
            }
        }
        for (level, line) in agpu::drain_log() {
            let level = match level {
                agpu::LogLevel::Info => "info",
                agpu::LogLevel::Warn => "warn",
                agpu::LogLevel::Error => "error",
            };
            self.log("engine", level, line);
        }
        // edits made through the services (the inspector, a plugin's scene.set) reach the running game here
        self.apply_game_edits();
        for command in self.state.take_commands() {
            self.run_command(&command);
        }
    }

    /// After the editor itself changed the scene or the selection (its panels, undo): the plugins that subscribed
    /// hear of it. What a plugin changes through the bus, the bus announces.
    pub(crate) fn publish_own_changes(&mut self, before: (u64, u64)) {
        let now = self.state.revisions();
        // (called every frame from the frame loop, so an owed announcement goes out when its time comes)
        self.scene_changed.0 |= now.0 != before.0;
        if self.scene_changed.0 && self.scene_changed.1.is_none_or(|at| at.elapsed() >= std::time::Duration::from_millis(100)) {
            self.scene_changed = (false, Some(Instant::now()));
            self.extensions.publish("scene.changed", json!({}));
        }
        if now.1 != before.1 {
            self.extensions.publish("selection.changed", json!({ "entities": self.state.selection() }));
        }
    }

    /// Which sounds the listener hears now, to the plugins (`audio.heard`): `{slots: [k], levels: [per slot], clips: [id]}`,
    /// a voice slot or a sound of the list heard when it reaches the ear above about -50 dB.
    fn publish_heard(&mut self) {
        const HEARD: f32 = 0.003;
        let tick = std::time::Duration::from_millis(200);
        if self.heard.1.is_some_and(|at| at.elapsed() < tick) {
            return;
        }
        self.heard.1 = Some(Instant::now());
        let levels = self.game.voice_levels();
        let slots: Vec<u32> = levels.iter().enumerate().filter(|(_, l)| **l >= HEARD).map(|(k, _)| k as u32).collect();
        let clips: Vec<u32> = self.game.sound_levels().iter().enumerate().filter(|(_, l)| **l >= HEARD).map(|(k, _)| k as u32).collect();
        let stale = self.heard.2.is_none_or(|at| at.elapsed() >= std::time::Duration::from_secs(2));
        // the sounds tuned in the Sounds panel: when they change, and with every 2 s announcement (a reset game has them too)
        let revision = crate::bus::SOUND_TUNES_REVISION.load(std::sync::atomic::Ordering::Relaxed);
        if revision != self.tunes_given || stale {
            self.tunes_given = revision;
            let tunes: Vec<(u32, (f32, f32))> = crate::bus::SOUND_TUNES.lock().unwrap().iter().map(|(k, v)| (*k, *v)).collect();
            for (id, (volume, pitch)) in tunes {
                self.game.tune_sound(id, volume, pitch);
            }
        }
        if (slots != self.heard.0.0 || clips != self.heard.0.1) || stale {
            let rounded: Vec<f32> = levels.iter().map(|l| (l * 1000.0).round() / 1000.0).collect();
            self.extensions.publish("audio.heard", json!({ "slots": slots, "levels": rounded, "clips": clips }));
            self.heard.0 = (slots, clips);
            self.heard.2 = Some(Instant::now());
        }
    }

    /// An event from a widget of a view: the editor's own views handle it here, a plugin's goes over the bus.
    pub fn ui_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value) {
        self.ui_events += 1;
        if key.plugin != EDITOR {
            self.extensions.ui_event(key, id, kind, value);
            return;
        }
        // a section opening, a picker opening: the renderer's own state (ui.rs)
        if self.widget_event(key, id, kind, &value) {
            return;
        }
        let before = self.state.revisions();
        self.editor_view_event(key, id, kind, value);
        self.publish_own_changes(before);
    }

    fn editor_view_event(&mut self, key: &ViewKey, id: &str, kind: &str, value: Value) {
        match (key.view.as_str(), id) {
            ("hierarchy", id) => self.hierarchy_event(id, kind, value),
            ("inspector", id) => self.inspector_event(id, kind, value),
            ("libraries", id) => self.libraries_event(id, kind, value),
            ("animation", id) => self.anim_event(id, kind, value),
            ("export", id) => self.export_event(id, kind, value),
            ("device", id) => self.device_event(id, kind, value),
            ("network", id) => self.net_event(id, kind, value),
            ("toolbar", id) => self.toolbar_event(id, kind, value),
            ("hosts", id) => {
                if let Some(host) = id.strip_prefix("restart.") {
                    self.extensions.restart_host(host);
                }
            }
            _ => {}
        }
    }

    /// The tree of one of the editor's own views, built from the same services plugins use.
    pub(crate) fn builtin_tree(&self, view: &str) -> Value {
        match view {
            "hierarchy" => (*self.hierarchy_tree()).clone(),
            "inspector" => (*self.inspector_tree()).clone(),
            "libraries" => self.libraries_tree(),
            "animation" => self.anim_tree(),
            "export" => self.export_tree(),
            "network" => self.net_tree(),
            "hosts" => {
                let mut rows = Vec::new();
                for host in &self.hosts {
                    let status = match &host.status {
                        HostStatus::Starting => "starting".to_string(),
                        HostStatus::Running => "running".to_string(),
                        HostStatus::Restarting => "restarting".to_string(),
                        HostStatus::Disabled(why) => format!("disabled ({why})"),
                    };
                    // the first line beside the name; the rest (a build error, an install hint) under it
                    let (first, rest) = status.split_once('\n').unwrap_or((&status, ""));
                    rows.push(json!({ "t": "row", "children": [
                        { "t": "button", "id": format!("restart.{}", host.name), "text": "Restart" },
                        { "t": "text", "text": host.name, "style": "title" },
                        { "t": "text", "text": first },
                        { "t": "text", "text": host.runtime, "style": "dim" }
                    ] }));
                    for line in rest.lines().filter(|l| !l.trim().is_empty()).take(8) {
                        rows.push(json!({ "t": "text", "text": line, "style": "mono" }));
                    }
                }
                if rows.is_empty() {
                    rows.push(json!({ "t": "text", "text": "No extension hosts.", "style": "dim" }));
                }
                json!({ "t": "column", "gap": 4, "children": rows })
            }
            _ => json!({ "t": "text", "text": "?" }),
        }
    }

    /// The viewport's size in the pixels the game renders: from the native view's bounds, or the element's.
    fn target_size(&self, window: &Window) -> Option<(u32, u32, f32)> {
        if let Some(size) = self.device_target_size() {
            // the device preview: the game at the phone's own pixel size, shown scaled into its letterbox
            return Some(size);
        }
        let scale = if self.options.points { 1.0 } else { window.scale_factor() };
        let (w, h) = match &self.surface {
            Some(surface) => {
                surface.size()
            }
            None => {
                let bounds = self.viewport.get()?;
                (f32::from(bounds.size.width), f32::from(bounds.size.height))
            }
        };
        let (w, h) = ((w * scale).round() as u32, (h * scale).round() as u32);
        (w >= 8 && h >= 8).then_some((w, h, scale))
    }

    /// The ticker's turn: while playing, a window that has had no frame for 50 ms (macOS draws no covered or hidden
    /// window) still advances its game, its sound and its recorder tap, drawing only the small offscreen view.
    fn unseen_step(&mut self, window: &mut Window) {
        if !self.playing || self.last_frame.is_some_and(|last| last.elapsed() < std::time::Duration::from_micros(14_800)) {
            return;
        }
        if self.render_end.is_some_and(|end| end.elapsed() < std::time::Duration::from_millis(50)) {
            return;   // the window is drawing: render() steps the game
        }
        self.scene.game_shown = false;
        let start = Instant::now();
        self.step(window);
        // the session's other players keep their network alive too (a client that stops polling times out)
        self.net_tick(window);
        let since = *self.unseen.1.get_or_insert(start);
        self.unseen.0 += 1;
        if since.elapsed().as_secs_f64() >= 5.0 {
            eprintln!("agpu-editor: no window frames: the game ran {} frames in {:.1} s unseen (last step {:.1} ms)", self.unseen.0, since.elapsed().as_secs_f64(), start.elapsed().as_secs_f64() * 1000.0);
            self.unseen = (0, None);
        }
    }

    /// A frame forced while macOS gives the window none (covered, minimised, another Space): for a `--background` run
    /// (its script and recorder must go on), a recording, or AGPU_DRAW_OCCLUDED=1. Some(content view) when one is due:
    /// up to 60 a second, only after 14.5 ms without a real frame. The ticker draws it outside this update.
    fn forced_draw(&mut self, window: &mut Window) -> Option<usize> {
        static ALWAYS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        let always = *ALWAYS.get_or_init(|| std::env::var_os("AGPU_DRAW_OCCLUDED").is_some_and(|v| v == "1"));
        let recording = crate::recorder::state() != crate::recorder::State::Idle;
        if !(self.options.background || recording || always) {
            return None;
        }
        if self.render_end.is_some_and(|end| end.elapsed() < std::time::Duration::from_micros(14_500)) {
            return None;
        }
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let RawWindowHandle::AppKit(handle) = HasWindowHandle::window_handle(window).ok()?.as_raw() else { return None };
        if self.forced.0 == 0 {
            eprintln!("agpu-editor: the window gets no frames from macOS: drawing it from the ticker (background run / recording)");
        }
        self.forced.0 += 1;
        Some(handle.ns_view.as_ptr() as usize)
    }

    /// One frame of the game: resize when the viewport changed, advance, render (and read back, in texture mode).
    fn step(&mut self, window: &mut Window) {
        let now = Instant::now();
        // the device preview's frame-rate cap (mobile pacing): a frame waits until its time has come
        // (and a multiplayer session: the game steps at 60 fps as a player does, not as fast as the editor draws)
        if let (Some(interval), Some(last)) = (self.device_frame_interval().or_else(|| self.net_frame_interval()), self.last_frame) {
            if now - last < interval {
                return;
            }
        }
        let dt = self.last_frame.map_or(1.0 / 60.0, |last| (now - last).as_secs_f64());
        if let Some(last) = self.last_frame {
            self.numbers.intervals_ms.push((now - last).as_secs_f64() * 1000.0);
            self.perf.add("interval", (now - last).as_secs_f64() * 1000.0);
            // from the end of the last render() to the start of this one: GPUI's layout and paint, then the wait
            if let Some(end) = self.render_end {
                self.perf.add("gpui+wait", (now - end).as_secs_f64() * 1000.0);
            }
        }
        self.last_frame = Some(now);

        // the Game panel is rendered only while it is on screen (painted in the frame before this one); the Scene
        // panel likewise, in scene_frame. Hidden, the game still advances: its ticks run in a small offscreen render.
        let game_size = if std::mem::take(&mut self.scene.game_shown) { self.target_size(window) } else { None };
        if let Some((w, h, scale)) = game_size {
            if self.view.size() != (w, h) {
                if let Some(surface) = &self.surface {
                    surface.set_drawable(w, h, scale);
                }
                if let Err(e) = self.view.resize(w, h) {
                    eprintln!("agpu-editor: resize: {e}");
                    return;
                }
            }
            // the device preview: the letterbox can change shape with the view at the same pixel size
            if self.device.on && self.device.drawable != Some((w, h, scale)) {
                if let Some(surface) = &self.surface {
                    surface.set_drawable(w, h, scale);
                }
                self.device.drawable = Some((w, h, scale));
            } else if !self.device.on {
                self.device.drawable = None;
            }
        }
        let (w, h) = self.view.size();

        // (before this frame's GPU work is queued: the Scene view's readback waits for the queue)
        self.scene_prepare();
        let start = Instant::now();
        let result = self.game.update(dt.min(0.25)).and_then(|_| if game_size.is_some() { self.game.render(&mut self.view) } else { self.render_sim() });
        if let Err(e) = result {
            eprintln!("agpu-editor: {e}");
            return;
        }
        self.perf.lap("game update+render", start);
        self.publish_heard();
        // the viewports' input, and the Scene view's own render of the scene
        let scene_start = Instant::now();
        self.scene_frame(window, dt);
        self.perf.lap("scene_frame", scene_start);
        self.numbers.step_ms.push(start.elapsed().as_secs_f64() * 1000.0);

        if self.surface.is_none() && game_size.is_some() {
            // the fallback path: a blocking readback into CPU memory, then an upload into GPUI's atlas at paint
            let start = Instant::now();
            self.pixels.resize(w as usize * h as usize * 4, 0);
            if self.view.read_pixels(&mut self.pixels).is_ok() {
                let mut bgra = self.pixels.clone();
                for p in bgra.chunks_exact_mut(4) {
                    p.swap(0, 2); // GPUI's images are BGRA
                }
                if let Some(buffer) = image::RgbaImage::from_raw(w, h, bgra) {
                    let frame = Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)]));
                    if let Some(old) = self.frame.replace(frame) {
                        let _ = window.drop_image(old); // or every frame stays in the atlas
                    }
                }
            }
            self.numbers.readback_ms.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        let stats = self.game.stats();
        if stats.gpu_ms > 0.0 {
            self.numbers.gpu_ms.push(stats.gpu_ms);
        }

        self.frames_since_shown += 1;
        let since = self.shown_at.elapsed().as_secs_f64();
        if since >= 0.5 {
            let recent = &self.numbers.step_ms[self.numbers.step_ms.len().saturating_sub(self.frames_since_shown as usize)..];
            self.shown = format!("{:.0} fps   game {:.2} ms   frame {}   {}x{}", self.frames_since_shown as f64 / since, mean(recent), stats.frame, w, h);
            self.shown_at = Instant::now();
            self.frames_since_shown = 0;
        }
    }

    /// One action of the test script (`--script`). The script's clock and loop are `welcome::Root`'s, so a script
    /// goes on across a project switch; `quit` and the project actions are handled there.
    pub fn script_action(&mut self, action: &str, window: &mut Window, cx: &mut Context<Self>) {
        let _ = &cx;
        {
            let (verb, rest) = action.split_once(':').unwrap_or((action, ""));
            let view_key = |text: &str| text.rsplit_once('/').map(|(p, v)| ViewKey::new(p, v));
            match verb {
                // window:hide (ordered out: no window frames, as a fully covered window), window:minimize, window:show
                // (tests of the forced frames: the script and a recording must go on)
                #[cfg(target_os = "macos")]
                "window" => {
                    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                    if let Ok(RawWindowHandle::AppKit(handle)) = HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
                        // SAFETY: the window's live NSView, on the main thread
                        unsafe {
                            let ns_window: *mut AnyObject = msg_send![handle.ns_view.as_ptr() as *mut AnyObject, window];
                            match rest {
                                "hide" => { let _: () = msg_send![ns_window, orderOut: std::ptr::null_mut::<AnyObject>()]; }
                                "minimize" => { let _: () = msg_send![ns_window, miniaturize: std::ptr::null_mut::<AnyObject>()]; }
                                _ => {
                                    let _: () = msg_send![ns_window, deminiaturize: std::ptr::null_mut::<AnyObject>()];
                                    let _: () = msg_send![ns_window, orderBack: std::ptr::null_mut::<AnyObject>()];
                                }
                            }
                            let state: usize = msg_send![ns_window, occlusionState];
                            eprintln!("agpu-editor: window:{rest}: occlusion visible {}", state & 2 != 0);
                        }
                    }
                }
                "pause" => self.set_playing(false),
                "play" => self.set_playing(true),
                "stop" => self.run_command("editor.stop"),
                "command" => self.run_command(rest),
                "palette" => self.palette = if self.palette.is_some() { None } else { Some(String::new()) },
                "palette-type" => self.palette = Some(rest.to_string()),
                // prompt:INDEX or prompt:LABEL presses a button of the open question; prompt-key:NAME[:shift] is a key
                "prompt" => {
                    let at = rest.parse::<usize>().ok().or_else(|| self.prompt.as_ref().and_then(|p| p.buttons.iter().position(|b| b.0.eq_ignore_ascii_case(rest))));
                    match (at, self.prompt.is_some()) {
                        (Some(at), true) => self.prompt_pick(at),
                        (_, false) => eprintln!("agpu-editor: prompt: no question is open"),
                        _ => eprintln!("agpu-editor: prompt: no button {rest}"),
                    }
                }
                "prompt-key" => {
                    let (key, shift) = rest.split_once(':').map_or((rest, false), |(k, m)| (k, m == "shift"));
                    if !self.prompt_key(key, shift) {
                        eprintln!("agpu-editor: prompt-key: no question is open");
                    }
                }
                "palette-run" => self.palette_run(),
                // palette-key:up|down moves the lit row (Enter: palette-run)
                "palette-key" => {
                    self.palette_key(rest);
                }
                "ui" => {
                    // ui:PLUGIN/VIEW/ID:KIND[:VALUE]
                    let mut parts = rest.splitn(3, ':');
                    let (target, kind, value) = (parts.next().unwrap_or(""), parts.next().unwrap_or("click"), parts.next());
                    let path = crate::libraries_panel::split_target(&self.views, target);   // a library plugin's id has a `/`
                    if let Some((plugin, view, id)) = path.as_ref().map(|(p, v, i)| (p.as_str(), v.as_str(), i.as_str())) {
                        let value = value.map(|v| serde_json::from_str(v).unwrap_or(Value::String(v.to_string()))).unwrap_or(Value::Null);
                        self.ui_event(&ViewKey::new(plugin, view), id, kind, value);
                    }
                }
                "type" => {
                    // type:PLUGIN/VIEW/ID:TEXT: the keys go through the field's own editing code
                    let (target, text) = rest.split_once(':').unwrap_or((rest, ""));
                    let path = crate::libraries_panel::split_target(&self.views, target);   // a library plugin's id has a `/`
                    if let Some((plugin, view, id)) = path.as_ref().map(|(p, v, i)| (p.as_str(), v.as_str(), i.as_str())) {
                        let key = ViewKey::new(plugin, view);
                        for c in text.chars() {
                            self.field_key(&key, id, "", Some(&c.to_string()), cx);
                        }
                    }
                }
                "field-key" => {
                    // field-key:PLUGIN/VIEW/ID:KEY: a key by name into a text box (left, shift-left, cmd-a, cmd-z, backspace, enter, ...)
                    let (target, name) = rest.rsplit_once(':').unwrap_or((rest, ""));
                    let path = crate::libraries_panel::split_target(&self.views, target);
                    if let Some((plugin, view, id)) = path.as_ref().map(|(p, v, i)| (p.as_str(), v.as_str(), i.as_str())) {
                        self.field_key(&ViewKey::new(plugin, view), id, name, None, cx);
                    }
                }
                "popup-key" => {
                    // popup-key:NAME: a key while a popup is open (up, down, enter, escape, backspace)
                    if !self.popup_key(rest, None) {
                        eprintln!("agpu-editor: popup-key: no popup is open");
                    }
                }
                "color" => {
                    // color:PLUGIN/VIEW/ID:sv:S,V | hue:H | alpha:A | hex:#rrggbb: the colour picker's pointer and hex box
                    let mut parts = rest.splitn(3, ':');
                    let (target, part, value) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
                    let path = crate::libraries_panel::split_target(&self.views, target);
                    if let Some((plugin, view, id)) = path.as_ref().map(|(p, v, i)| (p.as_str(), v.as_str(), i.as_str())) {
                        let key = ViewKey::new(plugin, view);
                        let numbers: Vec<f64> = value.split(',').filter_map(|n| n.trim().parse().ok()).collect();
                        match part {
                            "hex" => self.color_hex(&key, id, value),
                            "sv" if numbers.len() == 2 => self.color_drag(&key, id, "sv", numbers[0], 1.0 - numbers[1]),
                            "hue" | "alpha" if numbers.len() == 1 => self.color_drag(&key, id, part, numbers[0], 0.0),
                            _ => eprintln!("agpu-editor: color: sv:S,V | hue:H | alpha:A | hex:#rrggbb"),
                        }
                    }
                }
                "tab" => {
                    if let Some(key) = view_key(rest) {
                        if let Some(dock) = self.docks.layout.dock_of(&key).and_then(|d| self.docks.layout.dock_mut(d)) {
                            dock.active = dock.tabs.iter().position(|t| *t == key).unwrap_or(0);
                        }
                    }
                }
                "tile" => {
                    if let Some(dock) = view_key(rest).and_then(|key| self.docks.layout.dock_of(&key)).and_then(|d| self.docks.layout.dock_mut(d)) {
                        dock.tiled = !dock.tiled;
                    }
                }
                "caption" => self.set_caption(rest),
                // pointer-check:PATH: a pretended pointer hold is given back by PATH (native_input.rs)
                "pointer-check" => crate::native_input::pointer_check(rest),
                // pointer-fake:on|off: captures are pretended (the real pointer is never touched), so a scripted click
                // in the Game view takes the pointer lock through the real handlers
                "pointer-fake" => crate::native_input::fake(rest == "on"),
                "divider" => {
                    // divider:PATH:SHARE: drags the divider of the split at PATH ("" = the root, "b", "ba", ...) so the
                    // first side gets SHARE of the room, through the divider's own pointer functions
                    let (path, share) = rest.rsplit_once(':').unwrap_or(("", rest));
                    self.divider_script(path, share.parse().unwrap_or(0.5));
                }
                "drag" => {
                    // drag:PLUGIN/VIEW:TARGET:ZONE  (TARGET: window, or a view: the dock that holds it)
                    let mut parts = rest.splitn(3, ':');
                    let (view, target, zone) = (parts.next().and_then(view_key), parts.next().unwrap_or(""), parts.next().unwrap_or("center"));
                    let zone = match zone {
                        "left" => crate::layout::Zone::Left,
                        "right" => crate::layout::Zone::Right,
                        "top" => crate::layout::Zone::Top,
                        "bottom" => crate::layout::Zone::Bottom,
                        other => match other.strip_prefix("tab:").and_then(|n| n.parse().ok()) {
                            Some(n) => crate::layout::Zone::Tab(n),
                            None => crate::layout::Zone::Center,
                        },
                    };
                    let target = view_key(target);
                    if let Some(view) = view {
                        if !self.script_drag(&view, target.as_ref(), zone) {
                            eprintln!("agpu-editor: drag: no such target");
                        }
                    }
                }
                "select" => {
                    let before = self.state.revisions();
                    self.state.select(rest.parse().map(|id| vec![id]).unwrap_or_default());
                    self.publish_own_changes(before);
                }
                "kill" => self.extensions.kill_host(rest),
                "restart" => self.extensions.restart_host(rest),
                "resize" => {
                    let (w, h) = crate::parse_size(rest);
                    #[cfg(target_os = "macos")]
                    if self.options.background {
                        // a background window shows only as a sliver at the screen's right edge, and macOS stops
                        // drawing a window that is fully covered: keep its right edge where it is
                        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                        if let Ok(RawWindowHandle::AppKit(handle)) = HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
                            // SAFETY: the window's live NSView, on the main thread
                            unsafe {
                                let ns_window: *mut AnyObject = msg_send![handle.ns_view.as_ptr() as *mut AnyObject, window];
                                let frame: CGRect = msg_send![ns_window, frame];
                                let _: () = msg_send![ns_window, setFrameOrigin: CGPoint { x: frame.origin.x + frame.size.width - w as f64, y: frame.origin.y }];
                            }
                        }
                    }
                    window.resize(size(px(w), px(h)));
                }
                other if self.scene_script(other, rest) => {}
                other if self.assets_script(other, rest) => {}
                "scrub" => {
                    // scrub:PLUGIN/VIEW/ID[#INDEX]:PIXELS: a number's label dragged sideways (ui.rs), in a few moves
                    let (target, pixels) = rest.split_once(':').unwrap_or((rest, "0"));
                    let path = crate::libraries_panel::split_target(&self.views, target);   // a library plugin's id has a `/`
                    if let Some((plugin, view, id)) = path.as_ref().map(|(p, v, i)| (p.as_str(), v.as_str(), i.as_str())) {
                        let (key, pixels) = (ViewKey::new(plugin, view), pixels.parse::<f32>().unwrap_or(0.0));
                        if self.scrub_begin(&key, id, 100.0) {
                            for step in 1..=4 {
                                self.scrub_move(100.0 + pixels * step as f32 / 4.0);
                            }
                            self.scrub_end();
                        } else {
                            eprintln!("agpu-editor: scrub: no number {target} on screen");
                        }
                    }
                }
                other => eprintln!("agpu-editor: unknown script action {other}"),
            }
        }
    }

    /// Opens the palette with a command already typed ("asset.import "): the developer adds the arguments.
    pub(crate) fn open_palette_with(&mut self, text: &str) {
        self.palette = Some(text.to_string());
    }

    pub fn report(&self) {
        self.assets_report();
        self.scene_report();
        self.anim_report();
        self.export_report();
        println!("AGPU_LIBRARIES {}", json!({ "libraries": self.libraries.listing.rows.iter().map(|r| r.library.name.clone()).collect::<Vec<_>>(), "operations": self.libraries.finished, "rescans": self.libraries.rescans, "busy": self.libraries.busy().is_some(), "views": self.views.iter().filter(|v| v.key.plugin != EDITOR).map(|v| format!("{}/{}", v.key.plugin, v.key.view)).collect::<Vec<_>>() }));
        println!("AGPU_PERF {}", self.perf.report());
        let n = &self.numbers;
        let wall = self.started.elapsed().as_secs_f64();
        // the first frames include the first resize and pipeline warm-up: leave them out of the frame numbers
        let skip = |v: &[f64]| v[v.len().min(30)..].to_vec();
        let (intervals, steps, readbacks) = (skip(&n.intervals_ms), skip(&n.step_ms), skip(&n.readback_ms));
        println!(
            "AGPU_RESULT {{\"mode\":\"{:?}\",\"seconds\":{:.2},\"frames\":{},\"fps\":{:.1},\"interval_ms\":{{\"mean\":{:.2},\"p50\":{:.2},\"p99\":{:.2},\"max\":{:.2}}},\"game_step_ms\":{{\"mean\":{:.2},\"p99\":{:.2}}},\"readback_ms\":{{\"mean\":{:.2},\"p99\":{:.2}}},\"gpu_ms\":{:.2},\"cpu_percent\":{:.0},\"view\":[{},{}],\"views\":{},\"hosts\":{},\"ui_events\":{},\"plugin_reloads\":{},\"console_lines\":{},\"recordings\":{},\"forced_frames\":{}}}",
            self.options.mode,
            wall,
            n.step_ms.len(),
            if intervals.is_empty() { 0.0 } else { 1000.0 / mean(&intervals) },
            mean(&intervals),
            percentile(&intervals, 0.5),
            percentile(&intervals, 0.99),
            percentile(&intervals, 1.0),
            mean(&steps),
            percentile(&steps, 0.99),
            mean(&readbacks),
            percentile(&readbacks, 0.99),
            mean(&n.gpu_ms),
            (cpu_seconds() - self.cpu_start) / wall * 100.0,
            self.view.size().0,
            self.view.size().1,
            self.views.len(),
            self.hosts.len(),
            self.ui_events,
            self.reloads,
            self.console.len(),
            self.recorded,
            self.forced.0,
        );
    }

    // ------------------------------------------------------------------ drawing

    pub(crate) fn render_console(&self) -> AnyElement {
        // the newest lines, anchored to the bottom (scrolling back through the rest is not built yet)
        let lines = self.console.iter().rev().take(60).collect::<Vec<_>>();
        div()
            .id("console")
            .size_full()
            .overflow_hidden()
            .p_2()
            .flex()
            .flex_col()
            .justify_end()
            .text_xs()
            .font_family("Menlo")
            .children(lines.into_iter().rev().map(|line| {
                let color = match line.level.as_str() {
                    "error" => BAD,
                    "warn" => WARN,
                    _ => TEXT,
                };
                div().flex().flex_row().gap_2().child(div().flex_none().w(px(110.)).text_color(rgb(DIM)).child(SharedString::from(line.source.clone()))).child(div().text_color(rgb(color)).child(SharedString::from(line.text.clone())))
            }))
            .into_any_element()
    }

    fn render_palette(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let commands = self.filtered_commands();
        let lit = self.widgets.palette_cursor.min(commands.len().min(12).saturating_sub(1));
        let mut list = div().flex().flex_col().max_h(px(320.)).overflow_hidden();
        for (index, command) in commands.iter().take(12).enumerate() {
            let id = command.id.clone();
            list = list.child(
                div()
                    .id(SharedString::from(format!("palette-{}", command.id)))
                    .px_3()
                    .py_1()
                    .flex()
                    .flex_row()
                    .justify_between()
                    .cursor_pointer()
                    .when(index == lit, |d| d.bg(rgb(ACCENT)))
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(SharedString::from(command.title.clone()))
                    .child(div().text_xs().text_color(rgb(DIM)).child(SharedString::from(command.id.clone())))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.palette = None;
                        this.run_command(&id);
                        cx.notify();
                    })),
            );
        }
        deferred(
            div().absolute().top(px(70.)).left_0().w_full().flex().justify_center().child(
                div()
                    .occlude()
                    .relative()
                    .child(crate::scene_view::overlay_marker())
                    .w(px(560.))
                    .flex()
                    .flex_col()
                    .rounded_lg()
                    .shadow_xl()
                    .bg(rgb(PANEL))
                    .border_1()
                    .border_color(rgb(LINE))
                    .text_sm()
                    .child(div().px_2().py_2().flex().border_b_1().border_color(rgb(LINE)).children(self.palette_box()))
                    .child(list)
                    .child(div().px_3().py_1().text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("{} commands   Up / Down choose   Enter runs   Esc closes", commands.len())))),
            ),
        )
        .with_priority(2)
        .into_any_element()
    }
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // one frame: the test script, what the extensions said, the game, then the window's elements
        let frame_start = Instant::now();
        // Windows: a viewport's child window whose element was not painted in the last frame is hidden
        // and GPUI's overlays of the last frame are cut out of them
        #[cfg(windows)]
        {
            let overlays = crate::surface_win::take_overlays();
            let keys_to_gpui = crate::surface_win::take_keys_wanted();
            for surface in self.surface.iter().chain(self.scene.surface.iter()) {
                surface.end_frame(&overlays);
                if keys_to_gpui {
                    crate::native_input::give_keys_back(&surface.ns_view);
                }
            }
        }
        if self.flush_field_events() {
            // Escape in a text box: the keyboard goes back to the window
            window.focus(&self.focus, cx);
        }
        self.poll_extensions();
        let t = self.perf.lap("extensions+edits", frame_start);
        self.poll_libraries();
        self.poll_recorder();
        let t = self.perf.lap("libraries+recorder", t);
        self.inspector_live(); // readbacks before this frame's renders are submitted (ops.rs)
        self.perf.lap("inspector_live", t);
        self.step(window);
        let net_start = Instant::now();
        self.net_tick(window);
        self.perf.lap("net_tick", net_start);
        let t = Instant::now().max(t);
        self.anim_tick();
        self.export_tick();
        self.device_tick();
        self.acoustics_tick();
        let t = self.perf.lap("anim_tick", t);
        self.inspector_tick(window);
        let t = self.perf.lap("inspector_tick", t);
        self.assets_tick(window);
        let build_start = self.perf.lap("assets_tick", t);
        window.request_animation_frame();
        if self.ticker.is_none() {
            self.ticker = Some(cx.spawn_in(window, async move |this, cx| {
                loop {
                    cx.background_executor().timer(std::time::Duration::from_millis(4)).await;   // paced to 60 fps in unseen_step (a 16 ms timer was coalesced to ~50 ms in a background app)
                    if let Ok(Some((position, path))) = this.update(cx, |shell, _| shell.drop_test.take()) {
                        use gpui::PlatformInput;
                        let executor = cx.background_executor().clone();
                        let wait = || executor.timer(std::time::Duration::from_millis(250));
                        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                        let view = cx.update(|window, _| match HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
                            Ok(RawWindowHandle::AppKit(handle)) => handle.ns_view.as_ptr() as usize,
                            _ => 0,
                        });
                        let Ok(view @ 1..) = view else { continue };
                        let info = crate::drop_test::enter(view, f32::from(position.x) as f64, f32::from(position.y) as f64, &path);
                        wait().await;
                        crate::drop_test::over(view, info);
                        wait().await;
                        // what FileDropEvent::Submit becomes, without bringing the app to the front
                        let up = gpui::MouseUpEvent { button: gpui::MouseButton::Left, position, modifiers: Default::default(), click_count: 1 };
                        let _ = cx.update(|window, cx| window.dispatch_event(PlatformInput::MouseUp(up), cx));
                        crate::drop_test::end(view, info);
                    }
                    let Ok(draw) = this.update_in(cx, |shell, window, _| {
                        shell.unseen_step(window);
                        shell.forced_draw(window)
                    }) else {
                        break;
                    };
                    #[cfg(target_os = "macos")]
                    if let Some(view) = draw {
                        // outside every GPUI update: AppKit's own path for a synchronous frame (GPUI's displayLayer:
                        // takes a drawable from the layer and presents it, display link or not), so the window's
                        // elements, the script and the recorder's frame hook run while macOS gives the window no frames
                        // SAFETY: the window's live content view, on the main thread
                        unsafe {
                            let view = view as *mut AnyObject;
                            let layer: *mut AnyObject = msg_send![view, layer];
                            if !layer.is_null() {
                                let _: () = msg_send![view, displayLayer: layer];
                            }
                        }
                    }
                }
            }));
        }
        if (self.playing || self.options.background) != self.no_nap.is_some() {
            self.no_nap = (self.playing || self.options.background).then(|| cx.background_executor().prevent_app_nap("A&GPU editor: the game is playing"));
        }

        let button = |id: &'static str, label: &'static str, color: u32| div().id(id).px_3().py_1().rounded_md().bg(rgb(color)).cursor_pointer().text_sm().child(label);
        let scene_tools = self.scene_tools("top", false, cx);
        let scene_picker = self.toolbar_scene_picker(window, cx);
        let top = div()
            .flex_none()
            .h(px(40.))
            .px_3()
            .flex()
            .items_center()
            .gap_2()
            .bg(rgb(0x1f2329))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(div().font_weight(gpui::FontWeight::BOLD).mr_2().child(self.name.clone()))
            .children(crate::welcome::toolbar_buttons(&self.project))
            .children(scene_picker)
            .child(self.render_save_button(cx))
            .child(button("play", if self.playing { "Pause" } else { "Play" }, if self.playing { ACCENT } else { GOOD }).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("editor.play");
                cx.notify();
            })))
            .child(button("stop", "Stop", RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("editor.stop");
                cx.notify();
            })))
            .child(button("run-phone", "Run on phone", RAISED).on_click(cx.listener(|this, _, _, cx| {
                // export for Android (or iOS when that is the Export panel's target), install, launch, stream the log
                this.run_command("view.show.editor/export");
                this.run_command("mobile.run");
                cx.notify();
            })))
            .child(scene_tools)
            // record: the whole editor, or the game alone; while one runs, its button is a stop square with the time
            .children([(false, "record", "Editor", "editor.record"), (true, "record-game", "Game", "editor.record-game")].into_iter().filter_map(|(game, id, label, command)| {
                let running = self.recording.as_ref().map(|(since, _)| since.elapsed().as_secs());
                if running.is_some() && self.recording_game != game {
                    return None;
                }
                let busy = self.finishing.is_some();
                let mut record = div().id(id).h(px(28.)).px_2().flex().items_center().gap_2().rounded_md().bg(rgb(RAISED)).cursor_pointer().text_sm();
                record = match running {
                    Some(seconds) => record.child(div().size(px(12.)).rounded_sm().bg(rgb(BAD))).child(SharedString::from(format!("{label} {:02}:{:02}", seconds / 60, seconds % 60))),
                    None => record.child(div().size(px(12.)).rounded_full().bg(rgb(if busy { DIM } else { 0xe5484d }))).child(SharedString::from(label)),
                };
                Some(record.on_click(cx.listener(move |this, _, _, cx| {
                    this.run_command(command);
                    cx.notify();
                })))
            }))
            .child(
                // screenshot: a camera drawn from boxes (body, viewfinder bump, lens)
                div()
                    .id("screenshot")
                    .h(px(28.))
                    .px_2()
                    .flex()
                    .items_center()
                    .rounded_md()
                    .bg(rgb(RAISED))
                    .cursor_pointer()
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .items_center()
                            .child(div().w(px(7.)).h(px(3.)).rounded_t_sm().bg(rgb(TEXT)))
                            .child(div().w(px(20.)).h(px(13.)).rounded_sm().bg(rgb(TEXT)).flex().items_center().justify_center().child(div().size(px(8.)).rounded_full().bg(rgb(RAISED)).border_1().border_color(rgb(TEXT)))),
                    )
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.run_command("editor.screenshot");
                        cx.notify();
                    })),
            )
            .child(div().ml_2().text_sm().text_color(rgb(DIM)).child(SharedString::from(self.shown.clone())))
            .child(div().flex_1())
            .child(button("views", "Views", RAISED).on_click(cx.listener(|this, _, _, cx| {
                // the palette, on the commands that show, close and reset panels
                this.palette = Some("view".into());
                cx.notify();
            })))
            .child(button("palette", "Commands  Cmd+Shift+P", RAISED).on_click(cx.listener(|this, _, _, cx| {
                this.palette = if this.palette.is_some() { None } else { Some(String::new()) };
                cx.notify();
            })));

        let mut status = div().flex_none().h(px(24.)).px_3().flex().items_center().gap_4().bg(rgb(0x1f2329)).border_t_1().border_color(rgb(LINE)).text_xs().text_color(rgb(DIM));
        for host in &self.hosts {
            let (color, word) = match &host.status {
                HostStatus::Running => (GOOD, "running"),
                HostStatus::Starting => (WARN, "starting"),
                HostStatus::Restarting => (WARN, "restarting"),
                HostStatus::Disabled(_) => (BAD, "disabled"),
            };
            status = status.child(div().flex().items_center().gap_1().child(div().size(px(8.)).rounded_full().bg(rgb(color))).child(SharedString::from(format!("{} {word}", host.name))));
        }
        // work in the background: what it is, how far, and a way to stop it
        let jobs = [(self.libraries.busy(), "library.cancel"), (self.import_busy(), "asset.cancel")];
        for (job, cancel) in jobs {
            let Some((command, progress, seconds)) = job else { continue };
            status = status.child(
                div().flex().items_center().gap_2().child(div().size(px(8.)).rounded_full().bg(rgb(WARN))).child(SharedString::from(format!("{command}   {progress}   {seconds:.0} s"))).child(
                    div().id(SharedString::from(format!("status-{cancel}"))).px_2().rounded_sm().bg(rgb(RAISED)).text_color(rgb(TEXT)).cursor_pointer().child("Cancel").on_click(cx.listener(move |this, _, _, cx| {
                        this.run_command(cancel);
                        cx.notify();
                    })),
                ),
            );
        }
        status = status.child(div().flex_1()).children(self.unsaved_status()).child(SharedString::from(match self.state.selection().first() {
            Some(id) => format!("selected: entity {id}"),
            None => "nothing selected".to_string(),
        }));

        // a script's drag is released when its time has come
        if let Some((due, at)) = self.docks.scripted_drop {
            if Instant::now() >= due {
                self.drag_end(at);
            }
        }
        self.save_layout();
        let layout_start = Instant::now();
        let layout = self.render_layout(window, cx);
        self.perf.lap("build:panels", layout_start);
        // full screen: the window follows the flag, and the game's surface is all there is in it
        // (a test run, --script or --background, never takes the developer's screen: the layout changes, the window
        // does not)
        if std::mem::take(&mut self.full_screen_sync) && window.is_fullscreen() != self.whole_screen && !crate::project::scripted() {
            window.toggle_fullscreen();
        }
        let full = self.full_screen.then(|| {
            self.scene.game_shown = true;
            div().flex_1().min_h_0().child(self.render_viewport())
        });
        self.palette_sync(window, cx);
        let palette = self.palette.is_some().then(|| self.render_palette(cx));
        let pointer_layer = self.render_pointer_layer(cx);
        let scrub_layer = self.render_scrub_layer(cx);
        let prompt = self.render_prompt(cx);
        let asset_layers = self.render_asset_overlays(window, cx);
        let caption = self.render_caption();
        // something is being dragged in: a layer over everything takes the drop (a native view blocks what is behind it)
        let drop_layer = cx.has_active_drag().then(|| {
            deferred(
                div().id("drop-layer").absolute().top_0().left_0().size_full().occlude().border_2().border_color(rgb(ACCENT)).on_drop(cx.listener(|this, paths: &gpui::ExternalPaths, window, cx| {
                    this.window_drop(paths.paths(), window.mouse_position());
                    cx.notify();
                })),
            )
            .with_priority(9)
        });

        self.perf.lap("build:all", build_start);
        let work_ms = frame_start.elapsed().as_secs_f64() * 1000.0;
        let gap_ms = self.numbers.intervals_ms.last().copied().unwrap_or(0.0);
        let note = format!("window active: {}, panels: scene {} game {}, selected {}, playing {}", window.is_window_active(), self.scene.scene_shown, self.scene.game_shown, self.state.selection().len(), self.playing);
        self.perf.frame_end(work_ms, gap_ms, self.started.elapsed().as_secs_f64(), &note);
        self.render_end = Some(self.perf.lap("render_fn", frame_start));
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(BG))
            .text_color(rgb(TEXT))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                let stroke = &event.keystroke;
                // a key that went to a focused text box is typing: only the window's Command shortcuts look at it
                let typing = crate::text_input::typing();
                if this.prompt_key(&stroke.key, stroke.modifiers.shift) {
                    // a question is open: it has the keyboard (ops.rs)
                } else if stroke.key == "f11" {
                    // (on Windows the key itself is read each frame, scene_view.rs: whatever has the keyboard)
                    if !cfg!(windows) {
                        this.set_full_screen(!this.whole_screen, true);
                    }
                } else if this.full_screen && stroke.key == "escape" && this.palette.is_none() && !typing {
                    this.set_full_screen(false, false);
                } else if !stroke.modifiers.platform && this.palette_key(&stroke.key) {
                    // Up / Down in the palette move its lit row (its query box lets them through: ui.rs)
                } else if typing && !stroke.modifiers.platform {
                } else if !stroke.modifiers.platform && this.popup_key(&stroke.key, stroke.key_char.as_deref()) {
                    // a popup is open: typing filters it, the arrows move, Enter picks, Escape closes (ui.rs)
                } else if stroke.modifiers.platform && stroke.modifiers.shift && stroke.key == "p" {
                    this.palette = if this.palette.is_some() { None } else { Some(String::new()) };
                } else if this.palette.is_none() && this.assets_keystroke(stroke) {
                    // the asset browser had the last click, or one of its text boxes is open (assets/mod.rs)
                } else if stroke.modifiers.platform && this.palette.is_none() && matches!(stroke.key.as_str(), "z" | "d" | "s") {
                    // Cmd+Z undo, Shift+Cmd+Z redo, Cmd+D duplicate, Cmd+S save the scene (ops.rs)
                    this.run_command(match (stroke.key.as_str(), stroke.modifiers.shift) {
                        ("z", false) => "editor.undo",
                        ("z", true) => "editor.redo",
                        ("s", _) => "scene.save",
                        _ => "entity.duplicate",
                    });
                } else if let Some(query) = this.palette.as_mut() {
                    // the palette has the keyboard while it is open
                    match stroke.key.as_str() {
                        "escape" => this.palette = None,
                        "backspace" => {
                            query.pop();
                        }
                        "enter" => {
                            if let Some(typed) = this.typed_command() {
                                this.palette = None;
                                this.run_command(&typed);
                            } else if let Some(command) = this.filtered_commands().first().cloned() {
                                this.palette = None;
                                this.run_command(&command.id);
                            }
                        }
                        _ => {
                            if let Some(text) = &stroke.key_char {
                                query.push_str(text);
                            }
                        }
                    }
                } else if let Some(key) = js_key(&stroke.key) {
                    this.route_key(key, true);
                }
                cx.notify();
            }))
            .on_key_up(cx.listener(|this, event: &KeyUpEvent, _, _| {
                if event.keystroke.modifiers.platform {
                    return;
                }
                if let Some(key) = js_key(&event.keystroke.key) {
                    this.route_key(key, false);
                }
            }))
            .map(|root| match full {
                Some(game) => root.child(game),
                None => root.child(top).child(layout).child(status),
            })
            .children(palette)
            .children(pointer_layer)
            .children(scrub_layer)
            .children(prompt)
            .children(asset_layers)
            .children(caption)
            .children(drop_layer)
    }
}

impl Drop for Shell {
    /// A project switch, a scene switch or closing the project drops the shell: nothing may be lost or left behind.
    fn drop(&mut self) {
        // a look's pointer hold never outlives the project (native_input.rs)
        crate::native_input::release_because("project closed");
        // the scene document is NOT written here: saving is explicit, and whoever drops the shell (a switch, a close,
        // quit) has asked about unsaved edits first (welcome::Root::may_leave)
        self.docks.dirty = true;
        self.save_layout();
        crate::project::DIRTY.store(false, std::sync::atomic::Ordering::Relaxed);
        // fields drop after this, in declaration order: the views before the game, the hub (its hosts are shut down
        // and killed in Hub::drop) with `extensions`
    }
}
