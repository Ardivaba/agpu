//! Seamless surfaces. Natural ones are sketched with noise (`fastnoise-lite`) and grown into a tile that repeats
//! without a seam by example-based synthesis (`texture-synthesis`); bricks and roof tiles are laid by hand.
use agpu_editor_sdk::{json, BusError, Plugin};
use fastnoise_lite::{CellularDistanceFunction, CellularReturnType, FastNoiseLite, FractalType, NoiseType};
use serde::{Deserialize, Serialize};
use texture_synthesis::{Dims, Session};

#[derive(Default, Serialize, Deserialize)]
struct Surfaces {}

#[derive(Deserialize)]
struct Paint { kind: String, seed: i32, size: u32, file: String }

type Rgb = [f32; 3];
fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb { let t = t.clamp(0.0, 1.0); [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t) }
fn hash(x: i32, y: i32, seed: i32) -> f32 {
    let mut h = (x.wrapping_mul(374761393)) ^ (y.wrapping_mul(668265263)) ^ seed.wrapping_mul(974634777);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    ((h ^ ((h as u32) >> 16) as i32) as u32 & 0xffff) as f32 / 65535.0
}
fn noise(seed: i32, kind: NoiseType, frequency: f32, octaves: i32) -> FastNoiseLite {
    let mut n = FastNoiseLite::with_seed(seed);
    n.set_noise_type(Some(kind));
    n.set_frequency(Some(frequency));
    if octaves > 1 { n.set_fractal_type(Some(FractalType::FBm)); n.set_fractal_octaves(Some(octaves)); }
    n
}

fn paint(p: Paint) -> Result<(), String> {
    let s = p.seed;
    let soft = noise(s, NoiseType::OpenSimplex2, 0.03, 4);
    let fine = noise(s + 1, NoiseType::OpenSimplex2, 0.16, 2);
    let mut cell = noise(s + 2, NoiseType::Cellular, 0.07, 1);
    cell.set_cellular_distance_function(Some(CellularDistanceFunction::Euclidean));
    cell.set_cellular_return_type(Some(CellularReturnType::Distance2Sub));
    let n = p.size as f32;
    let laid = matches!(p.kind.as_str(), "brick" | "tiles" | "paving");
    let pixel = |x: u32, y: u32| -> Rgb {
        let (fx, fy) = (x as f32, y as f32);
        let a = soft.get_noise_2d(fx, fy) * 0.5 + 0.5;
        let b = fine.get_noise_2d(fx, fy) * 0.5 + 0.5;
        let grain = hash(x as i32, y as i32, s) - 0.5;
        match p.kind.as_str() {
            "grass" => { let c = mix([0.27, 0.40, 0.13], [0.46, 0.56, 0.22], a * 0.7 + b * 0.3); mix(c, [0.20, 0.31, 0.10], (b - 0.6) * 1.4 + grain * 0.12) }
            "rock" => { let c = mix([0.36, 0.34, 0.32], [0.58, 0.55, 0.50], a); let crack = 1.0 - (cell.get_noise_2d(fx, fy) + 1.0) * 5.0; mix(c, [0.25, 0.24, 0.23], crack * 0.8 + grain * 0.1) }
            "sand" => mix([0.80, 0.69, 0.48], [0.90, 0.81, 0.62], a * 0.6 + b * 0.4 + grain * 0.15),
            "snow" => mix([0.84, 0.89, 0.95], [0.98, 0.99, 1.0], a + grain * 0.06),
            "plaster" => { let v = 0.90 + (a - 0.5) * 0.10 + (b - 0.5) * 0.05 + grain * 0.025; [v, v, v] }
            "asphalt" => { let v = 0.235 + (a - 0.5) * 0.05 + grain * 0.06; [v, v * 1.01, v * 1.05] }
            "paving" => {
                let (w, h) = (n / 8.0, n / 8.0);
                let (u, v) = ((fx % w) / w, (fy % h) / h);
                let edge = (u.min(1.0 - u)).min(v.min(1.0 - v));
                let tone = 0.60 + hash((fx / w) as i32, (fy / h) as i32, s) * 0.10 + (b - 0.5) * 0.03;
                mix([0.42, 0.40, 0.37], [tone * 1.02, tone * 0.99, tone * 0.93], (edge - 0.02) * 22.0)
            }
            "brick" => {
                let (rows, cols) = (16.0, 8.0);
                let row = (fy / n * rows).floor();
                let x = fx / n * cols + if row as i32 % 2 == 1 { 0.5 } else { 0.0 };
                let (u, v) = (x.fract(), (fy / n * rows).fract());
                let t = hash((x as i32).rem_euclid(cols as i32), row as i32, s);
                let edge = (u.min(1.0 - u) * 2.0).min(v.min(1.0 - v));
                mix([0.74, 0.70, 0.64], mix([0.52, 0.22, 0.15], [0.68, 0.35, 0.24], t * 0.8 + b * 0.2), (edge - 0.05) * 16.0)
            }
            _ => {
                // roof tiles: rows that overlap, each a little rounded; grey, so the material's colour tints them
                let (rows, cols) = (10.0, 10.0);
                let row = (fy / n * rows).floor();
                let x = fx / n * cols + if row as i32 % 2 == 1 { 0.5 } else { 0.0 };
                let (u, v) = (x.fract(), (fy / n * rows).fract());
                let lip = (v + (u - 0.5).powi(2) * 0.5).min(1.0);
                let t = 0.66 + hash((x as i32).rem_euclid(cols as i32), row as i32, s) * 0.22 - lip.powi(3) * 0.34 - (u - 0.5).powi(4) * 2.6 + (b - 0.5) * 0.05;
                [t, t, t]
            }
        }
    };
    let sketch = format!("{}.sketch.png", p.file);
    image::RgbImage::from_fn(p.size, p.size, |x, y| image::Rgb(pixel(x, y).map(|v| (v.clamp(0.0, 1.0) * 255.0) as u8)))
        .save(if laid { &p.file } else { &sketch }).map_err(|e| e.to_string())?;
    if !laid {
        let session = Session::builder()
            .add_example(&std::path::Path::new(&sketch))
            .output_size(Dims::square(p.size))
            .tiling_mode(true)
            .nearest_neighbors(24)
            .random_sample_locations(32)
            .seed(s as u64)
            .build().map_err(|e| e.to_string())?;
        session.run(None).save(&p.file).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&sketch);
    }
    Ok(())
}

fn main() {
    Plugin::new(Surfaces::default())
        .service("surfaces", "paint", |_cx, p: Paint| {
            let file = p.file.clone();
            paint(p).map_err(|why| BusError::new("plugin-error", why))?;
            Ok(json!({ "file": file }))
        })
        .run()
}
