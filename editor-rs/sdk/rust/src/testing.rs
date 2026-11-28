//! Test a plugin without an editor: [`Harness`] plays the editor in memory.
//!
//! ```
//! use agpu_editor_sdk::{json, ui, Api, Plugin};
//!
//! let plugin = Plugin::new(0u32)
//!     .view("main", |cx| ui::column([ui::text(format!("count: {}", cx.state())), ui::button("inc", "+1")]))
//!     .on_click("inc", |cx, _| {
//!         *cx.state() += 1;
//!         cx.invalidate("main");
//!     });
//! let editor = plugin.harness();
//! editor.event("main", "inc", "click", json!(null)).unwrap();
//! assert_eq!(editor.render("main").unwrap()["children"][0]["text"], "count: 1");
//! assert_eq!(editor.sent().last().unwrap().0, "ui.invalidate");
//! ```
//!
//! Every request the plugin sends is recorded (`sent`) and answered from a table (`answer`, `answer_with`, `fail`;
//! `{}` when nothing is said). Plugin code runs on the calling thread, one call at a time, exactly as under the
//! editor; sources and importers run their jobs on threads as they do there.
use crate::conn::Conn;
use crate::{BusError, Cx, Plugin, Result, Runtime, Turns};
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, Weak};

type Answer = Arc<dyn Fn(&Value) -> Result<Value> + Send + Sync>;

#[derive(Default)]
struct Stub {
    sent: Mutex<Vec<(String, Value)>>,
    answers: Mutex<HashMap<String, Answer>>,
    conn: OnceLock<Weak<Conn>>,
}

/// The plugin's end of the pipe: every line it writes is one message for the stub editor.
struct Wire {
    stub: Arc<Stub>,
    buffer: Vec<u8>,
}

impl Write for Wire {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.buffer.extend_from_slice(bytes);
        while let Some(end) = self.buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=end).collect();
            let Ok(message) = serde_json::from_slice::<Value>(&line) else { continue };
            let Some(method) = message.get("method").and_then(Value::as_str) else { continue };
            let params = message.get("params").cloned().unwrap_or(Value::Null);
            self.stub.sent.lock().unwrap_or_else(|e| e.into_inner()).push((method.to_string(), params.clone()));
            let Some(id) = message.get("id") else { continue };
            let answer = self.stub.answers.lock().unwrap_or_else(|e| e.into_inner()).get(method).cloned();
            let reply = match answer.map_or_else(|| Ok(json!({})), |answer| answer(&params)) {
                Ok(result) => json!({"id": id, "result": result}),
                Err(error) => json!({"id": id, "error": {"code": error.code, "message": error.message}}),
            };
            if let Some(conn) = self.stub.conn.get().and_then(Weak::upgrade) {
                conn.resolve(&reply);
            }
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// How the stub editor introduces the plugin in `host.init`.
#[derive(Clone, Debug, PartialEq)]
pub struct Setup {
    /// The id on the bus (`"<library>/<id>"` for a library's plugin).
    pub id: String,
    /// plugin.json (`Value::Null`: none, the declarations are not checked).
    pub manifest: Value,
    /// The plugin's folder.
    pub dir: PathBuf,
    /// The project's folder.
    pub project: PathBuf,
}

impl Default for Setup {
    fn default() -> Setup {
        Setup { id: "test".into(), manifest: Value::Null, dir: PathBuf::new(), project: PathBuf::new() }
    }
}

/// A plugin connected to a stub editor. Made by [`Plugin::harness`].
pub struct Harness<S> {
    runtime: Arc<Runtime<S>>,
    stub: Arc<Stub>,
    /// The answer of `host.init`.
    pub init: Value,
}

impl<S: Serialize + DeserializeOwned + Send + 'static> Plugin<S> {
    /// Connects the plugin to a stub editor as the plugin `test`, without a project.
    pub fn harness(self) -> Harness<S> {
        self.harness_with(Setup::default())
    }

    /// The same with an id, a manifest, a folder and a project.
    pub fn harness_with(self, setup: Setup) -> Harness<S> {
        let stub = Arc::new(Stub::default());
        let conn = Arc::new(Conn::new(Box::new(Wire { stub: stub.clone(), buffer: Vec::new() })));
        let _ = stub.conn.set(Arc::downgrade(&conn));
        let runtime = Arc::new(Runtime { turns: Turns::new(), def: self.def, state: Mutex::new(self.state), conn });
        let init = runtime
            .host_init(&json!({"protocol": 0, "project": setup.project, "plugins": [{"id": setup.id, "dir": setup.dir, "manifest": setup.manifest}]}))
            .unwrap_or(Value::Null);
        runtime.connected();
        Harness { runtime, stub, init }
    }
}

impl<S: Serialize + DeserializeOwned + Send + 'static> Harness<S> {
    /// What the stub editor answers to a method of the plugin (`scene.entities`, `bus.call`, ...).
    pub fn answer(&self, method: &str, result: Value) -> &Self {
        self.answer_with(method, move |_| Ok(result.clone()))
    }
    /// The same from the request's params.
    pub fn answer_with(&self, method: &str, answer: impl Fn(&Value) -> Result<Value> + Send + Sync + 'static) -> &Self {
        self.stub.answers.lock().unwrap_or_else(|e| e.into_inner()).insert(method.to_string(), Arc::new(answer));
        self
    }
    /// An error as the answer.
    pub fn fail(&self, method: &str, error: BusError) -> &Self {
        self.answer_with(method, move |_| Err(error.clone()))
    }
    /// Every request and notification the plugin sent so far: (method, params), in order.
    pub fn sent(&self) -> Vec<(String, Value)> {
        self.stub.sent.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
    /// The same, forgetting them.
    pub fn take_sent(&self) -> Vec<(String, Value)> {
        std::mem::take(&mut *self.stub.sent.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Any `plugin.*` method as the editor sends it.
    pub fn request(&self, method: &str, params: Value) -> Result<Value> {
        self.runtime.guarded(self.runtime.turns.ticket(), |cx| self.runtime.dispatch(cx, method, params))
    }
    /// `plugin.render`: the view's tree.
    pub fn render(&self, view: &str) -> Result<Value> {
        Ok(self.request("plugin.render", json!({"view": view}))?["tree"].take())
    }
    /// `plugin.event` (`Value::Null` for an event without a value).
    pub fn event(&self, view: &str, id: &str, kind: &str, value: Value) -> Result<()> {
        self.request("plugin.event", json!({"view": view, "id": id, "kind": kind, "value": value})).map(drop)
    }
    /// `plugin.command`.
    pub fn command(&self, command: &str) -> Result<()> {
        self.request("plugin.command", json!({"command": command})).map(drop)
    }
    /// `plugin.call`: a method of a service the plugin provides.
    pub fn call(&self, service: &str, method: &str, params: Value) -> Result<Value> {
        self.request("plugin.call", json!({"service": service, "method": method, "params": params}))
    }
    /// `plugin.notify`: a delivery on a topic the plugin subscribed to.
    pub fn notify(&self, topic: &str, data: Value) {
        let params = json!({"topic": topic, "data": data});
        let _ = self.runtime.guarded(self.runtime.turns.ticket(), |cx| self.runtime.notification(cx, &params).map(|()| Value::Null));
    }
    /// `plugin.saveState`.
    pub fn save_state(&self) -> Result<Value> {
        Ok(self.request("plugin.saveState", json!({}))?["state"].take())
    }
    /// `plugin.restoreState`.
    pub fn restore_state(&self, state: Value) -> Result<()> {
        self.request("plugin.restoreState", json!({"state": state})).map(drop)
    }
    /// Runs code with a handler's context: the state and every call to the (stub) editor.
    pub fn with<R>(&self, work: impl FnOnce(&mut Cx<S>) -> R) -> R {
        let ticket = self.runtime.turns.ticket();
        self.runtime.turns.enter(ticket, false);
        let mut cx = Cx { conn: &self.runtime.conn, turns: &self.runtime.turns, ticket, cell: &self.runtime.state, guard: None };
        let result = work(&mut cx);
        drop(cx);
        self.runtime.turns.leave();
        result
    }
    /// What plugin.json (the `manifest` of [`Setup`]) lacks for the registered sources and importers.
    pub fn problems(&self) -> Vec<String> {
        crate::assets::missing(&self.runtime.def.assets.declarations(), &self.runtime.conn.info().manifest)
    }
}
