//! The Animation panel (`editor/animation`): what the selected character's `Animate` did in its last frame.
//!
//! The runtime records every Animate call of every instance (include/sgpu.h, "Animation as code: what a debugger
//! reads"; docs/animation.md). For the ONE selected entity the panel reads, each frame it is on screen:
//! `sg_game_anim_debug_json` (the calls as a node list with weights, clips, times; about 1 ms) and
//! `sg_game_anim_debug_bones` (world-space bones; about 1 ms), and once per entity the skeleton's joint names.
//! It shows the call tree (operation, clip, time / phase, weight as a bar, the weight over the last seconds as a
//! small timeline), the IK targets, a bone list with a filter, and the game clock's controls (pause, step, slow
//! motion: the runtime has no rewind). The skeleton, the selected bone and the IK targets are drawn in the Scene
//! view (`skeleton_drawing`: world-space segments and labels for the Scene view's overlay).
//!
//! Commands (palette, `--script command:`, a plugin's `commands.run`):
//!   anim.watch [entity]     follow this entity instead of the selection (no argument: the selection again)
//!   anim.pause              pause / resume the game        anim.step [ticks]     advance a paused game
//!   anim.scale <factor>     game time scale (1, 0.5, 0.25, 0.1, 0)
//!   anim.bone <name|index|none>   select a bone            anim.filter <text>    filter the bone list
//!   anim.sample <file|off>  show a recorded sample ({"json", "skeleton", "bones"}; tools/polish/anim-debug-sample.json)
//!                           instead of the running game
//!   anim.report             prints `AGPU_ANIM {json}` (also printed at quit)
use crate::ext::CommandInfo;
use crate::shell::Shell;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::time::Instant;

/// Seconds of weight history per node.
const HISTORY: f64 = 5.0;
/// Columns of a timeline.
const COLUMNS: usize = 48;

#[derive(Default)]
pub struct AnimState {
    /// `anim.watch`: an entity to follow instead of the selection.
    pinned: Option<u32>,
    /// The entity the data below is of.
    entity: Option<u32>,
    /// Joint names and parents of that entity (read once per entity).
    pub(crate) joints: Vec<(String, i32)>,
    /// The last node list (the runtime's JSON).
    pub(crate) snapshot: Value,
    /// World-space bones: position xyz, rotation xyzw, scale.
    pub(crate) bones: Vec<[f32; 8]>,
    /// Weight over time per node, keyed by the call's ordinal and operation: (seconds since `started`, weight).
    history: HashMap<(i64, String), VecDeque<(f64, f32)>>,
    started: Option<Instant>,
    pub(crate) selected_bone: Option<usize>,
    filter: String,
    time_scale: Option<f64>,
    /// A recorded sample shown instead of the game.
    sample: Option<Value>,
    /// The panel was built in the last frame (only then is anything read).
    pub(crate) shown: std::cell::Cell<bool>,
    error: String,
    // numbers for the report
    reads: u32,
    read_ms: f64,
    read_ms_max: f64,
    steps: u32,
}

/// What the Scene view draws for the panel: segments (from, to, rgba, width in pixels) and labels.
#[derive(Default, Clone)]
pub struct SkeletonDrawing {
    pub lines: Vec<([f32; 3], [f32; 3], u32, f32)>,
    pub labels: Vec<([f32; 3], String, u32)>,
}

impl AnimState {
    fn weight_history(&self, id: i64, op: &str) -> Vec<f64> {
        // the last HISTORY seconds in COLUMNS columns, the newest at the right; a column without a sample repeats
        let Some(samples) = self.history.get(&(id, op.to_string())) else { return Vec::new() };
        let now = self.started.map_or(0.0, |s| s.elapsed().as_secs_f64());
        let mut out = vec![-1.0f64; COLUMNS];
        for (at, weight) in samples {
            let age = now - at;
            if (0.0..HISTORY).contains(&age) {
                let column = COLUMNS - 1 - ((age / HISTORY) * COLUMNS as f64) as usize;
                out[column.min(COLUMNS - 1)] = *weight as f64;
            }
        }
        let mut last = -1.0;
        for value in out.iter_mut() {
            if *value < 0.0 { *value = last } else { last = *value }
        }
        out.into_iter().map(|v| v.max(0.0)).collect()
    }
}

impl Shell {
    pub(crate) fn anim_commands(&self) -> Vec<CommandInfo> {
        let c = |id: &str, title: &str| CommandInfo { id: id.into(), title: title.into() };
        vec![
            c("anim.watch", "Animation: Follow <entity> in the Animation panel (no argument: the selection)"),
            c("anim.pause", "Animation: Pause / resume the game"),
            c("anim.step", "Animation: Step a paused game [ticks]"),
            c("anim.scale", "Animation: Game time scale <1 | 0.5 | 0.25 | 0.1 | 0>"),
            c("anim.bone", "Animation: Select a bone <name | index | none>"),
            c("anim.filter", "Animation: Filter the bone list <text>"),
            c("anim.sample", "Animation: Show a recorded debug sample <file | off>"),
            c("anim.report", "Animation: Print the panel's state (AGPU_ANIM)"),
        ]
    }

    /// Runs `anim.*`. False: not one of them.
    pub(crate) fn anim_command(&mut self, command: &str) -> bool {
        let (id, rest) = command.split_once(char::is_whitespace).unwrap_or((command, ""));
        let rest = rest.trim();
        match id {
            "anim.watch" => {
                self.anim.pinned = rest.parse().ok();
                self.anim.entity = None;
            }
            "anim.pause" => self.run_command("editor.play"),
            "anim.step" => {
                let ticks = rest.parse::<u32>().unwrap_or(1).clamp(1, 600);
                if self.playing {
                    self.run_command("editor.play");
                }
                match self.game.step_ticks(ticks) {
                    Ok(()) => self.anim.steps += ticks,
                    Err(e) => self.log("editor", "error", format!("anim.step: {e}")),
                }
            }
            "anim.scale" => match rest.parse::<f64>() {
                Ok(scale) if (0.0..=8.0).contains(&scale) => {
                    self.anim.time_scale = Some(scale);
                    self.game.set_time_scale(scale);
                    self.log("editor", "info", format!("game time scale {scale}"));
                }
                _ => self.log("editor", "error", "anim.scale: a factor from 0 to 8".into()),
            },
            "anim.bone" => {
                self.anim.selected_bone = match rest {
                    "" | "none" => None,
                    text => text.parse::<usize>().ok().filter(|i| *i < self.anim.joints.len()).or_else(|| self.anim.joints.iter().position(|(name, _)| name == text)).or_else(|| self.anim.joints.iter().position(|(name, _)| name.to_lowercase().contains(&text.to_lowercase()))),
                };
            }
            "anim.filter" => self.anim.filter = rest.to_string(),
            "anim.sample" => {
                if rest.is_empty() || rest == "off" {
                    self.anim.sample = None;
                } else {
                    match std::fs::read_to_string(rest).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|e| e.to_string())) {
                        Ok(sample) => self.anim.sample = Some(sample),
                        Err(e) => self.log("editor", "error", format!("anim.sample {rest}: {e}")),
                    }
                }
                self.anim.entity = None;
                self.anim.history.clear();
            }
            "anim.report" => self.anim_report(),
            _ => return false,
        }
        true
    }

    pub(crate) fn anim_report(&self) {
        let a = &self.anim;
        let nodes = a.snapshot.get("nodes").and_then(Value::as_array).map_or(0, Vec::len);
        println!(
            "AGPU_ANIM {}",
            json!({ "entity": a.entity, "animated": a.snapshot.get("animated").and_then(Value::as_bool).unwrap_or(false), "component": a.snapshot.get("component"), "backend": a.snapshot.get("backend"),
                "nodes": nodes, "ops": a.snapshot.get("nodes").and_then(Value::as_array).map(|n| n.iter().map(|n| n["op"].clone()).collect::<Vec<_>>()), "joints": a.joints.len(), "bones": a.bones.len(),
                "selected_bone": a.selected_bone.and_then(|i| a.joints.get(i)).map(|j| j.0.clone()), "history_keys": a.history.len(), "history_samples": a.history.values().map(VecDeque::len).max().unwrap_or(0),
                "reads": a.reads, "read_ms_mean": if a.reads > 0 { a.read_ms / a.reads as f64 } else { 0.0 }, "read_ms_max": a.read_ms_max, "steps": a.steps, "time_scale": a.time_scale_shown(),
                "sample": a.sample.is_some(), "error": a.error })
        );
    }

    /// Once a frame, after the game's step: reads the watched entity's debug data while the panel is on screen.
    pub(crate) fn anim_tick(&mut self) {
        if !self.anim.shown.replace(false) {
            return;
        }
        let entity = self.anim.pinned.or_else(|| self.state.selection().first().map(|id| *id as u32));
        if self.anim.started.is_none() {
            self.anim.started = Some(Instant::now());
        }
        let changed = entity != self.anim.entity;
        if changed {
            if let Some(old) = self.anim.entity {
                let _ = self.game.anim_debug_watch(old, false);
            }
            self.anim.entity = entity;
            self.anim.joints.clear();
            self.anim.bones.clear();
            self.anim.history.clear();
            self.anim.snapshot = Value::Null;
            self.anim.selected_bone = None;
            self.anim.error.clear();
        }
        let Some(entity) = entity else { return };
        let started = Instant::now();
        let parse_joints = |skeleton: &Value| -> Vec<(String, i32)> { skeleton.get("joints").and_then(Value::as_array).map(|j| j.iter().map(|j| (j["name"].as_str().unwrap_or("").to_string(), j["parent"].as_i64().unwrap_or(-1) as i32)).collect()).unwrap_or_default() };
        if let Some(sample) = self.anim.sample.clone() {
            // a recorded sample: the same shapes, from a file
            self.anim.snapshot = sample.get("json").cloned().unwrap_or(Value::Null);
            self.anim.joints = parse_joints(sample.get("skeleton").unwrap_or(&Value::Null));
            let flat: Vec<f32> = sample.get("bones").and_then(Value::as_array).map(|b| b.iter().map(|v| v.as_f64().unwrap_or(0.0) as f32).collect()).unwrap_or_default();
            self.anim.bones = flat.chunks_exact(8).map(|c| [c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]).collect();
        } else {
            if changed {
                let _ = self.game.anim_debug_watch(entity, true);
            }
            match self.game.anim_debug_json(entity).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|e| e.to_string())) {
                Ok(snapshot) => {
                    self.anim.snapshot = snapshot;
                    self.anim.error.clear();
                }
                Err(e) => {
                    self.anim.error = e;
                    self.anim.snapshot = Value::Null;
                }
            }
            if self.anim.joints.is_empty() && self.anim.error.is_empty() {
                if let Ok(skeleton) = self.game.anim_debug_skeleton_json(entity).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str::<Value>(&t).map_err(|e| e.to_string())) {
                    self.anim.joints = parse_joints(&skeleton);
                }
            }
            if !self.anim.joints.is_empty() {
                self.anim.bones = self.game.anim_debug_bones(entity, self.anim.joints.len().max(1)).unwrap_or_default();
            }
        }
        // the weights of this frame go into the timelines
        let now = self.anim.started.map_or(0.0, |s| s.elapsed().as_secs_f64());
        let nodes: Vec<(i64, String, f32)> = self.anim.snapshot.get("nodes").and_then(Value::as_array).map(|n| n.iter().map(|n| (n["id"].as_i64().unwrap_or(0), n["op"].as_str().unwrap_or("").to_string(), n["weight"].as_f64().unwrap_or(0.0) as f32)).collect()).unwrap_or_default();
        for (id, op, weight) in nodes {
            let samples = self.anim.history.entry((id, op)).or_default();
            samples.push_back((now, weight));
            while samples.front().is_some_and(|(at, _)| now - at > HISTORY) {
                samples.pop_front();
            }
        }
        self.anim.history.retain(|_, samples| samples.back().is_some_and(|(at, _)| now - at <= HISTORY));
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        self.anim.reads += 1;
        self.anim.read_ms += ms;
        self.anim.read_ms_max = self.anim.read_ms_max.max(ms);
        self.perf.add("anim debug read", ms);
    }

    /// The panel as a UI tree (the same vocabulary plugins use; `meter` and `spark` are v0.2 nodes).
    pub(crate) fn anim_tree(&self) -> Value {
        let a = &self.anim;
        a.shown.set(true);
        let mut children = Vec::new();
        // ---- the clock
        let scale = a.time_scale_shown();
        children.push(json!({ "t": "row", "gap": 6, "children": [
            { "t": "button", "id": "pause", "text": if self.playing { "Pause" } else { "Play" } },
            { "t": "button", "id": "step", "text": "Step", "style": "ghost" },
            { "t": "button", "id": "step10", "text": "Step 10", "style": "ghost" },
            { "t": "picker", "id": "scale", "text": format!("speed {scale}x"), "search": false, "options": ["1", "0.5", "0.25", "0.1", "0"] },
            { "t": "spacer" },
            { "t": "text", "style": "dim", "text": if a.sample.is_some() { "recorded sample".to_string() } else if a.reads > 0 { format!("read {:.1} ms", a.read_ms / a.reads as f64) } else { String::new() } }
        ] }));
        let Some(entity) = a.entity else {
            children.push(json!({ "t": "text", "style": "dim", "text": "Select a character: the panel shows what its Animate function did in the last frame (the calls, their weights, the bones)." }));
            return json!({ "t": "column", "gap": 6, "children": children });
        };
        let s = &a.snapshot;
        let name = self.state.entity(entity as u64).and_then(|e| e["name"].as_str().map(str::to_string)).unwrap_or_default();
        if !a.error.is_empty() {
            children.push(json!({ "t": "value", "label": "Error", "text": a.error, "style": "warn" }));
        }
        let animated = s.get("animated").and_then(Value::as_bool).unwrap_or(false);
        let mut header = vec![json!({ "t": "text", "style": "title", "text": format!("{name}  (entity {entity})") })];
        if animated {
            header.push(json!({ "t": "text", "text": s["component"].as_str().unwrap_or("") }));
            let backend = s["backend"].as_str().unwrap_or("");
            header.push(json!({ "t": "badge", "text": backend.to_uppercase(), "color": if backend == "gpu" { "green" } else { "blue" } }));
            if s["truncated"].as_bool().unwrap_or(false) {
                header.push(json!({ "t": "badge", "text": "more than 63 calls: the rest is not recorded", "color": "orange" }));
            }
        }
        children.push(json!({ "t": "row", "gap": 8, "children": header }));
        if !animated {
            children.push(json!({ "t": "text", "style": "dim", "text": if a.bones.is_empty() { "No Animate function drives this entity (and it has no skeleton)." } else { "No Animate function drives this entity: its bones (clip playback, a ragdoll) are listed below." } }));
        } else {
            // ---- the call tree: the committed pose at the top, each call under the call that consumed its pose
            let nodes: Vec<&Value> = s.get("nodes").and_then(Value::as_array).map(|n| n.iter().collect()).unwrap_or_default();
            let mut rows = Vec::new();
            let mut stack: Vec<(i64, usize)> = nodes.iter().filter(|n| n["parent"].as_i64().unwrap_or(-1) < 0).map(|n| (n["id"].as_i64().unwrap_or(0), 0)).rev().collect();
            let mut seen = 0;
            while let Some((id, depth)) = stack.pop() {
                seen += 1;
                if seen > 200 {
                    break;
                }
                let Some(node) = nodes.iter().find(|n| n["id"].as_i64() == Some(id)) else { continue };
                let op = node["op"].as_str().unwrap_or("?");
                let weight = node["weight"].as_f64().unwrap_or(0.0);
                let mut what = Vec::new();
                if let Some(clip) = node["clip"].as_str() {
                    let (time, duration, phase) = (node["time"].as_f64().unwrap_or(0.0), node["duration"].as_f64().unwrap_or(0.0), node["phase"].as_f64().unwrap_or(0.0));
                    what.push(format!("{clip}  {time:.2} / {duration:.2} s  ({:.0} %)", phase * 100.0));
                }
                if let Some(args) = node["args"].as_object() {
                    for (key, value) in args {
                        if matches!(key.as_str(), "clipId" | "boneIndex" | "from") {
                            continue;
                        }
                        what.push(match value {
                            Value::Number(n) => format!("{key} {}", (n.as_f64().unwrap_or(0.0) * 1000.0).round() / 1000.0),
                            Value::String(text) => format!("{key} {text}"),
                            other => format!("{key} {other}"),
                        });
                    }
                }
                let color = match op {
                    "Sample" | "Rest" | "Current" | "Copy" => "#2da44e",
                    "Blend" | "Layer" | "Add" | "MakeAdditive" | "Mirror" => "#2f6fed",
                    "TwoBone" | "LookAt" | "Chain" | "FootPlant" => "#d29922",
                    "Inertial" | "Spring" | "Ragdoll" => "#a371f7",
                    _ => "#8b949e",
                };
                let phase = node["clip"].as_str().map(|_| node["phase"].as_f64().unwrap_or(0.0));
                rows.push(json!({ "t": "row", "gap": 6, "children": [
                    { "t": "text", "style": "mono", "text": format!("{}{}", "\u{2502} ".repeat(depth.saturating_sub(1)) + if depth > 0 { "\u{2514} " } else { "" }, node["id"]) },
                    { "t": "badge", "text": op, "color": color },
                    { "t": "text", "style": "dim", "text": what.join("   ") },
                    { "t": "spacer" },
                    { "t": "meter", "value": phase.unwrap_or(0.0), "text": if phase.is_some() { "phase" } else { "" }, "color": "#3d444d", "width": if phase.is_some() { 60 } else { 0 } },
                    { "t": "meter", "value": weight, "text": format!("{weight:.2}"), "color": color, "width": 110 },
                    { "t": "spark", "values": a.weight_history(id, op), "min": 0.0, "max": 1.0, "color": color, "width": 120 }
                ] }));
                let mut inputs: Vec<i64> = nodes.iter().filter(|n| n["parent"].as_i64() == Some(id)).map(|n| n["id"].as_i64().unwrap_or(0)).collect();
                inputs.sort();
                for input in inputs.into_iter().rev() {
                    stack.push((input, depth + 1));
                }
            }
            let dt = s["dt"].as_f64().unwrap_or(0.0);
            children.push(json!({ "t": "section", "id": "calls", "title": format!("Animate: {} calls", nodes.len()), "header": [{ "t": "text", "style": "dim", "text": format!("dt {:.1} ms   weight now / last {HISTORY:.0} s", dt * 1000.0) }], "children": rows }));
            // ---- IK targets
            let ik: Vec<Value> = s.get("ik").and_then(Value::as_array).cloned().unwrap_or_default();
            if !ik.is_empty() {
                let rows: Vec<Value> = ik
                    .iter()
                    .map(|target| {
                        let bone = target["bone"].as_u64().and_then(|i| a.joints.get(i as usize)).map(|j| j.0.clone()).unwrap_or_else(|| target["bone"].to_string());
                        let place = |v: &Value| v.as_array().map(|p| p.iter().map(|n| format!("{:.2}", n.as_f64().unwrap_or(0.0))).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "none".into());
                        json!({ "t": "value", "label": target["op"].as_str().unwrap_or("IK"), "text": format!("{bone}   target {}   pole {}   weight {:.2}", place(&target["target"]), place(&target["pole"]), target["weight"].as_f64().unwrap_or(0.0)) })
                    })
                    .collect();
                children.push(json!({ "t": "section", "id": "ik", "title": format!("IK targets: {}", ik.len()), "children": rows }));
            }
        }
        // ---- bones
        if !a.joints.is_empty() {
            let filter = a.filter.to_lowercase();
            let shown: Vec<usize> = (0..a.joints.len()).filter(|i| filter.split_whitespace().all(|word| a.joints[*i].0.to_lowercase().contains(word))).collect();
            let depth_of = |mut index: usize| {
                let mut depth = 0;
                while let Some(parent) = a.joints.get(index).map(|j| j.1).filter(|p| *p >= 0) {
                    depth += 1;
                    index = parent as usize;
                    if depth > 64 {
                        break;
                    }
                }
                depth
            };
            let items: Vec<Value> = shown
                .iter()
                .map(|i| {
                    let detail = a.bones.get(*i).map(|b| format!("{:.2}, {:.2}, {:.2}", b[0], b[1], b[2])).unwrap_or_default();
                    json!({ "text": format!("{}{}", "  ".repeat(if filter.is_empty() { depth_of(*i).min(12) } else { 0 }), a.joints[*i].0), "detail": detail, "badge": i.to_string() })
                })
                .collect();
            let selected = a.selected_bone.and_then(|bone| shown.iter().position(|i| *i == bone));
            let mut rows = vec![json!({ "t": "field", "id": "bone-filter", "label": "Filter", "value": a.filter, "placeholder": "bone name" })];
            if let Some((index, bone)) = a.selected_bone.and_then(|i| a.bones.get(i).map(|b| (i, b))) {
                rows.push(json!({ "t": "value", "label": "Selected", "text": format!("{} (#{index}, parent {})", a.joints[index].0, a.joints.get(a.joints[index].1.max(0) as usize).filter(|_| a.joints[index].1 >= 0).map(|p| p.0.as_str()).unwrap_or("none")), "style": "live" }));
                rows.push(json!({ "t": "value", "label": "World", "text": format!("position {:.3}, {:.3}, {:.3}   rotation {:.3}, {:.3}, {:.3}, {:.3}   scale {:.3}", bone[0], bone[1], bone[2], bone[3], bone[4], bone[5], bone[6], bone[7]) }));
            }
            rows.push(json!({ "t": "scroll", "id": "bones-scroll", "children": [{ "t": "list", "id": "bones", "items": items, "selected": selected }] }));
            children.push(json!({ "t": "section", "id": "bones-section", "title": format!("Bones: {} of {}", shown.len(), a.joints.len()), "children": rows }));
        }
        json!({ "t": "column", "gap": 6, "children": children })
    }

    pub(crate) fn anim_event(&mut self, id: &str, kind: &str, value: Value) {
        match (id, kind) {
            ("pause", _) => self.run_command("anim.pause"),
            ("step", _) => self.run_command("anim.step 1"),
            ("step10", _) => self.run_command("anim.step 10"),
            ("scale", "change") => self.run_command(&format!("anim.scale {}", value.as_str().unwrap_or("1"))),
            ("bone-filter", "change") => self.anim.filter = value.as_str().unwrap_or("").to_string(),
            ("bones", "select") => {
                // the list shows the filtered bones: the row's index is into those
                let filter = self.anim.filter.to_lowercase();
                let shown: Vec<usize> = (0..self.anim.joints.len()).filter(|i| filter.split_whitespace().all(|word| self.anim.joints[*i].0.to_lowercase().contains(word))).collect();
                let row = value.as_u64().or_else(|| value.get("index").and_then(Value::as_u64)).unwrap_or(0) as usize;
                let bone = shown.get(row).copied();
                self.anim.selected_bone = if bone == self.anim.selected_bone { None } else { bone };
            }
            _ => {}
        }
    }

    /// The skeleton of the watched entity for the Scene view: a segment per bone (the selected one and its children
    /// lit), a marker and a line per IK target, the selected bone's name. Empty while the panel is hidden.
    pub(crate) fn skeleton_drawing(&self) -> SkeletonDrawing {
        let a = &self.anim;
        let mut out = SkeletonDrawing::default();
        if a.entity.is_none() || a.bones.is_empty() {
            return out;
        }
        let place = |i: usize| a.bones.get(i).map(|b| [b[0], b[1], b[2]]);
        for (index, (_, parent)) in a.joints.iter().enumerate() {
            let (Some(from), Some(to)) = (usize::try_from(*parent).ok().and_then(place), place(index)) else { continue };
            let lit = a.selected_bone == Some(index);
            let child_of_lit = a.selected_bone.is_some_and(|s| *parent == s as i32);
            out.lines.push((from, to, if lit { 0xffd33dff } else if child_of_lit { 0xffa657ff } else { 0x58a6ffd0 }, if lit { 4.0 } else { 2.0 }));
        }
        if let Some((index, at)) = a.selected_bone.and_then(|i| place(i).map(|p| (i, p))) {
            out.labels.push((at, a.joints[index].0.clone(), 0xffd33dff));
            let d = 0.04;
            for axis in 0..3 {
                let (mut lo, mut hi) = (at, at);
                lo[axis] -= d;
                hi[axis] += d;
                out.lines.push((lo, hi, 0xffd33dff, 3.0));
            }
        }
        for target in a.snapshot.get("ik").and_then(Value::as_array).into_iter().flatten() {
            let point3 = |v: &Value| -> Option<[f32; 3]> {
                let p = v.as_array()?;
                Some([p.first()?.as_f64()? as f32, p.get(1)?.as_f64()? as f32, p.get(2)?.as_f64()? as f32])
            };
            let Some(at) = point3(&target["target"]) else { continue };
            let d = 0.06;
            // a diamond at the target, a line from the bone it pulls
            for (a0, a1) in [(0, 1), (1, 2), (2, 0)] {
                let mut corners = [at; 4];
                corners[0][a0] -= d;
                corners[1][a1] -= d;
                corners[2][a0] += d;
                corners[3][a1] += d;
                for i in 0..4 {
                    out.lines.push((corners[i], corners[(i + 1) % 4], 0xff7b72ff, 2.0));
                }
            }
            if let Some(bone) = target["bone"].as_u64().and_then(|i| place(i as usize)) {
                out.lines.push((bone, at, 0xff7b72a0, 1.5));
            }
            if let Some(pole) = point3(&target["pole"]) {
                out.lines.push((at, pole, 0xd2a8ff90, 1.0));
                out.labels.push((pole, "pole".into(), 0xd2a8ffff));
            }
            out.labels.push((at, format!("{} target", target["op"].as_str().unwrap_or("IK")), 0xff7b72ff));
        }
        out
    }
}

impl AnimState {
    fn time_scale_shown(&self) -> f64 {
        self.time_scale.unwrap_or(1.0)
    }
}
