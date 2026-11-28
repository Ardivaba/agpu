//! The A&GPU editor: a GPUI shell around the running game.
//!
//!   agpu-editor [project] [--mode native|texture] [--gallery] [--background] [--points] [--size WxH]
//!               [--script "SECONDS:ACTION;..."]
//!
//! The project's `Editor/<ecosystem>/<plugin>` plugins run in their hosts through the bus (crates/agpu-bus).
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
//!               (keys into a field), tab:PLUGIN/VIEW, dock:left|right|bottom:PIXELS, select:ENTITY,
//!               kill:HOST, restart:HOST, command:ID (editor.record and editor.screenshot are the toolbar's
//!               record / stop and camera buttons), move:PLUGIN/VIEW:left|right|bottom (a view to another dock),
//!               tile:left|right|bottom (a dock shows all its views at once instead of tabs; again: tabs)
//!
//! Prints "AGPU_WINDOW <CGWindowID>" once the window exists (for `screencapture -l`) and "AGPU_RESULT {json}" on quit.
#[cfg(feature = "bus")]
mod bus;
mod ext;
mod recorder;
mod shell;
mod state;
mod ui;

use gpui::{App, Bounds, WindowBounds, WindowOptions, point, prelude::*, px, size};
use objc2::msg_send;
use objc2::runtime::AnyObject;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Native,
    Texture,
}

pub struct Options {
    pub project: PathBuf,
    pub mode: Mode,
    pub background: bool,
    pub points: bool,
    /// The in-process widget gallery instead of the project's plugins (renderer work).
    pub gallery: bool,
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

fn options() -> Options {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let mut o = Options { project: repo.join("examples/polyglot-editor"), mode: Mode::Native, background: false, points: false, gallery: false, script: Vec::new(), size: (1280.0, 800.0), origin: None };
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
            "--points" => o.points = true,
            "--gallery" => o.gallery = true,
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
            other => o.project = PathBuf::from(other),
        }
    }
    o.project = o.project.canonicalize().expect("the project folder");
    o
}

fn main() {
    let options = options();
    let background = options.background;
    // a test's script may never get a frame (macOS does not draw a window that is fully covered): the clock ends it too
    if let Some((last, _)) = options.script.iter().rev().find(|(_, a)| a == "quit") {
        let limit = Duration::from_secs_f64(*last + 8.0);
        std::thread::spawn(move || {
            std::thread::sleep(limit);
            eprintln!("agpu-editor: the script's quit never ran (no frames: is the window fully covered?)");
            std::process::exit(2);
        });
    }
    let mut application = gpui_platform::application();
    if background {
        // before the run loop: no Dock icon, never the active application (on macOS "headless" is the accessory
        // activation policy; windows still open)
        application = application.with_windowing(gpui::WindowingRequest::Headless);
    }
    application.run(move |cx: &mut App| {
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
                cx.new(|cx| shell::Shell::new(options, window, cx))
            })
            .expect("open the window");
        window
            .update(cx, |_, window, _| {
                use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
                let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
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
        if !background {
            cx.activate(true);
        }
    });
}
