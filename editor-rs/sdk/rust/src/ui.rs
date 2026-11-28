//! Builders for the UI vocabulary of bus protocol v0 and its v0.1 additions. A [`Node`] is plain data (`{"t": ..., ...props, "children"}`);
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

impl From<Value> for Node {
    /// A raw node from JSON, for vocabulary newer than this SDK: `Node::from(json!({"t": "canvas", "id": "g"}))`.
    /// Anything but an object becomes a `text` node showing the value.
    fn from(value: Value) -> Node {
        match value {
            Value::Object(map) => Node(map),
            Value::String(text) => self::text(text),
            other => self::text(other.to_string()),
        }
    }
}

/// The look of a `text` (`Title`, `Dim`, `Mono`), a `button` (`Ghost`, `Danger`) or a `value` (`Live`, `Warn`, `Dim`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Title,
    Dim,
    Mono,
    Ghost,
    Danger,
    Live,
    Warn,
}

/// A `list` row: a plain string, or [`item`] with a detail and badges.
#[derive(Clone, Debug, PartialEq)]
pub struct ListItem(Value);

impl<T: Into<String>> From<T> for ListItem {
    fn from(text: T) -> ListItem {
        ListItem(Value::String(text.into()))
    }
}

impl ListItem {
    fn set(mut self, key: &str, value: Value) -> ListItem {
        if let Value::Object(map) = &mut self.0 {
            map.insert(key.to_string(), value);
        }
        self
    }
    /// Dim text after the row's text.
    pub fn detail(self, detail: impl Into<String>) -> ListItem {
        self.set("detail", detail.into().into())
    }
    pub fn badge(self, badge: impl Into<String>) -> ListItem {
        self.set("badge", badge.into().into())
    }
    /// The badge's colour (see [`badge`]).
    pub fn color(self, color: impl Into<String>) -> ListItem {
        self.set("color", color.into().into())
    }
    /// More badges: [`badge`] nodes (their `text` and `color` are used).
    pub fn badges(self, badges: impl IntoIterator<Item = Node>) -> ListItem {
        let badges = badges.into_iter().map(|b| {
            let mut kept = Map::new();
            for key in ["text", "color"] {
                if let Some(value) = b.0.get(key) {
                    kept.insert(key.to_string(), value.clone());
                }
            }
            Value::Object(kept)
        });
        self.set("badges", Value::Array(badges.collect()))
    }
}

/// A `list` item with more than its text: `ui::item("Crate").detail("model").badge("GPU").color("green")`.
pub fn item(text: impl Into<String>) -> ListItem {
    let mut map = Map::new();
    map.insert("text".into(), text.into().into());
    ListItem(Value::Object(map))
}

/// A `picker` option: a plain string, or [`option`] with a value, a detail and a badge.
#[derive(Clone, Debug, PartialEq)]
pub struct PickerOption(Value);

impl<T: Into<String>> From<T> for PickerOption {
    fn from(text: T) -> PickerOption {
        PickerOption(Value::String(text.into()))
    }
}

impl PickerOption {
    fn set(mut self, key: &str, value: Value) -> PickerOption {
        if let Value::Object(map) = &mut self.0 {
            map.insert(key.to_string(), value);
        }
        self
    }
    /// What the row shows (default: the value).
    pub fn text(self, text: impl Into<String>) -> PickerOption {
        self.set("text", text.into().into())
    }
    pub fn detail(self, detail: impl Into<String>) -> PickerOption {
        self.set("detail", detail.into().into())
    }
    pub fn badge(self, badge: impl Into<String>) -> PickerOption {
        self.set("badge", badge.into().into())
    }
    pub fn color(self, color: impl Into<String>) -> PickerOption {
        self.set("color", color.into().into())
    }
}

/// A `picker` option: the `value` its `change` event carries, and what the row shows:
/// `ui::option("Bouncer").text("Bouncer").detail("Motion").badge("GPU").color("green")`.
pub fn option(value: impl Into<Value>) -> PickerOption {
    let value = value.into();
    let text = match &value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    let mut map = Map::new();
    map.insert("value".into(), value);
    map.insert("text".into(), text.into());
    PickerOption(Value::Object(map))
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
    /// The style of a `text`, `button` or `value`.
    pub fn style(self, style: Style) -> Node {
        self.prop("style", match style {
            Style::Title => "title",
            Style::Dim => "dim",
            Style::Mono => "mono",
            Style::Ghost => "ghost",
            Style::Danger => "danger",
            Style::Live => "live",
            Style::Warn => "warn",
        })
    }
    /// A quiet `button`.
    pub fn ghost(self) -> Node {
        self.style(Style::Ghost)
    }
    /// A `button` that destroys something.
    pub fn danger(self) -> Node {
        self.style(Style::Danger)
    }
    /// A `value` that changes while the game runs.
    pub fn live(self) -> Node {
        self.style(Style::Live)
    }
    /// A `value` that needs attention.
    pub fn warn(self) -> Node {
        self.style(Style::Warn)
    }
    /// How a `section` starts (default: open). The editor keeps the open state itself afterwards.
    pub fn open(self, open: bool) -> Node {
        self.prop("open", open)
    }
    /// Nodes at the right of a `section`'s title row: badges, toggles, buttons, a picker.
    pub fn header(self, nodes: impl IntoIterator<Item = Node>) -> Node {
        self.prop("header", Value::Array(nodes.into_iter().map(Value::from).collect()))
    }
    /// The colour of a `badge` (or of a `value`'s badge): `green`, `blue`, `purple`, `red`, `yellow`, `orange`,
    /// `gray` or `#rrggbb` (the editor: green = GPU, blue = CPU, purple = Mixed).
    pub fn color(self, color: impl Into<String>) -> Node {
        self.prop("color", color.into())
    }
    /// A badge after a `value`'s text.
    pub fn badge(self, badge: impl Into<String>) -> Node {
        self.prop("badge", badge.into())
    }
    /// The captions of a `vector`'s numbers (default X Y Z W).
    pub fn labels<T: Into<String>>(self, labels: impl IntoIterator<Item = T>) -> Node {
        self.prop("labels", Value::Array(labels.into_iter().map(|l| Value::String(l.into())).collect()))
    }
    /// A `toggle` or `number` whose value differs across a multi-selection (shown as a dash).
    pub fn mixed(self, mixed: bool) -> Node {
        self.prop("mixed", mixed)
    }
    /// The same per number of a `vector`.
    pub fn mixed_each(self, mixed: impl IntoIterator<Item = bool>) -> Node {
        self.prop("mixed", Value::Array(mixed.into_iter().map(Value::Bool).collect()))
    }
    /// A `number` with `min` and `max` drawn as a box to type in plus a track.
    pub fn slider(self) -> Node {
        self.prop("slider", true)
    }
    /// A width in points (v0.2): a `slider` inside a `row` gets no room without one; also `meter` and `spark`.
    pub fn width(self, width: f64) -> Node {
        self.prop("width", width)
    }
    /// A `number` that holds whole numbers.
    pub fn integer(self) -> Node {
        self.prop("integer", true)
    }
    /// Grey text in an empty `field`, or in a `picker`'s search box.
    pub fn placeholder(self, placeholder: impl Into<String>) -> Node {
        self.prop("placeholder", placeholder.into())
    }
    /// Whether a `picker` has a search box (default: yes).
    pub fn search(self, search: bool) -> Node {
        self.prop("search", search)
    }
    /// A `picker` as wide as its row.
    pub fn wide(self) -> Node {
        self.prop("wide", true)
    }
    /// A `list` where Cmd-click and Shift-click send `select` with `{index, mode: "toggle" | "range"}` (a plain
    /// click still sends the index).
    pub fn multi(self) -> Node {
        self.prop("multi", true)
    }
    /// The selected rows of a `list`.
    pub fn selected_many(self, indices: impl IntoIterator<Item = usize>) -> Node {
        self.prop("selected", Value::Array(indices.into_iter().map(Value::from).collect()))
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
    /// Lower bound of a `number` or a `vector`.
    pub fn min(self, min: f64) -> Node {
        self.prop("min", min)
    }
    /// Upper bound of a `number`.
    pub fn max(self, max: f64) -> Node {
        self.prop("max", max)
    }
    /// Step of a `number`; of a `vector`: the change per pixel of scrubbing.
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

/// Sends `select` (index). Items are strings or [`item`]s. Optional `.selected()`, `.selected_many()`, `.multi()`.
pub fn list<T: Into<ListItem>>(id: &str, items: impl IntoIterator<Item = T>) -> Node {
    let items: Vec<Value> = items.into_iter().map(|o| o.into().0).collect();
    with_id("list", id).prop("items", items)
}

pub fn separator() -> Node {
    node("separator")
}

// ---- v0.1 vocabulary ----

/// A collapsible section. Sends `toggle` (bool: now open), for information. Optional `.open(false)`,
/// `.header([nodes])`.
pub fn section(id: &str, title: impl Into<String>, children: impl IntoIterator<Item = Node>) -> Node {
    with_id("section", id).prop("title", title.into()).prop("children", Value::Array(children.into_iter().map(Value::from).collect()))
}

/// A small coloured label. Optional `.color()`.
pub fn badge(text: impl Into<String>) -> Node {
    node("badge").prop("text", text.into())
}

/// Two to four numbers in a row, each scrubbed by its label. Sends `change` (the whole array). Optional `.label()`,
/// `.labels()`, `.step()`, `.min()`, `.max()`, `.mixed_each()`.
pub fn vector(id: &str, value: impl IntoIterator<Item = f64>) -> Node {
    with_id("vector", id).prop("value", Value::Array(value.into_iter().map(Value::from).collect()))
}

/// A colour swatch: `[r, g, b]` or `[r, g, b, a]`, 0..1. Sends `change` (an array of the same length).
pub fn color(id: &str, value: impl IntoIterator<Item = f64>) -> Node {
    with_id("color", id).prop("value", Value::Array(value.into_iter().map(Value::from).collect()))
}

/// A button that opens a searchable list. `text` is the caption (the current choice, or an action such as
/// "Add component"); options are strings or [`option`]s. Sends `change` (the option's value). Optional `.label()`,
/// `.search()`, `.placeholder()`, `.wide()`.
pub fn picker<T: Into<PickerOption>>(id: &str, text: impl Into<String>, options: impl IntoIterator<Item = T>) -> Node {
    let options: Vec<Value> = options.into_iter().map(|o| o.into().0).collect();
    with_id("picker", id).prop("text", text.into()).prop("options", options)
}

/// A read-only labelled value in line with the editable rows. Optional `.live()`, `.warn()`, `.dim()`, `.badge()`,
/// `.color()`.
pub fn value(label: impl Into<String>, text: impl Into<String>) -> Node {
    node("value").prop("label", label.into()).prop("text", text.into())
}

/// Takes the free room of a `row`.
pub fn spacer() -> Node {
    node("spacer")
}

/// Splits an id made at run time: `indexed("c3.Speed", "c")` is `Some((3, "Speed"))`, `indexed("c3", "c")` is
/// `Some((3, ""))`, anything else `None`. For rows of generated widgets (see `Plugin::on_prefix`).
pub fn indexed<'a>(id: &'a str, prefix: &str) -> Option<(usize, &'a str)> {
    let rest = id.strip_prefix(prefix)?;
    let (number, field) = rest.split_once('.').unwrap_or((rest, ""));
    Some((number.parse().ok()?, field))
}
