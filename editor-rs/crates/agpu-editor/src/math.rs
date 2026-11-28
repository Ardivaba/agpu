//! The little vector, quaternion and matrix maths the scene view needs. World space as the runtime's: metres, +Y up,
//! right-handed, cameras look down -Z. Quaternions are x, y, z, w; matrices are column-major `[f32; 16]`.
pub type V3 = [f32; 3];
pub type Quat = [f32; 4];
pub type M4 = [f32; 16];

pub const X: V3 = [1.0, 0.0, 0.0];
pub const Y: V3 = [0.0, 1.0, 0.0];
pub const Z: V3 = [0.0, 0.0, 1.0];
pub const AXES: [V3; 3] = [X, Y, Z];
pub const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];

pub fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn mul(a: V3, s: f32) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
pub fn dot(a: V3, b: V3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
pub fn length(a: V3) -> f32 {
    dot(a, a).sqrt()
}
pub fn normalize(a: V3) -> V3 {
    let l = length(a);
    if l > 1e-12 { mul(a, 1.0 / l) } else { [0.0, 0.0, 0.0] }
}
/// `a + b * s`
pub fn mad(a: V3, b: V3, s: f32) -> V3 {
    add(a, mul(b, s))
}
/// Some unit vector at right angles to `a`.
pub fn perpendicular(a: V3) -> V3 {
    normalize(cross(a, if a[1].abs() < 0.9 { Y } else { X }))
}

pub fn quat_mul(a: Quat, b: Quat) -> Quat {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}
pub fn quat_axis_angle(axis: V3, radians: f32) -> Quat {
    let a = normalize(axis);
    let (s, c) = (radians * 0.5).sin_cos();
    [a[0] * s, a[1] * s, a[2] * s, c]
}
pub fn quat_normalize(q: Quat) -> Quat {
    let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if l > 1e-12 { [q[0] / l, q[1] / l, q[2] / l, q[3] / l] } else { IDENTITY }
}
pub fn rotate(q: Quat, v: V3) -> V3 {
    let u = [q[0], q[1], q[2]];
    let t = mul(cross(u, v), 2.0);
    add(add(v, mul(t, q[3])), cross(u, t))
}

/// World -> eye for a camera at `eye` with these unit axes (it looks along `forward`).
pub fn view_matrix(eye: V3, right: V3, up: V3, forward: V3) -> M4 {
    let b = mul(forward, -1.0);
    [right[0], up[0], b[0], 0.0, right[1], up[1], b[1], 0.0, right[2], up[2], b[2], 0.0, -dot(right, eye), -dot(up, eye), -dot(b, eye), 1.0]
}

/// Eye -> clip, y up, depth 0 (near) to 1 (far): the conventional form the runtime detects from m[10] < 0.
pub fn perspective(fov_y: f32, aspect: f32, near: f32, far: f32) -> M4 {
    let f = 1.0 / (fov_y * 0.5).tan();
    let mut m = [0.0; 16];
    m[0] = f / aspect;
    m[5] = f;
    m[10] = far / (near - far);
    m[11] = -1.0;
    m[14] = near * far / (near - far);
    m
}

pub fn transform_point(m: &M4, p: V3) -> [f32; 4] {
    [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
        m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15],
    ]
}

/// A ray: origin and unit direction.
#[derive(Clone, Copy, Debug)]
pub struct Ray {
    pub origin: V3,
    pub dir: V3,
}

impl Ray {
    /// The parameter along the line `p + t * axis` (unit axis) of its point nearest to this ray.
    pub fn closest_on_line(&self, p: V3, axis: V3) -> Option<f32> {
        let w = sub(p, self.origin);
        let b = dot(axis, self.dir);
        let denom = 1.0 - b * b;
        if denom.abs() < 1e-5 {
            return None;
        }
        Some((b * dot(self.dir, w) - dot(axis, w)) / denom)
    }

    /// Where the ray crosses the plane through `p` with this normal (also behind the origin, but not when parallel).
    pub fn hit_plane(&self, p: V3, normal: V3) -> Option<V3> {
        let d = dot(self.dir, normal);
        if d.abs() < 1e-5 {
            return None;
        }
        Some(mad(self.origin, self.dir, dot(sub(p, self.origin), normal) / d))
    }
}

/// Distance from a point to a segment in 2D.
pub fn segment_distance(p: [f32; 2], a: [f32; 2], b: [f32; 2]) -> f32 {
    let (abx, aby) = (b[0] - a[0], b[1] - a[1]);
    let len2 = abx * abx + aby * aby;
    let t = if len2 > 1e-9 { (((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2).clamp(0.0, 1.0) } else { 0.0 };
    let (dx, dy) = (p[0] - a[0] - abx * t, p[1] - a[1] - aby * t);
    (dx * dx + dy * dy).sqrt()
}

/// RGBA8 as the runtime wants it (r in the low byte) from 0xRRGGBB and an alpha.
pub fn rgba(rgb: u32, alpha: u8) -> u32 {
    ((rgb >> 16) & 0xff) | (rgb & 0xff00) | ((rgb & 0xff) << 16) | ((alpha as u32) << 24)
}
