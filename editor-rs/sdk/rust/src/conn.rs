//! The connection to the editor: framing, the table of calls waiting for an answer, the stdio hand-over.
use crate::{BusError, Result};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, RwLock};
use std::time::Duration;

/// Framing, writing side: one JSON object per line. The only place that knows (sockets and MessagePack come later).
pub(crate) fn write_message(out: &mut dyn Write, message: &Value) -> std::io::Result<()> {
    let mut line = serde_json::to_vec(message)?;
    line.push(b'\n');
    out.write_all(&line)?;
    out.flush()
}

/// Framing, reading side. `None` when the editor closed the pipe. Lines that are not JSON are reported and skipped.
pub(crate) fn read_message(input: &mut dyn BufRead) -> Option<Value> {
    let mut line = String::new();
    loop {
        line.clear();
        match input.read_line(&mut line) {
            Ok(0) | Err(_) => return None,
            Ok(_) => {}
        }
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str(&line) {
            Ok(value) => return Some(value),
            Err(error) => eprintln!("agpu-editor-sdk: dropped a message that is not JSON ({error})"),
        }
    }
}

/// What `host.init` told us.
#[derive(Clone, Default)]
pub(crate) struct Info {
    pub id: String,
    pub dir: PathBuf,
    pub project: PathBuf,
    pub manifest: Value,
}

pub(crate) struct Conn {
    out: Mutex<Box<dyn Write + Send>>,
    next_id: AtomicU64,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value>>>>,
    pub info: RwLock<Info>,
    pub timeout: Duration,
}

impl Conn {
    pub fn new(out: Box<dyn Write + Send>) -> Conn {
        Conn {
            out: Mutex::new(out),
            next_id: AtomicU64::new(1),
            pending: Mutex::new(HashMap::new()),
            info: RwLock::new(Info::default()),
            timeout: Duration::from_secs(30),
        }
    }

    pub fn info(&self) -> Info {
        self.info.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn write(&self, message: &Value) {
        let mut out = self.out.lock().unwrap_or_else(|e| e.into_inner());
        if write_message(&mut **out, message).is_err() {
            // The editor is gone: nothing left to serve.
            std::process::exit(0);
        }
    }

    fn with_plugin(&self, params: Value) -> Value {
        let mut map = match params {
            Value::Object(map) => map,
            Value::Null => Map::new(),
            other => {
                let mut map = Map::new();
                map.insert("value".into(), other);
                map
            }
        };
        let id = self.info.read().unwrap_or_else(|e| e.into_inner()).id.clone();
        map.insert("plugin".into(), Value::String(id));
        Value::Object(map)
    }

    /// A request to the editor; blocks this thread (only) until the answer arrives.
    pub fn request(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
        self.write(&json!({"id": id, "method": method, "params": self.with_plugin(params)}));
        match rx.recv_timeout(self.timeout) {
            Ok(result) => result,
            Err(_) => {
                self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                Err(BusError::new("timeout", format!("the editor did not answer {method} in {:?}", self.timeout)))
            }
        }
    }

    pub fn notify(&self, method: &str, params: Value) {
        self.write(&json!({"method": method, "params": self.with_plugin(params)}));
    }

    pub fn respond(&self, id: &Value, result: Result<Value>) {
        match result {
            Ok(result) => self.write(&json!({"id": id, "result": result})),
            Err(error) => self.write(&json!({"id": id, "error": {"code": error.code, "message": error.message}})),
        }
    }

    /// An answer from the editor to one of our requests.
    pub fn resolve(&self, message: &Value) {
        let Some(id) = message.get("id").and_then(Value::as_u64) else { return };
        let Some(waiter) = self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) else { return };
        let result = match message.get("error") {
            Some(error) if !error.is_null() => Err(BusError::new(
                error.get("code").and_then(Value::as_str).unwrap_or("plugin-error"),
                error.get("message").and_then(Value::as_str).unwrap_or(""),
            )),
            _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
        };
        let _ = waiter.send(result);
    }
}

/// Takes the protocol off descriptors 0 and 1 and points stdout at stderr, so a `println!` anywhere in the plugin or
/// its dependencies lands in the editor's console instead of in the protocol. Child processes the plugin starts do
/// not inherit the protocol pipes.
#[cfg(unix)]
pub(crate) fn take_stdio() -> (Box<dyn Read + Send>, Box<dyn Write + Send>) {
    use std::os::fd::{AsRawFd, FromRawFd};
    extern "C" {
        fn dup(fd: i32) -> i32;
        fn dup2(from: i32, to: i32) -> i32;
        fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    }
    const F_SETFD: i32 = 2;
    const FD_CLOEXEC: i32 = 1;
    // SAFETY: plain descriptor calls on descriptors this process owns, at start-up, before the SDK starts threads.
    unsafe {
        let from_editor = dup(0);
        let to_editor = dup(1);
        if from_editor < 0 || to_editor < 0 {
            eprintln!("agpu-editor-sdk: cannot duplicate stdin/stdout");
            std::process::exit(2);
        }
        fcntl(from_editor, F_SETFD, FD_CLOEXEC);
        fcntl(to_editor, F_SETFD, FD_CLOEXEC);
        dup2(2, 1);
        if let Ok(null) = std::fs::File::open("/dev/null") {
            dup2(null.as_raw_fd(), 0);
        }
        (Box::new(std::fs::File::from_raw_fd(from_editor)), Box::new(std::fs::File::from_raw_fd(to_editor)))
    }
}

#[cfg(not(unix))]
pub(crate) fn take_stdio() -> (Box<dyn Read + Send>, Box<dyn Write + Send>) {
    (Box::new(std::io::stdin()), Box::new(std::io::stdout()))
}
