//! The entity and component operations as commands (the palette, `--script`, a plugin's `commands.run`, an agent),
//! and the inspector's side of the frame: edits applied to the running game, the component schema kept current, the
//! game's live values read back, the scene file saved.
//!
//! Commands take their arguments after the id, separated by spaces (`component.set 2 Spinner Speed 480`). Where an
//! entity is expected and left out, the selection is meant. A component is `Type` or `Type#N` for the N-th of its
//! type on the entity (0 = the first). A value is JSON (`480`, `[0,0,1]`, `true`) or plain text.
//!
//!   editor.undo                              editor.redo
//!   scene.save (Cmd+S)   scene.save-all      scene.revert [--discard]         scene.recover [--ignore]
//!   entity.create [mesh|empty] [name...]     entity.delete [id...]            entity.duplicate [id...]
//!   entity.rename [id] <name...>             entity.select [id...]            entity.set [id] <key> <json>
//!   entity.position [id] <x> <y> <z>         entity.rotation [id] <x> <y> <z> (degrees)   entity.scale [id] <x> <y> <z>
//!   component.add <Type> [id] [json values]  component.remove [id] <Type[#N]>
//!   component.set [id] <Type[#N]> <Field> <json>                              component.enable [id] <Type[#N]> <true|false>
//!   component.move [id] <Type[#N]> <up|down|index>                            component.reset [id] <Type[#N]>
//!   component.copy [id] <Type[#N]>           component.paste [id] [Type[#N]]  (onto that component, or as a new one)
use crate::ext::CommandInfo;
use crate::inspector::quaternion_of;
use crate::schema::Schema;
use crate::shell::{Prompt, Shell};
use crate::state::{Edit, EditError, GameEdit, TransformEdit, components_of, slot_index, type_of};
use serde_json::{Value, json};
use gpui::{AnyElement, Context, SharedString, Window, deferred, div, prelude::*, px, rgb};
use std::time::{Duration, Instant};

/// How often the running game's component values are read back for the inspector.
const LIVE_EVERY: Duration = Duration::from_millis(250);

fn refuse<T>(message: impl Into<String>) -> Edit<T> {
    Err(EditError { code: "bad-params", message: message.into() })
}

/// "Spinner" or "Spinner#1" -> (type, ordinal).
fn slot_of(text: &str) -> (&str, u32) {
    match text.split_once('#') {
        Some((ty, n)) => (ty, n.parse().unwrap_or(0)),
        None => (text, 0),
    }
}

fn json_or_text(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_string()))
}

impl Shell {
    pub(crate) fn entity_commands(&self) -> Vec<CommandInfo> {
        let command = |id: &str, title: &str| CommandInfo { id: id.to_string(), title: title.to_string() };
        let (undo, redo) = self.state.history();
        let mut all = vec![
            command("editor.undo", &format!("Editor: Undo{}", undo.map(|u| format!(" ({u})")).unwrap_or_default())),
            command("editor.redo", &format!("Editor: Redo{}", redo.map(|r| format!(" ({r})")).unwrap_or_default())),
            command("scene.save", &format!("Scene: Save{}", match self.state.unsaved_edits() {
                0 => " (nothing unsaved)".to_string(),
                n => format!(" ({n} unsaved edit{})", if n == 1 { "" } else { "s" }),
            })),
            command("scene.save-all", "Scene: Save all open scenes"),
            command("scene.revert", "Scene: Revert to the saved file (drops unsaved edits)"),
            command("entity.create", "Entity: Create empty"),
            command("entity.create box", "Entity: Create box"),
            command("entity.create sphere", "Entity: Create sphere"),
            command("entity.create capsule", "Entity: Create capsule"),
            command("entity.create cylinder", "Entity: Create cylinder"),
            command("entity.create plane", "Entity: Create plane"),
            command("entity.duplicate", "Entity: Duplicate the selection"),
            command("entity.delete", "Entity: Delete the selection"),
            command("entity.rename", "Entity: Rename the selection (entity.rename <name>)"),
            command("entity.acoustic", "Entity: Acoustic material of the selection (entity.acoustic <material | inherit>)"),
            command("component.remove", "Component: Remove from the selection (component.remove <Type>)"),
            command("component.set", "Component: Set a property (component.set [entity] <Type> <Field> <value>)"),
            command("component.copy", "Component: Copy values (component.copy <Type>)"),
            command("component.paste", "Component: Paste the copied component onto the selection"),
            command("component.reset", "Component: Reset to defaults (component.reset <Type>)"),
        ];
        for ty in &self.state.schema().types {
            all.push(command(&format!("component.add {}", ty.name), &format!("Component: Add {} ({}) to the selection", ty.title, ty.runs.word())));
        }
        all
    }

    /// Runs `editor.undo`, `editor.redo`, `entity.*` and `component.*`. False: not one of them.
    pub(crate) fn entity_command(&mut self, command: &str) -> bool {
        let (id, rest) = command.split_once(' ').unwrap_or((command, ""));
        if !(matches!(id, "editor.undo" | "editor.redo" | "scene.save" | "scene.save-all" | "scene.revert" | "scene.recover") || id.starts_with("entity.") || id.starts_with("component.")) {
            return false;
        }
        let before = self.state.revisions();
        match self.entity_command_run(id, rest.trim()) {
            Ok(said) if !said.is_empty() => self.log("editor", "info", said),
            Ok(_) => {}
            Err(why) => self.log("editor", "error", format!("{id}: {why}")),
        }
        self.publish_own_changes(before);
        true
    }

    fn entity_command_run(&mut self, id: &str, rest: &str) -> Edit<String> {
        let mut words: Vec<&str> = rest.split_whitespace().collect();
        let selection = self.state.selection();
        // the entity a command is about: its first word when that is a number, else the selection
        let mut target = |words: &mut Vec<&str>| -> Edit<Vec<u64>> {
            if let Some(id) = words.first().and_then(|w| w.parse::<u64>().ok()) {
                words.remove(0);
                return Ok(vec![id]);
            }
            if matches!(words.first(), Some(&"selection") | Some(&"selected")) {
                words.remove(0);
            }
            if selection.is_empty() { refuse("nothing is selected: name an entity id") } else { Ok(selection.clone()) }
        };
        match id {
            "editor.undo" => Ok(match self.state.undo() {
                Some(label) => format!("undone: {label}"),
                None => "nothing to undo".to_string(),
            }),
            "editor.redo" => Ok(match self.state.redo() {
                Some(label) => format!("redone: {label}"),
                None => "nothing to redo".to_string(),
            }),
            // the only way an edit reaches the scene file
            "scene.save" | "scene.save-all" => match self.state.save_now() {
                Ok(Some(path)) => {
                    eprintln!("agpu-editor: saved {}", path.display());
                    self.extensions.publish("scene.saved", json!({ "path": path }));
                    Ok(format!("saved {}", path.display()))
                }
                Ok(None) => Ok("nothing to save: the file already says the same".to_string()),
                Err(why) => refuse(why),
            },
            "scene.revert" => {
                let edits = self.state.unsaved_edits();
                if edits > 0 && rest != "--discard" {
                    // a person is asked; a script or an agent has to say --discard
                    if crate::project::unattended() {
                        return refuse(format!("refused, {edits} unsaved edit(s) would be lost: scene.revert --discard"));
                    }
                    self.ask(format!("Revert to the saved file? {edits} unsaved edit{} will be lost.", if edits == 1 { "" } else { "s" }), vec![("Revert".into(), "scene.revert --discard".into()), ("Cancel".into(), String::new())]);
                    return Ok(String::new());
                }
                self.state.revert().map_err(|why| EditError { code: "bad-params", message: why })?;
                Ok(format!("reverted to the saved file ({edits} unsaved edit(s) dropped)"))
            }
            "scene.recover" => {
                if rest == "--ignore" {
                    self.state.ignore_recovery();
                    return Ok("the recovered edits were dropped".to_string());
                }
                self.state.recover()?;
                Ok("recovered the unsaved edits of the last session (unsaved: scene.save keeps them)".to_string())
            }
            "entity.create" => {
                let mut description = json!({});
                if let Some(first) = words.first().copied() {
                    let meshes = self.state.table_names("meshes");
                    if first == "empty" {
                        words.remove(0);
                    } else if ["box", "cube", "sphere", "capsule", "cylinder", "plane"].contains(&first) || meshes.iter().any(|m| m == first) {
                        description["mesh"] = json!(first);
                        words.remove(0);
                    }
                }
                if !words.is_empty() {
                    description["name"] = json!(words.join(" "));
                }
                // in front of the first selected entity, or above the origin: not inside the floor
                description["position"] = match selection.first().and_then(|id| self.state.transform(*id)) {
                    Some((p, _, _)) => {
                        let tidy = |v: f32| ((v as f64) * 1e4).round() / 1e4;
                        json!([tidy(p[0]) + 1.5, tidy(p[1]), tidy(p[2])])
                    }
                    None => json!([0, 1, 0]),
                };
                let id = self.state.entity_create(&description)?;
                Ok(format!("created entity {id}"))
            }
            "entity.delete" => {
                let ids: Vec<u64> = if words.is_empty() { selection.clone() } else { words.iter().filter_map(|w| w.parse().ok()).collect() };
                if ids.is_empty() {
                    return refuse("nothing is selected: name entity ids");
                }
                self.state.entity_delete(&ids)?;
                Ok(format!("deleted {ids:?}"))
            }
            "entity.duplicate" => {
                let ids: Vec<u64> = if words.is_empty() { selection.clone() } else { words.iter().filter_map(|w| w.parse().ok()).collect() };
                if ids.is_empty() {
                    return refuse("nothing is selected: name entity ids");
                }
                let made = self.state.entity_duplicate(&ids)?;
                Ok(format!("duplicated {ids:?} as {made:?}"))
            }
            "entity.acoustic" => {
                let ids = target(&mut words)?;
                self.acoustic_command_run(&ids, &words).or_else(|why| refuse(why))
            }
            "entity.rename" => {
                let ids = target(&mut words)?;
                if words.is_empty() {
                    return refuse("entity.rename [id] <name>");
                }
                self.state.set_entity_key(&ids, "name", &json!(words.join(" ")))?;
                Ok(String::new())
            }
            "entity.select" => {
                self.state.select(words.iter().filter_map(|w| w.parse().ok()).collect());
                Ok(String::new())
            }
            "entity.set" => {
                let ids = target(&mut words)?;
                let [key, value @ ..] = words.as_slice() else { return refuse("entity.set [id] <key> <json>") };
                self.state.set_entity_key(&ids, key, &json_or_text(&value.join(" ")))?;
                Ok(String::new())
            }
            "entity.position" | "entity.rotation" | "entity.scale" => {
                // four numbers: the first is the entity
                let ids = if words.len() >= 4 { target(&mut words)? } else if selection.is_empty() { return refuse("nothing is selected: name an entity id") } else { selection.clone() };
                let v: Vec<f64> = words.iter().filter_map(|w| w.parse().ok()).collect();
                if v.len() != 3 {
                    return refuse(format!("{id} [id] <x> <y> <z>"));
                }
                let edits: Vec<TransformEdit> = ids
                    .iter()
                    .map(|entity| {
                        let mut edit = TransformEdit { entity: *entity, position: None, rotation: None, scale: None };
                        let f = [v[0] as f32, v[1] as f32, v[2] as f32];
                        match id {
                            "entity.position" => edit.position = Some(f),
                            "entity.scale" => edit.scale = Some(f),
                            _ => edit.rotation = Some(quaternion_of([v[0], v[1], v[2]])),
                        }
                        edit
                    })
                    .collect();
                self.state.set_transforms(&edits)?;
                Ok(String::new())
            }
            "component.add" => {
                let Some(ty) = (!words.is_empty()).then(|| words.remove(0)) else { return refuse("component.add <Type> [id] [json values]") };
                let ids = target(&mut words)?;
                let values = (!words.is_empty()).then(|| json_or_text(&words.join(" ")));
                if values.as_ref().is_some_and(|v| !v.is_object()) {
                    return refuse("the values are a JSON object: {\"Speed\": 90}");
                }
                let index = self.state.component_add(&ids, ty, values.as_ref(), None)?;
                Ok(format!("added {ty} to {ids:?} at {index}"))
            }
            "component.remove" | "component.reset" | "component.copy" | "component.enable" | "component.move" | "component.set" => {
                let ids = target(&mut words)?;
                let Some(slot) = (!words.is_empty()).then(|| words.remove(0)) else { return refuse(format!("{id} [id] <Type[#N]> ...")) };
                let (ty, ordinal) = slot_of(slot);
                match id {
                    "component.remove" => self.state.component_remove(&ids, ty, ordinal)?,
                    "component.reset" => self.state.component_replace(&ids, ty, ordinal, &json!({}), &format!("Reset {ty}"))?,
                    "component.copy" => self.state.component_copy(ids[0], ty, ordinal)?,
                    "component.enable" => self.state.component_set(&ids, ty, ordinal, "enabled", &json!(words.first() != Some(&"false")))?,
                    "component.move" => {
                        for entity in &ids {
                            let Some(raw) = self.state.entity_raw(*entity) else { continue };
                            let Some(index) = slot_index(&raw, ty, ordinal) else { return refuse(format!("entity {entity} has no {slot}")) };
                            let to = match words.first().copied() {
                                Some("up") => index.saturating_sub(1),
                                Some("down") => (index + 1).min(components_of(&raw).len().saturating_sub(1)),
                                Some(n) => n.parse().map_err(|_| EditError { code: "bad-params", message: "component.move [id] <Type[#N]> <up|down|index>".into() })?,
                                None => return refuse("component.move [id] <Type[#N]> <up|down|index>"),
                            };
                            self.state.component_move(*entity, index, to)?;
                        }
                    }
                    _ => {
                        let [field, value @ ..] = words.as_slice() else { return refuse("component.set [id] <Type[#N]> <Field> <json>") };
                        if value.is_empty() {
                            return refuse("component.set [id] <Type[#N]> <Field> <json>");
                        }
                        self.state.component_set(&ids, ty, ordinal, field, &json_or_text(&value.join(" ")))?;
                    }
                }
                Ok(String::new())
            }
            "component.paste" => {
                let ids = target(&mut words)?;
                let Some(copied) = self.state.clipboard() else { return refuse("nothing is copied: component.copy first") };
                match words.first() {
                    Some(slot) => {
                        let (ty, ordinal) = slot_of(slot);
                        if type_of(&copied) != ty {
                            return refuse(format!("the copied component is a {}, not a {ty}", type_of(&copied)));
                        }
                        self.state.component_replace(&ids, ty, ordinal, &copied, &format!("Paste {ty}"))?;
                    }
                    None => {
                        self.state.component_add(&ids, type_of(&copied), Some(&copied), None)?;
                    }
                }
                Ok(String::new())
            }
            other => refuse(format!("no command `{other}`")),
        }
    }

    // -------------------------------------------------------------------------------------------- the frame

    /// The edits made since the last frame (the inspector, the gizmos, a plugin, undo) reach the running game.
    pub(crate) fn apply_game_edits(&mut self) {
        let mut edits = self.state.take_game_edits();
        let mut at = 0;
        while at < edits.len() {
            let edit = edits[at].clone();
            at += 1;
            let result = match &edit {
                GameEdit::Field { entity, component, ordinal, field, json } => match self.game.set_component_property_at(*entity, component, *ordinal, field, json) {
                    // not a property the runtime sets one by one (enabled, a type it has not compiled yet): the document
                    Err(_) => {
                        if !edits[at..].contains(&GameEdit::Scene) {
                            edits.push(GameEdit::Scene);
                        }
                        Ok(())
                    }
                    ok => ok,
                },
                GameEdit::Transform { entity, position, rotation, scale } => self.game.set_entity_transform(*entity, *position, *rotation, *scale),
                GameEdit::Scene => self.game.set_scene_json(&self.state.document_text()),
            };
            if let Err(e) = result {
                self.log("engine", "warn", format!("{edit:?}: {}", e.message));
            }
        }
    }

    fn load_schema(&mut self) -> bool {
        let code = self.options.project.join("Code");
        let components = if code.is_dir() { agpu::components_schema_json(&code).unwrap_or_default() } else { String::new() };
        let particles = agpu::particles_schema_json().unwrap_or_default();
        let schema = Schema::parse(&components, &particles, &code);
        let ok = !code.is_dir() || schema.types.len() > 1 || schema.diagnostics.is_empty();
        if !schema.diagnostics.is_empty() {
            self.log("editor", "warn", format!("component schema: {}", schema.diagnostics));
        }
        // a failed read (sources mid-compile) keeps the types the inspector already shows
        if ok || self.state.schema().types.is_empty() {
            self.state.set_schema(schema);
        }
        ok
    }

    /// The game's own values of what is selected, a few times a second while it plays: [State] fields and where the
    /// game has the entities. Called BEFORE the frame's render is submitted (a readback after it waits for the GPU's
    /// queue). The component values come from the runtime's dump of every instance, so a round costs more the bigger
    /// the scene: the next round waits at least twenty times as long as the last one took.
    pub(crate) fn inspector_live(&mut self) {
        let now = Instant::now();
        let selection = self.state.selection();
        let shown = self.docks.layout.dock_of(&Shell::inspector_key()).is_some();
        // the answer to the request that is out (polled every frame; it comes a frame or two after the request)
        if let Some(entity) = self.inspector.live_out {
            if let Some(text) = self.game.poll_component_values(entity as u32) {
                self.inspector.live_out = None;
                let mut fresh = std::collections::HashMap::new();
                if let Ok(Value::Array(list)) = serde_json::from_str::<Value>(&text) {
                    let mut seen: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
                    for instance in list {
                        let Some(ty) = instance.get("type").and_then(Value::as_str).map(str::to_string) else { continue };
                        let ordinal = *seen.entry(ty.clone()).and_modify(|n| *n += 1).or_insert(0);
                        fresh.insert((entity, ty, ordinal), instance);
                    }
                }
                let old: std::collections::HashMap<_, _> = self.inspector.live.iter().filter(|((e, _, _), _)| *e == entity).map(|(k, v)| (k.clone(), v.clone())).collect();
                if old != fresh {
                    self.inspector.live.retain(|(e, _, _), _| *e != entity);
                    self.inspector.live.extend(fresh);
                    self.inspector.live_revision += 1;
                }
                self.inspector.live_reads += 1;
            }
        }
        if !self.playing || selection.is_empty() {
            if !self.inspector.live.is_empty() || !self.inspector.live_transforms.is_empty() {
                self.inspector.live.clear();
                self.inspector.live_transforms.clear();
                self.inspector.live_revision += 1;
            }
            return;
        }
        if !shown || now.duration_since(self.inspector.last_poll) < LIVE_EVERY {
            return;
        }
        self.inspector.last_poll = now;
        // values of entities no longer selected go
        let before = self.inspector.live.len();
        self.inspector.live.retain(|(e, _, _), _| selection.contains(e));
        if self.inspector.live.len() != before {
            self.inspector.live_revision += 1;
        }
        // component values: one selected entity per request (of the first 16 that have a component of the
        // project's types), without waiting for the GPU: sg_game_component_values_request / _poll. (Before: a
        // blocking sg_game_dump_components of every instance with its buffers, 52-101 ms a round with 1000 soldiers.)
        if self.inspector.live_out.is_none() {
            let schema = self.state.schema();
            let wanted: Vec<u64> = selection.iter().take(16).copied().filter(|id| self.state.entity_raw(*id).is_some_and(|e| components_of(&e).iter().any(|c| schema.get(type_of(c)).is_some()))).collect();
            if !wanted.is_empty() {
                let entity = wanted[self.inspector.live_next % wanted.len()];
                if self.game.request_component_values(entity as u32) {
                    self.inspector.live_out = Some(entity);
                    self.inspector.live_next = self.inspector.live_next.wrapping_add(1);
                }
            }
        }
        // transforms: the selection's poses as the Scene view's non-blocking request last brought them
        // (Shell::scene_prepare asks for them while the game plays and the Inspector or the Scene view is open)
        let transforms: std::collections::HashMap<u64, ([f32; 3], [f32; 4], [f32; 3])> =
            selection.iter().take(64).filter_map(|id| self.scene.live_pose(*id).map(|p| (*id, (p.position, p.rotation, p.scale)))).collect();
        if transforms != self.inspector.live_transforms {
            self.inspector.live_transforms = transforms;
            self.inspector.live_revision += 1;
        }
        self.inspector.live_ms = now.elapsed().as_secs_f64() * 1000.0;
    }

    /// The tree of one of the editor's own views, shared: the Hierarchy's and the Inspector's are cached and handed
    /// out without a copy.
    pub(crate) fn builtin_tree_shared(&self, view: &str) -> std::rc::Rc<Value> {
        match view {
            "hierarchy" => self.hierarchy_tree(),
            "inspector" => self.inspector_tree(),
            other => std::rc::Rc::new(self.builtin_tree(other)),
        }
    }

    /// A question over the window: `buttons` are (label, the command the button runs; empty = just close). The
    /// first button is the default (Enter); the one without a command is Cancel (Escape).
    pub(crate) fn ask(&mut self, text: String, buttons: Vec<(String, String)>) {
        eprintln!("agpu-editor: asking: {text} {:?}", buttons.iter().map(|b| b.0.as_str()).collect::<Vec<_>>());
        self.prompt = Some(Prompt { text, buttons, focused: 0 });
        // nothing else stays open under a question
        self.palette = None;
    }

    /// A button of the open question, pressed (the pointer, Enter / Escape, a script's `prompt:`).
    pub(crate) fn prompt_pick(&mut self, index: usize) {
        let Some(prompt) = self.prompt.take() else { return };
        let Some((label, command)) = prompt.buttons.get(index).cloned() else {
            self.prompt = Some(prompt);
            return;
        };
        eprintln!("agpu-editor: answered: {label}");
        if !command.is_empty() {
            self.run_command(&command);
        }
    }

    /// A key while a question is open: Enter presses the lit button, Escape the one that cancels, Tab and the
    /// arrows move the light, a button's first letter presses it. True: a question was open (the key is used up).
    pub(crate) fn prompt_key(&mut self, key: &str, shift: bool) -> bool {
        let Some(prompt) = self.prompt.as_mut() else { return false };
        let count = prompt.buttons.len().max(1);
        match key {
            "enter" | "space" => {
                let at = prompt.focused;
                self.prompt_pick(at);
            }
            "escape" => {
                if let Some(at) = prompt.buttons.iter().position(|b| b.1.is_empty()) {
                    self.prompt_pick(at);
                }
            }
            "tab" if shift => prompt.focused = (prompt.focused + count - 1) % count,
            "left" => prompt.focused = (prompt.focused + count - 1) % count,
            "tab" | "right" => prompt.focused = (prompt.focused + 1) % count,
            letter if letter.chars().count() == 1 => {
                let hits: Vec<usize> = prompt.buttons.iter().enumerate().filter(|(_, b)| b.0.to_lowercase().starts_with(letter)).map(|(i, _)| i).collect();
                if let [at] = hits[..] {
                    self.prompt_pick(at);
                }
            }
            _ => {}
        }
        true
    }

    pub(crate) fn render_prompt(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let Prompt { text, buttons, focused } = self.prompt.clone()?;
        let (title, detail) = text.split_once('\n').map(|(t, d)| (t.to_string(), d.to_string())).unwrap_or((text.clone(), String::new()));
        let mut row = div().flex().flex_row().justify_end().gap_2();
        for (index, (label, _)) in buttons.into_iter().enumerate() {
            row = row.child(
                div()
                    .id(SharedString::from(format!("prompt-{index}")))
                    .px_3()
                    .py_1()
                    .rounded_md()
                    .border_1()
                    .border_color(rgb(if index == focused { crate::shell::TEXT } else { crate::shell::LINE }))
                    .bg(rgb(if index == 0 { crate::shell::ACCENT } else { crate::shell::RAISED }))
                    .hover(|d| d.opacity(0.85))
                    .cursor_pointer()
                    .child(SharedString::from(label))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.prompt_pick(index);
                        cx.notify();
                    })),
            );
        }
        let mut card = div().occlude().w(px(480.)).p_4().flex().flex_col().gap_2().rounded_lg().shadow_xl().bg(rgb(crate::shell::PANEL)).border_1().border_color(rgb(crate::shell::ACCENT)).text_sm();
        card = card.child(div().font_weight(gpui::FontWeight::BOLD).child(SharedString::from(title)));
        if !detail.is_empty() {
            card = card.child(div().text_color(rgb(crate::shell::DIM)).child(SharedString::from(detail)));
        }
        card = card.child(div().mt_2().flex().items_center().child(div().flex_1().text_xs().text_color(rgb(crate::shell::DIM)).child("Enter: the lit button    Esc: cancel")).child(row));
        // the whole window is behind the question: nothing under it takes the pointer, the game's native views included
        Some(
            deferred(div().id("prompt-backdrop").occlude().absolute().top_0().left_0().size_full().bg(gpui::rgba(0x00000088)).flex().flex_col().items_center().child(div().h(px(120.)).flex_none()).child(card).child(crate::scene_view::overlay_marker()))
                .with_priority(10)
                .into_any_element(),
        )
    }

    /// The toolbar's Save button: lit, with the number of unsaved edits, while the document differs from its file.
    pub(crate) fn render_save_button(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let edits = self.state.unsaved_edits();
        let read_only = self.state.read_only();
        let label = match (read_only, edits) {
            (true, 0) => "read-only".to_string(),
            (true, n) => format!("read-only  \u{25cf} {n} unsaved"),
            (false, 0) => "Saved".to_string(),
            (false, n) => format!("\u{25cf} Save  ({n})"),
        };
        div()
            .id("save")
            .px_3()
            .py_1()
            .rounded_md()
            .text_sm()
            .bg(rgb(if edits > 0 && !read_only { crate::shell::WARN } else { crate::shell::RAISED }))
            .text_color(rgb(if edits > 0 { crate::shell::TEXT } else { crate::shell::DIM }))
            .cursor_pointer()
            .child(SharedString::from(label))
            .on_click(cx.listener(|this, _, _, cx| {
                this.run_command("scene.save");
                cx.notify();
            }))
            .into_any_element()
    }

    /// For the status bar: how far the document is from its file.
    pub(crate) fn unsaved_status(&self) -> Option<SharedString> {
        let edits = self.state.unsaved_edits();
        let read_only = if self.state.read_only() { "read-only   " } else { "" };
        match edits {
            0 if read_only.is_empty() => None,
            0 => Some(read_only.trim_end().to_string().into()),
            n => Some(format!("{read_only}{n} unsaved edit{}", if n == 1 { "" } else { "s" }).into()),
        }
    }

    /// The window says whether the scene is saved: its title, and the dot in the close button on macOS.
    fn show_saved_state(&mut self, window: &mut Window) {
        let now = (self.state.is_dirty(), self.state.read_only());
        crate::project::DIRTY.store(now.0, std::sync::atomic::Ordering::Relaxed);
        if self.inspector.shown_saved == Some(now) {
            return;
        }
        self.inspector.shown_saved = Some(now);
        let mut title = self.project.title();
        if now.0 {
            title = format!("\u{25cf} {title} (unsaved)");
        }
        if now.1 {
            title.push_str(" [read-only]");
        }
        window.set_window_title(&title);
        #[cfg(target_os = "macos")]
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        #[cfg(target_os = "macos")]
        if let Ok(RawWindowHandle::AppKit(handle)) = HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
            // SAFETY: the window's live NSView, on the main thread
            unsafe {
                use objc2::msg_send;
                use objc2::runtime::AnyObject;
                let ns_window: *mut AnyObject = msg_send![handle.ns_view.as_ptr() as *mut AnyObject, window];
                let _: () = msg_send![ns_window, setDocumentEdited: now.0];
            }
        }
    }

    /// Once a frame, after the game's step.
    pub(crate) fn inspector_tick(&mut self, window: &mut Window) {
        let now = Instant::now();
        if !self.inspector.schema_loaded {
            // the first frame of this project
            if self.options.read_only {
                self.state.set_read_only(true);
                self.log("editor", "warn", "read-only: nothing of the project is written (scene.save refuses)".into());
            }
            if let Some(at) = self.state.recovery_found() {
                let ago = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()).saturating_sub(at);
                let when = if ago < 120 { format!("{ago} seconds ago") } else if ago < 7200 { format!("{} minutes ago", ago / 60) } else { format!("{} hours ago", ago / 3600) };
                eprintln!("agpu-editor: unsaved edits of an earlier session were found (written {when}): scene.recover takes them, scene.recover --ignore drops them");
                self.log("editor", "warn", format!("unsaved edits of an earlier session were found (written {when}): scene.recover / scene.recover --ignore"));
                if !crate::project::unattended() {
                    self.ask(
                        format!("Recover unsaved edits from {when}?\nThe editor did not close properly last time. Recovered edits stay unsaved until you save."),
                        vec![("Recover".into(), "scene.recover".into()), ("Discard them".into(), "scene.recover --ignore".into()), ("Later".into(), String::new())],
                    );
                }
            }
        }
        self.show_saved_state(window);
        // ---- the component schema: once the game has loaded, and again when a source file changes
        let code = self.options.project.join("Code");
        if !self.inspector.schema_loaded {
            self.inspector.schema_loaded = true;
            self.inspector.schema_stamp = Schema::stamp(&code);
            if !self.load_schema() {
                self.inspector.schema_due = Some(now + Duration::from_secs(2));
            }
            let schema = self.state.schema();
            let list: Vec<String> = schema.types.iter().map(|t| format!("{} ({})", t.name, t.runs.word())).collect();
            self.log("editor", "info", format!("{} component types: {}", list.len(), list.join(", ")));
        } else if now.duration_since(self.inspector.schema_checked) > Duration::from_secs(1) {
            self.inspector.schema_checked = now;
            let stamp = Schema::stamp(&code);
            if stamp != self.inspector.schema_stamp {
                // the runtime recompiles the changed source first (its own poll): read the schema after that
                self.inspector.schema_stamp = stamp;
                self.inspector.schema_due = Some(now + Duration::from_millis(1500));
            }
        }
        if self.inspector.schema_due.is_some_and(|due| now >= due) {
            self.inspector.schema_due = if self.load_schema() { None } else { Some(now + Duration::from_secs(2)) };
        }

        // ---- unsaved edits are mirrored into the recovery file (the scene file is only written by scene.save)
        if let Some(path) = self.state.recovery_tick() {
            eprintln!("agpu-editor: unsaved edits mirrored to {}", path.display());
        }
    }
}
