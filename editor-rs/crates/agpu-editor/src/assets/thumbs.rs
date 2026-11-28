//! Thumbnails and lazily read details, made off the UI thread.
//!
//! Two worker threads (never more) take jobs newest first, so what is on screen now comes before what scrolled past.
//! A finished picture of a file is kept as a PNG under `<project>/.sgpu/thumbs`, named by a hash of the file's path,
//! modification time and size: a changed file gets a new picture, an unchanged one is never made twice. In memory the
//! browser keeps the most recently shown pictures only. After making a picture a worker rests for as long as it
//! worked, so thumbnailing a big folder takes at most about one core in total and the game keeps its frame rate.
use super::model::{self, Mesh, ModelStats, SoundInfo};
use gpui::RenderImage;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const THUMB: u32 = 192;
const KEEP: usize = 360;
const QUEUE: usize = 400;

#[derive(Clone)]
pub enum What {
    Image,
    Model,
    /// A larger picture of a model from this angle (the details pane's turntable); not kept on disk.
    Turn(f32),
    Waveform,
    Material { color: [f32; 4], roughness: f32, metallic: f32, emissive: [f32; 3] },
    Details,
}

#[derive(Clone)]
pub struct Job {
    pub key: String,
    pub path: PathBuf,
    pub what: What,
    /// The file's modification time and size: part of the cache name.
    pub stamp: (f64, u64),
    pub size: u32,
}

/// What reading a file's header tells: by kind.
#[derive(Debug, Clone, Default)]
pub struct Details {
    pub dimensions: Option<(u32, u32)>,
    pub model: Option<ModelStats>,
    pub sound: Option<SoundInfo>,
    pub lines: Option<usize>,
    /// The start of a text file (at most 600 lines / 96 KB), for the source preview.
    pub text: Option<String>,
    pub error: String,
}

struct Done {
    key: String,
    stamp: (f64, u64),
    picture: Option<Result<(u32, u32, Vec<u8>), String>>,
    details: Option<Details>,
    ms: f64,
    cached: bool,
    dropped: bool,
}

enum Entry {
    /// Being made; the picture it replaces (an older version of the file, the turntable's last angle) shows meanwhile.
    Pending(Option<Arc<RenderImage>>),
    Ready(Arc<RenderImage>, (f64, u64)),
    Failed(String, (f64, u64)),
}

struct Shared {
    queue: Mutex<(VecDeque<Job>, bool)>,
    wake: Condvar,
    /// The model the turntable is showing, parsed once.
    turning: Mutex<Option<(PathBuf, (f64, u64), Arc<Mesh>)>>,
    textures: model::TextureCache,
}

#[derive(Default, Clone, Copy)]
pub struct ThumbStats {
    pub made: u32,
    pub from_disk: u32,
    pub failed: u32,
    pub made_ms: f64,
    pub slowest_ms: f64,
}

pub struct Thumbs {
    shared: Arc<Shared>,
    done: Receiver<Done>,
    entries: HashMap<String, Entry>,
    order: VecDeque<String>,
    details: HashMap<String, ((f64, u64), Option<Details>)>,
    /// Pictures that left the cache: the window must drop them from its atlas.
    pub dropped: Vec<Arc<RenderImage>>,
    pub stats: ThumbStats,
}

fn fnv(text: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn cache_file(dir: &Path, job: &Job) -> PathBuf {
    dir.join(format!("{:016x}.png", fnv(&format!("{}|{}|{}|{}|v2", job.key, job.stamp.0, job.stamp.1, job.size))))
}

fn make(job: &Job, shared: &Shared) -> Result<(u32, u32, Vec<u8>), String> {
    match &job.what {
        What::Image => {
            if job.stamp.1 > 96 << 20 {
                return Err("larger than 96 MB".into());
            }
            let image = image::ImageReader::open(&job.path).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?.decode().map_err(|e| e.to_string())?;
            let small = image.thumbnail(job.size, job.size).to_rgba8();
            Ok((small.width(), small.height(), small.into_raw()))
        }
        What::Model => {
            let mesh = model::load_model(&job.path, Some(&shared.textures))?;
            Ok((job.size, job.size, model::render_model(&mesh, job.size, 0.62)))
        }
        What::Turn(yaw) => {
            let cached = shared.turning.lock().unwrap().as_ref().filter(|(p, s, _)| *p == job.path && *s == job.stamp).map(|(_, _, m)| m.clone());
            let mesh = match cached {
                Some(mesh) => mesh,
                None => {
                    let mesh = Arc::new(model::load_model(&job.path, Some(&shared.textures))?);
                    *shared.turning.lock().unwrap() = Some((job.path.clone(), job.stamp, mesh.clone()));
                    mesh
                }
            };
            Ok((job.size, job.size, model::render_model(&mesh, job.size, *yaw)))
        }
        What::Waveform => {
            let (w, h) = (job.size, job.size / 2);
            Ok((w, h, model::render_waveform(&job.path, w, h)?))
        }
        What::Material { color, roughness, metallic, emissive } => Ok((job.size, job.size, model::render_material(*color, *roughness, *metallic, *emissive, job.size))),
        What::Details => Err(String::new()),
    }
}

fn details(path: &Path) -> Details {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let mut d = Details::default();
    match ext.as_str() {
        "glb" | "gltf" | "obj" => match model::model_stats(path) {
            Ok(stats) => d.model = Some(stats),
            Err(e) => d.error = e,
        },
        "wav" | "flac" => d.sound = model::sound_info(path),
        "png" | "jpg" | "jpeg" | "dds" | "tga" | "bmp" | "hdr" | "exr" | "webp" | "gif" => match image::ImageReader::open(path).map_err(|e| e.to_string()).and_then(|r| r.with_guessed_format().map_err(|e| e.to_string())).and_then(|r| r.into_dimensions().map_err(|e| e.to_string())) {
            Ok(size) => d.dimensions = Some(size),
            Err(e) => d.error = e,
        },
        _ => {
            if std::fs::metadata(path).map(|m| m.len() < 8 << 20).unwrap_or(false) {
                if let Ok(bytes) = std::fs::read(path) {
                    // text if it has no zero byte near its start
                    if !bytes.iter().take(4096).any(|b| *b == 0) {
                        let text = String::from_utf8_lossy(&bytes);
                        d.lines = Some(text.lines().count());
                        let mut cut = text.len().min(96 << 10);
                        while !text.is_char_boundary(cut) {
                            cut -= 1;
                        }
                        d.text = Some(text[..cut].lines().take(600).collect::<Vec<_>>().join("\n"));
                    }
                }
            }
        }
    }
    d
}

/// The calling thread yields to the UI and the game: on macOS the "utility" class (efficiency cores when the
/// machine is busy).
pub fn background_thread() {
    #[cfg(target_os = "macos")]
    // SAFETY: sets the scheduling class of the calling thread only
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
}

fn work(shared: Arc<Shared>, cache: PathBuf, send: Sender<Done>) {
    background_thread();
    loop {
        let job = {
            let mut guard = shared.queue.lock().unwrap();
            loop {
                if guard.1 {
                    return;
                }
                if let Some(job) = guard.0.pop_back() {
                    break job;
                }
                guard = shared.wake.wait(guard).unwrap();
            }
        };
        let started = Instant::now();
        let mut done = Done { key: job.key.clone(), stamp: job.stamp, picture: None, details: None, ms: 0.0, cached: false, dropped: false };
        if matches!(job.what, What::Details) {
            done.details = Some(details(&job.path));
        } else {
            let on_disk = matches!(job.what, What::Image | What::Model | What::Waveform);
            let file = cache_file(&cache, &job);
            let loaded = if on_disk { image::open(&file).ok().map(|i| i.to_rgba8()) } else { None };
            done.picture = Some(match loaded {
                Some(image) => {
                    done.cached = true;
                    Ok((image.width(), image.height(), image.into_raw()))
                }
                None => {
                    let made = make(&job, &shared);
                    if let (true, Ok((w, h, rgba))) = (on_disk, &made) {
                        let _ = std::fs::create_dir_all(&cache);
                        let _ = image::save_buffer(&file, rgba, *w, *h, image::ColorType::Rgba8);
                    }
                    made
                }
            });
            // GPUI's images are BGRA
            if let Some(Ok((_, _, pixels))) = &mut done.picture {
                for p in pixels.chunks_exact_mut(4) {
                    p.swap(0, 2);
                }
            }
        }
        let took = started.elapsed();
        done.ms = took.as_secs_f64() * 1000.0;
        let rest = !done.cached && !matches!(job.what, What::Details | What::Material { .. });
        if send.send(done).is_err() {
            return;
        }
        if rest {
            std::thread::sleep(took.clamp(Duration::from_millis(3), Duration::from_millis(250)));
        }
    }
}

impl Thumbs {
    pub fn start(project: &Path) -> Thumbs {
        let shared = Arc::new(Shared { queue: Mutex::new((VecDeque::new(), false)), wake: Condvar::new(), turning: Mutex::new(None), textures: Default::default() });
        let (send, done) = channel();
        let cache = project.join(".sgpu/thumbs");
        for n in 0..2 {
            let (shared, cache, send) = (shared.clone(), cache.clone(), send.clone());
            let _ = std::thread::Builder::new().name(format!("assets thumbs {n}")).spawn(move || work(shared, cache, send));
        }
        Thumbs { shared, done, entries: HashMap::new(), order: VecDeque::new(), details: HashMap::new(), dropped: Vec::new(), stats: ThumbStats::default() }
    }

    fn push(&mut self, job: Job) {
        let mut guard = self.shared.queue.lock().unwrap();
        guard.0.push_back(job);
        if guard.0.len() > QUEUE {
            // the oldest request scrolled away long ago: forget it, it is asked for again when it is seen again
            if let Some(old) = guard.0.pop_front() {
                self.entries.remove(&old.key);
            }
        }
        drop(guard);
        self.shared.wake.notify_one();
    }

    /// The picture for `key`, if it is ready; asks for it otherwise. `job` describes how to make it.
    pub fn get(&mut self, key: &str, stamp: (f64, u64), job: impl FnOnce() -> Job) -> Option<Arc<RenderImage>> {
        match self.entries.get(key) {
            Some(Entry::Ready(image, at)) => {
                let image = image.clone();
                if *at != stamp {
                    // the file changed: show the old picture until the new one is there
                    self.entries.insert(key.to_string(), Entry::Pending(Some(image.clone())));
                    self.push(job());
                }
                Some(image)
            }
            Some(Entry::Failed(_, at)) if *at == stamp => None,
            Some(Entry::Pending(old)) => old.clone(),
            _ => {
                self.entries.insert(key.to_string(), Entry::Pending(None));
                self.push(job());
                None
            }
        }
    }

    /// Why there is no picture, if making one failed.
    pub fn failure(&self, key: &str) -> Option<&str> {
        match self.entries.get(key) {
            Some(Entry::Failed(why, _)) => Some(why),
            _ => None,
        }
    }

    pub fn pending(&self) -> usize {
        self.entries.values().filter(|e| matches!(e, Entry::Pending(_))).count()
    }

    pub fn is_ready(&self, key: &str) -> bool {
        matches!(self.entries.get(key), Some(Entry::Ready(..)))
    }

    /// The lazily read details of a file; asks for them the first time.
    pub fn details(&mut self, key: &str, path: &Path, stamp: (f64, u64)) -> Option<&Details> {
        let fresh = self.details.get(key).is_some_and(|(at, _)| *at == stamp);
        if !fresh {
            self.details.insert(key.to_string(), (stamp, None));
            self.push(Job { key: key.to_string(), path: path.to_path_buf(), what: What::Details, stamp, size: 0 });
        }
        self.details.get(key).and_then(|(_, d)| d.as_ref())
    }

    /// Takes what the workers finished. True when something new is ready to draw.
    pub fn poll(&mut self) -> bool {
        let mut any = false;
        while let Ok(done) = self.done.try_recv() {
            any = true;
            if done.dropped {
                self.entries.remove(&done.key);
                continue;
            }
            if let Some(details) = done.details {
                self.details.insert(done.key.clone(), (done.stamp, Some(details)));
                continue;
            }
            match done.picture {
                Some(Ok((w, h, bgra))) => {
                    if done.cached {
                        self.stats.from_disk += 1;
                    } else {
                        self.stats.made += 1;
                        self.stats.made_ms += done.ms;
                        self.stats.slowest_ms = self.stats.slowest_ms.max(done.ms);
                    }
                    let Some(buffer) = image::RgbaImage::from_raw(w, h, bgra) else { continue };
                    let image = Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)]));
                    match self.entries.insert(done.key.clone(), Entry::Ready(image, done.stamp)) {
                        Some(Entry::Ready(old, _)) | Some(Entry::Pending(Some(old))) => self.dropped.push(old),
                        _ => {}
                    }
                    self.order.retain(|k| *k != done.key);
                    self.order.push_back(done.key);
                    while self.order.len() > KEEP {
                        if let Some(old) = self.order.pop_front() {
                            match self.entries.remove(&old) {
                                Some(Entry::Ready(image, _)) | Some(Entry::Pending(Some(image))) => self.dropped.push(image),
                                _ => {}
                            }
                        }
                    }
                }
                Some(Err(why)) => {
                    self.stats.failed += 1;
                    if let Some(Entry::Pending(Some(old))) = self.entries.insert(done.key, Entry::Failed(why, done.stamp)) {
                        self.dropped.push(old);
                    }
                }
                None => {}
            }
        }
        any
    }
}

impl Drop for Thumbs {
    fn drop(&mut self) {
        let mut guard = self.shared.queue.lock().unwrap();
        guard.0.clear();
        guard.1 = true;
        drop(guard);
        self.shared.wake.notify_all();
    }
}
