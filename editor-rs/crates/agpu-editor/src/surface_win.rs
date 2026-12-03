//! A viewport's surface on Windows: a child window of GPUI's window (native_input_win.rs) that the runtime presents
//! into with Vulkan, placed every frame over the element that stands for it in the layout.
//!
//! GPUI's Windows renderer composites its content beneath child windows (DirectComposition, not topmost), so the
//! viewport shows through where its element is. The element is what `gpui::NativeView` is on macOS: it fills its
//! parent, and the child window follows it; a surface whose element was not painted in a frame is hidden.
//!
//! GPUI's own overlays (the palette, menus, dropdowns, questions) are drawn beneath child windows too. Each one carries
//! an [`overlay_marker`] that records where it was painted; the next frame cuts those rectangles out of the viewports'
//! windows (a window region), so the overlay shows through.
use crate::native_input::{self, Panel, ViewHandle};
use gpui::{AnyElement, App, Bounds, Hsla, IntoElement, Pixels, Window, canvas, div, prelude::*};
use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::rc::Rc;
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, RGN_DIFF, SetWindowRgn};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    HWND_TOP, SW_HIDE, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_SHOWWINDOW, SetWindowPos, ShowWindow,
};

thread_local! {
    /// The overlays painted in the frame being drawn (physical pixels, the window's content origin).
    static OVERLAYS: RefCell<Vec<(i32, i32, i32, i32)>> = const { RefCell::new(Vec::new()) };
    /// An overlay that takes the keyboard (a menu, the palette, a question) was painted in the frame being drawn.
    static KEYS_WANTED: Cell<bool> = const { Cell::new(false) };
}

/// An invisible element that fills its parent and records its painted bounds as an overlay (see above). While one
/// is shown the keyboard goes to GPUI, not to a viewport.
pub fn overlay_marker() -> AnyElement {
    marker(true)
}

/// The same for an overlay that only shows something (a caption): the viewport keeps the keyboard.
pub fn overlay_marker_passive() -> AnyElement {
    marker(false)
}

/// Whether an overlay that takes the keyboard was painted in the last frame (and a fresh flag for this one).
pub fn take_keys_wanted() -> bool {
    KEYS_WANTED.with(|k| k.replace(false))
}

fn marker(keys: bool) -> AnyElement {
    canvas(
        |_, _, _| {},
        move |bounds, _, window, _| {
            if keys {
                KEYS_WANTED.with(|k| k.set(true));
            }
            let s = window.scale_factor();
            let r = (
                (f32::from(bounds.origin.x) * s).floor() as i32,
                (f32::from(bounds.origin.y) * s).floor() as i32,
                (f32::from(bounds.origin.x + bounds.size.width) * s).ceil() as i32,
                (f32::from(bounds.origin.y + bounds.size.height) * s).ceil() as i32,
            );
            OVERLAYS.with(|o| o.borrow_mut().push(r));
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
    .into_any_element()
}

/// The overlays of the last frame (and a fresh list for this one).
pub fn take_overlays() -> Vec<(i32, i32, i32, i32)> {
    OVERLAYS.with(|o| std::mem::take(&mut *o.borrow_mut()))
}

struct Placement {
    hwnd: isize,
    /// The element's bounds when it was last painted (logical pixels, the window's content origin).
    bounds: Cell<Option<Bounds<Pixels>>>,
    /// Painted since the last [`Surface::end_frame`].
    painted: Cell<bool>,
    /// Where the window is now (physical pixels), None while hidden.
    placed: Cell<Option<(i32, i32, i32, i32)>>,
    background: Cell<Hsla>,
    /// The overlay rectangles cut out of the window now (window-relative physical pixels).
    cut: RefCell<Vec<(i32, i32, i32, i32)>>,
    /// The window size the cut was made for.
    cut_size: Cell<(i32, i32)>,
}

/// The element of a surface (cheap to clone, like `NativeView`).
#[derive(Clone)]
pub struct SurfaceElement(Rc<Placement>);

impl SurfaceElement {
    /// The color under the viewport where the window has not caught up with its element yet.
    pub fn set_background(&self, color: impl Into<Hsla>, _cx: &mut App) {
        self.0.background.set(color.into());
    }
}

impl IntoElement for SurfaceElement {
    type Element = gpui::Div;

    fn into_element(self) -> Self::Element {
        let placement = self.0.clone();
        let background = self.0.background.get();
        div().size_full().bg(background).child(
            canvas(
                |_, _, _| {},
                move |bounds, _, window, _| {
                    if placement.painted.get() {
                        return; // painted more than once in a frame: the first place counts
                    }
                    let visible = bounds.intersect(&window.content_mask().bounds);
                    if visible.size.width <= Pixels::ZERO || visible.size.height <= Pixels::ZERO {
                        return;
                    }
                    placement.painted.set(true);
                    placement.bounds.set(Some(bounds));
                    let s = window.scale_factor();
                    let x = (f32::from(bounds.origin.x) * s).round() as i32;
                    let y = (f32::from(bounds.origin.y) * s).round() as i32;
                    let w = ((f32::from(bounds.size.width) * s).round() as i32).max(1);
                    let h = ((f32::from(bounds.size.height) * s).round() as i32).max(1);
                    if placement.placed.get() != Some((x, y, w, h)) {
                        // SAFETY: the surface's own child window, on its thread
                        unsafe { SetWindowPos(placement.hwnd as HWND, HWND_TOP, x, y, w, h, SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
                        placement.placed.set(Some((x, y, w, h)));
                    }
                },
            )
            .size_full(),
        )
    }
}

/// A native surface the runtime presents into: a child window (events into the queue).
pub struct Surface {
    pub ns_view: ViewHandle,
    pub element: SurfaceElement,
}

impl Surface {
    /// Main thread; the window starts hidden until its element is painted.
    pub fn new(panel: Panel, window: &mut Window, _cx: &mut App) -> Surface {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let parent = match HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
            Ok(RawWindowHandle::Win32(h)) => h.hwnd.get(),
            _ => panic!("the editor's window has no Win32 handle"),
        };
        let view = native_input::new_view(panel, parent);
        let element = SurfaceElement(Rc::new(Placement {
            hwnd: view.0,
            bounds: Cell::new(None),
            painted: Cell::new(false),
            placed: Cell::new(None),
            background: Cell::new(gpui::rgb(0x101216).into()),
            cut: RefCell::new(Vec::new()),
            cut_size: Cell::new((0, 0)),
        }));
        Surface { ns_view: view, element }
    }

    /// The window the runtime's Vulkan swapchain presents into (`sg_view_create_hwnd`).
    pub fn layer_ptr(&self) -> *mut c_void {
        self.ns_view.0 as *mut c_void
    }

    /// The view's size in points (its element's, as last painted).
    pub fn size(&self) -> (f32, f32) {
        self.element.0.bounds.get().map_or((0.0, 0.0), |b| (f32::from(b.size.width), f32::from(b.size.height)))
    }

    /// (macOS rounds the layer for the device preview's screen; square here)
    pub fn set_corner_radius(&self, _radius: f32) {}

    /// The swapchain follows the window's size, which the element sets.
    pub fn set_drawable(&self, _w: u32, _h: u32, _scale: f32) {}

    /// Once a frame, before the UI is built: a surface whose element was not painted in the last frame is hidden, and
    /// the last frame's overlays (from [`take_overlays`]) are cut out of the window.
    pub fn end_frame(&self, overlays: &[(i32, i32, i32, i32)]) {
        let p = &self.element.0;
        if !p.painted.replace(false) && p.placed.take().is_some() {
            // SAFETY: the surface's own child window
            unsafe { ShowWindow(p.hwnd as HWND, SW_HIDE) };
            p.bounds.set(None);
        }
        let Some((x, y, w, h)) = p.placed.get() else { return };
        // the overlays over this window, in its own coordinates
        let cut: Vec<(i32, i32, i32, i32)> = overlays
            .iter()
            .map(|&(l, t, r, b)| (l.max(x) - x, t.max(y) - y, r.min(x + w) - x, b.min(y + h) - y))
            .filter(|&(l, t, r, b)| r > l && b > t)
            .collect();
        if *p.cut.borrow() == cut && (cut.is_empty() || p.cut_size.get() == (w, h)) {
            return;
        }
        // SAFETY: GDI regions made here; SetWindowRgn takes ownership of the one it is given
        unsafe {
            if cut.is_empty() {
                SetWindowRgn(p.hwnd as HWND, std::ptr::null_mut(), 1);
            } else {
                let region = CreateRectRgn(0, 0, w, h);
                for &(l, t, r, b) in &cut {
                    let hole = CreateRectRgn(l, t, r, b);
                    CombineRgn(region, region, hole, RGN_DIFF);
                    DeleteObject(hole);
                }
                SetWindowRgn(p.hwnd as HWND, region, 1);
            }
        }
        *p.cut.borrow_mut() = cut;
        p.cut_size.set((w, h));
    }

}

impl Drop for Surface {
    fn drop(&mut self) {
        native_input::release();
        native_input::forget_view(&self.ns_view);
    }
}
