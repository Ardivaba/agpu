//! The Inspector panel: what the selected entities are made of, as a UI tree (the same vocabulary plugins use), and
//! what its widgets do.
//!
//! Top to bottom: the entity (name, visible, id), its Transform (position, rotation as Euler degrees, scale), the
//! built-in blocks it has (rendering: mesh and material; a physics body), then one collapsible block per component in
//! the entity's order, titled with the component's title and badged with where it runs (GPU, CPU or Mixed), with its
//! properties from the schema. While the game plays, each block also shows the game's own values, read back a few
//! times a second: [State] fields, and properties the game has changed. With several entities selected, the blocks
//! they share show; values that differ show as mixed, and an edit goes to all of them.
//!
//! Every edit goes through `EditorState` (one undo step, live in the running game, saved to the scene file).
use crate::ext::ViewKey;
use crate::schema::{FieldInfo, Schema, TypeInfo};
use crate::shell::Shell;
use crate::state::{TransformEdit, components_of, slot_index, type_of};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::HashMap;
use std::time::Instant;

/// What the inspector keeps between frames. Project-bound: it lives in the Shell and goes with it.
pub struct InspectorState {
    /// The running game's component values by (entity, type, ordinal), as of the last readback.
    pub live: HashMap<(u64, String, u32), Value>,
    /// The running game's transforms of the selected entities.
    pub live_transforms: HashMap<u64, ([f32; 3], [f32; 4], [f32; 3])>,
    /// How long the last readback took, in milliseconds, and how many there were.
    pub live_ms: f64,
    pub live_reads: u32,
    pub(crate) live_revision: u64,
    pub(crate) last_poll: Instant,
    /// The entity whose component values were asked for without waiting (sg_game_component_values_request), and
    /// which selected entity is next (one entity per request, in turn).
    pub(crate) live_out: Option<u64>,
    pub(crate) live_next: usize,
    pub(crate) schema_loaded: bool,
    pub(crate) schema_stamp: u64,
    pub(crate) schema_checked: Instant,
    pub(crate) schema_due: Option<Instant>,
    /// The Euler angles last typed per entity, with the quaternion they made: shown again while it still holds
    /// (angles read back from a quaternion jump around at 90 degrees of pitch).
    euler: RefCell<HashMap<u64, ([f64; 3], [f32; 4])>>,
    cache: RefCell<Option<((u64, u64, u64, bool), std::rc::Rc<Value>)>>,
    /// The hierarchy's filter text and its cached tree.
    pub filter: String,
    pub(crate) hierarchy_cache: RefCell<Option<((u64, u64, String), std::rc::Rc<Value>)>>,
    /// The entity of each row of the Hierarchy as it is drawn: (scene revision, filter) and the ids.
    pub(crate) hierarchy_ids: RefCell<Option<((u64, String), std::rc::Rc<Vec<u64>>)>>,
    /// The entity the last Shift-click range starts from.
    pub(crate) anchor: Option<u64>,
    /// (unsaved, read-only) as the window's title last showed them.
    pub(crate) shown_saved: Option<(bool, bool)>,
}

impl Default for InspectorState {
    fn default() -> Self {
        InspectorState {
            live: HashMap::new(),
            live_transforms: HashMap::new(),
            live_ms: 0.0,
            live_reads: 0,
            live_revision: 0,
            last_poll: Instant::now(),
            live_out: None,
            live_next: 0,
            schema_loaded: false,
            schema_stamp: 0,
            schema_checked: Instant::now(),
            schema_due: None,
            euler: RefCell::default(),
            cache: RefCell::default(),
            filter: String::new(),
            hierarchy_cache: RefCell::default(),
            hierarchy_ids: RefCell::default(),
            anchor: None,
            shown_saved: None,
        }
    }
}

// ------------------------------------------------------------------------------------------------ rotations

/// Quaternion (x, y, z, w) -> Euler angles in degrees: X, then Y, then Z, about the world's axes.
pub fn euler_of(q: [f32; 4]) -> [f64; 3] {
    let (x, y, z, w) = (q[0] as f64, q[1] as f64, q[2] as f64, q[3] as f64);
    let sin_y = 2.0 * (w * y - z * x);
    // straight up or down (within f32 noise): Y is the quarter turn, the rest of the turn goes to X
    let (ex, ey, ez) = if sin_y.abs() > 0.999_999 {
        (2.0 * x.atan2(w), sin_y.signum() * std::f64::consts::FRAC_PI_2, 0.0)
    } else {
        ((2.0 * (w * x + y * z)).atan2(1.0 - 2.0 * (x * x + y * y)), sin_y.clamp(-1.0, 1.0).asin(), (2.0 * (w * z + x * y)).atan2(1.0 - 2.0 * (y * y + z * z)))
    };
    let tidy = |r: f64| {
        let d = (r.to_degrees() * 1000.0).round() / 1000.0;
        if d == 0.0 { 0.0 } else { d }
    };
    [tidy(ex), tidy(ey), tidy(ez)]
}

/// Euler angles in degrees (X, then Y, then Z, about the world's axes) -> quaternion (x, y, z, w).
pub fn quaternion_of(euler: [f64; 3]) -> [f32; 4] {
    let (sx, cx) = (euler[0].to_radians() / 2.0).sin_cos();
    let (sy, cy) = (euler[1].to_radians() / 2.0).sin_cos();
    let (sz, cz) = (euler[2].to_radians() / 2.0).sin_cos();
    [(sx * cy * cz - cx * sy * sz) as f32, (cx * sy * cz + sx * cy * sz) as f32, (cx * cy * sz - sx * sy * cz) as f32, (cx * cy * cz + sx * sy * sz) as f32]
}

fn same_rotation(a: [f32; 4], b: [f32; 4]) -> bool {
    let dot: f32 = a.iter().zip(b).map(|(a, b)| a * b).sum();
    dot.abs() > 0.999_999
}

// ------------------------------------------------------------------------------------------------ the tree

/// The values the selected entities have for one thing: the first one's, and whether any differs.
fn shared(values: &[Value]) -> (Value, bool) {
    let first = values.first().cloned().unwrap_or(Value::Null);
    let mixed = values.iter().any(|v| *v != first);
    (first, mixed)
}

fn numbers(value: &Value, n: usize, default: f64) -> Vec<f64> {
    let mut out: Vec<f64> = value.as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(default)).collect()).unwrap_or_default();
    out.resize(n, default);
    out
}

/// Per number of a vector: does any entity differ from the first?
fn mixed_numbers(values: &[Vec<f64>]) -> Vec<bool> {
    let Some(first) = values.first() else { return Vec::new() };
    (0..first.len()).map(|i| values.iter().any(|v| (v[i] - first[i]).abs() > 1e-6)).collect()
}

fn short(value: &Value) -> String {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", f as i64),
            Some(f) => format!("{}", (f * 1000.0).round() / 1000.0),
            None => n.to_string(),
        },
        Value::Array(list) => list.iter().map(short).collect::<Vec<_>>().join("  "),
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn close(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap_or(0.0) - b.as_f64().unwrap_or(0.0)).abs() <= 1e-3 * (1.0 + b.as_f64().unwrap_or(0.0).abs()),
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| close(a, b)),
        (Value::Bool(a), Value::Number(b)) | (Value::Number(b), Value::Bool(a)) => *a == (b.as_f64() != Some(0.0)),
        _ => a == b,
    }
}

impl Shell {
    pub(crate) fn inspector_key() -> ViewKey {
        ViewKey::new("editor", "inspector")
    }

    /// What the asset browser offers for a mesh / material field (`{value, text, detail, badge?, entry?}`). Empty
    /// until its module is part of the build: then this is `self.asset_options(kind)` (assets/mod.rs).
    fn picker_assets(&self, kind: &str) -> Vec<Value> {
        self.asset_options(kind)
    }

    /// One property of a component as a widget. `id` = "c.<Type>.<ordinal>.<Field>".
    fn property_row(&self, id: String, f: &FieldInfo, values: &[Value], names: &[(u64, String)]) -> Value {
        let (value, mixed) = shared(values);
        if !f.options.is_empty() {
            return json!({ "t": "dropdown", "id": id, "label": f.title, "options": f.options, "value": if mixed { json!("\u{2014}") } else { value } });
        }
        if f.array.is_some() || f.ty == "mat4" {
            return json!({ "t": "value", "label": f.title, "text": short(&value), "style": "dim" });
        }
        if f.ty == "Entity" {
            let current = value.as_u64().unwrap_or(0);
            let text = if mixed {
                "\u{2014}".to_string()
            } else if current == 0 {
                "(none)".to_string()
            } else {
                match names.iter().find(|(id, _)| *id == current) {
                    Some((_, name)) => format!("{name}  #{current}"),
                    None => format!("missing entity #{current}"),
                }
            };
            let mut options = vec![json!({ "value": 0, "text": "(none)" })];
            options.extend(names.iter().map(|(id, name)| json!({ "value": id, "text": name, "detail": format!("#{id}") })));
            return json!({ "t": "picker", "id": id, "label": f.title, "text": text, "options": options, "placeholder": "entity" });
        }
        if f.ty == "bool" {
            return json!({ "t": "toggle", "id": id, "text": f.title, "value": value.as_bool().unwrap_or(value.as_f64().is_some_and(|n| n != 0.0)), "mixed": mixed });
        }
        if f.is_number() {
            let mut node = json!({ "t": "number", "id": id, "label": f.title, "value": value.as_f64().unwrap_or(0.0), "mixed": mixed, "integer": f.is_integer() });
            if let Some((min, max)) = f.range {
                node["min"] = json!(min);
                node["max"] = json!(max);
                node["slider"] = json!(true);
            }
            if let Some(step) = f.step {
                node["step"] = json!(step);
            } else if f.range.is_none() {
                // no range: a pixel of scrubbing is about a hundredth of the value
                let size = value.as_f64().unwrap_or(0.0).abs();
                node["step"] = json!(if f.is_integer() { 1.0 } else if size >= 100.0 { 1.0 } else if size >= 10.0 { 0.1 } else { 0.01 });
            }
            return node;
        }
        let n = f.vector_len();
        if n > 0 {
            let all: Vec<Vec<f64>> = values.iter().map(|v| numbers(v, v.as_array().map_or(n, Vec::len).max(if f.color { 3 } else { n }), 0.0)).collect();
            let first = all.first().cloned().unwrap_or_default();
            if f.color {
                return json!({ "t": "color", "id": id, "label": f.title, "value": first });
            }
            let mut node = json!({ "t": "vector", "id": id, "label": f.title, "value": first, "mixed": mixed_numbers(&all) });
            if let Some(step) = f.step {
                node["step"] = json!(step);
            }
            return node;
        }
        // a texture path, a string, or a type this editor has no widget for: text
        match &value {
            Value::String(_) | Value::Null => json!({ "t": "field", "id": id, "label": f.title, "value": if mixed { json!("\u{2014}") } else { value } }),
            other => json!({ "t": "value", "label": f.title, "text": short(other), "style": "dim" }),
        }
    }

    /// The block of one component slot (type + ordinal) that every selected entity has.
    fn component_block(&self, schema: &Schema, entities: &[Value], ty: &str, ordinal: u32, names: &[(u64, String)], clipboard: Option<&Value>) -> Value {
        let slot = format!("c.{ty}.{ordinal}");
        let instances: Vec<&Value> = entities.iter().filter_map(|e| slot_index(e, ty, ordinal).map(|i| &components_of(e)[i])).collect();
        let info: Option<&TypeInfo> = schema.get(ty);
        let runs = schema.runs(ty);
        let (enabled, enabled_mixed) = shared(&instances.iter().map(|c| json!(c.get("enabled").and_then(Value::as_bool).unwrap_or(true))).collect::<Vec<_>>());
        let single = entities.len() == 1;
        let id_of = |e: &Value| e.get("id").and_then(Value::as_u64).unwrap_or(0);
        let live: Option<&Value> = if single && self.playing { self.inspector.live.get(&(id_of(&entities[0]), ty.to_string(), ordinal)) } else { None };

        let mut rows: Vec<Value> = Vec::new();
        match info {
            Some(info) => {
                let mut group = String::new();
                for f in info.properties() {
                    if f.group != group {
                        group = f.group.clone();
                        if !group.is_empty() {
                            rows.push(json!({ "t": "text", "text": group, "style": "dim" }));
                        }
                    }
                    let values: Vec<Value> = instances.iter().map(|c| c.get(&f.name).cloned().unwrap_or(f.default.clone())).collect();
                    rows.push(self.property_row(format!("{slot}.{}", f.name), f, &values, names));
                    // the game changed this property itself: say what it is now
                    if let Some(now) = live.and_then(|l| l.get(&f.name)) {
                        if !close(now, &values[0]) {
                            rows.push(json!({ "t": "value", "label": "", "text": format!("in the game: {}", short(now)), "style": "live", "badge": "live", "color": "green" }));
                        }
                    }
                }
                if rows.is_empty() {
                    rows.push(json!({ "t": "text", "text": "No properties.", "style": "dim" }));
                }
                // the game's own values
                let states: Vec<&FieldInfo> = info.states().collect();
                if !states.is_empty() {
                    match live {
                        Some(live) => {
                            rows.push(json!({ "t": "row", "children": [{ "t": "text", "text": "State", "style": "dim" }, { "t": "badge", "text": "live", "color": "green" }] }));
                            for f in states {
                                rows.push(json!({ "t": "value", "label": f.title, "text": live.get(&f.name).map(short).unwrap_or_default(), "style": "live" }));
                            }
                        }
                        None => {
                            let names: Vec<&str> = states.iter().map(|f| f.name.as_str()).collect();
                            let why = if !self.playing { "the game is not playing" } else if !single { "select one entity to see them live" } else { "waiting for the game" };
                            rows.push(json!({ "t": "text", "text": format!("State: {} ({why})", names.join(", ")), "style": "dim" }));
                        }
                    }
                }
            }
            None => {
                // a type the project's Code folder does not define: its authored values as they are
                rows.push(json!({ "t": "text", "text": format!("No component type `{ty}` in the project's Code folder: the game ignores it."), "style": "dim" }));
                for (field, value) in instances[0].as_object().into_iter().flatten().filter(|(k, _)| *k != "type" && *k != "enabled") {
                    let id = format!("{slot}.{field}");
                    rows.push(match value {
                        Value::Bool(_) => json!({ "t": "toggle", "id": id, "text": field, "value": value }),
                        Value::Number(_) => json!({ "t": "number", "id": id, "label": field, "value": value }),
                        Value::String(_) => json!({ "t": "field", "id": id, "label": field, "value": value }),
                        Value::Array(items) if !items.is_empty() && items.len() <= 4 && items.iter().all(Value::is_number) => json!({ "t": "vector", "id": id, "label": field, "value": value }),
                        other => json!({ "t": "value", "label": field, "text": short(other), "style": "dim" }),
                    });
                }
            }
        }

        let mut menu = vec![json!({ "value": "up", "text": "Move up" }), json!({ "value": "down", "text": "Move down" }), json!({ "value": "copy", "text": "Copy values" })];
        if clipboard.is_some_and(|c| type_of(c) == ty) {
            menu.push(json!({ "value": "paste", "text": "Paste values" }));
        }
        menu.push(json!({ "value": "reset", "text": "Reset to defaults" }));
        menu.push(json!({ "value": "remove", "text": "Remove component" }));
        let title = match info {
            Some(info) if ordinal > 0 => format!("{} #{}", info.title, ordinal + 1),
            Some(info) => info.title.clone(),
            None => ty.to_string(),
        };
        json!({ "t": "section", "id": slot, "title": title,
            "header": [
                { "t": "badge", "text": runs.word(), "color": runs.color() },
                { "t": "toggle", "id": format!("{slot}#enabled"), "text": "", "value": enabled, "mixed": enabled_mixed },
                { "t": "picker", "id": format!("{slot}#menu"), "text": "...", "search": false, "options": menu }
            ],
            "children": rows })
    }

    pub(crate) fn inspector_tree(&self) -> std::rc::Rc<Value> {
        let revisions = self.state.revisions();
        let key = (revisions.0, revisions.1, self.inspector.live_revision, self.playing);
        if let Some((cached, tree)) = &*self.inspector.cache.borrow() {
            if *cached == key {
                return tree.clone();
            }
        }
        let tree = std::rc::Rc::new(self.build_inspector());
        *self.inspector.cache.borrow_mut() = Some((key, tree.clone()));
        tree
    }

    fn build_inspector(&self) -> Value {
        let selection = self.state.selection();
        let entities: Vec<Value> = selection.iter().filter_map(|id| self.state.entity_raw(*id)).collect();
        if entities.is_empty() {
            let (undo, redo) = self.state.history();
            return json!({ "t": "column", "children": [
                { "t": "text", "text": "Nothing selected. Pick an entity in the Hierarchy or the Scene view.", "style": "dim" },
                { "t": "text", "text": format!("Undo: {}    Redo: {}", undo.as_deref().unwrap_or("nothing"), redo.as_deref().unwrap_or("nothing")), "style": "dim" }
            ] });
        }
        let schema = self.state.schema();
        let document = self.state.document();
        let names: Vec<(u64, String)> = document["entities"].as_array().into_iter().flatten().filter_map(|e| Some((e.get("id")?.as_u64()?, e.get("name").and_then(Value::as_str).unwrap_or("(unnamed)").to_string()))).collect();
        let single = entities.len() == 1;
        let id_of = |e: &Value| e.get("id").and_then(Value::as_u64).unwrap_or(0);
        let key = |name: &str| -> Vec<Value> { entities.iter().map(|e| e.get(name).cloned().unwrap_or(Value::Null)).collect() };
        let mut rows: Vec<Value> = Vec::new();

        // ---- the entity
        let (name, name_mixed) = shared(&key("name"));
        let (visible, visible_mixed) = shared(&entities.iter().map(|e| json!(e.get("visible").and_then(Value::as_bool).unwrap_or(true))).collect::<Vec<_>>());
        rows.push(json!({ "t": "row", "children": [
            { "t": "toggle", "id": "visible", "text": "", "value": visible, "mixed": visible_mixed },
            { "t": "text", "text": if single { format!("Entity {}", id_of(&entities[0])) } else { format!("{} entities", entities.len()) }, "style": "dim" },
            { "t": "spacer" },
            { "t": "button", "id": "duplicate", "text": "Duplicate", "style": "ghost" },
            { "t": "button", "id": "delete", "text": "Delete", "style": "ghost" }
        ] }));
        rows.push(json!({ "t": "field", "id": "name", "label": "Name", "value": if name_mixed { json!("\u{2014}") } else { name } }));

        // ---- transform
        let transforms: Vec<([f32; 3], [f32; 4], [f32; 3])> = selection.iter().filter_map(|id| self.state.transform(*id)).collect();
        let wide = |v: &[f32; 3]| v.iter().map(|x| ((*x as f64) * 1e5).round() / 1e5).collect::<Vec<f64>>();
        let positions: Vec<Vec<f64>> = transforms.iter().map(|t| wide(&t.0)).collect();
        let scales: Vec<Vec<f64>> = transforms.iter().map(|t| wide(&t.2)).collect();
        let eulers: Vec<Vec<f64>> = selection.iter().zip(&transforms).map(|(id, t)| self.euler_for(*id, t.1).to_vec()).collect();
        let mut transform = vec![
            json!({ "t": "vector", "id": "position", "label": "Position", "value": positions[0], "mixed": mixed_numbers(&positions), "step": 0.02 }),
            json!({ "t": "vector", "id": "rotation", "label": "Rotation", "value": eulers[0], "mixed": mixed_numbers(&eulers), "step": 0.5 }),
            json!({ "t": "vector", "id": "scale", "label": "Scale", "value": scales[0], "mixed": mixed_numbers(&scales), "step": 0.01 }),
        ];
        let mut transform_header = Vec::new();
        if single && self.playing {
            // where the game has it now, when its components or physics moved it
            if let Some(live) = self.inspector.live_transforms.get(&selection[0]) {
                let authored = &transforms[0];
                let moved = live.0.iter().zip(authored.0).any(|(a, b)| (a - b).abs() > 1e-3) || !same_rotation(live.1, authored.1) || live.2.iter().zip(authored.2).any(|(a, b)| (a - b).abs() > 1e-3);
                if moved {
                    transform_header.push(json!({ "t": "badge", "text": "moved by the game", "color": "green" }));
                    let line = |v: &[f64]| v.iter().map(|x| format!("{:.2}", x)).collect::<Vec<_>>().join("  ");
                    transform.push(json!({ "t": "value", "label": "In the game", "text": format!("{}   rot {}", line(&wide(&live.0)), line(&euler_of(live.1))), "style": "live" }));
                }
            }
        }
        if single {
            // the runtime's CPU side writes an entity's whole transform back each tick: say so where it bites
            let runs: Vec<crate::schema::Runs> = components_of(&entities[0]).iter().map(|c| schema.runs(type_of(c))).collect();
            let cpu = runs.iter().any(|r| matches!(r, crate::schema::Runs::Cpu | crate::schema::Runs::Mixed));
            if cpu && runs.iter().any(|r| *r == crate::schema::Runs::Gpu) {
                transform.push(json!({ "t": "text", "text": "CPU and GPU components share this entity: the CPU side writes the whole transform every tick, so what a GPU component moves here is overwritten.", "style": "dim" }));
            }
        }
        rows.push(json!({ "t": "section", "id": "transform", "title": "Transform", "header": transform_header, "children": transform }));

        // ---- built-in blocks: rendering, physics
        if entities.iter().any(|e| e.get("mesh").is_some()) {
            let mut block = Vec::new();
            for (what, table) in [("mesh", "meshes"), ("material", "materials")] {
                let (value, mixed) = shared(&key(what));
                let mut options = vec![json!({ "value": "", "text": "(none)" })];
                // the asset browser's list (the scene's own, then the project's model files); without it the scene's table
                let from_assets = self.picker_assets(what);
                if from_assets.is_empty() {
                    for entry in document[table].as_array().into_iter().flatten() {
                        let Some(name) = entry.get("name").and_then(Value::as_str) else { continue };
                        let detail = entry.get("primitive").or(entry.get("gltf")).or(entry.get("file")).map(short).unwrap_or_default();
                        options.push(json!({ "value": name, "text": name, "detail": detail }));
                    }
                }
                options.extend(from_assets);
                let text = if mixed { "\u{2014}".to_string() } else { value.as_str().unwrap_or("(none)").to_string() };
                let label = if what == "mesh" { "Mesh" } else { "Material" };
                block.push(json!({ "t": "picker", "id": what, "label": label, "text": text, "options": options, "placeholder": what }));
                if what == "material" && !mixed {
                    // the material's colour, to see which one it is (materials are shared: it is edited in the scene's table)
                    let color = document["materials"].as_array().into_iter().flatten().find(|m| m.get("name") == Some(&value)).and_then(|m| m.get("color")).cloned();
                    if let Some(color) = color.filter(|c| c.as_array().is_some_and(|a| a.len() >= 3)) {
                        block.push(json!({ "t": "color", "id": "material.color", "label": "Colour", "value": color }));
                    }
                }
            }
            let (shadows, shadows_mixed) = shared(&entities.iter().map(|e| json!(e.get("castShadows").and_then(Value::as_bool).unwrap_or(true))).collect::<Vec<_>>());
            block.push(json!({ "t": "toggle", "id": "castShadows", "text": "Casts shadows", "value": shadows, "mixed": shadows_mixed }));
            rows.push(json!({ "t": "section", "id": "rendering", "title": "Rendering", "header": [{ "t": "badge", "text": "GPU", "color": "green" }], "children": block }));
        }
        // ---- what the surfaces are made of as sound hears them (acoustics.rs, teammate audio-lab)
        if single {
            if let Some(section) = self.acoustic_section(&entities[0]) {
                rows.push(section);
            }
        }
        if single {
            if let Some(body) = entities[0].get("body").and_then(Value::as_object) {
                let mut block = Vec::new();
                for (field, value) in body {
                    let id = format!("body.{field}");
                    block.push(match value {
                        Value::String(_) if field == "type" => json!({ "t": "dropdown", "id": id, "label": "Type", "options": ["static", "dynamic", "kinematic"], "value": value }),
                        Value::String(_) => json!({ "t": "field", "id": id, "label": crate::schema::title_of(field), "value": value }),
                        Value::Bool(_) => json!({ "t": "toggle", "id": id, "text": crate::schema::title_of(field), "value": value }),
                        Value::Number(_) => json!({ "t": "number", "id": id, "label": crate::schema::title_of(field), "value": value, "step": 0.05 }),
                        Value::Array(items) if !items.is_empty() && items.len() <= 4 && items.iter().all(Value::is_number) => json!({ "t": "vector", "id": id, "label": crate::schema::title_of(field), "value": value }),
                        other => json!({ "t": "value", "label": crate::schema::title_of(field), "text": short(other), "style": "dim" }),
                    });
                }
                rows.push(json!({ "t": "section", "id": "body", "title": "Physics body", "header": [{ "t": "badge", "text": "GPU", "color": "green" }], "children": block }));
            }
        }

        // ---- components: the slots (type, ordinal) every selected entity has, in the first one's order
        let clipboard = self.state.clipboard();
        let mut counts: HashMap<String, u32> = HashMap::new();
        let mut hidden = 0;
        for component in components_of(&entities[0]) {
            let ty = type_of(component).to_string();
            let ordinal = *counts.entry(ty.clone()).and_modify(|n| *n += 1).or_insert(0);
            if entities.iter().all(|e| slot_index(e, &ty, ordinal).is_some()) {
                rows.push(self.component_block(&schema, &entities, &ty, ordinal, &names, clipboard.as_ref()));
            } else {
                hidden += 1;
            }
        }
        if !single {
            let others: usize = entities[1..].iter().map(|e| components_of(e).len()).sum::<usize>();
            let shared_count = components_of(&entities[0]).len() - hidden;
            if hidden > 0 || others > shared_count * (entities.len() - 1) {
                rows.push(json!({ "t": "text", "text": "Components that only some of the selected entities have are not shown.", "style": "dim" }));
            }
        }

        // ---- add
        rows.push(json!({ "t": "separator" }));
        let options: Vec<Value> = schema.types.iter().map(|t| json!({ "value": t.name, "text": t.title, "detail": if t.category.is_empty() { t.description.clone() } else { format!("{}  {}", t.category, t.description) }, "badge": t.runs.word(), "color": t.runs.color() })).collect();
        rows.push(json!({ "t": "picker", "id": "add", "text": "Add component", "wide": true, "options": options, "placeholder": "component" }));
        if schema.types.is_empty() {
            rows.push(json!({ "t": "text", "text": if schema.diagnostics.is_empty() { "The project's Code folder has no component types.".to_string() } else { schema.diagnostics.clone() }, "style": "dim" }));
        }
        if let Some(copied) = &clipboard {
            rows.push(json!({ "t": "row", "children": [{ "t": "button", "id": "paste-new", "text": format!("Paste {} as new", type_of(copied)), "style": "ghost" }] }));
        }
        let (undo, redo) = self.state.history();
        rows.push(json!({ "t": "row", "children": [
            { "t": "button", "id": "undo", "text": "Undo", "style": "ghost" },
            { "t": "button", "id": "redo", "text": "Redo", "style": "ghost" },
            { "t": "text", "text": match (&undo, &redo) {
                (Some(u), Some(r)) => format!("undo: {u}   redo: {r}"),
                (Some(u), None) => format!("undo: {u}"),
                (None, Some(r)) => format!("redo: {r}"),
                (None, None) => "no edits yet".to_string(),
            }, "style": "dim" }
        ] }));
        if self.playing && single && !components_of(&entities[0]).is_empty() && self.inspector.live_reads > 0 {
            rows.push(json!({ "t": "text", "text": format!("Live values: read from the game 4 times a second without waiting for it ({:.2} ms of the frame each).", self.inspector.live_ms), "style": "dim" }));
        }
        json!({ "t": "column", "gap": 6, "children": rows })
    }

    /// The Euler angles to show for an entity: the ones last typed while they still make its rotation.
    fn euler_for(&self, id: u64, rotation: [f32; 4]) -> [f64; 3] {
        match self.inspector.euler.borrow().get(&id) {
            Some((euler, made)) if same_rotation(*made, rotation) => *euler,
            _ => euler_of(rotation),
        }
    }

    // -------------------------------------------------------------------------------------------- events

    /// One number of a transform vector changed in the inspector: the change goes to that number of every selected
    /// entity (the others keep theirs).
    fn transform_event(&mut self, part: &str, value: &Value) {
        let selection = self.state.selection();
        let Some(first) = selection.first().and_then(|id| self.state.transform(*id)) else { return };
        let new = numbers(value, 3, 0.0);
        let old: Vec<f64> = match part {
            "position" => first.0.iter().map(|x| *x as f64).collect(),
            "scale" => first.2.iter().map(|x| *x as f64).collect(),
            _ => self.euler_for(selection[0], first.1).to_vec(),
        };
        let changed: Vec<usize> = (0..3).filter(|i| (new[*i] - old[*i]).abs() > 1e-6).collect();
        if changed.is_empty() {
            return;
        }
        let mut edits = Vec::new();
        for id in &selection {
            let Some((position, rotation, scale)) = self.state.transform(*id) else { continue };
            let mut edit = TransformEdit { entity: *id, position: None, rotation: None, scale: None };
            match part {
                "position" | "scale" => {
                    let mut v = if part == "position" { position } else { scale };
                    for i in &changed {
                        v[*i] = new[*i] as f32;
                    }
                    if part == "position" { edit.position = Some(v) } else { edit.scale = Some(v) }
                }
                _ => {
                    let mut euler = self.euler_for(*id, rotation);
                    for i in &changed {
                        euler[*i] = new[*i];
                    }
                    let q = quaternion_of(euler);
                    self.inspector.euler.borrow_mut().insert(*id, (euler, q));
                    edit.rotation = Some(q);
                }
            }
            edits.push(edit);
        }
        if let Err(why) = self.state.set_transforms(&edits) {
            self.log("editor", "error", format!("inspector: {why}"));
        }
    }

    pub(crate) fn inspector_event(&mut self, id: &str, kind: &str, value: Value) {
        if kind == "toggle" {
            return; // a section opened or closed: the renderer's own business
        }
        let selection = self.state.selection();
        if selection.is_empty() {
            return;
        }
        let result = match id {
            "undo" => return self.run_command("editor.undo"),
            "redo" => return self.run_command("editor.redo"),
            "duplicate" => return self.run_command("entity.duplicate"),
            "delete" => return self.run_command("entity.delete"),
            "name" => {
                if kind != "submit" {
                    return;
                }
                self.state.set_entity_key(&selection, "name", &value)
            }
            // true is the default: the document only says so when it is false
            "visible" | "castShadows" => self.state.set_entity_key(&selection, id, if value == Value::Bool(false) { &Value::Bool(false) } else { &Value::Null }),
            "position" | "rotation" | "scale" => return self.transform_event(id, &value),
            // the acoustic material (acoustics.rs): "" = inherit from the material / names
            "acoustic" => self.state.set_entity_key(&selection, "acoustic", if value.as_str().is_some_and(|s| !s.is_empty()) { &value } else { &Value::Null }),
            "mesh" | "material" => {
                // a model file of the project that the scene does not list yet: its table entry first
                let entry = self.picker_assets(id).into_iter().find(|o| o.get("value") == Some(&value)).and_then(|o| o.get("entry").cloned());
                if let Some(entry) = entry {
                    if let Err(why) = self.state.ensure_table_entry(if id == "mesh" { "meshes" } else { "materials" }, &entry) {
                        self.log("editor", "error", format!("inspector: {why}"));
                        return;
                    }
                }
                self.state.set_entity_key(&selection, id, if value.as_str().is_some_and(|s| !s.is_empty()) { &value } else { &Value::Null })
            }
            "material.color" => {
                let name = self.state.entity_raw(selection[0]).and_then(|e| e.get("material").cloned()).unwrap_or(Value::Null);
                let entry = self.state.document()["materials"].as_array().into_iter().flatten().find(|m| m.get("name") == Some(&name)).cloned();
                match entry {
                    Some(mut entry) => {
                        // the material keeps its alpha when the swatch gives three numbers
                        let mut color = value.as_array().cloned().unwrap_or_default();
                        if let Some(alpha) = entry["color"].as_array().and_then(|c| c.get(3)).filter(|_| color.len() == 3) {
                            color.push(alpha.clone());
                        }
                        entry["color"] = Value::Array(color);
                        self.state.table_put("materials", &entry)
                    }
                    None => return,
                }
            }
            "add" => match value.as_str() {
                Some(ty) => self.state.component_add(&selection, ty, None, None).map(|_| ()),
                None => return,
            },
            "paste-new" => match self.state.clipboard() {
                Some(copied) => self.state.component_add(&selection, type_of(&copied), Some(&copied), None).map(|_| ()),
                None => return,
            },
            _ => {
                if let Some(field) = id.strip_prefix("body.") {
                    let Some(mut body) = self.state.entity_raw(selection[0]).and_then(|e| e.get("body").cloned()) else { return };
                    body[field] = value;
                    self.state.set_entity_key(&selection[..1], "body", &body)
                } else if let Some(rest) = id.strip_prefix("c.") {
                    self.component_event(&selection, rest, value)
                } else {
                    return;
                }
            }
        };
        if let Err(why) = result {
            self.log("editor", "error", format!("inspector: {why}"));
        }
    }

    /// An event of a component block: `rest` is "<Type>.<ordinal>.<Field>", "<Type>.<ordinal>#enabled" or
    /// "<Type>.<ordinal>#menu" (value: up, down, copy, paste, reset, remove).
    fn component_event(&mut self, selection: &[u64], rest: &str, value: Value) -> crate::state::Edit<()> {
        let (slot, action) = match rest.split_once('#') {
            Some((slot, action)) => (slot, Some(action)),
            None => (rest, None),
        };
        let mut parts = slot.splitn(3, '.');
        let (Some(ty), Some(ordinal)) = (parts.next(), parts.next().and_then(|o| o.parse::<u32>().ok())) else { return Ok(()) };
        match (action, parts.next()) {
            (Some("enabled"), _) => self.state.component_set(selection, ty, ordinal, "enabled", &value),
            (Some("menu"), _) => match value.as_str().unwrap_or("") {
                "remove" => self.state.component_remove(selection, ty, ordinal),
                "reset" => self.state.component_replace(selection, ty, ordinal, &json!({}), &format!("Reset {ty}")),
                "copy" => self.state.component_copy(selection[0], ty, ordinal),
                "paste" => match self.state.clipboard() {
                    Some(copied) if type_of(&copied) == ty => self.state.component_replace(selection, ty, ordinal, &copied, &format!("Paste {ty}")),
                    _ => Ok(()),
                },
                direction @ ("up" | "down") => {
                    for id in selection {
                        let Some(entity) = self.state.entity_raw(*id) else { continue };
                        let Some(index) = slot_index(&entity, ty, ordinal) else { continue };
                        let to = if direction == "up" { index.saturating_sub(1) } else { (index + 1).min(components_of(&entity).len().saturating_sub(1)) };
                        self.state.component_move(*id, index, to)?;
                    }
                    Ok(())
                }
                _ => Ok(()),
            },
            (None, Some(field)) => self.state.component_set(selection, ty, ordinal, field, &value),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn euler_round_trip() {
        for euler in [[0.0, 0.0, 0.0], [0.0, 90.0, 0.0], [30.0, 45.0, 60.0], [-120.0, 10.0, 5.0], [0.0, 180.0, 0.0]] {
            let q = quaternion_of(euler);
            assert!(same_rotation(q, quaternion_of(euler_of(q))), "{euler:?} -> {q:?} -> {:?}", euler_of(q));
        }
        // a quarter turn about Y, as the runtime writes it
        let e = euler_of([0.0, 0.70710677, 0.0, 0.70710677]);
        assert!((e[1] - 90.0).abs() < 1e-3 && e[0].abs() < 1e-3 && e[2].abs() < 1e-3, "{e:?}");
    }
}
