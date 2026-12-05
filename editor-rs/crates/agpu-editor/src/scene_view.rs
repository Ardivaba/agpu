//! The Scene view: the game's scene from the editor's own camera, with selection, gizmos and the drawings that make
//! a scene legible (selection boxes, the grid, world axes, the game's camera, the sun, colliders).
//!
//! Two panels show the game. **Game** (`editor/viewport`) is the game as the player sees it: `sg_game_render` into
//! its surface, its input goes to the game. **Scene** (`editor/scene`) is `sg_game_render_view` into a surface of its
//! own with the editor camera and the overlay: it never steps the simulation, so it works the same while the game
//! runs, is paused or stopped. Only panels that are on screen are rendered. When the Game panel is hidden the
//! simulation still needs `sg_game_render` to run its ticks, so it renders into a small offscreen view.
//!
//! Everything a pointer can do here is also a command (`scene.*`, `gizmo.*`: [`Shell::scene_command`]) and a script
//! action ([`Shell::scene_script`]) that goes through the same event queue the real events use.
use crate::camera::EditorCamera;
use crate::ext::{CommandInfo, ViewKey};
use crate::gizmo::{Delta, Drag, Draw, Frame, Handle, Mode, Pose, Snap, Space};
use crate::math::*;
use crate::native_input::{self, Kind, Mods, Panel, Synthetic, ViewEvent};
use crate::shell::{ACCENT, DIM, LINE, PANEL, RAISED, Shell, TEXT};
use crate::state::TransformEdit;
use gpui::{AnyElement, Context, SharedString, Window, div, prelude::*, px, rgb, rgba as gpui_rgba};
#[cfg(target_os = "macos")]
use gpui::NativeView;
#[cfg(target_os = "macos")]
use objc2::rc::Retained;
#[cfg(target_os = "macos")]
use objc2::runtime::AnyObject;
#[cfg(target_os = "macos")]
use objc2::msg_send;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
#[cfg(target_os = "macos")]
use std::ffi::c_void;
use std::cell::Cell;
#[cfg(target_os = "macos")]
use std::ptr::NonNull;
use std::rc::Rc;
use std::time::Instant;

#[cfg(windows)]
pub use crate::surface_win::{Surface, overlay_marker, overlay_marker_passive};

/// Marks an overlay of GPUI's (a menu, the palette, a question) so the viewports leave it visible and let it have
/// the keyboard. Windows only: on macOS GPUI composites native views beneath its later elements by itself.
#[cfg(not(windows))]
pub fn overlay_marker() -> AnyElement {
    div().into_any_element()
}

/// The same for an overlay that only shows something (a caption).
#[cfg(not(windows))]
pub fn overlay_marker_passive() -> AnyElement {
    div().into_any_element()
}

const EDITOR: &str = "editor";
const SELECTED: u32 = 0xff9f0a;

/// A native surface the runtime presents into: an NSView (events into the queue) hosting a CAMetalLayer.
#[cfg(target_os = "macos")]
pub struct Surface {
    pub ns_view: Retained<AnyObject>,
    pub layer: Retained<AnyObject>,
    pub element: NativeView,
}

#[cfg(target_os = "macos")]
impl Surface {
    /// Main thread; the view is new and in no hierarchy until GPUI attaches it.
    pub fn new(panel: Panel, window: &mut Window, cx: &mut gpui::App) -> Surface {
        // SAFETY: plain AppKit / QuartzCore calls on the main thread
        let (ns_view, layer) = unsafe {
            // a CAMetalLayer the recorder can read back what the engine presented (recorder.m: AgpuCaptureLayer)
            let layer: Retained<AnyObject> = crate::recorder::capture_layer();
            let _: () = msg_send![&*layer, setOpaque: true];
            let ns_view = native_input::new_view(panel);
            // a layer-hosting view: the layer is set before wantsLayer, and AppKit sizes it with the view
            let _: () = msg_send![&*ns_view, setLayer: &*layer];
            let _: () = msg_send![&*ns_view, setWantsLayer: true];
            if matches!(panel, Panel::Game) {
                crate::recorder::set_game_layer(Retained::as_ptr(&layer) as *mut c_void);
            }
            (ns_view, layer)
        };
        let element = unsafe { NativeView::new(NonNull::from(&*ns_view).cast(), window, cx) }.expect("GPUI composites native views on macOS");
        element.set_background(rgb(0x101216), cx);
        Surface { ns_view, layer, element }
    }

    pub fn layer_ptr(&self) -> *mut c_void {
        Retained::as_ptr(&self.layer) as *mut c_void
    }

    /// The view's size in points.
    pub fn size(&self) -> (f32, f32) {
        native_input::view_size(&self.ns_view)
    }

    /// Rounds the layer's corners (points; 0 = square): the device preview's screen.
    pub fn set_corner_radius(&self, radius: f32) {
        unsafe {
            let _: () = msg_send![&*self.layer, setCornerRadius: radius as f64];
            let _: () = msg_send![&*self.layer, setMasksToBounds: radius > 0.0];
        }
    }

    /// Makes the layer's drawable this many pixels.
    pub fn set_drawable(&self, w: u32, h: u32, scale: f32) {
        unsafe {
            let _: () = msg_send![&*self.layer, setContentsScale: scale as f64];
            let _: () = msg_send![&*self.layer, setDrawableSize: native_input::NSSize { width: w as f64, height: h as f64 }];
        }
    }
}

#[cfg(target_os = "macos")]
impl Drop for Surface {
    fn drop(&mut self) {
        native_input::release();
        native_input::forget_view(&self.ns_view);
    }
}

/// What the Scene view knows of one entity of the document.
struct Entity {
    id: u64,
    name: String,
    has_mesh: bool,
    /// The mesh's half extents in its own space, and the middle of its box there (the engine's
    /// sg_game_get_entity_bounds once it answers; a primitive's size, or a 1 m box, until then).
    half: V3,
    center: V3,
    body: Option<Value>,
    /// Where the document has it.
    pose: Pose,
}

/// What the left button is doing since it went down.
#[derive(Clone, Copy, Debug)]
enum Press {
    /// Not moved yet: a click on release.
    Click { at: [f32; 2] },
    /// A rectangle is being dragged.
    Rect { from: [f32; 2] },
    Orbit { pivot: V3 },
    Gizmo,
}

/// One step of a script's pointer or key gesture; one runs per frame.
struct Scripted {
    panel: Panel,
    what: ScriptedKind,
    at: [f32; 2],
    mods: Mods,
}
enum ScriptedKind {
    Down(u8),
    Up(u8),
    Move(Option<u8>),
    Wheel(f32),
    Key(String, bool),
    /// A frame without an event.
    Wait,
}

#[derive(Default)]
struct Counters {
    events: u32,
    picks: u32,
    rect_selects: u32,
    drags: u32,
    pose_ms: Vec<f64>,
    pose_answers: u32,
    render_ms: Vec<f64>,
    overlay_vertices: usize,
}

pub struct SceneView {
    /// The device the views are made on (the game's own).
    context: agpu::Context,
    pub surface: Option<Surface>,
    /// The surface's element as of its last paint, in the window (for a drop from another panel).
    pub bounds: Rc<Cell<gpui::Bounds<gpui::Pixels>>>,
    view: Option<agpu::View>,
    /// Where `sg_game_render` goes while the Game panel is hidden (the simulation only advances in that call).
    sim: Option<agpu::View>,
    pub camera: EditorCamera,
    pub mode: Mode,
    pub space: Space,
    pub snapping: bool,
    /// No gizmo (`gizmo.mode none`, Q): clicks only select; for a clean view of the scene or of a skeleton.
    pub gizmo_hidden: bool,
    /// The acoustics debug drawing is wanted (`scene.acoustics`, the "Acoustics" chip); acoustics.rs reads it and
    /// pushes its lines and labels into `extra_lines` / `extra_labels`.
    pub show_acoustics: bool,
    pub snap: Snap,
    /// The game has no scene module (shader passes only): nothing to draw here.
    pub no_scene: bool,
    /// The panels painted in the frame before this one.
    pub scene_shown: bool,
    pub game_shown: bool,
    /// The panel the pointer last pressed in, or the one `scene.mode` chose.
    pub front: Panel,
    /// Drawings other panels want in the Scene view this frame (a skeleton, IK targets): world-space segments
    /// (from, to, colour 0xRRGGBBAA, width in points) and labels (world position, text, colour 0xRRGGBBAA), drawn on
    /// top of the scene after the Scene view's own drawings, then cleared. Fill them every frame, any time before
    /// `Shell::step` (filled later, they show a frame late). Nothing is drawn while the Scene panel is hidden.
    pub extra_lines: Vec<([f32; 3], [f32; 3], u32, f32)>,
    pub extra_labels: Vec<([f32; 3], String, u32)>,

    document_revision: Option<u64>,
    /// Frames drawn, and how many of the next ones read the poses back whatever the schedule says.
    frame: u64,
    poses_due: u32,
    selection_revision: u64,
    /// The ids of the pose request that is out (empty: none).
    pose_request: Vec<u32>,
    entities: Vec<Entity>,
    /// id -> its place in `entities`; and the places of the entities that have no mesh (they get a marker).
    index: HashMap<u64, usize>,
    markers: Vec<usize>,
    /// The overlay's scratch list of (distance, entity) for the nearest markers, kept between frames (no allocation
    /// per frame).
    nearest: Vec<(f32, usize)>,
    /// When to ask the engine for the meshes' boxes again (after a document read; again while some mesh has not
    /// loaded yet), and how often that was tried.
    bounds_due: Option<u64>,
    bounds_tries: u32,
    /// A new size of the panel waits here until it has held for a few frames (a divider being dragged would
    /// otherwise rebuild the swapchain every frame).
    pending_size: Option<((u32, u32), u32)>,
    scene_camera: Option<(V3, V3, f32)>,
    sun: Option<V3>,
    poses: HashMap<u64, Pose>,
    game_camera: Option<agpu::RenderCamera>,

    mouse: [f32; 2],
    buttons: [bool; 3],
    keys: HashSet<u32>,
    press: Option<Press>,
    hover: Option<Handle>,
    drag: Option<(Drag, Vec<(u64, Pose)>)>,
    /// A click whose pick is on its way: add to the selection (shift) or replace it.
    pending_pick: Option<bool>,
    /// The surface under a point of the view (points): asked for where an asset is being dragged over the view, or by a
    /// script (`surface:X,Y`, which prints the answer); the request that is out; the last answer (where it was asked,
    /// the point on the surface in native metres or `None` over nothing, the frame it came in).
    probe_wish: Option<([f32; 2], bool)>,
    probe_out: Option<([f32; 2], bool)>,
    /// Pixels per point of the Scene view's last frame.
    last_scale: f32,
    surface_hit: Option<([f32; 2], Option<V3>, u64, u32)>,
    /// The rectangle being dragged, in the view's points.
    pub rect: Option<[f32; 4]>,
    game_mouse: [f32; 2],
    game_buttons: [bool; 3],
    /// The engine has the Game view's pointer lock on (native_input::locked() is the pointer's side).
    game_lock: bool,
    /// A modal game UI took the lock away: it is taken back when the UI is gone.
    relock_after_modal: bool,
    /// Moves forwarded as deltas during the current lock (the check's report).
    lock_deltas: u32,
    scripted: VecDeque<Scripted>,
    counters: Counters,
}

fn v3(value: &Value) -> Option<V3> {
    let a = value.as_array()?;
    Some([a.first()?.as_f64()? as f32, a.get(1)?.as_f64()? as f32, a.get(2)?.as_f64()? as f32])
}

impl SceneView {
    pub fn new(context: &agpu::Context, surface: Option<Surface>) -> SceneView {
        SceneView {
            context: context.clone(),
            surface,
            bounds: Rc::default(),
            view: None,
            sim: None,
            camera: EditorCamera::default(),
            mode: Mode::Translate,
            space: Space::World,
            snapping: false,
            gizmo_hidden: false,
            show_acoustics: false,
            snap: Snap { translate: 0.25, angle: 15f32.to_radians(), scale: 0.1 },
            no_scene: false,
            scene_shown: false,
            game_shown: false,
            front: Panel::Scene,
            extra_lines: Vec::new(),
            extra_labels: Vec::new(),
            document_revision: None,
            frame: 0,
            poses_due: 0,
            selection_revision: 0,
            pose_request: Vec::new(),
            entities: Vec::new(),
            index: HashMap::new(),
            markers: Vec::new(),
            nearest: Vec::new(),
            bounds_due: None,
            bounds_tries: 0,
            pending_size: None,
            scene_camera: None,
            sun: None,
            poses: HashMap::new(),
            game_camera: None,
            mouse: [0.0; 2],
            buttons: [false; 3],
            keys: HashSet::new(),
            press: None,
            hover: None,
            drag: None,
            pending_pick: None,
            probe_wish: None,
            probe_out: None,
            last_scale: 1.0,
            surface_hit: None,
            rect: None,
            game_mouse: [0.0; 2],
            game_buttons: [false; 3],
            game_lock: false,
            relock_after_modal: false,
            lock_deltas: 0,
            scripted: VecDeque::new(),
            counters: Counters::default(),
        }
    }

    /// Before the game is dropped (a project switch, a reload from scratch): what the runtime keeps for the Scene
    /// view's surface is freed and everything known about the old scene is forgotten. The surface itself stays.
    pub fn game_closing(&mut self, game: &mut agpu::Game) {
        if self.game_lock {
            game.set_pointer_lock(false);
            self.game_lock = false;
        }
        if let Some(view) = self.view.as_mut() {
            game.release_view(view);
        }
        native_input::release();
        self.view = None;
        self.sim = None;
        self.document_revision = None;
        self.entities.clear();
        self.poses.clear();
        self.game_camera = None;
        self.scene_camera = None;
        self.sun = None;
        (self.press, self.hover, self.drag, self.pending_pick, self.rect) = (None, None, None, None, None);
        (self.probe_wish, self.probe_out, self.surface_hit) = (None, None, None);
        self.scripted.clear();
    }

    /// After a new game was loaded (on `context`, which may be a new device): the camera starts over.
    pub fn game_opened(&mut self, context: &agpu::Context) {
        self.context = context.clone();
        self.camera = EditorCamera::default();
    }

    /// The view's size in points (a nominal size while it has none).
    fn size(&self) -> (f32, f32) {
        match self.surface.as_ref().map(|s| s.size()) {
            Some((w, h)) if w >= 8.0 && h >= 8.0 => (w, h),
            _ => (800.0, 600.0),
        }
    }

    fn read_document(&mut self, document: &Value) {
        let meshes: HashMap<&str, V3> = document["meshes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| {
                let size = |i: usize| m["size"][i].as_f64().map(|v| v as f32 * 0.5);
                let radius = m["radius"].as_f64().unwrap_or(0.5) as f32;
                let half = match m["primitive"].as_str().unwrap_or("") {
                    "plane" => [size(0).unwrap_or(0.5), 0.004, size(1).unwrap_or(0.5)],
                    "box" => [size(0).unwrap_or(0.5), size(1).unwrap_or(0.5), size(2).unwrap_or(0.5)],
                    "sphere" => [radius; 3],
                    "cylinder" | "capsule" | "cone" => [radius, m["height"].as_f64().unwrap_or(1.0) as f32 * 0.5, radius],
                    _ => [0.5; 3],
                };
                Some((m["name"].as_str()?, half))
            })
            .collect();
        self.entities = document["entities"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let mesh = e["mesh"].as_str();
                Some(Entity {
                    id: e["id"].as_u64()?,
                    name: e["name"].as_str().unwrap_or("(unnamed)").to_string(),
                    has_mesh: mesh.is_some(),
                    half: mesh.and_then(|m| meshes.get(m).copied()).unwrap_or([0.5; 3]),
                    center: [0.0; 3],
                    body: e.get("body").filter(|b| b.is_object()).cloned(),
                    pose: Pose {
                        position: v3(&e["position"]).unwrap_or([0.0; 3]),
                        rotation: e["rotation"].as_array().filter(|a| a.len() == 4).map(|a| [0, 1, 2, 3].map(|i| a[i].as_f64().unwrap_or(0.0) as f32)).unwrap_or(IDENTITY),
                        scale: v3(&e["scale"]).unwrap_or([1.0; 3]),
                    },
                })
            })
            .collect();
        self.index = self.entities.iter().enumerate().map(|(i, e)| (e.id, i)).collect();
        self.bounds_due = Some(self.frame);
        self.bounds_tries = 0;
        self.markers = self.entities.iter().enumerate().filter(|(_, e)| !e.has_mesh).map(|(i, _)| i).collect();
        let camera = &document["camera"];
        self.scene_camera = v3(&camera["position"]).map(|p| (p, v3(&camera["target"]).unwrap_or(mad(p, Z, -1.0)), camera["fov"].as_f64().unwrap_or(60.0) as f32));
        self.sun = v3(&document["environment"]["sun"]["direction"]).map(normalize).filter(|d| length(*d) > 0.5);
    }

    /// A gizmo drag is in progress (it changes transforms every frame, nothing else).
    pub fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    /// Where the GPU last said a selected entity is (the answer of the last non-blocking request).
    pub fn live_pose(&self, id: u64) -> Option<Pose> {
        self.poses.get(&id).copied()
    }

    fn entity(&self, id: u64) -> Option<&Entity> {
        self.index.get(&id).map(|i| &self.entities[*i])
    }

    /// The middle of an entity's mesh box in the world, for a pose of it.
    fn box_center(&self, id: u64, pose: &Pose) -> V3 {
        let c = self.entity(id).map_or([0.0; 3], |e| e.center);
        add(pose.position, rotate(pose.rotation, [c[0] * pose.scale[0], c[1] * pose.scale[1], c[2] * pose.scale[2]]))
    }

    /// The radius of a sphere around an entity's bounds (centred on `box_center`).
    fn radius(&self, id: u64, pose: &Pose) -> f32 {
        let half = self.entity(id).map_or([0.5; 3], |e| e.half);
        length([half[0] * pose.scale[0], half[1] * pose.scale[1], half[2] * pose.scale[2]])
    }

    fn snap(&self) -> Option<Snap> {
        self.snapping.then_some(self.snap)
    }
}

fn frustum(draw: &mut Draw, position: V3, right: V3, up: V3, forward: V3, fov_y: f32, aspect: f32, length_m: f32, color: u32) {
    let t = (fov_y * 0.5).tan();
    let corner = |d: f32, x: f32, y: f32| add(position, add(mul(forward, d), add(mul(right, x * t * aspect * d), mul(up, y * t * d))));
    let (near, far) = (0.25, length_m);
    let signs = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)];
    for i in 0..4 {
        let (a, b) = (signs[i], signs[(i + 1) % 4]);
        draw.line(corner(near, a.0, a.1), corner(near, b.0, b.1), color, 1.5, false);
        draw.line(corner(far, a.0, a.1), corner(far, b.0, b.1), color, 1.5, false);
        draw.line(position, corner(far, a.0, a.1), color, 1.5, false);
    }
    // which way is up
    let top = corner(far, 0.0, 1.0);
    draw.triangle(corner(far, -0.25, 1.0), corner(far, 0.25, 1.0), mad(top, up, t * far * 0.3), color, false);
}

impl Shell {
    fn scene_scale(&self, window: &Window) -> f32 {
        if self.options.points { 1.0 } else { window.scale_factor() }
    }

    /// Live pose if the GPU has one, else the document's.
    fn scene_pose(&self, id: u64) -> Option<Pose> {
        self.scene.poses.get(&id).copied().or_else(|| self.scene.entity(id).map(|e| e.pose))
    }

    /// The selection's transforms as the document has them: what an edit starts from. (In a running game an entity
    /// may be somewhere else at the moment; an edit changes what the scene file says, not the simulation's result.)
    fn selection_document_poses(&self) -> Vec<(u64, Pose)> {
        self.state.selection().into_iter().filter_map(|id| self.state.transform(id).map(|(position, rotation, scale)| (id, Pose { position, rotation, scale }))).collect()
    }

    /// The selection's poses as they are drawn: live where the GPU has one.
    fn selection_poses(&self) -> Vec<(u64, Pose)> {
        self.state.selection().into_iter().filter_map(|id| self.scene_pose(id).map(|p| (id, p))).collect()
    }

    /// The gizmo's place for these poses: their shared pivot, world axes or the first one's own.
    fn gizmo_frame(&self, poses: &[(u64, Pose)]) -> Option<Frame> {
        let first = poses.first()?;
        let origin = mul(poses.iter().fold([0.0; 3], |sum, (_, p)| add(sum, p.position)), 1.0 / poses.len() as f32);
        let axes = match self.scene.space {
            Space::World => AXES,
            Space::Local => [rotate(first.1.rotation, X), rotate(first.1.rotation, Y), rotate(first.1.rotation, Z)],
        };
        Some(Frame::new(origin, axes, &self.scene.camera, self.scene.size().1))
    }

    /// Applies a delta to poses as one undo step (`commit`), or as the preview of a drag in progress.
    fn apply_delta(&mut self, delta: Delta, frame: &Frame, starts: &[(u64, Pose)], commit: bool) {
        let edits: Vec<TransformEdit> = starts
            .iter()
            .map(|(id, start)| {
                let pose = delta.apply(start, frame);
                TransformEdit {
                    entity: *id,
                    position: Some(pose.position),
                    rotation: matches!(delta, Delta::Rotate { .. }).then_some(pose.rotation),
                    scale: matches!(delta, Delta::Scale(_)).then_some(pose.scale),
                }
            })
            .collect();
        let result = if commit { self.state.set_transforms(&edits) } else { self.state.preview_transforms(&edits) };
        if let Err(why) = result {
            self.log(EDITOR, "error", format!("scene view: {why}"));
        }
        // what the gizmo and the boxes are drawn from until the GPU's poses catch up
        for (id, start) in starts {
            self.scene.poses.insert(*id, delta.apply(start, frame));
        }
    }

    fn select_from_view(&mut self, ids: Vec<u64>, additive: bool) {
        let mut selection = if additive { self.state.selection() } else { Vec::new() };
        for id in ids {
            match selection.iter().position(|s| *s == id) {
                // shift-click on a selected entity takes it out
                Some(at) if additive => {
                    selection.remove(at);
                }
                Some(_) => {}
                None => selection.push(id),
            }
        }
        self.state.select(selection);
    }

    fn frame_selection(&mut self, ids: &[u64]) {
        let ids: Vec<u64> = if ids.is_empty() { self.scene.entities.iter().filter(|e| e.has_mesh && e.half[0] < 10.0).map(|e| e.id).collect() } else { ids.to_vec() };
        let poses: Vec<(u64, Pose)> = ids.iter().filter_map(|id| self.scene_pose(*id).map(|p| (*id, p))).collect();
        if poses.is_empty() {
            return;
        }
        let centers: Vec<(u64, V3)> = poses.iter().map(|(id, p)| (*id, self.scene.box_center(*id, p))).collect();
        let center = mul(centers.iter().fold([0.0; 3], |sum, (_, c)| add(sum, *c)), 1.0 / centers.len() as f32);
        let radius = poses.iter().zip(&centers).map(|((id, p), (_, c))| length(sub(*c, center)) + self.scene.radius(*id, p)).fold(0.0, f32::max);
        self.scene.camera.frame(center, radius);
    }

    /// Where a ray through a point of the Scene view (points from its top-left corner) meets the ground plane y = 0,
    /// or a plane at another height; `None` when it looks away from it (or past 2 km).
    pub(crate) fn scene_ground_point(&self, x: f32, y: f32, height: f32) -> Option<V3> {
        let (w, h) = self.scene.size();
        let ray = self.scene.camera.ray(x, y, w, h);
        let hit = ray.hit_plane([0.0, height, 0.0], Y)?;
        (dot(sub(hit, ray.origin), ray.dir) > 0.0 && length(sub(hit, ray.origin)) < 2000.0).then_some(hit)
    }

    /// The same for a point of the window (a GPUI mouse position): `None` outside the Scene view.
    pub(crate) fn scene_ground_point_in_window(&self, at: gpui::Point<gpui::Pixels>, height: f32) -> Option<V3> {
        let bounds = self.scene.bounds.get();
        if !self.scene.scene_shown || !bounds.contains(&at) {
            return None;
        }
        self.scene_ground_point(f32::from(at.x - bounds.origin.x), f32::from(at.y - bounds.origin.y), height)
    }

    /// For a drop from another panel (the asset browser): the surface under a point of the window (what the Scene view
    /// draws there: a floor, a crate, terrain), else the ground plane y = 0; `None` outside the Scene view or when the
    /// ray misses both. The surface comes from the pick requests made while the asset was dragged over the view.
    pub(crate) fn viewport_ground_point(&mut self, at: gpui::Point<gpui::Pixels>) -> Option<[f32; 3]> {
        let bounds = self.scene.bounds.get();
        let local = [f32::from(at.x - bounds.origin.x), f32::from(at.y - bounds.origin.y)];
        if let Some((asked, Some(position), frame, _)) = self.scene.surface_hit {
            if bounds.contains(&at) && (asked[0] - local[0]).abs().max((asked[1] - local[1]).abs()) < 8.0 && frame + 30 >= self.scene.frame {
                return Some(position);
            }
        }
        self.scene_ground_point_in_window(at, 0.0)
    }

    /// The entity drawn under a point of the window in the Scene view (a drop of a component or material on it);
    /// `None` outside the view or over nothing. The answer of the pick requests made while an asset is dragged over the
    /// view when one is fresh and close, else one blocking pick (a drop is a single event).
    pub(crate) fn scene_entity_at(&mut self, at: gpui::Point<gpui::Pixels>) -> Option<u64> {
        let bounds = self.scene.bounds.get();
        if !bounds.contains(&at) {
            return None;
        }
        let local = [f32::from(at.x - bounds.origin.x), f32::from(at.y - bounds.origin.y)];
        if let Some((asked, _, frame, entity)) = self.scene.surface_hit {
            if (asked[0] - local[0]).abs().max((asked[1] - local[1]).abs()) < 4.0 && frame + 30 >= self.scene.frame {
                return (entity != 0).then_some(entity as u64);
            }
        }
        let scale = self.scene.last_scale;
        let view = self.scene.view.as_ref()?;
        let (vw, vh) = view.size();
        let (x, y) = ((local[0] * scale) as u32, (local[1] * scale) as u32);
        if x >= vw || y >= vh {
            return None;
        }
        // (a probe or click request that is out is answered by this blocking pick: forget it)
        (self.scene.probe_out, self.scene.pending_pick) = (None, None);
        self.game.pick_view(view, x, y).ok().flatten().map(u64::from)
    }

    /// A point on the ground in front of the editor camera: where something placed without a position goes.
    pub(crate) fn viewport_spawn_point(&self) -> [f32; 3] {
        let (w, h) = self.scene.size();
        match self.scene_ground_point(w * 0.5, h * 0.5, 0.0) {
            Some(hit) if length(sub(hit, self.scene.camera.position)) < 60.0 => hit,
            _ => {
                let ahead = mad(self.scene.camera.position, self.scene.camera.forward(), 6.0);
                [ahead[0], 0.0, ahead[2]]
            }
        }
    }

    // ------------------------------------------------------------------------------------------ input

    /// An event over the Game panel: to the game, as the player's own window would send it.
    fn game_input(&mut self, event: ViewEvent, scale: f32) {
        let height = self.surface.as_ref().map_or(0.0, |s| s.size().1);
        // the device preview: the game's pixels per point of the letterboxed view; the mouse may be a finger there
        let scale = self.game_px_per_point(scale);
        if self.device.on && self.device_game_input(&event, scale) {
            return;
        }
        // a click in the Game view while the game plays captures the pointer, as the player does; that click is not
        // the game's. While captured, moves are raw motion (an endless drag) and the pointer stays where it is.
        if let Kind::Down(_) = event.kind {
            // (a phone has no pointer lock: none in the device preview)
            if self.playing && !self.scene.game_lock && !self.game.ui_modal() && !self.device.on {
                let took = self.surface.as_ref().is_some_and(|surface| native_input::capture_lock(&surface.ns_view));
                if took {
                    self.set_game_lock(true, "a click in the Game view");
                    self.scene.front = Panel::Game;
                    return;
                }
            }
        }
        if self.scene.game_lock {
            match event.kind {
                Kind::Move => {
                    self.game.mouse_delta(event.delta[0] * scale, event.delta[1] * scale);
                    self.scene.lock_deltas += 1;
                }
                Kind::Down(button) | Kind::Up(button) => {
                    let down = matches!(event.kind, Kind::Down(_));
                    self.scene.game_buttons[button.min(2) as usize] = down;
                    self.game.mouse_button([agpu::MouseButton::Left, agpu::MouseButton::Right, agpu::MouseButton::Middle][button.min(2) as usize], down);
                }
                Kind::Wheel(notches) => self.game.mouse_wheel(notches),
                Kind::Key { code, down, .. } => self.route_key(code, down),
            }
            return;
        }
        // full screen: Esc with the pointer free leaves it (the first Esc gave the pointer back)
        if self.full_screen && matches!(event.kind, Kind::Key { code: 27, down: true, .. }) {
            self.set_full_screen(false, false);
            return;
        }
        let s = &mut self.scene;
        if !matches!(event.kind, Kind::Key { .. }) {
            let (dx, dy) = (event.x - s.game_mouse[0], event.y - s.game_mouse[1]);
            s.game_mouse = [event.x, event.y];
            // bottom-left origin, device pixels
            self.game.mouse_move(event.x * scale, (height - event.y) * scale);
            if matches!(event.kind, Kind::Move) && s.game_buttons.iter().any(|b| *b) {
                self.game.mouse_delta(dx * scale, dy * scale);
            }
        }
        match event.kind {
            Kind::Down(button) | Kind::Up(button) => {
                let down = matches!(event.kind, Kind::Down(_));
                s.game_buttons[button.min(2) as usize] = down;
                s.front = Panel::Game;
                self.game.mouse_button([agpu::MouseButton::Left, agpu::MouseButton::Right, agpu::MouseButton::Middle][button.min(2) as usize], down);
            }
            Kind::Wheel(notches) => self.game.mouse_wheel(notches),
            Kind::Key { code, down, .. } => self.route_key(code, down),
            Kind::Move => {}
        }
    }

    /// The engine's side of the Game view's pointer lock (the pointer's side is native_input's).
    fn set_game_lock(&mut self, on: bool, why: &str) {
        if self.scene.game_lock == on {
            return;
        }
        self.scene.game_lock = on;
        self.game.set_pointer_lock(on);
        if on {
            self.scene.lock_deltas = 0;
        } else {
            // buttons and keys held while captured are let go
            self.game.focus_lost();
            self.scene.game_buttons = [false; 3];
        }
        eprintln!("agpu-editor: game pointer lock {} ({why}){}", if on { "on" } else { "off" }, if on { String::new() } else { format!(", {} moves forwarded as deltas", self.scene.lock_deltas) });
        println!("AGPU_POINTER {{\"path\":\"game-lock\",\"locked\":{on},\"why\":{},\"deltas\":{}}}", serde_json::Value::from(why), self.scene.lock_deltas);
    }

    /// Each frame: the Game view's lock follows what gave it back (Esc, Cmd / Ctrl, the app or the window losing the
    /// keyboard, a project close, quit, a panic: native_input), and is given back on pause / stop and while a modal
    /// game UI is up (taken again after it, while the pointer is still over the view).
    fn game_lock_frame(&mut self) {
        if !self.scene.game_lock {
            if self.scene.relock_after_modal {
                if !self.playing {
                    self.scene.relock_after_modal = false;
                } else if !self.game.ui_modal() {
                    self.scene.relock_after_modal = false;
                    if self.surface.as_ref().is_some_and(|surface| native_input::capture_lock(&surface.ns_view)) {
                        self.set_game_lock(true, "the modal game UI closed");
                    }
                }
            }
            return;
        }
        if !native_input::locked() {
            let why = native_input::last_reason();
            self.set_game_lock(false, why);
            return;
        }
        let why = if !self.playing {
            "paused / stopped"
        } else if self.game.ui_modal() {
            self.scene.relock_after_modal = true;
            "a modal game UI"
        } else {
            return;
        };
        native_input::release_because(why);
        self.set_game_lock(false, why);
    }

    /// An event over the Scene panel: the editor camera, the selection, the gizmo.
    fn scene_input(&mut self, event: ViewEvent, scale: f32) {
        let (w, h) = self.scene.size();
        let at = [event.x, event.y];
        match event.kind {
            Kind::Down(button) => {
                self.scene.front = Panel::Scene;
                self.scene.mouse = at;
                self.scene.buttons[button.min(2) as usize] = true;
                if button == 1 {
                    // a right-drag look holds the pointer (a real one in the key window only)
                    if let Some(surface) = self.scene.surface.as_ref() {
                        native_input::capture(&surface.ns_view);
                    }
                }
                if button != 0 {
                    return;
                }
                let poses = self.selection_poses();
                let frame = self.gizmo_frame(&poses);
                let hit = frame.filter(|_| !self.scene.gizmo_hidden).and_then(|f| f.hit(self.scene.mode, &self.scene.camera, at, w, h));
                self.scene.press = Some(if event.mods.alt {
                    let clicked = self.scene.surface_hit.and_then(|(_, p, _, _)| p).filter(|p| length(sub(*p, self.scene.camera.position)) < 500.0);
                    Press::Orbit { pivot: frame.map(|f| f.origin).or(clicked).unwrap_or_else(|| mad(self.scene.camera.position, self.scene.camera.forward(), self.scene.camera.focus)) }
                } else if let (Some(handle), Some(_)) = (hit, frame) {
                    // grabbed where it is drawn; the drag itself works on the document's transforms
                    let starts = self.selection_document_poses();
                    let frame = self.gizmo_frame(&starts).or(frame).unwrap();
                    let ray = self.scene.camera.ray(at[0], at[1], w, h);
                    self.scene.drag = Some((Drag::begin(handle, frame, ray, at, &self.scene.camera, w, h), starts));
                    self.scene.counters.drags += 1;
                    Press::Gizmo
                } else {
                    Press::Click { at }
                });
            }
            Kind::Move => {
                let (dx, dy) = (at[0] - self.scene.mouse[0], at[1] - self.scene.mouse[1]);
                self.scene.mouse = at;
                if self.scene.buttons[1] {
                    // held, the cursor does not move: the event's own delta says how far the hand went
                    let (dx, dy) = if native_input::captured() { (event.delta[0], event.delta[1]) } else { (dx, dy) };
                    self.scene.camera.look(dx, dy);
                } else if self.scene.buttons[2] {
                    self.scene.camera.pan(dx, dy, h);
                }
                match self.scene.press {
                    Some(Press::Orbit { pivot }) => self.scene.camera.orbit(pivot, dx, dy),
                    Some(Press::Click { at: from }) if (at[0] - from[0]).abs() + (at[1] - from[1]).abs() > 4.0 => self.scene.press = Some(Press::Rect { from }),
                    Some(Press::Gizmo) => {
                        let ray = self.scene.camera.ray(at[0], at[1], w, h);
                        let snap = self.scene.snap();
                        if let Some((drag, starts)) = self.scene.drag.as_mut() {
                            drag.update(ray, at, snap);
                            let (delta, frame, starts) = (drag.delta, drag.frame, starts.clone());
                            self.apply_delta(delta, &frame, &starts, false);
                        }
                    }
                    _ => {}
                }
                if let Some(Press::Rect { from }) = self.scene.press {
                    self.scene.rect = Some([from[0].min(at[0]), from[1].min(at[1]), from[0].max(at[0]), from[1].max(at[1])]);
                }
                if self.scene.press.is_none() && !self.scene.buttons.iter().any(|b| *b) {
                    let poses = self.selection_poses();
                    self.scene.hover = self.gizmo_frame(&poses).filter(|_| !self.scene.gizmo_hidden).and_then(|f| f.hit(self.scene.mode, &self.scene.camera, at, w, h));
                }
            }
            Kind::Up(button) => {
                self.scene.buttons[button.min(2) as usize] = false;
                if button == 1 {
                    native_input::release();
                }
                if button != 0 {
                    return;
                }
                match self.scene.press.take() {
                    Some(Press::Click { at }) => self.click_select(at, event.mods.shift, scale),
                    Some(Press::Rect { .. }) => {
                        if let Some(rect) = self.scene.rect.take() {
                            self.rect_select(rect, event.mods.shift, scale);
                        }
                    }
                    Some(Press::Gizmo) => {
                        if let Some((drag, starts)) = self.scene.drag.take() {
                            if drag.delta.is_nothing() {
                                self.state.cancel_transform_preview();
                            } else {
                                self.apply_delta(drag.delta, &drag.frame, &starts, true);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Kind::Wheel(notches) => self.scene.camera.dolly(notches),
            Kind::Key { code, down, repeat } => {
                if down {
                    self.scene.keys.insert(code);
                } else {
                    self.scene.keys.remove(&code);
                }
                // W / E / R are gizmo keys only while the right button is up: held, WASD / QE fly the camera
                if !down || repeat || self.scene.buttons[1] {
                    return;
                }
                match code {
                    87 => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Translate, false),
                    69 => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Rotate, false),
                    82 => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Scale, false),
                    81 => self.scene.gizmo_hidden = true,
                    70 => {
                        let selection = self.state.selection();
                        self.frame_selection(&selection);
                    }
                    27 => {
                        if self.scene.drag.take().is_some() {
                            self.scene.press = None;
                            self.state.cancel_transform_preview();
                        } else if self.scene.rect.take().is_some() {
                            self.scene.press = None;
                        } else {
                            self.state.select(Vec::new());
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    /// A click: the marker of an entity without a mesh if one is under it, else the entity the runtime draws there.
    fn click_select(&mut self, at: [f32; 2], additive: bool, scale: f32) {
        let (w, h) = self.scene.size();
        let marker = self.scene.markers.iter().map(|i| &self.scene.entities[*i]).find(|e| {
            self.scene_pose(e.id).and_then(|p| self.scene.camera.project(p.position, w, h)).is_some_and(|(s, _)| (s[0] - at[0]).abs().max((s[1] - at[1]).abs()) < 12.0)
        });
        if let Some(id) = marker.map(|e| e.id) {
            self.select_from_view(vec![id], additive);
            return;
        }
        let Some(view) = self.scene.view.as_ref() else { return };
        let (vw, vh) = view.size();
        let (x, y) = ((at[0] * scale) as u32, (at[1] * scale) as u32);
        if x < vw && y < vh && self.game.pick_view_async(view, x, y).is_ok() {
            // (a surface probe that was out is answered by this request now)
            self.scene.probe_out = None;
            self.scene.pending_pick = Some(additive);
            self.scene.counters.picks += 1;
        }
    }

    fn rect_select(&mut self, rect: [f32; 4], additive: bool, scale: f32) {
        let (w, h) = self.scene.size();
        let mut ids: Vec<u64> = Vec::new();
        if let Some(view) = self.scene.view.as_ref() {
            let (vw, vh) = view.size();
            let px = |v: f32, max: u32| ((v * scale).max(0.0) as u32).min(max);
            match self.game.pick_rect(view, px(rect[0], vw), px(rect[1], vh), px(rect[2], vw), px(rect[3], vh)) {
                Ok(found) => ids.extend(found.into_iter().map(u64::from)),
                Err(e) => self.log(EDITOR, "warn", format!("box select: {}", e.message)),
            }
        }
        // a floor-sized thing behind everything is rarely what a rectangle is after
        let small: Vec<u64> = ids.iter().copied().filter(|id| self.scene.entity(*id).is_none_or(|e| e.half[0].max(e.half[2]) < 10.0)).collect();
        if !small.is_empty() {
            ids = small;
        }
        for e in self.scene.markers.iter().map(|i| &self.scene.entities[*i]) {
            if let Some((s, _)) = self.scene_pose(e.id).and_then(|p| self.scene.camera.project(p.position, w, h)) {
                if s[0] >= rect[0] && s[0] <= rect[2] && s[1] >= rect[1] && s[1] <= rect[3] {
                    ids.push(e.id);
                }
            }
        }
        self.scene.counters.rect_selects += 1;
        self.select_from_view(ids, additive);
    }

    // ------------------------------------------------------------------------------------------ the frame

    /// The simulation's render while the Game panel is hidden.
    pub(crate) fn render_sim(&mut self) -> agpu::Result<()> {
        if self.scene.sim.is_none() {
            self.scene.sim = Some(agpu::View::offscreen(&self.scene.context, 128, 72)?);
        }
        // (sg_game_simulate: the frame's work without drawing the scene the Game panel would show)
        self.game.simulate(self.scene.sim.as_mut().unwrap())
    }

    /// One frame of the viewports' input and of the Scene view. Called after the game has advanced.
    pub(crate) fn scene_frame(&mut self, window: &mut Window, dt: f64) {
        let before = self.state.revisions();
        let scale = self.scene_scale(window);

        // a script's gesture: one step per frame, through the views' own event methods
        if let Some(step) = self.scene.scripted.pop_front() {
            let view = match step.panel {
                Panel::Scene => self.scene.surface.as_ref().map(|s| s.ns_view.clone()),
                Panel::Game => self.surface.as_ref().map(|s| s.ns_view.clone()),
            };
            if let Some(view) = view {
                let what = match &step.what {
                    ScriptedKind::Down(b) => Some(Synthetic::Down(*b)),
                    ScriptedKind::Up(b) => Some(Synthetic::Up(*b)),
                    ScriptedKind::Move(held) => Some(Synthetic::Move { held: *held }),
                    ScriptedKind::Wheel(n) => Some(Synthetic::Wheel(*n)),
                    ScriptedKind::Key(name, down) => Some(Synthetic::Key { name, down: *down }),
                    ScriptedKind::Wait => None,
                };
                if let Some(what) = what {
                    if !native_input::inject(&view, what, step.at[0], step.at[1], step.mods) {
                        eprintln!("agpu-editor: a scripted event could not be made");
                    }
                }
            }
        }
        // the pointer held for a look comes back as soon as the right button is up, wherever that Up went
        if native_input::captured() && !native_input::locked() && !native_input::right_button_down() {
            native_input::release();
            self.scene.buttons[1] = false;
        }
        self.game_lock_frame();
        // F11: the game fills the whole screen, or leaves it, whatever has the keyboard
        if native_input::f11_pressed() {
            self.set_full_screen(!self.whole_screen, true);
        }
        for event in native_input::drain() {
            self.scene.counters.events += 1;
            // (F11 is the editor's, above: not the game's key)
            if let Kind::Key { code: 122, .. } = event.kind {
                continue;
            }
            match event.panel {
                Panel::Game => self.game_input(event, scale),
                Panel::Scene => self.scene_input(event, scale),
            }
        }

        // a project of shader passes only has no scene to show from another camera
        self.scene.no_scene |= self.project.scenes.is_empty();
        if self.scene.scene_shown && self.scene.surface.is_some() && !self.scene.no_scene {
            self.scene_draw(scale, dt);
        }
        // (not drawn: not kept for a later frame either)
        self.scene.extra_lines.clear();
        self.scene.extra_labels.clear();
        self.scene.scene_shown = false;
        self.publish_own_changes(before);
    }

    /// Before the game renders: the document if it changed, and where the selection is on the GPU right now.
    ///
    /// Only the selection's poses are read from the GPU, without waiting (the blocking `sg_game_get_entity_poses`
    /// drains every frame in flight: 7 ms with 10 skinned characters, 50-80 ms with 1000). Everything that is not
    /// selected is drawn where the document has it.
    ///
    /// The poses are also what the Inspector shows live, so they are asked for while either panel is open.
    pub(crate) fn scene_prepare(&mut self) {
        let scene_on = self.scene.scene_shown && self.scene.surface.is_some() && !self.scene.no_scene;
        let inspector_on = self.playing && self.docks.layout.dock_of(&Shell::inspector_key()).is_some();
        if !scene_on && !inspector_on {
            return;
        }
        let lap = Instant::now();
        let revision = self.state.revisions().0;
        // a gizmo drag changes the document every frame, but only transforms the drag already knows
        if scene_on && self.scene.document_revision != Some(revision) && self.scene.drag.is_none() {
            self.scene.document_revision = Some(revision);
            let document = self.state.document();
            self.scene.read_document(&document);
            // an edit reaches the GPU a frame or two later: look again then
            self.scene.poses_due = 3;
        }
        self.scene.frame += 1;
        if scene_on && self.scene.bounds_due.is_some_and(|due| self.scene.frame >= due) {
            self.scene_bounds();
        }
        let lap = self.perf.lap("scene:document", lap);

        let selection = self.state.selection();
        let selection_revision = self.state.revisions().1;
        if self.scene.selection_revision != selection_revision {
            // a new selection: where it is, at once
            self.scene.selection_revision = selection_revision;
            self.scene.poses_due = self.scene.poses_due.max(1);
        }
        // Where the selection is on the GPU: asked without waiting (sg_game_request_entity_poses), the answer comes a
        // frame or two later. While the game plays a new request goes out as soon as the last one is answered;
        // paused, only after an edit or a new selection.
        if selection.is_empty() && !self.scene.poses.is_empty() {
            self.scene.poses.clear();
        }
        let start = Instant::now();
        if !self.scene.pose_request.is_empty() {
            if let Some(poses) = self.game.poll_entity_poses(self.scene.pose_request.len()) {
                let ids = std::mem::take(&mut self.scene.pose_request);
                // (the values of a drag in progress are ahead of the GPU's; a selection that changed meanwhile
                // has its own request coming)
                if self.scene.drag.is_none() {
                    self.scene.poses.clear();
                    for (id, pose) in ids.iter().zip(poses) {
                        if let (Some(p), true) = (pose, selection.contains(&(*id as u64))) {
                            self.scene.poses.insert(*id as u64, Pose { position: p.position, rotation: p.rotation, scale: p.scale });
                        }
                    }
                }
                self.scene.counters.pose_answers += 1;
            }
        }
        // (after an edit: two frames later, when the edit has reached the GPU)
        let wanted = !selection.is_empty() && (self.playing || self.scene.poses_due == 1);
        self.scene.poses_due = self.scene.poses_due.saturating_sub(1);
        if wanted && self.scene.pose_request.is_empty() {
            let ids: Vec<u32> = selection.iter().take(256).map(|id| *id as u32).collect();
            if self.game.request_entity_poses(&ids) {
                self.scene.pose_request = ids;
            }
        } else if wanted {
            // still out: keep the wish for the frame it is answered in
            self.scene.poses_due = self.scene.poses_due.max(1);
        }
        self.scene.counters.pose_ms.push(start.elapsed().as_secs_f64() * 1000.0);
        if scene_on {
            self.scene.game_camera = self.game.render_camera();
        }
        self.perf.lap("scene:poses+camera", lap);
    }

    /// The meshes' boxes from the engine (glTF and uploaded meshes as well as primitives; CPU only, one call for all).
    /// A mesh that is still loading has none yet: asked again a second later, for at most a minute.
    fn scene_bounds(&mut self) {
        let ids: Vec<u32> = self.scene.entities.iter().filter(|e| e.has_mesh).map(|e| e.id as u32).collect();
        let mut missing = false;
        if let Ok(found) = self.game.entity_bounds(&ids) {
            for (id, bounds) in ids.iter().zip(found) {
                let Some(&index) = self.scene.index.get(&(*id as u64)) else { continue };
                match bounds {
                    Some((min, max)) => {
                        let e = &mut self.scene.entities[index];
                        e.half = mul(sub(max, min), 0.5);
                        e.center = mul(add(max, min), 0.5);
                    }
                    None => missing = true,
                }
            }
        }
        self.scene.bounds_tries += 1;
        self.scene.bounds_due = (missing && self.scene.bounds_tries < 60).then_some(self.scene.frame + 60);
    }

    fn scene_draw(&mut self, scale: f32, dt: f64) {
        // the surface follows the panel
        let (w, h) = self.scene.surface.as_ref().map(|s| s.size()).unwrap_or((0.0, 0.0));
        let (pw, ph) = ((w * scale).round() as u32, (h * scale).round() as u32);
        if pw < 8 || ph < 8 {
            return;
        }
        let mut resize = self.scene.view.as_ref().map(|v| v.size()) != Some((pw, ph));
        if resize && self.scene.view.is_some() {
            // only once the new size has held for a few frames
            let held = match self.scene.pending_size {
                Some((size, frames)) if size == (pw, ph) => frames + 1,
                _ => 0,
            };
            self.scene.pending_size = Some(((pw, ph), held));
            resize = held >= 4;
        }
        if resize {
            self.scene.pending_size = None;
            let surface = self.scene.surface.as_ref().unwrap();
            surface.set_drawable(pw, ph, scale);
            let result = match self.scene.view.as_mut() {
                Some(view) => view.resize(pw, ph),
                // SAFETY: the layer lives as long as the surface, which is dropped after the view (SceneView's Drop)
                None => unsafe { agpu::View::for_surface(&self.scene.context, surface.layer_ptr(), pw, ph) }.and_then(|mut view| {
                    view.set_vsync(false)?;
                    self.scene.view = Some(view);
                    Ok(())
                }),
            };
            if let Err(e) = result {
                eprintln!("agpu-editor: scene view: {e}");
                return;
            }
        }

        self.scene.last_scale = scale;
        let mut lap = Instant::now();
        // fly: WASD / QE while the right button is held
        if self.scene.buttons[1] {
            let key = |code: u32| self.scene.keys.contains(&code) as i32 as f32;
            let axes = [key(68) - key(65), key(69) - key(81), key(87) - key(83)];
            if axes != [0.0; 3] {
                let fast = self.scene.keys.contains(&16);
                self.scene.camera.fly(axes, dt.min(0.1) as f32, fast);
            }
        }

        // a click's answer
        if let (Some(additive), Some(view)) = (self.scene.pending_pick, self.scene.view.as_ref()) {
            if let Some((found, position)) = self.game.pick_view_poll_hit(view) {
                self.scene.pending_pick = None;
                // what was clicked on is where an Alt-orbit turns about until the next click
                self.scene.surface_hit = Some((self.scene.mouse, position, self.scene.frame, found));
                self.select_from_view((found != 0).then_some(found as u64).into_iter().collect(), additive);
            }
        }
        // the surface under a dragged asset (or a script's point): one request at a time, answered two renders later
        if let Some(drag) = self.assets.drag.as_ref().filter(|d| d.active) {
            let bounds = self.scene.bounds.get();
            if bounds.contains(&drag.pos) {
                self.scene.probe_wish = Some(([f32::from(drag.pos.x - bounds.origin.x), f32::from(drag.pos.y - bounds.origin.y)], false));
            }
        }
        if let Some(view) = self.scene.view.as_ref() {
            if let Some((asked, print)) = self.scene.probe_out {
                if let Some((found, position)) = self.game.pick_view_poll_hit(view) {
                    self.scene.probe_out = None;
                    self.scene.surface_hit = Some((asked, position, self.scene.frame, found));
                    if print {
                        println!("AGPU_SURFACE {}", serde_json::json!({ "at": asked, "entity": found, "position": position }));
                    }
                }
            } else if self.scene.pending_pick.is_none() {
                if let Some((at, print)) = self.scene.probe_wish.take() {
                    let (vw, vh) = view.size();
                    let (x, y) = ((at[0] * scale) as u32, (at[1] * scale) as u32);
                    if x < vw && y < vh && self.game.pick_view_async(view, x, y).is_ok() {
                        self.scene.probe_out = Some((at, print));
                    }
                }
            }
        }

        let mut draw = Draw::new(scale);
        self.scene_overlay(&mut draw, w, h, scale);
        self.scene.counters.overlay_vertices = draw.vertex_count();
        let (vertices, batches, labels) = draw.finish();
        lap = self.perf.lap("scene:overlay build", lap);
        let overlay = self.game.set_overlay(&vertices, &batches).and_then(|_| self.game.set_overlay_text(&labels));
        if let Err(e) = overlay {
            eprintln!("agpu-editor: scene overlay: {e}: the Scene view is off for this project");
            self.scene.no_scene = true;
            return;
        }

        self.perf.lap("scene:overlay upload", lap);
        let start = Instant::now();
        let (view16, proj16) = (self.scene.camera.view(), self.scene.camera.projection(w / h));
        let flags = agpu::RENDER_GRID | agpu::RENDER_OVERLAY;
        if let Err(e) = self.game.render_view(self.scene.view.as_mut().unwrap(), &view16, &proj16, flags) {
            eprintln!("agpu-editor: scene view: {e}");
        }
        self.scene.counters.render_ms.push(start.elapsed().as_secs_f64() * 1000.0);
        self.perf.lap("scene:render_view", start);
    }

    /// Everything the Scene view draws over the scene this frame. `w`, `h`: the view in points; labels are in pixels.
    fn scene_overlay(&mut self, draw: &mut Draw, w: f32, h: f32, scale: f32) {
        let camera = self.scene.camera;
        let selection = self.state.selection();
        let label_at = |p: V3, lift: f32| camera.project(p, w, h).map(|(s, _)| [s[0] * scale, (s[1] - lift) * scale]);

        // the game's own camera, and the scene file's when it is somewhere else
        let mut game_eye = None;
        if let Some(c) = &self.scene.game_camera {
            let (right, up, back) = ([c.view[0], c.view[4], c.view[8]], [c.view[1], c.view[5], c.view[9]], [c.view[2], c.view[6], c.view[10]]);
            let aspect = if c.projection[0].abs() > 1e-6 { (c.projection[5] / c.projection[0]).abs() } else { 16.0 / 9.0 };
            let fov = if c.field_of_view > 1.0 { c.field_of_view.to_radians() } else { 2.0 * (1.0 / c.projection[5].abs().max(1e-6)).atan() };
            frustum(draw, c.position, right, up, mul(back, -1.0), fov, aspect, 1.6, rgba(0xffd60a, 230));
            if let Some(at) = label_at(c.position, 14.0) {
                draw.label("Game camera", at, 12.0 * scale, rgba(0xffd60a, 255), true);
            }
            game_eye = Some(c.position);
        }
        if let Some((position, target, fov)) = self.scene.scene_camera {
            if game_eye.is_none_or(|eye| length(sub(eye, position)) > 0.05) {
                let forward = normalize(sub(target, position));
                let right = normalize(cross(forward, Y));
                frustum(draw, position, right, cross(right, forward), forward, fov.to_radians(), 16.0 / 9.0, 1.6, rgba(0xc8ccd4, 200));
                if let Some(at) = label_at(position, 14.0) {
                    draw.label("scene.json camera", at, 12.0 * scale, rgba(0xc8ccd4, 255), true);
                }
            }
        }

        // the sun: a disc up where the light comes from, and the way it shines
        if let Some(direction) = self.sun_anchor() {
            let (at, direction) = direction;
            let color = rgba(0xffc53d, 255);
            let towards = normalize(sub(camera.position, at));
            draw.circle(at, towards, 0.35, color, 2.5, false);
            let (u, v) = (perpendicular(direction), cross(direction, perpendicular(direction)));
            for i in 0..6 {
                let (s, c) = (i as f32 / 6.0 * std::f32::consts::TAU).sin_cos();
                let from = add(at, add(mul(u, c * 0.3), mul(v, s * 0.3)));
                draw.line(from, mad(from, direction, 1.6), color, 1.5, false);
            }
            draw.line(at, mad(at, direction, 2.4), color, 2.5, false);
            draw.cone(mad(at, direction, 2.4), mad(at, direction, 2.9), 0.14, color, false);
            if let Some(p) = label_at(at, 26.0) {
                draw.label("Sun", p, 12.0 * scale, color, true);
            }
        }

        // Entities. Only what helps is drawn, so a scene of thousands costs what a scene of ten does: the selection
        // (box, name, collider; at most 256 boxes and 12 names), and a marker for the nearest 48 entities that have
        // no mesh. Nothing here walks every entity.
        const MAX_BOXES: usize = 256;
        const MAX_NAMES: usize = 12;
        const MAX_MARKERS: usize = 48;
        let mut shown: Vec<(usize, bool)> = selection.iter().take(MAX_BOXES).filter_map(|id| self.scene.index.get(id).map(|i| (*i, true))).collect();
        let mut markers = std::mem::take(&mut self.scene.nearest);
        markers.clear();
        markers.extend(self.scene.markers.iter().filter(|i| !selection.contains(&self.scene.entities[**i].id)).map(|i| (length(sub(self.scene.entities[*i].pose.position, camera.position)), *i)));
        if markers.len() > MAX_MARKERS {
            markers.select_nth_unstable_by(MAX_MARKERS, |a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            markers.truncate(MAX_MARKERS);
        }
        // a marker's name only when it is near the camera or under the pointer
        const NAMED_WITHIN_M: f32 = 25.0;
        let mouse = self.scene.mouse;
        let near: Vec<usize> = markers.iter().filter(|(d, _)| *d < NAMED_WITHIN_M).map(|(_, i)| *i).collect();
        shown.extend(markers.iter().map(|(_, i)| (*i, false)));
        self.scene.nearest = markers;
        let mut names = 0;
        for (index, selected) in shown {
            let entity = &self.scene.entities[index];
            let pose = self.scene.poses.get(&entity.id).copied().unwrap_or(entity.pose);
            let axes = [rotate(pose.rotation, X), rotate(pose.rotation, Y), rotate(pose.rotation, Z)];
            names += selected as usize;
            let named = if selected {
                names <= MAX_NAMES
            } else {
                near.contains(&index) || camera.project(pose.position, w, h).is_some_and(|(s, _)| (s[0] - mouse[0]).abs().max((s[1] - mouse[1]).abs()) < 16.0)
            };
            if let Some(body) = entity.body.as_ref().filter(|_| selected && names <= 32) {
                let green = rgba(0x30d158, 220);
                let center = v3(&body["center"]).unwrap_or([0.0; 3]);
                let at = add(pose.position, add(mul(axes[0], center[0] * pose.scale[0]), add(mul(axes[1], center[1] * pose.scale[1]), mul(axes[2], center[2] * pose.scale[2]))));
                match body["shape"].as_str().unwrap_or("box") {
                    "sphere" | "capsule" => {
                        let r = body["radius"].as_f64().unwrap_or(0.5) as f32 * pose.scale[0];
                        let half = if body["shape"] == "capsule" { (body["height"].as_f64().unwrap_or(2.0) as f32 * 0.5 * pose.scale[1] - r).max(0.0) } else { 0.0 };
                        for end in [-1.0, 1.0] {
                            draw.circle(mad(at, axes[1], end * half), axes[1], r, green, 1.5, false);
                        }
                        for axis in [axes[0], axes[2]] {
                            draw.circle(mad(at, axes[1], half), axis, r, green, 1.5, false);
                            if half > 0.0 {
                                draw.circle(mad(at, axes[1], -half), axis, r, green, 1.5, false);
                                let side = cross(axis, axes[1]);
                                draw.line(add(mad(at, axes[1], half), mul(side, r)), add(mad(at, axes[1], -half), mul(side, r)), green, 1.5, false);
                                draw.line(mad(mad(at, axes[1], half), side, -r), mad(mad(at, axes[1], -half), side, -r), green, 1.5, false);
                            }
                        }
                    }
                    _ => {
                        let size = v3(&body["size"]).map(|s| mul(s, 0.5)).unwrap_or(entity.half);
                        draw.wire_box(at, [mul(axes[0], size[0] * pose.scale[0]), mul(axes[1], size[1] * pose.scale[1]), mul(axes[2], size[2] * pose.scale[2])], green, 1.5, false);
                    }
                }
            }
            let color = if selected { rgba(SELECTED, 255) } else { rgba(0xaab2bd, 220) };
            if !entity.has_mesh {
                // a diamond where an entity without a shape is, with its name
                let depth = dot(sub(pose.position, camera.position), camera.forward()).max(0.1);
                let k = camera.units_per_pixel(depth, h) * 7.0;
                let tips = [mad(pose.position, X, k), mad(pose.position, Z, k), mad(pose.position, X, -k), mad(pose.position, Z, -k)];
                for i in 0..4 {
                    draw.line(tips[i], tips[(i + 1) % 4], color, 2.0, true);
                    draw.line(tips[i], mad(pose.position, Y, k), color, 2.0, true);
                    draw.line(tips[i], mad(pose.position, Y, -k), color, 2.0, true);
                }
                if let Some(at) = label_at(pose.position, 18.0).filter(|_| named) {
                    draw.label(&entity.name, at, 12.0 * scale, color, true);
                }
            } else if selected {
                let half = [mul(axes[0], entity.half[0] * pose.scale[0]), mul(axes[1], entity.half[1] * pose.scale[1]), mul(axes[2], entity.half[2] * pose.scale[2])];
                let c = entity.center;
                let middle = add(pose.position, add(mul(axes[0], c[0] * pose.scale[0]), add(mul(axes[1], c[1] * pose.scale[1]), mul(axes[2], c[2] * pose.scale[2]))));
                draw.wire_box(middle, half, rgba(SELECTED, 255), 2.0, false);
                draw.wire_box(middle, half, rgba(SELECTED, 70), 1.0, true);
                let top = mad(middle, Y, half.iter().map(|a| a[1].abs()).sum::<f32>());
                if let Some(at) = label_at(top, 12.0).filter(|_| named) {
                    draw.label(&entity.name, at, 12.0 * scale, rgba(SELECTED, 255), true);
                }
            }
        }
        if selection.len() > MAX_NAMES {
            draw.label(&format!("{} selected: names for the first {MAX_NAMES}{}", selection.len(), if selection.len() > MAX_BOXES { format!(", boxes for the first {MAX_BOXES}") } else { String::new() }), [12.0 * scale, 16.0 * scale], 12.0 * scale, rgba(SELECTED, 255), false);
        }

        // the gizmo on the selection's pivot
        let poses: Vec<(u64, Pose)> = selection.iter().filter_map(|id| self.scene_pose(*id).map(|p| (*id, p))).collect();
        if let Some(mut frame) = self.gizmo_frame(&poses) {
            let hot = match &self.scene.drag {
                Some((drag, _)) => {
                    // the axes a drag began with stay put while it turns things
                    frame.axes = drag.frame.axes;
                    if let Delta::Rotate { .. } = drag.delta {
                        frame.origin = drag.frame.origin;
                    }
                    Some(drag.handle)
                }
                None => self.scene.hover,
            };
            if !self.scene.gizmo_hidden {
                frame.draw(self.scene.mode, hot, &camera, draw);
            }
            if let Some((drag, _)) = &self.scene.drag {
                let text = match drag.delta {
                    Delta::Translate(d) => format!("{:+.2}  {:+.2}  {:+.2} m", d[0], d[1], d[2]),
                    Delta::Rotate { radians, .. } => format!("{:+.1} deg", radians.to_degrees()),
                    Delta::Scale(f) => format!("x {:.2}  {:.2}  {:.2}", f[0], f[1], f[2]),
                };
                if let Some(at) = label_at(frame.origin, -SIZE_LABEL_DROP) {
                    draw.label(&text, at, 13.0 * scale, rgba(0xffffff, 255), true);
                }
            }
        }

        // what other panels asked for this frame
        let abgr = |c: u32| rgba(c >> 8, (c & 0xff) as u8);
        for (a, b, color, width) in self.scene.extra_lines.drain(..) {
            draw.line(a, b, abgr(color), width.max(1.0), true);
        }
        for (at, text, color) in std::mem::take(&mut self.scene.extra_labels) {
            if let Some(p) = label_at(at, 0.0) {
                draw.label(&text, p, 12.0 * scale, abgr(color), true);
            }
        }

        // the world's axes in the bottom-left corner: true directions, a fixed size
        let corner = camera.ray(62.0, h - 58.0, w, h);
        let center = mad(camera.position, corner.dir, 1.0 / dot(corner.dir, camera.forward()).max(0.1));
        let k = camera.units_per_pixel(1.0, h);
        for (axis, name) in ["X", "Y", "Z"].iter().enumerate() {
            let tip = mad(center, AXES[axis], 34.0 * k);
            let towards = dot(AXES[axis], camera.forward()) <= 0.0;
            draw.line(center, tip, rgba(crate::gizmo::AXIS_COLORS[axis], if towards { 255 } else { 150 }), 3.0, true);
            draw.line(center, mad(center, AXES[axis], -18.0 * k), rgba(crate::gizmo::AXIS_COLORS[axis], 70), 1.5, true);
            if let Some((s, _)) = camera.project(mad(center, AXES[axis], 44.0 * k), w, h) {
                draw.label(name, [s[0] * scale, s[1] * scale], 12.0 * scale, rgba(crate::gizmo::AXIS_COLORS[axis], 255), true);
            }
        }
    }

    /// Where the sun's drawing sits (above the scene's middle, towards the light) and the way the light travels.
    fn sun_anchor(&self) -> Option<(V3, V3)> {
        let direction = self.scene.sun?;
        Some((mad([0.0, 0.5, 0.0], direction, -7.0), direction))
    }

    // ------------------------------------------------------------------------------------------ commands

    pub(crate) fn scene_commands(&self) -> Vec<CommandInfo> {
        let command = |id: &str, title: &str| CommandInfo { id: id.into(), title: title.into() };
        vec![
            command("scene.mode scene", "Scene: Show the Scene view (editor camera, gizmos)"),
            command("scene.mode game", "Scene: Show the Game view (the game's camera, input to the game)"),
            command("scene.frame", "Scene: Frame the selection (F)   [scene.frame ID ...]"),
            command("scene.select", "Scene: Clear the selection (Esc)   [scene.select ID ... | all]"),
            command("scene.move", "Scene: Move the selection   [scene.move X Y Z, metres]"),
            command("scene.rotate", "Scene: Rotate the selection   [scene.rotate X Y Z, degrees]"),
            command("scene.scale", "Scene: Scale the selection   [scene.scale F | X Y Z]"),
            command("scene.camera", "Scene: Place the editor camera   [scene.camera X Y Z  TX TY TZ]"),
            command("gizmo.mode translate", "Gizmo: Move (W)"),
            command("gizmo.mode rotate", "Gizmo: Rotate (E)"),
            command("gizmo.mode scale", "Gizmo: Scale (R)"),
            command("gizmo.mode none", "Gizmo: None, clicks only select (Q)"),
            command("scene.acoustics", "Scene: Acoustics debug drawing on / off   [scene.acoustics on|off]"),
            command("gizmo.space world", "Gizmo: World axes"),
            command("gizmo.space local", "Gizmo: Local axes"),
            command("gizmo.snap on", "Gizmo: Snapping on   [gizmo.snap MOVE_M ANGLE_DEG SCALE]"),
            command("gizmo.snap off", "Gizmo: Snapping off"),
        ]
    }

    /// `scene.*` and `gizmo.*` commands: the name, then its arguments after spaces (or commas, or colons).
    pub(crate) fn scene_command(&mut self, id: &str) -> bool {
        if !id.starts_with("scene.") && !id.starts_with("gizmo.") {
            return false;
        }
        let mut words = id.split(|c: char| c.is_whitespace() || c == ',' || c == ':').filter(|w| !w.is_empty());
        let name = words.next().unwrap_or("");
        let args: Vec<&str> = words.collect();
        let numbers: Vec<f32> = args.iter().filter_map(|a| a.parse().ok()).collect();
        let before = self.state.revisions();
        let usage = |shell: &mut Shell, text: &str| shell.log(EDITOR, "warn", format!("usage: {text}"));
        match name {
            "scene.mode" => {
                let panel = match args.first().copied() {
                    Some("game") => Panel::Game,
                    Some("scene") => Panel::Scene,
                    _ => {
                        if self.scene.front == Panel::Scene {
                            Panel::Game
                        } else {
                            Panel::Scene
                        }
                    }
                };
                self.scene.front = panel;
                let key = ViewKey::new(EDITOR, if panel == Panel::Scene { "scene" } else { "viewport" });
                self.docks.layout.closed.retain(|c| *c != key);
                if !self.docks.layout.contains(&key) {
                    self.place_views();
                }
                if let Some(dock) = self.docks.layout.dock_of(&key).and_then(|d| self.docks.layout.dock_mut(d)) {
                    dock.active = dock.tabs.iter().position(|t| *t == key).unwrap_or(0);
                }
                self.docks.dirty = true;
            }
            "scene.select" => {
                let ids: Vec<u64> = if args.first() == Some(&"all") { self.state.entities()["entities"].as_array().map(|a| a.iter().filter_map(|e| e["id"].as_u64()).collect()).unwrap_or_default() } else { args.iter().filter_map(|a| a.parse().ok()).collect() };
                self.state.select(ids);
            }
            "scene.frame" => {
                let ids: Vec<u64> = if args.is_empty() { self.state.selection() } else { args.iter().filter_map(|a| a.parse().ok()).collect() };
                self.frame_selection(&ids);
            }
            "scene.camera" => match numbers[..] {
                [x, y, z, tx, ty, tz] => {
                    self.scene.camera.position = [x, y, z];
                    self.scene.camera.look_at([tx, ty, tz]);
                }
                [x, y, z] => self.scene.camera.position = [x, y, z],
                _ => usage(self, "scene.camera X Y Z [TX TY TZ]"),
            },
            "scene.move" | "scene.rotate" | "scene.scale" => {
                let poses = self.selection_document_poses();
                let Some(frame) = self.gizmo_frame(&poses) else {
                    self.log(EDITOR, "warn", format!("{name}: nothing is selected"));
                    return true;
                };
                let deltas: Vec<Delta> = match (name, &numbers[..]) {
                    ("scene.move", [x, y, z]) => vec![Delta::Translate(add(mul(frame.axes[0], *x), add(mul(frame.axes[1], *y), mul(frame.axes[2], *z))))],
                    ("scene.rotate", [x, y, z]) => [*x, *y, *z].iter().enumerate().filter(|(_, a)| **a != 0.0).map(|(i, a)| Delta::Rotate { axis: frame.axes[i], radians: a.to_radians() }).collect(),
                    ("scene.scale", [f]) => vec![Delta::Scale([*f; 3])],
                    ("scene.scale", [x, y, z]) => vec![Delta::Scale([*x, *y, *z])],
                    _ => {
                        usage(self, "scene.move X Y Z | scene.rotate X Y Z (degrees) | scene.scale F | scene.scale X Y Z");
                        return true;
                    }
                };
                // several turns in a row are still one step: each applies to the result of the one before
                let mut now = poses.clone();
                for delta in &deltas {
                    now = now.iter().map(|(id, p)| (*id, delta.apply(p, &frame))).collect();
                }
                let rotated = deltas.iter().any(|d| matches!(d, Delta::Rotate { .. }));
                let scaled = deltas.iter().any(|d| matches!(d, Delta::Scale(_)));
                let edits: Vec<TransformEdit> = now.iter().map(|(id, p)| TransformEdit { entity: *id, position: Some(p.position), rotation: rotated.then_some(p.rotation), scale: scaled.then_some(p.scale) }).collect();
                if let Err(why) = self.state.set_transforms(&edits) {
                    self.log(EDITOR, "error", format!("{name}: {why}"));
                }
                for (id, pose) in now {
                    self.scene.poses.insert(id, pose);
                }
            }
            "scene.acoustics" => {
                self.scene.show_acoustics = match args.first().copied() {
                    Some("on") => true,
                    Some("off") => false,
                    _ => !self.scene.show_acoustics,
                };
            }
            "gizmo.mode" => match args.first().copied() {
                Some("translate") | Some("move") => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Translate, false),
                Some("rotate") => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Rotate, false),
                Some("scale") => (self.scene.mode, self.scene.gizmo_hidden) = (Mode::Scale, false),
                Some("none") | Some("select") => self.scene.gizmo_hidden = true,
                _ => usage(self, "gizmo.mode translate|rotate|scale|none"),
            },
            "gizmo.space" => {
                self.scene.space = match args.first().copied() {
                    Some("world") => Space::World,
                    Some("local") => Space::Local,
                    _ => {
                        if self.scene.space == Space::World {
                            Space::Local
                        } else {
                            Space::World
                        }
                    }
                }
            }
            "gizmo.snap" => match (args.first().copied(), &numbers[..]) {
                (Some("on"), _) => self.scene.snapping = true,
                (Some("off"), _) => self.scene.snapping = false,
                (_, [first, rest @ ..]) => {
                    self.scene.snapping = true;
                    self.scene.snap.translate = *first;
                    if let Some(angle) = rest.first() {
                        self.scene.snap.angle = angle.to_radians();
                    }
                    if let Some(factor) = rest.get(1) {
                        self.scene.snap.scale = *factor;
                    }
                }
                _ => self.scene.snapping = !self.scene.snapping,
            },
            // not one of the scene view's (another module's `scene.*` command)
            _ => return false,
        }
        self.publish_own_changes(before);
        true
    }

    // ------------------------------------------------------------------------------------------ script

    /// A test script's viewport actions. PANEL is `scene` or `game`; a coordinate is points from the view's top-left
    /// corner, or a share of the view with `%` (`50%,50%`); MODS is `shift`, `alt`, `shift+alt`.
    ///
    ///   click:PANEL:X,Y[:MODS]                   press and release the left button
    ///   sweep:PANEL:X0,Y0:X1,Y1[:BUTTON[:MODS]]  press, move in steps, release (BUTTON: left, right, middle)
    ///   hover:PANEL:X,Y                          move without a button
    ///   hold:PANEL:BUTTON:down|up:X,Y[:MODS]     a button alone (to hold the right button while keys fly the camera; in
    ///                                            the device preview, alt holds a pinch's two fingers)
    ///   wheel:PANEL:NOTCHES
    ///   key:PANEL:NAME[:down|up|tap]             w, e, r, f, escape, shift, space, left ...
    ///   click-entity:ID[:MODS]                   a click in the Scene view where that entity is
    ///   scene-state                              print the AGPU_SCENE line now
    ///   surface:X,Y                              the surface under that point (pick depth): AGPU_SURFACE {at, entity, position}
    ///   gizmo-drag:HANDLE:DX,DY[:MODS]           grab a gizmo handle (x y z xy yz xz rx ry rz sx sy sz su), drag it
    pub(crate) fn scene_script(&mut self, verb: &str, rest: &str) -> bool {
        let parts: Vec<&str> = rest.split(':').collect();
        let part = |i: usize| parts.get(i).copied().unwrap_or("");
        let panel = |name: &str| if name == "game" { Panel::Game } else { Panel::Scene };
        let size = |shell: &Shell, panel: Panel| match panel {
            Panel::Scene => shell.scene.size(),
            Panel::Game => shell.surface.as_ref().map_or((800.0, 600.0), |s| s.size()),
        };
        let point = |text: &str, (w, h): (f32, f32)| -> [f32; 2] {
            let one = |t: &str, full: f32| match t.trim().strip_suffix('%') {
                Some(share) => share.parse::<f32>().unwrap_or(50.0) / 100.0 * full,
                None => t.trim().parse().unwrap_or(full * 0.5),
            };
            let (x, y) = text.split_once(',').unwrap_or((text, ""));
            [one(x, w), one(y, h)]
        };
        let button = |name: &str| match name {
            "right" => 1u8,
            "middle" => 2,
            _ => 0,
        };
        if verb == "drop" {
            // drop:X,Y:PATH   a file drag into the window, to that point of the Scene view, through GPUI's own events
            let at = point(part(0), self.scene.size());
            let b = self.scene.bounds.get();
            self.drop_test = Some((gpui::point(b.origin.x + px(at[0]), b.origin.y + px(at[1])), rest.split_once(':').map_or("", |r| r.1).into()));
            return true;
        }
        if verb == "drop-window" {
            // drop-window:X,Y:PATH   the same, to a point of the window
            let at = point(part(0), (0.0, 0.0));
            self.drop_test = Some((gpui::point(px(at[0]), px(at[1])), rest.split_once(':').map_or("", |r| r.1).into()));
            return true;
        }
        let mut push = |shell: &mut Shell, panel: Panel, what: ScriptedKind, at: [f32; 2], mods: Mods| shell.scene.scripted.push_back(Scripted { panel, what, at, mods });
        let sweep = |shell: &mut Shell, push: &mut dyn FnMut(&mut Shell, Panel, ScriptedKind, [f32; 2], Mods), panel: Panel, from: [f32; 2], to: [f32; 2], b: u8, mods: Mods| {
            push(shell, panel, ScriptedKind::Move(None), from, mods);
            push(shell, panel, ScriptedKind::Down(b), from, mods);
            const STEPS: usize = 14;
            for i in 1..=STEPS {
                let t = i as f32 / STEPS as f32;
                push(shell, panel, ScriptedKind::Move(Some(b)), [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], mods);
            }
            // held for a moment, so a screenshot can show the drag
            for _ in 0..70 {
                push(shell, panel, ScriptedKind::Wait, to, mods);
            }
            push(shell, panel, ScriptedKind::Up(b), to, mods);
        };
        match verb {
            "click" => {
                let p = panel(part(0));
                let (at, mods) = (point(part(1), size(self, p)), Mods::parse(part(2)));
                push(self, p, ScriptedKind::Move(None), at, mods);
                push(self, p, ScriptedKind::Down(0), at, mods);
                push(self, p, ScriptedKind::Up(0), at, mods);
            }
            "sweep" => {
                let p = panel(part(0));
                let s = size(self, p);
                sweep(self, &mut push, p, point(part(1), s), point(part(2), s), button(part(3)), Mods::parse(part(4)));
            }
            "hover" => {
                let p = panel(part(0));
                let at = point(part(1), size(self, p));
                push(self, p, ScriptedKind::Move(None), at, Mods::default());
            }
            "hold" => {
                let p = panel(part(0));
                let at = point(part(3), size(self, p));
                let what = if part(2) == "up" { ScriptedKind::Up(button(part(1))) } else { ScriptedKind::Down(button(part(1))) };
                push(self, p, what, at, Mods::parse(part(4)));
            }
            "wheel" => {
                let p = panel(part(0));
                let s = size(self, p);
                push(self, p, ScriptedKind::Wheel(part(1).parse().unwrap_or(1.0)), [s.0 * 0.5, s.1 * 0.5], Mods::default());
            }
            "key" => {
                let p = panel(part(0));
                let name = part(1).to_string();
                if part(2) != "up" {
                    push(self, p, ScriptedKind::Key(name.clone(), true), [0.0; 2], Mods::default());
                }
                if part(2) != "down" {
                    push(self, p, ScriptedKind::Key(name, false), [0.0; 2], Mods::default());
                }
            }
            "click-entity" => {
                let (w, h) = self.scene.size();
                let at = part(0).parse().ok().and_then(|id| self.scene_pose(id)).and_then(|p| self.scene.camera.project(p.position, w, h));
                match at {
                    Some((at, _)) => {
                        let mods = Mods::parse(part(1));
                        push(self, Panel::Scene, ScriptedKind::Move(None), at, mods);
                        push(self, Panel::Scene, ScriptedKind::Down(0), at, mods);
                        push(self, Panel::Scene, ScriptedKind::Up(0), at, mods);
                    }
                    None => eprintln!("agpu-editor: click-entity: entity {} is not in view", part(0)),
                }
            }
            "gizmo-drag" => {
                let (w, h) = self.scene.size();
                let poses = self.selection_poses();
                let at = Handle::parse(part(0)).and_then(|handle| {
                    self.scene.mode = handle.mode();
                    let frame = self.gizmo_frame(&poses)?;
                    self.scene.camera.project(frame.handle_point(handle, &self.scene.camera), w, h)
                });
                match at {
                    Some((from, _)) => {
                        let (dx, dy) = part(1).split_once(',').unwrap_or(("0", "0"));
                        let to = [from[0] + dx.trim().parse::<f32>().unwrap_or(0.0), from[1] + dy.trim().parse::<f32>().unwrap_or(0.0)];
                        sweep(self, &mut push, Panel::Scene, from, to, 0, Mods::parse(part(2)));
                    }
                    None => eprintln!("agpu-editor: gizmo-drag: no such handle, or nothing selected"),
                }
            }
            // the surface under a point of the Scene view: prints AGPU_SURFACE {at, entity, position} when it is answered
            "surface" => {
                let at = point(part(0), size(self, Panel::Scene));
                self.scene.probe_wish = Some((at, true));
            }
            // prints the AGPU_SCENE line now (the camera, the selection and its transforms)
            "scene-state" => self.scene_report(),
            // frame timing by section: forget what was measured so far / print it now
            "perf-reset" => self.perf.reset(),
            "perf" => println!("AGPU_PERF {}", self.perf.report()),
            _ => return false,
        }
        true
    }

    /// The numbers of the scene view for a test's log, as one JSON line.
    pub(crate) fn scene_report(&self) {
        let mean = |v: &[f64]| if v.is_empty() { 0.0 } else { v.iter().sum::<f64>() / v.len() as f64 };
        let c = &self.scene.counters;
        let selection = self.state.selection();
        let entities: Vec<Value> = selection
            .iter()
            .map(|id| {
                let live = self.scene.poses.get(id);
                serde_json::json!({ "id": id, "document": self.state.transform(*id).map(|(p, r, s)| serde_json::json!({ "position": p, "rotation": r, "scale": s })), "live": live.map(|p| serde_json::json!({ "position": p.position, "rotation": p.rotation, "scale": p.scale })) })
            })
            .collect();
        println!(
            "AGPU_SCENE {}",
            serde_json::json!({
                "front": format!("{:?}", self.scene.front), "mode": format!("{:?}", self.scene.mode), "space": format!("{:?}", self.scene.space), "snapping": self.scene.snapping,
                "camera": { "position": self.scene.camera.position, "yaw": self.scene.camera.yaw, "pitch": self.scene.camera.pitch, "focus": self.scene.camera.focus },
                "selection": selection, "entities": entities, "game_camera": self.scene.game_camera.map(|c| c.position),
                "events": c.events, "picks": c.picks, "rect_selects": c.rect_selects, "drags": c.drags,
                "scene_frames": c.render_ms.len(), "scene_render_ms": mean(&c.render_ms), "pose_readback_ms": mean(&c.pose_ms), "pose_answers": c.pose_answers, "overlay_vertices": c.overlay_vertices,
            })
        );
    }

    // ------------------------------------------------------------------------------------------ the panels

    fn chip(&self, id: &str, label: &str, on: bool, command: &'static str, cx: &mut Context<Self>) -> gpui::Stateful<gpui::Div> {
        div()
            .id(SharedString::from(id.to_string()))
            .px_2()
            .h(px(22.))
            .flex()
            .items_center()
            .rounded_sm()
            .text_xs()
            .cursor_pointer()
            .when(on, |d| d.bg(rgb(ACCENT)).text_color(rgb(0xffffff)))
            .when(!on, |d| d.bg(rgb(RAISED)).text_color(rgb(TEXT)).hover(|d| d.bg(rgb(0x323843))))
            .child(SharedString::from(label.to_string()))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.run_command(command);
                cx.notify();
            }))
    }

    /// Scene | Game, and in the Scene view the gizmo's mode, space and snapping. `place`: a prefix for element ids.
    pub(crate) fn scene_tools(&mut self, place: &str, with_gizmo: bool, cx: &mut Context<Self>) -> gpui::Div {
        let s = &self.scene;
        let (front, mode, space, snapping, snap, hidden, acoustics) = (s.front, s.mode, s.space, s.snapping, s.snap, s.gizmo_hidden, s.show_acoustics);
        let mut row = div().flex().items_center().gap_1().child(self.chip(&format!("{place}-scene"), "Scene", front == Panel::Scene, "scene.mode scene", cx)).child(self.chip(&format!("{place}-game"), "Game", front == Panel::Game, "scene.mode game", cx));
        if with_gizmo {
            row = row
                .child(div().w(px(1.)).h(px(16.)).mx_1().bg(rgb(LINE)))
                .child(self.chip(&format!("{place}-select"), "Select  Q", hidden, "gizmo.mode none", cx))
                .child(self.chip(&format!("{place}-move"), "Move  W", !hidden && mode == Mode::Translate, "gizmo.mode translate", cx))
                .child(self.chip(&format!("{place}-rotate"), "Rotate  E", !hidden && mode == Mode::Rotate, "gizmo.mode rotate", cx))
                .child(self.chip(&format!("{place}-scale"), "Scale  R", !hidden && mode == Mode::Scale, "gizmo.mode scale", cx))
                .child(self.chip(&format!("{place}-acoustics"), "Acoustics", acoustics, "scene.acoustics", cx))
                .child(div().w(px(1.)).h(px(16.)).mx_1().bg(rgb(LINE)))
                .child(self.chip(&format!("{place}-space"), if space == Space::World { "World" } else { "Local" }, space == Space::Local, "gizmo.space", cx))
                .child(self.chip(&format!("{place}-snap"), &format!("Snap {} m  {:.0} deg", snap.translate, snap.angle.to_degrees()), snapping, "gizmo.snap", cx));
        }
        row
    }

    /// The Scene panel: its header and the scene's surface, with the selection rectangle drawn over it.
    pub(crate) fn render_scene_panel(&mut self, cx: &mut Context<Self>) -> AnyElement {
        self.scene.scene_shown = true;
        let selection = self.state.selection();
        let what = match selection.len() {
            0 => "click selects   drag a rectangle   RMB look + WASD QE fly   MMB pan   Alt+LMB orbit   wheel dolly   F frame".to_string(),
            1 => self.scene.entity(selection[0]).map_or(format!("entity {}", selection[0]), |e| format!("{}  (entity {})", e.name, e.id)),
            n => format!("{n} entities, one pivot"),
        };
        let header = div()
            .flex_none()
            .h(px(30.))
            .px_2()
            .flex()
            .items_center()
            .gap_2()
            .bg(rgb(PANEL))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(self.scene_tools("scene-head", true, cx))
            .child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().text_xs().text_color(rgb(DIM)).child(SharedString::from(what)));
        let mut body = div().flex_1().min_h_0().relative().overflow_hidden();
        body = match &self.scene.surface {
            Some(_) if self.scene.no_scene => body.child(div().p_3().text_sm().text_color(rgb(DIM)).child("This project has no scene (shader passes only): there is nothing to show from the editor's camera. The Game view shows it.")),
            Some(surface) => {
                let bounds = self.scene.bounds.clone();
                body.child(gpui::canvas(move |b, _, _| bounds.set(b), |_, _, _, _| {}).absolute().size_full()).child(surface.element.clone())
            }
            None => body.child(div().p_3().text_sm().text_color(rgb(DIM)).child("The Scene view needs the native viewport (not --mode texture).")),
        };
        if let Some([x0, y0, x1, y1]) = self.scene.rect {
            body = body.child(div().absolute().left(px(x0)).top(px(y0)).w(px(x1 - x0)).h(px(y1 - y0)).border_1().border_color(rgb(SELECTED)).bg(gpui_rgba(0xff9f0a22)));
        }
        div().size_full().flex().flex_col().child(header).child(body).into_any_element()
    }

    /// Files (or a picture from a browser: a folder under `agpu-drops`, vendor/gpui-pre-macos/PATCHED.md) dropped on the
    /// window. The asset browser copies them in; anywhere else the bus topic `scene.drop` `{paths, entity, name, position}`
    /// says on what: the thing under the pointer in the Scene view, the selected one for the other panels.
    pub(crate) fn window_drop(&mut self, paths: &[std::path::PathBuf], at: gpui::Point<gpui::Pixels>) {
        let over = self.docks.view_at(at, &self.views).map(|(view, _)| view.view.clone()).unwrap_or_default();
        if over == "assets" {
            return self.assets_drop(paths.to_vec());
        }
        let in_scene = self.scene.bounds.get().contains(&at);
        let entity = if in_scene { self.scene_entity_at(at) } else { Some(self.state.selection()).filter(|s| s.len() == 1).map(|s| s[0]) };
        let name = entity.and_then(|id| self.scene.entity(id)).map(|e| e.name.clone());
        let position = if in_scene { self.viewport_ground_point(at) } else { None };
        eprintln!("agpu-editor: dropped {} on {over:?}, entity {entity:?}", paths.len());
        self.extensions.publish("scene.drop", json!({ "paths": paths.iter().map(|p| p.to_string_lossy()).collect::<Vec<_>>(), "entity": entity, "name": name, "position": position }));
    }

    /// The Game panel's header (the body is the game's own surface).
    pub(crate) fn game_panel_header(&mut self, cx: &mut Context<Self>) -> AnyElement {
        self.scene.game_shown = true;
        let state = if !self.playing {
            "paused"
        } else if self.device.on {
            if self.device.touch { "the mouse is a finger" } else { "the mouse is a mouse" }
        } else if self.scene.game_lock {
            "mouse captured: Esc to release"
        } else {
            "Click to capture the mouse, Esc to release"
        };
        div()
            .flex_none()
            .h(px(30.))
            .px_2()
            .flex()
            .items_center()
            .gap_2()
            .bg(rgb(PANEL))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(self.scene_tools("game-head", false, cx))
            .child(self.chip("game-head-device", "Device", self.device.on, "device.preview", cx))
            .child(self.chip("game-head-net", "Multiplayer", self.net.on, "net.toggle", cx))
            .child(self.chip("game-head-full", "Full screen", self.full_screen, "editor.fill-window", cx))
            .child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().text_xs().text_color(rgb(DIM)).child(state))
            .into_any_element()
    }
}

/// Below the gizmo's middle, in points.
const SIZE_LABEL_DROP: f32 = 30.0;

impl Drop for SceneView {
    fn drop(&mut self) {
        // the views go before the surface their swapchain presents into
        self.view = None;
        self.sim = None;
    }
}
