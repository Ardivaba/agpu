//! Pictures of things without the GPU: a small glTF / GLB / OBJ reader and a software rasteriser for model
//! thumbnails and the details pane's turntable, a shaded sphere for a material, a waveform for a sound.
//!
//! All of it runs on the thumbnail workers, never on the UI thread, and never touches the running game or its GPU
//! context. The model picture is the editor's own (flat-shaded triangles, the first base colour texture, one light):
//! it shows the shape and the colours, not the engine's lighting.
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;

pub struct Texture {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

pub struct Material {
    /// sRGB, straight alpha
    pub color: [f32; 4],
    pub texture: Option<Arc<Texture>>,
}

#[derive(Default)]
pub struct Mesh {
    pub positions: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub triangles: Vec<[u32; 3]>,
    pub triangle_material: Vec<u16>,
    pub materials: Vec<Material>,
}

/// What a model file holds, read from its header only.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ModelStats {
    pub vertices: u64,
    pub triangles: u64,
    pub meshes: u32,
    pub materials: u32,
    pub textures: u32,
    pub nodes: u32,
    pub animations: u32,
    pub skins: u32,
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The JSON chunk of a .glb, reading only the header and that chunk.
fn glb_json(path: &Path) -> Result<Value, String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut head = [0u8; 20];
    file.read_exact(&mut head).map_err(|e| e.to_string())?;
    if &head[0..4] != b"glTF" {
        return Err("not a GLB file".into());
    }
    let len = u32_at(&head, 12).unwrap_or(0) as usize;
    if &head[16..20] != b"JSON" || len > 256 << 20 {
        return Err("no JSON chunk".into());
    }
    let mut json = vec![0u8; len];
    file.read_exact(&mut json).map_err(|e| e.to_string())?;
    serde_json::from_slice(&json).map_err(|e| e.to_string())
}

fn gltf_stats(j: &Value) -> ModelStats {
    let count = |key: &str| j.get(key).and_then(Value::as_array).map(|a| a.len() as u32).unwrap_or(0);
    let mut s = ModelStats { meshes: count("meshes"), materials: count("materials"), textures: count("textures"), nodes: count("nodes"), animations: count("animations"), skins: count("skins"), ..Default::default() };
    let accessor_count = |i: Option<u64>| i.and_then(|i| j["accessors"].get(i as usize)).and_then(|a| a["count"].as_u64()).unwrap_or(0);
    for mesh in j.get("meshes").and_then(Value::as_array).into_iter().flatten() {
        for p in mesh.get("primitives").and_then(Value::as_array).into_iter().flatten() {
            let vertices = accessor_count(p["attributes"]["POSITION"].as_u64());
            s.vertices += vertices;
            s.triangles += match p.get("indices").and_then(Value::as_u64) {
                Some(i) => accessor_count(Some(i)) / 3,
                None => vertices / 3,
            };
        }
    }
    s
}

pub fn model_stats(path: &Path) -> Result<ModelStats, String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "glb" => Ok(gltf_stats(&glb_json(path)?)),
        "gltf" => Ok(gltf_stats(&serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?)),
        "obj" => {
            let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
            let mut s = ModelStats { meshes: 1, ..Default::default() };
            for line in text.lines() {
                if line.starts_with("v ") {
                    s.vertices += 1;
                } else if line.starts_with("f ") {
                    s.triangles += (line.split_whitespace().count() as u64).saturating_sub(3);
                }
            }
            Ok(s)
        }
        other => Err(format!("no reader for .{other}")),
    }
}

type M4 = [f32; 16];
const IDENTITY: M4 = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

fn mul(a: &M4, b: &M4) -> M4 {
    let mut out = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            out[c * 4 + r] = (0..4).map(|k| a[k * 4 + r] * b[c * 4 + k]).sum();
        }
    }
    out
}

fn node_matrix(node: &Value) -> M4 {
    if let Some(m) = node.get("matrix").and_then(Value::as_array).filter(|m| m.len() == 16) {
        let mut out = IDENTITY;
        for (i, v) in m.iter().enumerate() {
            out[i] = v.as_f64().unwrap_or(0.0) as f32;
        }
        return out;
    }
    let read = |key: &str, default: &[f32]| -> Vec<f32> {
        match node.get(key).and_then(Value::as_array) {
            Some(a) if a.len() == default.len() => a.iter().map(|v| v.as_f64().unwrap_or(0.0) as f32).collect(),
            _ => default.to_vec(),
        }
    };
    let (t, q, s) = (read("translation", &[0., 0., 0.]), read("rotation", &[0., 0., 0., 1.]), read("scale", &[1., 1., 1.]));
    let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
    [
        (1. - 2. * (y * y + z * z)) * s[0],
        (2. * (x * y + z * w)) * s[0],
        (2. * (x * z - y * w)) * s[0],
        0.,
        (2. * (x * y - z * w)) * s[1],
        (1. - 2. * (x * x + z * z)) * s[1],
        (2. * (y * z + x * w)) * s[1],
        0.,
        (2. * (x * z + y * w)) * s[2],
        (2. * (y * z - x * w)) * s[2],
        (1. - 2. * (x * x + y * y)) * s[2],
        0.,
        t[0],
        t[1],
        t[2],
        1.,
    ]
}

struct Gltf<'a> {
    j: &'a Value,
    buffers: Vec<Vec<u8>>,
}

impl Gltf<'_> {
    /// An accessor's elements as `n` floats each (normalised integers become 0..1 / -1..1).
    fn floats(&self, accessor: u64, n: usize) -> Result<Vec<f32>, String> {
        let a = &self.j["accessors"][accessor as usize];
        let view = &self.j["bufferViews"][a["bufferView"].as_u64().ok_or("an accessor without a buffer view")? as usize];
        let buffer = self.buffers.get(view["buffer"].as_u64().unwrap_or(0) as usize).ok_or("a missing buffer")?;
        let ty = a["componentType"].as_u64().unwrap_or(5126);
        let width = match ty {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            _ => 4,
        };
        let count = a["count"].as_u64().unwrap_or(0) as usize;
        let start = view["byteOffset"].as_u64().unwrap_or(0) as usize + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let stride = view["byteStride"].as_u64().map(|s| s as usize).filter(|s| *s > 0).unwrap_or(width * n);
        let normalized = a["normalized"].as_bool().unwrap_or(false);
        if count > 0 && start + (count - 1) * stride + width * n > buffer.len() {
            return Err("an accessor reaches past its buffer".into());
        }
        let mut out = Vec::with_capacity(count * n);
        for i in 0..count {
            for k in 0..n {
                let at = start + i * stride + k * width;
                let b = &buffer[at..at + width];
                out.push(match ty {
                    5126 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                    5125 => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32,
                    5123 => {
                        let v = u16::from_le_bytes([b[0], b[1]]) as f32;
                        if normalized { v / 65535.0 } else { v }
                    }
                    5122 => {
                        let v = i16::from_le_bytes([b[0], b[1]]) as f32;
                        if normalized { (v / 32767.0).max(-1.0) } else { v }
                    }
                    5121 => {
                        if normalized { b[0] as f32 / 255.0 } else { b[0] as f32 }
                    }
                    _ => {
                        let v = b[0] as i8 as f32;
                        if normalized { (v / 127.0).max(-1.0) } else { v }
                    }
                });
            }
        }
        Ok(out)
    }

    fn image(&self, index: u64, dir: &Path) -> Option<Texture> {
        let image = self.j["images"].get(index as usize)?;
        let bytes = match image.get("bufferView").and_then(Value::as_u64) {
            Some(view) => {
                let view = &self.j["bufferViews"][view as usize];
                let buffer = self.buffers.get(view["buffer"].as_u64().unwrap_or(0) as usize)?;
                let start = view["byteOffset"].as_u64().unwrap_or(0) as usize;
                buffer.get(start..start + view["byteLength"].as_u64()? as usize)?.to_vec()
            }
            None => {
                let uri = image.get("uri").and_then(Value::as_str).filter(|u| !u.starts_with("data:"))?;
                std::fs::read(dir.join(uri.replace("%20", " "))).ok()?
            }
        };
        let decoded = image::load_from_memory(&bytes).ok()?;
        // a thumbnail samples it a few thousand times: 256 is plenty
        let small = decoded.thumbnail(256, 256).to_rgba8();
        Some(Texture { w: small.width(), h: small.height(), rgba: small.into_raw() })
    }

    /// The file an image names, if it is an external one (a pack's shared atlas is decoded once for all its models).
    fn image_file(&self, index: u64, dir: &Path) -> Option<std::path::PathBuf> {
        let image = self.j["images"].get(index as usize)?;
        if image.get("bufferView").is_some() {
            return None;
        }
        let uri = image.get("uri").and_then(Value::as_str).filter(|u| !u.starts_with("data:"))?;
        Some(dir.join(uri.replace("%20", " ")))
    }
}

fn to_srgb(c: f32) -> f32 {
    c.clamp(0.0, 1.0).powf(1.0 / 2.2)
}

/// Decoded external textures, shared by the thumbnail workers: (file, modified) -> the small copy. A few entries.
pub type TextureCache = std::sync::Mutex<Vec<(std::path::PathBuf, std::time::SystemTime, Option<Arc<Texture>>)>>;

fn load_gltf(j: &Value, buffers: Vec<Vec<u8>>, dir: &Path, cache: Option<&TextureCache>) -> Result<Mesh, String> {
    let g = Gltf { j, buffers };
    let mut mesh = Mesh::default();
    // materials: base colour factor and the base colour texture
    let mut textures: Vec<Option<Option<Arc<Texture>>>> = vec![None; j["images"].as_array().map(Vec::len).unwrap_or(0)];
    for m in j.get("materials").and_then(Value::as_array).into_iter().flatten() {
        let pbr = &m["pbrMetallicRoughness"];
        let mut color = [1.0f32; 4];
        if let Some(f) = pbr["baseColorFactor"].as_array() {
            for (i, v) in f.iter().take(4).enumerate() {
                color[i] = v.as_f64().unwrap_or(1.0) as f32;
            }
        }
        let color = [to_srgb(color[0]), to_srgb(color[1]), to_srgb(color[2]), color[3]];
        let source = pbr["baseColorTexture"]["index"].as_u64().and_then(|t| j["textures"][t as usize]["source"].as_u64());
        let texture = source.and_then(|s| {
            let slot = textures.get_mut(s as usize)?;
            if slot.is_none() {
                let file = g.image_file(s, dir);
                let stamp = file.as_ref().and_then(|f| std::fs::metadata(f).ok()).and_then(|m| m.modified().ok());
                let cached = match (&file, stamp, cache) {
                    (Some(file), Some(stamp), Some(cache)) => cache.lock().unwrap().iter().find(|(f, at, _)| f == file && *at == stamp).map(|(_, _, t)| t.clone()),
                    _ => None,
                };
                let texture = match cached {
                    Some(texture) => texture,
                    None => {
                        let texture = g.image(s, dir).map(Arc::new);
                        if let (Some(file), Some(stamp), Some(cache)) = (file, stamp, cache) {
                            let mut cache = cache.lock().unwrap();
                            if cache.len() >= 12 {
                                cache.remove(0);
                            }
                            cache.push((file, stamp, texture.clone()));
                        }
                        texture
                    }
                };
                *slot = Some(texture);
            }
            slot.clone().flatten()
        });
        mesh.materials.push(Material { color, texture });
    }
    mesh.materials.push(Material { color: [0.72, 0.72, 0.74, 1.0], texture: None });
    let fallback = (mesh.materials.len() - 1) as u16;

    let nodes = j.get("nodes").and_then(Value::as_array).cloned().unwrap_or_default();
    let roots: Vec<u64> = match j["scenes"][j["scene"].as_u64().unwrap_or(0) as usize]["nodes"].as_array() {
        Some(list) => list.iter().filter_map(Value::as_u64).collect(),
        None => {
            let mut is_child = vec![false; nodes.len()];
            for n in &nodes {
                for c in n.get("children").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64) {
                    if let Some(slot) = is_child.get_mut(c as usize) {
                        *slot = true;
                    }
                }
            }
            (0..nodes.len() as u64).filter(|i| !is_child[*i as usize]).collect()
        }
    };
    let mut stack: Vec<(u64, M4, u32)> = roots.into_iter().map(|n| (n, IDENTITY, 0)).collect();
    while let Some((index, parent, depth)) = stack.pop() {
        let Some(node) = nodes.get(index as usize) else { continue };
        let world = mul(&parent, &node_matrix(node));
        if depth < 64 {
            for c in node.get("children").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_u64) {
                stack.push((c, world, depth + 1));
            }
        }
        let Some(m) = node.get("mesh").and_then(Value::as_u64) else { continue };
        for p in j["meshes"][m as usize]["primitives"].as_array().into_iter().flatten() {
            if p.get("mode").and_then(Value::as_u64).unwrap_or(4) != 4 {
                continue;
            }
            if p.get("extensions").is_some_and(|e| e.get("KHR_draco_mesh_compression").is_some()) {
                return Err("Draco-compressed geometry is not read".into());
            }
            let Some(position) = p["attributes"]["POSITION"].as_u64() else { continue };
            let positions = g.floats(position, 3)?;
            let uvs = match p["attributes"]["TEXCOORD_0"].as_u64() {
                Some(a) => g.floats(a, 2)?,
                None => Vec::new(),
            };
            let base = mesh.positions.len() as u32;
            let n = positions.len() / 3;
            for i in 0..n {
                let (x, y, z) = (positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
                mesh.positions.push([world[0] * x + world[4] * y + world[8] * z + world[12], world[1] * x + world[5] * y + world[9] * z + world[13], world[2] * x + world[6] * y + world[10] * z + world[14]]);
                mesh.uvs.push(if uvs.len() >= (i + 1) * 2 { [uvs[i * 2], uvs[i * 2 + 1]] } else { [0.0, 0.0] });
            }
            let material = p.get("material").and_then(Value::as_u64).map(|m| m as u16).filter(|m| *m < fallback).unwrap_or(fallback);
            let indices: Vec<u32> = match p.get("indices").and_then(Value::as_u64) {
                Some(a) => g.floats(a, 1)?.into_iter().map(|f| f as u32).collect(),
                None => (0..n as u32).collect(),
            };
            for t in indices.chunks_exact(3) {
                if t.iter().all(|i| (*i as usize) < n) {
                    mesh.triangles.push([base + t[0], base + t[1], base + t[2]]);
                    mesh.triangle_material.push(material);
                }
            }
            if mesh.triangles.len() > 3_000_000 {
                return Err("more than three million triangles: no thumbnail".into());
            }
        }
    }
    if mesh.triangles.is_empty() {
        return Err("no triangles".into());
    }
    Ok(mesh)
}

fn load_obj(text: &str) -> Result<Mesh, String> {
    let mut mesh = Mesh::default();
    mesh.materials.push(Material { color: [0.72, 0.72, 0.74, 1.0], texture: None });
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        match parts.next() {
            Some("v") => {
                let v: Vec<f32> = parts.take(3).filter_map(|p| p.parse().ok()).collect();
                if v.len() == 3 {
                    mesh.positions.push([v[0], v[1], v[2]]);
                    mesh.uvs.push([0.0, 0.0]);
                }
            }
            Some("f") => {
                let n = mesh.positions.len() as i64;
                let face: Vec<u32> = parts
                    .filter_map(|p| p.split('/').next()?.parse::<i64>().ok())
                    .map(|i| if i < 0 { n + i } else { i - 1 })
                    .filter(|i| *i >= 0 && *i < n)
                    .map(|i| i as u32)
                    .collect();
                for k in 1..face.len().saturating_sub(1) {
                    mesh.triangles.push([face[0], face[k], face[k + 1]]);
                    mesh.triangle_material.push(0);
                }
            }
            _ => {}
        }
    }
    if mesh.triangles.is_empty() {
        return Err("no faces".into());
    }
    Ok(mesh)
}

pub fn load_model(path: &Path, cache: Option<&TextureCache>) -> Result<Mesh, String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let dir = path.parent().unwrap_or(Path::new("."));
    match ext.as_str() {
        "glb" => {
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            if bytes.get(0..4) != Some(b"glTF") {
                return Err("not a GLB file".into());
            }
            let json_len = u32_at(&bytes, 12).ok_or("truncated")? as usize;
            let json: Value = serde_json::from_slice(bytes.get(20..20 + json_len).ok_or("truncated")?).map_err(|e| e.to_string())?;
            let bin_at = 20 + json_len;
            let bin = match u32_at(&bytes, bin_at) {
                Some(len) => bytes.get(bin_at + 8..bin_at + 8 + len as usize).ok_or("truncated")?.to_vec(),
                None => Vec::new(),
            };
            load_gltf(&json, vec![bin], dir, cache)
        }
        "gltf" => {
            let json: Value = serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let mut buffers = Vec::new();
            for b in json.get("buffers").and_then(Value::as_array).into_iter().flatten() {
                let uri = b.get("uri").and_then(Value::as_str).filter(|u| !u.starts_with("data:")).ok_or("a buffer without a file")?;
                buffers.push(std::fs::read(dir.join(uri.replace("%20", " "))).map_err(|e| format!("{uri}: {e}"))?);
            }
            load_gltf(&json, buffers, dir, cache)
        }
        "obj" => load_obj(&std::fs::read_to_string(path).map_err(|e| e.to_string())?),
        other => Err(format!("no reader for .{other}")),
    }
}

/// The model from a three-quarter view (yaw in radians around the up axis), `size` x `size` RGBA with a transparent
/// background. Rendered at twice the size and averaged down.
pub fn render_model(mesh: &Mesh, size: u32, yaw: f32) -> Vec<u8> {
    let s = (size * 2) as usize;
    let pitch = 0.42f32;
    let (sy, cy, sp, cp) = (yaw.sin(), yaw.cos(), pitch.sin(), pitch.cos());
    // view space: x right, y up, z towards the viewer
    let view = |p: &[f32; 3]| -> [f32; 3] {
        let (x, z) = (p[0] * cy + p[2] * sy, -p[0] * sy + p[2] * cy);
        [x, p[1] * cp - z * sp, p[1] * sp + z * cp]
    };
    let points: Vec<[f32; 3]> = mesh.positions.iter().map(view).collect();
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for t in &mesh.triangles {
        for i in t {
            let p = points[*i as usize];
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
    }
    let extent = (hi[0] - lo[0]).max(hi[1] - lo[1]).max(1e-6);
    let scale = s as f32 * 0.9 / extent;
    let (cx, cyy) = ((lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5);
    let screen: Vec<[f32; 3]> = points.iter().map(|p| [(p[0] - cx) * scale + s as f32 * 0.5, s as f32 * 0.5 - (p[1] - cyy) * scale, p[2]]).collect();
    let mut depth = vec![f32::MIN; s * s];
    let mut color = vec![0u8; s * s * 4];
    let light = {
        let l = [-0.45f32, 0.62, 0.64];
        let n = (l[0] * l[0] + l[1] * l[1] + l[2] * l[2]).sqrt();
        [l[0] / n, l[1] / n, l[2] / n]
    };
    for (index, t) in mesh.triangles.iter().enumerate() {
        let (a, b, c) = (screen[t[0] as usize], screen[t[1] as usize], screen[t[2] as usize]);
        let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if area.abs() < 1e-6 {
            continue;
        }
        let (x0, x1) = (a[0].min(b[0]).min(c[0]).floor().max(0.0) as usize, (a[0].max(b[0]).max(c[0]).ceil() as usize).min(s - 1));
        let (y0, y1) = (a[1].min(b[1]).min(c[1]).floor().max(0.0) as usize, (a[1].max(b[1]).max(c[1]).ceil() as usize).min(s - 1));
        if x0 > x1 || y0 > y1 {
            continue;
        }
        // the face normal in view space (from the unprojected points), turned towards the viewer
        let (pa, pb, pc) = (points[t[0] as usize], points[t[1] as usize], points[t[2] as usize]);
        let (u, v) = ([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]);
        let mut n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-12);
        if n[2] < 0.0 {
            n = [-n[0], -n[1], -n[2]];
        }
        let lit = 0.38 + 0.62 * ((n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / len).max(0.0) + 0.08 * (n[1] / len).max(0.0);
        let material = &mesh.materials[mesh.triangle_material[index] as usize];
        let (ua, ub, uc) = (mesh.uvs[t[0] as usize], mesh.uvs[t[1] as usize], mesh.uvs[t[2] as usize]);
        let inv = 1.0 / area;
        for y in y0..=y1 {
            let py = y as f32 + 0.5;
            for x in x0..=x1 {
                let px = x as f32 + 0.5;
                let w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) * inv;
                let w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) * inv;
                let w2 = 1.0 - w0 - w1;
                if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                    continue;
                }
                let z = w0 * a[2] + w1 * b[2] + w2 * c[2];
                let at = y * s + x;
                if z <= depth[at] {
                    continue;
                }
                let mut rgb = [material.color[0], material.color[1], material.color[2]];
                if let Some(tex) = &material.texture {
                    let (tu, tv) = (w0 * ua[0] + w1 * ub[0] + w2 * uc[0], w0 * ua[1] + w1 * ub[1] + w2 * uc[1]);
                    let tx = ((tu - tu.floor()) * tex.w as f32) as usize % tex.w as usize;
                    let ty = ((tv - tv.floor()) * tex.h as f32) as usize % tex.h as usize;
                    let p = &tex.rgba[(ty * tex.w as usize + tx) * 4..];
                    if p[3] < 96 {
                        continue; // cut-out foliage
                    }
                    rgb = [rgb[0] * p[0] as f32 / 255.0, rgb[1] * p[1] as f32 / 255.0, rgb[2] * p[2] as f32 / 255.0];
                }
                depth[at] = z;
                let out = &mut color[at * 4..at * 4 + 4];
                out[0] = (rgb[0] * lit * 255.0).min(255.0) as u8;
                out[1] = (rgb[1] * lit * 255.0).min(255.0) as u8;
                out[2] = (rgb[2] * lit * 255.0).min(255.0) as u8;
                out[3] = 255;
            }
        }
    }
    downsample(&color, s, size as usize)
}

/// 2x2 box filter with alpha-weighted colour.
fn downsample(color: &[u8], s: usize, size: usize) -> Vec<u8> {
    let mut out = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let mut sum = [0u32; 4];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let p = &color[((y * 2 + dy) * s + x * 2 + dx) * 4..];
                let a = p[3] as u32;
                sum[0] += p[0] as u32 * a;
                sum[1] += p[1] as u32 * a;
                sum[2] += p[2] as u32 * a;
                sum[3] += a;
            }
            let o = &mut out[(y * size + x) * 4..(y * size + x) * 4 + 4];
            if sum[3] > 0 {
                o[0] = (sum[0] / sum[3]) as u8;
                o[1] = (sum[1] / sum[3]) as u8;
                o[2] = (sum[2] / sum[3]) as u8;
                o[3] = (sum[3] / 4) as u8;
            }
        }
    }
    out
}

/// A lit sphere of a material: linear colour, roughness, metallic, emissive (linear, intensity applied).
pub fn render_material(color: [f32; 4], roughness: f32, metallic: f32, emissive: [f32; 3], size: u32) -> Vec<u8> {
    let s = (size * 2) as usize;
    let mut out = vec![0u8; s * s * 4];
    let r = s as f32 * 0.46;
    let light = [-0.5f32, 0.6, 0.62];
    let ln = (light[0] * light[0] + light[1] * light[1] + light[2] * light[2]).sqrt();
    let light = [light[0] / ln, light[1] / ln, light[2] / ln];
    let half = {
        let h = [light[0], light[1], light[2] + 1.0];
        let n = (h[0] * h[0] + h[1] * h[1] + h[2] * h[2]).sqrt();
        [h[0] / n, h[1] / n, h[2] / n]
    };
    let rough = roughness.clamp(0.04, 1.0);
    let shininess = 2.0 / (rough * rough * rough * rough).max(1e-4) - 2.0;
    for y in 0..s {
        for x in 0..s {
            let (dx, dy) = ((x as f32 + 0.5 - s as f32 * 0.5) / r, (s as f32 * 0.5 - y as f32 - 0.5) / r);
            let d2 = dx * dx + dy * dy;
            if d2 > 1.0 {
                continue;
            }
            let n = [dx, dy, (1.0 - d2).sqrt()];
            let diffuse = (n[0] * light[0] + n[1] * light[1] + n[2] * light[2]).max(0.0);
            let spec = (n[0] * half[0] + n[1] * half[1] + n[2] * half[2]).max(0.0).powf(shininess.clamp(1.0, 2000.0)) * (1.0 - rough * 0.85) * (0.25 + 0.75 * metallic);
            let sky = 0.22 + 0.16 * n[1];
            let p = &mut out[(y * s + x) * 4..(y * s + x) * 4 + 4];
            let mut alpha = color[3].clamp(0.0, 1.0);
            let checker = if ((x / (s / 8).max(1)) + (y / (s / 8).max(1))) % 2 == 0 { 0.32 } else { 0.18 };
            for k in 0..3 {
                let base = color[k] * (1.0 - metallic * 0.6);
                let spec_color = 1.0 - metallic + metallic * color[k];
                let lit = base * (diffuse * 0.95 + sky) + spec * spec_color + emissive[k];
                let c = to_srgb(lit);
                p[k] = ((c * alpha + checker * (1.0 - alpha)) * 255.0).min(255.0) as u8;
            }
            alpha = 1.0;
            p[3] = (alpha * 255.0) as u8;
        }
    }
    downsample(&out, s, size as usize)
}

/// What a sound file's header says.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SoundInfo {
    pub seconds: f64,
    pub rate: u32,
    pub channels: u32,
    pub bits: u32,
}

struct Wav<'a> {
    info: SoundInfo,
    float: bool,
    data: &'a [u8],
}

fn parse_wav(bytes: &[u8]) -> Option<Wav<'_>> {
    if bytes.get(0..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let mut at = 12;
    let (mut format, mut channels, mut rate, mut bits) = (1u16, 1u32, 44100u32, 16u32);
    while at + 8 <= bytes.len() {
        let id = &bytes[at..at + 4];
        let len = u32_at(bytes, at + 4)? as usize;
        let body = at + 8;
        if id == b"fmt " && body + 16 <= bytes.len() {
            format = u16::from_le_bytes([bytes[body], bytes[body + 1]]);
            channels = u16::from_le_bytes([bytes[body + 2], bytes[body + 3]]) as u32;
            rate = u32_at(bytes, body + 4)?;
            bits = u16::from_le_bytes([bytes[body + 14], bytes[body + 15]]) as u32;
            if format == 0xfffe && body + 26 <= bytes.len() {
                format = u16::from_le_bytes([bytes[body + 24], bytes[body + 25]]);
            }
        } else if id == b"data" {
            let data = &bytes[body..(body + len).min(bytes.len())];
            let frame = (channels * bits / 8).max(1) as usize;
            let seconds = (data.len() / frame) as f64 / rate.max(1) as f64;
            return Some(Wav { info: SoundInfo { seconds, rate, channels, bits }, float: format == 3, data });
        }
        at = body + len + (len & 1);
    }
    None
}

pub fn sound_info(path: &Path) -> Option<SoundInfo> {
    use std::io::Read;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "wav" => {
            // the header and the chunk list: the first megabyte is enough to find `data` and its length
            let size = std::fs::metadata(path).ok()?.len();
            let mut head = vec![0u8; size.min(1 << 20) as usize];
            std::fs::File::open(path).ok()?.read_exact(&mut head).ok()?;
            let wav = parse_wav(&head)?;
            let mut info = wav.info;
            // the data chunk usually runs past what was read: its length is in its header
            let at = head.windows(4).position(|w| w == b"data")?;
            let len = u32_at(&head, at + 4)? as u64;
            let frame = (info.channels * info.bits / 8).max(1) as u64;
            info.seconds = (len.min(size) / frame) as f64 / info.rate.max(1) as f64;
            Some(info)
        }
        "flac" => {
            let mut head = [0u8; 42];
            std::fs::File::open(path).ok()?.read_exact(&mut head).ok()?;
            if &head[0..4] != b"fLaC" {
                return None;
            }
            let s = &head[8 + 10..];
            let rate = ((s[0] as u32) << 12) | ((s[1] as u32) << 4) | ((s[2] as u32) >> 4);
            let channels = ((s[2] >> 1) & 7) as u32 + 1;
            let bits = (((s[2] & 1) as u32) << 4 | (s[3] as u32) >> 4) + 1;
            let total = (((s[3] & 0x0f) as u64) << 32) | ((s[4] as u64) << 24) | ((s[5] as u64) << 16) | ((s[6] as u64) << 8) | s[7] as u64;
            Some(SoundInfo { seconds: total as f64 / rate.max(1) as f64, rate, channels, bits })
        }
        _ => None,
    }
}

/// A WAV file's waveform (the first channel's minimum and maximum per column), `w` x `h` RGBA.
pub fn render_waveform(path: &Path, w: u32, h: u32) -> Result<Vec<u8>, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let wav = parse_wav(&bytes).ok_or("not a PCM WAV file")?;
    let width = (wav.info.bits / 8).max(1) as usize;
    let frame = width * wav.info.channels.max(1) as usize;
    let frames = wav.data.len() / frame;
    if frames == 0 {
        return Err("no samples".into());
    }
    let sample = |i: usize| -> f32 {
        let b = &wav.data[i * frame..i * frame + width];
        match (wav.float, width) {
            (true, 4) => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
            (_, 1) => (b[0] as f32 - 128.0) / 128.0,
            (_, 2) => i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0,
            (_, 3) => (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8388608.0,
            (_, 4) => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2147483648.0,
            _ => 0.0,
        }
    };
    let (w, h) = (w as usize, h as usize);
    let mut out = vec![0u8; w * h * 4];
    // at most ~200 samples a column: enough for the envelope, and a long file stays cheap
    for x in 0..w {
        let (from, to) = (x * frames / w, ((x + 1) * frames / w).max(x * frames / w + 1).min(frames));
        let step = ((to - from) / 200).max(1);
        let (mut lo, mut hi) = (0.0f32, 0.0f32);
        let mut i = from;
        while i < to {
            let v = sample(i);
            lo = lo.min(v);
            hi = hi.max(v);
            i += step;
        }
        let (top, bottom) = (((0.5 - hi * 0.48) * h as f32) as usize, ((0.5 - lo * 0.48) * h as f32) as usize);
        for y in top.min(h - 1)..=bottom.min(h - 1) {
            let p = &mut out[(y * w + x) * 4..(y * w + x) * 4 + 4];
            p.copy_from_slice(&[0x4c, 0xc2, 0xb0, 255]);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn obj_renders() {
        let mesh = load_obj("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n").unwrap();
        assert_eq!(mesh.triangles.len(), 2);
        let pixels = render_model(&mesh, 32, 0.6);
        assert_eq!(pixels.len(), 32 * 32 * 4);
        assert!(pixels.chunks_exact(4).filter(|p| p[3] > 0).count() > 100);
    }

    #[test]
    fn material_sphere() {
        let pixels = render_material([0.8, 0.1, 0.1, 1.0], 0.5, 0.0, [0.0; 3], 32);
        let middle = &pixels[(16 * 32 + 16) * 4..];
        assert!(middle[0] > middle[1] && middle[3] == 255);
        assert_eq!(pixels[3], 0);
    }

    #[test]
    fn wav_header() {
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x44\xac\0\0\x88\x58\x01\0\x02\0\x10\0data");
        wav.extend_from_slice(&(88200u32).to_le_bytes());
        wav.extend(std::iter::repeat(0u8).take(88200));
        let parsed = parse_wav(&wav).unwrap();
        assert_eq!(parsed.info.rate, 44100);
        assert!((parsed.info.seconds - 1.0).abs() < 1e-6);
    }
}
