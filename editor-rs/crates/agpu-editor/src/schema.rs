//! What the project's component types are: the runtime's schema (`sg_components_schema_json` on the project's `Code`
//! folder: fields, kinds, defaults, ranges, titles) plus where each type runs, read from the base class in its source
//! (`GpuComponent`, `CpuComponent`, `MixedComponent`; a `.glsl` component runs on the GPU).
use serde_json::{Value, json};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Runs {
    Gpu,
    Cpu,
    Mixed,
    Unknown,
}

impl Runs {
    pub fn word(self) -> &'static str {
        match self {
            Runs::Gpu => "GPU",
            Runs::Cpu => "CPU",
            Runs::Mixed => "Mixed",
            Runs::Unknown => "?",
        }
    }
    /// The badge colour name of the UI vocabulary.
    pub fn color(self) -> &'static str {
        match self {
            Runs::Gpu => "green",
            Runs::Cpu => "blue",
            Runs::Mixed => "purple",
            Runs::Unknown => "gray",
        }
    }
}

#[derive(Debug, Clone)]
pub struct FieldInfo {
    pub name: String,
    /// The schema's type name: float, int, uint, bool, vec2, vec3, vec4, mat4, Entity, a texture type, ...
    pub ty: String,
    /// A [Property] (authored, in scene.json) or a [State] (the game's own, live only).
    pub property: bool,
    pub default: Value,
    pub title: String,
    pub group: String,
    pub description: String,
    pub range: Option<(f64, f64)>,
    pub step: Option<f64>,
    pub color: bool,
    pub hide: bool,
    pub read_only: bool,
    /// [Cpu]: the CPU side owns it (a mixed component).
    pub cpu: bool,
    pub array: Option<u64>,
    /// An enum's choices, when the schema gives them.
    pub options: Vec<String>,
}

impl FieldInfo {
    pub fn is_number(&self) -> bool {
        matches!(self.ty.as_str(), "float" | "int" | "uint")
    }
    pub fn is_integer(&self) -> bool {
        matches!(self.ty.as_str(), "int" | "uint")
    }
    /// How many numbers a vector type holds (0 for anything else).
    pub fn vector_len(&self) -> usize {
        match self.ty.as_str() {
            "vec2" => 2,
            "vec3" | "Vector3" | "Angles" => 3,
            "vec4" | "Color" | "Rotation" => 4,
            _ => 0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct TypeInfo {
    pub name: String,
    pub title: String,
    pub category: String,
    pub icon: String,
    pub description: String,
    pub file: String,
    pub runs: Runs,
    pub events: Vec<String>,
    pub fields: Vec<FieldInfo>,
}

impl TypeInfo {
    pub fn field(&self, name: &str) -> Option<&FieldInfo> {
        self.fields.iter().find(|f| f.name == name)
    }
    pub fn properties(&self) -> impl Iterator<Item = &FieldInfo> {
        self.fields.iter().filter(|f| f.property && !f.hide)
    }
    /// The [State] fields a person wrote (not the runtime's own `sg...` bookkeeping).
    pub fn states(&self) -> impl Iterator<Item = &FieldInfo> {
        self.fields.iter().filter(|f| !f.property && !f.hide && !f.name.starts_with("sg"))
    }
    /// For plugins and agents: `{type, title, category, runs, description, fields: [{name, type, kind, default, ...}]}`.
    pub fn to_json(&self) -> Value {
        let fields: Vec<Value> = self
            .fields
            .iter()
            .filter(|f| !f.name.starts_with("sg"))
            .map(|f| {
                let mut j = json!({ "name": f.name, "type": f.ty, "kind": if f.property { "property" } else { "state" }, "default": f.default, "title": f.title });
                if let Some((min, max)) = f.range {
                    j["min"] = json!(min);
                    j["max"] = json!(max);
                }
                if let Some(step) = f.step {
                    j["step"] = json!(step);
                }
                if f.color {
                    j["color"] = json!(true);
                }
                if !f.group.is_empty() {
                    j["group"] = json!(f.group);
                }
                if !f.description.is_empty() {
                    j["description"] = json!(f.description);
                }
                if !f.options.is_empty() {
                    j["options"] = json!(f.options);
                }
                j
            })
            .collect();
        json!({ "type": self.name, "title": self.title, "category": self.category, "runs": self.runs.word(), "description": self.description, "file": self.file, "events": self.events, "fields": fields })
    }
}

#[derive(Debug, Clone, Default)]
pub struct Schema {
    pub types: Vec<TypeInfo>,
    pub diagnostics: String,
}

/// "WalkSpeed" -> "Walk Speed".
pub fn title_of(name: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = name.chars().collect();
    for (i, c) in chars.iter().enumerate() {
        if i > 0 && c.is_uppercase() && (chars[i - 1].is_lowercase() || chars.get(i + 1).is_some_and(|n| n.is_lowercase())) {
            out.push(' ');
        }
        out.push(*c);
    }
    out
}

/// The base class of `class <name> : <Base>` in a GPU# source.
fn runs_of(source: &str, name: &str, file: &str) -> Runs {
    if file.ends_with(".glsl") {
        return Runs::Gpu;
    }
    let mut rest = source;
    while let Some(at) = rest.find("class") {
        rest = &rest[at + 5..];
        let mut words = rest.split(|c: char| c.is_whitespace() || c == '{').filter(|w| !w.is_empty());
        if words.next() == Some(name) && words.next() == Some(":") {
            return match words.next().map(|w| w.trim_end_matches(',')) {
                Some("CpuComponent") => Runs::Cpu,
                Some("MixedComponent") => Runs::Mixed,
                Some("GpuComponent") | Some("Component") => Runs::Gpu,
                _ => Runs::Unknown,
            };
        }
    }
    Runs::Unknown
}

fn parse_type(j: &Value, code_dir: Option<&Path>, builtin: bool) -> Option<TypeInfo> {
    let name = j.get("type")?.as_str()?.to_string();
    let text = |key: &str| j.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let file = text("file");
    let runs = if builtin {
        Runs::Gpu
    } else {
        let source = code_dir.and_then(|dir| find_source(dir, &file)).unwrap_or_default();
        match runs_of(&source, &name, &file) {
            // a generated field says it too: a mixed component carries the CPU side's transform
            Runs::Unknown if j["fields"].as_array().is_some_and(|f| f.iter().any(|f| f["name"] == "sgCpuPosition")) => Runs::Mixed,
            other => other,
        }
    };
    let fields = j
        .get("fields")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|f| {
            let name = f.get("name")?.as_str()?.to_string();
            let a = f.get("attributes").cloned().unwrap_or(json!({}));
            let flag = |key: &str| a.get(key).is_some_and(|v| v != &Value::Bool(false));
            let string = |key: &str| a.get(key).and_then(Value::as_str).unwrap_or("").to_string();
            let range = a.get("Range").and_then(Value::as_array).and_then(|r| Some((r.first()?.as_f64()?, r.get(1)?.as_f64()?)));
            let options = f.get("options").or(a.get("Options")).and_then(Value::as_array).map(|o| o.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            Some(FieldInfo {
                title: if string("Title").is_empty() { title_of(&name) } else { string("Title") },
                ty: f.get("type").and_then(Value::as_str).unwrap_or("").to_string(),
                property: f.get("kind").and_then(Value::as_str) == Some("property"),
                default: f.get("default").cloned().unwrap_or(Value::Null),
                group: string("Group"),
                description: string("Description"),
                range,
                step: a.get("Step").and_then(Value::as_f64),
                color: flag("Color"),
                hide: flag("Hide"),
                read_only: flag("ReadOnly"),
                cpu: flag("Cpu"),
                array: f.get("array").and_then(Value::as_u64),
                options,
                name,
            })
        })
        .collect();
    Some(TypeInfo {
        title: if text("title").is_empty() { title_of(&name) } else { text("title") },
        category: text("category"),
        icon: text("icon"),
        description: text("description"),
        events: j.get("events").and_then(Value::as_array).map(|e| e.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default(),
        file,
        runs,
        fields,
        name,
    })
}

fn find_source(dir: &Path, file: &str) -> Option<String> {
    if let Ok(text) = std::fs::read_to_string(dir.join(file)) {
        return Some(text);
    }
    // the schema names the file without its folder: look below
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        if entry.path().is_dir() {
            if let Some(text) = find_source(&entry.path(), file) {
                return Some(text);
            }
        }
    }
    None
}

impl Schema {
    /// From the runtime's two answers: the project's components and the built-in particle emitter.
    pub fn parse(components_json: &str, particles_json: &str, code_dir: &Path) -> Schema {
        let mut schema = Schema::default();
        if let Ok(j) = serde_json::from_str::<Value>(components_json) {
            schema.diagnostics = j.get("diagnostics").and_then(Value::as_str).unwrap_or("").trim().to_string();
            for c in j.get("components").and_then(Value::as_array).into_iter().flatten() {
                schema.types.extend(parse_type(c, Some(code_dir), false));
            }
        }
        if let Ok(j) = serde_json::from_str::<Value>(particles_json) {
            schema.types.extend(parse_type(&j, None, true));
        }
        schema
    }

    pub fn get(&self, name: &str) -> Option<&TypeInfo> {
        self.types.iter().find(|t| t.name == name)
    }

    pub fn runs(&self, name: &str) -> Runs {
        self.get(name).map_or(Runs::Unknown, |t| t.runs)
    }

    /// A stamp of the component sources: it changes when a file is added, removed or saved.
    pub fn stamp(code_dir: &Path) -> u64 {
        fn walk(dir: &Path, sum: &mut u64) {
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, sum);
                } else if path.extension().is_some_and(|e| e == "gs" || e == "glsl") {
                    let time = entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as u64);
                    *sum = sum.wrapping_mul(31).wrapping_add(time ^ path.to_string_lossy().len() as u64);
                }
            }
        }
        let mut sum = 7;
        walk(code_dir, &mut sum);
        sum
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_it_runs() {
        assert_eq!(runs_of("[Title(\"x\")]\npublic sealed class Spinner : CpuComponent\n{", "Spinner", "Spinner.gs"), Runs::Cpu);
        assert_eq!(runs_of("public sealed class Comet : MixedComponent {", "Comet", "Comet.gs"), Runs::Mixed);
        assert_eq!(runs_of("// a class of things\nclass Other : Foo {}\nclass B : GpuComponent{", "B", "B.gs"), Runs::Gpu);
        assert_eq!(runs_of("", "B", "B.glsl"), Runs::Gpu);
        assert_eq!(title_of("WalkSpeed"), "Walk Speed");
        assert_eq!(title_of("FieldOfView"), "Field Of View");
    }
}
