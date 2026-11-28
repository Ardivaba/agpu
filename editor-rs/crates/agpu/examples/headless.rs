//! The wrapper end to end without a window: `cargo run -j 4 -p agpu --example headless -- [project] [out.png]`.
use std::path::PathBuf;
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..").canonicalize()?;
    let mut args = std::env::args().skip(1);
    let project = args.next().map(PathBuf::from).unwrap_or_else(|| repo.join("examples/cpu-components"));
    let png = args.next().map(PathBuf::from);
    let context = agpu::Context::new(&agpu::ContextOptions { headless: true, tool_dir: Some(repo.join(".toolchain")), log: true, ..Default::default() })?;
    let mut game = agpu::Game::load(&context, &project, false)?;
    let mut view = agpu::View::offscreen(&context, 640, 360)?;
    let start = Instant::now();
    for _ in 0..120 {
        game.update(1.0 / 60.0)?;
        game.render(&mut view)?;
    }
    let mut pixels = vec![0u8; 640 * 360 * 4];
    view.read_pixels(&mut pixels)?;
    let lit = pixels.chunks(4).filter(|p| p[0] as u32 + p[1] as u32 + p[2] as u32 > 30).count();
    let stats = game.stats();
    println!("api {} device \"{}\" game \"{}\" frames {} ticks {} time {:.2} gpu {:.2} ms, 120 frames in {:.0} ms, {} of {} pixels lit",
        agpu::Context::api_version(), context.device_name(), game.name(), stats.frame, stats.tick, stats.time, stats.gpu_ms,
        start.elapsed().as_secs_f64() * 1000.0, lit, 640 * 360);
    let scene = game.scene_json()?;
    println!("scene json: {} bytes", scene.len());
    if let Some(png) = png {
        view.screenshot(&png)?;
    }
    Ok(())
}
