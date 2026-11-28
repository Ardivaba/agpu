//! The transform gizmo (translate, rotate, scale) and the overlay it is drawn into.
//!
//! All maths is here, on the CPU: handles are hit-tested in view space, a drag is a ray against the handle's axis or
//! plane, and the result is a [`Delta`] the scene view applies to the poses the selection had when the drag began.
use crate::camera::EditorCamera;
use crate::math::*;
use agpu::{OverlayBatch, OverlayVertex, ScreenLabel};

// ---------------------------------------------------------------------------------------------- the overlay

/// What the scene view draws over the scene in one frame: lines with a width in pixels and triangles, each depth
/// tested or on top, and text labels in view pixels.
#[derive(Default)]
pub struct Draw {
    /// (primitive, flags, line width) -> vertices; batches are drawn in the order they were first used
    groups: Vec<((u32, u32, u32), Vec<OverlayVertex>)>,
    pub labels: Vec<ScreenLabel>,
    /// Device pixels per point: line widths are given in points.
    pub scale: f32,
}

impl Draw {
    pub fn new(scale: f32) -> Draw {
        Draw { scale, ..Default::default() }
    }

    fn group(&mut self, primitive: u32, on_top: bool, width: f32) -> &mut Vec<OverlayVertex> {
        let key = (primitive, if on_top { agpu::OVERLAY_ON_TOP } else { 0 }, (width * 4.0) as u32);
        let index = match self.groups.iter().position(|(k, _)| *k == key) {
            Some(index) => index,
            None => {
                self.groups.push((key, Vec::new()));
                self.groups.len() - 1
            }
        };
        &mut self.groups[index].1
    }

    pub fn line(&mut self, a: V3, b: V3, color: u32, width: f32, on_top: bool) {
        let g = self.group(agpu::OVERLAY_LINES, on_top, width);
        g.push(OverlayVertex { position: a, color });
        g.push(OverlayVertex { position: b, color });
    }

    pub fn triangle(&mut self, a: V3, b: V3, c: V3, color: u32, on_top: bool) {
        let g = self.group(agpu::OVERLAY_TRIANGLES, on_top, 0.0);
        for p in [a, b, c] {
            g.push(OverlayVertex { position: p, color });
        }
    }

    pub fn quad(&mut self, corners: [V3; 4], color: u32, on_top: bool) {
        self.triangle(corners[0], corners[1], corners[2], color, on_top);
        self.triangle(corners[0], corners[2], corners[3], color, on_top);
    }

    /// A circle around `center` in the plane at right angles to `normal`.
    pub fn circle(&mut self, center: V3, normal: V3, radius: f32, color: u32, width: f32, on_top: bool) {
        let u = perpendicular(normal);
        let v = cross(normalize(normal), u);
        let point = |i: usize| {
            let (s, c) = (i as f32 / 40.0 * std::f32::consts::TAU).sin_cos();
            add(center, add(mul(u, c * radius), mul(v, s * radius)))
        };
        for i in 0..40 {
            self.line(point(i), point(i + 1), color, width, on_top);
        }
    }

    /// The twelve edges of a box given by its centre, its three half-axis vectors.
    pub fn wire_box(&mut self, center: V3, half: [V3; 3], color: u32, width: f32, on_top: bool) {
        let corner = |i: usize| {
            let sign = |bit: usize| if i & (1 << bit) != 0 { 1.0 } else { -1.0 };
            add(center, add(mul(half[0], sign(0)), add(mul(half[1], sign(1)), mul(half[2], sign(2)))))
        };
        for (a, b) in [(0, 1), (2, 3), (4, 5), (6, 7), (0, 2), (1, 3), (4, 6), (5, 7), (0, 4), (1, 5), (2, 6), (3, 7)] {
            self.line(corner(a), corner(b), color, width, on_top);
        }
    }

    /// A solid box (twelve triangles).
    pub fn solid_box(&mut self, center: V3, half: [V3; 3], color: u32, on_top: bool) {
        for axis in 0..3 {
            let (u, v) = (half[(axis + 1) % 3], half[(axis + 2) % 3]);
            for side in [-1.0, 1.0] {
                let c = mad(center, half[axis], side);
                self.quad([add(c, add(u, v)), add(c, sub(u, v)), sub(c, add(u, v)), sub(c, sub(u, v))], color, on_top);
            }
        }
    }

    /// A cone from a base circle to a tip.
    pub fn cone(&mut self, base: V3, tip: V3, radius: f32, color: u32, on_top: bool) {
        let axis = normalize(sub(tip, base));
        let u = perpendicular(axis);
        let v = cross(axis, u);
        let point = |i: usize| {
            let (s, c) = (i as f32 / 12.0 * std::f32::consts::TAU).sin_cos();
            add(base, add(mul(u, c * radius), mul(v, s * radius)))
        };
        for i in 0..12 {
            self.triangle(point(i), point(i + 1), tip, color, on_top);
            self.triangle(point(i + 1), point(i), base, color, on_top);
        }
    }

    pub fn label(&mut self, text: &str, at: [f32; 2], size: f32, color: u32, centered: bool) {
        self.labels.push(ScreenLabel { text: text.to_string(), x: at[0], y: at[1], size, color, centered });
    }

    pub fn vertex_count(&self) -> usize {
        self.groups.iter().map(|(_, v)| v.len()).sum()
    }

    /// The vertex list and its batches, depth-tested ones first so that what is on top is drawn last.
    pub fn finish(mut self) -> (Vec<OverlayVertex>, Vec<OverlayBatch>, Vec<ScreenLabel>) {
        self.groups.sort_by_key(|((_, flags, _), _)| *flags);
        let (mut vertices, mut batches) = (Vec::new(), Vec::new());
        for ((primitive, flags, width), group) in std::mem::take(&mut self.groups) {
            batches.push(OverlayBatch {
                size: size_of::<OverlayBatch>() as u32,
                primitive,
                first: vertices.len() as u32,
                count: group.len() as u32,
                flags,
                line_width: (width as f32 / 4.0 * self.scale.max(1.0)).max(1.0),
                depth_bias: 0.01,
                texture: -1,
                sprite_size: 0.0,
            });
            vertices.extend(group);
        }
        (vertices, batches, self.labels)
    }
}

// ---------------------------------------------------------------------------------------------- the gizmo

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Translate,
    Rotate,
    Scale,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Space {
    World,
    Local,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Handle {
    /// Move along axis 0..3.
    Axis(usize),
    /// Move in the plane whose normal is axis 0..3.
    Plane(usize),
    /// Turn around axis 0..3.
    Ring(usize),
    /// Scale along axis 0..3.
    ScaleAxis(usize),
    /// Scale all three.
    Uniform,
}

impl Handle {
    /// x, y, z, xy, yz, xz, rx, ry, rz, sx, sy, sz, su
    pub fn parse(name: &str) -> Option<Handle> {
        let axis = |c: &str| ["x", "y", "z"].iter().position(|a| *a == c);
        Some(match name {
            "x" | "y" | "z" => Handle::Axis(axis(name)?),
            "yz" => Handle::Plane(0),
            "xz" => Handle::Plane(1),
            "xy" => Handle::Plane(2),
            "su" => Handle::Uniform,
            _ if name.len() == 2 && name.starts_with('r') => Handle::Ring(axis(&name[1..])?),
            _ if name.len() == 2 && name.starts_with('s') => Handle::ScaleAxis(axis(&name[1..])?),
            _ => return None,
        })
    }

    pub fn mode(self) -> Mode {
        match self {
            Handle::Axis(_) | Handle::Plane(_) => Mode::Translate,
            Handle::Ring(_) => Mode::Rotate,
            Handle::ScaleAxis(_) | Handle::Uniform => Mode::Scale,
        }
    }
}

/// Where the gizmo is: the pivot, its three unit axes, and the world length of an axis (constant on screen).
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub origin: V3,
    pub axes: [V3; 3],
    pub size: f32,
}

/// The gizmo's size on screen, in view points (the axis length).
pub const SIZE_POINTS: f32 = 92.0;
const PLANE_NEAR: f32 = 0.28;
const PLANE_FAR: f32 = 0.52;
pub const AXIS_COLORS: [u32; 3] = [0xe5484d, 0x46a758, 0x3e63dd];
const HOT: u32 = 0xffd60a;

impl Frame {
    pub fn new(origin: V3, axes: [V3; 3], camera: &EditorCamera, view_height_points: f32) -> Frame {
        let depth = dot(sub(origin, camera.position), camera.forward()).max(camera.near * 2.0);
        Frame { origin, axes, size: camera.units_per_pixel(depth, view_height_points) * SIZE_POINTS }
    }

    fn tip(&self, axis: usize, share: f32) -> V3 {
        mad(self.origin, self.axes[axis], self.size * share)
    }

    fn plane_corners(&self, normal: usize) -> [V3; 4] {
        let (u, v) = (self.axes[(normal + 1) % 3], self.axes[(normal + 2) % 3]);
        let at = |a: f32, b: f32| add(self.origin, add(mul(u, a * self.size), mul(v, b * self.size)));
        [at(PLANE_NEAR, PLANE_NEAR), at(PLANE_FAR, PLANE_NEAR), at(PLANE_FAR, PLANE_FAR), at(PLANE_NEAR, PLANE_FAR)]
    }

    fn ring_point(&self, axis: usize, i: usize, of: usize) -> V3 {
        let (u, v) = (self.axes[(axis + 1) % 3], self.axes[(axis + 2) % 3]);
        let (s, c) = (i as f32 / of as f32 * std::f32::consts::TAU).sin_cos();
        add(self.origin, add(mul(u, c * self.size), mul(v, s * self.size)))
    }

    /// The middle of a handle, in the world: where a script grabs it.
    pub fn handle_point(&self, handle: Handle, camera: &EditorCamera) -> V3 {
        match handle {
            Handle::Axis(a) | Handle::ScaleAxis(a) => self.tip(a, 0.7),
            Handle::Plane(n) => {
                let c = self.plane_corners(n);
                mul(add(add(c[0], c[1]), add(c[2], c[3])), 0.25)
            }
            Handle::Ring(a) => {
                // the point of the ring nearest to the camera
                (0..64).map(|i| self.ring_point(a, i, 64)).min_by(|p, q| length(sub(*p, camera.position)).partial_cmp(&length(sub(*q, camera.position))).unwrap()).unwrap()
            }
            Handle::Uniform => self.origin,
        }
    }

    /// The handle under a point of the view (points, top-left origin; the view is `w` by `h` points).
    pub fn hit(&self, mode: Mode, camera: &EditorCamera, mouse: [f32; 2], w: f32, h: f32) -> Option<Handle> {
        const NEAR: f32 = 9.0;
        let project = |p: V3| camera.project(p, w, h).map(|(s, _)| s);
        let segment = |a: V3, b: V3| match (project(a), project(b)) {
            (Some(a), Some(b)) => segment_distance(mouse, a, b),
            _ => f32::MAX,
        };
        let mut best: Option<(f32, Handle)> = None;
        let mut consider = |distance: f32, handle: Handle| {
            if distance < NEAR && best.is_none_or(|(d, _)| distance < d) {
                best = Some((distance, handle));
            }
        };
        match mode {
            Mode::Translate => {
                for axis in 0..3 {
                    consider(segment(self.tip(axis, 0.12), self.tip(axis, 1.0)), Handle::Axis(axis));
                }
                if best.is_none() {
                    for normal in 0..3 {
                        let corners: Vec<[f32; 2]> = self.plane_corners(normal).iter().filter_map(|c| project(*c)).collect();
                        if corners.len() == 4 && inside_quad(mouse, &corners) {
                            return Some(Handle::Plane(normal));
                        }
                    }
                }
            }
            Mode::Rotate => {
                for axis in 0..3 {
                    for i in 0..64 {
                        let (a, b) = (self.ring_point(axis, i, 64), self.ring_point(axis, i + 1, 64));
                        // the half of the ring that faces the camera
                        if dot(sub(a, self.origin), sub(camera.position, self.origin)) >= -0.05 * self.size * length(sub(camera.position, self.origin)) {
                            consider(segment(a, b), Handle::Ring(axis));
                        }
                    }
                }
            }
            Mode::Scale => {
                if let Some(center) = project(self.origin) {
                    if (mouse[0] - center[0]).abs().max((mouse[1] - center[1]).abs()) < 11.0 {
                        return Some(Handle::Uniform);
                    }
                }
                for axis in 0..3 {
                    consider(segment(self.tip(axis, 0.12), self.tip(axis, 1.0)), Handle::ScaleAxis(axis));
                }
            }
        }
        best.map(|(_, handle)| handle)
    }

    /// Draws the gizmo: `hot` is the handle under the pointer or being dragged.
    pub fn draw(&self, mode: Mode, hot: Option<Handle>, camera: &EditorCamera, draw: &mut Draw) {
        let color = |axis: usize, handle: Handle, alpha: u8| rgba(if hot == Some(handle) { HOT } else { AXIS_COLORS[axis] }, alpha);
        let s = self.size;
        match mode {
            Mode::Translate => {
                for normal in 0..3 {
                    let handle = Handle::Plane(normal);
                    let corners = self.plane_corners(normal);
                    draw.quad(corners, color(normal, handle, if hot == Some(handle) { 170 } else { 80 }), true);
                    for i in 0..4 {
                        draw.line(corners[i], corners[(i + 1) % 4], color(normal, handle, 255), 1.5, true);
                    }
                }
                for axis in 0..3 {
                    let handle = Handle::Axis(axis);
                    let width = if hot == Some(handle) { 4.5 } else { 3.0 };
                    draw.line(self.tip(axis, 0.12), self.tip(axis, 0.82), color(axis, handle, 255), width, true);
                    draw.cone(self.tip(axis, 0.8), self.tip(axis, 1.0), s * 0.055, color(axis, handle, 255), true);
                }
            }
            Mode::Rotate => {
                let towards = normalize(sub(camera.position, self.origin));
                for axis in 0..3 {
                    let handle = Handle::Ring(axis);
                    for i in 0..64 {
                        let (a, b) = (self.ring_point(axis, i, 64), self.ring_point(axis, i + 1, 64));
                        let front = dot(sub(a, self.origin), towards) >= -0.05 * s;
                        let width = if hot == Some(handle) { 4.5 } else { 3.0 };
                        draw.line(a, b, color(axis, handle, if front { 255 } else { 60 }), if front { width } else { 1.5 }, true);
                    }
                }
                draw.circle(self.origin, towards, s * 1.12, rgba(0xffffff, 70), 1.5, true);
            }
            Mode::Scale => {
                for axis in 0..3 {
                    let handle = Handle::ScaleAxis(axis);
                    let width = if hot == Some(handle) { 4.5 } else { 3.0 };
                    draw.line(self.tip(axis, 0.12), self.tip(axis, 0.95), color(axis, handle, 255), width, true);
                    let k = s * 0.05;
                    draw.solid_box(self.tip(axis, 0.95), [mul(self.axes[0], k), mul(self.axes[1], k), mul(self.axes[2], k)], color(axis, handle, 255), true);
                }
                let k = s * 0.07;
                let middle = rgba(if hot == Some(Handle::Uniform) { HOT } else { 0xd0d4da }, 255);
                draw.solid_box(self.origin, [mul(self.axes[0], k), mul(self.axes[1], k), mul(self.axes[2], k)], middle, true);
            }
        }
    }
}

fn inside_quad(p: [f32; 2], corners: &[[f32; 2]]) -> bool {
    let mut sign = 0.0f32;
    for i in 0..corners.len() {
        let (a, b) = (corners[i], corners[(i + 1) % corners.len()]);
        let c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        if c != 0.0 {
            if sign != 0.0 && c.signum() != sign {
                return false;
            }
            sign = c.signum();
        }
    }
    true
}

/// Steps for snapping: metres, radians, and a scale factor.
#[derive(Clone, Copy, Debug)]
pub struct Snap {
    pub translate: f32,
    pub angle: f32,
    pub scale: f32,
}

fn snapped(value: f32, step: Option<f32>) -> f32 {
    match step {
        Some(step) if step > 0.0 => (value / step).round() * step,
        _ => value,
    }
}

/// What a drag has done so far, relative to the poses the selection had when it began.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Delta {
    Translate(V3),
    Rotate { axis: V3, radians: f32 },
    /// Factors along the gizmo's three axes.
    Scale([f32; 3]),
}

/// A pose as the scene keeps it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose {
    pub position: V3,
    pub rotation: Quat,
    pub scale: V3,
}

impl Delta {
    /// The pose `start` becomes: moved, turned around the pivot, or scaled away from it.
    pub fn apply(&self, start: &Pose, frame: &Frame) -> Pose {
        match *self {
            Delta::Translate(d) => Pose { position: add(start.position, d), ..*start },
            Delta::Rotate { axis, radians } => {
                let q = quat_axis_angle(axis, radians);
                Pose { position: add(frame.origin, rotate(q, sub(start.position, frame.origin))), rotation: quat_normalize(quat_mul(q, start.rotation)), scale: start.scale }
            }
            Delta::Scale(f) => {
                let rel = sub(start.position, frame.origin);
                let mut position = frame.origin;
                for i in 0..3 {
                    position = mad(position, frame.axes[i], dot(rel, frame.axes[i]) * f[i]);
                }
                let mut scale = start.scale;
                for k in 0..3 {
                    // how much of each gizmo axis this local axis is made of
                    let local = rotate(start.rotation, AXES[k]);
                    let factor: f32 = (0..3).map(|i| f[i] * dot(local, frame.axes[i]).powi(2)).sum();
                    scale[k] = start.scale[k] * factor;
                }
                Pose { position, rotation: start.rotation, scale }
            }
        }
    }

    pub fn is_nothing(&self) -> bool {
        match *self {
            Delta::Translate(d) => length(d) < 1e-6,
            Delta::Rotate { radians, .. } => radians.abs() < 1e-6,
            Delta::Scale(f) => f.iter().all(|f| (f - 1.0).abs() < 1e-6),
        }
    }
}

/// A handle being dragged.
#[derive(Clone, Copy, Debug)]
pub struct Drag {
    pub handle: Handle,
    /// The gizmo as it was when the drag began.
    pub frame: Frame,
    start_mouse: [f32; 2],
    /// Translate / scale on an axis: the parameter along it. Rotate: the angle in the ring's plane.
    start_value: f32,
    /// Translate in a plane: where the ray met the plane.
    start_point: V3,
    /// Rotate with the ring seen edge-on: the pointer's travel along this view direction turns it.
    tangent: Option<[f32; 2]>,
    pub delta: Delta,
}

impl Drag {
    pub fn begin(handle: Handle, frame: Frame, ray: Ray, mouse: [f32; 2], camera: &EditorCamera, w: f32, h: f32) -> Drag {
        let mut drag = Drag { handle, frame, start_mouse: mouse, start_value: 0.0, start_point: frame.origin, tangent: None, delta: Delta::Translate([0.0; 3]) };
        match handle {
            Handle::Axis(a) | Handle::ScaleAxis(a) => drag.start_value = ray.closest_on_line(frame.origin, frame.axes[a]).unwrap_or(0.0),
            Handle::Plane(n) => drag.start_point = ray.hit_plane(frame.origin, frame.axes[n]).unwrap_or(frame.origin),
            Handle::Ring(a) => {
                let axis = frame.axes[a];
                if dot(ray.dir, axis).abs() < 0.18 {
                    // edge-on: no usable plane hit; follow the ring's tangent on screen at the point nearest the camera
                    let at = frame.handle_point(handle, camera);
                    let along = cross(axis, sub(at, frame.origin));
                    if let (Some((p, _)), Some((q, _))) = (camera.project(at, w, h), camera.project(add(at, mul(normalize(along), frame.size * 0.2)), w, h)) {
                        let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
                        let l = (dx * dx + dy * dy).sqrt().max(1e-3);
                        drag.tangent = Some([dx / l, dy / l]);
                    }
                }
                drag.start_value = drag.ring_angle(ray).unwrap_or(0.0);
            }
            Handle::Uniform => {}
        }
        drag.delta = drag.compute(ray, mouse, None);
        drag
    }

    fn ring_angle(&self, ray: Ray) -> Option<f32> {
        let Handle::Ring(a) = self.handle else { return None };
        let hit = ray.hit_plane(self.frame.origin, self.frame.axes[a])?;
        let rel = sub(hit, self.frame.origin);
        Some(dot(rel, self.frame.axes[(a + 2) % 3]).atan2(dot(rel, self.frame.axes[(a + 1) % 3])))
    }

    fn compute(&self, ray: Ray, mouse: [f32; 2], snap: Option<Snap>) -> Delta {
        let frame = &self.frame;
        match self.handle {
            Handle::Axis(a) => {
                let t = ray.closest_on_line(frame.origin, frame.axes[a]).unwrap_or(self.start_value);
                Delta::Translate(mul(frame.axes[a], snapped(t - self.start_value, snap.map(|s| s.translate))))
            }
            Handle::Plane(n) => {
                let hit = ray.hit_plane(frame.origin, frame.axes[n]).unwrap_or(self.start_point);
                let rel = sub(hit, self.start_point);
                let mut d = [0.0; 3];
                for i in [(n + 1) % 3, (n + 2) % 3] {
                    d = mad(d, frame.axes[i], snapped(dot(rel, frame.axes[i]), snap.map(|s| s.translate)));
                }
                Delta::Translate(d)
            }
            Handle::Ring(a) => {
                let radians = match self.tangent {
                    Some(t) => ((mouse[0] - self.start_mouse[0]) * t[0] + (mouse[1] - self.start_mouse[1]) * t[1]) / SIZE_POINTS,
                    None => {
                        let now = self.ring_angle(ray).unwrap_or(self.start_value);
                        let mut d = now - self.start_value;
                        // the short way round
                        while d > std::f32::consts::PI {
                            d -= std::f32::consts::TAU;
                        }
                        while d < -std::f32::consts::PI {
                            d += std::f32::consts::TAU;
                        }
                        d
                    }
                };
                Delta::Rotate { axis: frame.axes[a], radians: snapped(radians, snap.map(|s| s.angle)) }
            }
            Handle::ScaleAxis(a) => {
                let t = ray.closest_on_line(frame.origin, frame.axes[a]).unwrap_or(self.start_value);
                let mut f = [1.0; 3];
                f[a] = snapped(1.0 + (t - self.start_value) / frame.size, snap.map(|s| s.scale)).max(0.01);
                Delta::Scale(f)
            }
            Handle::Uniform => {
                let pixels = (mouse[0] - self.start_mouse[0]) - (mouse[1] - self.start_mouse[1]);
                Delta::Scale([snapped(1.0 + pixels / SIZE_POINTS, snap.map(|s| s.scale)).max(0.01); 3])
            }
        }
    }

    pub fn update(&mut self, ray: Ray, mouse: [f32; 2], snap: Option<Snap>) {
        self.delta = self.compute(ray, mouse, snap);
    }
}
