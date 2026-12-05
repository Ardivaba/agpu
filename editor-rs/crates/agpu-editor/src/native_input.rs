//! Mouse and keyboard over the native viewports.
//!
//! Events over a `gpui::NativeView` go to the NSView, not to GPUI. The viewports' NSViews are instances of a subclass
//! made here whose event methods push [`ViewEvent`]s into a queue; the frame loop drains it ([`drain`]) and hands the
//! events to the scene view (editor camera, picking, gizmos) or to the game (`sg_input_*`).
//!
//! A test's script cannot use the real pointer (the test window must never take it), so [`inject`] builds real
//! `NSEvent`s and calls the view's own event methods with them: everything from the Objective-C method on is the code
//! a real event runs. What that leaves out is AppKit's own delivery (hit testing, first responder).
use objc2::encode::{Encode, Encoding};
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::{class, msg_send, sel};
use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct NSPoint {
    pub x: f64,
    pub y: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct NSSize {
    pub width: f64,
    pub height: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct NSRect {
    pub origin: NSPoint,
    pub size: NSSize,
}
unsafe impl Encode for NSPoint {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for NSSize {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for NSRect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[NSPoint::ENCODING, NSSize::ENCODING]);
}

/// Which viewport an event belongs to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Panel {
    Scene,
    Game,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Mods {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub cmd: bool,
}

impl Mods {
    fn from_flags(flags: usize) -> Mods {
        Mods { shift: flags & (1 << 17) != 0, ctrl: flags & (1 << 18) != 0, alt: flags & (1 << 19) != 0, cmd: flags & (1 << 20) != 0 }
    }
    fn flags(self) -> usize {
        (self.shift as usize) << 17 | (self.ctrl as usize) << 18 | (self.alt as usize) << 19 | (self.cmd as usize) << 20
    }
    /// "shift+alt", "" ...
    pub fn parse(text: &str) -> Mods {
        let has = |word: &str| text.split('+').any(|w| w.trim().eq_ignore_ascii_case(word));
        Mods { shift: has("shift"), ctrl: has("ctrl"), alt: has("alt"), cmd: has("cmd") }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    /// 0 left, 1 right, 2 middle
    Down(u8),
    Up(u8),
    /// The pointer moved (with or without a button held).
    Move,
    /// Notches, positive away from the user.
    Wheel(f32),
    /// A key by its JavaScript keyCode (the runtime's convention).
    Key { code: u32, down: bool, repeat: bool },
}

#[derive(Clone, Copy, Debug)]
pub struct ViewEvent {
    pub panel: Panel,
    pub kind: Kind,
    /// In the view, points, origin top left.
    pub x: f32,
    pub y: f32,
    /// How far the pointer moved for this event (points, y down): what a look uses while the pointer is captured
    /// (the cursor then stays put, so positions do not change).
    pub delta: [f32; 2],
    pub mods: Mods,
}

thread_local! {
    static QUEUE: RefCell<Vec<ViewEvent>> = const { RefCell::new(Vec::new()) };
    /// (the view's address, its panel, the modifier flags last seen)
    static VIEWS: RefCell<Vec<(usize, Panel, usize)>> = const { RefCell::new(Vec::new()) };
}

/// Everything that happened over the viewports since the last call, in order.
pub fn drain() -> Vec<ViewEvent> {
    QUEUE.with(|q| std::mem::take(&mut *q.borrow_mut()))
}

/// F11 went down since the last call (Windows reads the key itself; here the window's own key handling has it).
pub fn f11_pressed() -> bool {
    false
}

fn panel_of(view: &AnyObject) -> Option<Panel> {
    let address = view as *const AnyObject as usize;
    VIEWS.with(|v| v.borrow().iter().find(|(a, _, _)| *a == address).map(|(_, p, _)| *p))
}

/// macOS virtual key code -> JavaScript keyCode. Physical keys, so WASD stay where they are on any layout.
fn js_code(key: u16) -> Option<u32> {
    const LETTERS: [(u16, u8); 36] = [
        (0, b'A'), (1, b'S'), (2, b'D'), (3, b'F'), (4, b'H'), (5, b'G'), (6, b'Z'), (7, b'X'), (8, b'C'), (9, b'V'), (11, b'B'), (12, b'Q'),
        (13, b'W'), (14, b'E'), (15, b'R'), (16, b'Y'), (17, b'T'), (18, b'1'), (19, b'2'), (20, b'3'), (21, b'4'), (22, b'6'), (23, b'5'),
        (25, b'9'), (26, b'7'), (28, b'8'), (29, b'0'), (31, b'O'), (32, b'U'), (34, b'I'), (35, b'P'), (37, b'L'), (38, b'J'), (40, b'K'),
        (45, b'N'), (46, b'M'),
    ];
    Some(match key {
        123 => 37,
        126 => 38,
        124 => 39,
        125 => 40,
        49 => 32,
        36 => 13,
        53 => 27,
        48 => 9,
        51 => 8,
        117 => 46,
        56 | 60 => 16,
        59 | 62 => 17,
        58 | 61 => 18,
        other => LETTERS.iter().find(|(k, _)| *k == other).map(|(_, c)| *c as u32)?,
    })
}

/// The reverse, for [`inject`]: a key's name ("w", "space", "escape", "shift", "left") -> (virtual key, JS code).
fn key_named(name: &str) -> Option<(u16, u32)> {
    let special = match name {
        "left" => Some(123),
        "up" => Some(126),
        "right" => Some(124),
        "down" => Some(125),
        "space" => Some(49),
        "enter" => Some(36),
        "escape" | "esc" => Some(53),
        "tab" => Some(48),
        "backspace" => Some(51),
        "delete" => Some(117),
        "shift" => Some(56),
        "ctrl" => Some(59),
        "alt" => Some(58),
        _ => None,
    };
    let key = special.or_else(|| {
        let c = name.chars().next().filter(|_| name.len() == 1)?.to_ascii_uppercase() as u32;
        (0..128u16).find(|k| js_code(*k) == Some(c))
    })?;
    Some((key, js_code(key)?))
}

fn location(view: &AnyObject, event: *mut AnyObject) -> (f32, f32) {
    // SAFETY: `view` is a live NSView and `event` a live NSEvent, on the main thread
    unsafe {
        let in_window: NSPoint = msg_send![event, locationInWindow];
        let p: NSPoint = msg_send![view, convertPoint: in_window, fromView: std::ptr::null_mut::<AnyObject>()];
        let bounds: NSRect = msg_send![view, bounds];
        (p.x as f32, (bounds.size.height - p.y) as f32)
    }
}

fn push(view: &AnyObject, event: *mut AnyObject, kind: Kind, with_location: bool) {
    let Some(panel) = panel_of(view) else { return };
    let flags: usize = unsafe { msg_send![event, modifierFlags] };
    let (x, y) = if with_location { location(view, event) } else { (0.0, 0.0) };
    let delta = if matches!(kind, Kind::Move) {
        // SAFETY: a live mouse NSEvent on the main thread
        let (dx, dy): (f64, f64) = unsafe { (msg_send![event, deltaX], msg_send![event, deltaY]) };
        [dx as f32, dy as f32]
    } else {
        [0.0; 2]
    };
    QUEUE.with(|q| q.borrow_mut().push(ViewEvent { panel, kind, x, y, delta, mods: Mods::from_flags(flags) }));
}

extern "C" fn mouse(this: &AnyObject, selector: Sel, event: *mut AnyObject) {
    let kind = if selector == sel!(mouseDown:) {
        // (keys follow the click by themselves: GPUI makes a native view that was pressed the first responder)
        Kind::Down(0)
    } else if selector == sel!(mouseUp:) {
        Kind::Up(0)
    } else if selector == sel!(rightMouseDown:) {
        Kind::Down(1)
    } else if selector == sel!(rightMouseUp:) {
        Kind::Up(1)
    } else if selector == sel!(otherMouseDown:) {
        Kind::Down(2)
    } else if selector == sel!(otherMouseUp:) {
        Kind::Up(2)
    } else {
        Kind::Move
    };
    push(this, event, kind, true);
}

extern "C" fn scroll(this: &AnyObject, _: Sel, event: *mut AnyObject) {
    let (delta, precise): (f64, bool) = unsafe { (msg_send![event, scrollingDeltaY], msg_send![event, hasPreciseScrollingDeltas]) };
    // a trackpad reports points, a wheel lines: about ten points to a notch
    let notches = if precise { delta / 10.0 } else { delta };
    if notches != 0.0 {
        push(this, event, Kind::Wheel(notches as f32), true);
    }
}

extern "C" fn key(this: &AnyObject, selector: Sel, event: *mut AnyObject) {
    let (code, flags): (u16, usize) = unsafe { (msg_send![event, keyCode], msg_send![event, modifierFlags]) };
    let mods = Mods::from_flags(flags);
    let down = selector == sel!(keyDown:);
    // Esc gives the Game view's pointer lock back (that press is not the game's), as in the player
    if code == 53 && locked() {
        if down {
            release_because("Esc");
        }
        return;
    }
    // Command and Control combinations are the editor's shortcuts (the palette): they go on to GPUI. Control not while
    // the game holds the pointer: it is a game key then (crouch), and Ctrl+W walks
    match js_code(code).filter(|_| !mods.cmd && (!mods.ctrl || locked())) {
        Some(js) => {
            let repeat: bool = unsafe { msg_send![event, isARepeat] };
            push(this, event, Kind::Key { code: js, down, repeat }, false);
        }
        None => unsafe {
            if down {
                let _: () = msg_send![super(this, class!(NSView)), keyDown: event];
            } else {
                let _: () = msg_send![super(this, class!(NSView)), keyUp: event];
            }
        },
    }
}

extern "C" fn flags_changed(this: &AnyObject, _: Sel, event: *mut AnyObject) {
    let now: usize = unsafe { msg_send![event, modifierFlags] };
    let address = this as *const AnyObject as usize;
    let before = VIEWS.with(|v| v.borrow_mut().iter_mut().find(|(a, _, _)| *a == address).map(|entry| std::mem::replace(&mut entry.2, now))).unwrap_or(0);
    for (bit, code) in [(17, 16u32), (18, 17), (19, 18)] {
        let (was, is) = (before & (1 << bit) != 0, now & (1 << bit) != 0);
        if was != is {
            push(this, event, Kind::Key { code, down: is, repeat: false }, false);
        }
    }
}

extern "C" fn yes(_: &AnyObject, _: Sel) -> Bool {
    Bool::YES
}

extern "C" fn yes_for_event(_: &AnyObject, _: Sel, _: *mut AnyObject) -> Bool {
    Bool::YES
}

fn view_class() -> &'static AnyClass {
    static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
    CLASS.get_or_init(|| {
        let mut builder = ClassBuilder::new(c"AGPUViewportView", class!(NSView)).expect("the class is only registered here");
        // SAFETY: each function matches its selector's signature (an NSEvent argument, void or BOOL result)
        unsafe {
            for selector in [
                sel!(mouseDown:),
                sel!(mouseUp:),
                sel!(mouseDragged:),
                sel!(rightMouseDown:),
                sel!(rightMouseUp:),
                sel!(rightMouseDragged:),
                sel!(otherMouseDown:),
                sel!(otherMouseUp:),
                sel!(otherMouseDragged:),
                sel!(mouseMoved:),
            ] {
                builder.add_method(selector, mouse as extern "C" fn(_, _, _));
            }
            builder.add_method(sel!(scrollWheel:), scroll as extern "C" fn(_, _, _));
            builder.add_method(sel!(keyDown:), key as extern "C" fn(_, _, _));
            builder.add_method(sel!(keyUp:), key as extern "C" fn(_, _, _));
            builder.add_method(sel!(flagsChanged:), flags_changed as extern "C" fn(_, _, _));
            builder.add_method(sel!(acceptsFirstResponder), yes as extern "C" fn(_, _) -> Bool);
            builder.add_method(sel!(acceptsFirstMouse:), yes_for_event as extern "C" fn(_, _, _) -> Bool);
        }
        builder.register()
    })
}

/// A new viewport view for this panel: an NSView whose events land in the queue. Main thread only.
pub fn new_view(panel: Panel) -> Retained<AnyObject> {
    // SAFETY: plain AppKit calls on the main thread; the class derives from NSView
    unsafe {
        let view: Allocated<AnyObject> = msg_send![view_class(), alloc];
        let view: Retained<AnyObject> = msg_send![view, init];
        // pointer moves without a button (gizmo hover): a tracking area that follows the visible rectangle
        const MOUSE_MOVED: usize = 0x02;
        const ACTIVE_ALWAYS: usize = 0x80;
        const IN_VISIBLE_RECT: usize = 0x200;
        let area: Allocated<AnyObject> = msg_send![class!(NSTrackingArea), alloc];
        let area: Retained<AnyObject> = msg_send![area, initWithRect: NSRect::default(), options: MOUSE_MOVED | ACTIVE_ALWAYS | IN_VISIBLE_RECT, owner: &*view, userInfo: std::ptr::null_mut::<AnyObject>()];
        let _: () = msg_send![&*view, addTrackingArea: &*area];
        VIEWS.with(|v| v.borrow_mut().push((Retained::as_ptr(&view) as usize, panel, 0)));
        view
    }
}

/// A view that is going away: its events are no longer anyone's.
pub fn forget_view(view: &AnyObject) {
    let address = view as *const AnyObject as usize;
    VIEWS.with(|v| v.borrow_mut().retain(|(a, _, _)| *a != address));
}

// ---- the pointer held for a right-drag look, and everything that gives it back
//
// Holding the pointer (CGAssociateMouseAndMouseCursorPosition(false) + a hidden cursor) is session-wide: if it were
// ever left behind, the developer's whole Mac would have a stuck, invisible pointer (and Cmd+Tab felt dead). So it is
// given back on: the right button going up (the view's Up, the frame loop, and a watchdog thread that reads the
// hardware state, so it works with no frames at all), Cmd or Ctrl held (any shortcut, Cmd+Tab), the app or the
// window losing the keyboard (notifications), a project switch / close and quit (Shell's Drop, the Root), a panic
// (the panic hook), and after LOOK_LIMIT whatever the button says. It is only taken while the editor is the active
// app, its window is key and the pointer is over the view. Only CoreGraphics calls are used (callable from any
// thread), so the watchdog can give it back itself.

static CAPTURED: AtomicBool = AtomicBool::new(false);
/// The capture is the Game view's pointer lock (a click took it; Esc, Cmd / Ctrl, losing the keyboard, pause / stop,
/// a modal game UI give it back), not a right-drag look (the button going up gives that back).
static LOCK: AtomicBool = AtomicBool::new(false);
/// Bumped on every capture: a watchdog of an older capture stops.
static GENERATION: AtomicU64 = AtomicU64::new(0);
/// Tests: the capture is pretended (no CoreGraphics call, the developer's pointer is never touched) and the
/// hardware state is read from here instead: bit 0 = right button down, bit 1 = Cmd held, bit 2 = pretend capture.
static FAKE: AtomicU64 = AtomicU64::new(0);
const FAKE_ON: u64 = 4;
/// The longest a look may hold the pointer.
pub const LOOK_LIMIT: std::time::Duration = std::time::Duration::from_secs(20);
static LIMIT_MS: AtomicU64 = AtomicU64::new(20_000);
/// Why the last capture ended (for the test's report).
static LAST_REASON: std::sync::Mutex<&'static str> = std::sync::Mutex::new("");

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGAssociateMouseAndMouseCursorPosition(connected: i32) -> i32;
    fn CGMainDisplayID() -> u32;
    fn CGDisplayHideCursor(display: u32) -> i32;
    fn CGDisplayShowCursor(display: u32) -> i32;
    fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
    fn CGEventSourceFlagsState(state: i32) -> u64;
}

const COMBINED_SESSION: i32 = 0;
const FLAG_COMMAND: u64 = 0x0010_0000;
const FLAG_CONTROL: u64 = 0x0004_0000;

fn hardware_right_down() -> bool {
    let fake = FAKE.load(Ordering::Relaxed);
    if fake & FAKE_ON != 0 {
        return fake & 1 != 0;
    }
    // SAFETY: a CoreGraphics query, any thread
    unsafe { CGEventSourceButtonState(COMBINED_SESSION, 1) }
}

/// Cmd or Ctrl held: a shortcut is coming, the pointer goes back. The game's lock keeps it through Ctrl, which is a
/// game key (crouch, down); only Cmd gives it back.
fn hardware_shortcut_held(lock: bool) -> bool {
    let fake = FAKE.load(Ordering::Relaxed);
    if fake & FAKE_ON != 0 {
        return fake & 2 != 0;
    }
    let flags = if lock { FLAG_COMMAND } else { FLAG_COMMAND | FLAG_CONTROL };
    // SAFETY: as above
    unsafe { CGEventSourceFlagsState(COMBINED_SESSION) & flags != 0 }
}

/// Holds the pointer for a right-drag look: the cursor is hidden and stays where the drag began, and the view's moves
/// carry deltas only, so the look never stops at the screen's edge. Only while the editor is the active app, the
/// view's window is the key window and the pointer is over the view (a test window in the background never is: it
/// must never take the pointer). Everything that gives it back: see above.
pub fn capture(view: &AnyObject) -> bool {
    take(view, false)
}

/// The Game view's pointer lock, like the player's: a click in the view captures the pointer (hidden, held in place,
/// moves carry deltas) until Esc or any of the paths above (except the button and the time limit) give it back. Same
/// conditions as a look: the editor active, the view's window key, the pointer over the view.
pub fn capture_lock(view: &AnyObject) -> bool {
    take(view, true)
}

/// The pointer is held by the Game view's lock.
pub fn locked() -> bool {
    CAPTURED.load(Ordering::SeqCst) && LOCK.load(Ordering::SeqCst)
}

/// Why the last capture ended ("" while none has).
pub fn last_reason() -> &'static str {
    LAST_REASON.lock().map(|r| *r).unwrap_or("")
}

/// Tests (`pointer-fake:on|off`): captures are pretended (no CoreGraphics call; the developer's pointer is never
/// touched) and no button or modifier is held, so a scripted click in the Game view goes through the real handlers.
pub fn fake(on: bool) {
    FAKE.store(if on { FAKE_ON } else { 0 }, Ordering::SeqCst);
}

fn take(view: &AnyObject, lock: bool) -> bool {
    if CAPTURED.load(Ordering::SeqCst) {
        return LOCK.load(Ordering::SeqCst) == lock;
    }
    let fake = FAKE.load(Ordering::Relaxed) & FAKE_ON != 0;
    if !fake && lock && crate::project::background() {
        // a test window never takes the developer's pointer, even if a real click reaches it
        return false;
    }
    if !fake {
        // SAFETY: AppKit on the main thread; `view` is a live NSView
        unsafe {
            let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let active: Bool = msg_send![app, isActive];
            let window: *mut AnyObject = msg_send![view, window];
            if !active.as_bool() || window.is_null() {
                return false;
            }
            let key: Bool = msg_send![window, isKeyWindow];
            if !key.as_bool() {
                return false;
            }
            // the pointer over the view
            let at: NSPoint = msg_send![window, mouseLocationOutsideOfEventStream];
            let local: NSPoint = msg_send![view, convertPoint: at, fromView: std::ptr::null_mut::<AnyObject>()];
            let bounds: NSRect = msg_send![view, bounds];
            let inside = local.x >= bounds.origin.x && local.y >= bounds.origin.y && local.x <= bounds.origin.x + bounds.size.width && local.y <= bounds.origin.y + bounds.size.height;
            if !inside || (!lock && !hardware_right_down()) {
                return false;
            }
        }
        install_guards();
    }
    if CAPTURED.swap(true, Ordering::SeqCst) {
        return LOCK.load(Ordering::SeqCst) == lock;
    }
    LOCK.store(lock, Ordering::SeqCst);
    if !fake {
        // SAFETY: CoreGraphics, any thread
        unsafe {
            CGAssociateMouseAndMouseCursorPosition(0);
            CGDisplayHideCursor(CGMainDisplayID());
        }
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let limit = std::time::Duration::from_millis(LIMIT_MS.load(Ordering::Relaxed));
    // the watchdog: no frames needed (an occluded window gets none), CoreGraphics only
    let _ = std::thread::Builder::new().name("pointer watchdog".into()).spawn(move || {
        let started = std::time::Instant::now();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(15));
            if GENERATION.load(Ordering::SeqCst) != generation || !CAPTURED.load(Ordering::SeqCst) {
                return;
            }
            let reason = if !lock && !hardware_right_down() {
                "right button up (watchdog)"
            } else if hardware_shortcut_held(lock) {
                if lock { "Cmd held (watchdog)" } else { "Cmd / Ctrl held (watchdog)" }
            } else if !lock && started.elapsed() > limit {
                "time limit (watchdog)"
            } else {
                continue;
            };
            release_because(reason);
            return;
        }
    });
    true
}

/// Gives the pointer back (nothing when it is not held). Any thread.
pub fn release() {
    release_because("released");
}

pub fn release_because(reason: &'static str) {
    if CAPTURED.swap(false, Ordering::SeqCst) {
        LOCK.store(false, Ordering::SeqCst);
        if FAKE.load(Ordering::Relaxed) & FAKE_ON == 0 {
            // SAFETY: CoreGraphics, any thread; balanced with the hide in `capture` (CAPTURED is swapped once)
            unsafe {
                CGAssociateMouseAndMouseCursorPosition(1);
                CGDisplayShowCursor(CGMainDisplayID());
            }
        }
        if let Ok(mut last) = LAST_REASON.lock() {
            *last = reason;
        }
    }
}

pub fn captured() -> bool {
    CAPTURED.load(Ordering::SeqCst)
}

extern "C" fn guard_release(_: &AnyObject, _: Sel, _: *mut AnyObject) {
    release_because("the app or the window lost the keyboard");
}

/// Once: the notifications that give the pointer back (the app resigns active, any window resigns key, the app
/// terminates) and a panic hook that does the same before the old hook runs.
fn install_guards() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            release_because("panic");
            previous(info);
        }));
        // SAFETY: a new NSObject subclass with one method taking an NSNotification; registered on the main thread
        unsafe {
            let Some(mut builder) = ClassBuilder::new(c"AGPUPointerGuard", class!(NSObject)) else { return };
            builder.add_method(sel!(releasePointer:), guard_release as extern "C" fn(_, _, _));
            let class = builder.register();
            let guard: *mut AnyObject = msg_send![class, new];
            let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
            for name in ["NSApplicationDidResignActiveNotification", "NSWindowDidResignKeyNotification", "NSApplicationWillTerminateNotification", "NSWindowWillCloseNotification"] {
                let name = std::ffi::CString::new(name).unwrap();
                let string: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: name.as_ptr()];
                let _: () = msg_send![center, addObserver: guard, selector: sel!(releasePointer:), name: string, object: std::ptr::null_mut::<AnyObject>()];
            }
            // the guard lives as long as the process (never released)
        }
    });
}

/// `pointer-check:PATH` (a test's script): a pretended capture (the real pointer is never touched) is given back by
/// PATH: button-up, shortcut, resign-active, timeout, panic, release (project close / quit call this). Prints
/// `AGPU_POINTER {"path", "released", "reason", "ms"}`.
pub fn pointer_check(path: &str) {
    if path == "status" {
        // after `hold` and something that should give the pointer back (project.close, a scene switch)
        let reason = LAST_REASON.lock().map(|r| *r).unwrap_or("");
        println!("AGPU_POINTER {{\"path\":\"status\",\"released\":{},\"reason\":\"{reason}\"}}", !captured());
        eprintln!("agpu-editor: pointer-check status: released {} ({reason})", !captured());
        release_because("check over");
        FAKE.store(0, Ordering::SeqCst);
        return;
    }
    FAKE.store(FAKE_ON | 1, Ordering::SeqCst);
    if path == "timeout" {
        LIMIT_MS.store(300, Ordering::Relaxed);
    }
    let dummy: *mut AnyObject = unsafe { msg_send![class!(NSObject), new] };
    // SAFETY: a live object; in fake mode capture only reads the flags
    let took = capture(unsafe { &*dummy });
    install_guards();
    let started = std::time::Instant::now();
    if path == "hold" {
        // held until something else gives it back (see `status`)
        eprintln!("agpu-editor: pointer-check hold: captured {took}");
        return;
    }
    match path {
        "button-up" => FAKE.store(FAKE_ON, Ordering::SeqCst),
        "shortcut" => FAKE.store(FAKE_ON | 1 | 2, Ordering::SeqCst),
        "resign-active" => unsafe {
            // the notification itself, through the default center: the observer gives the pointer back
            let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
            let name: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: c"NSApplicationDidResignActiveNotification".as_ptr()];
            let _: () = msg_send![center, postNotificationName: name, object: std::ptr::null_mut::<AnyObject>()];
        },
        "panic" => {
            let _ = std::panic::catch_unwind(|| panic!("pointer-check: a pretended panic during a look"));
        }
        "release" => release_because("project close / quit"),
        _ => {}
    }
    while captured() && started.elapsed() < std::time::Duration::from_secs(2) {
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let reason = LAST_REASON.lock().map(|r| *r).unwrap_or("");
    println!("AGPU_POINTER {{\"path\":\"{path}\",\"took\":{took},\"released\":{},\"reason\":\"{reason}\",\"ms\":{}}}", !captured(), started.elapsed().as_millis());
    eprintln!("agpu-editor: pointer-check {path}: released {} ({reason}) after {} ms", !captured(), started.elapsed().as_millis());
    release_because("check over");
    LIMIT_MS.store(20_000, Ordering::Relaxed);
    FAKE.store(0, Ordering::SeqCst);
    // SAFETY: the object made above
    unsafe {
        let _: () = msg_send![dummy, release];
    }
}

/// Whether the right mouse button is physically down now.
pub fn right_button_down() -> bool {
    if FAKE.load(Ordering::Relaxed) & FAKE_ON != 0 {
        return hardware_right_down();
    }
    // SAFETY: a class method of NSEvent
    let buttons: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
    buttons & 2 != 0
}

/// The view's size in points.
pub fn view_size(view: &AnyObject) -> (f32, f32) {
    let bounds: NSRect = unsafe { msg_send![view, bounds] };
    (bounds.size.width as f32, bounds.size.height as f32)
}

/// What a script can make happen over a viewport.
#[derive(Clone, Copy, Debug)]
pub enum Synthetic<'a> {
    Down(u8),
    Up(u8),
    /// `held`: the button that is down while it moves, if any.
    Move { held: Option<u8> },
    Wheel(f32),
    Key { name: &'a str, down: bool },
}

/// `CGEventRef`'s target, as Objective-C's type encoding names it.
#[repr(C)]
struct CGEvent {
    _opaque: [u8; 0],
}
unsafe impl objc2::encode::RefEncode for CGEvent {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CGEvent", &[]));
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventCreateScrollWheelEvent(source: *const c_void, units: u32, wheel_count: u32, wheel1: i32, ...) -> *mut CGEvent;
    fn CFRelease(object: *const c_void);
}

/// Builds the NSEvent a real device would have produced at this point of the view (points, top-left origin) and calls
/// the view's own event method with it. Nothing touches the real pointer or the keyboard focus of other windows.
pub fn inject(view: &AnyObject, what: Synthetic, x: f32, y: f32, mods: Mods) -> bool {
    // SAFETY: AppKit calls on the main thread with a live view
    unsafe {
        let bounds: NSRect = msg_send![view, bounds];
        let local = NSPoint { x: x as f64, y: bounds.size.height - y as f64 };
        let at: NSPoint = msg_send![view, convertPoint: local, toView: std::ptr::null_mut::<AnyObject>()];
        let window: *mut AnyObject = msg_send![view, window];
        let number: isize = if window.is_null() { 0 } else { msg_send![window, windowNumber] };
        let nil = std::ptr::null_mut::<AnyObject>();
        let mouse_event = |kind: usize| -> *mut AnyObject {
            msg_send![class!(NSEvent), mouseEventWithType: kind, location: at, modifierFlags: mods.flags(), timestamp: 0.0f64, windowNumber: number, context: nil, eventNumber: 0isize, clickCount: 1isize, pressure: 1.0f32]
        };
        match what {
            Synthetic::Down(button) => {
                let event = mouse_event([1, 3, 25][button.min(2) as usize]);
                match button {
                    0 => msg_send![view, mouseDown: event],
                    1 => msg_send![view, rightMouseDown: event],
                    _ => msg_send![view, otherMouseDown: event],
                }
            }
            Synthetic::Up(button) => {
                let event = mouse_event([2, 4, 26][button.min(2) as usize]);
                match button {
                    0 => msg_send![view, mouseUp: event],
                    1 => msg_send![view, rightMouseUp: event],
                    _ => msg_send![view, otherMouseUp: event],
                }
            }
            Synthetic::Move { held } => match held {
                None => msg_send![view, mouseMoved: mouse_event(5)],
                Some(0) => msg_send![view, mouseDragged: mouse_event(6)],
                Some(1) => msg_send![view, rightMouseDragged: mouse_event(7)],
                Some(_) => msg_send![view, otherMouseDragged: mouse_event(27)],
            },
            Synthetic::Wheel(notches) => {
                const LINES: u32 = 1;
                let cg = CGEventCreateScrollWheelEvent(std::ptr::null(), LINES, 1, notches.round() as i32);
                if cg.is_null() {
                    return false;
                }
                let event: *mut AnyObject = msg_send![class!(NSEvent), eventWithCGEvent: cg];
                CFRelease(cg.cast());
                if event.is_null() {
                    return false;
                }
                // the scroll event carries the real pointer's place, not ours: the queue takes the view's middle
                let before = QUEUE.with(|q| q.borrow().len());
                let _: () = msg_send![view, scrollWheel: event];
                QUEUE.with(|q| {
                    for e in q.borrow_mut().iter_mut().skip(before) {
                        (e.x, e.y, e.mods) = (x, y, mods);
                    }
                });
            }
            Synthetic::Key { name, down } => {
                let Some((code, js)) = key_named(name) else { return false };
                let mut flags = mods.flags();
                if matches!(js, 16 | 17 | 18) {
                    // a modifier key: AppKit reports it as a change of the flags
                    let bit = 1usize << (17 + (js - 16));
                    flags = if down { flags | bit } else { flags & !bit };
                    let empty: *mut AnyObject = msg_send![class!(NSString), string];
                    let event: *mut AnyObject = msg_send![class!(NSEvent), keyEventWithType: 12usize, location: at, modifierFlags: flags, timestamp: 0.0f64, windowNumber: number, context: nil, characters: empty, charactersIgnoringModifiers: empty, isARepeat: false, keyCode: code];
                    let _: () = msg_send![view, flagsChanged: event];
                    return true;
                }
                let text = std::ffi::CString::new(if name.len() == 1 { name } else { "" }).unwrap_or_default();
                let characters: *mut AnyObject = msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()];
                let event: *mut AnyObject = msg_send![class!(NSEvent), keyEventWithType: if down { 10usize } else { 11usize }, location: at, modifierFlags: flags, timestamp: 0.0f64, windowNumber: number, context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code];
                if event.is_null() {
                    return false;
                }
                if down {
                    let _: () = msg_send![view, keyDown: event];
                } else {
                    let _: () = msg_send![view, keyUp: event];
                }
            }
        }
    }
    true
}
