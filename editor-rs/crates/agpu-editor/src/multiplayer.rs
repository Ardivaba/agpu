//! Multiplayer playtesting in the editor (`net.*`, the Network panel `editor/network`, the Game view's player strip).
//!
//! - **Session**: one click (the Game view's **Multiplayer** chip, `net.toggle`) starts a session on localhost. The Game
//!   view's game is the host, or (role "client") a client of a hidden host game made for the session. Every other
//!   player is a **client**:
//!   - `local`: another `sg_game` of the same project in this process (one GPU context), rendering into a small
//!     offscreen view whose picture shows in the Game view's strip, optionally inside a phone / tablet frame
//!     (device_preview.rs's device list: the client renders at the device's aspect and gets its display metrics);
//!   - `native`: `build/sgpu-player <project> --headless --realtime --join ADDR` (its screenshots are the picture);
//!   - `web`: headless Chrome (`editor-rs/tools/net/web-client.mjs`, muted) on the served web export with `?join=ADDR`.
//! - **Network conditions** per client: latency, jitter, loss, duplication, bandwidth, with presets (LAN, Wi-Fi, 4G,
//!   bad mobile, satellite). Through `sg_net_set_sim(game, slot, sim)` (both ends of the link, so the client's uplink and
//!   its downlink from the host); a library without it gets the SGPU_NET_SIM_* variables at the client's join (uplink
//!   only, latency / jitter / loss).
//! - **Net debugger** (the Network panel): per instance and peer, RTT / loss / bandwidth graphs from
//!   `sg_net_debug_json` (src/net/net_debug.c), rollback stats (rollbacks / s, depth, predicted ticks, re-sim time,
//!   input delay, corrections) and desync reports (tick, first differing component / field) from rollback's members,
//!   snapshot and input counters. Pause / step ticks across every in-process instance at once; **Inject desync**
//!   (`sg_rollback_debug_perturb(game, word, 0xDEADBEEF)`: sets one state word) on one client.
//! - **Join from a phone / browser**: the host's LAN address (and the room code once `sg_net_get_info` has one) with a
//!   QR code of the join link (qr.rs): the served web export's URL with `?join=ADDR`, else the address itself. Standalone:
//!   no outside service. Run on phone passes `--join ADDR` to the app while a session runs (mobile_run.rs).
//! - **Input**: clicking a player's picture makes it the driven one: the Game view's keys go to that client. Each
//!   client can run a **bot** (random WASD and Space), so a session moves without anyone at the keys.
//!
//! The engine's network entry points are looked up at run time, so the editor runs against an older library.
use crate::shell::{ACCENT, BAD, DIM, GOOD, LINE, PANEL, RAISED, Shell, TEXT, WARN};
use gpui::{AnyElement, Context, RenderImage, SharedString, Window, div, img, prelude::*, px, rgb};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::ffi::{CString, c_char, c_void};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

// ------------------------------------------------------------------------------------------------ the engine's API

/// `sg_net_sim` (include/sgpu.h, teammate transport): what one end of a link does to what it sends.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct SgNetSim {
    size: u32,
    loss: f32,
    duplicate: f32,
    latency_ms: u32,
    jitter_ms: u32,
    bandwidth: u32,
}

/// `sg_net_room_desc` (include/sgpu.h, teammate transport).
#[repr(C)]
struct SgNetRoomDesc {
    size: u32,
    flags: u32,
    port: u16,
    reserved: u16,
    max_players: u32,
    name: *const c_char,
}

/// `sg_game_stats` (the fields this file reads; the struct is the runtime's).
#[repr(C)]
#[derive(Default)]
struct SgGameStats {
    size: u32,
    reserved: u32,
    frame: u64,
    tick: u64,
    time: f64,
    gpu_ms: f64,
    body_count: u32,
    player_count: u32,
    net_role: i32,
    net_rtt_ms: u32,
    sound_frames: u64,
}

mod api {
    use super::*;
    fn find(name: &std::ffi::CStr) -> *mut c_void {
        crate::sys::engine_symbol(name)
    }
    macro_rules! entry {
        ($fn_name:ident, $symbol:literal, fn($($arg:ident: $ty:ty),*) $(-> $ret:ty)?) => {
            pub fn $fn_name() -> Option<unsafe extern "C" fn($($ty),*) $(-> $ret)?> {
                static CELL: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
                let at = *CELL.get_or_init(|| find($symbol) as usize);
                // SAFETY: the symbol has this signature in include/sgpu.h
                (at != 0).then(|| unsafe { std::mem::transmute::<usize, unsafe extern "C" fn($($ty),*) $(-> $ret)?>(at) })
            }
        };
    }
    entry!(host, c"sg_net_host", fn(game: *mut c_void, port: u16) -> i32);
    entry!(host_room, c"sg_net_host_room", fn(game: *mut c_void, desc: *const SgNetRoomDesc) -> i32);
    entry!(join, c"sg_net_join", fn(game: *mut c_void, address: *const c_char, port: u16) -> i32);
    entry!(leave, c"sg_net_leave", fn(game: *mut c_void));
    entry!(set_name, c"sg_net_set_name", fn(game: *mut c_void, name: *const c_char));
    entry!(set_platform, c"sg_net_set_platform", fn(game: *mut c_void, platform: u32));
    entry!(set_sim, c"sg_net_set_sim", fn(game: *mut c_void, slot: i32, sim: *const SgNetSim));
    entry!(debug_json, c"sg_net_debug_json", fn(game: *mut c_void, out: *mut c_char, cap: usize) -> usize);
    entry!(perturb, c"sg_rollback_debug_perturb", fn(game: *mut c_void, word: u32, value: u32));
    entry!(step, c"sg_game_step", fn(game: *mut c_void, ticks: u32) -> i32);
    entry!(stats, c"sg_game_get_stats", fn(game: *mut c_void, out: *mut SgGameStats) -> i32);
    entry!(last_error, c"sg_last_error", fn() -> *const c_char);
}

/// SG_NET_PLATFORM_EDITOR: games running inside the editor say so to their peers (rooms show "EDITOR").
const PLATFORM_EDITOR: u32 = 7;

fn mark_editor(game: *mut c_void) {
    if let Some(f) = api::set_platform() {
        // SAFETY: a live game
        unsafe { f(game, PLATFORM_EDITOR) };
    }
}

fn last_error() -> String {
    api::last_error().map_or(String::new(), |f| {
        // SAFETY: a nul-terminated thread-local string or null
        let p = unsafe { f() };
        if p.is_null() { String::new() } else { unsafe { std::ffi::CStr::from_ptr(p) }.to_string_lossy().into_owned() }
    })
}

/// What the engine's network entry points are in this library (the AGPU_NET line, the panel's note).
fn api_report() -> Value {
    json!({ "host": api::host().is_some(), "join": api::join().is_some(), "set_sim": api::set_sim().is_some(), "debug_json": api::debug_json().is_some(), "perturb": api::perturb().is_some(), "step": api::step().is_some() })
}

fn debug_json(game: *mut c_void) -> Option<Value> {
    let f = api::debug_json()?;
    let mut buf = vec![0u8; 16 * 1024];
    loop {
        // SAFETY: buf has buf.len() bytes
        let need = unsafe { f(game, buf.as_mut_ptr() as *mut c_char, buf.len()) };
        if need < buf.len() {
            return serde_json::from_slice(&buf[..need]).ok();
        }
        buf.resize(need + 1, 0);
    }
}

fn game_stats(game: *mut c_void) -> Option<SgGameStats> {
    let f = api::stats()?;
    let mut s = SgGameStats { size: std::mem::size_of::<SgGameStats>() as u32, ..Default::default() };
    // SAFETY: s is a sg_game_stats of the size it says
    (unsafe { f(game, &mut s) } == 0).then_some(s)
}

// ------------------------------------------------------------------------------------------------ conditions

/// A link's simulated conditions; latency and jitter one way, so the RTT is about twice the latency.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Sim {
    pub latency_ms: u32,
    pub jitter_ms: u32,
    pub loss: f32,
    pub duplicate: f32,
    /// bytes per second, 0 = no cap
    pub bandwidth: u32,
}

pub const PRESETS: [(&str, Sim); 6] = [
    ("Off", Sim { latency_ms: 0, jitter_ms: 0, loss: 0.0, duplicate: 0.0, bandwidth: 0 }),
    ("LAN", Sim { latency_ms: 1, jitter_ms: 0, loss: 0.0, duplicate: 0.0, bandwidth: 0 }),
    ("Wi-Fi", Sim { latency_ms: 8, jitter_ms: 4, loss: 0.005, duplicate: 0.0, bandwidth: 0 }),
    ("4G", Sim { latency_ms: 35, jitter_ms: 12, loss: 0.01, duplicate: 0.001, bandwidth: 1_000_000 }),
    ("Bad mobile", Sim { latency_ms: 110, jitter_ms: 60, loss: 0.06, duplicate: 0.01, bandwidth: 120_000 }),
    ("Satellite", Sim { latency_ms: 300, jitter_ms: 30, loss: 0.02, duplicate: 0.0, bandwidth: 500_000 }),
];

fn preset(name: &str) -> Option<Sim> {
    PRESETS.iter().find(|(n, _)| n.eq_ignore_ascii_case(name) || n.replace(['-', ' '], "").eq_ignore_ascii_case(&name.replace(['-', ' '], ""))).map(|p| p.1)
}

fn preset_name(sim: &Sim) -> String {
    PRESETS.iter().find(|(_, s)| s == sim).map_or("Custom".into(), |p| p.0.to_string())
}

impl Sim {
    fn raw(&self) -> SgNetSim {
        SgNetSim { size: std::mem::size_of::<SgNetSim>() as u32, loss: self.loss, duplicate: self.duplicate, latency_ms: self.latency_ms, jitter_ms: self.jitter_ms, bandwidth: self.bandwidth }
    }
    fn off(&self) -> bool {
        *self == Sim::default()
    }
}

// ------------------------------------------------------------------------------------------------ history

const SAMPLES: usize = 120; // 30 s at 4 Hz

#[derive(Default)]
pub struct Series(VecDeque<f64>);

impl Series {
    fn push(&mut self, v: f64) {
        if self.0.len() == SAMPLES {
            self.0.pop_front();
        }
        self.0.push_back(v);
    }
    fn values(&self) -> Vec<f64> {
        self.0.iter().copied().collect()
    }
    fn last(&self) -> f64 {
        self.0.back().copied().unwrap_or(0.0)
    }
}

/// One instance's graphs: its link (to the host for a client, the mean for the host) and its rollback numbers.
#[derive(Default)]
pub struct History {
    rtt: Series,
    loss: Series,
    kbps_in: Series,
    kbps_out: Series,
    rollbacks: Series,
    depth: Series,
    predicted: Series,
    resim_ms: Series,
    /// the previous sample's cumulative counters: (rollbacks, resim_ms_total, at)
    last: Option<(f64, f64, Instant)>,
}

impl History {
    fn sample(&mut self, d: &Value) {
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        // a client's own link is its link to the host; the host's numbers are the mean over its clients
        self.rtt.push(n(&d["rtt_ms"]));
        self.loss.push(n(&d["loss_in"]).max(n(&d["loss_out"])) * 100.0);
        self.kbps_in.push(n(&d["bps_in"]) / 1000.0);
        self.kbps_out.push(n(&d["bps_out"]) / 1000.0);
        let r = &d["rollback"];
        let now = Instant::now();
        let (rb, resim) = (n(&r["rollbacks"]), n(&r["resim_ms_total"]));
        if let Some((prev_rb, prev_resim, at)) = self.last {
            let dt = (now - at).as_secs_f64().max(1e-3);
            self.rollbacks.push(((rb - prev_rb) / dt).max(0.0));
            self.resim_ms.push(((resim - prev_resim) / dt).max(0.0));
        }
        self.last = Some((rb, resim, now));
        self.depth.push(n(&r["last_depth"]));
        self.predicted.push(n(&r["predicted_ticks"]));
    }
}

// ------------------------------------------------------------------------------------------------ players

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Local,
    Native,
    Web,
}

impl Kind {
    fn parse(s: &str) -> Option<Kind> {
        match s {
            "local" | "headless" | "editor" => Some(Kind::Local),
            "native" | "player" | "macos" => Some(Kind::Native),
            "web" | "browser" | "chrome" => Some(Kind::Web),
            _ => None,
        }
    }
    /// What the strip calls a client of this kind.
    fn label(self) -> &'static str {
        match self {
            Kind::Local => "Editor",
            Kind::Native => "Mac",
            Kind::Web => "Chrome",
        }
    }
    fn name(self) -> &'static str {
        match self {
            Kind::Local => "local",
            Kind::Native => "native",
            Kind::Web => "web",
        }
    }
}

/// One player of the session other than the Game view (or the hidden host when the Game view is a client).
pub struct Client {
    pub id: u32,
    pub name: String,
    pub kind: Kind,
    /// device_preview.rs's device id: the client renders at that device's aspect, drawn in its frame
    pub device: Option<String>,
    pub sim: Sim,
    pub bot: bool,
    /// the session's host (only when the Game view is a client)
    pub host: bool,
    // running
    game: Option<agpu::Game>,
    view: Option<agpu::View>,
    frame: Option<Arc<RenderImage>>,
    child: Option<Child>,
    lines: Option<mpsc::Receiver<String>>,
    /// native / web: the newest picture file
    shot: Option<PathBuf>,
    shot_dir: Option<PathBuf>,
    shot_mtime: Option<std::time::SystemTime>,
    pub status: String,
    debug: Value,
    history: History,
    sim_applied: Option<(Sim, u32)>,
    bot_keys: Vec<u32>,
    bot_next: Option<Instant>,
    seed: u64,
}

impl Client {
    fn new(id: u32, kind: Kind) -> Client {
        Client {
            id,
            name: format!("Player {}", id + 1),
            kind,
            device: None,
            sim: Sim::default(),
            bot: true,
            host: false,
            game: None,
            view: None,
            frame: None,
            child: None,
            lines: None,
            shot: None,
            shot_dir: None,
            shot_mtime: None,
            status: "not started".into(),
            debug: Value::Null,
            history: History::default(),
            sim_applied: None,
            bot_keys: Vec::new(),
            bot_next: None,
            seed: 0x9E37_79B9_7F4A_7C15 ^ (id as u64 * 0x1234_5678_9ABC_DEF1),
        }
    }
    fn handle(&self) -> Option<*mut c_void> {
        self.game.as_ref().map(|g| g.handle())
    }
    fn running(&self) -> bool {
        self.game.is_some() || self.child.is_some()
    }
    fn rand(&mut self) -> u64 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 7;
        self.seed ^= self.seed << 17;
        self.seed
    }
    fn stop(&mut self) {
        if let (Some(f), Some(g)) = (api::leave(), self.handle()) {
            // SAFETY: a live game
            unsafe { f(g) };
        }
        self.view = None;
        self.game = None;
        if let Some(mut child) = self.child.take() {
            crate::export_panel::stop(&mut child);
        }
        self.lines = None;
        self.sim_applied = None;
        self.debug = Value::Null;
        self.status = "stopped".into();
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        self.stop();
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Host,
    Client,
}

/// The Shell's multiplayer state. Everything it starts (games, processes) ends with it.
pub struct Multiplayer {
    pub on: bool,
    pub role: Role,
    pub clients: Vec<Client>,
    next_id: u32,
    pub port: u16,
    context: agpu::Context,
    project: PathBuf,
    /// the Game view's own instance: debug JSON and graphs
    view_debug: Value,
    view_history: History,
    pub paused: bool,
    /// the client the Game view's keys go to (None: the Game view's own game)
    pub drive: Option<u32>,
    /// what "Add" makes
    pub add_kind: Kind,
    pub add_device: Option<String>,
    pub add_preset: String,
    last_sample: Option<Instant>,
    last_frame: Option<Instant>,
    readback_turn: usize,
    pixels: Vec<u8>,
    qr: Option<(String, PathBuf)>,
    /// the selected instance in the debugger: 0 = the Game view, else a client id + 1
    pub inspect: u32,
    pub desync_word: u32,
    started: Option<Instant>,
    /// Players that joined from outside the editor (a phone, a browser, another Mac): seen in the host's peers.
    pub externals: Vec<External>,
    /// net.start adds one local client when there are none; `net.clients 0` (or any count) before the start turns that off
    pub auto_client: bool,
}

/// A peer of the host the editor did not start: id = EXTERNAL_ID + its slot.
pub struct External {
    pub slot: u32,
    pub name: String,
    pub platform: String,
    pub path: String,
    pub sim: Sim,
    applied: Option<Sim>,
    debug: Value,
    history: History,
}

pub const EXTERNAL_ID: u32 = 100;

/// The label a platform gets in the strip and the Players list.
fn platform_label(platform: &str) -> &'static str {
    match platform {
        "macos" => "Mac",
        "web" => "Browser",
        "android" => "Android",
        "ios" => "iPhone",
        "windows" => "Windows",
        "linux" => "Linux",
        "headless" => "Server",
        "editor" => "Editor",
        _ => "",
    }
}

impl Multiplayer {
    pub fn new(context: agpu::Context, project: PathBuf) -> Multiplayer {
        Multiplayer {
            on: false,
            role: Role::Host,
            clients: Vec::new(),
            next_id: 1,
            port: 0,
            context,
            project,
            view_debug: Value::Null,
            view_history: History::default(),
            paused: false,
            drive: None,
            add_kind: Kind::Local,
            add_device: None,
            add_preset: "Off".into(),
            last_sample: None,
            last_frame: None,
            readback_turn: 0,
            pixels: Vec::new(),
            qr: None,
            inspect: 0,
            desync_word: 0,
            started: None,
            externals: Vec::new(),
            auto_client: true,
        }
    }

    fn client(&mut self, id: u32) -> Option<&mut Client> {
        self.clients.iter_mut().find(|c| c.id == id)
    }

    /// The project's port (`sgpu.net.port`, default 27015).
    fn project_port(&self) -> u16 {
        std::fs::read_to_string(self.project.join("project.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v["sgpu"]["net"]["port"].as_u64())
            .map_or(27015, |p| p as u16)
    }

    /// The most players the project allows (`sgpu.players` or `sgpu.net.maxPlayers`, default 8).
    pub fn max_players(&self) -> usize {
        let v = std::fs::read_to_string(self.project.join("project.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
        v["sgpu"]["net"]["maxPlayers"].as_u64().or_else(|| v["sgpu"]["players"].as_u64()).map_or(8, |n| n as usize).clamp(2, 32)
    }
}

impl Drop for Multiplayer {
    fn drop(&mut self) {
        self.clients.clear();
    }
}

fn dirs_home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
}

/// This PC's address on the local network: the address the route to the internet leaves from (a UDP "connect" sends
/// nothing; it only picks the interface).
#[cfg(windows)]
pub fn lan_ip() -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    match socket.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified() => Some(ip.to_string()),
        _ => None,
    }
}

/// This Mac's address on the local network (the first IPv4 address of an up, non-loopback interface).
#[cfg(unix)]
pub fn lan_ip() -> Option<String> {
    let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
    // SAFETY: getifaddrs fills a list we free below
    if unsafe { libc::getifaddrs(&mut list) } != 0 {
        return None;
    }
    let mut found = None;
    let mut at = list;
    while !at.is_null() {
        // SAFETY: a node of the list
        let ifa = unsafe { &*at };
        if !ifa.ifa_addr.is_null() && (ifa.ifa_flags & libc::IFF_UP as u32) != 0 && (ifa.ifa_flags & libc::IFF_LOOPBACK as u32) == 0 {
            // SAFETY: a sockaddr of its family
            let family = unsafe { (*ifa.ifa_addr).sa_family } as i32;
            if family == libc::AF_INET {
                let sin = unsafe { &*(ifa.ifa_addr as *const libc::sockaddr_in) };
                let ip = std::net::Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
                let name = unsafe { std::ffi::CStr::from_ptr(ifa.ifa_name) }.to_string_lossy().to_string();
                // en0 (Wi-Fi / Ethernet) first; link-local addresses are no use to a phone
                if !ip.is_link_local() && (found.is_none() || name == "en0") {
                    found = Some(ip.to_string());
                    if name == "en0" {
                        break;
                    }
                }
            }
        }
        at = ifa.ifa_next;
    }
    // SAFETY: the list getifaddrs made
    unsafe { libc::freeifaddrs(list) };
    found
}

fn session_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("agpu-net-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn rgba_to_frame(w: u32, h: u32, mut pixels: Vec<u8>) -> Option<Arc<RenderImage>> {
    for p in pixels.chunks_exact_mut(4) {
        p.swap(0, 2); // GPUI's images are BGRA
    }
    let buffer = image::RgbaImage::from_raw(w, h, pixels)?;
    Some(Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)])))
}

/// Sets environment variables for one call (the runtime reads SGPU_* at load / join), then puts them back.
fn with_env<T>(vars: &[(&str, String)], f: impl FnOnce() -> T) -> T {
    let old: Vec<(String, Option<std::ffi::OsString>)> = vars.iter().map(|(k, _)| (k.to_string(), std::env::var_os(k))).collect();
    for (k, v) in vars {
        // SAFETY: the editor's UI thread; the runtime reads these synchronously inside f
        unsafe { std::env::set_var(k, v) };
    }
    let out = f();
    for (k, v) in old {
        match v {
            // SAFETY: as above
            Some(v) => unsafe { std::env::set_var(&k, v) },
            None => unsafe { std::env::remove_var(&k) },
        }
    }
    out
}

const BOT_KEYS: [u32; 5] = [87, 65, 83, 68, 32]; // W A S D Space

// ------------------------------------------------------------------------------------------------ the shell's side

impl Shell {
    pub(crate) fn net_commands(&self) -> Vec<crate::ext::CommandInfo> {
        let c = |id: &str, title: &str| crate::ext::CommandInfo { id: id.into(), title: title.into() };
        vec![
            c("net.toggle", "Multiplayer: Start / stop the session (the Game view hosts; local clients join)"),
            c("net.start", "Multiplayer: Start the session"),
            c("net.stop", "Multiplayer: Stop the session"),
            c("net.role host", "Multiplayer: The Game view hosts"),
            c("net.role client", "Multiplayer: The Game view is a client (a hidden host joins the session)"),
            c("net.clients 1", "Multiplayer: One extra local client"),
            c("net.clients 3", "Multiplayer: Three extra local clients"),
            c("net.add local", "Multiplayer: Add a client (local | native | web) [device id] [preset]"),
            c("net.add native", "Multiplayer: Add a native player process (headless sgpu-player)"),
            c("net.add web", "Multiplayer: Add a web client (headless Chrome on the served web export)"),
            c("net.remove", "Multiplayer: Remove the last client [id]"),
            c("net.sim all 4G", "Multiplayer: Network conditions for every client: 4G (net.sim ID|all PRESET | LAT JIT LOSS% DUP% KB/s)"),
            c("net.sim all Off", "Multiplayer: Perfect network for every client"),
            c("net.bot all on", "Multiplayer: Bots on for every client (random WASD / Space)"),
            c("net.bot all off", "Multiplayer: Bots off"),
            c("net.drive 0", "Multiplayer: The Game view's keys drive its own game (net.drive ID: a client)"),
            c("net.pause", "Multiplayer: Pause every instance"),
            c("net.resume", "Multiplayer: Resume every instance"),
            c("net.step", "Multiplayer: Step every instance one tick [N]"),
            c("net.desync", "Multiplayer: Inject a desync on a client [id] [word]"),
            c("net.qr", "Multiplayer: Write the join QR code to a PNG [path]"),
            c("net.report", "Multiplayer: Print the session (AGPU_NET {json})"),
        ]
    }

    pub(crate) fn net_command(&mut self, command: &str) -> bool {
        let (id, rest) = command.split_once(' ').map_or((command, ""), |(a, b)| (a, b.trim()));
        let args: Vec<&str> = rest.split_whitespace().collect();
        match id {
            "net.toggle" => {
                if self.net.on { self.net_stop() } else { self.net_start() }
            }
            "net.start" => self.net_start(),
            "net.stop" => self.net_stop(),
            "net.role" => {
                let role = if rest == "client" { Role::Client } else { Role::Host };
                if role != self.net.role {
                    let was = self.net.on;
                    if was {
                        self.net_stop();
                    }
                    self.net.role = role;
                    if was {
                        self.net_start();
                    }
                }
            }
            "net.clients" => {
                let want = rest.parse::<usize>().unwrap_or(1).min(7);
                self.net.auto_client = false;
                let locals = self.net.clients.iter().filter(|c| !c.host).count();
                for _ in locals..want {
                    self.net_add(self.net.add_kind, self.net.add_device.clone(), None);
                }
                while self.net.clients.iter().filter(|c| !c.host).count() > want {
                    let id = self.net.clients.iter().rev().find(|c| !c.host).map(|c| c.id).unwrap();
                    self.net_remove(id);
                }
            }
            "net.add" => {
                let kind = args.first().and_then(|k| Kind::parse(k)).unwrap_or(self.net.add_kind);
                let device = args.get(1).filter(|d| **d != "-" && crate::device_preview::devices().iter().any(|x| x.id == **d)).map(|d| d.to_string());
                let sim = args.get(2).and_then(|p| preset(p));
                self.net_add(kind, device, sim);
            }
            "net.remove" => {
                let id = args.first().and_then(|i| i.parse().ok()).or_else(|| self.net.clients.iter().rev().find(|c| !c.host).map(|c| c.id));
                if let Some(id) = id {
                    self.net_remove(id);
                }
            }
            "net.sim" => {
                let target = args.first().copied().unwrap_or("all");
                let sim = match args.len() {
                    2 => preset(args[1]),
                    6.. => {
                        let f = |i: usize| args[i].parse::<f32>().unwrap_or(0.0);
                        Some(Sim { latency_ms: f(1) as u32, jitter_ms: f(2) as u32, loss: f(3) / 100.0, duplicate: f(4) / 100.0, bandwidth: (f(5) * 1000.0) as u32 })
                    }
                    _ => None,
                };
                match sim {
                    Some(sim) => {
                        for c in self.net.clients.iter_mut().filter(|c| !c.host && (target == "all" || target.parse::<u32>().ok() == Some(c.id))) {
                            c.sim = sim;
                        }
                        // players from outside: the host's end of their link (what reaches them, and their acks)
                        for x in self.net.externals.iter_mut().filter(|x| target == "all" || target.parse::<u32>().ok() == Some(EXTERNAL_ID + x.slot) || target.eq_ignore_ascii_case(&x.name)) {
                            x.sim = sim;
                        }
                        if target == "all" {
                            self.net.add_preset = preset_name(&sim);
                        }
                    }
                    None => self.log("net", "error", "net.sim ID|all PRESET (Off, LAN, Wi-Fi, 4G, Bad mobile, Satellite) or net.sim ID|all LATENCY_MS JITTER_MS LOSS% DUP% KB/s".into()),
                }
            }
            "net.bot" => {
                let target = args.first().copied().unwrap_or("all");
                let on = args.get(1).is_none_or(|v| *v != "off");
                for c in self.net.clients.iter_mut().filter(|c| !c.host && (target == "all" || target.parse::<u32>().ok() == Some(c.id))) {
                    c.bot = on;
                    if !on {
                        if let Some(g) = c.game.as_mut() {
                            g.focus_lost();
                        }
                        c.bot_keys.clear();
                    }
                }
            }
            "net.drive" => {
                let id = rest.parse::<u32>().unwrap_or(0);
                self.net.drive = (id != 0 && self.net.clients.iter().any(|c| c.id == id && c.kind == Kind::Local)).then_some(id);
                if let Some(c) = self.net.drive.and_then(|id| self.net.client(id)) {
                    c.bot = false;
                    c.bot_keys.clear();
                    if let Some(g) = c.game.as_mut() {
                        g.focus_lost();
                    }
                }
                self.game.focus_lost();
            }
            "net.pause" => self.net_pause(true),
            "net.resume" => self.net_pause(false),
            "net.step" => self.net_step(rest.parse().unwrap_or(1)),
            "net.desync" => {
                let id = args.first().and_then(|i| i.parse().ok()).or_else(|| self.net.clients.iter().find(|c| !c.host && c.game.is_some()).map(|c| c.id));
                let word = args.get(1).and_then(|w| w.parse().ok()).unwrap_or(self.net.desync_word);
                self.net_desync(id, word);
            }
            "net.qr" => {
                let path = (!rest.is_empty()).then(|| PathBuf::from(rest));
                match self.net_qr_file() {
                    Some((text, file)) => {
                        let out = path.unwrap_or(file.clone());
                        if out != file {
                            let _ = std::fs::copy(&file, &out);
                        }
                        println!("AGPU_NET_QR {}", json!({ "text": text, "path": out }));
                        self.log("net", "info", format!("join QR ({text}) -> {}", out.display()));
                    }
                    None => self.log("net", "error", "net.qr: no session (net.start)".into()),
                }
            }
            "net.report" => self.net_report(),
            _ => return false,
        }
        true
    }

    /// While a session runs the Game view's game steps at most 60 times a second (a player's vsync pace); uncapped, a
    /// rollback game re-simulates on every editor frame. AGPU_NET_FPS=N changes it, 0 = uncapped.
    pub(crate) fn net_frame_interval(&self) -> Option<Duration> {
        if !self.net.on {
            return None;
        }
        let fps = std::env::var("AGPU_NET_FPS").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(60.0);
        (fps > 0.0).then(|| Duration::from_secs_f64(1.0 / fps * 0.97))
    }

    /// The address phones and other machines join: LAN IP and port.
    pub(crate) fn net_join_address(&self) -> Option<String> {
        if !self.net.on || self.net.port == 0 {
            return None;
        }
        let host = if self.net.role == Role::Host { &self.net.view_debug } else { self.net.clients.iter().find(|c| c.host).map_or(&Value::Null, |c| &c.debug) };
        if let Some(address) = host["address"].as_str().filter(|a| !a.is_empty() && !a.starts_with("127.")) {
            return Some(address.to_string());
        }
        Some(format!("{}:{}", lan_ip().unwrap_or_else(|| "127.0.0.1".into()), self.net.port))
    }

    /// The room code, once the host's library reports one (transport's rooms).
    fn net_room(&self) -> Option<String> {
        let host = if self.net.role == Role::Host { &self.net.view_debug } else { self.net.clients.iter().find(|c| c.host).map_or(&Value::Null, |c| &c.debug) };
        host["room"].as_str().filter(|r| !r.is_empty()).map(str::to_string)
    }

    /// What the QR code says: the served web export with ?join=, else the address itself.
    pub(crate) fn net_join_link(&self) -> Option<String> {
        let address = self.net_join_address()?;
        let join = self.net_room().unwrap_or(address.clone());
        let base = std::fs::read_to_string(self.project.root.join("project.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v["sgpu"]["net"]["joinUrl"].as_str().or(v["sgpu"]["net"]["join_url"].as_str()).filter(|u| u.starts_with("http")).map(str::to_string));
        // a web export served by the editor wins: the QR then opens this machine's page (export.serve lan)
        let base = self.export.served_lan_url().or_else(|| self.export.served_url().map(|u| u.replace("localhost", &lan_ip().unwrap_or("localhost".into())).replace("127.0.0.1", &lan_ip().unwrap_or("127.0.0.1".into())))).or(base);
        let host = if self.net.role == Role::Host { &self.net.view_debug } else { self.net.clients.iter().find(|c| c.host).map_or(&Value::Null, |c| &c.debug) };
        Some(match base {
            // a joinUrl that ends in "=" (".../?join=") takes the code as it is
            Some(base) if base.ends_with('=') => format!("{base}{join}"),
            Some(base) if base.contains("{code}") => base.replace("{code}", &join),
            // a page URL (".../index.html") takes "?join=" right after it; a folder URL gets "/?join="
            Some(base) if base.contains('?') => format!("{base}&join={join}"),
            Some(base) if base.rsplit('/').next().is_some_and(|last| last.contains('.')) => format!("{base}?join={join}"),
            Some(base) => format!("{}/?join={join}", base.trim_end_matches('/')),
            // the room's own link (project "sgpu.net.join_url", default agpu://join/CODE), else the address
            None => host["link"].as_str().filter(|l| !l.is_empty()).map_or(join, str::to_string),
        })
    }

    fn net_qr_file(&mut self) -> Option<(String, PathBuf)> {
        let text = self.net_join_link()?;
        if self.net.qr.as_ref().is_none_or(|(t, _)| *t != text) {
            let qr = crate::qr::encode(&text)?;
            // a new file per text: the panel's image node caches by path
            let path = session_dir().join(format!("join-{:016x}.png", crate::multiplayer::hash(&text)));
            qr.to_rgba(6).save(&path).ok()?;
            self.net.qr = Some((text, path));
        }
        self.net.qr.clone()
    }

    fn net_start(&mut self) {
        if self.net.on {
            return;
        }
        let Some(host) = api::host() else {
            self.log("net", "error", "this library has no sg_net_host".into());
            return;
        };
        let base = self.net.project_port();
        self.net.view_history = History::default();
        let host_game = match self.net.role {
            Role::Host => self.game.handle(),
            Role::Client => {
                // a hidden host game of the same project: the Game view joins it
                let mut c = Client::new(0, Kind::Local);
                c.host = true;
                c.name = "Host".into();
                c.bot = false;
                match with_env(&[("SGPU_AUDIO_SILENT", "1".into())], || agpu::Game::load(&self.net.context, &self.net.project, false)) {
                    Ok(game) => {
                        c.view = agpu::View::offscreen(&self.net.context, 320, 180).ok();
                        c.game = Some(game);
                    }
                    Err(e) => {
                        self.log("net", "error", format!("the host game did not load: {e}"));
                        return;
                    }
                }
                let h = c.handle().unwrap();
                self.net.clients.insert(0, c);
                h
            }
        };
        if let Some(f) = api::set_name() {
            let name = CString::new(if self.net.role == Role::Host { "Editor (host)" } else { "Host" }).unwrap();
            // SAFETY: a live game, a nul-terminated name
            unsafe { f(host_game, name.as_ptr()) };
            mark_editor(host_game);
        }
        // the project's port, else the next free one (another session or test may hold it). A room (transport): UDP +
        // browser signalling + LAN announce, with a join code; else plain UDP.
        let mut port = 0;
        let mut why = String::new();
        // one certificate for the page and the host's wss: the LAN https server's (if it exists), so a browser trusts once
        let tls = dirs_home().join(".sgpu/lan-tls");
        let tls_env: Vec<(&str, String)> = if tls.join("cert.pem").exists() && std::env::var_os("SGPU_NET_TLS_CERT").is_none() {
            vec![("SGPU_NET_TLS_CERT", tls.join("cert.pem").display().to_string()), ("SGPU_NET_TLS_KEY", tls.join("key.pem").display().to_string())]
        } else {
            Vec::new()
        };
        if let Some(host_room) = api::host_room() {
            let name = CString::new(format!("{} (editor)", self.project.name)).unwrap_or_default();
            let desc = SgNetRoomDesc { size: std::mem::size_of::<SgNetRoomDesc>() as u32, flags: 0, port: base, reserved: 0, max_players: 0, name: name.as_ptr() };
            // SAFETY: a live game, a sg_net_room_desc whose name outlives the call
            if with_env(&tls_env, || unsafe { host_room(host_game, &desc) }) == 0 {
                port = debug_json(host_game).and_then(|d| d["port"].as_u64()).map_or(base, |p| p as u16);
            } else {
                why = last_error();
            }
        } else {
            for p in base..base.saturating_add(16) {
                // SAFETY: a live game
                if unsafe { host(host_game, p) } == 0 {
                    port = p;
                    break;
                }
                why = last_error();
            }
        }
        if port == 0 {
            self.log("net", "error", format!("could not host on UDP ports {base}..{}: {why}", base + 15));
            self.net.clients.retain(|c| !c.host);
            return;
        }
        self.net.port = port;
        self.net.on = true;
        // the room's code and address right away (web clients and the QR need them before the first sample)
        let first = debug_json(host_game).unwrap_or(Value::Null);
        match self.net.role {
            Role::Host => self.net.view_debug = first,
            Role::Client => {
                if let Some(c) = self.net.clients.iter_mut().find(|c| c.host) {
                    c.debug = first;
                }
            }
        }
        self.net.started = Some(Instant::now());
        self.log("net", "info", format!("session: hosting on UDP {port} ({})", self.net_join_address().unwrap_or_default()));
        if self.net.role == Role::Client {
            self.net_join_view();
        }
        if self.net.auto_client && self.net.clients.iter().all(|c| c.host) {
            self.net_add(self.net.add_kind, self.net.add_device.clone(), None);
        }
        let ids: Vec<u32> = self.net.clients.iter().filter(|c| !c.host && !c.running()).map(|c| c.id).collect();
        for id in ids {
            self.net_launch(id);
        }
        self.run_command("view.show.editor/viewport");
        self.run_command("view.show.editor/network");
        if !self.playing && !self.net.paused {
            self.run_command("editor.play");
        }
    }

    fn net_join_view(&mut self) {
        let (Some(join), Some(set_name)) = (api::join(), api::set_name()) else { return };
        let g = self.game.handle();
        let name = CString::new("Editor").unwrap();
        let addr = CString::new("127.0.0.1").unwrap();
        // SAFETY: a live game, nul-terminated strings
        unsafe { set_name(g, name.as_ptr()) };
        mark_editor(g);
        if unsafe { join(g, addr.as_ptr(), self.net.port) } != 0 {
            let e = last_error();
            self.log("net", "error", format!("the Game view could not join: {e}"));
        }
    }

    fn net_stop(&mut self) {
        if !self.net.on {
            return;
        }
        if let Some(f) = api::leave() {
            // SAFETY: a live game
            unsafe { f(self.game.handle()) };
        }
        for c in &mut self.net.clients {
            c.stop();
        }
        self.net.clients.retain(|c| !c.host);
        for c in &mut self.net.clients {
            c.frame = None;
        }
        self.net.on = false;
        self.net.port = 0;
        self.net.drive = None;
        self.net.view_debug = Value::Null;
        if self.net.paused {
            self.net_pause(false);
        }
        self.log("net", "info", "session stopped".into());
    }

    fn net_add(&mut self, kind: Kind, device: Option<String>, sim: Option<Sim>) {
        let players = self.net.clients.iter().filter(|c| !c.host).count();
        if players >= 7 {
            self.log("net", "warn", "at most 7 extra clients in the editor".into());
            return;
        }
        if players + 1 >= self.net.max_players() {
            self.log("net", "warn", format!("the project allows {} players (sgpu.players): the host would refuse another", self.net.max_players()));
        }
        let id = self.net.next_id;
        self.net.next_id += 1;
        let mut c = Client::new(id, kind);
        c.device = device;
        c.sim = sim.or_else(|| preset(&self.net.add_preset)).unwrap_or_default();
        self.net.clients.push(c);
        if self.net.on {
            self.net_launch(id);
        }
    }

    fn net_remove(&mut self, id: u32) {
        if let Some(at) = self.net.clients.iter().position(|c| c.id == id && !c.host) {
            let mut c = self.net.clients.remove(at);
            c.stop();
            if self.net.drive == Some(id) {
                self.net.drive = None;
            }
        }
    }

    /// The tile's render size: a device's aspect (portrait, 360 px tall) or 16:9.
    fn net_tile_size(device: Option<&str>) -> (u32, u32) {
        match device.and_then(|d| crate::device_preview::devices().into_iter().find(|x| x.id == d)) {
            Some(dev) => {
                let (w, h) = dev.pixels(false);
                ((360.0 * w as f32 / h as f32).round() as u32 & !1, 360)
            }
            None => (384, 216),
        }
    }

    fn net_launch(&mut self, id: u32) {
        let port = self.net.port;
        let project = self.net.project.clone();
        let context = self.net.context.clone();
        let web_url = self.export.served_url();
        // browsers join by the room's code (WebSocket signalling on the host, then WebRTC); else by address
        let web_join = self.net_room().unwrap_or(format!("127.0.0.1:{port}"));
        let Some(c) = self.net.client(id) else { return };
        let sim = c.sim;
        match c.kind {
            Kind::Local => {
                let (w, h) = Shell::net_tile_size(c.device.as_deref());
                // the SGPU_NET_SIM_* fallback (uplink only) when the library has no sg_net_set_sim
                let mut env = vec![("SGPU_AUDIO_SILENT", "1".to_string())];
                if api::set_sim().is_none() && !sim.off() {
                    env.push(("SGPU_NET_SIM_LATENCY_MS", sim.latency_ms.to_string()));
                    env.push(("SGPU_NET_SIM_JITTER_MS", sim.jitter_ms.to_string()));
                    env.push(("SGPU_NET_SIM_LOSS", sim.loss.to_string()));
                }
                let name = c.name.clone();
                let result = with_env(&env, || {
                    let game = agpu::Game::load(&context, &project, false)?;
                    let view = agpu::View::offscreen(&context, w, h)?;
                    if let Some(f) = api::set_name() {
                        let n = CString::new(name).unwrap();
                        // SAFETY: a live game, a nul-terminated name
                        unsafe { f(game.handle(), n.as_ptr()) };
                        mark_editor(game.handle());
                    }
                    let addr = CString::new("127.0.0.1").unwrap();
                    let join = api::join().ok_or_else(|| agpu::Error { code: -1, message: "no sg_net_join".into(), diagnostics: String::new() })?;
                    // SAFETY: as above
                    if unsafe { join(game.handle(), addr.as_ptr(), port) } != 0 {
                        return Err(agpu::Error { code: -1, message: last_error(), diagnostics: String::new() });
                    }
                    Ok((game, view))
                });
                match result {
                    Ok((game, view)) => {
                        if let Some(dev) = c.device.as_deref().and_then(|d| crate::device_preview::devices().into_iter().find(|x| x.id == d)) {
                            crate::device_preview::set_view_display(&view, &dev, w, h);
                        }
                        c.game = Some(game);
                        c.view = Some(view);
                        c.status = "joining".into();
                        if api::set_sim().is_none() && !sim.off() {
                            c.sim_applied = Some((sim, u32::MAX));
                        }
                    }
                    Err(e) => c.status = format!("did not start: {e}"),
                }
            }
            Kind::Native => {
                let repo = crate::project::repo();
                let exe = repo.join("build/sgpu-player");
                let dir = session_dir().join(format!("client-{id}"));
                let _ = std::fs::create_dir_all(&dir);
                let mut cmd = Command::new(&exe);
                cmd.arg(&project).args(["--headless", "--realtime", "--frames", "100000000", "--width", "384", "--height", "216", "--join"]).arg(format!("127.0.0.1:{port}")).args(["--name", &c.name.clone()]).arg("--screenshots").arg(dir.join("s"));
                cmd.env("SGPU_AUDIO_BACKEND", "null").env("SGPU_AUDIO_SILENT", "1");
                if !sim.off() {
                    cmd.env("SGPU_NET_SIM_LATENCY_MS", sim.latency_ms.to_string()).env("SGPU_NET_SIM_JITTER_MS", sim.jitter_ms.to_string()).env("SGPU_NET_SIM_LOSS", sim.loss.to_string());
                }
                cmd.current_dir(&repo).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
                match cmd.spawn() {
                    Ok(mut child) => {
                        c.lines = Some(crate::export_panel::read_lines(&mut child));
                        c.child = Some(child);
                        c.shot_dir = Some(dir);
                        c.status = "starting sgpu-player".into();
                    }
                    Err(e) => c.status = format!("{} did not start: {e}", exe.display()),
                }
            }
            Kind::Web => {
                let Some(url) = web_url else {
                    c.status = "export the project for the web and Serve it first (Export panel)".into();
                    return;
                };
                let repo = crate::project::repo();
                let dir = session_dir().join(format!("client-{id}"));
                let _ = std::fs::create_dir_all(&dir);
                let shot = dir.join("web.png");
                let (w, h) = Shell::net_tile_size(c.device.as_deref());
                let mut cmd = Command::new("node");
                cmd.arg(repo.join("editor-rs/tools/net/web-client.mjs")).arg("--url").arg(&url).args(["--join", &web_join, "--name", &c.name.clone(), "--size", &format!("{w}x{h}")]).arg("--shot").arg(&shot);
                if !sim.off() {
                    cmd.args(["--latency", &sim.latency_ms.to_string(), "--loss", &sim.loss.to_string()]);
                }
                cmd.current_dir(&repo).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
                match cmd.spawn() {
                    Ok(mut child) => {
                        c.lines = Some(crate::export_panel::read_lines(&mut child));
                        c.child = Some(child);
                        c.shot = Some(shot);
                        c.status = "starting headless Chrome".into();
                    }
                    Err(e) => c.status = format!("node did not start: {e}"),
                }
            }
        }
    }

    fn net_pause(&mut self, paused: bool) {
        self.net.paused = paused;
        self.game.set_paused(paused);
        self.playing = !paused;
        for c in &mut self.net.clients {
            if let Some(g) = c.game.as_mut() {
                g.set_paused(paused);
            }
            if paused {
                if let Some(g) = c.game.as_mut() {
                    g.focus_lost();
                }
                c.bot_keys.clear();
            }
        }
    }

    /// One tick (or n) on every in-process instance, paused.
    fn net_step(&mut self, ticks: u32) {
        if !self.net.paused {
            self.net_pause(true);
        }
        let Some(step) = api::step() else {
            self.log("net", "error", "this library has no sg_game_step".into());
            return;
        };
        let mut games = vec![self.game.handle()];
        games.extend(self.net.clients.iter().filter_map(Client::handle));
        // tick by tick across all instances, so their input exchange interleaves as it would live
        for _ in 0..ticks.max(1) {
            for &g in &games {
                // SAFETY: live games
                unsafe { step(g, 1) };
            }
        }
    }

    fn net_desync(&mut self, id: Option<u32>, word: u32) {
        let Some(perturb) = api::perturb() else {
            self.log("net", "error", "this library has no sg_rollback_debug_perturb (rollback's debug call)".into());
            return;
        };
        match id.and_then(|id| self.net.client(id)).and_then(|c| c.handle().map(|h| (h, c.name.clone()))) {
            Some((g, name)) => {
                // SAFETY: a live game
                unsafe { perturb(g, word, 0xDEAD_BEEF) };
                self.log("net", "warn", format!("desync injected on {name}: rollback state word {word} set to 0xDEADBEEF"));
            }
            None => self.log("net", "error", "net.desync: no running local client".into()),
        }
    }

    /// The Game view's key: to the driven client, or its own game.
    pub(crate) fn route_key(&mut self, code: u32, down: bool) {
        if let Some(id) = self.net.drive {
            if let Some(g) = self.net.client(id).and_then(|c| c.game.as_mut()) {
                g.key(code, down);
                return;
            }
        }
        self.game.key(code, down);
    }

    /// Once a frame, after the Game view's step: every client advances and renders; one picture is read back; four
    /// times a second every instance's numbers are sampled.
    pub(crate) fn net_tick(&mut self, window: &mut Window) {
        if !self.net.on {
            return;
        }
        let now = Instant::now();
        let dt = self.net.last_frame.map_or(1.0 / 60.0, |t| (now - t).as_secs_f64()).min(0.25);
        self.net.last_frame = Some(now);
        let paused = self.net.paused;

        // bots, then each in-process game's frame
        for c in &mut self.net.clients {
            if c.bot && !paused && c.game.is_some() && c.bot_next.is_none_or(|t| now >= t) {
                let r = c.rand();
                let next: Vec<u32> = BOT_KEYS.iter().enumerate().filter(|(i, _)| (r >> (i * 3)) & 7 < if *i == 4 { 1 } else { 3 }).map(|(_, k)| *k).collect();
                let g = c.game.as_mut().unwrap();
                for k in c.bot_keys.iter().filter(|k| !next.contains(k)) {
                    g.key(*k, false);
                }
                for k in next.iter().filter(|k| !c.bot_keys.contains(k)) {
                    g.key(*k, true);
                }
                c.bot_keys = next;
                c.bot_next = Some(now + Duration::from_millis(250 + (r >> 40) % 700));
            }
            if let (Some(game), Some(view)) = (c.game.as_mut(), c.view.as_mut()) {
                if let Err(e) = game.update(dt).and_then(|_| game.render(view)) {
                    c.status = format!("error: {e}");
                }
            }
        }
        // one picture a frame, in turn (a blocking readback; small views)
        let locals: Vec<usize> = (0..self.net.clients.len()).filter(|&i| self.net.clients[i].view.is_some()).collect();
        if !locals.is_empty() {
            let i = locals[self.net.readback_turn % locals.len()];
            self.net.readback_turn += 1;
            let mut pixels = std::mem::take(&mut self.net.pixels);
            let c = &mut self.net.clients[i];
            let view = c.view.as_ref().unwrap();
            let (w, h) = view.size();
            pixels.resize(w as usize * h as usize * 4, 0);
            if view.read_pixels(&mut pixels).is_ok() {
                if let Some(frame) = rgba_to_frame(w, h, pixels.clone()) {
                    if let Some(old) = c.frame.replace(frame) {
                        let _ = window.drop_image(old);
                    }
                }
            }
            self.net.pixels = pixels;
        }
        // native / web: their output lines and newest pictures
        for c in &mut self.net.clients {
            if let Some(lines) = &c.lines {
                while let Ok(line) = lines.try_recv() {
                    if let Some(json) = line.strip_prefix("AGPU_NET_CLIENT ") {
                        if let Ok(v) = serde_json::from_str::<Value>(json) {
                            if let Some(s) = v["status"].as_str() {
                                c.status = s.to_string();
                            }
                            if v["debug"].is_object() {
                                c.debug = v["debug"].clone();
                            }
                        }
                    } else if line.contains("net:") || line.contains("error") {
                        c.status = line.chars().take(120).collect();
                    }
                }
            }
            if let Some(child) = c.child.as_mut() {
                if let Ok(Some(code)) = child.try_wait() {
                    c.status = format!("exited ({code})");
                    c.child = None;
                }
            }
            if let Some(dir) = &c.shot_dir {
                // sgpu-player --screenshots PREFIX: PREFIXnnn.png, one a second
                if let Ok(entries) = std::fs::read_dir(dir) {
                    if let Some(newest) = entries.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "png")).max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok()) {
                        c.shot = Some(newest.path());
                    }
                }
            }
            if c.kind != Kind::Local {
                if let Some(path) = c.shot.clone() {
                    let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                    if mtime.is_some() && mtime != c.shot_mtime {
                        if let Ok(picture) = image::open(&path) {
                            let rgba = picture.to_rgba8();
                            let (w, h) = rgba.dimensions();
                            if let Some(frame) = rgba_to_frame(w, h, rgba.into_raw()) {
                                if let Some(old) = c.frame.replace(frame) {
                                    let _ = window.drop_image(old);
                                }
                                c.shot_mtime = mtime;
                            }
                        }
                    }
                }
            }
        }

        if self.net.last_sample.is_some_and(|t| now - t < Duration::from_millis(250)) {
            return;
        }
        self.net.last_sample = Some(now);
        self.net_sample();
        let _ = self.net_qr_file();
    }

    /// Numbers of every instance, network conditions applied where they changed.
    fn net_sample(&mut self) {
        let view_game = self.game.handle();
        let fallback = |g: *mut c_void| -> Value {
            game_stats(g).map_or(Value::Null, |s| json!({ "role": match s.net_role { 1 => "host", 2 => "client", _ => "offline" }, "rtt_ms": s.net_rtt_ms, "players": s.player_count, "tick": s.tick }))
        };
        self.net.view_debug = debug_json(view_game).unwrap_or_else(|| fallback(view_game));
        let d = self.net.view_debug.clone();
        self.net.view_history.sample(&d);
        for c in &mut self.net.clients {
            if let Some(g) = c.handle() {
                c.debug = debug_json(g).unwrap_or_else(|| fallback(g));
                let state = c.debug["state"].as_str().unwrap_or(match c.debug["role"].as_str() {
                    Some("client") | Some("host") => "connected",
                    _ => "offline",
                });
                c.status = format!("{} {}", c.debug["role"].as_str().unwrap_or("?"), state);
            }
            let d = c.debug.clone();
            if !d.is_null() {
                c.history.sample(&d);
            }
        }
        // native / web clients run in other processes: their link as the host sees it (the peer with their name)
        let host_debug = if self.net.role == Role::Host { self.net.view_debug.clone() } else { self.net.clients.iter().find(|c| c.host).map_or(Value::Null, |c| c.debug.clone()) };
        for c in self.net.clients.iter_mut().filter(|c| c.kind != Kind::Local && c.child.is_some()) {
            if let Some(p) = host_debug["peers"].as_array().and_then(|ps| ps.iter().find(|p| p["name"] == c.name.as_str())) {
                let mut d = p.clone();
                d["role"] = json!("client");
                d["state"] = json!("connected");
                // the host's in / out are the client's out / in
                let swap = |d: &mut Value, a: &str, b: &str| {
                    let (x, y) = (d[a].clone(), d[b].clone());
                    d[a] = y;
                    d[b] = x;
                };
                swap(&mut d, "bps_in", "bps_out");
                swap(&mut d, "loss_in", "loss_out");
                c.status = format!("client connected ({}, {})", p["platform"].as_str().unwrap_or(c.kind.name()), p["path"].as_str().unwrap_or("?"));
                c.history.sample(&d);
                c.debug = d;
            }
        }
        // players from outside the editor: every host peer that is none of ours (nor the Game view, in client role)
        let ours: Vec<String> = self.net.clients.iter().map(|c| c.name.clone()).chain(std::iter::once("Editor".to_string())).collect();
        let mut seen = Vec::new();
        for p in host_debug["peers"].as_array().into_iter().flatten() {
            let (Some(slot), Some(name)) = (p["slot"].as_u64().map(|s| s as u32), p["name"].as_str()) else { continue };
            if ours.iter().any(|o| o == name) || slot == 0 {
                continue;
            }
            seen.push(slot);
            let at = match self.net.externals.iter().position(|x| x.slot == slot && x.name == name) {
                Some(at) => at,
                None => {
                    self.net.externals.retain(|x| x.slot != slot);
                    self.net.externals.push(External { slot, name: name.to_string(), platform: String::new(), path: String::new(), sim: Sim::default(), applied: None, debug: Value::Null, history: History::default() });
                    self.net.externals.len() - 1
                }
            };
            let x = &mut self.net.externals[at];
            x.platform = p["platform"].as_str().unwrap_or("").to_string();
            x.path = p["path"].as_str().unwrap_or("").to_string();
            let mut d = p.clone();
            d["role"] = json!("client");
            d["state"] = json!("connected");
            for (a, b) in [("bps_in", "bps_out"), ("loss_in", "loss_out")] {
                let (u, v) = (d[a].clone(), d[b].clone());
                d[a] = v;
                d[b] = u;
            }
            x.history.sample(&d);
            x.debug = d;
        }
        self.net.externals.retain(|x| seen.contains(&x.slot));
        self.net.externals.sort_by_key(|x| x.slot);
        // conditions: the client's end (slot 0 = its link to the host) and the host's end of that client's link
        let Some(set_sim) = api::set_sim() else {
            // without sg_net_set_sim the SGPU_NET_SIM_* variables apply at a join: a changed preset rejoins the client
            let port = self.net.port;
            for c in self.net.clients.iter_mut().filter(|c| !c.host && c.kind == Kind::Local) {
                let applied = c.sim_applied.map_or(Sim::default(), |a| a.0);
                let (Some(g), Some(leave), Some(join)) = (c.handle(), api::leave(), api::join()) else { continue };
                if applied == c.sim {
                    continue;
                }
                let sim = c.sim;
                let env = vec![("SGPU_NET_SIM_LATENCY_MS", sim.latency_ms.to_string()), ("SGPU_NET_SIM_JITTER_MS", sim.jitter_ms.to_string()), ("SGPU_NET_SIM_LOSS", sim.loss.to_string())];
                let addr = CString::new("127.0.0.1").unwrap();
                // SAFETY: a live game, a nul-terminated address
                with_env(&env, || unsafe {
                    leave(g);
                    join(g, addr.as_ptr(), port)
                });
                c.sim_applied = Some((sim, u32::MAX));
                c.status = "rejoining with new conditions".into();
            }
            return;
        };
        let host = if self.net.role == Role::Host { Some(view_game) } else { self.net.clients.iter().find(|c| c.host).and_then(Client::handle) };
        // an outside player: only the host's end (what it sends that player); RTT still shows the whole delay
        if let Some(h) = host {
            for x in self.net.externals.iter_mut().filter(|x| x.applied != Some(x.sim)) {
                let raw = x.sim.raw();
                // SAFETY: a live game, a sg_net_sim or null
                unsafe { set_sim(h, x.slot as i32, if x.sim.off() { std::ptr::null() } else { &raw }) };
                x.applied = Some(x.sim);
            }
        }
        for c in self.net.clients.iter_mut().filter(|c| !c.host) {
            // a native / web client (another process): its slot as the host lists it; only the host's end is set here
            let Some(slot) = c.debug["slot"].as_u64().map(|s| s as u32).filter(|s| *s > 0) else { continue };
            if c.sim_applied == Some((c.sim, slot)) {
                continue;
            }
            let raw = c.sim.raw();
            let ptr = if c.sim.off() { std::ptr::null() } else { &raw as *const SgNetSim };
            if let Some(g) = c.handle() {
                // SAFETY: live games, a sg_net_sim or null
                unsafe { set_sim(g, 0, ptr) };
            }
            if let Some(h) = host {
                unsafe { set_sim(h, slot as i32, ptr) };
            }
            c.sim_applied = Some((c.sim, slot));
        }
    }

    pub(crate) fn net_report(&self) {
        let clients: Vec<Value> = self
            .net
            .clients
            .iter()
            .map(|c| json!({ "id": c.id, "name": c.name, "kind": c.kind.name(), "host": c.host, "device": c.device, "bot": c.bot, "preset": preset_name(&c.sim), "status": c.status, "picture": c.frame.is_some(), "debug": c.debug }))
            .collect();
        println!(
            "AGPU_NET {}",
            json!({ "on": self.net.on, "role": format!("{:?}", self.net.role).to_lowercase(), "port": self.net.port, "address": self.net_join_address(), "link": self.net_join_link(), "paused": self.net.paused, "drive": self.net.drive, "view": self.net.view_debug, "clients": clients, "externals": self.net.externals.iter().map(|x| json!({ "id": EXTERNAL_ID + x.slot, "slot": x.slot, "name": x.name, "platform": x.platform, "label": platform_label(&x.platform), "path": x.path, "preset": preset_name(&x.sim), "rtt_ms": x.debug["rtt_ms"], "loss_in": x.debug["loss_in"], "loss_out": x.debug["loss_out"] })).collect::<Vec<_>>(), "api": api_report() })
        );
    }

    // -------------------------------------------------------------------------------------------- the panel

    pub(crate) fn net_tree(&self) -> Value {
        let on = self.net.on;
        let mut children = vec![
            json!({ "t": "row", "gap": 6, "children": [
                { "t": "button", "id": "toggle", "text": if on { "Stop session" } else { "Start session" }, "style": if on { "danger" } else { "primary" } },
                { "t": "button", "id": "pause", "text": if self.net.paused { "Resume all" } else { "Pause all" }, "style": "ghost" },
                { "t": "button", "id": "step", "text": "Step tick", "style": "ghost" },
                { "t": "spacer" },
                { "t": "text", "style": "dim", "text": if on { format!("UDP {}  ·  {} players", self.net.port, 1 + self.net.clients.iter().filter(|c| !c.host && c.running()).count()) } else { "Offline".into() } }
            ] }),
            json!({ "t": "dropdown", "id": "role", "label": "Game view", "options": ["Game view hosts", "Game view is a client"], "value": if self.net.role == Role::Host { "Game view hosts" } else { "Game view is a client" } }),
        ];
        // adding clients
        let mut devices = vec!["No device frame".to_string()];
        devices.extend(crate::device_preview::devices().iter().map(|d| d.name.clone()));
        let device_name = self.net.add_device.as_deref().and_then(|id| crate::device_preview::devices().into_iter().find(|d| d.id == id)).map_or("No device frame".into(), |d| d.name);
        children.push(json!({ "t": "row", "gap": 6, "children": [
            { "t": "button", "id": "add", "text": "Add client" },
            { "t": "dropdown", "id": "add-kind", "options": ["local", "native", "web"], "value": self.net.add_kind.name() },
            { "t": "dropdown", "id": "add-device", "options": devices, "value": device_name }
        ] }));
        children.push(json!({ "t": "row", "gap": 6, "children": [
            { "t": "text", "style": "dim", "text": "Network" },
            { "t": "dropdown", "id": "add-preset", "options": PRESETS.iter().map(|p| p.0).collect::<Vec<_>>(), "value": self.net.add_preset },
            { "t": "button", "id": "all-preset", "text": "Apply to all", "style": "ghost" }
        ] }));
        if !api::set_sim().is_some() {
            children.push(json!({ "t": "text", "style": "dim", "text": "This library has no sg_net_set_sim: conditions go in at a client's join (uplink only; latency, jitter, loss)." }));
        }

        // join from a phone / browser
        if on {
            let address = self.net_join_address().unwrap_or_default();
            let link = self.net_join_link().unwrap_or_default();
            let qr = self.net.qr.as_ref().map(|q| q.1.clone());
            let mut join = vec![
                json!({ "t": "value", "label": "Address", "text": address, "style": "live" }),
                json!({ "t": "value", "label": "Room", "text": self.net_room().unwrap_or("(LAN: join by address)".into()) }),
                json!({ "t": "value", "label": "Link", "text": link }),
            ];
            if !self.export.serving() {
                join.push(json!({ "t": "text", "style": "dim", "text": "For browsers: export for the web and Serve it (Export panel); the QR then opens the page with ?join=." }));
            }
            if self.net_join_link().is_some_and(|l| l.starts_with("http://") && !l.contains("://localhost") && !l.contains("://127.")) {
                join.push(json!({ "t": "value", "label": "Browsers", "style": "warn", "text": "other devices need https (plain http on a LAN address: no WebGPU). Serve with export.serve lan (https, self-signed: accept once per device), use the localhost link on this Mac, a deployed https build (sgpu.net.joinUrl), or the native / phone apps." }));
            }
            if self.net_join_link().is_some_and(|l| l.starts_with("https://")) && self.export.served_lan_url().is_some() {
                join.push(json!({ "t": "text", "style": "dim", "text": format!("Self-signed https: each device accepts the certificate once for the page, and once for the game host at https://{}/ (same certificate). iOS Safari is unreliable with self-signed certificates.", self.net_join_address().unwrap_or_default()) }));
            }
            join.push(json!({ "t": "text", "style": "dim", "text": "Run on phone joins this session by itself while it runs." }));
            if let Some(qr) = qr {
                join.insert(0, json!({ "t": "image", "path": qr, "height": 150 }));
            }
            children.push(json!({ "t": "section", "id": "join", "title": "Join from a phone or browser", "children": join }));
        }

        // the players
        let mut rows = Vec::new();
        rows.push(self.net_instance_rows(0, if self.net.role == Role::Host { "Game view (host)" } else { "Game view (client)" }, "editor", &self.net.view_debug.clone(), None));
        let ids: Vec<u32> = self.net.clients.iter().map(|c| c.id).collect();
        for id in ids {
            let c = self.net.clients.iter().find(|c| c.id == id).unwrap();
            let label = format!("{}{}", c.name, if c.host { " (host)" } else { "" });
            let kind = c.kind.name();
            let debug = c.debug.clone();
            rows.push(self.net_instance_rows(id, &label, kind, &debug, Some(id)));
        }
        for x in &self.net.externals {
            let id = EXTERNAL_ID + x.slot;
            let label = platform_label(&x.platform);
            rows.push(json!({ "t": "column", "gap": 2, "children": [
                { "t": "row", "gap": 6, "children": [
                    { "t": "button", "id": format!("inspect.{id}"), "text": x.name, "style": if self.net.inspect == id { "primary" } else { "ghost" } },
                    { "t": "badge", "text": if label.is_empty() { "outside" } else { label }, "color": match x.platform.as_str() { "web" => "orange", "android" => "green", "ios" => "gray", _ => "purple" } },
                    { "t": "badge", "text": if x.path.is_empty() { "udp" } else { x.path.as_str() }, "color": match x.path.as_str() { "webrtc" => "orange", "relay" => "red", _ => "green" } },
                    { "t": "text", "style": "dim", "text": format!("slot {} · id {id}", x.slot) }
                ] },
                { "t": "row", "gap": 6, "children": [
                    { "t": "text", "style": "mono", "text": format!("{:>4.0} ms {:>4.1}% {:>6.1}/{:<6.1} kB/s", x.history.rtt.last(), x.history.loss.last(), x.history.kbps_in.last(), x.history.kbps_out.last()) },
                    { "t": "spark", "values": x.history.rtt.values(), "min": 0, "color": "blue", "width": 80 }
                ] },
                { "t": "row", "gap": 6, "children": [
                    { "t": "dropdown", "id": format!("preset.{id}"), "options": PRESETS.iter().map(|p| p.0).chain(std::iter::once("Custom")).collect::<Vec<_>>(), "value": preset_name(&x.sim) },
                    { "t": "text", "style": "dim", "text": "host's end of the link" }
                ] }
            ] }));
        }
        children.push(json!({ "t": "section", "id": "players", "title": format!("Players ({})", 1 + self.net.clients.iter().filter(|c| !c.host).count() + self.net.externals.len()), "children": rows }));

        // the debugger for the selected instance
        children.push(self.net_debugger());
        json!({ "t": "column", "gap": 8, "children": children })
    }

    fn net_instance_rows(&self, id: u32, label: &str, kind: &str, d: &Value, client: Option<u32>) -> Value {
        let c = client.and_then(|id| self.net.clients.iter().find(|c| c.id == id));
        let history = c.map_or(&self.net.view_history, |c| &c.history);
        let rtt = d["rtt_ms"].as_f64().unwrap_or(0.0);
        let loss = d["loss_in"].as_f64().unwrap_or(0.0).max(d["loss_out"].as_f64().unwrap_or(0.0)) * 100.0;
        let status = c.map_or_else(|| d["role"].as_str().unwrap_or("offline").to_string(), |c| c.status.clone());
        let path = d["peers"].as_array().and_then(|p| p.iter().find_map(|p| p["path"].as_str())).unwrap_or(if d["role"] == "offline" || d.is_null() { "" } else { "udp" });
        let mut head = vec![
            json!({ "t": "button", "id": format!("inspect.{id}"), "text": label, "style": if self.net.inspect == id { "primary" } else { "ghost" } }),
            json!({ "t": "badge", "text": kind, "color": match kind { "web" => "orange", "native" => "purple", _ => "blue" } }),
        ];
        if !path.is_empty() {
            head.push(json!({ "t": "badge", "text": path, "color": match path { "webrtc" => "orange", "relay" => "red", _ => "green" } }));
        }
        head.push(json!({ "t": "text", "style": "dim", "text": status }));
        let mut column = vec![
            json!({ "t": "row", "gap": 6, "children": head }),
            json!({ "t": "row", "gap": 6, "children": [
                { "t": "text", "style": "mono", "text": format!("{rtt:>4.0} ms {loss:>4.1}% {:>6.1}/{:<6.1} kB/s", history.kbps_in.last(), history.kbps_out.last()) },
                { "t": "spark", "values": history.rtt.values(), "min": 0, "color": "blue", "width": 80 }
            ] }),
        ];
        if let Some(c) = c.filter(|c| !c.host) {
            column.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "dropdown", "id": format!("preset.{id}"), "options": PRESETS.iter().map(|p| p.0).chain(std::iter::once("Custom")).collect::<Vec<_>>(), "value": preset_name(&c.sim) },
                { "t": "toggle", "id": format!("bot.{id}"), "text": "Bot", "value": c.bot },
                { "t": "button", "id": format!("drive.{id}"), "text": if self.net.drive == Some(id) { "Driving" } else { "Drive" }, "style": if self.net.drive == Some(id) { "primary" } else { "ghost" } },
                { "t": "button", "id": format!("remove.{id}"), "text": "Remove", "style": "ghost" }
            ] }));
            // the numbers only when they are not a preset's (Custom), or once asked for
            column.push(json!({ "t": "section", "id": format!("sim.{id}"), "title": format!("{} ms ±{}  {:.1}% loss  {:.1}% dup  {}", c.sim.latency_ms, c.sim.jitter_ms, c.sim.loss * 100.0, c.sim.duplicate * 100.0, if c.sim.bandwidth == 0 { "no cap".to_string() } else { format!("{} kB/s", c.sim.bandwidth / 1000) }), "open": false, "children": [
                { "t": "number", "id": format!("lat.{id}"), "label": "Latency ms", "value": c.sim.latency_ms, "min": 0, "max": 2000, "step": 1, "integer": true, "slider": true },
                { "t": "number", "id": format!("jit.{id}"), "label": "Jitter ms", "value": c.sim.jitter_ms, "min": 0, "max": 1000, "step": 1, "integer": true, "slider": true },
                { "t": "number", "id": format!("loss.{id}"), "label": "Loss %", "value": (c.sim.loss * 1000.0).round() / 10.0, "min": 0, "max": 100, "step": 0.1, "slider": true },
                { "t": "number", "id": format!("dup.{id}"), "label": "Duplicate %", "value": (c.sim.duplicate * 1000.0).round() / 10.0, "min": 0, "max": 100, "step": 0.1, "slider": true },
                { "t": "number", "id": format!("bw.{id}"), "label": "Bandwidth kB/s", "value": c.sim.bandwidth / 1000, "min": 0, "max": 10000, "step": 1, "integer": true, "slider": true }
            ] }));
        }
        json!({ "t": "column", "gap": 2, "children": column })
    }

    fn net_debugger(&self) -> Value {
        let id = self.net.inspect;
        let c = (id != 0).then(|| self.net.clients.iter().find(|c| c.id == id)).flatten();
        let x = (id >= EXTERNAL_ID).then(|| self.net.externals.iter().find(|x| EXTERNAL_ID + x.slot == id)).flatten();
        let (name, d, h) = match (c, x) {
            (Some(c), _) => (c.name.clone(), &c.debug, &c.history),
            (None, Some(x)) => (format!("{} ({})", x.name, platform_label(&x.platform)), &x.debug, &x.history),
            (None, None) => ("Game view".to_string(), &self.net.view_debug, &self.net.view_history),
        };
        let n = |v: &Value| v.as_f64().unwrap_or(0.0);
        let graph = |label: &str, s: &Series, color: &str, unit: &str| json!({ "t": "row", "gap": 6, "children": [
            { "t": "text", "style": "dim", "text": label },
            { "t": "spacer" },
            { "t": "text", "style": "mono", "text": format!("{:.1} {unit}", s.last()) },
            { "t": "spark", "values": s.values(), "min": 0, "color": color, "width": 160 }
        ] });
        let mut children = vec![
            json!({ "t": "text", "style": "title", "text": format!("{name}: {} · tick {} · slot {}", d["role"].as_str().unwrap_or("offline"), n(&d["tick"]), d["slot"].as_u64().map_or("-".into(), |s| s.to_string())) }),
            graph("RTT", &h.rtt, "blue", "ms"),
            graph("Loss", &h.loss, "red", "%"),
            graph("In", &h.kbps_in, "green", "kB/s"),
            graph("Out", &h.kbps_out, "purple", "kB/s"),
        ];
        let r = &d["rollback"];
        if r.is_object() {
            children.push(json!({ "t": "separator" }));
            children.push(graph("Rollbacks", &h.rollbacks, "orange", "/s"));
            children.push(graph("Depth", &h.depth, "yellow", "ticks"));
            children.push(graph("Predicted", &h.predicted, "blue", "ticks"));
            children.push(graph("Re-sim", &h.resim_ms, "red", "ms/s"));
            children.push(json!({ "t": "row", "gap": 12, "children": [
                { "t": "value", "label": "Input delay", "text": format!("{} ticks", n(&r["input_delay"])) },
                { "t": "value", "label": "Confirmed", "text": format!("{}", n(&r["confirmed_tick"])) },
                { "t": "value", "label": "Max depth", "text": format!("{}", n(&r["max_depth"])) }
            ] }));
            children.push(json!({ "t": "row", "gap": 12, "children": [
                { "t": "value", "label": "Corrections", "text": format!("{}", n(&r["corrections"])), "style": if n(&r["corrections"]) > 0.0 { "warn" } else { "" } },
                { "t": "value", "label": "Hash mismatches", "text": format!("{}", n(&r["hash_mismatches"])), "style": if n(&r["hash_mismatches"]) > 0.0 { "warn" } else { "" } },
                { "t": "value", "label": "Stalls", "text": format!("{}", n(&r["stalls"])) }
            ] }));
        } else {
            children.push(json!({ "t": "text", "style": "dim", "text": "No rollback numbers from this instance (the project is not in rollback mode, or the library has no sg_rollback_debug_json)." }));
        }
        let s = &d["sync"];
        if s.is_object() {
            children.push(json!({ "t": "row", "gap": 12, "children": [
                { "t": "value", "label": "Snapshots", "text": format!("{} sent / {} received / {} skipped", n(&s["snapshots_sent"]), n(&s["snapshots_received"]), n(&s["snapshots_skipped"])) }
            ] }));
            children.push(json!({ "t": "row", "gap": 12, "children": [
                { "t": "value", "label": "Last", "text": format!("{:.1} kB raw -> {:.1} kB wire", n(&s["last_snapshot_bytes"]) / 1000.0, n(&s["last_snapshot_wire"]) / 1000.0) },
                { "t": "value", "label": "Inputs", "text": format!("{} ({} dup)", n(&s["inputs_received"]), n(&s["inputs_duplicate"])) },
                { "t": "value", "label": "Resent frags", "text": format!("{}", n(&s["fragments_resent"])) }
            ] }));
        }
        // the host's peers
        if let Some(peers) = d["peers"].as_array().filter(|p| !p.is_empty()) {
            let mut rows = vec![json!({ "t": "text", "style": "dim", "text": "Peers" })];
            for p in peers {
                let linked = p["linked"] != false;
                rows.push(json!({ "t": "row", "gap": 6, "children": [
                    { "t": "badge", "text": format!("slot {}", n(&p["slot"])), "color": "gray" },
                    { "t": "text", "text": p["name"].as_str().unwrap_or("") },
                    { "t": "text", "style": "dim", "text": p["platform"].as_str().unwrap_or("") },
                    { "t": "badge", "text": p["path"].as_str().unwrap_or(if linked { "udp" } else { "via host" }), "color": if linked { "green" } else { "gray" } },
                    { "t": "spacer" },
                    { "t": "text", "style": "mono", "text": if linked { format!("{:>4.0} ms {:>5.1}% {:>7.1}/{:>7.1} kB/s", n(&p["rtt_ms"]), n(&p["loss_in"]).max(n(&p["loss_out"])) * 100.0, n(&p["bps_in"]) / 1000.0, n(&p["bps_out"]) / 1000.0) } else { String::new() } }
                ] }));
            }
            children.push(json!({ "t": "column", "gap": 2, "children": rows }));
        }
        // desyncs from every instance, newest last
        let mut desyncs: Vec<(String, &Value)> = Vec::new();
        for (who, dbg) in std::iter::once(("Game view".to_string(), &self.net.view_debug)).chain(self.net.clients.iter().map(|c| (c.name.clone(), &c.debug))) {
            for x in dbg["desync"].as_array().into_iter().flatten() {
                desyncs.push((who.clone(), x));
            }
        }
        desyncs.sort_by_key(|(_, x)| x["tick"].as_u64().unwrap_or(0));
        let mut drows = vec![json!({ "t": "row", "gap": 6, "children": [
            { "t": "text", "style": "dim", "text": format!("Desyncs ({})", desyncs.len()) },
            { "t": "spacer" },
            { "t": "number", "id": "desync-word", "label": "word", "value": self.net.desync_word, "min": 0, "max": 1_000_000, "step": 1, "integer": true },
            { "t": "button", "id": format!("desync.{}", if id == 0 { self.net.clients.iter().find(|c| !c.host).map_or(0, |c| c.id) } else { id }), "text": "Inject desync", "style": "danger" }
        ] })];
        for (who, x) in desyncs.iter().rev().take(8) {
            let field = match (x["component"].as_str(), x["field"].as_str()) {
                (Some(comp), Some(field)) => format!("{comp}.{field} (entity {}): {} vs {}", n(&x["entity"]), x["local"].as_str().unwrap_or("?"), x["remote"].as_str().unwrap_or("?")),
                (Some(comp), None) => comp.to_string(),
                _ => match x["detail"].as_str().filter(|d| !d.is_empty()) {
                    Some(detail) => detail.to_string(),
                    None => format!("hash {} vs {}", x["local_hash"].as_str().unwrap_or("?"), x["remote_hash"].as_str().unwrap_or("?")),
                },
            };
            drows.push(json!({ "t": "row", "gap": 6, "children": [
                { "t": "badge", "text": format!("tick {}", n(&x["tick"])), "color": "red" },
                { "t": "text", "text": who },
                { "t": "text", "style": "mono", "text": field },
                { "t": "spacer" },
                { "t": "badge", "text": if x["healed"] == true { "healed" } else { "open" }, "color": if x["healed"] == true { "green" } else { "yellow" } }
            ] }));
        }
        children.push(json!({ "t": "column", "gap": 2, "children": drows }));
        json!({ "t": "section", "id": "debugger", "title": "Net debugger", "children": children })
    }

    pub(crate) fn net_event(&mut self, id: &str, kind: &str, value: Value) {
        let num = || value.as_f64().unwrap_or(0.0);
        let (what, who) = id.split_once('.').map_or((id, 0u32), |(a, b)| (a, b.parse().unwrap_or(0)));
        match (what, kind) {
            ("toggle", _) => self.run_command("net.toggle"),
            ("role", "change") => self.run_command(if value.as_str().is_some_and(|v| v.contains("client")) { "net.role client" } else { "net.role host" }),
            ("pause", _) => self.run_command(if self.net.paused { "net.resume" } else { "net.pause" }),
            ("step", _) => self.run_command("net.step"),
            ("add", _) => self.run_command("net.add"),
            ("add-kind", "change") => self.net.add_kind = value.as_str().and_then(Kind::parse).unwrap_or(Kind::Local),
            ("add-device", "change") => self.net.add_device = value.as_str().and_then(|n| crate::device_preview::devices().into_iter().find(|d| d.name == n)).map(|d| d.id),
            ("add-preset", "change") => self.net.add_preset = value.as_str().unwrap_or("Off").to_string(),
            ("all-preset", _) => {
                let p = self.net.add_preset.clone();
                self.run_command(&format!("net.sim all {p}"));
            }
            ("inspect", _) => self.net.inspect = who,
            ("preset", "change") => {
                if let Some(sim) = value.as_str().and_then(preset) {
                    if let Some(c) = self.net.client(who) {
                        c.sim = sim;
                    } else if let Some(x) = self.net.externals.iter_mut().find(|x| EXTERNAL_ID + x.slot == who) {
                        x.sim = sim;
                    }
                }
            }
            ("lat" | "jit" | "loss" | "dup" | "bw", "change") => {
                if let Some(c) = self.net.client(who) {
                    match what {
                        "lat" => c.sim.latency_ms = num().max(0.0) as u32,
                        "jit" => c.sim.jitter_ms = num().max(0.0) as u32,
                        "loss" => c.sim.loss = (num() / 100.0).clamp(0.0, 1.0) as f32,
                        "dup" => c.sim.duplicate = (num() / 100.0).clamp(0.0, 1.0) as f32,
                        _ => c.sim.bandwidth = (num().max(0.0) * 1000.0) as u32,
                    }
                }
            }
            ("bot", "change") => self.run_command(&format!("net.bot {who} {}", if value.as_bool() == Some(true) { "on" } else { "off" })),
            ("drive", _) => self.run_command(&format!("net.drive {}", if self.net.drive == Some(who) { 0 } else { who })),
            ("remove", _) => self.run_command(&format!("net.remove {who}")),
            ("desync-word", "change") => self.net.desync_word = num().max(0.0) as u32,
            ("desync", _) => self.run_command(&format!("net.desync {who}")),
            _ => {}
        }
    }

    // -------------------------------------------------------------------------------------------- the Game view's strip

    /// The players' pictures under the Game view while a session runs. A click drives that player.
    pub(crate) fn render_net_strip(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if !self.net.on {
            return None;
        }
        let mut strip = div().id("net-strip").flex_none().h(px(168.)).px_2().py_1().flex().flex_row().gap_2().bg(rgb(PANEL)).border_t_1().border_color(rgb(LINE)).overflow_x_scroll();
        // the Game view itself: a tile without a picture (it is the big one), for driving it back
        let me_driven = self.net.drive.is_none();
        strip = strip.child(
            div()
                .id("net-tile-view")
                .flex_none()
                .w(px(96.))
                .h_full()
                .rounded_md()
                .border_2()
                .border_color(rgb(if me_driven { ACCENT } else { LINE }))
                .bg(rgb(RAISED))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .text_xs()
                .cursor_pointer()
                .child(div().text_color(rgb(TEXT)).child(if self.net.role == Role::Host { "Game view" } else { "Game view" }))
                .child(div().text_color(rgb(DIM)).child(if self.net.role == Role::Host { "host" } else { "client" }))
                .child(div().text_color(rgb(DIM)).child(SharedString::from(format!("{:.0} ms", self.net.view_history.rtt.last()))))
                .on_click(cx.listener(|this, _, _, cx| {
                    this.run_command("net.drive 0");
                    cx.notify();
                })),
        );
        let paused = self.net.paused;
        for c in &self.net.clients {
            let id = c.id;
            let driven = self.net.drive == Some(id);
            let framed = c.device.is_some();
            let (w, h) = Shell::net_tile_size(c.device.as_deref());
            let tile_h = 112.0;
            let tile_w = (tile_h * w as f32 / h as f32).round();
            let connected = c.status.contains("connected") && !c.status.contains("dis");
            let mut picture = div().w(px(tile_w)).h(px(tile_h)).bg(rgb(0x0b0c0f)).overflow_hidden().when(framed, |d| d.rounded(px(10.)));
            if let Some(frame) = &c.frame {
                picture = picture.child(img(frame.clone()).size_full());
            } else {
                picture = picture.flex().items_center().justify_center().text_xs().text_color(rgb(DIM)).child(SharedString::from(c.status.chars().take(40).collect::<String>()));
            }
            let frame_box = if framed { div().p(px(4.)).rounded(px(14.)).bg(rgb(0x1d2026)).child(picture) } else { div().child(picture) };
            let rtt = c.history.rtt.last();
            let label = format!("{} · {}{}  {:.0} ms{}", c.kind.label(), c.name, if c.host { " (host)" } else { "" }, rtt, if c.bot && c.kind == Kind::Local { "  bot" } else { "" });
            strip = strip.child(
                div()
                    .id(SharedString::from(format!("net-tile-{id}")))
                    .flex_none()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_1()
                    .rounded_md()
                    .border_2()
                    .border_color(rgb(if driven { ACCENT } else { LINE }))
                    .cursor_pointer()
                    .child(frame_box)
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap_1()
                            .items_center()
                            .text_xs()
                            .child(div().size(px(7.)).rounded_full().bg(rgb(if paused { WARN } else if connected { GOOD } else { BAD })))
                            .child(div().text_color(rgb(TEXT)).child(SharedString::from(label)))
                            .child(div().text_color(rgb(DIM)).child(SharedString::from(if c.sim.off() { String::new() } else { preset_name(&c.sim) }))),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        let next = if this.net.drive == Some(id) { 0 } else { id };
                        this.run_command(&format!("net.drive {next}"));
                        this.net.inspect = id;
                        cx.notify();
                    })),
            );
        }
        // players from outside the editor: their platform big, no picture (it is on their screen)
        for x in &self.net.externals {
            let id = EXTERNAL_ID + x.slot;
            let label = platform_label(&x.platform);
            let rtt = x.history.rtt.last();
            strip = strip.child(
                div()
                    .id(SharedString::from(format!("net-tile-{id}")))
                    .flex_none()
                    .w(px(176.))
                    .h_full()
                    .p_1()
                    .overflow_hidden()
                    .rounded_md()
                    .border_2()
                    .border_color(rgb(if self.net.inspect == id { ACCENT } else { LINE }))
                    .bg(rgb(RAISED))
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_center()
                    .gap_1()
                    .cursor_pointer()
                    .child(div().text_xl().text_color(rgb(TEXT)).child(SharedString::from(if label.is_empty() { "Player".to_string() } else { label.to_string() })))
                    .child(div().text_xs().text_color(rgb(TEXT)).child(SharedString::from(x.name.clone())))
                    .child(
                        div()
                            .flex()
                            .flex_row()
                            .gap_1()
                            .items_center()
                            .text_xs()
                            .child(div().size(px(7.)).rounded_full().bg(rgb(if paused { WARN } else { GOOD })))
                            .child(div().text_color(rgb(DIM)).child(SharedString::from(format!("{:.0} ms · {}{}", rtt, if x.path.is_empty() { "udp" } else { x.path.as_str() }, if x.sim.off() { String::new() } else { format!(" · {}", preset_name(&x.sim)) })))),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.net.inspect = id;
                        cx.notify();
                    })),
            );
        }
        Some(strip.into_any_element())
    }
}

/// FNV-1a, for file names.
pub fn hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x0100_0000_01b3))
}
