//! Builders for the UI vocabulary of bus protocol v0. A [`Node`] is plain data (`{"t": ..., ...props, "children"}`);
//! one function per node type, named as on the wire, id first, then the main property:
//!
//! ```
//! use agpu_editor_sdk::ui;
//! let tree = ui::column([
//!     ui::text("Hello").title(),
//!     ui::row([ui::button("inc", "+1"), ui::field("say", "hi").label("Say")]).gap(8),
//!     ui::list("entities", ["Cube", "Light"]).selected(0),
//! ]);
//! assert_eq!(tree.to_value()["children"][1]["children"][0]["id"], "inc");
//! ```
use serde_json::{Map, Value};

/// One node of a UI tree.
#[derive(Clone, Debug, PartialEq)]
pub struct Node(Map<String, Value>);

impl serde::Serialize for Node {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(s)
    }
}

impl From<Node> for Value {
    fn from(node: Node) -> Value {
        Value::Object(node.0)
    }
}

/// A `text` node's look.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Title,
    Dim,
    Mono,
}

impl Node {
    /// Any property, for vocabulary newer than this SDK (the renderer ignores what it does not know).
    pub fn prop(mut self, key: &str, value: impl Into<Value>) -> Node {
        self.0.insert(key.to_string(), value.into());
        self
    }
    /// Appends one child (`column`, `row`, `scroll`).
    pub fn child(mut self, child: Node) -> Node {
        match self.0.entry("children").or_insert_with(|| Value::Array(Vec::new())) {
            Value::Array(children) => children.push(child.into()),
            other => *other = Value::Array(vec![child.into()]),
        }
        self
    }
    /// Appends children.
    pub fn children(mut self, children: impl IntoIterator<Item = Node>) -> Node {
        for child in children {
            self = self.child(child);
        }
        self
    }
    /// Space between children of a `column` or `row`.
    pub fn gap(self, gap: u32) -> Node {
        self.prop("gap", gap)
    }
    /// The caption of a `field`, `number`, `slider` or `dropdown`.
    pub fn label(self, label: impl Into<String>) -> Node {
        self.prop("label", label.into())
    }
    /// A `text` node's style.
    pub fn style(self, style: Style) -> Node {
        self.prop("style", match style {
            Style::Title => "title",
            Style::Dim => "dim",
            Style::Mono => "mono",
        })
    }
    pub fn title(self) -> Node {
        self.style(Style::Title)
    }
    pub fn dim(self) -> Node {
        self.style(Style::Dim)
    }
    pub fn mono(self) -> Node {
        self.style(Style::Mono)
    }
    /// Lower bound of a `number`.
    pub fn min(self, min: f64) -> Node {
        self.prop("min", min)
    }
    /// Upper bound of a `number`.
    pub fn max(self, max: f64) -> Node {
        self.prop("max", max)
    }
    /// Step of a `number`.
    pub fn step(self, step: f64) -> Node {
        self.prop("step", step)
    }
    /// The selected row of a `list`.
    pub fn selected(self, index: usize) -> Node {
        self.prop("selected", index)
    }
    /// The node as a JSON value (what goes on the wire).
    pub fn to_value(&self) -> Value {
        Value::Object(self.0.clone())
    }
}

/// A node of any type: `node("canvas").prop("id", "graph")`.
pub fn node(t: &str) -> Node {
    let mut map = Map::new();
    map.insert("t".into(), t.into());
    Node(map)
}

fn with_id(t: &str, id: &str) -> Node {
    node(t).prop("id", id)
}

fn container(t: &str, children: impl IntoIterator<Item = Node>) -> Node {
    node(t).prop("children", Value::Array(children.into_iter().map(Value::from).collect()))
}

pub fn column(children: impl IntoIterator<Item = Node>) -> Node {
    container("column", children)
}

pub fn row(children: impl IntoIterator<Item = Node>) -> Node {
    container("row", children)
}

pub fn scroll(children: impl IntoIterator<Item = Node>) -> Node {
    container("scroll", children)
}

pub fn text(text: impl Into<String>) -> Node {
    node("text").prop("text", text.into())
}

/// Sends `click`.
pub fn button(id: &str, text: impl Into<String>) -> Node {
    with_id("button", id).prop("text", text.into())
}

/// Sends `change` (bool).
pub fn toggle(id: &str, text: impl Into<String>, value: bool) -> Node {
    with_id("toggle", id).prop("text", text.into()).prop("value", value)
}

/// Sends `change` and `submit` (string).
pub fn field(id: &str, value: impl Into<String>) -> Node {
    with_id("field", id).prop("value", value.into())
}

/// Sends `change` (number). Optional `.label()`, `.min()`, `.max()`, `.step()`.
pub fn number(id: &str, value: f64) -> Node {
    with_id("number", id).prop("value", value)
}

/// Sends `change` (number).
pub fn slider(id: &str, value: f64, min: f64, max: f64) -> Node {
    with_id("slider", id).prop("value", value).prop("min", min).prop("max", max)
}

/// Sends `change` (string).
pub fn dropdown<T: Into<String>>(id: &str, options: impl IntoIterator<Item = T>, value: impl Into<String>) -> Node {
    let options: Vec<Value> = options.into_iter().map(|o| Value::String(o.into())).collect();
    with_id("dropdown", id).prop("options", options).prop("value", value.into())
}

/// Sends `select` (index).
pub fn list<T: Into<String>>(id: &str, items: impl IntoIterator<Item = T>) -> Node {
    let items: Vec<Value> = items.into_iter().map(|o| Value::String(o.into())).collect();
    with_id("list", id).prop("items", items)
}

pub fn separator() -> Node {
    node("separator")
}
