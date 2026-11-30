//! A scripted drag into the window (`drop:`, scene_view.rs) as macOS does it: a pasteboard with what Finder (a file) or a
//! browser (a drop folder: its picture, address and HTML) puts on one, and the window's own NSDraggingDestination methods.
//! Only the release is GPUI's event instead of `performDragOperation:`, which would bring the app to the front.
use objc2::encode::{Encode, Encoding};
use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, NSObject, Sel};
use objc2::{ClassType, class, msg_send, sel};
use std::cell::Cell;
use std::ffi::CString;
use std::path::Path;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Point {
    x: f64,
    y: f64,
}
unsafe impl Encode for Point {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Rect {
    origin: Point,
    size: Size,
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Size {
    w: f64,
    h: f64,
}
unsafe impl Encode for Size {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for Rect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[Point::ENCODING, Size::ENCODING]);
}

thread_local! {
    static AT: Cell<Point> = const { Cell::new(Point { x: 0.0, y: 0.0 }) };
    static BOARD: Cell<*mut AnyObject> = const { Cell::new(std::ptr::null_mut()) };
}
extern "C" fn location(_: &AnyObject, _: Sel) -> Point {
    AT.with(|p| p.get())
}
extern "C" fn pasteboard(_: &AnyObject, _: Sel) -> *mut AnyObject {
    BOARD.with(|p| p.get())
}
extern "C" fn source(_: &AnyObject, _: Sel) -> *mut AnyObject {
    std::ptr::null_mut()
}

fn info_class() -> &'static AnyClass {
    static MADE: std::sync::OnceLock<&'static AnyClass> = std::sync::OnceLock::new();
    MADE.get_or_init(|| {
        let mut b = ClassBuilder::new(c"AGPUTestDrag", NSObject::class()).expect("registered once");
        unsafe {
            b.add_method(sel!(draggingLocation), location as extern "C" fn(_, _) -> _);
            b.add_method(sel!(draggingPasteboard), pasteboard as extern "C" fn(_, _) -> _);
            b.add_method(sel!(draggingSource), source as extern "C" fn(_, _) -> _);
        }
        b.register()
    })
}

unsafe fn string(text: &str) -> *mut AnyObject {
    let c = CString::new(text).unwrap_or_default();
    unsafe { msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()] }
}

/// The drag comes in at (x, y) from the window's top left; returns the drag object. Main thread, outside GPUI's updates.
pub fn enter(ns_view: usize, x: f64, y: f64, path: &Path) -> usize {
    unsafe {
        let window: *mut AnyObject = msg_send![ns_view as *mut AnyObject, window];
        let content: *mut AnyObject = msg_send![window, contentView];
        let frame: Rect = msg_send![content, frame];
        AT.with(|p| p.set(Point { x, y: frame.size.h - y }));
        let board: *mut AnyObject = msg_send![class!(NSPasteboard), pasteboardWithUniqueName];
        let board: *mut AnyObject = msg_send![board, retain];
        let _: isize = msg_send![board, clearContents];
        if path.is_dir() {
            for (file, kind) in [("url.txt", "public.url"), ("html.txt", "org.chromium.image-html"), ("image.avif", "public.avif"), ("image.png", "public.png")] {
                let full = string(&path.join(file).to_string_lossy());
                let data: *mut AnyObject = msg_send![class!(NSData), dataWithContentsOfFile: full];
                if !data.is_null() {
                    let types: *mut AnyObject = msg_send![class!(NSArray), arrayWithObject: string(kind)];
                    let _: isize = msg_send![board, addTypes: types, owner: std::ptr::null_mut::<AnyObject>()];
                    let _: Bool = msg_send![board, setData: data, forType: string(kind)];
                }
            }
        } else {
            let url: *mut AnyObject = msg_send![class!(NSURL), fileURLWithPath: string(&path.to_string_lossy())];
            let urls: *mut AnyObject = msg_send![class!(NSArray), arrayWithObject: url];
            let _: Bool = msg_send![board, writeObjects: urls];
        }
        BOARD.with(|p| p.set(board));
        // would macOS offer this drag to the window at all: one of its types is one the window registered for
        let registered: *mut AnyObject = msg_send![window, valueForKey: string("registeredDraggedTypes")];
        let matching: *mut AnyObject = msg_send![board, availableTypeFromArray: registered];
        let info: *mut AnyObject = msg_send![info_class(), new];
        let op: usize = msg_send![window, draggingEntered: info];
        let name = |s: *mut AnyObject| if s.is_null() { "none".to_string() } else { std::ffi::CStr::from_ptr({ let p: *const std::ffi::c_char = msg_send![s, UTF8String]; p }).to_string_lossy().into_owned() };
        eprintln!("agpu-editor: test drag entered: matching type {}, operation {op}", name(matching));
        info as usize
    }
}

pub fn over(ns_view: usize, info: usize) {
    unsafe {
        let window: *mut AnyObject = msg_send![ns_view as *mut AnyObject, window];
        let op: usize = msg_send![window, draggingUpdated: info as *mut AnyObject];
        eprintln!("agpu-editor: test drag over: operation {op}");
    }
}

pub fn end(ns_view: usize, info: usize) {
    unsafe {
        let window: *mut AnyObject = msg_send![ns_view as *mut AnyObject, window];
        let _: () = msg_send![window, concludeDragOperation: info as *mut AnyObject];
    }
}
