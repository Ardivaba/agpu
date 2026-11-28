//! The acoustic simulation's debug view of one sound source (owner: audio-lab, for the editor's Acoustic overlay;
//! runtime side: acoustics, `sg_audio_acoustics_debug` in include/sgpu.h). Looked up by name at run time, so an
//! editor built against a library without it runs and simply shows nothing.
use crate::{sys, Game};
use std::ffi::{c_char, c_void};

/// One path of a source's debug snapshot (`sg_acoustics_debug_path`).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct AcousticPath {
    /// 0 direct, 1 through an opening / round an edge, 2 early specular reflection.
    pub kind: u32,
    /// Points used in `p`: the listener first, the source last.
    pub points: u32,
    /// World metres, engine space (Y up).
    pub p: [[f32; 3]; 8],
    /// Amplitude per octave band, 62.5 Hz .. 8 kHz (not 1/r, not air).
    pub gain: [f32; 8],
    pub length: f32,
}

/// `sg_acoustics_debug` (include/sgpu.h): what the simulation last found for one source (index 0..63) or, with index
/// 64, for the listener's room. A copy of CPU-side data: it never waits on the GPU.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct AcousticsDebug {
    pub size: u32,
    pub valid: u32,
    pub index: u32,
    pub generation: u32,
    pub source: [f32; 3],
    pub listener: [f32; 3],
    pub visible: f32,
    pub transmission: [f32; 8],
    pub path_count: u32,
    pub paths: [AcousticPath; 64],
    pub energy: [f32; 8],
    pub edt: [f32; 8],
    pub t20: [f32; 8],
    pub drr_db: f32,
    pub arrival: [f32; 3],
    pub room_t60: [f32; 8],
    pub room_sabine: [f32; 8],
    pub room_eyring: [f32; 8],
    pub mean_free_path: f32,
    pub escape: f32,
    pub updates: u32,
    pub triangles: u32,
}

type DebugFn = unsafe extern "C" fn(*mut sys::sg_game, u32, *mut AcousticsDebug) -> i32;

#[cfg(unix)]
fn lookup() -> Option<DebugFn> {
    unsafe extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    #[cfg(target_os = "macos")]
    let default = -2isize as *mut c_void; // RTLD_DEFAULT
    #[cfg(not(target_os = "macos"))]
    let default = std::ptr::null_mut(); // RTLD_DEFAULT
    let f = unsafe { dlsym(default, c"sg_audio_acoustics_debug".as_ptr()) };
    if f.is_null() { None } else { Some(unsafe { std::mem::transmute::<*mut c_void, DebugFn>(f) }) }
}

#[cfg(not(unix))]
fn lookup() -> Option<DebugFn> {
    None
}

impl Game {
    /// Whether the runtime has the acoustics debug call at all.
    pub fn acoustics_debug_available() -> bool {
        static F: std::sync::OnceLock<Option<DebugFn>> = std::sync::OnceLock::new();
        F.get_or_init(lookup).is_some()
    }

    /// The last simulated state of acoustic source `index` (0..63; 64 = the listener's room), or None (no such source, nothing simulated yet,
    /// acoustics off, or a runtime without the call). A copy of CPU-side data: it never waits on the GPU.
    pub fn acoustics_debug(&self, index: u32) -> Option<Box<AcousticsDebug>> {
        static F: std::sync::OnceLock<Option<DebugFn>> = std::sync::OnceLock::new();
        let f = (*F.get_or_init(lookup))?;
        let mut out: Box<AcousticsDebug> = Box::new(unsafe { std::mem::zeroed() });
        out.size = std::mem::size_of::<AcousticsDebug>() as u32;
        let r = unsafe { f(self.raw, index, &mut *out) };
        (r == 0 && out.valid != 0).then_some(out)
    }
}
