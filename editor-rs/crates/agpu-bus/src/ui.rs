//! The UI tree v0: a typed view of a node, a shape check, and helpers to search and print trees.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// `{"t": type, "id"?: string, ...props, "children"?: [node]}`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Node {
    pub t: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Node>,
    /// Every other member (`text`, `value`, `items`, ...).
    #[serde(flatten)]
    pub props: Map<String, Value>,
}

impl Node {
    pub fn from_value(tree: &Value) -> Result<Node, String> {
        serde_json::from_value(tree.clone()).map_err(|e| e.to_string())
    }
    pub fn text(&self, prop: &str) -> Option<&str> {
        self.props.get(prop).and_then(Value::as_str)
    }
}

/// The node types of v0 that send events (they need an `id`).
pub const INTERACTIVE: &[&str] = &["button", "toggle", "field", "number", "slider", "dropdown", "list", "section", "picker", "vector", "color"];
/// The whole v0 vocabulary.
pub const VOCABULARY: &[&str] =
    &["column", "row", "scroll", "text", "button", "toggle", "field", "number", "slider", "dropdown", "list", "separator",
      // v0.1
      "section", "picker", "vector", "color", "badge", "value", "spacer",
      // v0.2
      "meter", "spark",
      // v0.3
      "image"];

/// Visits every node, parents first.
pub fn walk<'a>(tree: &'a Value, visit: &mut dyn FnMut(&'a Value)) {
    visit(tree);
    // a section's `header` holds nodes too (v0.1)
    for key in ["header", "children"] {
        if let Some(children) = tree.get(key).and_then(Value::as_array) {
            for child in children {
                walk(child, visit);
            }
        }
    }
}

pub fn count(tree: &Value) -> usize {
    let mut n = 0;
    walk(tree, &mut |_| n += 1);
    n
}

pub fn find<'a>(tree: &'a Value, id: &str) -> Option<&'a Value> {
    let mut found = None;
    walk(tree, &mut |node| {
        if found.is_none() && node.get("id").and_then(Value::as_str) == Some(id) {
            found = Some(node);
        }
    });
    found
}

/// The `text` of every `text` node, in order.
pub fn texts(tree: &Value) -> Vec<String> {
    let mut out = Vec::new();
    walk(tree, &mut |node| {
        if node.get("t").and_then(Value::as_str) == Some("text") {
            out.push(node.get("text").and_then(Value::as_str).unwrap_or("").to_string());
        }
    });
    out
}

/// The ids of every node that has one, in order.
pub fn ids(tree: &Value) -> Vec<String> {
    let mut out = Vec::new();
    walk(tree, &mut |node| {
        if let Some(id) = node.get("id").and_then(Value::as_str) {
            out.push(id.to_string());
        }
    });
    out
}

/// What is wrong with a tree's shape (empty = fine): every node an object with a string `t`, `children` an array,
/// interactive nodes with a unique string `id`, the required props of the v0 vocabulary present.
pub fn validate(tree: &Value) -> Vec<String> {
    fn check(node: &Value, path: &str, seen: &mut Vec<String>, problems: &mut Vec<String>) {
        let Some(o) = node.as_object() else {
            problems.push(format!("{path}: a node must be an object"));
            return;
        };
        let Some(t) = o.get("t").and_then(Value::as_str) else {
            problems.push(format!("{path}: `t` missing or not a string"));
            return;
        };
        let here = format!("{path}/{t}");
        match o.get("id") {
            Some(Value::String(id)) if seen.contains(id) => problems.push(format!("{here}: id `{id}` used twice")),
            Some(Value::String(id)) => seen.push(id.clone()),
            Some(_) => problems.push(format!("{here}: `id` must be a string")),
            None if INTERACTIVE.contains(&t) => problems.push(format!("{here}: needs an `id` (it sends events)")),
            None => {}
        }
        let mut need = |prop: &str, ok: &dyn Fn(&Value) -> bool, what: &str| match o.get(prop) {
            Some(v) if ok(v) => {}
            Some(_) => problems.push(format!("{here}: `{prop}` must be {what}")),
            None => problems.push(format!("{here}: `{prop}` missing")),
        };
        match t {
            "text" | "button" => need("text", &Value::is_string, "a string"),
            "toggle" => {
                need("text", &Value::is_string, "a string");
                need("value", &Value::is_boolean, "a boolean");
            }
            "field" => need("value", &Value::is_string, "a string"),
            "number" => need("value", &Value::is_number, "a number"),
            "slider" => {
                for prop in ["value", "min", "max"] {
                    need(prop, &Value::is_number, "a number");
                }
            }
            "dropdown" => {
                need("options", &|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_string)), "an array of strings");
                need("value", &Value::is_string, "a string");
            }
            "list" => need("items", &|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_string)), "an array of strings"),
            _ => {}
        }
        match o.get("children") {
            Some(Value::Array(children)) => {
                for (i, child) in children.iter().enumerate() {
                    check(child, &format!("{here}[{i}]"), seen, problems);
                }
            }
            Some(_) => problems.push(format!("{here}: `children` must be an array")),
            None => {}
        }
    }
    let mut problems = Vec::new();
    check(tree, "", &mut Vec::new(), &mut problems);
    problems
}

/// An indented, one-line-per-node rendering for terminals.
pub fn outline(tree: &Value) -> String {
    fn line(node: &Value, depth: usize, out: &mut String) {
        let t = node.get("t").and_then(Value::as_str).unwrap_or("?");
        out.push_str(&"  ".repeat(depth));
        out.push_str(t);
        if let Some(id) = node.get("id").and_then(Value::as_str) {
            out.push_str(&format!(" #{id}"));
        }
        if let Some(o) = node.as_object() {
            for (key, value) in o {
                if !matches!(key.as_str(), "t" | "id" | "children") {
                    out.push_str(&format!(" {key}={value}"));
                }
            }
        }
        out.push('\n');
        if let Some(children) = node.get("children").and_then(Value::as_array) {
            for child in children {
                line(child, depth + 1, out);
            }
        }
    }
    let mut out = String::new();
    line(tree, 0, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shape() {
        let tree = json!({"t": "column", "children": [
            {"t": "text", "text": "count: 3"}, {"t": "button", "id": "inc", "text": "+1"},
            {"t": "list", "id": "ents", "items": ["a", "b"]}, {"t": "gizmo", "anything": 1}]});
        assert!(validate(&tree).is_empty(), "{:?}", validate(&tree));
        assert_eq!(count(&tree), 5);
        assert_eq!(texts(&tree), ["count: 3"]);
        assert_eq!(find(&tree, "inc").unwrap()["text"], "+1");
        let node = Node::from_value(&tree).unwrap();
        assert_eq!(node.children[1].id.as_deref(), Some("inc"));
        assert_eq!(node.children[0].text("text"), Some("count: 3"));
        let bad = json!({"t": "row", "children": [{"t": "button", "text": "x"}, {"t": "field", "id": "a", "value": 1},
            {"t": "toggle", "id": "a", "text": "t", "value": true}, {"text": "no type"}]});
        assert_eq!(validate(&bad).len(), 4, "{:?}", validate(&bad));
        assert!(outline(&tree).contains("  button #inc text=\"+1\""));
    }
}
