//! The Acoustic block of the inspector and the acoustics debug drawing of the Scene view (teammate **audio-lab**).
//!
//! What an entity's surfaces are made of as sound hears them (docs/audio.md): the entity's own `"acoustic"` key, else
//! its scene material's `"acoustic"`, else a keyword in its material, mesh or entity name ("Concrete Wall" is
//! concrete), else "generic". The block shows which one applies and where it comes from, and sets the entity's own key
//! (through `set_entity_key`: undo, unsaved edits, the running game). `entity.acoustic [id] <material | inherit>` does
//! the same from the palette and scripts.
//!
//! The built-in list and its keywords mirror `k_defs[]` of src/audio/acoustics_materials.c (the runtime's table);
//! the test at the bottom reads that file and fails when they drift apart.

use serde_json::{json, Value};

use crate::shell::Shell;

/// (name, keywords) in the runtime's order: a material's index is its place here.
pub(crate) const BUILTINS: [(&str, &str); 22] = [
    ("generic", ""),
    ("concrete", "concrete|cement"),
    ("brick", "brick"),
    ("stone", "stone|rock|marble|granite|cobble|cliff"),
    ("plaster", "plaster|gypsum|drywall|wallpaper"),
    ("wood", "wood|plank|timber|log|oak|pine|crate|barrel|fence"),
    ("glass", "glass|window|pane"),
    ("metal", "metal|steel|iron|alumin|tin|copper|pipe"),
    ("carpet", "carpet|rug"),
    ("curtain", "curtain|drape|velour|banner|tapestry"),
    ("tile", "tile|ceramic|porcelain"),
    ("grass", "grass|lawn|meadow"),
    ("dirt", "dirt|ground|soil|mud|earth|terrain"),
    ("water", "water|lake|sea|ocean|river|pool"),
    ("foliage", "foliage|leaf|leaves|bush|hedge|tree|shrub|plant|palm"),
    ("asphalt", "asphalt|road|tarmac"),
    ("fabric", "fabric|cloth|cushion|sofa|couch|bed|mattress|seat|upholster"),
    ("foam", "foam|acoustic_panel"),
    ("gravel", "gravel|pebble"),
    ("snow", "snow"),
    ("sand", "sand|beach|desert|dune"),
    ("open", ""),
];

/// The first built-in whose keyword is in `name` (case-insensitive), in table order.
pub(crate) fn by_keyword(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    BUILTINS.iter().find(|(_, keys)| !keys.is_empty() && keys.split('|').any(|k| lower.contains(k))).map(|(n, _)| *n)
}

/// The acoustic material an entity resolves to, and why: ("carpet", "set on this entity") ...
pub(crate) fn resolve(entity: &Value, document: &Value) -> (String, String) {
    if let Some(own) = entity.get("acoustic").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        return (own.to_string(), "set on this entity".to_string());
    }
    let material = entity.get("material").and_then(Value::as_str).unwrap_or("");
    if !material.is_empty() {
        let entry = document["materials"].as_array().into_iter().flatten().find(|m| m.get("name").and_then(Value::as_str) == Some(material));
        if let Some(a) = entry.and_then(|m| m.get("acoustic")).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            return (a.to_string(), format!("from material '{material}'"));
        }
        if let Some(k) = by_keyword(material) {
            return (k.to_string(), format!("by the name of material '{material}'"));
        }
    }
    if let Some(mesh) = entity.get("mesh").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        if let Some(k) = by_keyword(mesh) {
            return (k.to_string(), format!("by the name of mesh '{mesh}'"));
        }
    }
    if let Some(name) = entity.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        if let Some(k) = by_keyword(name) {
            return (k.to_string(), format!("by the entity's name '{name}'"));
        }
    }
    ("generic".to_string(), "nothing names it: the default".to_string())
}

/// The project's own acoustic materials (project.json `sgpu.audio.materials`), in file order, built-in names left out.
fn project_materials(root: &std::path::Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(root.join("project.json")) else { return Vec::new() };
    let Ok(doc) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    doc["sgpu"]["audio"]["materials"]
        .as_object()
        .map(|m| m.keys().filter(|k| !BUILTINS.iter().any(|(b, _)| b.eq_ignore_ascii_case(k))).cloned().collect())
        .unwrap_or_default()
}

impl Shell {
    /// The inspector's "Acoustic" section for one entity with something to hear (a mesh), or None.
    pub(crate) fn acoustic_section(&self, entity: &Value) -> Option<Value> {
        entity.get("mesh")?;
        let document = self.state.document();
        let (name, why) = resolve(entity, &document);
        let own = entity.get("acoustic").and_then(Value::as_str).unwrap_or("");
        let mut options = vec![json!({ "value": "", "text": "(inherit)", "detail": "from the material or the names" })];
        for (b, keys) in BUILTINS {
            options.push(json!({ "value": b, "text": b, "detail": keys.replace('|', ", ") }));
        }
        for custom in project_materials(&self.project.root) {
            options.push(json!({ "value": custom, "text": custom, "detail": "project.json sgpu.audio.materials" }));
        }
        let text = if own.is_empty() { format!("{name} (inherited)") } else { own.to_string() };
        let children = vec![
            json!({ "t": "picker", "id": "acoustic", "label": "Material", "text": text, "options": options, "placeholder": "acoustic material" }),
            json!({ "t": "value", "label": "", "text": format!("{name}: {why}"), "style": "dim" }),
        ];
        Some(json!({ "t": "section", "id": "acoustic", "title": "Acoustic", "header": [{ "t": "badge", "text": "GPU", "color": "green" }], "children": children }))
    }

    /// `entity.acoustic [id] <material | inherit>`: sets (or clears) the entities' own acoustic material.
    pub(crate) fn acoustic_command_run(&mut self, ids: &[u64], words: &[&str]) -> Result<String, String> {
        let Some(first) = words.first() else { return Err("entity.acoustic [id] <material | inherit>".to_string()) };
        let value = if matches!(*first, "inherit" | "none" | "-") { Value::Null } else { json!(first) };
        if let Some(name) = value.as_str() {
            let known = BUILTINS.iter().any(|(b, _)| b.eq_ignore_ascii_case(name)) || project_materials(&self.project.root).iter().any(|c| c.eq_ignore_ascii_case(name));
            if !known {
                return Err(format!("'{name}' is neither built in nor in project.json sgpu.audio.materials"));
            }
        }
        self.state.set_entity_key(ids, "acoustic", &value).map_err(|e| e.to_string())?;
        Ok(format!("acoustic material of {ids:?}: {}", value.as_str().unwrap_or("inherited")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The runtime's table (src/audio/acoustics_materials.c k_defs[]) and BUILTINS name the same materials, in the
    /// same order, with the same keywords.
    #[test]
    fn builtins_match_the_runtime() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../src/audio/acoustics_materials.c");
        let Ok(src) = std::fs::read_to_string(&path) else {
            eprintln!("skipped: {} not found", path.display());
            return;
        };
        let rows: Vec<(String, String)> = src
            .lines()
            .map(str::trim_start)
            .filter(|l| l.starts_with("{ \""))
            .filter_map(|l| {
                let mut q = l.split('"');
                q.next();
                let name = q.next()?.to_string();
                q.next();
                let keys = q.next()?.to_string();
                Some((name, keys))
            })
            .collect();
        let ours: Vec<(String, String)> = BUILTINS.iter().map(|(n, k)| (n.to_string(), k.to_string())).collect();
        assert_eq!(rows, ours);
    }

    #[test]
    fn resolution_order() {
        let doc = json!({ "materials": [ { "name": "floor", "acoustic": "wood" }, { "name": "Rough Concrete" } ] });
        assert_eq!(resolve(&json!({ "acoustic": "carpet", "material": "floor" }), &doc).0, "carpet");
        assert_eq!(resolve(&json!({ "material": "floor" }), &doc).0, "wood");
        assert_eq!(resolve(&json!({ "material": "Rough Concrete" }), &doc).0, "concrete");
        assert_eq!(resolve(&json!({ "mesh": "box", "name": "Big Window" }), &doc).0, "glass");
        assert_eq!(resolve(&json!({ "mesh": "box", "name": "Thing" }), &doc).0, "generic");
    }
}

// ------------------------------------------------------------------ the Scene view's acoustics drawing

/// What the overlay drew from: the source picked for the selection and when it was read.
#[derive(Default)]
pub(crate) struct AcousticsView {
    last_read: Option<std::time::Instant>,
    snapshot: Option<Box<agpu::AcousticsDebug>>,
}

const READ_EVERY: std::time::Duration = std::time::Duration::from_millis(250);
const BAND_NAMES: [&str; 8] = ["63", "125", "250", "500", "1k", "2k", "4k", "8k"];

fn fmt_bands(v: &[f32; 8], picks: &[usize]) -> String {
    picks.iter().map(|&b| if v[b] > 0.0 { format!("{} {:.2}", BAND_NAMES[b], v[b]) } else { format!("{} -", BAND_NAMES[b]) }).collect::<Vec<_>>().join("  ")
}

impl Shell {
    /// Per frame, after the game step: while the Scene view's "Acoustics" toggle is on and something is selected,
    /// draws the simulation's view of the source nearest the selection (its paths, the direct line, the decay per
    /// band, the room's T60 at the listener). Reads at 4 Hz; each read is a copy of CPU-side data (no GPU wait).
    pub(crate) fn acoustics_tick(&mut self) {
        if !self.scene.show_acoustics || !agpu::Game::acoustics_debug_available() {
            return;
        }
        let selection = self.state.selection();
        let Some(first) = selection.first() else { return };
        if self.acoustics.last_read.is_none_or(|at| at.elapsed() >= READ_EVERY) {
            self.acoustics.last_read = Some(std::time::Instant::now());
            let at: Option<[f32; 3]> = self.state.entity_raw(*first).and_then(|e| {
                let p = e.get("position")?.as_array()?;
                Some([p.first()?.as_f64()? as f32, p.get(1)?.as_f64()? as f32, p.get(2)?.as_f64()? as f32])
            });
            let mut best: Option<(f32, Box<agpu::AcousticsDebug>)> = None;
            for index in 0..64 {
                let Some(d) = self.game.acoustics_debug(index) else { continue };
                let dist = at.map(|a| (0..3).map(|k| (a[k] - d.source[k]).powi(2)).sum::<f32>()).unwrap_or(0.0);
                if best.as_ref().is_none_or(|(b, _)| dist < *b) {
                    best = Some((dist, d));
                }
            }
            self.acoustics.snapshot = best.map(|(_, d)| d);
        }
        let Some(d) = self.acoustics.snapshot.as_deref() else { return };
        let lines = &mut self.scene.extra_lines;
        // the direct line: green when the source is seen, red when hidden, amber in between
        let direct = if d.visible > 0.9 { 0x40E070FF } else if d.visible < 0.1 { 0xE04040FF } else { 0xE0B040FF };
        lines.push((d.source, d.listener, direct, 2.0));
        let n = (d.path_count as usize).min(d.paths.len());
        let loudest = d.paths[..n].iter().map(|p| p.gain.iter().map(|g| g * g).sum::<f32>()).fold(1e-12f32, f32::max);
        for p in &d.paths[..n] {
            let e = p.gain.iter().map(|g| g * g).sum::<f32>() / loudest;
            let alpha = (40.0 + 215.0 * e.clamp(0.0, 1.0).sqrt()) as u32;
            let (rgb, width) = match p.kind {
                0 => (0x40E070, 2.0),
                1 => (0xF0C030, 2.5),
                2 => (0x40C8F0, 1.5),
                _ => (0xB0B0B0, 1.0),  // sample rays (a later kind)
            };
            let points = (p.points as usize).min(8);
            for k in 1..points {
                lines.push((p.p[k - 1], p.p[k], (rgb << 8) | alpha, width));
            }
        }
        let labels = &mut self.scene.extra_labels;
        let above = |p: [f32; 3], up: f32| [p[0], p[1] + up, p[2]];
        labels.push((above(d.source, 0.45), format!("source {}  DRR {:.1} dB  seen {:.0}%  {} paths", d.index, d.drr_db, d.visible * 100.0, d.path_count), 0xFFFFFFFF));
        labels.push((above(d.source, 0.3), format!("T20 s  {}", fmt_bands(&d.t20, &[1, 3, 5, 7])), 0xE0E0E0FF));
        labels.push((above(d.source, 0.15), format!("EDT s  {}", fmt_bands(&d.edt, &[1, 3, 5, 7])), 0xC0C0C0FF));
        labels.push((above(d.listener, 0.35), format!("room T60 s  {}", fmt_bands(&d.room_t60, &[1, 3, 5, 7])), 0xE0E0E0FF));
        labels.push((above(d.listener, 0.2), format!("Eyring s  {}  ({} updates, {} triangles)", fmt_bands(&d.room_eyring, &[1, 3, 5, 7]), d.updates, d.triangles), 0xB0B0B0FF));
    }
}
