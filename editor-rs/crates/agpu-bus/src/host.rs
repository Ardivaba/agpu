//! One extension host process: its pipes, the threads that serve them, and the requests waiting for its answers.
//!
//! Threads per host: a reader (stdout: answers resolve callbacks, requests go to the hub), a writer (stdin, so
//! nobody ever blocks on a host that stopped reading), a worker (the editor services a plugin asked for, so a slow
//! service never stops the reader) and a stderr reader (log lines).

use crate::hub::Inner;
use crate::protocol::{BusError, Message, RpcResult, decode, encode};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak, mpsc};
use std::time::{Duration, Instant};

/// The process groups this process started and has not reaped yet.
static LIVE: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// Kills every host process any hub of this process still has. For a signal handler's thread, before exiting.
pub fn kill_all_hosts() {
    for pid in LIVE.lock().unwrap().drain(..) {
        kill_group(pid);
    }
}

/// Kills a host and everything it started: its process group (Unix), its process tree (Windows).
#[cfg(unix)]
fn kill_group(pid: u32) {
    // SAFETY: plain signal to a process group this process created and has not reaped.
    unsafe { libc::killpg(pid as i32, libc::SIGKILL) };
}
#[cfg(windows)]
fn kill_group(pid: u32) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = Command::new("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).creation_flags(CREATE_NO_WINDOW).status();
}

fn reaped(pid: u32) {
    LIVE.lock().unwrap().retain(|p| *p != pid);
}

pub(crate) type Callback = Box<dyn FnOnce(RpcResult) + Send>;
pub(crate) type Job = Box<dyn FnOnce() + Send>;

struct Pending {
    callback: Callback,
    deadline: Instant,
    method: String,
}

pub(crate) struct HostConn {
    /// The ecosystem (shared hosts) or `<eco>:<plugin>` (per-plugin hosts).
    pub key: String,
    pub pid: u32,
    out: Mutex<mpsc::Sender<String>>,
    jobs: Mutex<mpsc::Sender<Job>>,
    pending: Mutex<HashMap<u64, Pending>>,
    next_id: AtomicU64,
    child: Mutex<(Child, Option<ExitStatus>)>,
    /// The hub is stopping this process on purpose: its exit is not a failure.
    pub closing: AtomicBool,
    /// The process is gone (or given up on): requests fail at once.
    pub down: AtomicBool,
    pub ping_in_flight: AtomicBool,
    trace: bool,
}

impl HostConn {
    /// Starts the process (in its own process group, so its children can be stopped with it) and its threads.
    pub fn spawn(key: &str, mut command: Command, hub: Weak<Inner>, trace: bool) -> std::io::Result<Arc<HostConn>> {
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(unix)]
        command.process_group(0);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window per host
        let mut child = command.spawn()?;
        LIVE.lock().unwrap().push(child.id());
        let (mut stdin, stdout, stderr) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let (out, out_rx) = mpsc::channel::<String>();
        let (jobs, jobs_rx) = mpsc::channel::<Job>();
        let conn = Arc::new(HostConn {
            key: key.to_string(),
            pid: child.id(),
            out: Mutex::new(out),
            jobs: Mutex::new(jobs),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            child: Mutex::new((child, None)),
            closing: AtomicBool::new(false),
            down: AtomicBool::new(false),
            ping_in_flight: AtomicBool::new(false),
            trace,
        });
        let name = |what: &str| format!("bus {key} {what}");
        std::thread::Builder::new().name(name("writer")).spawn(move || {
            for line in out_rx {
                if stdin.write_all(line.as_bytes()).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        })?;
        std::thread::Builder::new().name(name("worker")).spawn(move || {
            for job in jobs_rx {
                job();
            }
        })?;
        let (reader_conn, reader_hub) = (conn.clone(), hub.clone());
        std::thread::Builder::new().name(name("reader")).spawn(move || {
            let conn = reader_conn;
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if line.trim().is_empty() {
                    continue;
                }
                if conn.trace {
                    eprintln!("[bus] {} -> {line}", conn.key);
                }
                match decode(&line) {
                    Ok(Message::Response { id, result }) => conn.resolve(&id, result),
                    Ok(Message::Request { id, method, params }) => {
                        if let Some(hub) = reader_hub.upgrade() {
                            hub.incoming(&conn, Some(id), method, params);
                        }
                    }
                    Ok(Message::Notification { method, params }) => {
                        if let Some(hub) = reader_hub.upgrade() {
                            hub.incoming(&conn, None, method, params);
                        }
                    }
                    Err(why) => {
                        if let Some(hub) = reader_hub.upgrade() {
                            let shown: String = line.chars().take(200).collect();
                            hub.log(&conn.key, "warn", &format!("stdout line is not a bus message ({why}): {shown}"));
                        }
                    }
                }
            }
            if let Some(hub) = reader_hub.upgrade() {
                hub.host_down(&conn, "its process exited");
            } else {
                conn.kill();
            }
        })?;
        let stderr_conn = conn.clone();
        std::thread::Builder::new().name(name("stderr")).spawn(move || {
            for line in BufReader::new(stderr).lines() {
                let Ok(line) = line else { break };
                if let Some(hub) = hub.upgrade() {
                    hub.log(&stderr_conn.key, "info", &line);
                }
            }
        })?;
        Ok(conn)
    }

    fn send(&self, message: &Message) {
        let line = encode(message);
        if self.trace {
            eprint!("[bus] {} <- {line}", self.key);
        }
        let _ = self.out.lock().unwrap().send(line);
    }

    /// Sends a request; `callback` runs exactly once, on the reader thread (answer) or the hub's timer (timeout,
    /// host gone). It must not block.
    pub fn request(&self, method: &str, params: Value, timeout: Duration, callback: Callback) {
        if self.down.load(Ordering::SeqCst) {
            return callback(Err(BusError::unavailable(format!("host `{}` is not running", self.key))));
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let pending = Pending { callback, deadline: Instant::now() + timeout, method: method.to_string() };
        self.pending.lock().unwrap().insert(id, pending);
        self.send(&Message::Request { id: id.into(), method: method.to_string(), params });
        if self.down.load(Ordering::SeqCst) {
            self.fail_all();
        }
    }

    pub fn notify(&self, method: &str, params: Value) {
        self.send(&Message::Notification { method: method.to_string(), params });
    }

    pub fn respond(&self, id: Value, result: RpcResult) {
        self.send(&Message::Response { id, result });
    }

    /// Runs `job` on this host's worker thread, in order.
    pub fn job(&self, job: Job) {
        let _ = self.jobs.lock().unwrap().send(job);
    }

    fn resolve(&self, id: &Value, result: RpcResult) {
        let pending = id.as_u64().and_then(|id| self.pending.lock().unwrap().remove(&id));
        if let Some(pending) = pending {
            (pending.callback)(result);
        }
    }

    /// Fails every waiting request with `unavailable`.
    pub fn fail_all(&self) {
        let all: Vec<Pending> = self.pending.lock().unwrap().drain().map(|(_, p)| p).collect();
        for pending in all {
            (pending.callback)(Err(BusError::unavailable(format!("host `{}` stopped before answering {}", self.key, pending.method))));
        }
    }

    /// Fails the requests whose time is up with `timeout`.
    pub fn sweep(&self, now: Instant) {
        let expired: Vec<Pending> = {
            let mut pending = self.pending.lock().unwrap();
            let ids: Vec<u64> = pending.iter().filter(|(_, p)| p.deadline <= now).map(|(id, _)| *id).collect();
            ids.iter().filter_map(|id| pending.remove(id)).collect()
        };
        for pending in expired {
            (pending.callback)(Err(BusError::timeout(format!("host `{}` did not answer {} in time", self.key, pending.method))));
        }
    }

    /// Kills the process group and reaps the process. Safe to call more than once.
    pub fn kill(&self) {
        self.down.store(true, Ordering::SeqCst);
        let mut child = self.child.lock().unwrap();
        if child.1.is_none() {
            kill_group(self.pid);
            child.1 = child.0.wait().ok();
            reaped(self.pid);
        }
    }

    /// Sends SIGKILL without marking anything: what a crash looks like (for tests and "kill host").
    pub fn crash(&self) {
        let child = self.child.lock().unwrap();
        if child.1.is_none() {
            kill_group(self.pid);
        }
    }

    /// Waits up to `grace` for the process to end by itself. `Some(code)` when it did (-1 for a signal).
    pub fn wait_exit(&self, grace: Duration) -> Option<i32> {
        let until = Instant::now() + grace;
        loop {
            {
                let mut child = self.child.lock().unwrap();
                if child.1.is_none() {
                    child.1 = child.0.try_wait().ok().flatten();
                }
                if let Some(status) = child.1 {
                    reaped(self.pid);
                    return Some(status.code().unwrap_or(-1));
                }
            }
            if Instant::now() >= until {
                return None;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
