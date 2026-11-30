//! The Scene view's own camera: a free-flying camera with look, fly, pan, dolly, orbit and frame.
use crate::math::*;

#[derive(Clone, Copy, Debug)]
pub struct EditorCamera {
    pub position: V3,
    /// Radians; 0 looks down -Z, positive turns left (towards -X).
    pub yaw: f32,
    /// Radians; positive looks up.
    pub pitch: f32,
    /// Vertical field of view, radians.
    pub fov: f32,
    pub near: f32,
    pub far: f32,
    /// How far ahead the thing being looked at is: sets the speed of pan, dolly and fly.
    pub focus: f32,
}

impl Default for EditorCamera {
    fn default() -> Self {
        let mut camera = EditorCamera { position: [7.0, 5.5, 11.0], yaw: 0.0, pitch: 0.0, fov: 55f32.to_radians(), near: 0.05, far: 2000.0, focus: 12.0 };
        camera.look_at([0.0, 1.0, 0.0]);
        camera
    }
}

impl EditorCamera {
    pub fn forward(&self) -> V3 {
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        [-sy * cp, sp, -cy * cp]
    }
    pub fn right(&self) -> V3 {
        let (sy, cy) = self.yaw.sin_cos();
        [cy, 0.0, -sy]
    }
    pub fn up(&self) -> V3 {
        cross(self.right(), self.forward())
    }

    pub fn view(&self) -> M4 {
        view_matrix(self.position, self.right(), self.up(), self.forward())
    }
    pub fn projection(&self, aspect: f32) -> M4 {
        // looking at something kilometres away, the range moves out with it (and the near plane, to keep the depth precise)
        let far = self.far.max(self.focus * 5.0);
        perspective(self.fov, aspect.max(0.01), self.near * (far / self.far), far)
    }

    /// Turns to face a point; the focus distance becomes the distance to it.
    pub fn look_at(&mut self, target: V3) {
        let d = sub(target, self.position);
        let l = length(d);
        if l < 1e-4 {
            return;
        }
        self.yaw = (-d[0]).atan2(-d[2]);
        self.pitch = (d[1] / l).asin();
        self.focus = l;
    }

    /// The ray through a point of the view (any unit, origin top left, the view being `w` by `h`).
    pub fn ray(&self, x: f32, y: f32, w: f32, h: f32) -> Ray {
        let t = (self.fov * 0.5).tan();
        let (nx, ny) = ((2.0 * x / w - 1.0) * t * (w / h), (1.0 - 2.0 * y / h) * t);
        Ray { origin: self.position, dir: normalize(add(self.forward(), add(mul(self.right(), nx), mul(self.up(), ny)))) }
    }

    /// Where a world point is in the view (same unit as `w`, `h`), and its distance along the view direction; `None`
    /// behind the camera.
    pub fn project(&self, p: V3, w: f32, h: f32) -> Option<([f32; 2], f32)> {
        let d = sub(p, self.position);
        let depth = dot(d, self.forward());
        if depth < self.near {
            return None;
        }
        let t = (self.fov * 0.5).tan();
        let (nx, ny) = (dot(d, self.right()) / (depth * t * (w / h)), dot(d, self.up()) / (depth * t));
        Some(([(nx + 1.0) * 0.5 * w, (1.0 - ny) * 0.5 * h], depth))
    }

    /// World units one view unit covers at this distance ahead, for a view `h` units high.
    pub fn units_per_pixel(&self, depth: f32, h: f32) -> f32 {
        2.0 * (self.fov * 0.5).tan() * depth / h.max(1.0)
    }

    /// Right-drag: turn in place.
    pub fn look(&mut self, dx: f32, dy: f32) {
        self.yaw -= dx * 0.0045;
        self.pitch = (self.pitch - dy * 0.0045).clamp(-1.55, 1.55);
    }

    /// Middle-drag: slide sideways and up, the scene following the pointer at the focus distance.
    pub fn pan(&mut self, dx: f32, dy: f32, h: f32) {
        let k = self.units_per_pixel(self.focus, h);
        self.position = add(self.position, add(mul(self.right(), -dx * k), mul(self.up(), dy * k)));
    }

    /// Wheel: towards (positive) or away from what is ahead, a share of the focus distance per notch.
    pub fn dolly(&mut self, notches: f32) {
        let step = self.focus * (1.0 - 0.88f32.powf(notches));
        self.position = mad(self.position, self.forward(), step);
        self.focus = (self.focus - step).max(0.5);
    }

    /// Alt-drag: turn around a pivot, keeping the distance to it; the camera ends up facing the pivot.
    pub fn orbit(&mut self, pivot: V3, dx: f32, dy: f32) {
        let distance = length(sub(self.position, pivot)).max(0.2);
        self.look(dx, dy);
        self.position = mad(pivot, self.forward(), -distance);
        self.focus = distance;
    }

    /// WASD / QE while the right button is held: `axes` = (right, up, forward) each -1..1.
    pub fn fly(&mut self, axes: V3, dt: f32, fast: bool) {
        let speed = (self.focus * 0.9).clamp(2.0, 60.0) * if fast { 4.0 } else { 1.0 } * dt;
        let step = add(add(mul(self.right(), axes[0]), mul(Y, axes[1])), mul(self.forward(), axes[2]));
        self.position = mad(self.position, step, speed);
    }

    /// F: a sphere fills most of the view, seen from the direction the camera already has.
    pub fn frame(&mut self, center: V3, radius: f32) {
        let distance = (radius.max(0.25) / (self.fov * 0.5).sin()) * 1.25;
        self.position = mad(center, self.forward(), -distance);
        self.focus = distance;
    }
}
