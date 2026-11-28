//! Writing a JSON document back so that only what changed changes: [`rewrite`] takes the file's text as it was and the
//! document as it is now, and returns the text with the changed values patched in place. Everything else (layout,
//! indentation, which objects sit on one line, how numbers are spelled, key order, the last newline) is copied
//! byte for byte. A value that is new is written in the style of what surrounds it.
//!
//! How: the old text is scanned into a tree of spans; old and new values are walked together. Equal values copy their
//! span. Objects pair members by key; arrays pair elements by their `id` or `name` when every element has one (the
//! scene's entities and tables), else by position. The text between two members that were neighbours is copied; a
//! new neighbour gets the container's own separator. A changed number keeps the old spelling of whole numbers
//! (`2.0` stays a float, `2` an integer).
use serde_json::Value;

struct Node {
    start: usize,
    end: usize,
    kind: Kind,
}

enum Kind {
    Scalar,
    Array(Vec<Node>),
    /// (key, where the key's quote starts, where the key's closing quote ends, the value)
    Object(Vec<(String, usize, usize, Node)>),
}

struct Scanner<'a> {
    text: &'a [u8],
    at: usize,
}

impl Scanner<'_> {
    fn space(&mut self) {
        while self.at < self.text.len() && matches!(self.text[self.at], b' ' | b'\t' | b'\r' | b'\n') {
            self.at += 1;
        }
    }

    fn string(&mut self) -> Option<()> {
        if self.text.get(self.at) != Some(&b'"') {
            return None;
        }
        self.at += 1;
        while self.at < self.text.len() {
            match self.text[self.at] {
                b'\\' => self.at += 2,
                b'"' => {
                    self.at += 1;
                    return Some(());
                }
                _ => self.at += 1,
            }
        }
        None
    }

    fn value(&mut self) -> Option<Node> {
        self.space();
        let start = self.at;
        match *self.text.get(self.at)? {
            b'{' => {
                self.at += 1;
                let mut members = Vec::new();
                loop {
                    self.space();
                    if self.text.get(self.at) == Some(&b'}') {
                        self.at += 1;
                        break;
                    }
                    let key_start = self.at;
                    self.string()?;
                    let key_end = self.at;
                    let key: String = serde_json::from_slice(&self.text[key_start..key_end]).ok()?;
                    self.space();
                    if self.text.get(self.at) != Some(&b':') {
                        return None;
                    }
                    self.at += 1;
                    let value = self.value()?;
                    members.push((key, key_start, key_end, value));
                    self.space();
                    match self.text.get(self.at)? {
                        b',' => self.at += 1,
                        b'}' => {}
                        _ => return None,
                    }
                }
                Some(Node { start, end: self.at, kind: Kind::Object(members) })
            }
            b'[' => {
                self.at += 1;
                let mut items = Vec::new();
                loop {
                    self.space();
                    if self.text.get(self.at) == Some(&b']') {
                        self.at += 1;
                        break;
                    }
                    items.push(self.value()?);
                    self.space();
                    match self.text.get(self.at)? {
                        b',' => self.at += 1,
                        b']' => {}
                        _ => return None,
                    }
                }
                Some(Node { start, end: self.at, kind: Kind::Array(items) })
            }
            b'"' => {
                self.string()?;
                Some(Node { start, end: self.at, kind: Kind::Scalar })
            }
            _ => {
                while self.at < self.text.len() && !matches!(self.text[self.at], b',' | b']' | b'}' | b' ' | b'\t' | b'\r' | b'\n') {
                    self.at += 1;
                }
                (self.at > start).then_some(Node { start, end: self.at, kind: Kind::Scalar })
            }
        }
    }
}

/// How the file writes things, for values that are new.
struct Style {
    /// Arrays of plain values sit on one line (`[0.0, 1.1, 0.0]`) rather than one value per line.
    leaves_inline: bool,
    /// Between the items of a one-line container: ", " or ",".
    inline_separator: String,
    /// Between a key and its value: ": " or ":".
    colon: String,
    /// One step of indentation.
    unit: String,
    /// Whole numbers inside arrays are spelled as floats (`3.0`).
    floats: bool,
}

fn survey(text: &str, node: &Node, style: &mut Style, counts: &mut [usize; 4], found: &mut [bool; 2]) {
    let slice = &text[node.start..node.end];
    match &node.kind {
        Kind::Scalar => {}
        Kind::Array(items) => {
            if items.len() > 1 && items.iter().all(|i| matches!(i.kind, Kind::Scalar)) {
                counts[if slice.contains('\n') { 1 } else { 0 }] += 1;
                if !slice.contains('\n') && !found[0] {
                    found[0] = true;
                    style.inline_separator = text[items[0].end..items[1].start].to_string();
                }
                for item in items {
                    let t = &text[item.start..item.end];
                    if t.parse::<f64>().is_ok_and(|n| n.fract() == 0.0) {
                        counts[if t.contains('.') { 2 } else { 3 }] += 1;
                    }
                }
            }
            items.iter().for_each(|i| survey(text, i, style, counts, found));
        }
        Kind::Object(members) => {
            if let Some((_, _, key_end, value)) = members.first() {
                if !found[1] {
                    found[1] = true;
                    style.colon = text[*key_end..value.start].to_string();
                }
            }
            members.iter().for_each(|m| survey(text, &m.3, style, counts, found));
        }
    }
}

/// The whitespace a line starts with, for the line that holds `at`.
fn indent_at(text: &str, at: usize) -> &str {
    let line = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let end = text[line..].find(|c: char| c != ' ' && c != '\t').map_or(text.len(), |i| line + i);
    &text[line..end.min(at)]
}

fn number_text(n: &serde_json::Number, as_float: bool) -> String {
    match n.as_f64() {
        Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => {
            if as_float { format!("{:.1}", f) } else { format!("{}", f as i64) }
        }
        _ => n.to_string(),
    }
}

/// A value that has no old text: written in the file's style. `pretty`: over several lines, `indent` being the
/// indentation of the line it starts on.
fn fresh(value: &Value, style: &Style, pretty: bool, indent: &str, in_array: bool) -> String {
    match value {
        Value::Number(n) => number_text(n, in_array && style.floats),
        Value::Array(items) if !items.is_empty() => {
            let leaf = items.iter().all(|i| !i.is_array() && !i.is_object());
            if pretty && !(leaf && style.leaves_inline) {
                let inner = format!("{indent}{}", style.unit);
                let parts: Vec<String> = items.iter().map(|i| format!("{inner}{}", fresh(i, style, true, &inner, true))).collect();
                format!("[\n{}\n{indent}]", parts.join(",\n"))
            } else {
                let parts: Vec<String> = items.iter().map(|i| fresh(i, style, false, indent, true)).collect();
                format!("[{}]", parts.join(&style.inline_separator))
            }
        }
        Value::Object(members) if !members.is_empty() => {
            let key = |k: &String| serde_json::to_string(k).unwrap_or_default();
            if pretty {
                let inner = format!("{indent}{}", style.unit);
                let parts: Vec<String> = members.iter().map(|(k, v)| format!("{inner}{}{}{}", key(k), style.colon, fresh(v, style, true, &inner, false))).collect();
                format!("{{\n{}\n{indent}}}", parts.join(",\n"))
            } else {
                let parts: Vec<String> = members.iter().map(|(k, v)| format!("{}{}{}", key(k), style.colon, fresh(v, style, false, indent, false))).collect();
                format!("{{{}}}", parts.join(&style.inline_separator))
            }
        }
        other => other.to_string(),
    }
}

/// What pairs the elements of an array across an edit: the member every element has and none shares.
fn identity<'a>(old: &'a [Value], new: &'a [Value]) -> Option<&'static str> {
    ["id", "name"].into_iter().find(|key| {
        let unique = |list: &[Value]| {
            let mut seen: Vec<&Value> = Vec::new();
            list.iter().all(|v| match v.get(*key) {
                Some(k) if !seen.contains(&k) => {
                    seen.push(k);
                    true
                }
                _ => false,
            })
        };
        !old.is_empty() && unique(old) && unique(new)
    })
}

struct Writer<'a> {
    text: &'a str,
    style: Style,
}

impl Writer<'_> {
    /// The members of a container, old ones patched and new ones written fresh, with the old text between them.
    /// `spans`: each old member's (start, end); `parts`: the new members in order as (old index or none, text).
    fn container(&self, node: &Node, spans: &[(usize, usize)], parts: Vec<(Option<usize>, String)>, brackets: (&str, &str)) -> String {
        if parts.is_empty() {
            return format!("{}{}", brackets.0, brackets.1);
        }
        let (open, close) = match (spans.first(), spans.last()) {
            (Some(first), Some(last)) => (&self.text[node.start..first.0], &self.text[last.1..node.end]),
            _ => (brackets.0, brackets.1),
        };
        // between two members that were not neighbours: what this container puts between members
        let separator = match spans {
            [a, b, ..] => self.text[a.1..b.0].to_string(),
            _ if open.contains('\n') => format!(",{}", &open[1..]),
            _ => self.style.inline_separator.clone(),
        };
        let mut out = String::from(open);
        let mut previous: Option<usize> = None;
        for (index, (old, part)) in parts.iter().enumerate() {
            if index > 0 {
                match (previous, old) {
                    (Some(a), Some(b)) if *b == a + 1 => out.push_str(&self.text[spans[a].1..spans[*b].0]),
                    _ => out.push_str(&separator),
                }
            }
            out.push_str(part);
            previous = *old;
        }
        out.push_str(close);
        out
    }

    /// Whether a new member of this container goes over several lines: as its container-valued siblings do; with
    /// none, as the container itself does (and then leaf arrays follow the file's habit).
    fn pretty_here(&self, node: &Node, siblings: &[&Node]) -> bool {
        let containers: Vec<&&Node> = siblings.iter().filter(|s| !matches!(s.kind, Kind::Scalar) && s.end - s.start > 2).collect();
        if containers.is_empty() { self.text[node.start..node.end].contains('\n') } else { containers.iter().any(|s| self.text[s.start..s.end].contains('\n')) }
    }

    fn emit(&self, node: &Node, old: &Value, new: &Value) -> String {
        let span = &self.text[node.start..node.end];
        if old == new {
            return span.to_string();
        }
        match (&node.kind, old, new) {
            (Kind::Object(members), Value::Object(_), Value::Object(now)) => {
                let spans: Vec<(usize, usize)> = members.iter().map(|m| (m.1, m.3.end)).collect();
                let siblings: Vec<&Node> = members.iter().map(|m| &m.3).collect();
                let pretty = self.pretty_here(node, &siblings);
                let indent = members.first().map_or(String::new(), |m| indent_at(self.text, m.1).to_string());
                let colon = members.first().map_or(self.style.colon.clone(), |m| self.text[m.2..m.3.start].to_string());
                let parts = now
                    .iter()
                    .map(|(key, value)| match members.iter().position(|m| m.0 == *key) {
                        Some(at) => {
                            let m = &members[at];
                            (Some(at), format!("{}{}", &self.text[m.1..m.3.start], self.emit(&m.3, &old[key], value)))
                        }
                        None => (None, format!("{}{colon}{}", serde_json::to_string(key).unwrap_or_default(), fresh(value, &self.style, pretty, &indent, false))),
                    })
                    .collect();
                self.container(node, &spans, parts, ("{", "}"))
            }
            (Kind::Array(items), Value::Array(before), Value::Array(now)) => {
                let spans: Vec<(usize, usize)> = items.iter().map(|i| (i.start, i.end)).collect();
                let siblings: Vec<&Node> = items.iter().collect();
                let pretty = self.pretty_here(node, &siblings);
                let indent = items.first().map_or(String::new(), |i| indent_at(self.text, i.start).to_string());
                // which old element each new one is
                let pairs: Vec<Option<usize>> = match identity(before, now) {
                    Some(key) => now.iter().map(|v| before.iter().position(|b| b.get(key) == v.get(key))).collect(),
                    None if before.len() == now.len() => (0..now.len()).map(Some).collect(),
                    None => {
                        // the same start and the same end; what is between is new
                        let head = before.iter().zip(now).take_while(|(a, b)| a == b).count();
                        let tail = before[head..].iter().rev().zip(now[head..].iter().rev()).take_while(|(a, b)| a == b).count();
                        (0..now.len()).map(|i| if i < head { Some(i) } else if i >= now.len() - tail { Some(before.len() - (now.len() - i)) } else { None }).collect()
                    }
                };
                let parts = now
                    .iter()
                    .zip(pairs)
                    .map(|(value, pair)| match pair.filter(|at| *at < items.len()) {
                        Some(at) => (Some(at), self.emit(&items[at], &before[at], value)),
                        None => (None, fresh(value, &self.style, pretty, &indent, true)),
                    })
                    .collect();
                self.container(node, &spans, parts, ("[", "]"))
            }
            // a number changed: whole numbers keep the spelling the old one had
            (Kind::Scalar, Value::Number(_), Value::Number(n)) => number_text(n, span.contains(['.', 'e', 'E'])),
            _ => {
                let pretty = span.contains('\n');
                fresh(new, &self.style, pretty, indent_at(self.text, node.start), false)
            }
        }
    }
}

/// `original` with the differences between what it parses to and `new` patched in. `None`: the text is not JSON
/// this scanner reads (the caller writes the document its own way).
pub fn rewrite(original: &str, new: &Value) -> Option<String> {
    let old: Value = serde_json::from_str(original).ok()?;
    let mut scanner = Scanner { text: original.as_bytes(), at: 0 };
    let root = scanner.value()?;
    scanner.space();
    if scanner.at != original.len() {
        return None;
    }
    let mut style = Style { leaves_inline: true, inline_separator: ", ".into(), colon: ": ".into(), unit: "  ".into(), floats: false };
    let (mut counts, mut found) = ([0usize; 4], [false; 2]);
    survey(original, &root, &mut style, &mut counts, &mut found);
    style.leaves_inline = counts[0] >= counts[1];
    style.floats = counts[2] > counts[3];
    // one step of indentation: the first member of the root against the root itself
    let first = match &root.kind {
        Kind::Object(members) => members.first().map(|m| m.1),
        Kind::Array(items) => items.first().map(|i| i.start),
        Kind::Scalar => None,
    };
    if let Some(first) = first {
        let unit = indent_at(original, first);
        if original[root.start..first].contains('\n') && !unit.is_empty() {
            style.unit = unit.to_string();
        }
    }
    let writer = Writer { text: original, style };
    let body = writer.emit(&root, &old, new);
    let text = format!("{}{}{}", &original[..root.start], body, &original[root.end..]);
    // never hand back text that does not say what the document says
    let back: Value = serde_json::from_str(&text).ok()?;
    same(&back, new).then_some(text)
}

/// Equal as documents: 3 and 3.0 are the same number.
pub fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a == b || a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        (Value::Object(a), Value::Object(b)) => a.len() == b.len() && a.iter().all(|(k, v)| b.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

/// Rewrites a JSON file on disk for a new value of it, keeping its layout; a file that does not exist or does not
/// scan is written pretty. Nothing is written when the text would not change. True: the file was written.
pub fn write_file(path: &std::path::Path, new: &Value) -> std::io::Result<bool> {
    let original = std::fs::read_to_string(path).ok();
    let text = original.as_deref().and_then(|text| rewrite(text, new)).unwrap_or_else(|| pretty(new));
    if original.as_deref() == Some(text.as_str()) {
        return Ok(false);
    }
    std::fs::write(path, text).map(|_| true)
}

/// Changes a JSON file on disk in place: `change` edits its value and says how many things it changed; the file is
/// written (layout kept, only those values touched) when that is more than none. Returns the count.
pub fn patch_file(path: &std::path::Path, change: &dyn Fn(&mut Value) -> usize) -> std::io::Result<usize> {
    let text = std::fs::read_to_string(path)?;
    let mut value: Value = serde_json::from_str(&text).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let changed = change(&mut value);
    if changed > 0 {
        let patched = rewrite(&text, &value).unwrap_or_else(|| pretty(&value));
        if patched != text {
            std::fs::write(path, patched)?;
        }
    }
    Ok(changed)
}

/// A document with no text to follow: one space of indentation, one value per line.
pub fn pretty(value: &Value) -> String {
    let mut text = Vec::new();
    let mut serializer = serde_json::Serializer::with_formatter(&mut text, serde_json::ser::PrettyFormatter::with_indent(b" "));
    let _ = serde::Serialize::serialize(value, &mut serializer);
    String::from_utf8(text).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::{Path, PathBuf};

    fn lines_changed(a: &str, b: &str) -> (usize, usize) {
        let (a, b): (Vec<&str>, Vec<&str>) = (a.lines().collect(), b.lines().collect());
        let head = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
        let tail = a[head..].iter().rev().zip(b[head..].iter().rev()).take_while(|(x, y)| x == y).count();
        (a.len() - head - tail, b.len() - head - tail)
    }

    const COMPACT: &str = r#"{"schema": 1, "camera": {"position": [0.0, 1.1, 0.0], "fov": 40.0},
 "entities": [
  {"id": 1, "name": "Floor", "position": [0.0, 0.0, 0.0]},
  {"id": 2, "name": "Tent", "mesh": "tent", "position": [1.5, 0.0, -2.0], "components": [{"type": "Spinner", "Speed": 120.0}]},
  {"id": 3, "name": "Fire", "position": [0.0, 0.0, 1.0]}
 ]}
"#;

    const PRETTY: &str = "{\n \"entities\": [\n  {\n   \"id\": 1,\n   \"name\": \"Box\",\n   \"position\": [\n    0,\n    1.20,\n    0\n   ]\n  }\n ]\n}";

    #[test]
    fn nothing_changed_is_the_same_bytes() {
        for text in [COMPACT, PRETTY, "[]", "{ }", " {\"a\":1,\"b\":[1,2 ,3]}\n\n"] {
            let value: Value = serde_json::from_str(text).unwrap();
            assert_eq!(rewrite(text, &value).unwrap(), text);
        }
    }

    #[test]
    fn one_value_is_one_line() {
        let mut doc: Value = serde_json::from_str(COMPACT).unwrap();
        doc["entities"][1]["components"][0]["Speed"] = json!(480);
        doc["entities"][1]["position"] = json!([1.5, 2, -2]);
        let out = rewrite(COMPACT, &doc).unwrap();
        assert_eq!(lines_changed(COMPACT, &out), (1, 1));
        // whole numbers keep the file's spelling
        assert!(out.contains(r#"{"id": 2, "name": "Tent", "mesh": "tent", "position": [1.5, 2.0, -2.0], "components": [{"type": "Spinner", "Speed": 480.0}]},"#), "{out}");

        let mut doc: Value = serde_json::from_str(PRETTY).unwrap();
        doc["entities"][0]["position"][1] = json!(2.5);
        let out = rewrite(PRETTY, &doc).unwrap();
        assert_eq!(lines_changed(PRETTY, &out), (1, 1));
        assert!(out.contains("\n    2.5,\n"));
    }

    #[test]
    fn new_things_follow_their_surroundings() {
        // compact file: a component, a member and an entity each stay on their line
        let mut doc: Value = serde_json::from_str(COMPACT).unwrap();
        doc["entities"][2]["components"] = json!([{ "type": "Bouncer", "Height": 80 }]);
        doc["entities"][1]["components"].as_array_mut().unwrap().push(json!({ "type": "Bouncer" }));
        doc["entities"].as_array_mut().unwrap().push(json!({ "id": 4, "name": "New", "position": [0, 1, 0] }));
        let out = rewrite(COMPACT, &doc).unwrap();
        assert!(out.contains(r#"  {"id": 3, "name": "Fire", "position": [0.0, 0.0, 1.0], "components": [{"type": "Bouncer", "Height": 80}]},"#), "{out}");
        assert!(out.contains(r#""components": [{"type": "Spinner", "Speed": 120.0}, {"type": "Bouncer"}]},"#), "{out}");
        assert!(out.contains("\n  {\"id\": 4, \"name\": \"New\", \"position\": [0.0, 1.0, 0.0]}\n ]}\n"), "{out}");
        assert_eq!(lines_changed(COMPACT, &out), (2, 3));
        // an entity deleted: its line goes, the others stay as they are
        let mut doc: Value = serde_json::from_str(COMPACT).unwrap();
        doc["entities"].as_array_mut().unwrap().remove(1);
        let out = rewrite(COMPACT, &doc).unwrap();
        assert_eq!(lines_changed(COMPACT, &out), (1, 0));
        // the last one deleted: the one before loses its comma
        let mut doc: Value = serde_json::from_str(COMPACT).unwrap();
        doc["entities"].as_array_mut().unwrap().remove(2);
        assert_eq!(lines_changed(COMPACT, &rewrite(COMPACT, &doc).unwrap()), (2, 1));

        // one value per line: a new member and a new entity are written that way too
        let mut doc: Value = serde_json::from_str(PRETTY).unwrap();
        doc["entities"][0]["components"] = json!([{ "type": "Spinner", "Speed": 90 }]);
        let out = rewrite(PRETTY, &doc).unwrap();
        assert!(out.contains("   ],\n   \"components\": [\n    {\n     \"type\": \"Spinner\",\n     \"Speed\": 90\n    }\n   ]\n  }\n ]\n}"), "{out}");
        doc["entities"].as_array_mut().unwrap().push(json!({ "id": 2, "position": [1, 2, 3] }));
        let out = rewrite(PRETTY, &doc).unwrap();
        assert!(out.ends_with("  },\n  {\n   \"id\": 2,\n   \"position\": [\n    1,\n    2,\n    3\n   ]\n  }\n ]\n}"), "{out}");
        // a member removed
        let mut doc: Value = serde_json::from_str(PRETTY).unwrap();
        doc["entities"][0].as_object_mut().unwrap().remove("name");
        let out = rewrite(PRETTY, &doc).unwrap();
        assert_eq!(lines_changed(PRETTY, &out), (1, 0));
    }

    fn scene_files(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if path.is_dir() {
                if !name.starts_with('.') && !matches!(name.as_str(), "node_modules" | "target" | "bin" | "obj" | "build") {
                    scene_files(&path, out);
                }
            } else if name.ends_with(".json") && entry.metadata().is_ok_and(|m| m.len() < 64 << 20) {
                out.push(path);
            }
        }
    }

    /// Every scene file the repository ships: unchanged in, the same bytes out; one number changed, one line changed.
    #[test]
    fn shipped_scene_files_round_trip() {
        let examples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../examples");
        let mut files = Vec::new();
        scene_files(&examples, &mut files);
        let (mut scenes, mut edits) = (0, 0);
        for path in files {
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
            if !value.get("entities").is_some_and(Value::is_array) {
                continue;
            }
            scenes += 1;
            assert_eq!(rewrite(&text, &value).as_deref(), Some(text.as_str()), "{}: a save without an edit changes the file", path.display());
            // the editor's own path: load, save with no edit
            let state = crate::state::EditorState::from_text(&text, None);
            assert_eq!(state.text_to_save().as_deref(), Some(text.as_str()), "{}: the editor's save without an edit changes the file", path.display());
            // one entity moved up by a metre
            let Some(index) = value["entities"].as_array().unwrap().iter().position(|e| e["position"].as_array().is_some_and(|p| p.len() == 3 && p[1].is_number())) else { continue };
            let mut edited = value.clone();
            edited["entities"][index]["position"][1] = json!(edited["entities"][index]["position"][1].as_f64().unwrap() + 1.0);
            let out = rewrite(&text, &edited).unwrap_or_else(|| panic!("{}: not rewritten", path.display()));
            assert_eq!(lines_changed(&text, &out), (1, 1), "{}", path.display());
            assert!(same(&serde_json::from_str::<Value>(&out).unwrap(), &edited));
            edits += 1;
        }
        assert!(scenes >= 5 && edits >= 5, "{scenes} scene files found under examples/, {edits} edited");
        eprintln!("{scenes} scene files round-trip byte for byte; {edits} one-number edits change one line each");
    }
}
