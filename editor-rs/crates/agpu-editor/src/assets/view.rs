//! The Assets panel: toolbar, filter chips, folder tree, the grid or list, the details pane, and what floats over
//! the window (context menu, the delete question, the image preview, the ghost of a dragged asset).
//!
//! Native GPUI, not the plugin UI vocabulary. The grid and the list draw only the rows in view (the scroll offset is
//! the browser's own), so a folder of thousands costs the same as a folder of twenty.
use super::index::{Asset, CHIPS, Kind, Ref, Runs, name_of, parent_of, sub_name};
use super::thumbs::{Job, THUMB, What};
use super::{Browser, InputKind, Key, Menu, Special, ago_text, size_text};
use crate::shell::{ACCENT, BAD, BG, DIM, GOOD, LINE, PANEL, RAISED, Shell, TEXT, WARN};
use gpui::{
    AnyElement, Bounds, Context, Div, ExternalPaths, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, ObjectFit, Pixels, RenderImage, ScrollEvent as ScrollWheelEvent, SharedString, Stateful, StyledImage, Window, canvas, deferred, div, img,
    prelude::*, px, rgb, rgba,
};
use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

const TREE_ROW: f32 = 22.0;
const TREE_WIDTH: f32 = 190.0;
const DETAILS_WIDTH: f32 = 360.0;

fn capture(rect: &Rc<Cell<Bounds<Pixels>>>) -> impl IntoElement {
    let rect = rect.clone();
    canvas(move |bounds, _, _| rect.set(bounds), |_, _, _, _| {}).absolute().size_full()
}

fn text(s: impl Into<String>) -> SharedString {
    SharedString::from(s.into())
}

/// The colour and the short label of a kind (the label is the extension for plain files).
pub fn kind_style(asset: &Asset) -> (u32, String) {
    let ext = asset.ext().to_uppercase();
    match asset.kind {
        Kind::Folder => (0xd4a72c, String::new()),
        Kind::Scene => (0x3fb950, "SCENE".into()),
        Kind::Component => (asset.info.runs.map(Runs::color).unwrap_or(0x6e7681), "GS".into()),
        Kind::Model => (0x58a6ff, ext),
        Kind::Mesh => (0x58a6ff, "MESH".into()),
        Kind::Material => (0xdb61a2, "MAT".into()),
        Kind::Texture => (0xbc8cff, ext),
        Kind::Sound => (0x4cc2b0, ext),
        Kind::Shader => (0xf0883e, ext),
        Kind::Plugin => (0xe3b341, "PLUGIN".into()),
        Kind::Font => (0x8b949e, ext),
        Kind::Project => (0x3fb950, "PROJECT".into()),
        Kind::Text => (0x8b949e, ext),
        Kind::Other => (0x6e7681, ext),
    }
}

fn mix(color: u32, with: u32, t: f32) -> u32 {
    let ch = |shift: u32| {
        let (a, b) = (((color >> shift) & 0xff) as f32, ((with >> shift) & 0xff) as f32);
        ((a + (b - a) * t) as u32) << shift
    };
    ch(16) | ch(8) | ch(0)
}

/// The icon of a kind, `size` points square: a folder shape, or a tinted card with the kind's mark.
pub(super) fn kind_icon(asset: &Asset, size: f32) -> Div {
    let (color, label) = kind_style(asset);
    let frame = div().w(px(size)).h(px(size)).flex().items_center().justify_center();
    if matches!(asset.kind, Kind::Folder | Kind::Plugin) {
        let (w, h) = (size * 0.78, size * 0.56);
        let mut body = div().w(px(w)).h(px(h)).rounded(px(size * 0.06)).bg(rgb(color)).flex().items_center().justify_center();
        if asset.kind == Kind::Plugin && size >= 40.0 {
            body = body.child(div().text_size(px((size * 0.13).max(8.0))).text_color(rgb(0x1b1e24)).font_weight(gpui::FontWeight::BOLD).child(text(asset.info.eco.to_uppercase())));
        }
        return frame.child(div().flex().flex_col().child(div().w(px(w * 0.42)).h(px(size * 0.09)).rounded_t(px(size * 0.05)).bg(rgb(mix(color, 0x000000, 0.18)))).child(body));
    }
    let card = div().w(px(size * 0.72)).h(px(size * 0.86)).rounded(px(size * 0.08)).bg(rgb(mix(color, BG, 0.78))).border_1().border_color(rgb(mix(color, BG, 0.35))).flex().flex_col().items_center().justify_center().gap(px(size * 0.04));
    if size < 46.0 {
        return frame.child(div().w(px(size * 0.7)).h(px(size * 0.7)).rounded(px(3.)).bg(rgb(mix(color, BG, 0.25))));
    }
    // the mark: what the thing is, drawn from boxes
    let mark: Div = match asset.kind {
        Kind::Component => {
            let runs = asset.info.runs;
            div().px(px(size * 0.07)).py(px(size * 0.02)).rounded(px(size * 0.05)).bg(rgb(color)).text_size(px((size * 0.17).max(9.0))).font_weight(gpui::FontWeight::BOLD).text_color(rgb(0xffffff)).child(text(runs.map(Runs::word).unwrap_or("GS#")))
        }
        Kind::Sound => {
            let mut bars = div().flex().items_center().gap(px(size * 0.03));
            for h in [0.18, 0.34, 0.24, 0.42, 0.2, 0.3] {
                bars = bars.child(div().w(px(size * 0.05)).h(px(size * h)).rounded(px(1.)).bg(rgb(color)));
            }
            bars
        }
        Kind::Scene | Kind::Project => {
            let cube = |c: u32, s: f32| div().w(px(size * s)).h(px(size * s)).rounded(px(2.)).bg(rgb(c));
            div().flex().items_end().gap(px(size * 0.03)).child(cube(color, 0.16)).child(cube(mix(color, 0xffffff, 0.3), 0.26)).child(cube(mix(color, 0x000000, 0.3), 0.12))
        }
        Kind::Shader => {
            let mut bands = div().w(px(size * 0.42)).h(px(size * 0.3)).rounded(px(3.)).overflow_hidden().flex();
            for c in [0xf85149, 0xf0883e, 0xe3b341, 0x3fb950, 0x58a6ff, 0xbc8cff] {
                bands = bands.child(div().flex_1().h_full().bg(rgb(c)));
            }
            bands
        }
        Kind::Model | Kind::Mesh => div().w(px(size * 0.3)).h(px(size * 0.3)).rounded(px(3.)).border_2().border_color(rgb(color)).bg(rgb(mix(color, BG, 0.6))),
        Kind::Texture => div().w(px(size * 0.4)).h(px(size * 0.3)).rounded(px(3.)).bg(rgb(mix(color, BG, 0.4))).flex().items_end().justify_center().child(div().w(px(size * 0.2)).h(px(size * 0.12)).rounded_t(px(size * 0.1)).bg(rgb(color))),
        Kind::Material => div().w(px(size * 0.34)).h(px(size * 0.34)).rounded_full().bg(rgb(color)),
        _ => {
            let mut lines = div().flex().flex_col().gap(px(size * 0.04));
            for w in [0.4, 0.3, 0.36] {
                lines = lines.child(div().w(px(size * w)).h(px(size * 0.035)).rounded(px(1.)).bg(rgb(mix(color, BG, 0.3))));
            }
            lines
        }
    };
    let mut card = card.child(mark);
    if asset.kind != Kind::Component && !label.is_empty() {
        card = card.child(div().text_size(px((size * 0.13).clamp(8.0, 12.0))).text_color(rgb(mix(color, 0xffffff, 0.25))).child(text(label)));
    }
    frame.child(card)
}

fn badge(word: &str, color: u32) -> Div {
    div().flex_none().px_1().rounded(px(3.)).bg(rgb(color)).text_size(px(9.5)).font_weight(gpui::FontWeight::BOLD).text_color(rgb(0xffffff)).child(text(word))
}

fn small_button(id: impl Into<gpui::ElementId>, label: impl Into<String>, on: bool, enabled: bool) -> Stateful<Div> {
    div()
        .id(id)
        .flex_none()
        .h(px(22.))
        .px_2()
        .flex()
        .items_center()
        .rounded(px(4.))
        .when(on, |d| d.bg(rgb(ACCENT)))
        .when(!on, |d| d.bg(rgb(RAISED)))
        .when(!enabled, |d| d.opacity(0.4))
        .when(enabled, |d| d.cursor_pointer().hover(|d| d.bg(rgb(if on { ACCENT } else { 0x323842 }))))
        .child(text(label))
}

impl Browser {
    /// The picture of an asset, if there is one yet; asks the workers for it otherwise.
    fn thumb(&mut self, asset: &Asset) -> Option<Arc<RenderImage>> {
        let stamp = (asset.modified, asset.size);
        match asset.kind {
            Kind::Texture => {
                let path = self.abs(&asset.rel);
                self.thumbs.get(&asset.rel, stamp, || Job { key: asset.rel.clone(), path, what: What::Image, stamp, size: THUMB })
            }
            Kind::Model if matches!(asset.ext().to_ascii_lowercase().as_str(), "glb" | "gltf" | "obj") => {
                let path = self.abs(&asset.rel);
                self.thumbs.get(&asset.rel, stamp, || Job { key: asset.rel.clone(), path, what: What::Model, stamp, size: THUMB })
            }
            Kind::Mesh if !asset.info.file.is_empty() => {
                // the picture of the file it is made from
                let file = self.index.get(&asset.info.file)?.clone();
                self.thumb(&file)
            }
            Kind::Sound if asset.ext().eq_ignore_ascii_case("wav") && asset.size < 64 << 20 => {
                let path = self.abs(&asset.rel);
                self.thumbs.get(&asset.rel, stamp, || Job { key: asset.rel.clone(), path, what: What::Waveform, stamp, size: THUMB })
            }
            Kind::Material => {
                let i = &asset.info;
                // the stamp is the look: a material edited in the scene gets a new sphere
                let look = i.color.iter().chain(i.emissive.iter()).chain([i.roughness, i.metallic].iter()).fold(0.0f64, |h, v| h * 31.0 + *v as f64);
                let what = What::Material { color: i.color, roughness: i.roughness, metallic: i.metallic, emissive: i.emissive };
                self.thumbs.get(&asset.rel, (look, 0), || Job { key: asset.rel.clone(), path: Default::default(), what, stamp: (look, 0), size: 96 })
            }
            _ => None,
        }
    }

    /// The folders (and scene files with sub-assets) as the tree shows them: (depth, path, name, kind, expandable, expanded).
    fn tree_rows(&self) -> Vec<(usize, String, String, Kind, bool, bool)> {
        let mut out = vec![(0, String::new(), self.root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "project".into()), Kind::Folder, true, true)];
        let mut stack: Vec<(usize, u32)> = Vec::new();
        let listed = |a: &Asset| (matches!(a.kind, Kind::Folder | Kind::Plugin) || (a.kind == Kind::Scene && self.index.children.contains_key(&a.rel))) && (self.prefs.show_hidden || !a.hidden);
        let push_children = |stack: &mut Vec<(usize, u32)>, rel: &str, depth: usize| {
            for i in self.index.children.get(rel).into_iter().flatten().rev() {
                if listed(&self.index.assets[*i as usize]) {
                    stack.push((depth, *i));
                }
            }
        };
        push_children(&mut stack, "", 1);
        while let Some((depth, i)) = stack.pop() {
            let a = &self.index.assets[i as usize];
            let is_dir = matches!(a.kind, Kind::Folder | Kind::Plugin);
            let expandable = is_dir && self.index.children.get(&a.rel).is_some_and(|c| c.iter().any(|i| listed(&self.index.assets[*i as usize])));
            let expanded = expandable && self.prefs.expanded.contains(&a.rel);
            out.push((depth, a.rel.clone(), a.name.clone(), a.kind, expandable, expanded));
            if expanded {
                push_children(&mut stack, &a.rel, depth + 1);
            }
        }
        out
    }
}

impl Shell {
    pub(crate) fn render_assets(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let started = Instant::now();
        let panel = self.assets_panel(window, cx);
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        let c = &mut self.assets.counters;
        c.draws += 1;
        c.draw_ms_sum += ms;
        c.draw_ms_max = c.draw_ms_max.max(ms);
        panel
    }

    fn assets_panel(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        self.assets.refresh_rows();
        self.assets.clamp_scroll();
        let toolbar = self.assets_toolbar(cx);
        let chips = self.assets_chips(cx);
        let tree = self.assets_tree(cx);
        let in_source = self.assets.prefs.folder.starts_with("source:");
        #[cfg(feature = "bus")]
        let content = if in_source { self.assets_source_content(cx) } else if self.assets.prefs.list { self.assets_list(cx) } else { self.assets_grid(cx) };
        #[cfg(not(feature = "bus"))]
        let content = if self.assets.prefs.list { self.assets_list(cx) } else { self.assets_grid(cx) };
        let _ = in_source;
        // the mounted sources sit under the folder tree
        #[cfg(feature = "bus")]
        let sources = self.sources_block(cx);
        #[cfg(not(feature = "bus"))]
        let sources: Option<AnyElement> = None;
        let tree = div().flex_none().w(px(TREE_WIDTH)).h_full().flex().flex_col().bg(rgb(PANEL)).child(div().flex_1().min_h_0().child(tree)).children(sources).into_any_element();
        let prompt = self.assets_prompt();
        let details = (self.assets.prefs.details && !self.assets.selected.is_empty()).then(|| self.assets_details(cx));
        div()
            .id("assets-panel")
            .size_full()
            .flex()
            .flex_col()
            .text_xs()
            .bg(rgb(BG))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, _, cx| {
                    this.assets.focused = true;
                    cx.notify();
                }),
            )
            .on_mouse_down_out(cx.listener(|this, _: &MouseDownEvent, _, _| {
                if this.assets.input.is_none() && this.assets.menu.is_none() && this.assets.confirm.is_none() {
                    this.assets.focused = false;
                }
            }))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                // files dragged in from Finder: copied into the folder shown
                let paths = paths.paths().to_vec();
                if let Err(why) = this.asset_import(&paths, None) {
                    this.log("assets", "error", why);
                }
                cx.notify();
            }))
            .child(toolbar)
            .child(chips)
            .children(prompt)
            .child(div().flex_1().min_h_0().flex().flex_row().child(tree).child(div().flex_none().w(px(1.)).h_full().bg(rgb(LINE))).child(content).children(details))
            .into_any_element()
    }

    fn assets_toolbar(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let a = &self.assets;
        let nav = |id: &'static str, label: &'static str, enabled: bool| small_button(id, label, false, enabled);
        let mut crumbs = div().flex().items_center().gap_1().min_w_0().overflow_hidden();
        let searching = !a.query.trim().is_empty();
        let project = a.root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let mut parts: Vec<(String, String)> = vec![(project, String::new())];
        let mut walked = String::new();
        let (file_part, sub_part) = a.prefs.folder.split_once('#').map(|(f, s)| (f, Some(s))).unwrap_or((a.prefs.folder.as_str(), None));
        for part in file_part.split('/').filter(|p| !p.is_empty()) {
            walked = if walked.is_empty() { part.to_string() } else { format!("{walked}/{part}") };
            parts.push((part.to_string(), walked.clone()));
        }
        if let Some(sub) = sub_part {
            parts.push((sub.to_string(), a.prefs.folder.clone()));
        }
        let last = parts.len() - 1;
        for (i, (label, rel)) in parts.into_iter().enumerate() {
            if i > 0 {
                crumbs = crumbs.child(div().text_color(rgb(DIM)).child("/"));
            }
            crumbs = crumbs.child(
                div()
                    .id(("crumb", i))
                    .flex_none()
                    .px_1()
                    .rounded(px(3.))
                    .cursor_pointer()
                    .when(i == last && !searching, |d| d.font_weight(gpui::FontWeight::BOLD))
                    .when(i != last || searching, |d| d.text_color(rgb(DIM)))
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(text(label))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.assets.go(&rel);
                        cx.notify();
                    })),
            );
        }
        if searching {
            crumbs = crumbs.child(div().ml_2().text_color(rgb(WARN)).child("search: the whole project"));
        } else if matches!(a.special, Special::Recent | Special::Favourites) {
            crumbs = crumbs.child(div().ml_2().text_color(rgb(WARN)).child("the whole project"));
        } else if a.recursive() {
            crumbs = crumbs.child(div().ml_2().text_color(rgb(WARN)).child("filtered: everything under it"));
        }
        let typing = matches!(a.input, Some(super::Input { kind: InputKind::Search, .. }));
        let shown = match &a.input {
            Some(input) if typing => {
                let mut chars: Vec<char> = input.text.chars().collect();
                chars.insert(input.cursor.min(chars.len()), '\u{258f}');
                chars.into_iter().collect::<String>()
            }
            _ if searching => a.query.clone(),
            _ => "Search the project   type:model  ext:png  unused".to_string(),
        };
        let search = div()
            .id("assets-search")
            .flex_none()
            .w(px(250.))
            .h(px(22.))
            .px_2()
            .flex()
            .items_center()
            .rounded(px(4.))
            .bg(rgb(PANEL))
            .border_1()
            .border_color(rgb(if typing { ACCENT } else { LINE }))
            .overflow_hidden()
            .whitespace_nowrap()
            .when(!typing && !searching, |d| d.text_color(rgb(DIM)))
            .cursor_text()
            .child(text(shown))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, _, cx| {
                    this.assets_script("assets", "focus-search");
                    cx.notify();
                }),
            );
        let slider_rect = a.slider.clone();
        let share = ((a.prefs.tile - 48.0) / (220.0 - 48.0)).clamp(0.0, 1.0);
        let slider = div()
            .id("assets-size")
            .flex_none()
            .relative()
            .w(px(84.))
            .h(px(22.))
            .flex()
            .items_center()
            .cursor_pointer()
            .child(capture(&slider_rect))
            .child(div().w_full().h(px(4.)).rounded_full().bg(rgb(RAISED)).child(div().h_full().rounded_full().bg(rgb(ACCENT)).w(gpui::relative(share))))
            .child(div().absolute().left(px(share * 74.0)).top(px(6.)).size(px(10.)).rounded_full().bg(rgb(TEXT)))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.assets.sliding = true;
                    this.assets_slide(event.position);
                    cx.notify();
                }),
            );
        let sort = a.prefs.sort.clone();
        // size, modified and used start with the largest / newest
        let down = a.prefs.descending != matches!(sort.as_str(), "size" | "modified" | "used");
        let arrow = if down { "\u{2193}" } else { "\u{2191}" };
        let status = a.status.as_ref().map(|(line, error, _)| div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().text_color(rgb(if *error { BAD } else { GOOD })).child(text(line.clone())));
        div()
            .flex_none()
            .h(px(30.))
            .px_2()
            .flex()
            .items_center()
            .gap_1()
            .bg(rgb(PANEL))
            .border_b_1()
            .border_color(rgb(LINE))
            .child(nav("assets-back", "\u{2190}", a.can_back()).on_click(cx.listener(|this, _, _, cx| {
                this.assets.back();
                cx.notify();
            })))
            .child(nav("assets-forward", "\u{2192}", a.can_forward()).on_click(cx.listener(|this, _, _, cx| {
                this.assets.forward();
                cx.notify();
            })))
            .child(nav("assets-up", "\u{2191}", !a.prefs.folder.is_empty()).on_click(cx.listener(|this, _, _, cx| {
                this.assets.up();
                cx.notify();
            })))
            .child(crumbs)
            .children(status)
            .when(a.status.is_none(), |d| d.child(div().flex_1()))
            .child(search)
            .child(small_button("assets-grid", "Grid", !a.prefs.list, true).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("assets.mode grid");
                cx.notify();
            })))
            .child(small_button("assets-list", "List", a.prefs.list, true).on_click(cx.listener(|this, _, _, cx| {
                this.run_command("assets.mode list");
                cx.notify();
            })))
            .child(slider)
            .child(small_button("assets-sort", format!("Sort: {sort} {arrow}"), false, true).on_click(cx.listener(|this, event: &gpui::ClickEvent, _, cx| {
                // a click goes to the next key; with Shift it turns the order around
                let prefs = &mut this.assets.prefs;
                if event.modifiers().shift {
                    prefs.descending = !prefs.descending;
                } else {
                    let keys = ["name", "type", "modified", "size", "used"];
                    let at = keys.iter().position(|k| *k == prefs.sort).unwrap_or(0);
                    prefs.sort = keys[(at + 1) % keys.len()].to_string();
                }
                this.assets.touch_prefs();
                cx.notify();
            })))
            .child(small_button("assets-hidden", "Hidden", a.prefs.show_hidden, true).on_click(cx.listener(|this, _, _, cx| {
                let on = !this.assets.prefs.show_hidden;
                this.run_command(if on { "assets.hidden on" } else { "assets.hidden off" });
                cx.notify();
            })))
            .child(small_button("assets-details", "Details", a.prefs.details, true).on_click(cx.listener(|this, _, _, cx| {
                this.assets.prefs.details = !this.assets.prefs.details;
                this.assets.touch_prefs();
                cx.notify();
            })))
            .into_any_element()
    }

    /// The size slider follows the pointer.
    pub(crate) fn assets_slide(&mut self, at: gpui::Point<Pixels>) {
        let b = self.assets.slider.get();
        let share = (f32::from(at.x - b.origin.x) / f32::from(b.size.width).max(1.0)).clamp(0.0, 1.0);
        self.assets.prefs.tile = (48.0 + share * (220.0 - 48.0)).round();
        self.assets.touch_prefs();
    }

    fn assets_chips(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let a = &self.assets;
        let mut row = div().flex_none().h(px(28.)).px_2().flex().items_center().gap_1().border_b_1().border_color(rgb(LINE)).overflow_hidden();
        for (i, (name, _)) in CHIPS.iter().enumerate() {
            let on = a.prefs.chips.iter().any(|c| c == name);
            row = row.child(small_button(("chip", i), *name, on, true).on_click(cx.listener(move |this, _, _, cx| {
                let _ = this.asset_filter(name);
                cx.notify();
            })));
        }
        row = row.child(div().w(px(1.)).h(px(16.)).mx_1().bg(rgb(LINE)));
        let changed = a.changed.len();
        let specials: [(&'static str, String, Special); 3] = [
            ("unused", "Unused".to_string(), Special::Unused),
            ("recent", if changed > 0 { format!("Recent  {changed} changed") } else { format!("Recent  {} min", a.prefs.recent_minutes) }, Special::Recent),
            ("favourites", "\u{2605} Favourites".to_string(), Special::Favourites),
        ];
        for (i, (word, label, special)) in specials.into_iter().enumerate() {
            let mut button = small_button(("special", i), label, a.special == special, true);
            if word == "recent" && changed > 0 && a.special != Special::Recent {
                button = button.border_1().border_color(rgb(ACCENT));
            }
            row = row.child(button.on_click(cx.listener(move |this, _, _, cx| {
                let _ = this.asset_filter(word);
                cx.notify();
            })));
        }
        let pending = a.thumbs.pending();
        let counts = format!("{} shown   {} files{}{}", a.rows.len(), a.index.files, if a.index.hidden_skipped > 0 && !a.prefs.show_hidden { format!("   {} hidden", a.index.hidden_skipped) } else { String::new() }, if pending > 0 { format!("   {pending} thumbnails to go") } else { String::new() });
        row.child(div().flex_1()).child(div().flex_none().text_color(rgb(DIM)).child(text(counts))).into_any_element()
    }

    /// The line a name is typed into: rename, new folder, new component, new scene.
    fn assets_prompt(&self) -> Option<AnyElement> {
        let input = self.assets.input.as_ref().filter(|i| i.kind != InputKind::Search)?;
        let label = match &input.kind {
            InputKind::Rename(rel) => format!("Rename {} to", name_of(sub_name(rel))),
            InputKind::NewFolder => format!("New folder in {}/", self.assets.target_folder()),
            InputKind::NewComponent(runs) => format!("New {} component (class name; the file goes to Code/)", runs.word()),
            InputKind::NewScene => format!("New scene file in {}/", self.assets.target_folder()),
            InputKind::Search => String::new(),
        };
        let mut chars: Vec<char> = input.text.chars().collect();
        chars.insert(input.cursor.min(chars.len()), '\u{258f}');
        Some(
            div()
                .flex_none()
                .h(px(28.))
                .px_2()
                .flex()
                .items_center()
                .gap_2()
                .bg(rgb(0x1c2a44))
                .border_b_1()
                .border_color(rgb(ACCENT))
                .child(text(label))
                .child(div().min_w(px(220.)).h(px(20.)).px_2().flex().items_center().rounded(px(3.)).bg(rgb(BG)).border_1().border_color(rgb(ACCENT)).child(text(chars.into_iter().collect::<String>())))
                .child(div().text_color(rgb(DIM)).child("Enter: do it    Esc: cancel"))
                .into_any_element(),
        )
    }

    fn assets_tree(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let rows = self.assets.tree_rows();
        let a = &self.assets;
        let favourites: Vec<String> = a.prefs.favourites.iter().filter(|f| a.index.get(f).is_some()).cloned().collect();
        let head = if favourites.is_empty() { 0 } else { favourites.len() + 1 };
        let total = (rows.len() + head) as f32 * TREE_ROW;
        let view = f32::from(a.tree.get().size.height);
        let scroll = a.tree_scroll.clamp(0.0, (total - view).max(0.0));
        let (first, last) = ((scroll / TREE_ROW) as usize, ((scroll + view.max(TREE_ROW)) / TREE_ROW) as usize + 1);
        let mut area = div()
            .id("assets-tree")
            .flex_none()
            .w(px(TREE_WIDTH))
            .h_full()
            .relative()
            .overflow_hidden()
            .bg(rgb(PANEL))
            .child(capture(&a.tree))
            .on_scroll_wheel(cx.listener(move |this, event: &ScrollWheelEvent, _, cx| {
                this.assets.tree_scroll = (this.assets.tree_scroll - f32::from(event.delta.pixel_delta(px(20.)).y)).clamp(0.0, (total - view).max(0.0));
                cx.notify();
            }));
        let row_at = |slot: usize| px(slot as f32 * TREE_ROW - scroll);
        for slot in first..last.min(rows.len() + head) {
            if slot < head {
                // the pinned things, above the tree
                if slot == 0 {
                    area = area.child(div().absolute().top(row_at(slot)).left_0().w_full().h(px(TREE_ROW)).px_2().flex().items_center().text_color(rgb(DIM)).child("\u{2605} FAVOURITES"));
                    continue;
                }
                let rel = favourites[slot - 1].clone();
                let Some(asset) = a.index.get(&rel) else { continue };
                let is_dir = matches!(asset.kind, Kind::Folder | Kind::Plugin);
                area = area.child(
                    div()
                        .id(("fav", slot))
                        .absolute()
                        .top(row_at(slot))
                        .left_0()
                        .w_full()
                        .h(px(TREE_ROW))
                        .pl(px(14.))
                        .flex()
                        .items_center()
                        .gap_1()
                        .cursor_pointer()
                        .hover(|d| d.bg(rgb(RAISED)))
                        .child(kind_icon(asset, 16.0))
                        .child(div().overflow_hidden().whitespace_nowrap().child(text(asset.name.clone())))
                        .on_click(cx.listener(move |this, _, _, cx| {
                            if is_dir {
                                this.assets.go(&rel);
                            } else {
                                this.asset_select_in_place(&rel);
                            }
                            cx.notify();
                        })),
                );
                continue;
            }
            let (depth, rel, name, kind, expandable, expanded) = rows[slot - head].clone();
            let current = a.prefs.folder == rel;
            let (go, toggle) = (rel.clone(), rel.clone());
            let color = match kind {
                Kind::Scene => 0x3fb950,
                Kind::Plugin => 0xe3b341,
                _ => 0xd4a72c,
            };
            let used = !rel.is_empty() && a.changed.keys().any(|c| c.strip_prefix(rel.as_str()).is_some_and(|r| r.starts_with('/')));
            area = area.child(
                div()
                    .id(("tree", slot))
                    .absolute()
                    .top(row_at(slot))
                    .left_0()
                    .w_full()
                    .h(px(TREE_ROW))
                    .pl(px(4.0 + depth as f32 * 12.0))
                    .flex()
                    .items_center()
                    .gap_1()
                    .cursor_pointer()
                    .when(current, |d| d.bg(rgb(0x1c2a44)))
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(
                        div()
                            .id(("tree-arrow", slot))
                            .flex_none()
                            .w(px(12.))
                            .text_color(rgb(DIM))
                            .child(if !expandable { "" } else if expanded { "\u{25be}" } else { "\u{25b8}" })
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                                    let list = &mut this.assets.prefs.expanded;
                                    match list.iter().position(|e| *e == toggle) {
                                        Some(at) => {
                                            list.remove(at);
                                        }
                                        None => list.push(toggle.clone()),
                                    }
                                    this.assets.touch_prefs();
                                    cx.stop_propagation();
                                    cx.notify();
                                }),
                            ),
                    )
                    .child(div().flex_none().w(px(11.)).h(px(if kind == Kind::Scene { 11. } else { 8. })).rounded(px(2.)).bg(rgb(color)))
                    .child(div().overflow_hidden().whitespace_nowrap().when(current, |d| d.font_weight(gpui::FontWeight::BOLD)).child(text(name)))
                    .when(used, |d| d.child(div().flex_none().size(px(6.)).rounded_full().bg(rgb(ACCENT))))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                            this.assets.special = Special::None;
                            this.assets.go(&go);
                            cx.notify();
                        }),
                    ),
            );
        }
        area.into_any_element()
    }

    /// The handlers every tile and list row has: select, open, context menu, start of a drag.
    fn asset_handlers(&self, element: Stateful<Div>, rel: &str, cx: &mut Context<Self>) -> Stateful<Div> {
        let (down, right) = (rel.to_string(), rel.to_string());
        element
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                    this.assets.focused = true;
                    this.assets.menu = None;
                    let selected = &mut this.assets.selected;
                    if event.modifiers.platform {
                        match selected.iter().position(|s| *s == down) {
                            Some(at) => {
                                selected.remove(at);
                            }
                            None => selected.push(down.clone()),
                        }
                    } else if event.modifiers.shift && !selected.is_empty() {
                        // from the last selected to this one, in the order shown
                        let index = &this.assets.index;
                        let position = |rel: &str| this.assets.rows.iter().position(|i| index.assets[*i as usize].rel == rel);
                        if let (Some(from), Some(to)) = (position(selected.last().unwrap()), position(&down)) {
                            let (lo, hi) = (from.min(to), from.max(to));
                            *selected = this.assets.rows[lo..=hi].iter().map(|i| index.assets[*i as usize].rel.clone()).collect();
                        }
                    } else if event.click_count >= 2 {
                        *selected = vec![down.clone()];
                        this.run_command("asset.open");
                    } else {
                        if !selected.contains(&down) {
                            *selected = vec![down.clone()];
                        }
                        this.asset_drag_begin(&down, event.position);
                    }
                    cx.stop_propagation();
                    cx.notify();
                }),
            )
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                    this.assets.focused = true;
                    if !this.assets.selected.contains(&right) {
                        this.assets.selected = vec![right.clone()];
                    }
                    this.assets.menu = Some(Menu { at: event.position, rel: Some(right.clone()) });
                    cx.stop_propagation();
                    cx.notify();
                }),
            )
    }

    /// The content area's own handlers: the wheel, a click or a right click on the background.
    fn content_area(&self, id: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        div()
            .id(id)
            .flex_1()
            .min_w_0()
            .h_full()
            .relative()
            .overflow_hidden()
            .child(capture(&self.assets.content))
            .on_scroll_wheel(cx.listener(|this, event: &ScrollWheelEvent, _, cx| {
                this.assets.scroll -= f32::from(event.delta.pixel_delta(px(20.)).y);
                this.assets.clamp_scroll();
                cx.notify();
            }))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _: &MouseDownEvent, _, cx| {
                    this.assets.selected.clear();
                    this.assets.menu = None;
                    cx.notify();
                }),
            )
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    this.assets.focused = true;
                    this.assets.menu = Some(Menu { at: event.position, rel: None });
                    cx.notify();
                }),
            )
    }

    fn scroll_bar(&self) -> Option<Div> {
        let a = &self.assets;
        let view = f32::from(a.content.get().size.height);
        let total = a.content_height();
        (total > view + 1.0 && view > 20.0).then(|| {
            let h = (view * view / total).max(18.0);
            div().absolute().right(px(1.)).top(px(a.scroll / (total - view) * (view - h))).w(px(5.)).h(px(h)).rounded_full().bg(rgba(0xffffff38))
        })
    }

    fn empty_note(&self) -> Option<Div> {
        let a = &self.assets;
        if !a.rows.is_empty() {
            return None;
        }
        let line = if a.index.revision == 0 {
            "Reading the project folder..."
        } else if !a.query.trim().is_empty() {
            "Nothing in the project matches the search."
        } else if a.special == Special::Unused {
            "Nothing here is unused: everything is referenced by a scene, a component or project.json."
        } else if a.special == Special::Recent {
            "Nothing changed recently. Files that change on disk while the editor runs show up here."
        } else if a.recursive() {
            "Nothing under this folder matches the filters."
        } else {
            "This folder is empty. Right-click for new folders, components and scenes; drop files here to import them."
        };
        Some(div().absolute().inset_0().flex().items_center().justify_center().text_color(rgb(DIM)).child(line))
    }

    /// A border that fades for a few seconds after a file changed on disk.
    fn flash(&self, rel: &str) -> Option<(f32, &'static str)> {
        let (at, how) = self.assets.changed.get(rel)?;
        Some(((1.0 - at.elapsed().as_secs_f32() / 4.0).max(0.0), *how))
    }

    fn assets_grid(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let (cols, tile, row_h) = self.assets.grid();
        let view = f32::from(self.assets.content.get().size.height).max(row_h);
        let scroll = self.assets.scroll;
        let first_row = (scroll / row_h).floor() as usize;
        let last_row = ((scroll + view) / row_h).ceil() as usize + 1;
        let index = self.assets.index.clone();
        let recursive = self.assets.recursive();
        let picture = self.assets.prefs.tile;
        let mut area = self.content_area("assets-grid-area", cx);
        let (from, to) = ((first_row * cols).min(self.assets.rows.len()), (last_row * cols).min(self.assets.rows.len()));
        for slot in from..to {
            let asset = &index.assets[self.assets.rows[slot] as usize];
            let selected = self.assets.selected.contains(&asset.rel);
            let thumb = self.assets.thumb(asset);
            let flash = self.flash(&asset.rel);
            let uses = index.uses(&asset.rel);
            let (color, label) = kind_style(asset);
            let mut frame = div().relative().w(px(picture)).h(px(picture)).rounded(px(5.)).overflow_hidden().flex().items_center().justify_center();
            let pictured = thumb.is_some();
            frame = match thumb {
                Some(image) => frame.bg(rgb(0x20242b)).child(img(image).w(px(picture)).h(px(picture)).object_fit(ObjectFit::Contain)),
                None => frame.child(kind_icon(asset, picture)),
            };
            // corner marks: where a component runs, how many use it, pinned, changed this session
            if !matches!(asset.kind, Kind::Folder | Kind::Plugin) && picture >= 64.0 && !label.is_empty() && pictured {
                frame = frame.child(div().absolute().top(px(2.)).left(px(2.)).child(badge(&label, mix(color, 0x000000, 0.35))));
            }
            if uses > 0 && asset.kind != Kind::Folder {
                frame = frame.child(div().absolute().bottom(px(2.)).right(px(2.)).px_1().rounded(px(3.)).bg(rgba(0x000000b0)).text_size(px(9.5)).text_color(rgb(TEXT)).child(text(format!("\u{00d7}{uses}"))));
            }
            if self.assets.is_favourite(&asset.rel) {
                frame = frame.child(div().absolute().top(px(1.)).right(px(3.)).text_color(rgb(0xe3b341)).child("\u{2605}"));
            }
            if flash.is_some() {
                frame = frame.child(div().absolute().bottom(px(3.)).left(px(3.)).size(px(7.)).rounded_full().bg(rgb(ACCENT)));
            }
            let second = match asset.kind {
                Kind::Component if !asset.info.title.is_empty() => asset.info.title.clone(),
                Kind::Plugin => asset.info.title.clone(),
                Kind::Scene if !asset.info.title.is_empty() => format!("scene {}{}", asset.info.title, if asset.info.start { " (start)" } else { "" }),
                Kind::Mesh | Kind::Material if recursive => name_of(&asset.parent).to_string(),
                _ if recursive => asset.parent.clone(),
                _ => String::new(),
            };
            let x = 4.0 + (slot % cols) as f32 * tile;
            let y = 4.0 + (slot / cols) as f32 * row_h - scroll;
            let mut cell = div()
                .id(("tile", slot))
                .absolute()
                .left(px(x))
                .top(px(y))
                .w(px(tile - 4.0))
                .h(px(row_h - 4.0))
                .pt(px(3.))
                .flex()
                .flex_col()
                .items_center()
                .rounded(px(6.))
                .border_1()
                .border_color(rgba(0x00000000))
                .when(selected, |d| d.bg(rgb(0x1c2f52)).border_color(rgb(ACCENT)))
                .when(!selected, |d| d.hover(|d| d.bg(rgb(RAISED))))
                .child(frame)
                .child(div().w_full().px_1().text_center().overflow_hidden().whitespace_nowrap().text_ellipsis().child(text(asset.name.clone())))
                .child(div().w_full().px_1().text_center().overflow_hidden().whitespace_nowrap().text_ellipsis().text_size(px(10.)).text_color(rgb(DIM)).child(text(second)));
            if let Some((strength, how)) = flash.filter(|(s, _)| *s > 0.0) {
                let base = if how == "added" { 0x3fb950 } else { 0x2f6fed };
                cell = cell.border_color(rgba((base << 8) | (strength * 255.0) as u32)).bg(rgba((base << 8) | (strength * 70.0) as u32));
            }
            area = area.child(self.asset_handlers(cell, &asset.rel, cx));
        }
        area.children(self.empty_note()).children(self.scroll_bar()).into_any_element()
    }

    fn assets_list(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let row_h = Browser::LIST_ROW;
        let head = Browser::LIST_HEAD;
        let view = f32::from(self.assets.content.get().size.height).max(row_h);
        let scroll = self.assets.scroll;
        let first = (scroll / row_h).floor() as usize;
        let last = (((scroll + view) / row_h).ceil() as usize + 1).min(self.assets.rows.len());
        let index = self.assets.index.clone();
        let recursive = self.assets.recursive();
        let mut area = self.content_area("assets-list-area", cx);
        let columns: [(&str, &str, f32); 4] = [("type", "Type", 110.0), ("size", "Size", 74.0), ("modified", "Modified", 92.0), ("used", "Used by", 64.0)];
        for slot in first.min(last)..last {
            let asset = &index.assets[self.assets.rows[slot] as usize];
            let selected = self.assets.selected.contains(&asset.rel);
            let flash = self.flash(&asset.rel);
            let uses = index.uses(&asset.rel);
            let (color, _) = kind_style(asset);
            let kind_word = match (asset.kind, asset.info.runs) {
                (Kind::Component, Some(runs)) => format!("component  {}", runs.word()),
                (kind, _) if !asset.ext().is_empty() && !matches!(kind, Kind::Scene | Kind::Component | Kind::Project) => format!("{}  .{}", kind.word(), asset.ext().to_lowercase()),
                (kind, _) => kind.word().to_string(),
            };
            let mut name = div().flex_1().min_w_0().flex().items_center().gap_2().child(kind_icon(asset, 18.0)).child(div().flex_none().max_w(gpui::relative(0.7)).overflow_hidden().whitespace_nowrap().text_ellipsis().child(text(asset.name.clone())));
            if let Some(runs) = asset.info.runs {
                name = name.child(badge(runs.word(), runs.color()));
            }
            if self.assets.is_favourite(&asset.rel) {
                name = name.child(div().text_color(rgb(0xe3b341)).child("\u{2605}"));
            }
            if let Some((_, how)) = flash {
                name = name.child(badge(how, if how == "added" { 0x238636 } else { ACCENT }));
            }
            if recursive || asset.sub {
                name = name.child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().text_ellipsis().text_color(rgb(DIM)).child(text(asset.parent.clone())));
            }
            let mut row = div()
                .id(("row", slot))
                .absolute()
                .left_0()
                .top(px(head + slot as f32 * row_h - scroll))
                .w_full()
                .h(px(row_h))
                .px_2()
                .flex()
                .items_center()
                .when(slot % 2 == 1 && !selected, |d| d.bg(rgb(0x171a1f)))
                .when(selected, |d| d.bg(rgb(0x1c2f52)))
                .when(!selected, |d| d.hover(|d| d.bg(rgb(RAISED))))
                .child(name)
                .child(div().flex_none().w(px(columns[0].2)).text_color(rgb(mix(color, TEXT, 0.35))).child(text(kind_word)))
                .child(div().flex_none().w(px(columns[1].2)).text_color(rgb(DIM)).child(text(if asset.sub { String::new() } else { size_text(asset.size) })))
                .child(div().flex_none().w(px(columns[2].2)).text_color(rgb(DIM)).child(text(ago_text(asset.modified))))
                .child(div().flex_none().w(px(columns[3].2)).when(uses == 0, |d| d.text_color(rgb(DIM))).child(text(if uses == 0 { "\u{2013}".to_string() } else { uses.to_string() })));
            if let Some((strength, how)) = flash.filter(|(s, _)| *s > 0.0) {
                let base = if how == "added" { 0x3fb950 } else { 0x2f6fed };
                row = row.bg(rgba((base << 8) | (strength * 90.0) as u32));
            }
            area = area.child(self.asset_handlers(row, &asset.rel, cx));
        }
        // the header stays on top of the rows that scroll under it
        let sort = self.assets.prefs.sort.clone();
        let arrow = if self.assets.prefs.descending != matches!(sort.as_str(), "size" | "modified" | "used") { " \u{2193}" } else { " \u{2191}" };
        let heading = |key: &'static str, label: &'static str, width: Option<f32>, cx: &mut Context<Self>| {
            let on = sort == key;
            div()
                .id(("list-head", key.len() * 31 + key.as_bytes()[0] as usize))
                .when_some(width, |d, w| d.flex_none().w(px(w)))
                .when(width.is_none(), |d| d.flex_1())
                .cursor_pointer()
                .when(on, |d| d.text_color(rgb(TEXT)))
                .child(text(format!("{label}{}", if on { arrow } else { "" })))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                        let prefs = &mut this.assets.prefs;
                        if prefs.sort == key {
                            prefs.descending = !prefs.descending;
                        } else {
                            prefs.sort = key.to_string();
                            prefs.descending = false;
                        }
                        this.assets.touch_prefs();
                        cx.stop_propagation();
                        cx.notify();
                    }),
                )
        };
        let mut header = div().absolute().top_0().left_0().w_full().h(px(head)).px_2().flex().items_center().bg(rgb(PANEL)).border_b_1().border_color(rgb(LINE)).text_color(rgb(DIM)).child(heading("name", "Name", None, cx));
        for (key, label, width) in columns {
            header = header.child(heading(key, label, Some(width), cx));
        }
        area.child(header).children(self.empty_note()).children(self.scroll_bar()).into_any_element()
    }

    // ------------------------------------------------------------------------------------------ details

    fn assets_details(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let index = self.assets.index.clone();
        let rel = self.assets.selected[0].clone();
        #[cfg(feature = "bus")]
        if rel.starts_with("source:") {
            return self.source_details(&rel, cx);
        }
        let wide = self.assets.preview.as_ref().is_some_and(|(shown, _, _)| *shown == rel);
        let pane = div().id("assets-details").flex_none().w(px(if wide { DETAILS_WIDTH + 220.0 } else { DETAILS_WIDTH })).h_full().overflow_y_scroll().border_l_1().border_color(rgb(LINE)).bg(rgb(PANEL)).p_2().flex().flex_col().gap_1();
        let Some(asset) = index.get(&rel).cloned() else { return pane.into_any_element() };
        let many = self.assets.selected.len();
        let (color, _) = kind_style(&asset);
        let line = |label: &str, value: String| div().flex().gap_2().child(div().flex_none().w(px(72.)).text_color(rgb(DIM)).child(text(label))).child(div().flex_1().min_w_0().child(text(value)));
        let section = |title: String| div().mt_2().pb_1().border_b_1().border_color(rgb(LINE)).text_color(rgb(DIM)).child(text(title));

        // ---- the picture
        // a text file shows its source instead of a big icon
        let big = if wide { 44.0f32 } else { 150.0f32 };
        let is_model = asset.kind == Kind::Model && matches!(asset.ext().to_ascii_lowercase().as_str(), "glb" | "gltf" | "obj");
        let model_file = match asset.kind {
            Kind::Mesh if !asset.info.file.is_empty() => index.get(&asset.info.file).cloned(),
            _ if is_model => Some(asset.clone()),
            _ => None,
        };
        let picture: Option<Arc<RenderImage>> = if let Some(file) = &model_file {
            // the turntable: the next angle is asked for when the last one has arrived, a few times a second at most
            let key = format!("turn:{}", file.rel);
            if self.assets.turning && self.assets.thumbs.is_ready(&key) && self.assets.turn_shown.is_none_or(|shown| shown == self.assets.turn) {
                self.assets.turn += 0.105;
            }
            self.assets.turn_shown = Some(self.assets.turn);
            let yaw = self.assets.turn;
            let stamp = (file.modified + yaw as f64, file.size);
            let path = self.assets.abs(&file.rel);
            self.assets.thumbs.get(&key, stamp, || Job { key: key.clone(), path, what: What::Turn(yaw), stamp, size: 320 }).or_else(|| self.assets.thumb(file))
        } else {
            self.assets.thumb(&asset)
        };
        let mut frame = div().id("assets-preview").flex_none().w(px(big)).h(px(if asset.kind == Kind::Sound && picture.is_some() { big * 0.5 } else { big })).rounded(px(6.)).bg(rgb(0x15181d)).border_1().border_color(rgb(LINE)).flex().items_center().justify_center().overflow_hidden();
        frame = match picture {
            Some(image) => frame.child(img(image).w_full().h_full().object_fit(ObjectFit::Contain)),
            None => frame.child(kind_icon(&asset, big * 0.7)),
        };
        if asset.kind == Kind::Texture {
            let zoom = asset.rel.clone();
            frame = frame.cursor_pointer().on_click(cx.listener(move |this, _, _, cx| {
                this.assets.zoom = Some(zoom.clone());
                cx.notify();
            }));
        } else if model_file.is_some() {
            frame = frame.cursor_pointer().on_click(cx.listener(|this, _, _, cx| {
                this.assets.turning = !this.assets.turning;
                cx.notify();
            }));
        }
        // the picture on the left, what it is beside it
        let mut pane = pane;
        let mut side = div().flex_1().min_w_0().flex().flex_col().gap_1();

        // ---- what it is
        let mut title = div().flex().items_center().gap_2().child(div().min_w_0().overflow_hidden().whitespace_nowrap().text_ellipsis().text_sm().font_weight(gpui::FontWeight::BOLD).child(text(asset.name.clone()))).child(badge(asset.kind.word(), mix(color, 0x000000, 0.3)));
        if let Some(runs) = asset.info.runs {
            title = title.child(badge(runs.word(), runs.color()));
        }
        side = side.child(title);
        if many > 1 {
            side = side.child(div().text_color(rgb(WARN)).child(text(format!("{many} selected: showing the first"))));
        }
        side = side.child(div().child(text(asset.rel.clone())));
        side = side.child(div().text_color(rgb(DIM)).child(text(if asset.sub { format!("modified {}", ago_text(asset.modified)) } else { format!("{}   modified {}", size_text(asset.size), ago_text(asset.modified)) })));
        if model_file.is_some() {
            side = side.child(div().text_color(rgb(DIM)).child(if self.assets.turning { "turning: the editor's own software picture (click it to stop)" } else { "stopped (click the picture to turn it)" }));
        } else if asset.kind == Kind::Texture {
            side = side.child(div().text_color(rgb(DIM)).child("click the picture or press Space: full size"));
        }
        if let Some(why) = self.assets.thumbs.failure(&asset.rel).filter(|w| !w.is_empty()) {
            side = side.child(div().text_color(rgb(WARN)).child(text(format!("no picture: {why}"))));
        }
        pane = pane.child(div().flex().gap_2().child(frame).child(side));
        // ---- the source, read-only: what the agent wrote, without leaving the editor
        if let Some(lines) = self.assets.preview.as_ref().filter(|(rel, stamp, _)| *rel == asset.rel && *stamp == (asset.modified, asset.size)).map(|(_, _, lines)| lines.clone()) {
            let open = asset.rel.clone();
            pane = pane.child(
                div().mt_2().pb_1().border_b_1().border_color(rgb(LINE)).flex().items_center().gap_2().child(div().flex_1().text_color(rgb(DIM)).child(text(format!("SOURCE ({} lines shown, read-only)", lines.len())))).child(small_button("assets-open-editor", "Open in editor", false, true).on_click(cx.listener(move |this, _, _, cx| {
                    this.run_command(&format!("asset.open-in-editor \"{open}\""));
                    cx.notify();
                }))),
            );
            let digits = lines.len().to_string().len().max(2);
            let room = (f32::from(self.assets.content.get().size.height) - 118.0).max(110.0);
            let mut code = div().id("assets-source").flex_none().w_full().max_h(px(room)).py_1().rounded(px(4.)).bg(rgb(0x101216)).overflow_y_scroll().flex().flex_col().font_family("Menlo").text_size(px(10.5)).line_height(px(15.));
            for (n, line) in lines.iter().enumerate() {
                let highlights: Vec<(std::ops::Range<usize>, gpui::HighlightStyle)> = line.spans.iter().map(|(range, color)| (range.clone(), gpui::HighlightStyle { color: Some(rgb(*color).into()), ..Default::default() })).collect();
                code = code.child(
                    div()
                        .flex()
                        .whitespace_nowrap()
                        .child(div().flex_none().w(px(8.0 + digits as f32 * 6.5)).pr_2().text_right().text_color(rgb(0x4b5563)).child(text((n + 1).to_string())))
                        .child(div().flex_1().min_w_0().overflow_hidden().text_color(rgb(0xd4d4d4)).child(gpui::StyledText::new(text(line.text.clone())).with_highlights(highlights))),
                );
            }
            pane = pane.child(code);
        }

        if let Some((at, how)) = self.assets.changed.get(&asset.rel) {
            pane = pane.child(line("Changed", format!("{how} on disk {:.0} s ago, while the editor ran", at.elapsed().as_secs_f32())));
        }
        // lazily read from the file's header
        if !asset.sub && !matches!(asset.kind, Kind::Folder | Kind::Plugin) {
            let path = self.assets.abs(&asset.rel);
            if let Some(d) = self.assets.thumbs.details(&asset.rel, &path, (asset.modified, asset.size)).cloned() {
                if let Some((w, h)) = d.dimensions {
                    pane = pane.child(line("Dimensions", format!("{w} \u{00d7} {h}")));
                }
                if let Some(m) = &d.model {
                    pane = pane.child(line("Geometry", format!("{} vertices, {} triangles", m.vertices, m.triangles)));
                    pane = pane.child(line("Contents", format!("{} mesh{}, {} material{}, {} texture{}, {} node{}{}", m.meshes, if m.meshes == 1 { "" } else { "es" }, m.materials, if m.materials == 1 { "" } else { "s" }, m.textures, if m.textures == 1 { "" } else { "s" }, m.nodes, if m.nodes == 1 { "" } else { "s" }, if m.animations + m.skins > 0 { format!(", {} animations, {} skins", m.animations, m.skins) } else { String::new() })));
                }
                if let Some(s) = &d.sound {
                    pane = pane.child(line("Duration", format!("{:.2} s", s.seconds)));
                    pane = pane.child(line("Format", format!("{} Hz, {} channel{}, {} bit", s.rate, s.channels, if s.channels == 1 { "" } else { "s" }, s.bits)));
                }
                if let Some(lines) = d.lines {
                    pane = pane.child(line("Lines", lines.to_string()));
                }
                // the coloured source, made once per version of the file
                let stamp = (asset.modified, asset.size);
                if let Some(source) = d.text.as_ref().filter(|_| !self.assets.preview.as_ref().is_some_and(|(rel, at, _)| *rel == asset.rel && *at == stamp)) {
                    let lines = super::code::highlight(source, super::code::Language::of(&asset.name), 400);
                    self.assets.preview = Some((asset.rel.clone(), stamp, Arc::new(lines)));
                }
                if !d.error.is_empty() {
                    pane = pane.child(line("Header", d.error.clone()));
                }
            }
        }
        let i = &asset.info;
        match asset.kind {
            Kind::Scene => {
                if !i.title.is_empty() {
                    pane = pane.child(line("Scene", format!("{}{}", i.title, if i.start { " (the game starts here)" } else { "" })));
                }
                let open = self.open_scene_rel().as_deref() == Some(asset.rel.as_str());
                pane = pane.child(line("Holds", format!("{} entities, {} meshes, {} materials", i.counts[0], i.counts[1], i.counts[2])));
                pane = pane.child(line("State", if open { "open in the editor".to_string() } else { "not open (double click loads it)".to_string() }));
                let show = asset.rel.clone();
                pane = pane.child(small_button("assets-show-subs", "Show its materials and meshes", false, true).on_click(cx.listener(move |this, _, _, cx| {
                    this.assets.go(&show);
                    cx.notify();
                })));
            }
            Kind::Material => {
                let srgb = |c: f32| (c.clamp(0.0, 1.0).powf(1.0 / 2.2) * 255.0) as u32;
                let swatch = (srgb(i.color[0]) << 16) | (srgb(i.color[1]) << 8) | srgb(i.color[2]);
                pane = pane.child(div().flex().gap_2().items_center().child(div().flex_none().w(px(72.)).text_color(rgb(DIM)).child("Colour")).child(div().size(px(14.)).rounded(px(3.)).border_1().border_color(rgb(LINE)).bg(rgb(swatch))).child(text(format!("{:.2} {:.2} {:.2}  a {:.2}", i.color[0], i.color[1], i.color[2], i.color[3]))));
                pane = pane.child(line("Roughness", format!("{:.2}", i.roughness))).child(line("Metallic", format!("{:.2}", i.metallic)));
                if i.emissive.iter().any(|e| *e > 0.0) {
                    pane = pane.child(line("Emissive", format!("{:.2} {:.2} {:.2}", i.emissive[0], i.emissive[1], i.emissive[2])));
                }
                if !i.file.is_empty() {
                    pane = pane.child(line("Texture", i.file.clone()));
                }
                pane = pane.child(line("Lives in", asset.parent.clone()));
            }
            Kind::Mesh => {
                pane = pane.child(line("Source", if i.file.is_empty() { i.note.clone() } else { format!("{} {}", i.file, i.note) }));
                pane = pane.child(line("Lives in", asset.parent.clone()));
            }
            Kind::Plugin => {
                pane = pane.child(line("Plugin", format!("{} {}", i.title, i.note))).child(line("Language", i.eco.clone()));
                pane = pane.child(line("Views", if i.views.is_empty() { "none".into() } else { i.views.join(", ") }));
                pane = pane.child(line("Services", if i.services.is_empty() { "none".into() } else { i.services.join(", ") }));
                pane = pane.child(line("Commands", if i.commands.is_empty() { "none".into() } else { i.commands.join(", ") }));
            }
            Kind::Component => {
                if i.title.is_empty() {
                    pane = pane.child(line("Class", "no component class in this file (helpers)".into()));
                } else {
                    pane = pane.child(line("Class", i.title.clone()));
                    pane = pane.child(line("Runs on", match i.runs {
                        Some(Runs::Gpu) => "the GPU (GpuComponent)".into(),
                        Some(Runs::Cpu) => "the CPU (CpuComponent)".into(),
                        Some(Runs::Mixed) => "both: CPU logic, GPU shading (MixedComponent)".into(),
                        None => "?".into(),
                    }));
                }
                if !i.note.is_empty() {
                    pane = pane.child(div().text_color(rgb(DIM)).child(text(i.note.clone())));
                }
                // its fields, from the runtime's schema
                let schema = self.state.schema();
                if let Some(ty) = schema.get(&i.title) {
                    let properties: Vec<_> = ty.properties().collect();
                    pane = pane.child(section(format!("PROPERTIES ({})", properties.len())));
                    for f in properties {
                        let range = f.range.map(|(lo, hi)| format!("  [{lo} .. {hi}]")).unwrap_or_default();
                        pane = pane.child(div().flex().gap_2().child(div().flex_none().w(px(96.)).overflow_hidden().whitespace_nowrap().child(text(f.name.clone()))).child(div().flex_1().min_w_0().text_color(rgb(DIM)).child(text(format!("{} = {}{range}", f.ty, f.default)))));
                    }
                    let states: Vec<_> = ty.states().collect();
                    if !states.is_empty() {
                        pane = pane.child(section(format!("STATE ({})", states.len())));
                        for f in states {
                            pane = pane.child(div().flex().gap_2().child(div().flex_none().w(px(96.)).overflow_hidden().whitespace_nowrap().child(text(f.name.clone()))).child(div().flex_1().text_color(rgb(DIM)).child(text(format!("{}{}", f.ty, if f.cpu { "  [Cpu]" } else { "" })))));
                        }
                    }
                } else if !i.title.is_empty() {
                    pane = pane.child(div().text_color(rgb(DIM)).child("(the runtime's schema has no fields for it yet: it may still be compiling)"));
                }
            }
            _ => {}
        }

        // ---- who uses it
        let users = index.users(&asset.rel);
        let open = self.open_scene_rel().unwrap_or_default();
        let title = if users.is_empty() {
            match asset.kind {
                Kind::Folder => "USED BY: see the items inside".to_string(),
                Kind::Project | Kind::Plugin => "USED BY: the editor".to_string(),
                _ => "USED BY: nothing (unused)".to_string(),
            }
        } else {
            let entities = users.iter().filter(|r| r.entity.is_some()).count();
            format!("USED BY ({}{})", users.len(), if entities > 0 { format!(": {entities} entities") } else { String::new() })
        };
        pane = pane.child(section(title));
        for (n, r) in users.iter().take(300).enumerate() {
            let Ref { from, scene, entity, via } = r.clone();
            let here = !scene.is_empty() && scene == open;
            let (what, hint) = match &entity {
                Some((id, name)) => (format!("{name}  #{id}"), if here { via.clone() } else { format!("{via}   in {scene}") }),
                None if from.contains('#') => (format!("{} {}", if from.contains("#mesh/") { "mesh" } else { "material" }, sub_name(&from)), format!("{via}   in {}", parent_of(&from))),
                None => (from.clone(), via.clone()),
            };
            pane = pane.child(
                div()
                    .id(("user", n))
                    .flex()
                    .gap_2()
                    .px_1()
                    .rounded(px(3.))
                    .cursor_pointer()
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(div().flex_none().size(px(7.)).mt(px(4.)).rounded_full().bg(rgb(if entity.is_some() { if here { GOOD } else { DIM } } else { 0x58a6ff })))
                    .child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().text_ellipsis().child(text(what)))
                    .child(div().flex_none().max_w(px(120.)).overflow_hidden().whitespace_nowrap().text_color(rgb(DIM)).child(text(hint)))
                    .on_click({
                        let user = r.clone();
                        cx.listener(move |this, _, _, cx| {
                            this.asset_user_open(&user);
                            cx.notify();
                        })
                    }),
            );
        }
        if users.len() > 300 {
            pane = pane.child(div().text_color(rgb(DIM)).child(text(format!("and {} more", users.len() - 300))));
        }
        pane.into_any_element()
    }

    // ------------------------------------------------------------------------------------------ over the window

    /// What floats over the whole window: the pointer layer of a drag or of the size slider, the context menu, the
    /// delete question, the image preview.
    pub(crate) fn render_asset_overlays(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let mut out = Vec::new();
        let window_size = window.viewport_size();
        if self.assets.drag.is_some() || self.assets.sliding {
            let mut layer = div()
                .absolute()
                .inset_0()
                .occlude()
                .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                    if this.assets.sliding {
                        this.assets_slide(event.position);
                    } else {
                        this.asset_drag_move(event.position);
                    }
                    cx.notify();
                }))
                .on_mouse_up(
                    MouseButton::Left,
                    cx.listener(|this, event: &MouseUpEvent, _, cx| {
                        if this.assets.sliding {
                            this.assets.sliding = false;
                        } else {
                            this.asset_drag_end(event.position);
                        }
                        cx.notify();
                    }),
                );
            if let Some(drag) = self.assets.drag.as_ref().filter(|d| d.active) {
                let target = self.asset_drop_target(&drag.rel, drag.pos);
                if let Some((_, rect)) = &target {
                    layer = layer.child(div().absolute().left(rect.origin.x).top(rect.origin.y).w(rect.size.width).h(rect.size.height).bg(rgba(0x2f6fed33)).border_2().border_color(rgb(ACCENT)).rounded_sm());
                }
                let action = target.map(|(action, _)| action).unwrap_or_else(|| "cannot be dropped here".to_string());
                let name = name_of(sub_name(&drag.rel)).to_string();
                let icon = self.assets.index.get(&drag.rel).map(|a| kind_icon(a, 22.0));
                layer = layer.child(
                    div().absolute().left(drag.pos.x + px(12.)).top(drag.pos.y + px(10.)).px_2().py_1().flex().items_center().gap_2().rounded_md().shadow_lg().bg(rgb(RAISED)).border_1().border_color(rgb(ACCENT)).text_xs().children(icon).child(div().flex().flex_col().child(text(name)).child(div().text_color(rgb(DIM)).child(text(action)))),
                );
            }
            out.push(layer.into_any_element());
        }
        if let Some(menu) = &self.assets.menu {
            let items = self.asset_menu_items(menu.rel.as_deref());
            let height = items.iter().map(|(label, _)| if label == "-" { 7.0 } else { 22.0 }).sum::<f32>() + 10.0;
            let (x, y) = (f32::from(menu.at.x).min(f32::from(window_size.width) - 250.0).max(0.0), f32::from(menu.at.y).min(f32::from(window_size.height) - height - 4.0).max(0.0));
            let mut list = div().absolute().left(px(x)).top(px(y)).w(px(240.)).py_1().flex().flex_col().rounded_md().shadow_xl().bg(rgb(PANEL)).border_1().border_color(rgb(LINE)).text_xs().occlude();
            for (n, (label, action)) in items.into_iter().enumerate() {
                if label == "-" {
                    list = list.child(div().my(px(3.)).h(px(1.)).bg(rgb(LINE)));
                    continue;
                }
                list = list.child(div().id(("asset-menu", n)).h(px(22.)).px_3().flex().items_center().cursor_pointer().hover(|d| d.bg(rgb(ACCENT))).child(text(label)).on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                        this.asset_menu_run(&action);
                        cx.stop_propagation();
                        cx.notify();
                    }),
                ));
            }
            // a click anywhere else closes it
            let backdrop = div()
                .absolute()
                .inset_0()
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, _: &MouseDownEvent, _, cx| {
                        this.assets.menu = None;
                        cx.notify();
                    }),
                )
                .on_mouse_down(
                    MouseButton::Right,
                    cx.listener(|this, _: &MouseDownEvent, _, cx| {
                        this.assets.menu = None;
                        cx.notify();
                    }),
                )
                .child(list);
            out.push(deferred(backdrop).with_priority(3).into_any_element());
        }
        if let Some(confirm) = &self.assets.confirm {
            let mut body = div().flex().flex_col().gap_1().text_xs();
            for line in &confirm.lines {
                body = body.child(div().text_color(rgb(DIM)).child(text(line.clone())));
            }
            let dialog = div()
                .occlude()
                .w(px(460.))
                .p_4()
                .flex()
                .flex_col()
                .gap_3()
                .rounded_lg()
                .shadow_xl()
                .bg(rgb(PANEL))
                .border_1()
                .border_color(rgb(LINE))
                .child(div().text_sm().font_weight(gpui::FontWeight::BOLD).child(text(confirm.title.clone())))
                .child(body)
                .child(
                    div()
                        .flex()
                        .justify_end()
                        .gap_2()
                        .text_xs()
                        .child(small_button("asset-confirm-no", "Cancel  (Esc)", false, true).on_click(cx.listener(|this, _, _, cx| {
                            this.asset_confirm(false);
                            cx.notify();
                        })))
                        .child(div().id("asset-confirm-yes").h(px(22.)).px_2().flex().items_center().rounded(px(4.)).bg(rgb(0xb62324)).cursor_pointer().child(text(format!("{}  (Enter)", confirm.yes))).on_click(cx.listener(|this, _, _, cx| {
                            this.asset_confirm(true);
                            cx.notify();
                        }))),
                );
            out.push(deferred(div().absolute().inset_0().occlude().bg(rgba(0x00000066)).flex().items_center().justify_center().child(dialog)).with_priority(4).into_any_element());
        }
        if let Some(rel) = self.assets.zoom.clone() {
            let path = self.assets.abs(&rel);
            let caption = match self.assets.index.get(&rel) {
                Some(a) => format!("{}    {}    click or Esc closes", a.rel, size_text(a.size)),
                None => rel.clone(),
            };
            let layer = div()
                .id("asset-zoom")
                .absolute()
                .inset_0()
                .occlude()
                .bg(rgba(0x000000d8))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap_2()
                .child(img(path).max_w(window_size.width * 0.9).max_h(window_size.height * 0.84).object_fit(ObjectFit::Contain))
                .child(div().text_xs().text_color(rgb(DIM)).child(text(caption)))
                .on_click(cx.listener(|this, _, _, cx| {
                    this.assets.zoom = None;
                    cx.notify();
                }));
            out.push(deferred(layer).with_priority(4).into_any_element());
        }
        out
    }

    /// A key from the window's keyboard handler.
    pub(crate) fn assets_keystroke(&mut self, stroke: &gpui::Keystroke) -> bool {
        self.assets_key_down(&Key { key: stroke.key.as_str(), typed: stroke.key_char.as_deref(), cmd: stroke.modifiers.platform, shift: stroke.modifiers.shift })
    }
}
