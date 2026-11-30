//! Grows a tile that repeats without a seam out of a picture (Embark's `texture-synthesis`). It takes longer than a call
//! may, so `grow` answers at once and the work ends with `<out>.done` (empty, or why it failed).
use agpu_editor_sdk::{json, Plugin};
use serde::{Deserialize, Serialize};
use texture_synthesis::{Dims, Session};

#[derive(Default, Serialize, Deserialize)]
struct Seamless {}

#[derive(Deserialize)]
struct Grow { file: String, out: String, size: u32, seed: u64 }

fn grow(g: &Grow) -> Result<(), String> {
    let session = Session::builder()
        .add_example(&std::path::Path::new(&g.file))
        .output_size(Dims::square(g.size))
        .tiling_mode(true)
        .nearest_neighbors(28)
        .random_sample_locations(40)
        .seed(g.seed)
        .build()
        .map_err(|e| e.to_string())?;
    session.run(None).save(&g.out).map_err(|e| e.to_string())
}

fn main() {
    Plugin::new(Seamless::default())
        .service("seamless", "grow", |_cx, g: Grow| {
            std::thread::spawn(move || {
                let end = std::panic::catch_unwind(|| grow(&g)).unwrap_or_else(|_| Err("it stopped".into()));
                let _ = std::fs::write(format!("{}.done", g.out), end.err().unwrap_or_default());
            });
            Ok(json!({}))
        })
        .run()
}
