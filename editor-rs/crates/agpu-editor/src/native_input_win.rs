//! Mouse and keyboard over the native viewports, Windows.
//!
//! The macOS editor shows each viewport as an NSView inside the GPUI window (native_input.rs). On Windows each one is
//! a child window (HWND) of GPUI's window, placed over its panel every frame (surface_win.rs); the runtime presents
//! into it with Vulkan (`sg_view_create_hwnd`). GPUI composites its own content beneath child windows, so the
//! viewport shows through. The child's window procedure here pushes the same [`ViewEvent`]s into the same queue the
//! Mac views fill; the frame loop drains it ([`drain`]) for the scene view (editor camera, picking, gizmos) or the
//! game (`sg_input_*`).
//!
//! Keys: a click in a viewport gives it the keyboard; a click anywhere else in the window gives it back to GPUI (the
//! main window is subclassed for that, [`watch_window`]). Keys a viewport does not use (Ctrl combinations, function
//! keys) go on to GPUI's window, so the editor's shortcuts work over the viewports too.
//!
//! A test's script cannot use the real pointer, so [`inject`] sends the view the window messages a real device would
//! have produced: everything from the window procedure on is the code a real event runs.
use std::cell::{Cell, RefCell};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU64, Ordering};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{ScreenToClient, ValidateRect};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetCapture, GetFocus, GetKeyState, ReleaseCapture, SetCapture, SetFocus, VK_CONTROL, VK_ESCAPE, VK_F11, VK_LWIN, VK_MENU, VK_RBUTTON,
    VK_RWIN, VK_SHIFT,
};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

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

/// (macOS's NSSize; kept so code shared with the Mac compiles unchanged)
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct NSSize {
    pub width: f64,
    pub height: f64,
}

/// A viewport's child window. Copy, so a script can hold one across frames.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct ViewHandle(pub isize);

impl ViewHandle {
    pub fn hwnd(self) -> HWND {
        self.0 as HWND
    }
}

thread_local! {
    static QUEUE: RefCell<Vec<ViewEvent>> = const { RefCell::new(Vec::new()) };
    /// (the view's window, its panel)
    static VIEWS: RefCell<Vec<(isize, Panel)>> = const { RefCell::new(Vec::new()) };
    /// The last pointer position seen over a view (window, x, y in points), for the deltas of plain moves.
    static LAST: Cell<(isize, f32, f32)> = const { Cell::new((0, 0.0, 0.0)) };
    /// While [`inject`] runs: the modifiers it was given (instead of the keyboard's).
    static INJECTING: Cell<Option<Mods>> = const { Cell::new(None) };
    /// The last key down was taken by a viewport: its WM_CHAR is not passed on.
    static SWALLOW_CHAR: Cell<bool> = const { Cell::new(false) };
}

/// Everything that happened over the viewports since the last call, in order.
pub fn drain() -> Vec<ViewEvent> {
    QUEUE.with(|q| std::mem::take(&mut *q.borrow_mut()))
}

/// F11 went down since the last call while a window of this editor is in front, whatever has the keyboard (a
/// viewport, a GPUI element or nothing): read from the key itself, so no focus path can lose it.
pub fn f11_pressed() -> bool {
    thread_local! { static HELD: Cell<bool> = const { Cell::new(false) }; }
    // SAFETY: plain queries
    let held = unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
        pid == std::process::id() && GetAsyncKeyState(VK_F11 as i32) < 0
    };
    HELD.with(|h| h.replace(held) != held && held)
}

fn panel_of(hwnd: HWND) -> Option<Panel> {
    let address = hwnd as isize;
    VIEWS.with(|v| v.borrow().iter().find(|(a, _)| *a == address).map(|(_, p)| *p))
}

/// Points per physical pixel of this window.
fn scale(hwnd: HWND) -> f32 {
    // SAFETY: a plain query of a window of this process
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 }
}

fn mods_now() -> Mods {
    if let Some(m) = INJECTING.with(Cell::get) {
        return m;
    }
    // SAFETY: keyboard state queries of this thread
    unsafe { Mods { shift: GetKeyState(VK_SHIFT as i32) < 0, ctrl: GetKeyState(VK_CONTROL as i32) < 0, alt: GetKeyState(VK_MENU as i32) < 0, cmd: false } }
}

/// A Windows virtual key -> its JavaScript keyCode: for the keys a game and the editor camera use the two are the
/// same numbers (letters, digits, arrows, space, enter, escape, tab, backspace, delete, shift, ctrl, alt).
fn js_code(vk: u32) -> Option<u32> {
    match vk {
        // (F11, 122, is the editor's: the whole screen, scene_view.rs)
        0x41..=0x5A | 0x30..=0x39 | 37..=40 | 32 | 13 | 27 | 9 | 8 | 46 | 16 | 17 | 18 | 122 => Some(vk),
        // punctuation (; = , - . / ` [ \ ] '), the number pad, PgUp/PgDn/End/Home, Insert, Caps Lock and the F keys:
        // JavaScript's key codes are the virtual keys here too (typing an address needs the dot and the slash)
        0xBA..=0xC0 | 0xDB..=0xDE | 0x60..=0x6F | 33..=36 | 45 | 20 | 112..=121 | 123 => Some(vk),
        0xA0 | 0xA1 => Some(16), // left / right shift
        0xA2 | 0xA3 => Some(17),
        0xA4 | 0xA5 => Some(18),
        _ => None,
    }
}

/// A key's name ("w", "space", "escape", "shift", "left") -> its virtual key (= its JS code).
fn key_named(name: &str) -> Option<u32> {
    Some(match name {
        "left" => 37,
        "up" => 38,
        "right" => 39,
        "down" => 40,
        "space" => 32,
        "enter" => 13,
        "escape" | "esc" => 27,
        "tab" => 9,
        "backspace" => 8,
        "delete" => 46,
        "shift" => 16,
        "ctrl" => 17,
        "alt" => 18,
        _ => {
            let c = name.chars().next().filter(|_| name.len() == 1)?.to_ascii_uppercase();
            if c.is_ascii_alphanumeric() { c as u32 } else { return None }
        }
    })
}

fn push(hwnd: HWND, kind: Kind, at: Option<(f32, f32)>, delta: [f32; 2]) {
    let Some(panel) = panel_of(hwnd) else { return };
    let (x, y) = at.unwrap_or((0.0, 0.0));
    QUEUE.with(|q| q.borrow_mut().push(ViewEvent { panel, kind, x, y, delta, mods: mods_now() }));
}

/// The pointer's place in the view (points) from a client-coordinates LPARAM.
fn client_point(hwnd: HWND, lparam: LPARAM) -> (f32, f32) {
    let s = scale(hwnd);
    let x = (lparam & 0xffff) as u16 as i16 as f32;
    let y = ((lparam >> 16) & 0xffff) as u16 as i16 as f32;
    (x / s, y / s)
}

fn lparam_of(x: i32, y: i32) -> LPARAM {
    ((y as u16 as u32) << 16 | x as u16 as u32) as LPARAM
}

/// The GPUI window a viewport lives in.
fn root_of(hwnd: HWND) -> HWND {
    // SAFETY: a plain query
    unsafe { GetAncestor(hwnd, GA_ROOT) }
}

const WM_RELEASED: u32 = WM_APP + 0x41;
// the button bits of a mouse message's WPARAM
const MK_LBUTTON: u32 = 0x01;
const MK_RBUTTON: u32 = 0x02;
const MK_MBUTTON: u32 = 0x10;

unsafe extern "system" fn view_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let injecting = INJECTING.with(Cell::get).is_some();
    // SAFETY (whole body): Win32 calls on this window, on the thread that owns it
    unsafe {
        match msg {
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN => {
                let button = match msg {
                    WM_LBUTTONDOWN => 0,
                    WM_RBUTTONDOWN => 1,
                    _ => 2,
                };
                if !injecting {
                    // keys follow the click, and a drag that leaves the view stays the view's
                    if GetFocus() != hwnd {
                        SetFocus(hwnd);
                    }
                    SetCapture(hwnd);
                }
                let at = client_point(hwnd, lparam);
                LAST.with(|l| l.set((hwnd as isize, at.0, at.1)));
                push(hwnd, Kind::Down(button), Some(at), [0.0; 2]);
                0
            }
            WM_LBUTTONUP | WM_RBUTTONUP | WM_MBUTTONUP => {
                let button = match msg {
                    WM_LBUTTONUP => 0,
                    WM_RBUTTONUP => 1,
                    _ => 2,
                };
                push(hwnd, Kind::Up(button), Some(client_point(hwnd, lparam)), [0.0; 2]);
                const ANY: usize = (MK_LBUTTON | MK_RBUTTON | MK_MBUTTON) as usize;
                if !injecting && wparam & ANY == 0 && GetCapture() == hwnd && !locked() {
                    ReleaseCapture();
                }
                0
            }
            WM_MOUSEMOVE => {
                let at = client_point(hwnd, lparam);
                let held = CAPTURED.load(Ordering::SeqCst) && FAKE.load(Ordering::Relaxed) & FAKE_ON == 0 && HOLD_VIEW.load(Ordering::SeqCst) == hwnd as isize;
                if held && !injecting {
                    // the cursor is held where the capture began: the move is how far it got from there
                    let mut p = POINT { x: 0, y: 0 };
                    GetCursorPos(&mut p);
                    let (hx, hy) = (HOLD_X.load(Ordering::SeqCst), HOLD_Y.load(Ordering::SeqCst));
                    let (dx, dy) = (p.x - hx, p.y - hy);
                    SetCursor(std::ptr::null_mut());
                    if dx == 0 && dy == 0 {
                        return 0; // (the move SetCursorPos itself causes)
                    }
                    SetCursorPos(hx, hy);
                    let s = scale(hwnd);
                    let (lx, ly) = LAST.with(|l| { let (_, x, y) = l.get(); (x, y) });
                    push(hwnd, Kind::Move, Some((lx, ly)), [dx as f32 / s, dy as f32 / s]);
                    return 0;
                }
                let delta = LAST.with(|l| {
                    let (view, x, y) = l.replace((hwnd as isize, at.0, at.1));
                    if view == hwnd as isize { [at.0 - x, at.1 - y] } else { [0.0; 2] }
                });
                push(hwnd, Kind::Move, Some(at), delta);
                0
            }
            WM_MOUSEWHEEL => {
                let notches = ((wparam >> 16) & 0xffff) as u16 as i16 as f32 / WHEEL_DELTA as f32;
                // the wheel's message carries screen coordinates
                let mut p = POINT { x: (lparam & 0xffff) as u16 as i16 as i32, y: ((lparam >> 16) & 0xffff) as u16 as i16 as i32 };
                ScreenToClient(hwnd, &mut p);
                let s = scale(hwnd);
                if notches != 0.0 {
                    push(hwnd, Kind::Wheel(notches), Some((p.x as f32 / s, p.y as f32 / s)), [0.0; 2]);
                }
                0
            }
            WM_KEYDOWN | WM_SYSKEYDOWN | WM_KEYUP | WM_SYSKEYUP => {
                let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                let vk = wparam as u32;
                // Esc gives the Game view's pointer lock back (that press is not the game's), as in the player
                if vk == VK_ESCAPE as u32 && locked() {
                    if down {
                        release_because("Esc");
                    }
                    SWALLOW_CHAR.with(|s| s.set(true));
                    return 0;
                }
                let mods = mods_now();
                let modifier = matches!(js_code(vk), Some(16 | 17 | 18));
                // Ctrl combinations are the editor's shortcuts (the palette), Alt+F4 the window's: they go on to GPUI.
                // Not while the game holds the pointer: Ctrl is a game key then (crouch), and Ctrl+W walks
                match js_code(vk).filter(|_| modifier || !mods.ctrl || locked()) {
                    Some(js) => {
                        let repeat = down && lparam & (1 << 30) != 0;
                        push(hwnd, Kind::Key { code: js, down, repeat }, None, [0.0; 2]);
                        SWALLOW_CHAR.with(|s| s.set(true));
                        0
                    }
                    None => {
                        SWALLOW_CHAR.with(|s| s.set(false));
                        SendMessageW(root_of(hwnd), msg, wparam, lparam)
                    }
                }
            }
            WM_CHAR | WM_SYSCHAR => {
                if SWALLOW_CHAR.with(Cell::get) { 0 } else { SendMessageW(root_of(hwnd), msg, wparam, lparam) }
            }
            WM_SETCURSOR => {
                if CAPTURED.load(Ordering::SeqCst) && FAKE.load(Ordering::Relaxed) & FAKE_ON == 0 {
                    SetCursor(std::ptr::null_mut());
                    1
                } else {
                    DefWindowProcW(hwnd, msg, wparam, lparam)
                }
            }
            WM_RELEASED => {
                // the pointer was given back (maybe by the watchdog thread): the cursor and the mouse capture are
                // this thread's to restore
                if GetCapture() == hwnd && GetAsyncKeyState(VK_RBUTTON as i32) >= 0 {
                    ReleaseCapture();
                }
                SetCursor(LoadCursorW(std::ptr::null_mut(), IDC_ARROW));
                0
            }
            WM_KILLFOCUS => {
                if CAPTURED.load(Ordering::SeqCst) {
                    release_because("the view lost the keyboard");
                }
                0
            }
            WM_MOUSEACTIVATE => MA_ACTIVATE as LRESULT,
            WM_ERASEBKGND => 1,
            WM_PAINT => {
                // the runtime presents into this window; nothing to draw here
                ValidateRect(hwnd, std::ptr::null());
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

fn class_name() -> &'static [u16] {
    static NAME: OnceLock<Vec<u16>> = OnceLock::new();
    NAME.get_or_init(|| {
        let name: Vec<u16> = "AGPUViewportWindow\0".encode_utf16().collect();
        // SAFETY: registers a window class whose procedure is view_proc; the name lives for the process
        unsafe {
            let class = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                style: 0,
                lpfnWndProc: Some(view_proc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: GetModuleHandleW(std::ptr::null()),
                hIcon: std::ptr::null_mut(),
                hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
                hbrBackground: std::ptr::null_mut(),
                lpszMenuName: std::ptr::null(),
                lpszClassName: name.as_ptr(),
                hIconSm: std::ptr::null_mut(),
            };
            RegisterClassExW(&class);
        }
        name
    })
}

/// A new viewport window for this panel, a hidden child of `parent` (GPUI's window): its events land in the queue.
/// Main thread only.
pub fn new_view(panel: Panel, parent: isize) -> ViewHandle {
    watch_window(parent);
    // SAFETY: a child window of a live window of this thread
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_NOPARENTNOTIFY,
            class_name().as_ptr(),
            std::ptr::null(),
            WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
            0,
            0,
            64,
            64,
            parent as HWND,
            std::ptr::null_mut(),
            GetModuleHandleW(std::ptr::null()),
            std::ptr::null(),
        )
    };
    assert!(!hwnd.is_null(), "CreateWindowExW (viewport): {}", std::io::Error::last_os_error());
    VIEWS.with(|v| v.borrow_mut().push((hwnd as isize, panel)));
    ViewHandle(hwnd as isize)
}

/// A view that is going away: its events are no longer anyone's. The window itself is closed through its message
/// queue, after the runtime's swapchain on it (dropped in the same update) is gone.
pub fn forget_view(view: &ViewHandle) {
    VIEWS.with(|v| v.borrow_mut().retain(|(a, _)| *a != view.0));
    // SAFETY: a window of this thread
    unsafe {
        ShowWindow(view.hwnd(), SW_HIDE);
        PostMessageW(view.hwnd(), WM_CLOSE, 0, 0);
    }
}

/// The keyboard goes back to GPUI's window if this view has it (an overlay that takes keys is open).
pub fn give_keys_back(view: &ViewHandle) {
    // SAFETY: windows of this thread
    unsafe {
        if GetFocus() == view.hwnd() {
            SetFocus(root_of(view.hwnd()));
        }
    }
}

// ---- the main window: clicks outside the viewports give the keyboard back to GPUI, losing the activation gives the
// pointer back

unsafe extern "system" fn root_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
    // SAFETY: Win32 calls on GPUI's window, on its thread
    unsafe {
        match msg {
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_NCLBUTTONDOWN => {
                if GetFocus() != hwnd {
                    SetFocus(hwnd);
                }
            }
            WM_ACTIVATEAPP if wparam == 0 => release_because("the app lost the keyboard"),
            WM_ACTIVATE if wparam & 0xffff == WA_INACTIVE as usize => release_because("the window lost the keyboard"),
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}

/// Once per window: watches GPUI's window (see above). Main thread.
pub fn watch_window(hwnd: isize) {
    static WATCHED: AtomicIsize = AtomicIsize::new(0);
    if hwnd == 0 || WATCHED.swap(hwnd, Ordering::SeqCst) == hwnd {
        return;
    }
    // SAFETY: subclasses a live window of this thread with a procedure that passes everything on
    unsafe {
        SetWindowSubclass(hwnd as HWND, Some(root_proc), 0x4147_5055, 0);
    }
}

// ---- the pointer held for a right-drag look or the Game view's lock, and everything that gives it back
//
// Held = the cursor hidden, kept where the capture began (each move is put back there and reported as a delta) and
// clipped to the view. It is given back on: the right button going up (the frame loop, and a watchdog thread that
// reads the hardware state), Ctrl or Windows held, the app or the window losing the keyboard, a project switch /
// close and quit, a panic, and after LOOK_LIMIT whatever the button says.

static CAPTURED: AtomicBool = AtomicBool::new(false);
static LOCK: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(0);
/// Tests: bit 0 = right button down, bit 1 = shortcut held, bit 2 = pretend capture.
static FAKE: AtomicU64 = AtomicU64::new(0);
const FAKE_ON: u64 = 4;
/// The longest a look may hold the pointer.
pub const LOOK_LIMIT: std::time::Duration = std::time::Duration::from_secs(20);
static LIMIT_MS: AtomicU64 = AtomicU64::new(20_000);
static LAST_REASON: std::sync::Mutex<&'static str> = std::sync::Mutex::new("");
/// Where the cursor is held (screen pixels) and the view holding it.
static HOLD_X: AtomicI32 = AtomicI32::new(0);
static HOLD_Y: AtomicI32 = AtomicI32::new(0);
static HOLD_VIEW: AtomicIsize = AtomicIsize::new(0);

fn hardware_right_down() -> bool {
    let fake = FAKE.load(Ordering::Relaxed);
    if fake & FAKE_ON != 0 {
        return fake & 1 != 0;
    }
    // SAFETY: an async key state query, any thread
    unsafe { GetAsyncKeyState(VK_RBUTTON as i32) < 0 }
}

/// Ctrl or Windows held: a shortcut is coming, the pointer goes back. The game's lock keeps it through Ctrl, which is a
/// game key (crouch, down); only Windows gives it back.
fn hardware_shortcut_held(lock: bool) -> bool {
    let fake = FAKE.load(Ordering::Relaxed);
    if fake & FAKE_ON != 0 {
        return fake & 2 != 0;
    }
    let keys: &[u16] = if lock { &[VK_LWIN, VK_RWIN] } else { &[VK_CONTROL, VK_LWIN, VK_RWIN] };
    // SAFETY: as above
    unsafe { keys.iter().any(|k| GetAsyncKeyState(*k as i32) < 0) }
}

/// Holds the pointer for a right-drag look (see above). Only while the editor's window is in front and the pointer
/// is over the view (a test window in the background never takes the pointer).
pub fn capture(view: &ViewHandle) -> bool {
    take(view, false)
}

/// The Game view's pointer lock, like the player's: a click in the view captures the pointer until Esc or any of the
/// paths above (except the button and the time limit) give it back.
pub fn capture_lock(view: &ViewHandle) -> bool {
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

/// Tests (`pointer-fake:on|off`): captures are pretended and no button or modifier is held.
pub fn fake(on: bool) {
    FAKE.store(if on { FAKE_ON } else { 0 }, Ordering::SeqCst);
}

fn take(view: &ViewHandle, lock: bool) -> bool {
    if CAPTURED.load(Ordering::SeqCst) {
        return LOCK.load(Ordering::SeqCst) == lock;
    }
    let fake = FAKE.load(Ordering::Relaxed) & FAKE_ON != 0;
    if !fake && lock && crate::project::background() {
        return false;
    }
    let hwnd = view.hwnd();
    let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    let mut at = POINT { x: 0, y: 0 };
    if !fake {
        // SAFETY: queries of a live window of this thread and of the cursor
        unsafe {
            if hwnd.is_null() || GetForegroundWindow() != root_of(hwnd) || IsWindowVisible(hwnd) == 0 {
                return false;
            }
            GetWindowRect(hwnd, &mut rect);
            GetCursorPos(&mut at);
        }
        let inside = at.x >= rect.left && at.y >= rect.top && at.x < rect.right && at.y < rect.bottom;
        if !inside || (!lock && !hardware_right_down()) {
            return false;
        }
        install_guards();
    }
    if CAPTURED.swap(true, Ordering::SeqCst) {
        return LOCK.load(Ordering::SeqCst) == lock;
    }
    LOCK.store(lock, Ordering::SeqCst);
    if !fake {
        HOLD_X.store(at.x, Ordering::SeqCst);
        HOLD_Y.store(at.y, Ordering::SeqCst);
        HOLD_VIEW.store(hwnd as isize, Ordering::SeqCst);
        // SAFETY: the cursor of this session, the view's own window
        unsafe {
            ClipCursor(&rect);
            SetCursor(std::ptr::null_mut());
            SetCapture(hwnd);
        }
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let limit = std::time::Duration::from_millis(LIMIT_MS.load(Ordering::Relaxed));
    let root = root_of(hwnd) as isize;
    // the watchdog: needs no frames, only calls that work from any thread
    let _ = std::thread::Builder::new().name("pointer watchdog".into()).spawn(move || {
        let started = std::time::Instant::now();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(15));
            if GENERATION.load(Ordering::SeqCst) != generation || !CAPTURED.load(Ordering::SeqCst) {
                return;
            }
            // SAFETY: a plain query
            let away = !fake && root != 0 && unsafe { GetForegroundWindow() } as isize != root;
            let reason = if !lock && !hardware_right_down() {
                "right button up (watchdog)"
            } else if hardware_shortcut_held(lock) {
                if lock { "Windows held (watchdog)" } else { "Ctrl / Windows held (watchdog)" }
            } else if away {
                "another window came to the front (watchdog)"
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
            let view = HOLD_VIEW.swap(0, Ordering::SeqCst);
            // SAFETY: ClipCursor works from any thread; the cursor and the mouse capture are restored by the view's
            // own thread (WM_RELEASED)
            unsafe {
                ClipCursor(std::ptr::null());
                if view != 0 {
                    PostMessageW(view as HWND, WM_RELEASED, 0, 0);
                }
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

/// Once: a panic hook that gives the pointer back before the old hook runs.
fn install_guards() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            release_because("panic");
            previous(info);
        }));
    });
}

/// `pointer-check:PATH` (a test's script): a pretended capture (the real pointer is never touched) is given back by
/// PATH: button-up, shortcut, resign-active, timeout, panic, release. Prints `AGPU_POINTER {"path", "released",
/// "reason", "ms"}`.
pub fn pointer_check(path: &str) {
    if path == "status" {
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
    let took = capture(&ViewHandle(0));
    install_guards();
    let started = std::time::Instant::now();
    if path == "hold" {
        eprintln!("agpu-editor: pointer-check hold: captured {took}");
        return;
    }
    match path {
        "button-up" => FAKE.store(FAKE_ON, Ordering::SeqCst),
        "shortcut" => FAKE.store(FAKE_ON | 1 | 2, Ordering::SeqCst),
        // what the main window's WM_ACTIVATEAPP does
        "resign-active" => release_because("the app lost the keyboard"),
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
}

/// Whether the right mouse button is physically down now.
pub fn right_button_down() -> bool {
    hardware_right_down()
}

/// The view's size in points.
pub fn view_size(view: &ViewHandle) -> (f32, f32) {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    // SAFETY: a plain query
    unsafe { GetClientRect(view.hwnd(), &mut r) };
    let s = scale(view.hwnd());
    ((r.right - r.left) as f32 / s, (r.bottom - r.top) as f32 / s)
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

/// Sends the view the message a real device would have produced at this point of the view (points, top-left
/// origin). Nothing touches the real pointer or the keyboard focus.
pub fn inject(view: &ViewHandle, what: Synthetic, x: f32, y: f32, mods: Mods) -> bool {
    let hwnd = view.hwnd();
    if hwnd.is_null() {
        return false;
    }
    let s = scale(hwnd);
    let lp = lparam_of((x * s).round() as i32, (y * s).round() as i32);
    let button_flag = |b: u8| [MK_LBUTTON, MK_RBUTTON, MK_MBUTTON][b.min(2) as usize] as usize;
    INJECTING.with(|i| i.set(Some(mods)));
    // SAFETY: messages to a live window of this thread
    let ok = unsafe {
        match what {
            Synthetic::Down(b) => {
                SendMessageW(hwnd, [WM_LBUTTONDOWN, WM_RBUTTONDOWN, WM_MBUTTONDOWN][b.min(2) as usize], button_flag(b), lp);
                true
            }
            Synthetic::Up(b) => {
                SendMessageW(hwnd, [WM_LBUTTONUP, WM_RBUTTONUP, WM_MBUTTONUP][b.min(2) as usize], 0, lp);
                true
            }
            Synthetic::Move { held } => {
                SendMessageW(hwnd, WM_MOUSEMOVE, held.map_or(0, button_flag), lp);
                true
            }
            Synthetic::Wheel(notches) => {
                // (the wheel message carries screen coordinates; the queue takes the point given here)
                push(hwnd, Kind::Wheel(notches.round()), Some((x, y)), [0.0; 2]);
                true
            }
            Synthetic::Key { name, down } => match key_named(name) {
                Some(vk) => {
                    let flags: LPARAM = if down { 1 } else { 1 | (1 << 30) | (1 << 31) };
                    SendMessageW(hwnd, if down { WM_KEYDOWN } else { WM_KEYUP }, vk as WPARAM, flags);
                    true
                }
                None => false,
            },
        }
    };
    INJECTING.with(|i| i.set(None));
    ok
}
