//! Bus protocol v0: the envelope, the error codes and the framing (one JSON object per line).
//!
//! Framing lives in [`encode`] and [`decode`] only, so sockets or MessagePack can replace it later.

use serde_json::{Map, Value, json};
use std::fmt;

/// The protocol version sent in `host.init` and in `AGPU_BUS_PROTOCOL`.
pub const PROTOCOL: u32 = 0;

/// Error codes of the contract.
pub mod code {
    pub const UNKNOWN_METHOD: &str = "unknown-method";
    pub const BAD_PARAMS: &str = "bad-params";
    pub const NOT_FOUND: &str = "not-found";
    pub const DENIED: &str = "denied";
    pub const PLUGIN_ERROR: &str = "plugin-error";
    pub const TIMEOUT: &str = "timeout";
    pub const UNAVAILABLE: &str = "unavailable";
}

/// The `error` member of a response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BusError {
    pub code: String,
    pub message: String,
}

impl BusError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into() }
    }
    pub fn unknown_method(m: impl Into<String>) -> Self {
        Self::new(code::UNKNOWN_METHOD, m)
    }
    pub fn bad_params(m: impl Into<String>) -> Self {
        Self::new(code::BAD_PARAMS, m)
    }
    pub fn not_found(m: impl Into<String>) -> Self {
        Self::new(code::NOT_FOUND, m)
    }
    pub fn denied(m: impl Into<String>) -> Self {
        Self::new(code::DENIED, m)
    }
    pub fn plugin_error(m: impl Into<String>) -> Self {
        Self::new(code::PLUGIN_ERROR, m)
    }
    pub fn timeout(m: impl Into<String>) -> Self {
        Self::new(code::TIMEOUT, m)
    }
    pub fn unavailable(m: impl Into<String>) -> Self {
        Self::new(code::UNAVAILABLE, m)
    }
    pub fn to_value(&self) -> Value {
        json!({ "code": self.code, "message": self.message })
    }
    pub fn from_value(v: &Value) -> Self {
        match v {
            Value::Object(o) => Self {
                code: o.get("code").and_then(Value::as_str).unwrap_or(code::PLUGIN_ERROR).to_string(),
                message: o.get("message").and_then(Value::as_str).unwrap_or("").to_string(),
            },
            other => Self::plugin_error(other.to_string()),
        }
    }
}

impl fmt::Display for BusError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for BusError {}

/// What a request resolves to.
pub type RpcResult = Result<Value, BusError>;

/// One message of the bus.
#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    /// `{"id": 7, "method": "...", "params": {...}}`: must be answered.
    Request { id: Value, method: String, params: Value },
    /// `{"method": "...", "params": {...}}`: no id, no reply.
    Notification { method: String, params: Value },
    /// `{"id": 7, "result": ...}` or `{"id": 7, "error": {"code": "...", "message": "..."}}`.
    Response { id: Value, result: RpcResult },
}

/// One line on the wire (with its `\n`). serde_json never writes a raw newline, so one message is one line.
pub fn encode(message: &Message) -> String {
    let value = match message {
        Message::Request { id, method, params } => json!({ "id": id, "method": method, "params": params }),
        Message::Notification { method, params } => json!({ "method": method, "params": params }),
        Message::Response { id, result: Ok(result) } => json!({ "id": id, "result": result }),
        Message::Response { id, result: Err(error) } => json!({ "id": id, "error": error.to_value() }),
    };
    let mut line = value.to_string();
    line.push('\n');
    line
}

/// Parses one line. A message with `method` is a request (with `id`) or a notification; otherwise it is a response.
pub fn decode(line: &str) -> Result<Message, String> {
    let value: Value = serde_json::from_str(line.trim()).map_err(|e| format!("not JSON ({e})"))?;
    let Value::Object(mut o) = value else { return Err("not a JSON object".into()) };
    let id = o.remove("id").filter(|v| !v.is_null());
    if let Some(method) = o.remove("method") {
        let Value::String(method) = method else { return Err("`method` is not a string".into()) };
        let params = o.remove("params").unwrap_or_else(|| Value::Object(Map::new()));
        return Ok(match id {
            Some(id) => Message::Request { id, method, params },
            None => Message::Notification { method, params },
        });
    }
    let Some(id) = id else { return Err("neither `method` nor `id`".into()) };
    let result = match o.remove("error") {
        Some(e) if !e.is_null() => Err(BusError::from_value(&e)),
        _ => Ok(o.remove("result").unwrap_or(Value::Null)),
    };
    Ok(Message::Response { id, result })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        let messages = [
            Message::Request { id: json!(7), method: "scene.entities".into(), params: json!({"plugin": "a"}) },
            Message::Notification { method: "log.write".into(), params: json!({"text": "two\nlines"}) },
            Message::Response { id: json!(7), result: Ok(json!({"entities": []})) },
            Message::Response { id: json!(8), result: Err(BusError::not_found("no such entity")) },
        ];
        for m in messages {
            let line = encode(&m);
            assert!(line.ends_with('\n') && !line.trim_end().contains('\n'), "{line:?}");
            assert_eq!(decode(&line).unwrap(), m);
        }
    }

    #[test]
    fn tolerates_and_rejects() {
        assert_eq!(decode(r#"{"id":1,"result":null}"#).unwrap(), Message::Response { id: json!(1), result: Ok(Value::Null) });
        assert_eq!(decode(r#"{"method":"x"}"#).unwrap(), Message::Notification { method: "x".into(), params: json!({}) });
        assert!(decode("hello").is_err());
        assert!(decode("[1]").is_err());
        assert!(decode("{}").is_err());
    }
}
