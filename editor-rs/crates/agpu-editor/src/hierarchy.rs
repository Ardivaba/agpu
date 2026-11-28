//! The Hierarchy panel: every entity of the scene as a row (name, its component types, where they run), a filter
//! box, and the entity operations: create (empty or from a primitive mesh), duplicate, delete. Rename is the
//! Inspector's name field. Scenes have no parents (the runtime's scene format has no such key), so the list is flat.
use crate::schema::Runs;
use crate::shell::Shell;
use crate::state::{components_of, type_of};
use serde_json::{Value, json};

impl Shell {
    /// The entities the filter leaves, in the document's order: (id, the row).
    fn hierarchy_rows(&self) -> Vec<(u64, Value)> {
        let schema = self.state.schema();
        let document = self.state.document();
        let words: Vec<String> = self.inspector.filter.to_lowercase().split_whitespace().map(str::to_string).collect();
        let mut rows = Vec::new();
        for entity in document["entities"].as_array().into_iter().flatten() {
            let Some(id) = entity.get("id").and_then(Value::as_u64) else { continue };
            let name = entity.get("name").and_then(Value::as_str).unwrap_or("(unnamed)");
            let types: Vec<&str> = components_of(entity).iter().map(type_of).collect();
            // where its components run, each place once: the engine's point, at a glance
            let mut badges = Vec::new();
            for runs in [Runs::Gpu, Runs::Cpu, Runs::Mixed, Runs::Unknown] {
                if types.iter().any(|t| schema.runs(t) == runs) {
                    badges.push(json!({ "text": runs.word(), "color": runs.color() }));
                }
            }
            let haystack = format!("{name} {} {} #{id}", types.join(" "), badges.iter().map(|b| b["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join(" ")).to_lowercase();
            if !words.iter().all(|w| haystack.contains(w)) {
                continue;
            }
            rows.push((id, json!({ "text": name, "detail": types.join(", "), "badges": badges })));
        }
        rows
    }

    /// The entity of each row, in the order drawn (kept from the last time the rows were built).
    fn hierarchy_row_ids(&self) -> std::rc::Rc<Vec<u64>> {
        let key = (self.state.revisions().0, self.inspector.filter.clone());
        if let Some((cached, ids)) = &*self.inspector.hierarchy_ids.borrow() {
            if *cached == key {
                return ids.clone();
            }
        }
        let ids = std::rc::Rc::new(self.hierarchy_rows().into_iter().map(|(id, _)| id).collect::<Vec<u64>>());
        *self.inspector.hierarchy_ids.borrow_mut() = Some((key, ids.clone()));
        ids
    }

    pub(crate) fn hierarchy_tree(&self) -> std::rc::Rc<Value> {
        let revisions = self.state.revisions();
        let key = (revisions.0, revisions.1, self.inspector.filter.clone());
        if let Some((cached, tree)) = &*self.inspector.hierarchy_cache.borrow() {
            // (a gizmo drag changes only transforms, every frame: the rows stay what they were)
            if *cached == key || (self.scene.dragging() && (cached.1, &cached.2) == (key.1, &key.2)) {
                return tree.clone();
            }
        }
        let rows = self.hierarchy_rows();
        *self.inspector.hierarchy_ids.borrow_mut() = Some(((revisions.0, self.inspector.filter.clone()), std::rc::Rc::new(rows.iter().map(|(id, _)| *id).collect())));
        let total = self.state.entities()["entities"].as_array().map_or(0, Vec::len);
        let selection = self.state.selection();
        let selected: Vec<usize> = rows.iter().enumerate().filter(|(_, (id, _))| selection.contains(id)).map(|(i, _)| i).collect();
        let items: Vec<&Value> = rows.iter().map(|(_, row)| row).collect();
        let count = if rows.len() == total { format!("{total} entities") } else { format!("{} of {total} entities", rows.len()) };
        let create = ["Empty", "Box", "Sphere", "Capsule", "Cylinder", "Plane"].map(|what| json!({ "value": what.to_lowercase(), "text": what, "detail": if what == "Empty" { "no mesh" } else { "a primitive mesh" } }));
        let tree = std::rc::Rc::new(json!({ "t": "column", "gap": 6, "children": [
            { "t": "field", "id": "filter", "value": self.inspector.filter, "placeholder": "Filter by name or component" },
            { "t": "row", "children": [
                { "t": "picker", "id": "create", "text": "+ Create", "search": false, "options": create },
                { "t": "button", "id": "duplicate", "text": "Duplicate", "style": "ghost" },
                { "t": "button", "id": "delete", "text": "Delete", "style": "ghost" },
                { "t": "spacer" },
                { "t": "text", "text": count, "style": "dim" }
            ] },
            { "t": "list", "id": "entities", "multi": true, "items": items, "selected": selected }
        ] }));
        *self.inspector.hierarchy_cache.borrow_mut() = Some((key, tree.clone()));
        tree
    }

    pub(crate) fn hierarchy_event(&mut self, id: &str, _kind: &str, value: Value) {
        match id {
            "filter" => self.inspector.filter = value.as_str().unwrap_or("").to_string(),
            "entities" => {
                let ids = self.hierarchy_row_ids();
                // a plain click: an index; with `multi`, Cmd-click and Shift-click say what they mean
                let (index, mode) = match &value {
                    Value::Object(o) => (o.get("index").and_then(Value::as_u64), o.get("mode").and_then(Value::as_str).unwrap_or("")),
                    other => (other.as_u64(), ""),
                };
                let Some(clicked) = index.and_then(|i| ids.get(i as usize).copied()) else { return };
                let mut selection = self.state.selection();
                match mode {
                    "toggle" => {
                        match selection.iter().position(|id| *id == clicked) {
                            Some(at) => {
                                selection.remove(at);
                            }
                            None => selection.push(clicked),
                        }
                        self.inspector.anchor = Some(clicked);
                    }
                    "range" => {
                        let anchor = self.inspector.anchor.or(selection.first().copied()).unwrap_or(clicked);
                        let (a, b) = (ids.iter().position(|id| *id == anchor).unwrap_or(0), ids.iter().position(|id| *id == clicked).unwrap_or(0));
                        selection = ids[a.min(b)..=a.max(b)].to_vec();
                    }
                    _ => {
                        selection = vec![clicked];
                        self.inspector.anchor = Some(clicked);
                    }
                }
                self.state.select(selection);
            }
            "create" => {
                let what = value.as_str().unwrap_or("empty");
                self.run_command(&if what == "empty" { "entity.create".to_string() } else { format!("entity.create {what}") });
            }
            "duplicate" => self.run_command("entity.duplicate"),
            "delete" => self.run_command("entity.delete"),
            _ => {}
        }
    }
}
