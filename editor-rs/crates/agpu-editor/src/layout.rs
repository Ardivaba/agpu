//! The window's layout: a tree of splits whose leaves are docks, each a list of views shown as tabs (or as tiles).
//! Every view is a panel in this tree: the editor's own (viewport, hierarchy, inspector, console, hosts) and every
//! plugin's. The tree is saved per project and restored on start.
use crate::ext::ViewKey;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Zone {
    Left,
    Right,
    Top,
    Bottom,
    /// Join the dock as its last tab.
    Center,
    /// Join the dock as the tab at this position.
    Tab(usize),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dock {
    pub id: u32,
    pub tabs: Vec<ViewKey>,
    pub active: usize,
    /// All views at once, side by side, instead of one behind tabs.
    pub tiled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Node {
    Split {
        /// true: `a` above `b`; false: `a` left of `b`
        stacked: bool,
        /// the share of `a`, 0..1
        ratio: f32,
        a: Box<Node>,
        b: Box<Node>,
    },
    Dock(Dock),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Layout {
    pub root: Node,
    next_id: u32,
    /// Views the user closed: not placed again until shown.
    pub closed: Vec<ViewKey>,
}

fn key(plugin: &str, view: &str) -> ViewKey {
    ViewKey::new(plugin, view)
}

impl Node {
    fn docks<'a>(&'a self, out: &mut Vec<&'a Dock>) {
        match self {
            Node::Dock(dock) => out.push(dock),
            Node::Split { a, b, .. } => {
                a.docks(out);
                b.docks(out);
            }
        }
    }

    fn dock_mut(&mut self, id: u32) -> Option<&mut Dock> {
        match self {
            Node::Dock(dock) => (dock.id == id).then_some(dock),
            Node::Split { a, b, .. } => a.dock_mut(id).or_else(|| b.dock_mut(id)),
        }
    }

    /// The split at a path of 'a' / 'b' steps from the root.
    pub fn split_ratio_mut(&mut self, path: &str) -> Option<&mut f32> {
        match (self, path.chars().next()) {
            (Node::Split { ratio, .. }, None) => Some(ratio),
            (Node::Split { a, .. }, Some('a')) => a.split_ratio_mut(&path[1..]),
            (Node::Split { b, .. }, Some('b')) => b.split_ratio_mut(&path[1..]),
            _ => None,
        }
    }

    /// Removes the docks that have no tabs left, closing the splits around them. False: this node itself is empty.
    fn prune(&mut self) -> bool {
        match self {
            Node::Dock(dock) => !dock.tabs.is_empty(),
            Node::Split { a, b, .. } => match (a.prune(), b.prune()) {
                (true, true) => true,
                (true, false) => {
                    *self = (**a).clone();
                    true
                }
                (false, true) => {
                    *self = (**b).clone();
                    true
                }
                (false, false) => false,
            },
        }
    }

    fn replace_dock(&mut self, id: u32, with: &mut dyn FnMut(Node) -> Node) -> bool {
        match self {
            Node::Dock(dock) if dock.id == id => {
                let old = std::mem::replace(self, Node::Dock(Dock { id: 0, tabs: Vec::new(), active: 0, tiled: false }));
                *self = with(old);
                true
            }
            Node::Dock(_) => false,
            Node::Split { a, b, .. } => a.replace_dock(id, with) || b.replace_dock(id, with),
        }
    }
}

impl Layout {
    /// Hierarchy on the left, the viewport in the middle, inspector / console / hosts on the right, and a dock along
    /// the bottom where plugins' views go.
    pub fn default_layout() -> Layout {
        let dock = |id: u32, tabs: Vec<ViewKey>, tiled: bool| Box::new(Node::Dock(Dock { id, tabs, active: 0, tiled }));
        let top = Node::Split {
            stacked: false,
            ratio: 0.19,
            a: dock(1, vec![key("editor", "hierarchy")], false),
            b: Box::new(Node::Split { stacked: false, ratio: 0.73, a: dock(2, vec![key("editor", "scene"), key("editor", "viewport")], false), b: dock(3, vec![key("editor", "inspector"), key("editor", "console"), key("editor", "hosts")], false) }),
        };
        // dock 4 (the bottom) appears with the first plugin view
        Layout { root: top, next_id: 10, closed: Vec::new() }
    }

    pub fn docks(&self) -> Vec<&Dock> {
        let mut out = Vec::new();
        self.root.docks(&mut out);
        out
    }

    pub fn dock_of(&self, view: &ViewKey) -> Option<u32> {
        self.docks().into_iter().find(|d| d.tabs.contains(view)).map(|d| d.id)
    }

    pub fn dock_mut(&mut self, id: u32) -> Option<&mut Dock> {
        self.root.dock_mut(id)
    }

    pub fn contains(&self, view: &ViewKey) -> bool {
        self.dock_of(view).is_some()
    }

    fn new_dock(&mut self, view: ViewKey, tiled: bool) -> Node {
        self.next_id += 1;
        Node::Dock(Dock { id: self.next_id, tabs: vec![view], active: 0, tiled })
    }

    /// Takes a view out of the tree; a dock left empty goes with it.
    pub fn remove(&mut self, view: &ViewKey) {
        if let Some(dock) = self.dock_of(view).and_then(|id| self.root.dock_mut(id)) {
            dock.tabs.retain(|t| t != view);
            dock.active = dock.active.min(dock.tabs.len().saturating_sub(1));
        }
        if !self.root.prune() {
            self.root = Node::Dock(Dock { id: 1, tabs: Vec::new(), active: 0, tiled: false });
        }
    }

    /// Puts a view at a zone of a dock (`Some(id)`) or of the whole window (`None`). The view is moved if it is
    /// already somewhere.
    pub fn place(&mut self, view: &ViewKey, target: Option<u32>, zone: Zone) {
        // a tab position in its own dock counts positions without the tab itself
        let own = target.is_some() && self.dock_of(view) == target;
        if own && self.docks().iter().any(|d| Some(d.id) == target && d.tabs.len() == 1) && !matches!(zone, Zone::Center | Zone::Tab(_)) {
            return; // splitting a dock by its only tab changes nothing
        }
        let from = self.docks().iter().find(|d| d.tabs.contains(view)).map(|d| d.tabs.iter().position(|t| t == view).unwrap());
        self.remove(view);
        self.closed.retain(|c| c != view);
        let target = target.filter(|id| self.docks().iter().any(|d| d.id == *id));
        match (target, zone) {
            (Some(id), Zone::Center) | (Some(id), Zone::Tab(_)) => {
                let dock = self.root.dock_mut(id).unwrap();
                let mut index = match zone {
                    Zone::Tab(i) => i,
                    _ => dock.tabs.len(),
                };
                if own && from.is_some_and(|f| f < index) {
                    index -= 1;
                }
                let index = index.min(dock.tabs.len());
                dock.tabs.insert(index, view.clone());
                dock.active = index;
            }
            (target, zone) => {
                let (stacked, first) = match zone {
                    Zone::Left => (false, true),
                    Zone::Right => (false, false),
                    Zone::Top => (true, true),
                    _ => (true, false),
                };
                let new = self.new_dock(view.clone(), false);
                let mut new = Some(new);
                let whole_window = target.is_none();
                let mut wrap = |old: Node| {
                    let new = Box::new(new.take().unwrap());
                    // a new dock at the window's edge takes a quarter; one that splits a dock takes half of it
                    let share = if whole_window { 0.27 } else { 0.5 };
                    if first { Node::Split { stacked, ratio: share, a: new, b: Box::new(old) } } else { Node::Split { stacked, ratio: 1.0 - share, a: Box::new(old), b: new } }
                };
                match target {
                    Some(id) => {
                        self.root.replace_dock(id, &mut wrap);
                    }
                    None => {
                        let old = std::mem::replace(&mut self.root, Node::Dock(Dock { id: 0, tabs: Vec::new(), active: 0, tiled: false }));
                        self.root = wrap(old);
                    }
                }
            }
        }
    }

    /// Where a view that has no place yet goes: by its plugin's hint. `right`: with the inspector; otherwise the
    /// bottom dock (made on first use, tiled so several plugins' views show side by side); the editor's own views
    /// go back to their default dock.
    pub fn place_new(&mut self, view: &ViewKey, hint: &str) {
        let with = |layout: &Layout, plugin: &str, name: &str| layout.dock_of(&key(plugin, name));
        let target = match (view.plugin.as_str(), hint) {
            ("editor", "left") => with(self, "editor", "hierarchy"),
            ("editor", "center") => with(self, "editor", "viewport"),
            // the editor's own bottom views are tabs of one dock, the Assets first (Libraries, Animation, Export)
            ("editor", "bottom") if view.view != "assets" => with(self, "editor", "assets"),
            (_, "right") => with(self, "editor", "inspector").or_else(|| with(self, "editor", "console")),
            // the dock that holds the most plugin views
            _ => self.docks().iter().map(|d| (d.tabs.iter().filter(|t| t.plugin != "editor").count(), d.id)).filter(|(n, _)| *n > 0).max_by_key(|(n, _)| *n).map(|(_, id)| id),
        };
        match target {
            // the Scene view is the first tab of the dock it shares with the Game view
            Some(id) => self.place(view, Some(id), if view.plugin == "editor" && view.view == "scene" { Zone::Tab(0) } else { Zone::Center }),
            None => {
                let zone = match hint {
                    "left" if view.plugin == "editor" => Zone::Left,
                    "right" => Zone::Right,
                    _ => Zone::Bottom,
                };
                self.place(view, None, zone);
                if view.plugin != "editor" {
                    if let Some(dock) = self.dock_of(view).and_then(|id| self.root.dock_mut(id)) {
                        dock.tiled = true;
                    }
                    // the plugins' dock gets a bit more of the window than a plain edge dock
                    if let Node::Split { ratio, .. } = &mut self.root {
                        *ratio = 0.56;
                    }
                }
            }
        }
        // a view added to a dock does not steal the front tab
        if let Some(dock) = self.dock_of(view).and_then(|id| self.root.dock_mut(id)) {
            if dock.tabs.len() > 1 && target.is_some() {
                dock.active = 0;
            }
        }
    }

    pub fn close(&mut self, view: &ViewKey) {
        self.remove(view);
        if !self.closed.contains(view) {
            self.closed.push(view.clone());
        }
    }

    /// Drops the views that are not in `known` (a plugin that is gone).
    pub fn keep_only(&mut self, known: &[ViewKey]) {
        let gone: Vec<ViewKey> = self.docks().iter().flat_map(|d| d.tabs.iter()).filter(|t| !known.contains(t)).cloned().collect();
        for view in gone {
            self.remove(&view);
        }
        self.closed.retain(|c| known.contains(c));
    }

    pub fn load(path: &Path) -> Option<Layout> {
        serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
    }

    pub fn save(&self, path: &Path) {
        if let Some(folder) = path.parent() {
            let _ = std::fs::create_dir_all(folder);
        }
        if let Ok(text) = serde_json::to_string_pretty(self) {
            let _ = std::fs::write(path, text);
        }
    }
}
