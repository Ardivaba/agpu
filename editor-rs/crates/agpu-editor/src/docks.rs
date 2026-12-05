//! The layout tree on screen: docks with tab strips (or tiles), dividers that resize, and panels that are dragged by
//! their tab onto another dock's tabs, a dock's edge or the window's edge.
//!
//! A drag is three steps whoever makes them (the mouse, or a test's script with computed positions):
//! [`Shell::drag_begin`], [`Shell::drag_move`], [`Shell::drag_end`]. While one is under way an element over the whole
//! window follows the pointer (the native viewport would otherwise take the mouse) and draws the ghost and the zone.
use crate::ext::{HostStatus, ViewKey};
use crate::layout::{Dock, Layout, Node, Zone};
use crate::shell::{ACCENT, BAD, BG, DIM, LINE, PANEL, RAISED, Shell, TEXT};
use gpui::{AnyElement, Bounds, Context, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, SharedString, Window, canvas, div, img, point, prelude::*, px, relative, rgb, rgba, size};
use std::cell::Cell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

const EDITOR: &str = "editor";
const STRIP: f32 = 28.0;

pub struct PanelDrag {
    pub view: ViewKey,
    start: Point<Pixels>,
    pub pos: Point<Pixels>,
    /// The pointer has moved far enough to mean a drag and not a click.
    pub active: bool,
}

pub enum Pointer {
    Panel(PanelDrag),
    /// The divider of the split at this path is being moved.
    Split(String),
}

type Rect = Rc<Cell<Bounds<Pixels>>>;

pub struct Docks {
    pub layout: Layout,
    pub file: PathBuf,
    pub dirty: bool,
    pub pointer: Option<Pointer>,
    dock_bounds: HashMap<u32, Rect>,
    tab_bounds: HashMap<ViewKey, Rect>,
    split_bounds: HashMap<String, Rect>,
    area: Rect,
    /// A script's drag: released at this time, at this point.
    pub scripted_drop: Option<(Instant, Point<Pixels>)>,
}

impl Docks {
    pub fn open(project: &std::path::Path) -> Docks {
        let file = std::env::var_os("AGPU_LAYOUT_FILE").map(PathBuf::from).unwrap_or_else(|| project.join(".sgpu/editor-layout.json"));
        let layout = Layout::load(&file).unwrap_or_else(Layout::default_layout);
        Docks { layout, file, dirty: false, pointer: None, dock_bounds: HashMap::new(), tab_bounds: HashMap::new(), split_bounds: HashMap::new(), area: Rect::default(), scripted_drop: None }
    }

    /// The panels on screen with their bodies' rectangles (a dock's front tab; every view of a tiled dock, which
    /// share its width equally). For things dropped onto a panel (assets/mod.rs).
    fn shown(&self, views: &[crate::ext::ViewInfo]) -> Vec<(ViewKey, Bounds<Pixels>)> {
        let mut out = Vec::new();
        for dock in self.layout.docks() {
            let Some(b) = self.dock_bounds.get(&dock.id).map(|r| r.get()) else { continue };
            let known: Vec<&ViewKey> = dock.tabs.iter().filter(|t| views.iter().any(|v| v.key == **t)).collect();
            if known.is_empty() {
                continue;
            }
            let body = Bounds { origin: point(b.origin.x, b.origin.y + px(STRIP)), size: size(b.size.width, (b.size.height - px(STRIP)).max(px(0.))) };
            if dock.tiled && known.len() > 1 {
                let w = body.size.width / known.len() as f32;
                for (i, view) in known.iter().enumerate() {
                    out.push(((*view).clone(), Bounds { origin: point(body.origin.x + w * i as f32, body.origin.y), size: size(w, body.size.height) }));
                }
            } else {
                let front = dock.tabs.get(dock.active).filter(|t| known.contains(t)).unwrap_or(known[0]);
                out.push((front.clone(), body));
            }
        }
        out
    }

    pub(crate) fn view_at(&self, at: Point<Pixels>, views: &[crate::ext::ViewInfo]) -> Option<(ViewKey, Bounds<Pixels>)> {
        self.shown(views).into_iter().find(|(_, b)| b.contains(&at))
    }

    pub(crate) fn view_bounds(&self, view: &ViewKey, views: &[crate::ext::ViewInfo]) -> Option<Bounds<Pixels>> {
        self.shown(views).into_iter().find(|(v, _)| v == view).map(|(_, b)| b)
    }
}

fn capture(rect: &Rect) -> impl IntoElement {
    let rect = rect.clone();
    canvas(move |bounds, _, _| rect.set(bounds), |_, _, _, _| {}).absolute().size_full()
}

fn f(p: Pixels) -> f32 {
    f32::from(p)
}

impl Shell {
    fn known(&self, view: &ViewKey) -> bool {
        self.views.iter().any(|v| v.key == *view)
    }

    fn title(&self, view: &ViewKey) -> String {
        self.views.iter().find(|v| v.key == *view).map(|v| v.title.clone()).unwrap_or_else(|| view.view.clone())
    }

    /// The views the tree does not have yet go to their hinted dock; the bus is told which plugin views are open.
    pub fn place_views(&mut self) {
        let views: Vec<(ViewKey, String)> = self.views.iter().map(|v| (v.key.clone(), v.dock.clone())).collect();
        for (key, hint) in &views {
            if !self.docks.layout.contains(key) && !self.docks.layout.closed.contains(key) {
                self.docks.layout.place_new(key, hint);
                self.docks.dirty = true;
            }
        }
        for (key, _) in views.iter().filter(|(k, _)| k.plugin != EDITOR) {
            self.extensions.open_view(key);
        }
    }

    pub fn save_layout(&mut self) {
        if !self.docks.dirty {
            return;
        }
        self.docks.dirty = false;
        if self.options.read_only && std::env::var_os("AGPU_LAYOUT_FILE").is_none() {
            return; // read-only: the project's .sgpu/editor-layout.json is not written
        }
        let mut layout = self.docks.layout.clone();
        // views of plugins that are gone leave the saved layout, once the hosts have had time to start
        if self.started.elapsed() > Duration::from_secs(20) {
            let known: Vec<ViewKey> = self.views.iter().map(|v| v.key.clone()).collect();
            layout.keep_only(&known);
        }
        layout.save(&self.docks.file);
    }

    pub fn layout_command(&mut self, id: &str) -> bool {
        let view = |rest: &str| rest.rsplit_once('/').map(|(p, v)| ViewKey::new(p, v));
        if id == "layout.reset" {
            self.docks.layout = Layout::default_layout();
            self.place_views();
        } else if let Some(key) = id.strip_prefix("view.show.").and_then(view) {
            let hint = self.views.iter().find(|v| v.key == key).map(|v| v.dock.clone()).unwrap_or_default();
            self.docks.layout.closed.retain(|c| *c != key);
            if !self.docks.layout.contains(&key) {
                self.docks.layout.place_new(&key, &hint);
            }
            if let Some(dock) = self.docks.layout.dock_of(&key).and_then(|d| self.docks.layout.dock_mut(d)) {
                dock.active = dock.tabs.iter().position(|t| *t == key).unwrap_or(0);
            }
        } else if let Some(key) = id.strip_prefix("view.close.").and_then(view) {
            self.docks.layout.close(&key);
        } else {
            return false;
        }
        self.docks.dirty = true;
        true
    }

    /// "View: Show ..." for closed views, "View: Close ..." for open ones, and the reset.
    pub fn layout_commands(&self) -> Vec<crate::ext::CommandInfo> {
        let mut all = vec![crate::ext::CommandInfo { id: "layout.reset".into(), title: "Layout: Reset to the default".into() }];
        for view in &self.views {
            let (verb, word) = if self.docks.layout.closed.contains(&view.key) { ("show", "Show") } else { ("close", "Close") };
            all.push(crate::ext::CommandInfo { id: format!("view.{verb}.{}/{}", view.key.plugin, view.key.view), title: format!("View: {word} {}", view.title) });
        }
        all
    }

    // ------------------------------------------------------------------ dragging

    pub fn drag_begin(&mut self, view: &ViewKey, at: Point<Pixels>) {
        self.docks.pointer = Some(Pointer::Panel(PanelDrag { view: view.clone(), start: at, pos: at, active: false }));
    }

    pub fn drag_move(&mut self, at: Point<Pixels>) {
        match &mut self.docks.pointer {
            Some(Pointer::Panel(drag)) => {
                drag.pos = at;
                if (f(at.x - drag.start.x)).abs() + (f(at.y - drag.start.y)).abs() > 5.0 {
                    drag.active = true;
                }
            }
            Some(Pointer::Split(path)) => {
                let Some(bounds) = self.docks.split_bounds.get(path).map(|r| r.get()) else { return };
                let path = path.clone();
                let stacked = matches!(self.split_at(&path), Some(true));
                let share = if stacked { f(at.y - bounds.origin.y) / f(bounds.size.height).max(1.0) } else { f(at.x - bounds.origin.x) / f(bounds.size.width).max(1.0) };
                if let Some(ratio) = self.docks.layout.root.split_ratio_mut(&path) {
                    *ratio = share.clamp(0.08, 0.92);
                    self.docks.dirty = true;
                }
            }
            None => {}
        }
    }

    /// A test's divider drag: press on the divider of the split at `path`, move to `share` of the split, release
    /// (the same `drag_move` / `drag_end` the pointer layer calls). Prints the new ratio.
    pub fn divider_script(&mut self, path: &str, share: f32) {
        let Some(bounds) = self.docks.split_bounds.get(path).map(|r| r.get()) else {
            eprintln!("agpu-editor: divider: no split {path:?} on screen");
            return;
        };
        let stacked = matches!(self.split_at(path), Some(true));
        let at = if stacked { point(bounds.origin.x + bounds.size.width / 2.0, bounds.origin.y + bounds.size.height * share) } else { point(bounds.origin.x + bounds.size.width * share, bounds.origin.y + bounds.size.height / 2.0) };
        self.docks.pointer = Some(Pointer::Split(path.to_string()));
        self.drag_end(at);
        eprintln!("agpu-editor: divider {path:?}: ratio {:?}", self.docks.layout.root.split_ratio_mut(path).map(|r| (*r * 1000.0).round() / 1000.0));
    }

    pub fn drag_end(&mut self, at: Point<Pixels>) {
        self.drag_move(at);
        if let Some(Pointer::Panel(drag)) = self.docks.pointer.take() {
            if !drag.active {
                // a click on a tab: bring it to the front
                if let Some(dock) = self.docks.layout.dock_of(&drag.view).and_then(|d| self.docks.layout.dock_mut(d)) {
                    dock.active = dock.tabs.iter().position(|t| *t == drag.view).unwrap_or(0);
                }
            } else if let Some((target, zone, _)) = self.drop_target(at) {
                self.docks.layout.place(&drag.view, target, zone);
            }
            self.docks.dirty = true;
        }
        self.docks.scripted_drop = None;
    }

    fn split_at(&self, path: &str) -> Option<bool> {
        let mut node = &self.docks.layout.root;
        for step in path.chars() {
            node = match (node, step) {
                (Node::Split { a, .. }, 'a') => a,
                (Node::Split { b, .. }, 'b') => b,
                _ => return None,
            };
        }
        match node {
            Node::Split { stacked, .. } => Some(*stacked),
            _ => None,
        }
    }

    /// Where a panel dropped at this point would go: (the dock or the window, the zone, the rectangle to light up).
    pub fn drop_target(&self, at: Point<Pixels>) -> Option<(Option<u32>, Zone, Bounds<Pixels>)> {
        let area = self.docks.area.get();
        if !area.contains(&at) {
            return None;
        }
        let (x, y, w, h) = (f(at.x - area.origin.x), f(at.y - area.origin.y), f(area.size.width), f(area.size.height));
        let strip = |zone: Zone| {
            let (sw, sh) = (px(w * 0.27), px(h * 0.27));
            let rect = match zone {
                Zone::Left => Bounds { origin: area.origin, size: size(sw, area.size.height) },
                Zone::Right => Bounds { origin: point(area.origin.x + area.size.width - sw, area.origin.y), size: size(sw, area.size.height) },
                Zone::Top => Bounds { origin: area.origin, size: size(area.size.width, sh) },
                _ => Bounds { origin: point(area.origin.x, area.origin.y + area.size.height - sh), size: size(area.size.width, sh) },
            };
            Some((None, zone, rect))
        };
        // the window's own edges come first
        let edge = 16.0;
        if x < edge {
            return strip(Zone::Left);
        } else if x > w - edge {
            return strip(Zone::Right);
        } else if y < edge * 0.5 {
            return strip(Zone::Top);
        } else if y > h - edge {
            return strip(Zone::Bottom);
        }
        for dock in self.docks.layout.docks() {
            let Some(b) = self.docks.dock_bounds.get(&dock.id).map(|r| r.get()) else { continue };
            if !b.contains(&at) || !dock.tabs.iter().any(|t| self.known(t)) {
                continue;
            }
            let (dx, dy, dw, dh) = (f(at.x - b.origin.x), f(at.y - b.origin.y), f(b.size.width), f(b.size.height));
            if dy < STRIP && !dock.tiled {
                // on the tab strip: before the first tab whose middle is right of the pointer
                let mut index = dock.tabs.len();
                let mut bar_x = b.origin.x;
                for (i, tab) in dock.tabs.iter().enumerate() {
                    let Some(t) = self.docks.tab_bounds.get(tab).map(|r| r.get()).filter(|_| self.known(tab)) else { continue };
                    if at.x < t.origin.x + t.size.width / 2.0 {
                        index = i;
                        bar_x = t.origin.x;
                        break;
                    }
                    bar_x = t.origin.x + t.size.width;
                }
                return Some((Some(dock.id), Zone::Tab(index), Bounds { origin: point(bar_x - px(1.5), b.origin.y), size: size(px(3.), px(STRIP)) }));
            }
            let (fx, fy) = (dx / dw.max(1.0), dy / dh.max(1.0));
            let half_w = b.size.width / 2.0;
            let half_h = b.size.height / 2.0;
            let nearest = [(fx, Zone::Left), (1.0 - fx, Zone::Right), (fy, Zone::Top), (1.0 - fy, Zone::Bottom)].into_iter().min_by(|p, q| p.0.partial_cmp(&q.0).unwrap()).unwrap();
            return Some(if nearest.0 > 0.25 {
                (Some(dock.id), Zone::Center, b)
            } else {
                let rect = match nearest.1 {
                    Zone::Left => Bounds { origin: b.origin, size: size(half_w, b.size.height) },
                    Zone::Right => Bounds { origin: point(b.origin.x + half_w, b.origin.y), size: size(half_w, b.size.height) },
                    Zone::Top => Bounds { origin: b.origin, size: size(b.size.width, half_h) },
                    _ => Bounds { origin: point(b.origin.x, b.origin.y + half_h), size: size(b.size.width, half_h) },
                };
                (Some(dock.id), nearest.1, rect)
            });
        }
        None
    }

    /// For a script: the point a pointer would be at to drop on this zone of the dock that holds `target` (or of the
    /// window, for `None`), and where it would pick `view` up.
    pub fn script_drag(&mut self, view: &ViewKey, target: Option<&ViewKey>, zone: Zone) -> bool {
        let area = self.docks.area.get();
        let middle = |b: Bounds<Pixels>| point(b.origin.x + b.size.width / 2.0, b.origin.y + b.size.height / 2.0);
        let to = match target {
            None => match zone {
                Zone::Left => point(area.origin.x + px(5.), middle(area).y),
                Zone::Right => point(area.origin.x + area.size.width - px(5.), middle(area).y),
                Zone::Top => point(middle(area).x, area.origin.y + px(3.)),
                _ => point(middle(area).x, area.origin.y + area.size.height - px(5.)),
            },
            Some(target) => {
                let Some(dock) = self.docks.layout.dock_of(target) else { return false };
                let Some(b) = self.docks.dock_bounds.get(&dock).map(|r| r.get()) else { return false };
                let body_top = b.origin.y + px(STRIP);
                let body_h = b.size.height - px(STRIP);
                match zone {
                    Zone::Left => point(b.origin.x + b.size.width * 0.1, body_top + body_h / 2.0),
                    Zone::Right => point(b.origin.x + b.size.width * 0.9, body_top + body_h / 2.0),
                    Zone::Top => point(middle(b).x, body_top + body_h * 0.08),
                    Zone::Bottom => point(middle(b).x, b.origin.y + b.size.height * 0.92),
                    Zone::Center => point(middle(b).x, body_top + body_h / 2.0),
                    Zone::Tab(n) => {
                        let tabs: Vec<Bounds<Pixels>> = self.docks.layout.docks().iter().find(|d| d.id == dock).map(|d| d.tabs.iter().filter(|t| self.known(t)).filter_map(|t| self.docks.tab_bounds.get(t).map(|r| r.get())).collect()).unwrap_or_default();
                        let x = match tabs.get(n) {
                            Some(tab) => tab.origin.x + px(3.),
                            None => tabs.last().map(|t| t.origin.x + t.size.width + px(3.)).unwrap_or(b.origin.x + px(3.)),
                        };
                        point(x, b.origin.y + px(STRIP / 2.0))
                    }
                }
            }
        };
        let from = self.docks.tab_bounds.get(view).map(|r| middle(r.get())).unwrap_or(to);
        self.drag_begin(view, from);
        self.drag_move(to);
        if let Some(Pointer::Panel(drag)) = &mut self.docks.pointer {
            drag.active = true;
        }
        // held for a moment (a screenshot can show the ghost and the zone), then released
        self.docks.scripted_drop = Some((Instant::now() + Duration::from_millis(900), to));
        true
    }

    // ------------------------------------------------------------------ drawing

    fn visible(&self, node: &Node) -> bool {
        match node {
            Node::Dock(dock) => dock.tabs.iter().any(|t| self.known(t)),
            Node::Split { a, b, .. } => self.visible(a) || self.visible(b),
        }
    }

    pub fn render_layout(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let root = self.docks.layout.root.clone();
        let content = self.render_node(&root, String::new(), window, cx);
        div().flex_1().min_h_0().w_full().relative().child(capture(&self.docks.area)).child(content).into_any_element()
    }

    fn render_node(&mut self, node: &Node, path: String, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        match node {
            Node::Dock(dock) => self.render_dock(dock, window, cx),
            Node::Split { stacked, ratio, a, b } => {
                // a side whose views are not there (yet) takes no room
                match (self.visible(a), self.visible(b)) {
                    (true, false) => return self.render_node(a, format!("{path}a"), window, cx),
                    (false, true) => return self.render_node(b, format!("{path}b"), window, cx),
                    (false, false) => return div().into_any_element(),
                    _ => {}
                }
                let first = self.render_node(a, format!("{path}a"), window, cx);
                let second = self.render_node(b, format!("{path}b"), window, cx);
                let rect = self.docks.split_bounds.entry(path.clone()).or_default().clone();
                let grab = path.clone();
                let divider = div()
                    .id(SharedString::from(format!("divider-{path}")))
                    .flex_none()
                    .bg(rgb(LINE))
                    .hover(|d| d.bg(rgb(ACCENT)))
                    .when(*stacked, |d| d.h(px(4.)).w_full().cursor_row_resize())
                    .when(!*stacked, |d| d.w(px(4.)).h_full().cursor_col_resize())
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                            this.docks.pointer = Some(Pointer::Split(grab.clone()));
                            cx.notify();
                        }),
                    );
                let first = div().flex_none().overflow_hidden().when(*stacked, |d| d.h(relative(*ratio)).w_full()).when(!*stacked, |d| d.w(relative(*ratio)).h_full()).child(first);
                let second = div().flex_1().min_w_0().min_h_0().overflow_hidden().child(second);
                div().size_full().relative().flex().when(*stacked, |d| d.flex_col()).when(!*stacked, |d| d.flex_row()).child(capture(&rect)).child(first).child(divider).child(second).into_any_element()
            }
        }
    }

    /// One tab, or one tile's title: the handle a panel is dragged by, with its close button.
    fn handle(&mut self, view: &ViewKey, front: bool, cx: &mut Context<Self>) -> AnyElement {
        let rect = self.docks.tab_bounds.entry(view.clone()).or_default().clone();
        let (grab, close) = (view.clone(), view.clone());
        let dragged = matches!(&self.docks.pointer, Some(Pointer::Panel(d)) if d.active && d.view == *view);
        div()
            .id(SharedString::from(format!("tab-{}-{}", view.plugin, view.view)))
            .relative()
            .flex_none()
            .h(px(STRIP))
            .pl_3()
            .pr_1()
            .flex()
            .items_center()
            .gap_2()
            .text_xs()
            .cursor_pointer()
            .when(front, |d| d.bg(rgb(BG)).border_b_2().border_color(rgb(ACCENT)))
            .when(!front, |d| d.text_color(rgb(DIM)))
            .when(dragged, |d| d.opacity(0.35))
            .child(capture(&rect))
            .child(SharedString::from(self.title(view)))
            .child(
                div()
                    .id(SharedString::from(format!("close-{}-{}", view.plugin, view.view)))
                    .size(px(16.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_sm()
                    .text_color(rgb(DIM))
                    .hover(|d| d.bg(rgb(RAISED)).text_color(rgb(TEXT)))
                    .child("x")
                    .on_mouse_down(MouseButton::Left, cx.listener(|_, _: &MouseDownEvent, _, cx| cx.stop_propagation()))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.docks.layout.close(&close);
                        this.docks.dirty = true;
                        cx.notify();
                    })),
            )
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                    this.drag_begin(&grab, event.position);
                    cx.notify();
                }),
            )
            .into_any_element()
    }

    fn render_dock(&mut self, dock: &Dock, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let tabs: Vec<ViewKey> = dock.tabs.iter().filter(|t| self.known(t)).cloned().collect();
        let active = dock.tabs.get(dock.active).filter(|t| self.known(t)).cloned().or_else(|| tabs.first().cloned());
        let tiled = dock.tiled && tabs.len() > 1;
        let rect = self.docks.dock_bounds.entry(dock.id).or_default().clone();
        let id = dock.id;
        let toggle = div()
            .id(SharedString::from(format!("tile-{id}")))
            .flex_none()
            .px_2()
            .h(px(STRIP))
            .flex()
            .items_center()
            .text_xs()
            .text_color(rgb(DIM))
            .cursor_pointer()
            .hover(|d| d.text_color(rgb(TEXT)))
            .child(if tiled { "tabs" } else { "tiles" })
            .on_click(cx.listener(move |this, _, _, cx| {
                if let Some(dock) = this.docks.layout.dock_mut(id) {
                    dock.tiled = !dock.tiled;
                    this.docks.dirty = true;
                }
                cx.notify();
            }));
        let mut panel = div().size_full().relative().flex().flex_col().bg(rgb(BG)).overflow_hidden().child(capture(&rect));
        if tiled {
            // every view at once, each under its own handle
            let mut row = div().flex_1().min_h_0().flex().flex_row();
            for (index, view) in tabs.iter().enumerate() {
                let handle = self.handle(view, false, cx);
                let body = self.view_body(view, window, cx);
                let mut strip = div().flex_none().flex().flex_row().items_center().bg(rgb(PANEL)).border_b_1().border_color(rgb(LINE)).child(handle).child(div().flex_1());
                if index + 1 == tabs.len() {
                    strip = strip.child(toggle);
                    // (the toggle sits on the last tile's strip)
                    row = row.child(div().flex_1().min_w_0().flex().flex_col().child(strip).child(div().flex_1().min_h_0().child(body)));
                    break;
                }
                row = row.child(div().flex_1().min_w_0().flex().flex_col().border_r_1().border_color(rgb(LINE)).child(strip).child(div().flex_1().min_h_0().child(body)));
            }
            panel = panel.child(row);
        } else {
            let mut strip = div().flex_none().min_h(px(STRIP)).flex().flex_row().flex_wrap().items_center().bg(rgb(PANEL)).border_b_1().border_color(rgb(LINE));
            for view in &tabs {
                let handle = self.handle(view, Some(view) == active.as_ref(), cx);
                strip = strip.child(handle);
            }
            if tabs.len() > 1 {
                strip = strip.child(div().flex_1()).child(toggle);
            }
            let body = match &active {
                Some(view) => self.view_body(view, window, cx),
                None => div().into_any_element(),
            };
            panel = panel.child(strip).child(div().flex_1().min_h_0().child(body));
        }
        panel.into_any_element()
    }

    /// What a panel shows: the game, the console, or a view's tree.
    fn view_body(&mut self, key: &ViewKey, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if key.plugin == EDITOR && key.view == "viewport" {
            // the Game panel: its header (scene_view.rs), then the game's surface
            let header = self.game_panel_header(cx);
            self.device_surface_style(cx);
            if self.device.on {
                // the device preview (device_preview.rs): its bar, then the game letterboxed in a device frame
                let bar = self.render_device_bar(window, cx);
                let strip = self.render_net_strip(cx);
                return div().size_full().flex().flex_col().child(header).child(bar).child(div().flex_1().min_h_0().child(self.render_device_body())).children(strip).into_any_element();
            }
            let strip = self.render_net_strip(cx);
            return div().size_full().flex().flex_col().child(header).child(div().flex_1().min_h_0().child(self.render_viewport())).children(strip).into_any_element();
        }
        if key.plugin == EDITOR && key.view == "scene" {
            return self.render_scene_panel(cx);
        }
        if key.plugin == EDITOR && key.view == "console" {
            return self.render_console();
        }
        if key.plugin == EDITOR && key.view == "assets" {
            return self.render_assets(window, cx);
        }
        // the editor's own trees are shared, not copied, each frame (the Hierarchy's has a row per entity)
        let tree: Option<std::rc::Rc<serde_json::Value>> = if key.plugin == EDITOR { Some(self.builtin_tree_shared(&key.view)) } else { self.trees.get(key).cloned() };
        let content = match tree {
            Some(tree) => self.render_tree(key, &tree, window, cx),
            None => div().text_color(rgb(DIM)).child("waiting for the plugin...").into_any_element(),
        };
        // a view whose host is down shows its last tree, marked: nothing answers its buttons
        let host = self.views.iter().find(|v| v.key == *key).map(|v| v.host.clone()).unwrap_or_default();
        let down = self.hosts.iter().find(|h| h.name == host).and_then(|h| match &h.status {
            HostStatus::Disabled(why) => Some(format!("The {host} host is not running: {} (Restart it in Hosts.)", why.lines().next().unwrap_or(""))),
            HostStatus::Restarting | HostStatus::Starting => Some(format!("The {host} host is starting...")),
            HostStatus::Running => None,
        });
        let content = match down {
            Some(message) => div().flex().flex_col().gap_2().child(div().p_2().rounded_sm().bg(rgb(0x3d1f1f)).text_color(rgb(BAD)).child(SharedString::from(message))).child(div().opacity(0.45).child(content)).into_any_element(),
            None => content,
        };
        div().id(SharedString::from(format!("body-{}-{}", key.plugin, key.view))).size_full().overflow_y_scroll().p_3().text_sm().child(content).into_any_element()
    }

    pub(crate) fn render_viewport(&mut self) -> AnyElement {
        match &self.surface {
            Some(surface) => div().size_full().child(surface.element.clone()).into_any_element(),
            None => {
                let bounds = self.viewport.clone();
                let mut area = div().size_full().relative().bg(rgb(0x101216));
                // the element's bounds, for the next frame's render size
                area = area.child(canvas(move |b, _, _| bounds.set(Some(b)), |_, _, _, _| {}).absolute().size_full());
                if let Some(frame) = &self.frame {
                    area = area.child(img(frame.clone()).absolute().size_full());
                }
                area.into_any_element()
            }
        }
    }

    /// While something is dragged: an element over the whole window that follows the pointer (the native viewport
    /// takes the mouse otherwise) and, for a panel, shows where it would land and a ghost of its tab.
    pub fn render_pointer_layer(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.docks.pointer.as_ref()?;
        let mut layer = div()
            .absolute()
            .inset_0()
            .occlude()
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                this.drag_move(event.position);
                cx.notify();
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, event: &MouseUpEvent, _, cx| {
                    this.drag_end(event.position);
                    this.docks.pointer = None;
                    cx.notify();
                }),
            );
        if let Some(Pointer::Panel(drag)) = &self.docks.pointer {
            if drag.active {
                if let Some((_, zone, rect)) = self.drop_target(drag.pos) {
                    let solid = matches!(zone, Zone::Tab(_));
                    layer = layer.child(
                        div().absolute().left(rect.origin.x).top(rect.origin.y).w(rect.size.width).h(rect.size.height).when(solid, |d| d.bg(rgb(ACCENT))).when(!solid, |d| d.bg(rgba(0x2f6fed55)).border_2().border_color(rgb(ACCENT)).rounded_sm()),
                    );
                }
                layer = layer.child(
                    div()
                        .absolute()
                        .left(drag.pos.x + px(10.))
                        .top(drag.pos.y + px(8.))
                        .px_3()
                        .h(px(STRIP))
                        .flex()
                        .items_center()
                        .rounded_md()
                        .shadow_lg()
                        .bg(rgb(RAISED))
                        .border_1()
                        .border_color(rgb(ACCENT))
                        .text_xs()
                        .child(SharedString::from(self.title(&drag.view))),
                );
            }
        }
        Some(layer.into_any_element())
    }
}
