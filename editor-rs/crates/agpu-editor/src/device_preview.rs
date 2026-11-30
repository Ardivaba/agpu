//! The Game view's device preview (`device.*`): the game as a phone or tablet shows it, without a phone.
//!
//! - **Device**: a list of real devices (resolution in pixels, scale factor, corner radius, notch / Dynamic Island /
//!   punch-hole, safe-area insets in portrait and landscape) plus a custom W x H @ scale. The game renders at the
//!   device's own pixel size; the view is letterboxed in the panel (fit, or 100 % = one device point per editor point)
//!   and a device frame is drawn over its edges (rounded corners, the cutout, the home indicator).
//! - **Display**: the device's scale, safe-area insets and orientation go to the engine with `sg_view_set_display`
//!   (teammate mobile-runtime: GLSL `iSafeArea` / `iScreenScale` / `iOrientation`, GPU# `Screen.*`, `Ui.Screen`).
//! - **Touch**: the mouse is a finger (`sg_input_touch`, teammate input; the engine emulates the mouse from the first
//!   finger and draws the on-screen controls once `sg_input_set_touch_screen` is on). Option-drag adds a second finger
//!   mirrored around the screen's centre (pinch / rotate), Option-Shift-drag a second finger beside the first (two
//!   finger pan). "Touch only" also stops the keyboard, the wheel and hover moves: the game hears what a phone sends.
//! - **Motion**: tilt sliders drive `sg_input_motion` (gravity in screen axes, the rotation rate from how fast they
//!   move). **Lifecycle**: suspend / resume (`sg_game_set_suspended`, what Android's onPause and iOS's
//!   willResignActive call), an orientation flip, a frame-rate cap (mobile pacing).
//! - **Pictures**: `device.screenshot` writes the game's frame at the device's resolution inside its frame;
//!   `device.sheet` walks the device list (one size after another, the game laying itself out for each) and writes a
//!   contact sheet of all of them, labelled: one look shows whether a UI holds up on every screen.
//!
//! The engine's newer entry points are looked up at run time (`dlsym`), so the editor runs against a library without
//! them: the preview then sizes and frames the game and the mouse stays a mouse (one console line says so).
use crate::shell::{DIM, Shell};
use gpui::{AnyElement, Bounds, Context, Pixels, SharedString, Window, canvas, div, prelude::*, px, rgb, rgba};
use serde_json::{Value, json};
use std::cell::Cell;
use std::ffi::{CStr, c_char, c_void};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Mutex;
use std::time::Instant;

// ------------------------------------------------------------------------------------------------ the engine's API

/// `sg_display_desc` (include/sgpu.h, teammate mobile-runtime).
#[repr(C)]
struct SgDisplay {
    size: u32,
    width: u32,
    height: u32,
    scale: f32,
    safe_left: f32,
    safe_top: f32,
    safe_right: f32,
    safe_bottom: f32,
    orientation: u32,
    refresh_hz: f32,
}

/// `sg_motion` (include/sgpu.h, teammate input): screen axes, x right, y up, z out of the screen.
#[repr(C)]
struct SgMotion {
    size: u32,
    flags: u32,
    gravity: [f32; 3],
    acceleration: [f32; 3],
    rotation_rate: [f32; 3],
}

const MOTION_GRAVITY: u32 = 1;
const MOTION_ROTATION: u32 = 4;
/// The device frame's colour.
const BEZEL: u32 = 0x1d2026;
const TOUCH_BEGAN: i32 = 0;
const TOUCH_MOVED: i32 = 1;
const TOUCH_ENDED: i32 = 2;
const TOUCH_CANCELLED: i32 = 3;

mod api {
    use super::*;
    unsafe extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    /// RTLD_DEFAULT on macOS: every image loaded into the process (libsgpu.dylib is linked).
    const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;

    fn find(name: &CStr) -> *mut c_void {
        // SAFETY: dlsym with a nul-terminated name
        unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) }
    }

    macro_rules! entry {
        ($fn_name:ident, $symbol:literal, fn($($arg:ident: $ty:ty),*) $(-> $ret:ty)?) => {
            pub fn $fn_name() -> Option<unsafe extern "C" fn($($ty),*) $(-> $ret)?> {
                static CELL: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
                let at = *CELL.get_or_init(|| find($symbol) as usize);
                // SAFETY: the symbol has this signature in include/sgpu.h
                (at != 0).then(|| unsafe { std::mem::transmute::<usize, unsafe extern "C" fn($($ty),*) $(-> $ret)?>(at) })
            }
        };
    }
    entry!(touch, c"sg_input_touch", fn(game: *mut c_void, id: u64, phase: i32, x: f32, y: f32, pressure: f32, radius: f32));
    entry!(touch_screen, c"sg_input_set_touch_screen", fn(game: *mut c_void, on: i32));
    entry!(motion, c"sg_input_motion", fn(game: *mut c_void, motion: *const SgMotion));
    entry!(text_requested, c"sg_input_text_requested", fn(game: *mut c_void) -> i32);
    entry!(set_display, c"sg_view_set_display", fn(view: *mut c_void, desc: *const SgDisplay) -> i32);
    entry!(set_suspended, c"sg_game_set_suspended", fn(game: *mut c_void, suspended: i32) -> i32);
}

/// Which of the engine's mobile entry points this library has (the AGPU_DEVICE line, the bar's note).
fn api_report() -> Value {
    json!({ "touch": api::touch().is_some(), "touch_screen": api::touch_screen().is_some(), "motion": api::motion().is_some(), "display": api::set_display().is_some(), "suspend": api::set_suspended().is_some(), "text": api::text_requested().is_some() })
}

/// A small view rendering as `dev` would, scaled to `w` x `h` pixels (multiplayer.rs: a client's picture in a device
/// frame): the device's safe area and orientation, at the scale that keeps its point size.
pub(crate) fn set_view_display(view: &agpu::View, dev: &Device, w: u32, h: u32) {
    let Some(set) = api::set_display() else { return };
    let (pw, _) = dev.pixels(false);
    let s = dev.scale * w as f32 / pw.max(1) as f32;
    let i = dev.safe(false);
    let desc = SgDisplay { size: std::mem::size_of::<SgDisplay>() as u32, width: w, height: h, scale: s, safe_left: i[0] * s, safe_top: i[1] * s, safe_right: i[2] * s, safe_bottom: i[3] * s, orientation: 1, refresh_hz: dev.refresh };
    // SAFETY: a live view, a sg_display_desc
    unsafe { set(view.handle(), &desc) };
}

// ------------------------------------------------------------------------------------------------------ devices

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Cutout {
    None,
    /// A notch at the top edge: width, height in points.
    Notch(f32, f32),
    /// The Dynamic Island: width, height, distance from the top edge.
    Island(f32, f32, f32),
    /// A punch-hole camera: diameter, distance of its centre from the top edge.
    Punch(f32, f32),
}

#[derive(Clone, Debug)]
pub struct Device {
    pub id: String,
    pub name: String,
    /// The screen in portrait, in pixels.
    pub px: (u32, u32),
    pub scale: f32,
    /// The screen's corner radius in points.
    pub corner: f32,
    pub cutout: Cutout,
    /// Safe-area insets in points (left, top, right, bottom), portrait and landscape (the cutout on the left).
    pub safe_portrait: [f32; 4],
    pub safe_landscape: [f32; 4],
    /// An iPhone SE: a home button under the screen, big bezels, no home indicator.
    pub home_button: bool,
    pub android: bool,
    /// The display's refresh rate (ProMotion / 120 Hz panels).
    pub refresh: f32,
}

impl Device {
    fn new(id: &str, name: &str, px: (u32, u32), scale: f32, corner: f32, cutout: Cutout, safe_portrait: [f32; 4], safe_landscape: [f32; 4]) -> Device {
        Device { id: id.into(), name: name.into(), px, scale, corner, cutout, safe_portrait, safe_landscape, home_button: false, android: false, refresh: 60.0 }
    }

    /// The pixel size in an orientation.
    pub fn pixels(&self, landscape: bool) -> (u32, u32) {
        if landscape { (self.px.1, self.px.0) } else { self.px }
    }

    /// The size in points in an orientation.
    pub fn points(&self, landscape: bool) -> (f32, f32) {
        let (w, h) = self.pixels(landscape);
        (w as f32 / self.scale, h as f32 / self.scale)
    }

    pub fn safe(&self, landscape: bool) -> [f32; 4] {
        if landscape { self.safe_landscape } else { self.safe_portrait }
    }

    /// The frame's bezel in points: (sides, top and bottom).
    fn bezel(&self) -> (f32, f32) {
        if self.home_button { (16.0, 72.0) } else { (12.0, 12.0) }
    }
}

/// The device list: real sizes (pixels, scale, insets in points as the platforms report them).
pub fn devices() -> Vec<Device> {
    let island = Cutout::Island(125.0, 37.0, 11.0);
    let mut list = vec![
        Device::new("iphone-se", "iPhone SE", (750, 1334), 2.0, 0.0, Cutout::None, [0.0, 20.0, 0.0, 0.0], [0.0; 4]),
        Device::new("iphone-14", "iPhone 14", (1170, 2532), 3.0, 47.3, Cutout::Notch(162.0, 33.0), [0.0, 47.0, 0.0, 34.0], [47.0, 0.0, 47.0, 21.0]),
        Device::new("iphone-15", "iPhone 15", (1179, 2556), 3.0, 55.0, island, [0.0, 59.0, 0.0, 34.0], [59.0, 0.0, 59.0, 21.0]),
        Device::new("iphone-16-pro", "iPhone 16 Pro", (1206, 2622), 3.0, 62.0, island, [0.0, 62.0, 0.0, 34.0], [62.0, 0.0, 62.0, 21.0]),
        Device::new("iphone-16-pro-max", "iPhone 16 Pro Max", (1320, 2868), 3.0, 62.0, island, [0.0, 62.0, 0.0, 34.0], [62.0, 0.0, 62.0, 21.0]),
        Device::new("ipad-mini", "iPad mini", (1488, 2266), 2.0, 21.5, Cutout::None, [0.0, 24.0, 0.0, 20.0], [0.0, 24.0, 0.0, 20.0]),
        Device::new("ipad-pro-13", "iPad Pro 13", (2064, 2752), 2.0, 30.0, Cutout::None, [0.0, 24.0, 0.0, 20.0], [0.0, 24.0, 0.0, 20.0]),
        Device::new("pixel-8", "Pixel 8", (1080, 2400), 2.625, 36.0, Cutout::Punch(22.0, 14.0), [0.0, 48.0, 0.0, 24.0], [48.0, 0.0, 0.0, 24.0]),
        Device::new("galaxy-s24", "Galaxy S24", (1080, 2340), 3.0, 32.0, Cutout::Punch(20.0, 12.0), [0.0, 40.0, 0.0, 24.0], [40.0, 0.0, 0.0, 24.0]),
        Device::new("pixel-fold", "Pixel Fold (open)", (1840, 2208), 2.625, 22.0, Cutout::None, [0.0, 36.0, 0.0, 24.0], [0.0, 36.0, 0.0, 24.0]),
    ];
    list[0].home_button = true;
    for d in list.iter_mut().filter(|d| d.id.starts_with("pixel") || d.id.starts_with("galaxy")) {
        d.android = true;
    }
    for d in list.iter_mut().filter(|d| ["iphone-16-pro", "iphone-16-pro-max", "ipad-pro-13", "pixel-8", "galaxy-s24", "pixel-fold"].contains(&d.id.as_str())) {
        d.refresh = 120.0;
    }
    list
}

fn custom_device(w: u32, h: u32, scale: f32) -> Device {
    let (w, h) = (w.clamp(64, 8192), h.clamp(64, 8192));
    Device::new("custom", &format!("Custom {w}x{h} @{scale}"), (w.min(h), w.max(h)), scale.clamp(0.5, 5.0), 0.0, Cutout::None, [0.0; 4], [0.0; 4])
}

// -------------------------------------------------------------------------------------------------- the state

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Zoom {
    Fit,
    Actual,
}

/// What survives a project switch (the shell is made anew for each project).
#[derive(Clone)]
struct Settings {
    on: bool,
    device: Device,
    landscape: bool,
    zoom: Zoom,
    touch: bool,
    touch_only: bool,
    show_safe: bool,
    fps: u32,
}

static LAST: Mutex<Option<Settings>> = Mutex::new(None);

#[derive(Clone, Copy, Debug)]
struct Finger {
    id: u64,
    /// In the Game view, points from its top-left corner.
    at: [f32; 2],
}

/// `device.sheet` in progress: one device after another, each held until the game drew a few frames at its size.
struct Sheet {
    queue: Vec<(Device, bool)>,
    current: Option<(Device, bool, u32, u32)>,
    shots: Vec<(Device, bool, image::RgbaImage)>,
    path: PathBuf,
    restore: Settings,
}

pub struct DevicePreview {
    pub on: bool,
    pub device: Device,
    pub landscape: bool,
    pub zoom: Zoom,
    /// The mouse is a finger.
    pub touch: bool,
    /// Only touches reach the game (no keys, wheel, hover).
    pub touch_only: bool,
    pub show_safe: bool,
    /// Tilt in degrees: towards / away (about the screen's x axis) and left / right (about its y axis); 0, 0 = flat.
    pub pitch: f32,
    pub roll: f32,
    last_tilt: (f32, f32, Option<Instant>),
    pub suspended: bool,
    /// The frame-rate cap (0 = the editor's own pace).
    pub fps: u32,
    fingers: Vec<Finger>,
    /// The second finger's offset from the first, for a two-finger pan (None: mirrored around the centre).
    pan_offset: Option<[f32; 2]>,
    /// The Game panel's body as of its last paint (window coordinates).
    area: Rc<Cell<Option<Bounds<Pixels>>>>,
    /// What went to the engine last: (view size, device id, landscape, touch-screen on).
    sent_display: Option<(u32, u32, String, bool, bool)>,
    sent_touch_screen: Option<bool>,
    keyboard: bool,
    sheet: Option<Sheet>,
    /// The custom device's numbers as the bar shows them.
    custom: (u32, u32, f32),
    told_no_touch: bool,
    /// The corner radius the Game view's layer has (points).
    corner_applied: f32,
    /// The drawable the Game view's layer was last given (pixels, layer scale).
    pub(crate) drawable: Option<(u32, u32, f32)>,
    /// Counters for the AGPU_DEVICE line.
    touches_sent: u32,
    motions_sent: u32,
    shots: u32,
}

impl Default for DevicePreview {
    fn default() -> Self {
        let last = LAST.lock().ok().and_then(|l| l.clone());
        let d = devices();
        let mut preview = DevicePreview {
            on: false,
            device: d[3].clone(),
            landscape: false,
            zoom: Zoom::Fit,
            touch: true,
            touch_only: false,
            show_safe: false,
            pitch: 0.0,
            roll: 0.0,
            last_tilt: (0.0, 0.0, None),
            suspended: false,
            fps: 0,
            fingers: Vec::new(),
            pan_offset: None,
            area: Rc::default(),
            sent_display: None,
            sent_touch_screen: None,
            keyboard: false,
            sheet: None,
            custom: (1080, 1920, 2.5),
            told_no_touch: false,
            drawable: None,
            corner_applied: 0.0,
            touches_sent: 0,
            motions_sent: 0,
            shots: 0,
        };
        if let Some(s) = last {
            (preview.on, preview.device, preview.landscape, preview.zoom, preview.touch, preview.touch_only, preview.show_safe, preview.fps) = (s.on, s.device, s.landscape, s.zoom, s.touch, s.touch_only, s.show_safe, s.fps);
        }
        preview
    }
}

impl DevicePreview {
    fn settings(&self) -> Settings {
        Settings { on: self.on, device: self.device.clone(), landscape: self.landscape, zoom: self.zoom, touch: self.touch, touch_only: self.touch_only, show_safe: self.show_safe, fps: self.fps }
    }

    fn apply(&mut self, s: Settings) {
        (self.on, self.device, self.landscape, self.zoom, self.touch, self.touch_only, self.show_safe, self.fps) = (s.on, s.device, s.landscape, s.zoom, s.touch, s.touch_only, s.show_safe, s.fps);
    }

    fn save(&self) {
        if let Ok(mut last) = LAST.lock() {
            *last = Some(self.settings());
        }
    }

    /// The device's screen in the panel: (x, y, w, h) in points from the panel body's top-left, and points per
    /// device point.
    fn layout(&self) -> Option<([f32; 4], f32)> {
        let area = self.area.get()?;
        let (aw, ah) = (f32::from(area.size.width), f32::from(area.size.height));
        let (dw, dh) = self.device.points(self.landscape);
        let (side, cap) = self.device.bezel();
        let (bx, by) = if self.landscape { (cap, side) } else { (side, cap) };
        let k = match self.zoom {
            Zoom::Fit => ((aw - 24.0) / (dw + 2.0 * bx)).min((ah - 24.0) / (dh + 2.0 * by)).max(0.05),
            Zoom::Actual => 1.0,
        };
        // The view is laid out in whole points, and the swapchain is its size times the layer's scale (MoltenVK's
        // current extent): a width whose matching height comes closest to a whole point keeps the game at the
        // device's pixel size within a pixel or two.
        let (pw, ph) = self.device.pixels(self.landscape);
        let ideal = (dw * k).floor().max(8.0);
        let mut best = (f32::MAX, ideal, (ideal * ph as f32 / pw as f32).round());
        for cand in ((ideal - 24.0).max(8.0) as u32..=ideal as u32).rev() {
            let w = cand as f32;
            let h = (w * ph as f32 / pw as f32).round();
            let err = (h * pw as f32 / w - ph as f32).abs();
            if err < best.0 - 1e-3 {
                best = (err, w, h);
            }
        }
        let (_, w, h) = best;
        let k = w / dw;
        Some(([((aw - w) * 0.5).round(), ((ah - h) * 0.5).round(), w, h], k))
    }

    fn frame_interval(&self) -> Option<std::time::Duration> {
        (self.on && self.fps > 0).then(|| std::time::Duration::from_secs_f64(1.0 / self.fps as f64 - 0.0015))
    }

    fn gravity(&self) -> [f32; 3] {
        let (p, r) = (self.pitch.to_radians(), self.roll.to_radians());
        let g = 9.81;
        [g * r.sin() * p.cos(), -g * p.sin(), -g * r.cos() * p.cos()]
    }
}

// --------------------------------------------------------------------------------------------- the shell's side

impl Shell {
    pub(crate) fn device_commands(&self) -> Vec<crate::ext::CommandInfo> {
        let c = |id: &str, title: &str| crate::ext::CommandInfo { id: id.into(), title: title.into() };
        let mut list = vec![
            c("device.preview", "Device: Preview the game on a phone / tablet (on / off)   [device.preview on|off]"),
            c("device.rotate", "Device: Portrait / landscape   [device.rotate portrait|landscape]"),
            c("device.zoom fit", "Device: Fit the device in the Game view"),
            c("device.zoom 100", "Device: 100 % (one device point per editor point)"),
            c("device.touch", "Device: The mouse is a finger (on / off)"),
            c("device.touch-only", "Device: Touch only: no keys, wheel or hover reach the game (on / off)"),
            c("device.safe-area", "Device: Show the safe area (on / off)"),
            c("device.tilt", "Device: Tilt   [device.tilt PITCH ROLL, degrees; 0 0 = flat]"),
            c("device.suspend", "Device: Suspend the app (as backgrounding it does)"),
            c("device.resume", "Device: Resume the app"),
            c("device.fps", "Device: Frame-rate cap   [device.fps 30|60|120|0]"),
            c("device.screenshot", "Device: Screenshot of the game on this device, in its frame   [device.screenshot PATH]"),
            c("device.sheet", "Device: Contact sheet of every device   [device.sheet [portrait|landscape|both] [ID,ID,...] [PATH]]"),
            c("device.report", "Device: Print the preview's state (AGPU_DEVICE)"),
            c("device.custom", "Device: A custom screen   [device.custom W H SCALE, pixels]"),
        ];
        for d in devices() {
            list.push(c(&format!("device.set {}", d.id), &format!("Device: {} ({}x{} px @{})", d.name, d.px.0, d.px.1, d.scale)));
        }
        list
    }

    /// `device.*`. False: not one of them.
    pub(crate) fn device_command(&mut self, command: &str) -> bool {
        let mut words = command.split_whitespace();
        let Some(id) = words.next().filter(|w| w.starts_with("device.")) else { return false };
        let args: Vec<&str> = words.collect();
        let flag = |now: bool| match args.first().copied() {
            Some("on") | Some("1") | Some("true") => true,
            Some("off") | Some("0") | Some("false") => false,
            _ => !now,
        };
        let was_on = self.device.on;
        let d = &mut self.device;
        match id {
            "device.preview" => d.on = flag(d.on),
            "device.set" => match args.first().and_then(|a| devices().into_iter().find(|x| x.id == *a)) {
                Some(found) => {
                    d.device = found;
                    d.on = true;
                }
                None => {
                    let ids: Vec<String> = devices().into_iter().map(|x| x.id).collect();
                    self.log("device", "error", format!("device.set: no device {:?} ({})", args.first().unwrap_or(&""), ids.join(", ")));
                    return true;
                }
            },
            "device.custom" => {
                let n: Vec<f32> = args.iter().filter_map(|a| a.parse().ok()).collect();
                match n[..] {
                    [w, h, s] | [w, h, s, ..] => {
                        d.custom = (w as u32, h as u32, s);
                        d.device = custom_device(w as u32, h as u32, s);
                        d.landscape = w > h;
                        d.on = true;
                    }
                    _ => self.log("device", "warn", "usage: device.custom W H SCALE (pixels; scale 1..4)".into()),
                }
            }
            "device.rotate" => {
                d.landscape = match args.first().copied() {
                    Some("portrait") => false,
                    Some("landscape") => true,
                    _ => !d.landscape,
                };
                d.fingers.clear();
            }
            "device.zoom" => d.zoom = if matches!(args.first().copied(), Some("100") | Some("100%") | Some("actual")) { Zoom::Actual } else { Zoom::Fit },
            "device.touch" => d.touch = flag(d.touch),
            "device.touch-only" => {
                d.touch_only = flag(d.touch_only);
                d.touch |= d.touch_only;
            }
            "device.safe-area" => d.show_safe = flag(d.show_safe),
            "device.tilt" => {
                let n: Vec<f32> = args.iter().filter_map(|a| a.parse().ok()).collect();
                if let [p, r, ..] = n[..] {
                    (d.pitch, d.roll) = (p.clamp(-90.0, 90.0), r.clamp(-90.0, 90.0));
                }
            }
            "device.suspend" | "device.resume" => {
                let on = id == "device.suspend";
                if d.suspended != on {
                    d.suspended = on;
                    match api::set_suspended() {
                        Some(f) => {
                            unsafe { f(self.game.handle(), on as i32) };
                        }
                        None => {
                            // the engine's lifecycle call is not in this library: hold the game, as the player would
                            self.game.set_paused(on || !self.playing);
                            if on {
                                self.game.focus_lost();
                            }
                        }
                    }
                    self.log("device", "info", format!("app {} ({})", if on { "suspended" } else { "resumed" }, if api::set_suspended().is_some() { "sg_game_set_suspended" } else { "paused: no sg_game_set_suspended in this library" }));
                    println!("AGPU_DEVICE_LIFECYCLE {}", json!({ "suspended": on, "api": api::set_suspended().is_some() }));
                }
            }
            "device.fps" => d.fps = args.first().and_then(|a| a.parse().ok()).unwrap_or(0).min(240),
            "device.screenshot" => {
                let path = args.first().map(PathBuf::from).unwrap_or_else(|| shot_path(&format!("device_{}_{}", self.device.device.id, if self.device.landscape { "landscape" } else { "portrait" })));
                self.device_screenshot(&path);
            }
            "device.sheet" => self.device_sheet_start(&args),
            "device.report" => self.device_report(),
            _ => return false,
        }
        if self.device.on && !was_on {
            // the Game view is where it shows
            self.run_command("scene.mode game");
        }
        self.device.save();
        true
    }

    /// The Game view renders at the device's pixel size while the preview is on: (w, h, pixels per point of the view).
    pub(crate) fn device_target_size(&self) -> Option<(u32, u32, f32)> {
        if !self.device.on {
            return None;
        }
        let (vw, _) = self.surface.as_ref()?.size();
        if vw < 8.0 {
            return None;
        }
        let (w, h) = self.device.device.pixels(self.device.landscape);
        Some((w, h, w as f32 / vw))
    }

    /// Pixels of the game per point of the Game view (the input's scale).
    pub(crate) fn game_px_per_point(&self, window_scale: f32) -> f32 {
        match self.device_target_size() {
            Some((_, _, s)) => s,
            None => window_scale,
        }
    }

    /// The frame-rate cap: the time a step must wait for since the last one.
    pub(crate) fn device_frame_interval(&self) -> Option<std::time::Duration> {
        self.device.frame_interval()
    }

    /// An event over the Game view while the preview is on. True: handled here (it does not go on as a mouse event).
    pub(crate) fn device_game_input(&mut self, event: &crate::native_input::ViewEvent, scale: f32) -> bool {
        use crate::native_input::Kind;
        let d = &mut self.device;
        if !d.on || d.suspended {
            return d.on && d.suspended;
        }
        if !d.touch {
            return false;
        }
        let (w, h) = self.surface.as_ref().map_or((1.0, 1.0), |s| s.size());
        let at = [event.x, event.y];
        let second = |d: &DevicePreview, at: [f32; 2]| match d.pan_offset {
            Some(o) => [at[0] + o[0], at[1] + o[1]],
            None => [w - at[0], h - at[1]],
        };
        let mut phases: Vec<(Finger, i32)> = Vec::new();
        if std::env::var_os("AGPU_DEVICE_DEBUG").is_some() {
            eprintln!("agpu-editor: device input {:?} at {:?} alt {} fingers {}", event.kind, at, event.mods.alt, d.fingers.len());
        }
        match event.kind {
            Kind::Down(0) => {
                for f in d.fingers.drain(..) {
                    phases.push((f, TOUCH_CANCELLED));
                }
                d.fingers.push(Finger { id: 1, at });
                if event.mods.alt {
                    d.pan_offset = event.mods.shift.then_some([60.0, 0.0]);
                    let at2 = second(d, at);
                    d.fingers.push(Finger { id: 2, at: at2 });
                }
                phases.extend(d.fingers.iter().map(|f| (*f, TOUCH_BEGAN)));
            }
            Kind::Move => {
                if d.fingers.is_empty() {
                    // a phone has no hover; with the mouse emulation on, the engine moves its mouse from the finger
                    return true;
                }
                let at2 = second(d, at);
                for f in d.fingers.iter_mut() {
                    f.at = if f.id == 1 { at } else { at2 };
                }
                phases.extend(d.fingers.iter().map(|f| (*f, TOUCH_MOVED)));
            }
            Kind::Up(0) => {
                if d.fingers.is_empty() {
                    return true;
                }
                let at2 = second(d, at);
                for f in d.fingers.iter_mut() {
                    f.at = if f.id == 1 { at } else { at2 };
                }
                phases.extend(d.fingers.drain(..).map(|f| (f, TOUCH_ENDED)));
            }
            Kind::Down(_) | Kind::Up(_) => return true,
            Kind::Wheel(_) | Kind::Key { .. } => return d.touch_only,
        }
        let Some(touch) = api::touch() else {
            // no touch API in this library: the finger drives the game as the mouse (the dots still show)
            if !self.device.told_no_touch {
                self.device.told_no_touch = true;
                self.log("device", "warn", "this libsgpu has no sg_input_touch yet: the mouse drives the game as a mouse (rebuild the runtime once input's touch API is in)".into());
            }
            return false;
        };
        let game = self.game.handle();
        for (f, phase) in phases {
            // view pixels, bottom-left origin (as sg_input_mouse_move)
            let (x, y) = (f.at[0] * scale, (h - f.at[1]) * scale);
            unsafe { touch(game, f.id, phase, x, y, 0.0, 0.0) };
            self.device.touches_sent += 1;
        }
        true
    }

    /// Once a frame, after the game stepped: the display and touch-screen state to the engine, the tilt, the soft
    /// keyboard, a contact sheet in progress.
    pub(crate) fn device_tick(&mut self) {
        let view_size = self.view.size();
        let d = &self.device;
        let key = (view_size.0, view_size.1, format!("{}@{}", d.device.id, d.fps), d.landscape, d.on);
        if self.device.sent_display.as_ref() != Some(&key) {
            if let Some(set) = api::set_display() {
                let desc = if d.on && view_size == d.device.pixels(d.landscape) {
                    let s = d.device.scale;
                    let i = d.device.safe(d.landscape);
                    SgDisplay { size: std::mem::size_of::<SgDisplay>() as u32, width: view_size.0, height: view_size.1, scale: s, safe_left: i[0] * s, safe_top: i[1] * s, safe_right: i[2] * s, safe_bottom: i[3] * s, orientation: if d.landscape { 2 } else { 1 }, refresh_hz: if d.fps > 0 { d.fps as f32 } else { d.device.refresh } }
                } else {
                    let s = if self.options.points { 1.0 } else { self.view.size().0 as f32 / self.surface.as_ref().map_or(1.0, |s| s.size().0.max(1.0)) };
                    SgDisplay { size: std::mem::size_of::<SgDisplay>() as u32, width: view_size.0, height: view_size.1, scale: s, safe_left: 0.0, safe_top: 0.0, safe_right: 0.0, safe_bottom: 0.0, orientation: 0, refresh_hz: 0.0 }
                };
                unsafe { set(self.view.handle(), &desc) };
            }
            self.device.sent_display = Some(key);
        }
        let touch_screen = self.device.on && self.device.touch;
        if self.device.sent_touch_screen != Some(touch_screen) {
            if let Some(f) = api::touch_screen() {
                unsafe { f(self.game.handle(), touch_screen as i32) };
            }
            self.device.sent_touch_screen = Some(touch_screen);
        }
        if self.device.on && !self.device.suspended {
            if let Some(f) = api::motion() {
                let now = Instant::now();
                let (lp, lr, last) = self.device.last_tilt;
                let dt = last.map_or(0.0, |l| now.duration_since(l).as_secs_f32()).max(1e-3);
                let rate = if last.is_some() { [(self.device.pitch - lp).to_radians() / dt, (self.device.roll - lr).to_radians() / dt, 0.0] } else { [0.0; 3] };
                let m = SgMotion { size: std::mem::size_of::<SgMotion>() as u32, flags: MOTION_GRAVITY | MOTION_ROTATION, gravity: self.device.gravity(), acceleration: [0.0; 3], rotation_rate: rate };
                unsafe { f(self.game.handle(), &m) };
                self.device.last_tilt = (self.device.pitch, self.device.roll, Some(now));
                self.device.motions_sent += 1;
            }
            self.device.keyboard = api::text_requested().is_some_and(|f| unsafe { f(self.game.handle()) } != 0);
        }
        self.device_sheet_tick();
    }

    // ------------------------------------------------------------------------------------------ pictures

    /// The Game view's last frame, in the device's frame, to a PNG.
    fn device_screenshot(&mut self, path: &Path) -> bool {
        match self.device_capture() {
            Some(framed) => {
                let _ = std::fs::create_dir_all(path.parent().unwrap_or(Path::new(".")));
                match framed.save_with_format(path, image::ImageFormat::Png) {
                    Ok(()) => {
                        self.device.shots += 1;
                        self.log("device", "info", format!("device screenshot: {}", path.display()));
                        println!("AGPU_DEVICE_SHOT {}", json!({ "path": path, "device": self.device.device.id, "landscape": self.device.landscape, "size": [framed.width(), framed.height()] }));
                        true
                    }
                    Err(e) => {
                        self.log("device", "error", format!("device screenshot: {e}"));
                        false
                    }
                }
            }
            None => false,
        }
    }

    /// The game's last frame at the device's size, framed. None (and a console line) when the Game view is not at the
    /// device's size yet.
    fn device_capture(&mut self) -> Option<image::RgbaImage> {
        let (w, h) = self.view.size();
        if !self.device.on || (w, h) != self.device.device.pixels(self.device.landscape) {
            self.log("device", "error", "device screenshot: turn the device preview on and show the Game view first (device.preview on)".into());
            return None;
        }
        // (the frame as the engine has it: the swapchain may be a pixel or two off the device's size, see layout())
        let tmp = std::env::temp_dir().join(format!("agpu-device-{}.png", std::process::id()));
        if let Err(e) = self.view.screenshot(&tmp) {
            self.log("device", "error", format!("device screenshot: {e}"));
            return None;
        }
        let screen = match image::open(&tmp) {
            Ok(img) => img.to_rgba8(),
            Err(e) => {
                self.log("device", "error", format!("device screenshot: {e}"));
                return None;
            }
        };
        let _ = std::fs::remove_file(&tmp);
        let screen = if (screen.width(), screen.height()) != (w, h) { image::imageops::resize(&screen, w, h, image::imageops::FilterType::Triangle) } else { screen };
        Some(frame_image(&screen, &self.device.device, self.device.landscape, self.device.keyboard))
    }

    fn device_sheet_start(&mut self, args: &[&str]) {
        if self.device.sheet.is_some() {
            self.log("device", "warn", "a contact sheet is being made".into());
            return;
        }
        let mut orientations = vec![false];
        let mut ids: Option<Vec<String>> = None;
        let mut path = None;
        for a in args {
            match *a {
                "portrait" => orientations = vec![false],
                "landscape" => orientations = vec![true],
                "both" => orientations = vec![false, true],
                a if a.ends_with(".png") => path = Some(PathBuf::from(a)),
                a => ids = Some(a.split(',').map(str::to_string).collect()),
            }
        }
        let all = devices();
        let chosen: Vec<Device> = match &ids {
            Some(ids) => ids.iter().filter_map(|id| all.iter().find(|d| d.id == *id).cloned()).collect(),
            None => all,
        };
        let mut queue = Vec::new();
        for o in &orientations {
            for dev in &chosen {
                queue.push((dev.clone(), *o));
            }
        }
        queue.reverse();
        let restore = self.device.settings();
        self.device.on = true;
        self.run_command("scene.mode game");
        let path = path.unwrap_or_else(|| shot_path("devices"));
        self.log("device", "info", format!("contact sheet of {} screens -> {}", queue.len(), path.display()));
        self.device.sheet = Some(Sheet { queue, current: None, shots: Vec::new(), path, restore });
    }

    fn device_sheet_tick(&mut self) {
        let Some(mut sheet) = self.device.sheet.take() else { return };
        match sheet.current.take() {
            None => match sheet.queue.pop() {
                Some((dev, landscape)) => {
                    self.device.device = dev.clone();
                    self.device.landscape = landscape;
                    self.device.on = true;
                    sheet.current = Some((dev, landscape, 0, 0));
                }
                None => {
                    let shots = std::mem::take(&mut sheet.shots);
                    let made = contact_sheet(&shots);
                    let _ = std::fs::create_dir_all(sheet.path.parent().unwrap_or(Path::new(".")));
                    match made.save_with_format(&sheet.path, image::ImageFormat::Png) {
                        Ok(()) => self.log("device", "info", format!("contact sheet: {}", sheet.path.display())),
                        Err(e) => self.log("device", "error", format!("contact sheet: {e}")),
                    }
                    println!("AGPU_DEVICE_SHEET {}", json!({ "path": sheet.path, "screens": shots.iter().map(|(d, l, _)| json!({ "device": d.id, "landscape": l })).collect::<Vec<_>>(), "size": [made.width(), made.height()] }));
                    self.device.apply(sheet.restore);
                    return;
                }
            },
            Some((dev, landscape, frames, waited)) => {
                // at the device's size for a few frames (the game lays itself out for it), then the picture
                let at_size = self.view.size() == dev.pixels(landscape);
                let frames = if at_size { frames + 1 } else { 0 };
                if frames >= 12 {
                    if let Some(shot) = self.device_capture() {
                        sheet.shots.push((dev, landscape, shot));
                    }
                } else if waited > 600 {
                    self.log("device", "warn", format!("contact sheet: {} never reached its size (is the Game view shown?): left out", dev.name));
                } else {
                    sheet.current = Some((dev, landscape, frames, waited + 1));
                }
            }
        }
        self.device.sheet = Some(sheet);
    }

    pub(crate) fn device_report(&self) {
        let d = &self.device;
        let layout = d.layout();
        println!(
            "AGPU_DEVICE {}",
            json!({ "on": d.on, "device": d.device.id, "name": d.device.name, "landscape": d.landscape, "pixels": d.device.pixels(d.landscape), "scale": d.device.scale,
                "view": self.view.size(), "surface_points": self.surface.as_ref().map(|s| s.size()), "screen_in_panel": layout.map(|l| l.0), "points_per_device_point": layout.map(|l| l.1),
                "safe": d.device.safe(d.landscape), "zoom": format!("{:?}", d.zoom), "touch": d.touch, "touch_only": d.touch_only, "fingers": d.fingers.iter().map(|f| json!({ "id": f.id, "at": f.at })).collect::<Vec<_>>(),
                "tilt": [d.pitch, d.roll], "gravity": d.gravity(), "suspended": d.suspended, "fps": d.fps, "keyboard": d.keyboard,
                "touches_sent": d.touches_sent, "motions_sent": d.motions_sent, "shots": d.shots, "api": api_report() })
        );
    }

    // ------------------------------------------------------------------------------------------ the panel

    /// The device bar under the Game view's header (a UI tree: `ui:editor/device/<id>:...` in a script).
    pub(crate) fn device_tree(&self) -> Value {
        let d = &self.device;
        let mut options: Vec<Value> = devices().iter().map(|x| json!({ "value": x.id, "text": x.name, "detail": format!("{}x{} @{}", x.px.0, x.px.1, x.scale), "badge": if x.android { "Android" } else { "iOS" } })).collect();
        options.push(json!({ "value": "custom", "text": "Custom...", "detail": "W x H @ scale" }));
        let api = api_report();
        let mut first = vec![
            json!({ "t": "picker", "id": "device", "text": format!("{}  v", d.device.name), "options": options, "placeholder": "type a device" }),
            json!({ "t": "button", "id": "rotate", "text": if d.landscape { "Landscape" } else { "Portrait" }, "style": "ghost" }),
            json!({ "t": "picker", "id": "zoom", "text": if d.zoom == Zoom::Fit { "Fit" } else { "100 %" }, "search": false, "options": [{ "value": "fit", "text": "Fit" }, { "value": "100", "text": "100 %" }] }),
            json!({ "t": "toggle", "id": "touch", "text": "Touch", "value": d.touch }),
            json!({ "t": "toggle", "id": "touch-only", "text": "Touch only", "value": d.touch_only }),
            json!({ "t": "toggle", "id": "safe", "text": "Safe area", "value": d.show_safe }),
            json!({ "t": "picker", "id": "fps", "text": if d.fps == 0 { "Uncapped".to_string() } else { format!("{} fps", d.fps) }, "search": false, "options": [{ "value": "0", "text": "Uncapped" }, { "value": "120", "text": "120 fps" }, { "value": "60", "text": "60 fps" }, { "value": "30", "text": "30 fps" }] }),
        ];
        if d.device.id == "custom" {
            first.insert(1, json!({ "t": "number", "id": "custom-w", "label": "W", "value": d.custom.0, "min": 64, "max": 8192, "integer": true }));
            first.insert(2, json!({ "t": "number", "id": "custom-h", "label": "H", "value": d.custom.1, "min": 64, "max": 8192, "integer": true }));
            first.insert(3, json!({ "t": "number", "id": "custom-s", "label": "@", "value": d.custom.2, "min": 0.5, "max": 5, "step": 0.01 }));
        }
        let second = vec![
            json!({ "t": "number", "id": "pitch", "label": "Tilt fwd", "value": d.pitch, "min": -90, "max": 90, "slider": true, "width": 90 }),
            json!({ "t": "number", "id": "roll", "label": "Tilt side", "value": d.roll, "min": -90, "max": 90, "slider": true, "width": 90 }),
            json!({ "t": "button", "id": "level", "text": "Flat", "style": "ghost" }),
            json!({ "t": "button", "id": "suspend", "text": if d.suspended { "Resume" } else { "Suspend" }, "style": if d.suspended { "primary" } else { "ghost" } }),
            json!({ "t": "button", "id": "shot", "text": "Screenshot", "style": "ghost" }),
            json!({ "t": "button", "id": "sheet", "text": if d.sheet.is_some() { "Making sheet..." } else { "All devices" }, "style": "ghost" }),
            json!({ "t": "spacer" }),
            json!({ "t": "text", "style": "dim", "text": if api["touch"] == true { "Option-drag: pinch   Option-Shift: pan" } else { "engine without touch API: the mouse stays a mouse" } }),
        ];
        json!({ "t": "column", "gap": 4, "children": [{ "t": "row", "gap": 6, "children": first }, { "t": "row", "gap": 6, "children": second }] })
    }

    pub(crate) fn device_event(&mut self, id: &str, kind: &str, value: Value) {
        let number = || value.as_f64().or_else(|| value.as_str().and_then(|s| s.parse().ok()));
        match (id, kind) {
            ("device", "change") => match value.as_str().unwrap_or("") {
                "custom" => {
                    let (w, h, s) = self.device.custom;
                    self.run_command(&format!("device.custom {w} {h} {s}"));
                }
                other => self.run_command(&format!("device.set {other}")),
            },
            ("custom-w" | "custom-h" | "custom-s", "change") => {
                if let Some(v) = number() {
                    let (mut w, mut h, mut s) = self.device.custom;
                    match id {
                        "custom-w" => w = v as u32,
                        "custom-h" => h = v as u32,
                        _ => s = v as f32,
                    }
                    self.run_command(&format!("device.custom {w} {h} {s}"));
                }
            }
            ("rotate", _) => self.run_command("device.rotate"),
            ("zoom", "change") => self.run_command(&format!("device.zoom {}", value.as_str().unwrap_or("fit"))),
            ("touch", "change") => self.run_command(&format!("device.touch {}", if value == true { "on" } else { "off" })),
            ("touch-only", "change") => self.run_command(&format!("device.touch-only {}", if value == true { "on" } else { "off" })),
            ("safe", "change") => self.run_command(&format!("device.safe-area {}", if value == true { "on" } else { "off" })),
            ("fps", "change") => self.run_command(&format!("device.fps {}", value.as_str().map(str::to_string).unwrap_or_else(|| value.to_string()))),
            ("pitch", "change") => {
                if let Some(v) = number() {
                    self.device.pitch = (v as f32).clamp(-90.0, 90.0);
                }
            }
            ("roll", "change") => {
                if let Some(v) = number() {
                    self.device.roll = (v as f32).clamp(-90.0, 90.0);
                }
            }
            ("level", _) => (self.device.pitch, self.device.roll) = (0.0, 0.0),
            ("suspend", _) => self.run_command(if self.device.suspended { "device.resume" } else { "device.suspend" }),
            ("shot", _) => self.run_command("device.screenshot"),
            ("sheet", _) => self.run_command("device.sheet"),
            _ => {}
        }
    }

    /// The Game panel's body with the preview on: the game's surface letterboxed at the device's shape, the frame over
    /// its edges, the fingers, the safe area, the soft keyboard, the suspended veil.
    pub(crate) fn render_device_body(&mut self) -> AnyElement {
        let Some(surface) = self.surface.as_ref() else {
            return div().p_3().text_sm().text_color(rgb(DIM)).child("The device preview needs the native viewport (not --mode texture).").into_any_element();
        };
        let element = surface.element.clone();
        let area = self.device.area.clone();
        let mut body = div().size_full().relative().overflow_hidden().bg(rgb(0x0b0c0f)).child(canvas(move |b, _, _| area.set(Some(b)), |_, _, _, _| {}).absolute().size_full());
        let d = &self.device;
        let Some(([x, y, w, h], k)) = d.layout() else {
            // the first frame: the panel's size is known after it paints
            return body.into_any_element();
        };
        let dev = &d.device;
        let (side, cap) = dev.bezel();
        let (bx, by) = if d.landscape { (cap * k, side * k) } else { (side * k, cap * k) };
        let r = dev.corner * k;
        // the bezel, behind the game: the game's layer has the screen's rounded corners (device_surface_style), and
        // what it leaves out shows the native view's background, the bezel's colour
        body = body.child(div().absolute().left(px(x - bx)).top(px(y - by)).w(px(w + 2.0 * bx)).h(px(h + 2.0 * by)).rounded(px(r + bx.min(by))).bg(rgb(BEZEL)));
        // the game
        body = body.child(div().absolute().left(px(x)).top(px(y)).w(px(w)).h(px(h)).child(element));
        // the soft keyboard the game asked for
        if d.keyboard {
            let kh = h * if d.landscape { 0.5 } else { 0.38 };
            body = body.child(div().absolute().left(px(x)).top(px(y + h - kh)).w(px(w)).h(px(kh)).bg(rgba(0x2b2f36ee)).flex().items_center().justify_center().text_xs().text_color(rgb(0xc9d1d9)).child("keyboard (the game asked for text)"));
        }
        // the safe area: the insets tinted
        if d.show_safe {
            let i = dev.safe(d.landscape).map(|v| v * k);
            let tint = rgba(0xff3b3048);
            // (the bands stop short of the rounded corners)
            let c = r * 0.7;
            for (l, t, ww, hh) in [(x + c, y, w - 2.0 * c, i[1]), (x + c, y + h - i[3], w - 2.0 * c, i[3]), (x, y + i[1].max(c), i[0], h - i[1].max(c) - i[3].max(c)), (x + w - i[2], y + i[1].max(c), i[2], h - i[1].max(c) - i[3].max(c))] {
                if ww > 0.0 && hh > 0.0 {
                    body = body.child(div().absolute().left(px(l)).top(px(t)).w(px(ww)).h(px(hh)).bg(tint));
                }
            }
            body = body.child(div().absolute().left(px(x + i[0])).top(px(y + i[1])).w(px((w - i[0] - i[2]).max(0.0))).h(px((h - i[1] - i[3]).max(0.0))).border_1().border_color(rgba(0xff6b60cc)));
        }
        if d.suspended {
            body = body.child(div().absolute().left(px(x)).top(px(y)).w(px(w)).h(px(h)).bg(rgba(0x000000b0)).flex().items_center().justify_center().text_sm().text_color(rgb(0xe6edf3)).child("Suspended: the app is in the background"));
        }
        // its outline, so the device reads against the dark panel
        body = body.child(div().absolute().left(px(x - bx - 1.0)).top(px(y - by - 1.0)).w(px(w + 2.0 * bx + 2.0)).h(px(h + 2.0 * by + 2.0)).rounded(px(r + bx.min(by) + 1.0)).border_1().border_color(rgb(0x3a3f48)));
        if dev.home_button {
            let s = 44.0 * k;
            let (cx, cy) = if d.landscape { (x + w + bx * 0.5, y + h * 0.5) } else { (x + w * 0.5, y + h + by * 0.5) };
            body = body.child(div().absolute().left(px(cx - s * 0.5)).top(px(cy - s * 0.5)).size(px(s)).rounded_full().border_2().border_color(rgb(0x3a3f48)));
        }
        // the cutout
        let black = rgb(0x000000);
        match dev.cutout {
            Cutout::None => {}
            Cutout::Notch(nw, nh) => {
                let (nw, nh) = (nw * k, nh * k);
                body = body.child(if d.landscape {
                    div().absolute().left(px(x)).top(px(y + (h - nw) * 0.5)).w(px(nh)).h(px(nw)).rounded_r(px(nh * 0.6)).bg(black)
                } else {
                    div().absolute().left(px(x + (w - nw) * 0.5)).top(px(y)).w(px(nw)).h(px(nh)).rounded_b(px(nh * 0.6)).bg(black)
                });
            }
            Cutout::Island(iw, ih, top) => {
                let (iw, ih, top) = (iw * k, ih * k, top * k);
                body = body.child(if d.landscape {
                    div().absolute().left(px(x + top)).top(px(y + (h - iw) * 0.5)).w(px(ih)).h(px(iw)).rounded(px(ih * 0.5)).bg(black)
                } else {
                    div().absolute().left(px(x + (w - iw) * 0.5)).top(px(y + top)).w(px(iw)).h(px(ih)).rounded(px(ih * 0.5)).bg(black)
                });
            }
            Cutout::Punch(dia, top) => {
                let (dia, top) = (dia * k, top * k);
                let (cx, cy) = if d.landscape { (x + top, y + h * 0.5) } else { (x + w * 0.5, y + top) };
                body = body.child(div().absolute().left(px(cx - dia * 0.5)).top(px(cy - dia * 0.5)).size(px(dia)).rounded_full().bg(black));
            }
        }
        // the home indicator / gesture bar
        if !dev.home_button {
            let (bw, bh) = if dev.android { (108.0 * k, 4.0 * k) } else { (134.0 * k, 5.0 * k) };
            body = body.child(div().absolute().left(px(x + (w - bw) * 0.5)).top(px(y + h - 8.0 * k - bh)).w(px(bw)).h(px(bh.max(1.5))).rounded_full().bg(rgba(0xffffffcc)));
        }
        // the fingers
        for f in &d.fingers {
            let s = 30.0;
            body = body.child(div().absolute().left(px(x + f.at[0] - s * 0.5)).top(px(y + f.at[1] - s * 0.5)).size(px(s)).rounded_full().bg(rgba(0xffffff55)).border_2().border_color(rgba(0xffffffdd)));
        }
        if d.fingers.len() == 2 {
            let (a, b) = (d.fingers[0].at, d.fingers[1].at);
            let c = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
            body = body.child(div().absolute().left(px(x + c[0] - 3.0)).top(px(y + c[1] - 3.0)).size(px(6.0)).rounded_full().bg(rgba(0xffffffaa)));
        }
        // what it is, under the device
        let label = format!("{}   {}x{} px @{}   {:.0} x {:.0} pt   {}{}", dev.name, dev.pixels(d.landscape).0, dev.pixels(d.landscape).1, dev.scale, dev.points(d.landscape).0, dev.points(d.landscape).1, if d.zoom == Zoom::Fit { format!("{:.0} %", k * 100.0) } else { "100 %".into() }, if d.fps > 0 { format!("   {} fps", d.fps) } else { String::new() });
        body = body.child(div().absolute().left_0().right_0().bottom(px(2.0)).flex().justify_center().text_xs().text_color(rgb(DIM)).child(SharedString::from(label)));
        body.into_any_element()
    }

    /// The Game view's layer: the device screen's rounded corners while the preview is on, square without it; the
    /// native view's background (what the rounding leaves out) the bezel's colour.
    pub(crate) fn device_surface_style(&mut self, cx: &mut gpui::App) {
        let radius = match (self.device.on, self.device.layout()) {
            (true, Some((_, k))) => self.device.device.corner * k,
            _ => 0.0,
        };
        if (radius - self.device.corner_applied).abs() < 0.01 {
            return;
        }
        if let Some(surface) = self.surface.as_ref() {
            surface.set_corner_radius(radius);
            surface.element.set_background(rgb(if self.device.on { BEZEL } else { 0x101216 }), cx);
        }
        self.device.corner_applied = radius;
    }

    /// The device bar (two rows of widgets) between the Game view's header and its body.
    pub(crate) fn render_device_bar(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let tree = self.device_tree();
        let content = self.render_tree(&crate::ext::ViewKey::new("editor", "device"), &tree, window, cx);
        div().flex_none().px_2().py_1().bg(rgb(crate::shell::PANEL)).border_b_1().border_color(rgb(crate::shell::LINE)).text_xs().child(content).into_any_element()
    }
}

/// `$AGPU_RECORD_DIR` (else the Desktop) / AGPU_<what>_<time>.png
fn shot_path(what: &str) -> PathBuf {
    let base = crate::recorder::output_path("png");
    let stamp = base.file_name().map(|n| n.to_string_lossy().replace("AGPU_editor_", "")).unwrap_or_default();
    base.with_file_name(format!("AGPU_{what}_{stamp}"))
}

// ------------------------------------------------------------------------------------------- framing pictures

fn sdf_box(p: [f32; 2], c: [f32; 2], half: [f32; 2], r: f32) -> f32 {
    let q = [(p[0] - c[0]).abs() - half[0] + r, (p[1] - c[1]).abs() - half[1] + r];
    let outside = (q[0].max(0.0).powi(2) + q[1].max(0.0).powi(2)).sqrt();
    outside + q[0].max(q[1]).min(0.0) - r
}

fn coverage(d: f32) -> f32 {
    (0.5 - d).clamp(0.0, 1.0)
}

fn blend(dst: &mut image::Rgba<u8>, src: [u8; 3], a: f32) {
    if a <= 0.0 {
        return;
    }
    for i in 0..3 {
        dst.0[i] = (dst.0[i] as f32 * (1.0 - a) + src[i] as f32 * a).round() as u8;
    }
    dst.0[3] = (dst.0[3] as f32 + (255.0 - dst.0[3] as f32) * a).round() as u8;
}

/// A screen picture in its device's frame: the bezel, rounded corners, the cutout, the home indicator / button.
pub fn frame_image(screen: &image::RgbaImage, dev: &Device, landscape: bool, keyboard: bool) -> image::RgbaImage {
    let s = screen.width() as f32 / dev.points(landscape).0;
    let (side, cap) = dev.bezel();
    let (bx, by) = if landscape { (cap * s, side * s) } else { (side * s, cap * s) };
    let (sw, sh) = (screen.width() as f32, screen.height() as f32);
    let (w, h) = ((sw + 2.0 * bx).round() as u32, (sh + 2.0 * by).round() as u32);
    let mut out = image::RgbaImage::new(w, h);
    let r = dev.corner * s;
    let outer_r = r + bx.min(by);
    let (cx, cy) = (w as f32 * 0.5, h as f32 * 0.5);
    let (ox, oy) = (bx.round() as u32, by.round() as u32);
    let island = |p: [f32; 2]| -> f32 {
        // distance to the cutout in screen pixels (portrait shapes turned for landscape)
        let (lx, ly) = (p[0] - ox as f32, p[1] - oy as f32);
        let (u, v, uw) = if landscape { (ly, lx, sh) } else { (lx, ly, sw) };
        match dev.cutout {
            Cutout::None => f32::MAX,
            Cutout::Notch(nw, nh) => sdf_box([u, v], [uw * 0.5, nh * s * 0.5 - nh * s], [nw * s * 0.5, nh * s * 1.5], nh * s * 0.6),
            Cutout::Island(iw, ih, top) => sdf_box([u, v], [uw * 0.5, (top + ih * 0.5) * s], [iw * s * 0.5, ih * s * 0.5], ih * s * 0.5),
            Cutout::Punch(d, top) => ((u - uw * 0.5).powi(2) + (v - top * s).powi(2)).sqrt() - d * s * 0.5,
        }
    };
    let home = |p: [f32; 2]| -> f32 {
        let (lx, ly) = (p[0] - ox as f32, p[1] - oy as f32);
        if dev.home_button {
            let (hx, hy) = if landscape { (sw + bx * 0.5, sh * 0.5) } else { (sw * 0.5, sh + by * 0.5) };
            let d = ((lx - hx).powi(2) + (ly - hy).powi(2)).sqrt() - 22.0 * s;
            return d.abs() - 1.0 * s;
        }
        let (bw, bh) = if dev.android { (108.0 * s, 4.0 * s) } else { (134.0 * s, 5.0 * s) };
        sdf_box([lx, ly], [sw * 0.5, sh - 8.0 * s - bh * 0.5], [bw * 0.5, bh * 0.5], bh * 0.5)
    };
    for (px_, py_, o) in out.enumerate_pixels_mut() {
        let p = [px_ as f32 + 0.5, py_ as f32 + 0.5];
        let a = coverage(sdf_box(p, [cx, cy], [w as f32 * 0.5 - 1.0, h as f32 * 0.5 - 1.0], outer_r));
        if a <= 0.0 {
            continue;
        }
        *o = image::Rgba([0x1d, 0x20, 0x26, 0]);
        blend(o, [0x1d, 0x20, 0x26], a);
        let edge = coverage(sdf_box(p, [cx, cy], [w as f32 * 0.5 - 1.0, h as f32 * 0.5 - 1.0], outer_r) + 1.5 * s.max(1.0));
        blend(o, [0x3a, 0x3f, 0x48], (a - edge).max(0.0));
        let screen_a = coverage(sdf_box(p, [cx, cy], [sw * 0.5, sh * 0.5], r));
        if screen_a > 0.0 {
            let (sx, sy) = (px_.saturating_sub(ox).min(screen.width() - 1), py_.saturating_sub(oy).min(screen.height() - 1));
            let c = screen.get_pixel(sx, sy).0;
            blend(o, [c[0], c[1], c[2]], screen_a);
            if keyboard && sy as f32 > sh * if landscape { 0.5 } else { 0.62 } {
                blend(o, [0x2b, 0x2f, 0x36], 0.93 * screen_a);
            }
            blend(o, [0, 0, 0], coverage(island(p)));
        }
        if !dev.home_button {
            blend(o, [0xff, 0xff, 0xff], coverage(home(p)) * 0.8);
        } else {
            blend(o, [0x3a, 0x3f, 0x48], coverage(home(p)));
        }
    }
    out
}

/// Every framed screen side by side at one height, with its name and size under it.
pub fn contact_sheet(shots: &[(Device, bool, image::RgbaImage)]) -> image::RgbaImage {
    const TILE_H: u32 = 760;
    const PAD: u32 = 48;
    const LABEL: u32 = 70;
    const MAX_W: u32 = 5200;
    let scaled: Vec<(&Device, bool, image::RgbaImage)> = shots
        .iter()
        .map(|(d, l, img)| {
            // tablets and phones at the same physical-ish scale would make phones tiny: each is fitted to the row height
            let w = (img.width() as f32 * TILE_H as f32 / img.height() as f32).round().max(1.0) as u32;
            (d, *l, image::imageops::resize(img, w, TILE_H, image::imageops::FilterType::Triangle))
        })
        .collect();
    // rows
    let mut rows: Vec<Vec<usize>> = vec![Vec::new()];
    let mut x = PAD;
    for (i, (_, _, img)) in scaled.iter().enumerate() {
        if x + img.width() + PAD > MAX_W && !rows.last().unwrap().is_empty() {
            rows.push(Vec::new());
            x = PAD;
        }
        rows.last_mut().unwrap().push(i);
        x += img.width() + PAD;
    }
    let width = rows.iter().map(|r| PAD + r.iter().map(|i| scaled[*i].2.width() + PAD).sum::<u32>()).max().unwrap_or(PAD * 2).max(400);
    let height = PAD + rows.len() as u32 * (TILE_H + LABEL + PAD);
    let mut sheet = image::RgbaImage::from_pixel(width, height, image::Rgba([0x10, 0x12, 0x16, 255]));
    for (r, row) in rows.iter().enumerate() {
        let mut x = PAD;
        let y = PAD + r as u32 * (TILE_H + LABEL + PAD);
        for i in row {
            let (d, l, img) = &scaled[*i];
            for (ix, iy, p) in img.enumerate_pixels() {
                let a = p.0[3] as f32 / 255.0;
                if a > 0.0 {
                    let o = sheet.get_pixel_mut(x + ix, y + iy);
                    blend(o, [p.0[0], p.0[1], p.0[2]], a);
                }
            }
            let (pw, ph) = d.pixels(*l);
            let (tw, th) = d.points(*l);
            draw_text(&mut sheet, x, y + TILE_H + 14, 3, &d.name, [0xe6, 0xed, 0xf3]);
            draw_text(&mut sheet, x, y + TILE_H + 42, 2, &format!("{pw}x{ph} @{}  {:.0}x{:.0} pt", d.scale, tw, th), [0x8b, 0x94, 0x9e]);
            x += img.width() + PAD;
        }
    }
    sheet
}

/// A 5x7 pixel font (rows top to bottom, 5 bits each, high bit = left column) for the sheet's labels.
fn glyph(c: char) -> [u8; 7] {
    match c.to_ascii_uppercase() {
        'A' => [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
        'B' => [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
        'C' => [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
        'D' => [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
        'E' => [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
        'F' => [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
        'G' => [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
        'H' => [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
        'I' => [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
        'J' => [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
        'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
        'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
        'M' => [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
        'N' => [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
        'O' => [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
        'P' => [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
        'Q' => [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
        'R' => [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
        'S' => [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
        'T' => [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
        'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
        'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a],
        'X' => [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
        'Y' => [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
        'Z' => [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
        '0' => [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
        '1' => [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
        '2' => [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
        '3' => [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
        '4' => [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
        '5' => [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
        '6' => [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
        '7' => [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        '8' => [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
        '9' => [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
        '.' => [0, 0, 0, 0, 0, 0x0c, 0x0c],
        '-' => [0, 0, 0, 0x1f, 0, 0, 0],
        '@' => [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e],
        '(' => [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
        ')' => [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
        _ => [0; 7],
    }
}

fn draw_text(img: &mut image::RgbaImage, x: u32, y: u32, scale: u32, text: &str, color: [u8; 3]) {
    let mut cx = x;
    let mut last = ' ';
    for c in text.chars() {
        // an x between digits is the "by" of a size: a small one
        let by = c == 'x' && last.is_ascii_digit();
        last = c;
        let rows = if by { [0, 0, 0x11, 0x0a, 0x04, 0x0a, 0x11] } else { glyph(c) };
        for (ry, bits) in rows.iter().enumerate() {
            for rx in 0..5u32 {
                if bits & (0x10 >> rx) != 0 {
                    for dy in 0..scale {
                        for dx in 0..scale {
                            let (px_, py_) = (cx + rx * scale + dx, y + ry as u32 * scale + dy);
                            if px_ < img.width() && py_ < img.height() {
                                img.put_pixel(px_, py_, image::Rgba([color[0], color[1], color[2], 255]));
                            }
                        }
                    }
                }
            }
        }
        cx += 6 * scale;
    }
}
