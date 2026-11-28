//! Mounted asset sources in the browser: the sources a project lists in `agpu.json` appear beside its folders, their
//! items in the same grid with pictures and an "imported" mark, and an item dragged onto the Scene is imported and
//! placed. The registry, the import pipeline and `assets.lock` are `crates/agpu-assets` (teammate **sources**); this
//! file only asks (non-blocking requests) and draws what comes back through `Sources::poll`, once a frame.
//!
//! A source folder is the browser folder `source:<id>` or `source:<id>/<path>`; a source item is selected as
//! `source:<id>#<item id>`.
use super::index::{Asset, Info, Kind};
use super::thumbs::{Job, THUMB, What};
use super::{InputKind, size_text};
use crate::shell::{ACCENT, BAD, DIM, GOOD, LINE, PANEL, RAISED, Shell, TEXT, WARN};
use agpu_assets::contract::Folder;
use agpu_assets::registry::MountInfo;
use agpu_assets::{Config, Item, SourceEvent, Sources};
use gpui::{AnyElement, Context, MouseButton, MouseDownEvent, ObjectFit, SharedString, StyledImage, div, img, prelude::*, px, rgb};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// The page of a source that is on screen.
#[derive(Default)]
pub struct Shown {
    pub source: String,
    pub path: String,
    pub query: String,
    pub folders: Vec<Folder>,
    pub items: Vec<Item>,
    pub next: Option<String>,
    pub cached: bool,
    pub loading: bool,
    pub error: String,
}

pub struct SourceView {
    pub handle: Sources,
    pub mounts: Vec<MountInfo>,
    pub shown: Shown,
    /// The request whose answer `shown` waits for.
    asked: u64,
    /// `source#item` -> the picture's file (`None`: it has none), once asked.
    pictures: HashMap<String, Option<PathBuf>>,
    pub busy: Option<String>,
    /// Imports that end in a placement: request -> where.
    place: HashMap<u64, [f32; 3]>,
    /// Imported files waiting for the index to see them, then placed.
    pending_place: Vec<(String, [f32; 3], Instant)>,
    refreshed: Instant,
    started: Instant,
    pub imports: u32,
    /// The item grid's scroll position and size (only the rows on screen are built).
    pub scroll: gpui::ScrollHandle,
}

/// `source:<id>/<path>` -> (id, path); `source:<id>#<item>` -> (id, item) through [`source_item`].
pub fn source_folder(folder: &str) -> Option<(&str, &str)> {
    let rest = folder.strip_prefix("source:")?;
    if rest.contains('#') {
        return None;
    }
    Some(rest.split_once('/').unwrap_or((rest, "")))
}

pub fn source_item(rel: &str) -> Option<(&str, &str)> {
    rel.strip_prefix("source:")?.split_once('#')
}

fn text(s: impl Into<String>) -> SharedString {
    SharedString::from(s.into())
}

/// A source item as the browser's icons understand it.
fn as_asset(item: &Item) -> Asset {
    let kind = Kind::from_word(&item.kind).unwrap_or(Kind::Other);
    let name = if item.name.is_empty() { item.id.clone() } else { item.name.clone() };
    let shown = if item.format.is_empty() || name.to_lowercase().ends_with(&format!(".{}", item.format.to_lowercase())) { name } else { format!("{name}.{}", item.format) };
    Asset { rel: String::new(), name: shown, parent: String::new(), kind, size: item.size.unwrap_or(0), modified: 0.0, hidden: false, sub: false, info: Info::default() }
}

impl SourceView {
    pub fn new(project: &std::path::Path, hub: std::sync::Arc<agpu_bus::Hub>) -> SourceView {
        let handle = Sources::start(Config::new(project), hub);
        handle.refresh();
        SourceView { handle, mounts: Vec::new(), shown: Shown::default(), asked: 0, pictures: HashMap::new(), busy: None, place: HashMap::new(), pending_place: Vec::new(), refreshed: Instant::now(), started: Instant::now(), imports: 0, scroll: gpui::ScrollHandle::new() }
    }

    fn browse(&mut self, source: &str, path: &str, query: &str) {
        self.shown = Shown { source: source.to_string(), path: path.to_string(), query: query.to_string(), loading: true, ..Default::default() };
        self.asked = self.handle.browse(source, path, (!query.is_empty()).then_some(query), None);
    }
}

impl Shell {
    /// Once in `Shell::new`, when the project has a bus: the registry over its hub.
    pub(crate) fn attach_sources(&mut self) {
        if let Some(hub) = self.extensions.hub() {
            self.assets.sources = Some(SourceView::new(&self.assets.root.clone(), hub));
        }
    }

    /// Once a frame: what the registry's workers finished.
    pub(crate) fn sources_tick(&mut self) {
        let folder = self.assets.prefs.folder.clone();
        let query = self.assets.query.trim().to_string();
        let Some(view) = &mut self.assets.sources else { return };
        // the hosts start after the editor: ask again until every mount has an answer, then now and then
        let unsettled = view.mounts.iter().any(|m| m.state != "ok") || (view.mounts.is_empty() && view.started.elapsed() < Duration::from_secs(20));
        if view.refreshed.elapsed() > Duration::from_secs(if unsettled { 2 } else { 30 }) {
            view.refreshed = Instant::now();
            view.handle.refresh();
        }
        if let Some((source, path)) = source_folder(&folder) {
            let s = &view.shown;
            if s.source != source || s.path != path || s.query != query {
                view.browse(source, path, &query);
            }
        }
        let events = view.handle.poll();
        let mut notes: Vec<(String, bool)> = Vec::new();
        let mut rescan = false;
        for event in events {
            let Some(view) = &mut self.assets.sources else { break };
            match event {
                SourceEvent::Sources { sources, .. } => view.mounts = sources,
                SourceEvent::Listing { request, listing, .. } => {
                    if request == view.asked {
                        let s = &mut view.shown;
                        s.loading = false;
                        s.cached = listing.cached;
                        s.next = listing.next;
                        s.folders.extend(listing.folders);
                        s.items.extend(listing.items);
                    }
                }
                SourceEvent::Thumbnail { source, item, path, .. } => {
                    view.pictures.insert(format!("{source}#{item}"), path);
                }
                SourceEvent::Progress(value) => {
                    let word = |k: &str| value.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let (done, total) = (value.get("done").and_then(|v| v.as_u64()).unwrap_or(0), value.get("total").and_then(|v| v.as_u64()).unwrap_or(0));
                    view.busy = Some(format!("{} {} {}{}", word("op"), word("source"), word("stage"), if total > 0 { format!(" {done}/{total}") } else { String::new() }));
                }
                SourceEvent::Imported { request, report } => {
                    view.busy = None;
                    view.imports += 1;
                    let position = view.place.remove(&request);
                    let mains: Vec<String> = report.imported.iter().filter(|i| i.requested).filter_map(|i| i.main.clone()).collect();
                    // an item that was imported before is "skipped": its project file is still what to place
                    let known: Vec<String> = report.skipped.iter().filter_map(|p| view.shown.items.iter().find(|i| i.id == p.item).and_then(|i| i.imported.clone())).collect();
                    if let Some(position) = position {
                        for (n, main) in mains.iter().chain(known.iter()).enumerate() {
                            view.pending_place.push((main.clone(), [position[0] + n as f32 * 1.5, position[1], position[2]], Instant::now()));
                        }
                    }
                    let files: usize = report.imported.iter().map(|i| i.files.len()).sum();
                    if !report.imported.is_empty() {
                        notes.push((format!("imported {} item{} ({files} files): {}", report.imported.len(), if report.imported.len() == 1 { "" } else { "s" }, mains.join(", ")), false));
                    }
                    for p in &report.skipped {
                        notes.push((format!("{}: left as it is ({})", p.item, p.code), false));
                    }
                    for p in &report.failed {
                        notes.push((format!("import of {} failed: {} ({})", p.item, p.message, p.code), true));
                    }
                    for w in &report.warnings {
                        notes.push((format!("import: {w}"), false));
                    }
                    // the marks on the page that is shown, and the project's index
                    let (source, path, query) = (view.shown.source.clone(), view.shown.path.clone(), view.shown.query.clone());
                    if !source.is_empty() {
                        view.browse(&source, &path, &query);
                    }
                    view.handle.refresh();
                    rescan = true;
                }
                SourceEvent::Restored { .. } => {
                    view.busy = None;
                    notes.push(("restore finished (the console has the command's result)".into(), false));
                    rescan = true;
                }
                SourceEvent::Status { status, .. } => {
                    let odd = status.iter().filter(|s| s.state != "ok").count();
                    notes.push((format!("{} imported items, {odd} not ok", status.len()), odd > 0));
                }
                SourceEvent::Command { line, result, .. } => {
                    view.busy = None;
                    view.refreshed = Instant::now();
                    view.handle.refresh();
                    rescan = true;
                    match result {
                        Ok(value) => {
                            let shown = serde_json::to_string_pretty(&value).unwrap_or_default();
                            let lines = shown.lines().count();
                            notes.push((format!("{line}: done"), false));
                            for l in shown.lines().take(40) {
                                self.log("assets", "info", l.to_string());
                            }
                            if lines > 40 {
                                self.log("assets", "info", format!("... {} more lines", lines - 40));
                            }
                        }
                        Err(error) => notes.push((format!("{line}: {} ({})", error.message, error.code), true)),
                    }
                }
                SourceEvent::Failed { request, what, error } => {
                    view.busy = None;
                    view.place.remove(&request);
                    if request == view.asked {
                        view.shown.loading = false;
                        view.shown.error = format!("{} ({})", error.message, error.code);
                    } else if !what.starts_with("thumbnail") {
                        notes.push((format!("{what}: {} ({})", error.message, error.code), true));
                    }
                }
            }
        }
        for (note, error) in notes {
            self.log("assets", if error { "error" } else { "info" }, note.clone());
            self.assets.say(note, error);
        }
        if rescan {
            self.assets.indexer.rescan();
        }
        // imported files are placed once the index has seen them
        let ready: Vec<(String, [f32; 3])> = match &mut self.assets.sources {
            Some(view) => {
                let index = self.assets.index.clone();
                let (ready, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut view.pending_place).into_iter().partition(|(rel, _, since)| index.get(rel).is_some() || since.elapsed() > Duration::from_secs(10));
                view.pending_place = waiting;
                ready.into_iter().map(|(rel, at, _)| (rel, at)).collect()
            }
            None => Vec::new(),
        };
        for (rel, position) in ready {
            if let Err(why) = self.asset_place(&rel, position) {
                self.log("assets", "error", format!("place {rel}: {why}"));
                self.assets.say(format!("imported {rel}, not placed: {why}"), true);
            }
        }
    }

    /// A command line of the registry (`source.*`, `asset.reimport`, `asset.import <source id> ...`)? Then it runs
    /// there, off the UI thread, and its result arrives in the console.
    pub(crate) fn source_command(&mut self, line: &str) -> bool {
        let Some(view) = &mut self.assets.sources else { return false };
        if !view.handle.handles(line) {
            return false;
        }
        let name = line.split_whitespace().next().unwrap_or("");
        let changes = !matches!(name, "source.kinds" | "source.list" | "source.browse" | "asset.status" | "asset.where" | "export.set");
        if changes && (self.state.read_only() || self.assets.read_only) {
            self.assets.say(format!("{name}: not done, the editor is read-only in this run"), true);
            return true;
        }
        view.busy = Some(name.to_string());
        view.handle.command(line);
        true
    }

    pub(crate) fn source_commands(&self) -> Vec<crate::ext::CommandInfo> {
        if self.assets.sources.is_none() {
            return Vec::new();
        }
        agpu_assets::commands::COMMANDS.iter().filter(|(id, _, _)| *id != "asset.import").map(|(id, args, title)| crate::ext::CommandInfo { id: id.to_string(), title: format!("{title} {args}") }).collect()
    }

    /// Imports a source item (`source:<id>#<item>`); with a position, the imported model is then placed there.
    pub(crate) fn source_import(&mut self, rel: &str, place: Option<[f32; 3]>) {
        if self.state.read_only() || self.assets.read_only {
            self.assets.say("import: not done, the editor is read-only in this run", true);
            return;
        }
        let Some((source, item)) = source_item(rel) else { return };
        let Some(view) = &mut self.assets.sources else { return };
        // already here and only to be placed: no round trip
        let imported = view.shown.items.iter().find(|i| i.id == item).and_then(|i| i.imported.clone());
        if let (Some(main), Some(position)) = (imported, place) {
            view.pending_place.push((main, position, Instant::now()));
            return;
        }
        let request = view.handle.import(source, vec![item.to_string()]);
        view.busy = Some(format!("importing {item}"));
        if let Some(position) = place {
            view.place.insert(request, position);
        }
        self.log("assets", "info", format!("importing {item} from source {source}"));
    }

    /// The picture of a source item, once the source has made one.
    fn source_picture(&mut self, source: &str, item: &Item) -> Option<std::sync::Arc<gpui::RenderImage>> {
        let key = format!("{source}#{}", item.id);
        let view = self.assets.sources.as_mut()?;
        match view.pictures.get(&key) {
            Some(Some(path)) => {
                let path = path.clone();
                let stamp = (0.0, item.size.unwrap_or(0));
                let thumb_key = format!("source:{key}");
                self.assets.thumbs.get(&thumb_key, stamp, || Job { key: thumb_key.clone(), path, what: What::Image, stamp, size: THUMB })
            }
            Some(None) => None,
            None => {
                if item.thumbnail != Some(false) {
                    view.handle.thumbnail(source, &item.id, THUMB);
                }
                view.pictures.insert(key, None);
                None
            }
        }
    }

    /// The mounted sources, under the folder tree.
    pub(crate) fn sources_block(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let view = self.assets.sources.as_ref()?;
        if view.mounts.is_empty() {
            return None;
        }
        let current = source_folder(&self.assets.prefs.folder).map(|(id, _)| id.to_string());
        let mut block = div().flex_none().w_full().border_t_1().border_color(rgb(LINE)).py_1().flex().flex_col();
        block = block.child(div().px_2().h(px(20.)).flex().items_center().text_color(rgb(DIM)).child(text(match &view.busy {
            Some(busy) => format!("SOURCES   {busy}"),
            None => "SOURCES".to_string(),
        })));
        for (n, mount) in view.mounts.iter().enumerate() {
            let ok = mount.state == "ok";
            let go = format!("source:{}", mount.id);
            let on = current.as_deref() == Some(mount.id.as_str());
            block = block.child(
                div()
                    .id(("source-mount", n))
                    .h(px(22.))
                    .pl(px(14.))
                    .pr_2()
                    .flex()
                    .items_center()
                    .gap_1()
                    .cursor_pointer()
                    .when(on, |d| d.bg(rgb(0x1c2a44)))
                    .hover(|d| d.bg(rgb(RAISED)))
                    .child(div().flex_none().size(px(8.)).rounded_full().bg(rgb(if ok { GOOD } else { WARN })))
                    .child(div().flex_1().min_w_0().overflow_hidden().whitespace_nowrap().when(on, |d| d.font_weight(gpui::FontWeight::BOLD)).child(text(mount.id.clone())))
                    .child(div().flex_none().text_color(rgb(DIM)).child(text(if ok { format!("{}  {} in", mount.kind, mount.imported) } else { mount.state.clone() })))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                            this.assets.special = super::Special::None;
                            this.assets.prefs.chips.clear();
                            this.assets.go(&go);
                            cx.notify();
                        }),
                    ),
            );
        }
        Some(block.into_any_element())
    }

    /// The content area while a source folder is shown: its folders and items.
    pub(crate) fn assets_source_content(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let picture = self.assets.prefs.tile;
        let (folder, selected) = (self.assets.prefs.folder.clone(), self.assets.selected.clone());
        let mut area = div().id("assets-source-area").flex_1().min_w_0().h_full().overflow_y_scroll().p_1().flex().flex_row().flex_wrap().content_start().gap_1();
        if let Some(view) = self.assets.sources.as_ref() {
            area = area.track_scroll(&view.scroll);
        }
        let Some(view) = self.assets.sources.as_ref() else {
            return area.child(div().p_3().text_color(rgb(DIM)).child("This project has no extension bus, so it has no asset sources.")).into_any_element();
        };
        let (source, path) = (view.shown.source.clone(), view.shown.path.clone());
        let mount = view.mounts.iter().find(|m| m.id == source).cloned();
        let (folders, items, next) = (view.shown.folders.clone(), view.shown.items.clone(), view.shown.next.clone());
        let note = if !view.shown.error.is_empty() {
            Some((view.shown.error.clone(), BAD))
        } else if let Some(m) = mount.as_ref().filter(|m| m.state != "ok") {
            Some((format!("{}: {}", m.state, m.detail), WARN))
        } else if view.shown.loading && items.is_empty() && folders.is_empty() {
            Some(("Asking the source...".to_string(), DIM))
        } else if view.shown.cached {
            Some(("The source could not be reached: this is its listing from last time.".to_string(), WARN))
        } else if items.is_empty() && folders.is_empty() {
            Some(("Nothing here.".to_string(), DIM))
        } else {
            None
        };
        let has_note = note.is_some();
        if let Some((line, color)) = note {
            area = area.child(div().w_full().px_2().py_1().text_color(rgb(color)).child(text(line)));
        }
        let cell = |id: gpui::ElementId, on: bool| {
            div().id(id).w(px(picture + 8.0)).h(px(picture + 32.0)).pt(px(3.)).flex().flex_col().items_center().rounded(px(6.)).border_1().border_color(gpui::rgba(0)).when(on, |d| d.bg(rgb(0x1c2f52)).border_color(rgb(ACCENT))).when(!on, |d| d.hover(|d| d.bg(rgb(RAISED))))
        };
        let label = |s: String| div().w_full().px_1().text_center().overflow_hidden().whitespace_nowrap().text_ellipsis().child(text(s));
        for (n, f) in folders.iter().enumerate() {
            let go = format!("source:{source}/{}", f.path.trim_matches('/'));
            let asset = Asset { rel: String::new(), name: f.name.clone(), parent: String::new(), kind: Kind::Folder, size: 0, modified: 0.0, hidden: false, sub: false, info: Info::default() };
            area = area.child(
                cell(("source-folder", n).into(), false)
                    .child(super::view::kind_icon(&asset, picture))
                    .child(label(if f.name.is_empty() { f.path.clone() } else { f.name.clone() }))
                    .child(div().text_size(px(10.)).text_color(rgb(DIM)).child(text(f.count.map(|c| format!("{c} items")).unwrap_or_default())))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                            if event.click_count >= 2 {
                                this.assets.go(&go);
                            }
                            cx.stop_propagation();
                            cx.notify();
                        }),
                    ),
            );
        }
        // virtualised: the rows of items above and below the visible part are one empty block each
        let (cell_w, cell_h) = (picture + 8.0 + 4.0, picture + 32.0 + 4.0);
        let scroll_bounds = view.scroll.bounds();
        let width = f32::from(scroll_bounds.size.width).max(cell_w) - 8.0;
        let columns = ((width + 4.0) / cell_w).floor().max(1.0) as usize;
        let header_rows = folders.len().div_ceil(columns) + usize::from(has_note);
        let scrolled = -f32::from(view.scroll.offset().y);
        let visible = f32::from(scroll_bounds.size.height).max(400.0);
        let first_row = ((scrolled / cell_h).floor() as usize).saturating_sub(header_rows + 1);
        let last_row = ((scrolled + visible) / cell_h).ceil() as usize + 2;
        let (from, to) = ((first_row * columns).min(items.len()), (last_row * columns).min(items.len()));
        if from > 0 {
            area = area.child(div().w_full().h(px((from / columns) as f32 * cell_h - 4.0)));
        }
        self.assets.counters.source_built = to - from;
        for (n, item) in items.iter().enumerate().take(to).skip(from) {
            let rel = format!("source:{source}#{}", item.id);
            let on = selected.contains(&rel);
            let asset = as_asset(item);
            let image = self.source_picture(&source, item);
            let mut frame = div().relative().w(px(picture)).h(px(picture)).rounded(px(5.)).overflow_hidden().flex().items_center().justify_center();
            frame = match image {
                Some(image) => frame.bg(rgb(0x20242b)).child(img(image).w(px(picture)).h(px(picture)).object_fit(ObjectFit::Contain)),
                None => frame.child(super::view::kind_icon(&asset, picture)),
            };
            if item.imported.is_some() {
                frame = frame.child(div().absolute().bottom(px(2.)).left(px(2.)).px_1().rounded(px(3.)).bg(rgb(0x238636)).text_size(px(9.5)).font_weight(gpui::FontWeight::BOLD).text_color(rgb(0xffffff)).child("imported"));
            }
            let down = rel.clone();
            let menu_rel = rel.clone();
            area = area.child(
                cell(("source-item", n).into(), on)
                    .on_mouse_down(
                        MouseButton::Right,
                        cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                            // the context menu of a source item: import, import and place, show the imported file
                            this.assets.focused = true;
                            this.assets.selected = vec![menu_rel.clone()];
                            this.assets.menu = Some(super::Menu { at: event.position, rel: Some(menu_rel.clone()) });
                            cx.stop_propagation();
                            cx.notify();
                        }),
                    )
                    .child(frame)
                    .child(label(asset.name.clone()))
                    .child(div().text_size(px(10.)).text_color(rgb(DIM)).child(text(format!("{} {}", item.kind, item.size.map(size_text).unwrap_or_default()))))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                            this.assets.focused = true;
                            this.assets.selected = vec![down.clone()];
                            if event.click_count >= 2 {
                                this.source_open(&down);
                            } else {
                                this.asset_drag_begin(&down, event.position);
                            }
                            cx.stop_propagation();
                            cx.notify();
                        }),
                    ),
            );
        }
        if to < items.len() {
            let rows_below = (items.len() - to).div_ceil(columns);
            area = area.child(div().w_full().h(px(rows_below as f32 * cell_h - 4.0)));
        }
        if let Some(cursor) = next {
            let (source, path) = (source.clone(), path.clone());
            area = area.child(cell("source-more".into(), false).justify_center().text_color(rgb(DIM)).child("more...").on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                    if let Some(view) = &mut this.assets.sources {
                        let query = view.shown.query.clone();
                        view.shown.loading = true;
                        view.shown.next = None;
                        view.asked = view.handle.browse(&source, &path, (!query.is_empty()).then_some(query.as_str()), Some(&cursor));
                    }
                    cx.notify();
                }),
            ));
        }
        let _ = folder;
        area.into_any_element()
    }

    /// A double click on a source item: import it, or show the project file it was imported as.
    pub(crate) fn source_open(&mut self, rel: &str) {
        let imported = source_item(rel).and_then(|(_, item)| self.assets.sources.as_ref()?.shown.items.iter().find(|i| i.id == item)?.imported.clone());
        match imported {
            Some(main) => self.asset_select_in_place(&main),
            None => self.source_import(rel, None),
        }
    }

    /// The details pane for a selected source item.
    pub(crate) fn source_details(&mut self, rel: &str, cx: &mut Context<Self>) -> AnyElement {
        let pane = div().id("assets-details").flex_none().w(px(360.)).h_full().overflow_y_scroll().border_l_1().border_color(rgb(LINE)).bg(rgb(PANEL)).p_2().flex().flex_col().gap_1();
        let Some((source, id)) = source_item(rel) else { return pane.into_any_element() };
        let Some(item) = self.assets.sources.as_ref().and_then(|v| v.shown.items.iter().find(|i| i.id == id).cloned()) else { return pane.into_any_element() };
        let asset = as_asset(&item);
        let image = self.source_picture(source, &item);
        let mut frame = div().flex_none().w(px(150.)).h(px(150.)).rounded(px(6.)).bg(rgb(0x15181d)).border_1().border_color(rgb(LINE)).flex().items_center().justify_center().overflow_hidden();
        frame = match image {
            Some(image) => frame.child(img(image).w_full().h_full().object_fit(ObjectFit::Contain)),
            None => frame.child(super::view::kind_icon(&asset, 105.0)),
        };
        let line = |label: &str, value: String| div().flex().gap_2().child(div().flex_none().w(px(72.)).text_color(rgb(DIM)).child(text(label))).child(div().flex_1().min_w_0().child(text(value)));
        let button = |id: &'static str, label: &'static str| div().id(id).flex_none().h(px(22.)).px_2().flex().items_center().rounded(px(4.)).bg(rgb(RAISED)).cursor_pointer().hover(|d| d.bg(rgb(ACCENT))).child(label);
        let side = div()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_col()
            .gap_1()
            .child(div().text_sm().font_weight(gpui::FontWeight::BOLD).overflow_hidden().whitespace_nowrap().text_ellipsis().child(text(asset.name.clone())))
            .child(div().text_color(rgb(DIM)).child(text(format!("in source {source}"))))
            .child(div().text_color(rgb(if item.imported.is_some() { GOOD } else { TEXT })).child(text(match &item.imported {
                Some(main) => format!("imported as {main}"),
                None => "not in the project yet".to_string(),
            })));
        let (import, place, show) = (rel.to_string(), rel.to_string(), item.imported.clone());
        let mut buttons = div().flex().flex_wrap().gap_1().child(button("source-import", if item.imported.is_some() { "Import again" } else { "Import" }).on_click(cx.listener(move |this, _, _, cx| {
            this.source_import(&import, None);
            cx.notify();
        })));
        if matches!(asset.kind, Kind::Model) {
            buttons = buttons.child(button("source-place", "Import and place").on_click(cx.listener(move |this, _, _, cx| {
                let position = this.viewport_spawn_point();
                this.source_import(&place, Some(position));
                cx.notify();
            })));
        }
        if let Some(main) = show {
            buttons = buttons.child(button("source-show", "Show in the project").on_click(cx.listener(move |this, _, _, cx| {
                this.asset_select_in_place(&main);
                cx.notify();
            })));
        }
        let mut pane = pane.child(div().flex().gap_2().child(frame).child(side)).child(buttons);
        pane = pane.child(line("Item", item.id.clone())).child(line("Type", format!("{} {}", item.kind, item.format)));
        if let Some(size) = item.size {
            pane = pane.child(line("Size", size_text(size)));
        }
        if !item.depends_on.is_empty() {
            pane = pane.child(line("Needs", format!("{} more: {}", item.depends_on.len(), item.depends_on.iter().take(6).cloned().collect::<Vec<_>>().join(", "))));
        }
        if let Some(license) = &item.license {
            pane = pane.child(line("Licence", license.to_string()));
        }
        pane = pane.child(div().mt_2().text_color(rgb(DIM)).child("Drag it onto the Scene view to import and place it. Double click imports it."));
        pane.into_any_element()
    }

    /// `assets:source-...` verbs of the test script.
    pub(crate) fn sources_script(&mut self, what: &str, arg: &str) -> bool {
        match what {
            "source-click" => {
                self.assets.focused = true;
                self.assets.selected = vec![arg.to_string()];
            }
            "source-open" => self.source_open(arg),
            "source-import" => self.source_import(arg, None),
            "source-place" => {
                let position = self.viewport_spawn_point();
                self.source_import(arg, Some(position));
            }
            _ => return false,
        }
        let _ = InputKind::Search;
        true
    }

    pub(crate) fn sources_report(&self) -> String {
        match &self.assets.sources {
            Some(v) => format!("{{\"mounts\":{:?},\"shown\":{:?},\"folders\":{},\"items\":{},\"imported_marks\":{},\"pictures\":{},\"imports\":{},\"error\":{:?}}}", v.mounts.iter().map(|m| format!("{}:{}:{}", m.id, m.state, m.imported)).collect::<Vec<_>>(), format!("{}/{}", v.shown.source, v.shown.path), v.shown.folders.len(), v.shown.items.len(), v.shown.items.iter().filter(|i| i.imported.is_some()).count(), v.pictures.values().filter(|p| p.is_some()).count(), v.imports, v.shown.error),
            None => "null".to_string(),
        }
    }
}
