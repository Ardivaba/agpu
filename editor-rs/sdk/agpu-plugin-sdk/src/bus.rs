//! The bus transport, plugin side: the plugin's process connects to the editor's hub on a Unix socket (its path is
//! in `AGPU_BUS`) and exchanges JSON messages, one per line, shaped like JSON-RPC 2.0:
//!
//!   request       {"id": 7, "method": "scene.entityNames", "params": {...}}
//!   response      {"id": 7, "result": ...}   or   {"id": 7, "error": {"message": "..."}}
//!   notification  {"method": "editor.log", "params": {"message": "..."}}
//!
//! The editor calls `plugin.init / render / event / saveState / restoreState`; the plugin calls the editor's services
//! and, through the editor, the services other plugins provide (`text-tools.shout`), whatever language they are in.
use crate::{Node, Plugin, Widget};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::sync::Mutex;

struct Bus {
    from_editor: BufReader<UnixStream>,
    to_editor: UnixStream,
    next_id: u64,
}

static BUS: Mutex<Option<Bus>> = Mutex::new(None);

pub(crate) fn connected() -> bool {
    BUS.lock().unwrap().is_some()
}

fn send(bus: &mut Bus, message: &Value) {
    let mut line = message.to_string();
    line.push('\n');
    bus.to_editor.write_all(line.as_bytes()).expect("the editor's socket");
}

fn receive(bus: &mut Bus) -> Option<Value> {
    let mut line = String::new();
    match bus.from_editor.read_line(&mut line) {
        Ok(n) if n > 0 => serde_json::from_str(&line).ok(),
        _ => None,
    }
}

pub fn notify(method: &str, params: Value) {
    if let Some(bus) = BUS.lock().unwrap().as_mut() {
        send(bus, &json!({ "method": method, "params": params }));
    }
}

/// A request to the editor, or through it to the plugin that provides `method`'s service. Blocks for the answer.
pub fn request(method: &str, params: Value) -> Result<Value, String> {
    let mut guard = BUS.lock().unwrap();
    let bus = guard.as_mut().ok_or("not connected to the editor's bus")?;
    bus.next_id += 1;
    let id = bus.next_id;
    send(bus, &json!({ "id": id, "method": method, "params": params }));
    loop {
        let message = receive(bus).ok_or("the editor closed the connection")?;
        if message.get("method").is_some() {
            // a request arriving while this one waits: this spike's plugin side answers one thing at a time
            if let Some(other) = message.get("id") {
                send(bus, &json!({ "id": other, "error": { "message": "busy" } }));
            }
            continue;
        }
        if message.get("id").and_then(Value::as_u64) == Some(id) {
            return match message.get("error") {
                Some(error) => Err(error.get("message").and_then(Value::as_str).unwrap_or("error").to_string()),
                None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
        }
    }
}

/// The flat tree as the nested JSON the bus carries: {"type": "column", "children": [...]}.
fn tree_json(nodes: &[Node], index: usize) -> Value {
    let node = &nodes[index];
    let children = || Value::Array(node.children.iter().map(|&c| tree_json(nodes, c as usize)).collect());
    match &node.widget {
        Widget::Column => json!({ "type": "column", "children": children() }),
        Widget::Row => json!({ "type": "row", "children": children() }),
        Widget::Label(text) => json!({ "type": "label", "text": text }),
        Widget::Button(b) => json!({ "type": "button", "id": b.id, "text": b.text }),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Vec<u8> {
    (0..text.len() / 2).filter_map(|i| u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).ok()).collect()
}

/// The plugin's main loop on the bus. Returns when the editor closes the connection.
pub fn run<P: Plugin>(socket: &str) -> i32 {
    let stream = match UnixStream::connect(socket) {
        Ok(stream) => stream,
        Err(e) => {
            eprintln!("agpu plugin: {socket}: {e}");
            return 2;
        }
    };
    *BUS.lock().unwrap() = Some(Bus { from_editor: BufReader::new(stream.try_clone().expect("a socket")), to_editor: stream, next_id: 0 });
    let mut plugin = P::default();
    loop {
        // the bus is not held while the plugin runs: its own requests take it
        let Some(message) = receive(BUS.lock().unwrap().as_mut().unwrap()) else { return 0 };
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let result = match message.get("method").and_then(Value::as_str) {
            Some("plugin.init") => {
                plugin.init();
                Ok(Value::Null)
            }
            Some("plugin.render") => Ok(tree_json(&plugin.render(), 0)),
            Some("plugin.event") => {
                plugin.on_event(params.get("id").and_then(Value::as_str).unwrap_or(""));
                Ok(Value::Null)
            }
            Some("plugin.saveState") => Ok(json!({ "hex": hex(&plugin.save_state()) })),
            Some("plugin.restoreState") => {
                plugin.restore_state(&unhex(params.get("state").and_then(|s| s.get("hex")).and_then(Value::as_str).unwrap_or("")));
                Ok(Value::Null)
            }
            Some(other) => Err(format!("{other}: this plugin has no such method")),
            None => continue,
        };
        if let Some(id) = message.get("id") {
            let reply = match result {
                Ok(value) => json!({ "id": id, "result": value }),
                Err(why) => json!({ "id": id, "error": { "message": why } }),
            };
            send(BUS.lock().unwrap().as_mut().unwrap(), &reply);
        }
    }
}
