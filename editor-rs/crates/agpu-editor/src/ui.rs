//! The UI renderer: a view's tree (CONTRACT.md, "UI tree": `{"t": type, "id"?, ...props, "children"?}`) drawn with
//! GPUI elements, and the events its widgets send back.
//!
//! GPUI rebuilds elements every frame, so "diffing" is keeping what must survive a new tree outside the tree, keyed
//! by the node's id: a field's text being edited, its cursor and its focus ([`FieldState`]), which dropdown is open,
//! where a slider's track is on screen. Element ids come from node ids, so GPUI's own per-element state (hover,
//! scroll position) survives too. A new tree from the plugin replaces what a widget shows, except the text of the
//! field that has the keyboard: what the user is typing wins until they leave the field.
use crate::ext::ViewKey;
use crate::shell::{ACCENT, BG, DIM, LINE, RAISED, Shell, TEXT};
use crate::text_input::{InputEvent, TextInput};
use gpui::{AnyElement, Bounds, Context, Entity, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, SharedString, Window, canvas, deferred, div, point, prelude::*, px, rgb, rgba};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

/// What a number being scrubbed needs: where it started and how a pixel changes it.
#[derive(Clone, Debug)]
pub struct ScrubInfo {
    pub value: f64,
    pub step: f64,
    pub min: f64,
    pub max: f64,
    pub integer: bool,
}

struct Scrub {
    view: ViewKey,
    /// The node's id, and for a `vector` / `color` which of its numbers.
    id: String,
    index: Option<usize>,
    start_x: f32,
    info: ScrubInfo,
}

#[derive(Default)]
pub struct WidgetStates {
    /// Every text box (text_input.rs), by view and state id.
    fields: HashMap<(ViewKey, String), Entity<TextInput>>,
    /// What the text boxes said since the last frame: (view, state id, "change" | "submit" | "cancel", text).
    pending: Vec<(ViewKey, String, &'static str, String)>,
    /// The one popup that is open: a dropdown's or picker's list, or a colour's picker. It floats over the window,
    /// anchored to its head (`anchors`), and has the keyboard: typing filters a list, the arrows move, Enter picks,
    /// Escape or a press anywhere else closes.
    open_dropdown: Option<(ViewKey, String)>,
    popup_query: String,
    popup_cursor: usize,
    /// The values of the rows the open list shows, in order (as of the last frame).
    popup_values: Vec<Value>,
    /// The popup a press outside just closed: its own head's click must not open it again.
    popup_closed: Option<((ViewKey, String), std::time::Instant)>,
    /// Where each head that owns a popup is on screen, and the parts of the colour picker (as of the last frame).
    anchors: HashMap<(ViewKey, String), Rc<Cell<Bounds<Pixels>>>>,
    /// Hue, saturation, value of each colour being picked (the hue survives a grey or black colour).
    hsv: HashMap<(ViewKey, String), [f64; 3]>,
    tracks: HashMap<(ViewKey, String), Rc<Cell<Bounds<Pixels>>>>,
    /// `live` nodes: what their file held when it was last read (its time), and the picture on the GPU.
    lives: HashMap<(ViewKey, String), (std::time::SystemTime, std::sync::Arc<gpui::RenderImage>)>,
    /// Sections the user opened or closed (the tree's `open` is only the start).
    sections: HashMap<(ViewKey, String), bool>,
    /// Every number on screen that can be scrubbed, by view and "id" or "id#index" (as of the last frame).
    scrubbable: HashMap<(ViewKey, String), ScrubInfo>,
    /// The numbers of each `vector` / `color` on screen: one of them changing sends the whole array.
    vectors: HashMap<(ViewKey, String), Vec<f64>>,
    scrub: Option<Scrub>,
    /// The command palette's query box, the row Up / Down are on, and whether it was open last frame.
    palette_box: Option<Entity<TextInput>>,
    pub palette_cursor: usize,
    palette_was_open: bool,
    /// A caption over the window (a recorded tour names its steps): the text and when it was set.
    caption: Option<(String, std::time::Instant)>,
}

impl WidgetStates {
    /// Opens `slot`'s popup (or none): the filter and the cursor start over.
    pub fn open_popup(&mut self, slot: Option<(ViewKey, String)>) {
        self.open_dropdown = slot;
        self.popup_query.clear();
        self.popup_cursor = 0;
        self.popup_values.clear();
    }

    /// A head was pressed: its popup opens, or closes when it was open (also when this very press closed it).
    pub fn toggle_popup(&mut self, slot: (ViewKey, String)) {
        let just_closed = self.popup_closed.take().is_some_and(|(closed, at)| closed == slot && at.elapsed().as_millis() < 400);
        if self.open_dropdown.as_ref() == Some(&slot) || just_closed {
            self.open_popup(None);
        } else {
            self.open_popup(Some(slot));
        }
    }

    pub fn popup_open(&self) -> bool {
        self.open_dropdown.is_some()
    }
}

pub fn hsv_to_rgb(h: f64, s: f64, v: f64) -> [f64; 3] {
    let h = (h.rem_euclid(1.0)) * 6.0;
    let (i, f) = (h.floor() as i32, h - h.floor());
    let (p, q, t) = (v * (1.0 - s), v * (1.0 - s * f), v * (1.0 - s * (1.0 - f)));
    match i {
        0 => [v, t, p],
        1 => [q, v, p],
        2 => [p, v, t],
        3 => [p, q, v],
        4 => [t, p, v],
        _ => [v, p, q],
    }
}

pub fn rgb_to_hsv(r: f64, g: f64, b: f64) -> [f64; 3] {
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let d = max - min;
    let h = if d < 1e-9 {
        0.0
    } else if max == r {
        ((g - b) / d).rem_euclid(6.0) / 6.0
    } else if max == g {
        ((b - r) / d + 2.0) / 6.0
    } else {
        ((r - g) / d + 4.0) / 6.0
    };
    [h, if max < 1e-9 { 0.0 } else { d / max }, max]
}

fn hex_of(rgb3: [f64; 3]) -> u32 {
    let c = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u32;
    (c(rgb3[0]) << 16) | (c(rgb3[1]) << 8) | c(rgb3[2])
}

/// A colour by name (the vocabulary's badge colours) or `#rrggbb`: (background, text).
fn named_color(name: &str) -> (u32, u32) {
    match name {
        "green" => (0x1f6f3a, 0xd2f8dc),
        "blue" => (0x1d4f9c, 0xd6e6ff),
        "purple" => (0x6a3fb0, 0xeadcff),
        "red" => (0x8e2b2b, 0xffd9d6),
        "yellow" => (0x7a5a12, 0xffeab0),
        "orange" => (0x8a4a14, 0xffe0c2),
        hex if hex.starts_with('#') && hex.len() == 7 => (u32::from_str_radix(&hex[1..], 16).unwrap_or(0x30363d), 0xffffff),
        _ => (0x30363d, 0xc9d1d9),
    }
}

/// An option or a list item that is a string or `{text, ...}`: its text.
fn option_text(option: &Value) -> String {
    match option {
        Value::Object(o) => o.get("text").map(text_of).or_else(|| o.get("value").map(text_of)).unwrap_or_default(),
        other => text_of(other),
    }
}

fn badge(text: &str, color: &str) -> gpui::Div {
    let (bg, fg) = named_color(color);
    div().flex_none().px(px(6.)).h(px(16.)).flex().items_center().rounded_sm().bg(rgb(bg)).text_color(rgb(fg)).text_xs().font_weight(gpui::FontWeight::BOLD).child(SharedString::from(text.to_string()))
}

/// The badges of a list item or an option: `badge` + `color`, or `badges: [{text, color}]`.
fn badges_of(node: &Value) -> Vec<gpui::Div> {
    let mut out = Vec::new();
    if let Some(text) = node.get("badge").and_then(Value::as_str) {
        out.push(badge(text, node.get("color").and_then(Value::as_str).unwrap_or("gray")));
    }
    for b in node.get("badges").and_then(Value::as_array).into_iter().flatten() {
        out.push(badge(b.get("text").and_then(Value::as_str).unwrap_or(""), b.get("color").and_then(Value::as_str).unwrap_or("gray")));
    }
    out
}

fn text_of(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        Value::Number(n) => match n.as_f64() {
            // numbers as people write them: 120, 0.25
            Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", f as i64),
            Some(f) => format!("{}", (f * 10000.0).round() / 10000.0),
            None => n.to_string(),
        },
        other => other.to_string(),
    }
}

fn element_id(key: &ViewKey, id: &str, part: &str) -> SharedString {
    SharedString::from(format!("{}/{}/{id}/{part}", key.plugin, key.view))
}

impl Shell {
    /// Once a frame: the palette's query is the editor's text box. Opening the palette gives it the keyboard; what
    /// a script typed (`palette-type`) shows in it; Enter runs the lit row, Escape closes.
    pub fn palette_sync(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(query) = self.palette.clone() else {
            if std::mem::take(&mut self.widgets.palette_was_open) {
                if self.widgets.palette_box.as_ref().is_some_and(|b| b.read(cx).focus().is_focused(window)) {
                    window.focus(&self.focus, cx);
                }
            }
            return;
        };
        let input = self
            .widgets
            .palette_box
            .get_or_insert_with(|| {
                cx.new(|cx| {
                    let mut input = TextInput::new("type a command, or a command and its arguments", cx);
                    input.height = 30.0;
                    input.arrows_out = true;
                    input
                })
            })
            .clone();
        let opened = !std::mem::replace(&mut self.widgets.palette_was_open, true);
        let events = input.update(cx, |b, _| {
            if opened || b.text() != query {
                b.set_text(&query);
            }
            b.take_events()
        });
        if opened {
            self.widgets.palette_cursor = 0;
            window.focus(&input.read(cx).focus(), cx);
        }
        for event in events {
            match event {
                InputEvent::Change(text) => {
                    self.palette = Some(text);
                    self.widgets.palette_cursor = 0;
                }
                InputEvent::Submit(_) => self.palette_run(),
                InputEvent::Cancel => self.palette = None,
            }
        }
        if self.palette.is_none() {
            self.widgets.palette_was_open = false;
            window.focus(&self.focus, cx);
        }
    }

    /// The toolbar's scene button: a picker of the project's scenes (the popup layer; typing filters, Enter opens).
    /// `scene.open` asks about unsaved edits as always. None: a project with one scene.
    pub fn toolbar_scene_picker(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let info = &self.project;
        if info.scenes.len() < 2 && info.loose_scene.is_none() {
            return None;
        }
        let options: Vec<Value> = info
            .scenes
            .iter()
            .map(|(name, file)| json!({ "value": name, "text": name, "detail": file.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default() }))
            .collect();
        let node = json!({ "t": "picker", "id": "scene", "text": format!("scene: {}  v", info.scene_name()), "options": options, "placeholder": "type a scene's name" });
        Some(self.render_tree(&ViewKey::new("editor", "toolbar"), &node, window, cx))
    }

    /// Events of the toolbar's widgets (`ui:editor/toolbar/scene:change:NAME` in a script).
    pub fn toolbar_event(&mut self, id: &str, kind: &str, value: Value) {
        if (id, kind) == ("scene", "change") {
            if let Some(name) = value.as_str().filter(|n| *n != self.project.scene_name()) {
                self.run_command(&format!("scene.open {name}"));
            }
        }
    }

    /// `caption:TEXT` (a test's script): a line over the bottom of the window for a few seconds, for recordings.
    pub fn set_caption(&mut self, text: &str) {
        self.widgets.caption = (!text.is_empty()).then(|| (text.to_string(), std::time::Instant::now()));
    }

    pub fn render_caption(&mut self) -> Option<AnyElement> {
        let (text, at) = self.widgets.caption.as_ref()?;
        if at.elapsed().as_secs_f32() > 4.0 {
            self.widgets.caption = None;
            return None;
        }
        Some(
            deferred(
                div().absolute().left_0().right_0().bottom(px(44.)).flex().justify_center().child(
                    div().px_4().py_2().rounded_lg().bg(rgba(0x0d1117e8)).border_1().border_color(rgb(ACCENT)).text_color(rgb(TEXT)).text_size(px(18.)).font_weight(gpui::FontWeight::BOLD).child(SharedString::from(text.clone())),
                ),
            )
            .with_priority(5)
            .into_any_element(),
        )
    }

    /// The palette's query box for the palette's frame.
    pub fn palette_box(&self) -> Option<AnyElement> {
        self.widgets.palette_box.clone().map(|b| b.into_any_element())
    }

    /// Enter in the palette: a command typed with its arguments runs as typed, otherwise the lit row.
    pub fn palette_run(&mut self) {
        if let Some(typed) = self.typed_command() {
            self.palette = None;
            self.run_command(&typed);
        } else if let Some(command) = self.filtered_commands().get(self.widgets.palette_cursor).or(self.filtered_commands().first()).cloned() {
            self.palette = None;
            self.run_command(&command.id);
        }
    }

    /// Up / Down while the palette is open move the lit row. True: the key is used up.
    pub fn palette_key(&mut self, key: &str) -> bool {
        if self.palette.is_none() {
            return false;
        }
        let shown = self.filtered_commands().len().min(12);
        match key {
            "up" => self.widgets.palette_cursor = self.widgets.palette_cursor.saturating_sub(1),
            "down" => self.widgets.palette_cursor = (self.widgets.palette_cursor + 1).min(shown.saturating_sub(1)),
            _ => return false,
        }
        true
    }

    /// A key into a text box from a test's script: `key` is a key's name as the box's bindings know it ("backspace",
    /// "left", "shift-left", "cmd-a", "cmd-z", "enter", ...), `typed` the text it produces, if any. The same functions
    /// run as for a real key. `ID#search` is the open popup's filter.
    pub fn field_key(&mut self, view: &ViewKey, id: &str, key: &str, typed: Option<&str>, cx: &mut Context<Self>) {
        if let Some(owner) = id.strip_suffix("#search") {
            if self.widgets.open_dropdown.as_ref() == Some(&(view.clone(), owner.to_string())) {
                self.popup_key(if key.is_empty() { "" } else { key }, typed);
            }
            return;
        }
        let Some(input) = self.widgets.fields.get(&(view.clone(), id.to_string())).cloned() else {
            eprintln!("agpu-editor: type: no text box {}/{}/{id} on screen", view.plugin, view.view);
            return;
        };
        let events = input.update(cx, |input, _| {
            match typed.filter(|t| !t.is_empty() && key.is_empty()) {
                Some(text) => input.insert(text),
                None => {
                    input.press(key);
                }
            }
            input.take_events()
        });
        // what the box holds now, for the test's log
        let (text, selection) = input.read_with(cx, |input, _| (input.text().to_string(), input.selection()));
        eprintln!("agpu-editor: field {}/{}/{id}: {text:?} selection {}..{}", view.plugin, view.view, selection.start, selection.end);
        self.field_events(view, id, events);
    }

    fn field_events(&mut self, view: &ViewKey, id: &str, events: Vec<InputEvent>) {
        for event in events {
            self.widgets.pending.push(match event {
                InputEvent::Change(text) => (view.clone(), id.to_string(), "change", text),
                InputEvent::Submit(text) => (view.clone(), id.to_string(), "submit", text),
                InputEvent::Cancel => (view.clone(), id.to_string(), "cancel", String::new()),
            });
        }
    }

    /// Once a frame, before the panels are built: what the text boxes said goes to their owners. Returns true when
    /// a box asked to give the keyboard back (Escape).
    pub fn flush_field_events(&mut self) -> bool {
        let mut blur = false;
        for (view, id, kind, text) in std::mem::take(&mut self.widgets.pending) {
            match kind {
                "cancel" => blur = true,
                _ => self.field_commit(&view, &id, kind, text),
            }
        }
        blur
    }

    /// A key while a popup is open. A list: typing filters, Up / Down move, Enter picks, Backspace takes a
    /// character off the filter. Any popup: Escape closes. True: the key is used up.
    pub fn popup_key(&mut self, key: &str, typed: Option<&str>) -> bool {
        let Some(slot) = self.widgets.open_dropdown.clone() else { return false };
        if key == "escape" {
            self.widgets.open_popup(None);
            return true;
        }
        if self.widgets.hsv.contains_key(&slot) {
            return false; // a colour picker: its boxes take the keys
        }
        let count = self.widgets.popup_values.len();
        match key {
            "up" => self.widgets.popup_cursor = self.widgets.popup_cursor.saturating_sub(1),
            "down" => self.widgets.popup_cursor = (self.widgets.popup_cursor + 1).min(count.saturating_sub(1)),
            "enter" => {
                if let Some(value) = self.widgets.popup_values.get(self.widgets.popup_cursor).cloned() {
                    self.widgets.open_popup(None);
                    self.ui_event(&slot.0, &slot.1, "change", value);
                }
            }
            "backspace" => {
                self.widgets.popup_query.pop();
                self.widgets.popup_cursor = 0;
            }
            _ => match typed.filter(|t| !t.is_empty() && !t.chars().any(char::is_control)) {
                Some(text) => {
                    self.widgets.popup_query.push_str(text);
                    self.widgets.popup_cursor = 0;
                }
                None => return key != "tab",
            },
        }
        true
    }

    /// The colour picker's pointer: `part` is "sv" (x = saturation, y = 1 - value), "hue" (x) or "alpha" (x), all
    /// 0..1; also what the `color:` script verb calls. The owner gets the whole array, as from the number boxes.
    pub fn color_drag(&mut self, view: &ViewKey, id: &str, part: &str, x: f64, y: f64) {
        let slot = (view.clone(), id.to_string());
        let Some(mut numbers) = self.widgets.vectors.get(&slot).cloned() else { return };
        if numbers.len() < 3 {
            return;
        }
        let mut hsv = self.widgets.hsv.get(&slot).copied().unwrap_or_else(|| rgb_to_hsv(numbers[0], numbers[1], numbers[2]));
        let (x, y) = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
        match part {
            "sv" => {
                hsv[1] = x;
                hsv[2] = 1.0 - y;
            }
            "hue" => hsv[0] = x.min(0.9999),
            "alpha" if numbers.len() > 3 => numbers[3] = (x * 1000.0).round() / 1000.0,
            _ => {}
        }
        let rgb3 = hsv_to_rgb(hsv[0], hsv[1], hsv[2]);
        for i in 0..3 {
            numbers[i] = (rgb3[i] * 1000.0).round() / 1000.0;
        }
        self.widgets.hsv.insert(slot.clone(), hsv);
        self.widgets.vectors.insert(slot, numbers.clone());
        self.ui_event(view, id, "change", json!(numbers));
    }

    /// `#rrggbb` or `#rrggbbaa` typed into the colour picker (or the `color:..:hex:` script verb).
    pub fn color_hex(&mut self, view: &ViewKey, id: &str, text: &str) {
        let slot = (view.clone(), id.to_string());
        let Some(mut numbers) = self.widgets.vectors.get(&slot).cloned() else { return };
        let digits = text.trim().trim_start_matches('#');
        let parsed: Option<Vec<f64>> = (digits.len() == 6 || digits.len() == 8).then(|| (0..digits.len() / 2).map(|i| u8::from_str_radix(&digits[i * 2..i * 2 + 2], 16).ok().map(|v| (v as f64 / 255.0 * 1000.0).round() / 1000.0)).collect()).flatten();
        let Some(parsed) = parsed else { return };
        for (i, v) in parsed.iter().enumerate().take(numbers.len()) {
            numbers[i] = *v;
        }
        self.widgets.hsv.remove(&slot);
        self.widgets.vectors.insert(slot, numbers.clone());
        self.ui_event(view, id, "change", json!(numbers));
    }

    /// A field's text goes to its owner. A number field sends a number, and only on Enter.
    fn field_commit(&mut self, view: &ViewKey, id: &str, kind: &str, text: String) {
        if let Some(color) = id.strip_suffix("#hex") {
            if kind == "submit" {
                self.color_hex(view, color, &text);
            }
            return;
        }
        match id.strip_suffix("#number") {
            Some(number_id) => {
                if kind == "submit" {
                    if let Ok(value) = text.trim().parse::<f64>() {
                        self.number_changed(view, number_id, value);
                    }
                }
            }
            None => self.ui_event(view, id, kind, Value::String(text)),
        }
    }

    /// A number has a new value: `slot` is a `number`'s id, or "id#index" for one number of a `vector` / `color`,
    /// whose owner gets the whole array.
    fn number_changed(&mut self, view: &ViewKey, slot: &str, value: f64) {
        let info = self.widgets.scrubbable.get(&(view.clone(), slot.to_string())).cloned();
        let mut value = match &info {
            Some(info) => value.clamp(info.min, info.max),
            None => value,
        };
        if info.is_some_and(|i| i.integer) {
            value = value.round();
        }
        match slot.rsplit_once('#').and_then(|(id, index)| index.parse::<usize>().ok().map(|i| (id, i))) {
            Some((id, index)) => {
                let Some(mut numbers) = self.widgets.vectors.get(&(view.clone(), id.to_string())).cloned() else { return };
                if index < numbers.len() {
                    numbers[index] = value;
                    self.widgets.vectors.insert((view.clone(), id.to_string()), numbers.clone());
                    self.ui_event(view, id, "change", json!(numbers));
                }
            }
            None => self.ui_event(view, slot, "change", json!(value)),
        }
    }

    /// What the renderer itself does with an event before its owner hears of it (from the pointer or a test's
    /// script): `toggle` opens / closes a section, `open` a picker, dropdown or colour. True = the owner does not
    /// get it.
    pub fn widget_event(&mut self, view: &ViewKey, id: &str, kind: &str, value: &Value) -> bool {
        let slot = (view.clone(), id.to_string());
        match kind {
            "toggle" => {
                let open = value.as_bool().unwrap_or_else(|| !self.widgets.sections.get(&slot).copied().unwrap_or(true));
                self.widgets.sections.insert(slot, open);
                false
            }
            "open" => {
                self.widgets.toggle_popup(slot);
                true
            }
            // a choice made closes the list it was made in (a click did so already; a script's event does here)
            "change" if self.widgets.open_dropdown.as_ref() == Some(&slot) && !self.widgets.vectors.contains_key(&slot) => {
                self.widgets.open_popup(None);
                false
            }
            _ => false,
        }
    }

    // ---- drag to scrub: press on a number's label and move sideways

    /// Starts scrubbing the number `slot` ("id", or "id#index" in a vector) at window x `x`. False: no such number.
    pub fn scrub_begin(&mut self, view: &ViewKey, slot: &str, x: f32) -> bool {
        let Some(info) = self.widgets.scrubbable.get(&(view.clone(), slot.to_string())).cloned() else { return false };
        let (id, index) = match slot.rsplit_once('#').and_then(|(id, index)| index.parse::<usize>().ok().map(|i| (id, i))) {
            Some((id, index)) => (id.to_string(), Some(index)),
            None => (slot.to_string(), None),
        };
        self.widgets.scrub = Some(Scrub { view: view.clone(), id, index, start_x: x, info });
        true
    }

    pub fn scrub_move(&mut self, x: f32) {
        let Some(scrub) = &self.widgets.scrub else { return };
        let info = &scrub.info;
        let mut value = info.value + ((x - scrub.start_x) as f64) * info.step;
        value = (value / info.step).round() * info.step;
        value = (value * 1e5).round() / 1e5;
        let (view, slot) = (
            scrub.view.clone(),
            match scrub.index {
                Some(index) => format!("{}#{index}", scrub.id),
                None => scrub.id.clone(),
            },
        );
        self.number_changed(&view, &slot, value);
    }

    pub fn scrub_end(&mut self) {
        self.widgets.scrub = None;
    }

    /// While a number is scrubbed: an element over the whole window that follows the pointer.
    pub fn render_scrub_layer(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.widgets.scrub.as_ref()?;
        Some(
            div()
                .absolute()
                .inset_0()
                .occlude()
                .cursor(gpui::CursorStyle::ResizeLeftRight)
                .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                    if event.pressed_button == Some(MouseButton::Left) {
                        this.scrub_move(f32::from(event.position.x));
                    } else {
                        this.scrub_end();
                    }
                    cx.notify();
                }))
                .on_mouse_up(
                    MouseButton::Left,
                    cx.listener(|this, _: &MouseUpEvent, _, cx| {
                        this.scrub_end();
                        cx.notify();
                    }),
                )
                .into_any_element(),
        )
    }

    /// A number's label: press and drag sideways to change the number. `slot`: "id" or "id#index".
    fn scrub_handle(&mut self, view: &ViewKey, slot: &str, info: ScrubInfo, label: gpui::Div, cx: &mut Context<Self>) -> AnyElement {
        self.widgets.scrubbable.insert((view.clone(), slot.to_string()), info);
        let (view_key, slot_key) = (view.clone(), slot.to_string());
        label
            .id(element_id(view, slot, "scrub"))
            .cursor(gpui::CursorStyle::ResizeLeftRight)
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                    this.scrub_begin(&view_key, &slot_key, f32::from(event.position.x));
                    cx.notify();
                }),
            )
            .into_any_element()
    }

    /// Where a popup's head is on screen: a canvas the head carries (the head must be `relative`).
    fn anchor(&mut self, slot: &(ViewKey, String)) -> impl IntoElement + use<> {
        let cell = self.widgets.anchors.entry(slot.clone()).or_default().clone();
        // the part of the head that is on screen: a head scrolled out of its panel anchors at the panel's edge
        canvas(
            move |bounds, window, _| {
                let mask = window.content_mask().bounds;
                let seen = bounds.intersect(&mask);
                cell.set(if seen.size.width > px(0.) && seen.size.height > px(0.) {
                    seen
                } else {
                    let y = bounds.origin.y.max(mask.top()).min((mask.bottom() - bounds.size.height).max(mask.top()));
                    Bounds::new(point(bounds.origin.x.max(mask.left()), y), bounds.size)
                })
            },
            |_, _, _, _| {},
        )
        .absolute()
        .size_full()
    }

    /// A popup: `content` floats over everything (the game's native views too: GPUI paints deferred elements above
    /// them), under its head's bottom-left corner, or above the head when it would leave the window; a press
    /// anywhere else closes it. `height`: about how tall it will be.
    fn popup(&mut self, slot: &(ViewKey, String), content: gpui::Div, height: f32, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let head = self.widgets.anchors.get(slot).map(|c| c.get()).unwrap_or_default();
        let below = f32::from(window.viewport_size().height) - f32::from(head.origin.y + head.size.height);
        let flip = below < height + 12.0 && f32::from(head.origin.y) > below;
        let position = if flip { point(head.origin.x, head.origin.y - px(2.)) } else { point(head.origin.x, head.origin.y + head.size.height + px(2.)) };
        let closing = slot.clone();
        let panel = content
            .id(element_id(&slot.0, &slot.1, "popup"))
            .occlude()
            .min_w(head.size.width.max(px(190.)))
            .max_w(px(460.))
            .p_1()
            .rounded_md()
            .shadow_lg()
            .bg(rgb(0x0f1114))
            .border_1()
            .border_color(rgb(ACCENT))
            .text_sm()
            .text_color(rgb(TEXT))
            .on_mouse_down_out(cx.listener(move |this, _: &MouseDownEvent, _, cx| {
                if this.widgets.open_dropdown.as_ref() == Some(&closing) {
                    this.widgets.open_popup(None);
                    this.widgets.popup_closed = Some((closing.clone(), std::time::Instant::now()));
                    cx.notify();
                }
            }));
        deferred(gpui::anchored().position(position).anchor(if flip { gpui::Anchor::BottomLeft } else { gpui::Anchor::TopLeft }).snap_to_window_with_margin(px(6.)).child(panel)).with_priority(4).into_any_element()
    }

    /// The open list of a dropdown or a picker as a popup: the options the typed filter leaves, the row the arrows
    /// are on, the current choice marked. `None` when this slot's popup is not the open one.
    fn popup_list(&mut self, view: &ViewKey, id: &str, options: &[Value], current: Option<&str>, hint: &str, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let slot = (view.clone(), id.to_string());
        if self.widgets.open_dropdown.as_ref() != Some(&slot) {
            return None;
        }
        let query = self.widgets.popup_query.to_lowercase();
        let mut rows = div().id(element_id(view, id, "popup-rows")).flex().flex_col().gap(px(1.)).max_h(px(308.)).overflow_y_scroll();
        let mut values = Vec::new();
        let mut hidden = 0;
        for (index, option) in options.iter().enumerate() {
            let text = option_text(option);
            let detail = option.get("detail").and_then(Value::as_str).unwrap_or("").to_string();
            let badge_text = option.get("badge").and_then(Value::as_str).unwrap_or("");
            let haystack = format!("{text} {detail} {badge_text}").to_lowercase();
            if !query.split_whitespace().all(|word| haystack.contains(word)) {
                continue;
            }
            if values.len() >= 80 {
                hidden += 1;
                continue;
            }
            let value = option.get("value").cloned().unwrap_or_else(|| Value::String(text.clone()));
            let at = values.len();
            values.push(value.clone());
            let is_current = current.is_some_and(|c| c == text || Value::String(c.to_string()) == value);
            let (view_key, event_id) = (view.clone(), id.to_string());
            rows = rows.child(
                div()
                    .id(element_id(view, id, &format!("pick-{index}")))
                    .flex_none()
                    .px_2()
                    .h(px(22.))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap_2()
                    .rounded_sm()
                    .when(at == self.widgets.popup_cursor.min(79), |d| d.bg(rgb(ACCENT)))
                    .hover(|d| d.bg(rgb(0x30363d)))
                    .cursor_pointer()
                    .child(div().flex_none().w(px(10.)).text_xs().text_color(rgb(TEXT)).child(if is_current { "\u{2713}" } else { "" }))
                    .child(div().flex_none().whitespace_nowrap().child(SharedString::from(text)))
                    .child(div().flex_1().min_w(px(0.)).overflow_hidden().whitespace_nowrap().text_color(rgb(DIM)).text_xs().child(SharedString::from(detail)))
                    .children(badges_of(option))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.widgets.open_popup(None);
                        this.ui_event(&view_key, &event_id, "change", value.clone());
                        cx.notify();
                    })),
            );
        }
        if values.is_empty() {
            rows = rows.child(div().px_2().text_color(rgb(DIM)).child("nothing matches"));
        }
        if hidden > 0 {
            rows = rows.child(div().px_2().text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("... {hidden} more: type to narrow the list"))));
        }
        let shown = values.len();
        self.widgets.popup_cursor = self.widgets.popup_cursor.min(shown.saturating_sub(1));
        self.widgets.popup_values = values;
        let mut panel = div().flex().flex_col().gap(px(2.));
        // the filter line: for long lists, and whenever something was typed
        let filter = options.len() > 7 || !query.is_empty();
        if filter {
            let typed = self.widgets.popup_query.clone();
            panel = panel.child(
                div().px_2().h(px(22.)).flex().items_center().gap_1().rounded_sm().bg(rgb(BG)).border_1().border_color(rgb(LINE)).child(if typed.is_empty() { div().text_color(rgb(DIM)).text_xs().child(SharedString::from(hint.to_string())) } else { div().child(SharedString::from(typed)) }).child(div().w(px(1.)).h(px(13.)).bg(rgb(TEXT))),
            );
        }
        let height = shown.clamp(1, 14) as f32 * 23.0 + if filter { 26.0 } else { 0.0 } + 12.0;
        Some(self.popup(&slot, panel.child(rows), height, window, cx))
    }

    /// The head of a picker: a button that opens its list.
    fn picker_head(&mut self, view: &ViewKey, id: &str, node: &Value, cx: &mut Context<Self>) -> AnyElement {
        let slot = (view.clone(), id.to_string());
        let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
        let wide = node.get("label").is_some() || node.get("wide").and_then(Value::as_bool).unwrap_or(false);
        let anchor = self.anchor(&slot);
        div()
            .id(element_id(view, id, "picker"))
            .relative()
            .when(wide, |d| d.flex_1())
            .when(!wide, |d| d.flex_none())
            .h(px(24.))
            .px_2()
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .gap_2()
            .rounded_sm()
            .bg(rgb(if open { ACCENT } else { RAISED }))
            .hover(|d| d.bg(rgb(0x30363d)))
            .cursor_pointer()
            .overflow_hidden()
            .child(anchor)
            .child(SharedString::from(node.get("text").map(text_of).unwrap_or_default()))
            .on_click(cx.listener(move |this, _, window, cx| {
                this.widgets.toggle_popup(slot.clone());
                // the popup has the keyboard (typing filters it)
                window.focus(&this.focus, cx);
                cx.notify();
            }))
            .into_any_element()
    }

    /// The open list of a picker (a popup).
    fn picker_panel(&mut self, view: &ViewKey, id: &str, node: &Value, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let options = node.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
        let hint = node.get("placeholder").and_then(Value::as_str).unwrap_or("type to filter").to_string();
        self.popup_list(view, id, &options, None, &hint, window, cx)
    }

    /// The row of a `vector` / `color`: per number a letter to scrub and a box to type in.
    fn vector_boxes(&mut self, view: &ViewKey, id: &str, node: &Value, numbers: &[f64], labels: &[&str], defaults: (f64, f64, f64), window: &mut Window, cx: &mut Context<Self>) -> Vec<AnyElement> {
        let number = |key: &str| node.get(key).and_then(Value::as_f64);
        let (step, min, max) = (number("step").unwrap_or(defaults.0), number("min").unwrap_or(defaults.1), number("max").unwrap_or(defaults.2));
        self.widgets.vectors.insert((view.clone(), id.to_string()), numbers.to_vec());
        let mixed = node.get("mixed").and_then(Value::as_array).cloned().unwrap_or_default();
        let colors = [0xff7b72, 0x7ee787, 0x79c0ff, 0xc9d1d9];
        let mut out = Vec::new();
        for (index, value) in numbers.iter().enumerate() {
            let slot = format!("{id}#{index}");
            let letter = labels.get(index).copied().unwrap_or("");
            let handle = self.scrub_handle(
                view,
                &slot,
                ScrubInfo { value: *value, step, min, max, integer: false },
                div().flex_none().w(px(12.)).text_xs().font_weight(gpui::FontWeight::BOLD).text_color(rgb(colors[index.min(3)])).child(SharedString::from(letter.to_string())),
                cx,
            );
            let shown = if mixed.get(index).and_then(Value::as_bool).unwrap_or(false) { "\u{2014}".to_string() } else { text_of(&json!(value)) };
            let input = self.text_box(view, &format!("{slot}#number"), &shown, window, cx);
            out.push(div().flex_1().min_w(px(48.)).flex().flex_row().items_center().gap(px(3.)).child(handle).child(input).into_any_element());
        }
        out
    }

    /// The editable text box of `field` and `number` (a [`TextInput`]). `state_id` keys its state; `value` is what
    /// the tree says: it replaces the text unless the user is typing in the box.
    fn text_box(&mut self, view: &ViewKey, state_id: &str, value: &str, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        self.text_box_with(view, state_id, value, "", window, cx)
    }

    fn text_box_with(&mut self, view: &ViewKey, state_id: &str, value: &str, placeholder: &str, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let slot = (view.clone(), state_id.to_string());
        let input = self
            .widgets
            .fields
            .entry(slot)
            .or_insert_with(|| {
                cx.new(|cx| {
                    let mut input = TextInput::new(placeholder, cx);
                    input.set_text(value);
                    input
                })
            })
            .clone();
        let focused = input.read(cx).focus().is_focused(window);
        let events = input.update(cx, |input, _| {
            input.set_placeholder(placeholder);
            input.sync(value, focused);
            input.take_events()
        });
        self.field_events(view, state_id, events);
        input.into_any_element()
    }

    fn label(text: &str) -> gpui::Div {
        div().flex_none().w(px(78.)).text_color(rgb(DIM)).overflow_hidden().child(SharedString::from(text.to_string()))
    }

    fn small_button(&self, view: &ViewKey, id: &str, part: &str, text: &str, event: (String, &'static str, Value), cx: &mut Context<Self>) -> AnyElement {
        let view_key = view.clone();
        div()
            .id(element_id(view, id, part))
            .flex_none()
            .px_2()
            .h(px(24.))
            .flex()
            .items_center()
            .rounded_sm()
            .bg(rgb(RAISED))
            .hover(|d| d.bg(rgb(0x30363d)))
            .cursor_pointer()
            .child(SharedString::from(text.to_string()))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.ui_event(&view_key, &event.0, event.1, event.2.clone());
                cx.notify();
            }))
            .into_any_element()
    }

    /// Draws one view's tree.
    pub fn render_tree(&mut self, view: &ViewKey, node: &Value, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let kind = node.get("t").and_then(Value::as_str).unwrap_or("");
        let id = node.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let text = |key: &str| node.get(key).map(text_of).unwrap_or_default();
        let number = |key: &str| node.get(key).and_then(Value::as_f64);
        let children = |shell: &mut Shell, window: &mut Window, cx: &mut Context<Self>| -> Vec<AnyElement> {
            node.get("children").and_then(Value::as_array).map(|list| list.iter().map(|child| shell.render_tree(view, child, window, cx)).collect()).unwrap_or_default()
        };
        let gap = px(number("gap").unwrap_or(4.0) as f32);
        match kind {
            "column" => div().flex().flex_col().gap(gap).children(children(self, window, cx)).into_any_element(),
            // a picture from a file (a device screenshot): `{"t": "image", "path", "height"?}`
            "image" => {
                let path = std::path::PathBuf::from(text("path"));
                let height = number("height").unwrap_or(240.0) as f32;
                // with an `id` and an `aspect` (width / height) it is a map: `click` with {x, y}, 0..1 from its top left
                match number("aspect").filter(|_| !id.is_empty()) {
                    Some(aspect) => {
                        let track = self.widgets.tracks.entry((view.clone(), id.clone())).or_default().clone();
                        let (capture, click_view, click_id) = (track.clone(), view.clone(), id.clone());
                        div()
                            .id(element_id(view, &id, "image"))
                            .relative()
                            .flex_none()
                            .w(px(height * aspect as f32))
                            .h(px(height))
                            .cursor_pointer()
                            .child(gpui::img(path).size_full().object_fit(gpui::ObjectFit::Fill))
                            .child(canvas(move |bounds, _, _| capture.set(bounds), |_, _, _, _| {}).absolute().size_full())
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                    let b = track.get();
                                    if b.size.width > px(0.) && b.size.height > px(0.) {
                                        let at = |p: Pixels, o: Pixels, s: Pixels| (f32::from(p - o) / f32::from(s)).clamp(0.0, 1.0);
                                        let (x, y) = (at(event.position.x, b.origin.x, b.size.width), at(event.position.y, b.origin.y, b.size.height));
                                        this.ui_event(&click_view, &click_id, "click", json!({ "x": x, "y": y }));
                                    }
                                    cx.notify();
                                }),
                            )
                            .into_any_element()
                    }
                    None => div().h(px(height)).child(gpui::img(path).h(px(height)).object_fit(gpui::ObjectFit::Contain)).into_any_element(),
                }
            }
            // a picture that changes while it is looked at (a camera, a preview): `{"t": "live", "id", "path", "height", "aspect"}`.
            // The file is read again whenever it has changed: u32 width, u32 height, then BGRA. Whoever makes it writes beside
            // it and renames. One texture is kept, the last one is given back.
            "live" => {
                let key = (view.clone(), id.clone());
                let path = text("path");
                let time = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                if let Some(time) = time.filter(|t| self.widgets.lives.get(&key).map(|l| l.0) != Some(*t)) {
                    if let Some(frame) = std::fs::read(&path).ok().and_then(live_frame) {
                        if let Some((_, old)) = self.widgets.lives.insert(key.clone(), (time, frame)) {
                            let _ = window.drop_image(old); // or every frame stays in the atlas
                        }
                    }
                }
                let height = number("height").unwrap_or(240.0) as f32;
                let frame = div().flex_none().rounded_md().overflow_hidden().bg(rgb(RAISED)).w(px(height * number("aspect").unwrap_or(1.0) as f32)).h(px(height));
                match self.widgets.lives.get(&key) {
                    Some((_, picture)) => frame.child(gpui::img(picture.clone()).size_full().object_fit(gpui::ObjectFit::Fill)).into_any_element(),
                    None => frame.into_any_element(),
                }
            }
            "row" => div().flex().flex_row().items_center().gap(px(number("gap").unwrap_or(8.0) as f32)).children(children(self, window, cx)).into_any_element(),
            "scroll" => div().id(element_id(view, &id, "scroll")).flex().flex_col().gap(gap).max_h(px(260.)).overflow_y_scroll().children(children(self, window, cx)).into_any_element(),
            "text" => {
                let label = div().child(SharedString::from(text("text")));
                match node.get("style").and_then(Value::as_str) {
                    Some("title") => label.font_weight(gpui::FontWeight::BOLD),
                    Some("dim") => label.text_color(rgb(DIM)),
                    Some("mono") => label.font_family("Menlo").text_xs(),
                    _ => label,
                }
                .into_any_element()
            }
            "separator" => div().h(px(1.)).my_1().bg(rgb(LINE)).into_any_element(),
            "button" => {
                let view_key = view.clone();
                let event_id = id.clone();
                div()
                    .id(element_id(view, &id, "button"))
                    .flex_none()
                    .px_3()
                    .h(px(24.))
                    .flex()
                    .items_center()
                    .rounded_md()
                    .bg(rgb(ACCENT))
                    .hover(|d| d.bg(rgb(0x4a84f5)))
                    .cursor_pointer()
                    .when(node.get("style").and_then(Value::as_str) == Some("ghost"), |d| d.bg(rgb(RAISED)).px_2())
                    .when(node.get("style").and_then(Value::as_str) == Some("danger"), |d| d.bg(rgb(0x8e2b2b)))
                    .child(SharedString::from(text("text")))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.ui_event(&view_key, &event_id, "click", Value::Null);
                        cx.notify();
                    }))
                    .into_any_element()
            }
            "toggle" => {
                let on = node.get("value").and_then(Value::as_bool).unwrap_or(false);
                let mixed = node.get("mixed").and_then(Value::as_bool).unwrap_or(false);
                let view_key = view.clone();
                let event_id = id.clone();
                div()
                    .id(element_id(view, &id, "toggle"))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap_2()
                    .cursor_pointer()
                    .child(div().flex_none().w(px(30.)).h(px(16.)).rounded_full().bg(rgb(if mixed { 0x4b5563 } else if on { ACCENT } else { 0x3d444d })).flex().items_center().when(on && !mixed, |d| d.justify_end()).when(mixed, |d| d.justify_center()).px(px(2.)).child(div().size(px(12.)).rounded_full().bg(rgb(TEXT))))
                    .child(SharedString::from(text("text")))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.ui_event(&view_key, &event_id, "change", Value::Bool(!on));
                        cx.notify();
                    }))
                    .into_any_element()
            }
            "field" => {
                // a hint shows while the box is empty
                let input = self.text_box_with(view, &id, &text("value"), node.get("placeholder").and_then(Value::as_str).unwrap_or(""), window, cx);
                let row = div().flex().flex_row().items_center().gap_2();
                match node.get("label").and_then(Value::as_str) {
                    Some(label) => row.child(Self::label(label)).child(input),
                    None => row.child(input),
                }
                .into_any_element()
            }
            "number" => {
                let value = number("value").unwrap_or(0.0);
                let (min, max) = (number("min"), number("max"));
                let ranged = min.is_some() && max.is_some();
                // a pixel of scrubbing: the step asked for, or a 300th of the range, or a hundredth
                let integer = node.get("integer").and_then(Value::as_bool).unwrap_or(false);
                let step = number("step").unwrap_or(if ranged { ((max.unwrap() - min.unwrap()) / 300.0).max(1e-4) } else if integer { 1.0 } else { 0.01 });
                let clamp = |v: f64| v.max(min.unwrap_or(f64::MIN)).min(max.unwrap_or(f64::MAX));
                let mixed = node.get("mixed").and_then(Value::as_bool).unwrap_or(false);
                let shown = if mixed { "\u{2014}".to_string() } else { text("value") };
                let input = self.text_box(view, &format!("{id}#number"), &shown, window, cx);
                let info = ScrubInfo { value, step, min: min.unwrap_or(f64::MIN), max: max.unwrap_or(f64::MAX), integer };
                let label = self.scrub_handle(view, &id, info, Self::label(&text("label")), cx);
                let row = div().flex().flex_row().items_center().gap_1().child(label);
                if node.get("slider").and_then(Value::as_bool).unwrap_or(false) && ranged {
                    // a ranged number: the box to type in and a track to drag
                    let (min, max) = (min.unwrap(), max.unwrap());
                    let ratio = if max > min { ((value - min) / (max - min)).clamp(0.0, 1.0) as f32 } else { 0.0 };
                    let track = self.widgets.tracks.entry((view.clone(), id.clone())).or_default().clone();
                    let capture = track.clone();
                    let send = move |this: &mut Shell, view: &ViewKey, id: &str, x: Pixels| {
                        let bounds = track.get();
                        if bounds.size.width > px(0.) {
                            let r = (f32::from(x - bounds.origin.x) / f32::from(bounds.size.width)).clamp(0.0, 1.0) as f64;
                            let v = min + r * (max - min);
                            this.ui_event(view, id, "change", json!(if integer { v.round() } else { (v * 1000.0).round() / 1000.0 }));
                        }
                    };
                    let (down_view, down_id, down_send) = (view.clone(), id.clone(), send.clone());
                    let (move_view, move_id) = (view.clone(), id.clone());
                    let bar = div()
                        .id(element_id(view, &id, "slider"))
                        .relative()
                        .flex_1()
                        .min_w(px(40.))
                        .h(px(16.))
                        .flex()
                        .items_center()
                        .cursor_pointer()
                        .child(canvas(move |bounds, _, _| capture.set(bounds), |_, _, _, _| {}).absolute().size_full())
                        .child(div().w_full().h(px(4.)).rounded_full().bg(rgb(RAISED)).child(div().h_full().rounded_full().bg(rgb(ACCENT)).w(gpui::relative(ratio))))
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                down_send(this, &down_view, &down_id, event.position.x);
                                cx.notify();
                            }),
                        )
                        .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                            if event.pressed_button == Some(MouseButton::Left) {
                                send(this, &move_view, &move_id, event.position.x);
                                cx.notify();
                            }
                        }));
                    row.child(div().flex_none().w(px(64.)).flex().child(input)).child(bar).into_any_element()
                } else {
                    let big = number("step").unwrap_or(1.0);
                    let down = self.small_button(view, &id, "down", "-", (id.clone(), "change", json!(clamp(value - big))), cx);
                    let up = self.small_button(view, &id, "up", "+", (id.clone(), "change", json!(clamp(value + big))), cx);
                    row.child(input).child(down).child(up).into_any_element()
                }
            }
            "slider" => {
                let (min, max) = (number("min").unwrap_or(0.0), number("max").unwrap_or(1.0));
                let value = number("value").unwrap_or(min);
                let ratio = if max > min { ((value - min) / (max - min)).clamp(0.0, 1.0) as f32 } else { 0.0 };
                let track = self.widgets.tracks.entry((view.clone(), id.clone())).or_default().clone();
                let capture = track.clone();
                let send = move |this: &mut Shell, view: &ViewKey, id: &str, x: Pixels| {
                    let bounds = track.get();
                    if bounds.size.width > px(0.) {
                        let r = (f32::from(x - bounds.origin.x) / f32::from(bounds.size.width)).clamp(0.0, 1.0) as f64;
                        this.ui_event(view, id, "change", json!(((min + r * (max - min)) * 1000.0).round() / 1000.0));
                    }
                };
                let (down_view, down_id, down_send) = (view.clone(), id.clone(), send.clone());
                let (move_view, move_id) = (view.clone(), id.clone());
                let bar = div()
                    .id(element_id(view, &id, "slider"))
                    .relative()
                    .flex_1()
                    .h(px(16.))
                    .flex()
                    .items_center()
                    .cursor_pointer()
                    .child(canvas(move |bounds, _, _| capture.set(bounds), |_, _, _, _| {}).absolute().size_full())
                    .child(div().w_full().h(px(4.)).rounded_full().bg(rgb(RAISED)).child(div().h_full().rounded_full().bg(rgb(ACCENT)).w(gpui::relative(ratio))))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                            down_send(this, &down_view, &down_id, event.position.x);
                            cx.notify();
                        }),
                    )
                    .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                        if event.pressed_button == Some(MouseButton::Left) {
                            send(this, &move_view, &move_id, event.position.x);
                            cx.notify();
                        }
                    }));
                // `width` (points): a slider inside a row has no room of its own otherwise
                let label = text("label");
                div().flex().flex_row().items_center().gap_2().when_some(number("width"), |d, w| d.flex_none().w(px(w as f32))).when(!label.is_empty() || number("width").is_none(), |d| d.child(Self::label(&label))).child(bar).child(div().flex_none().w(px(44.)).text_color(rgb(DIM)).child(SharedString::from(text("value")))).into_any_element()
            }
            "dropdown" => {
                let slot = (view.clone(), id.clone());
                let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
                let toggle_slot = slot.clone();
                let anchor = self.anchor(&slot);
                let head = div()
                    .id(element_id(view, &id, "dropdown"))
                    .relative()
                    .flex_1()
                    .h(px(24.))
                    .px_2()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .rounded_sm()
                    .bg(rgb(RAISED))
                    .hover(|d| d.bg(rgb(0x30363d)))
                    .cursor_pointer()
                    .child(anchor)
                    .child(SharedString::from(text("value")))
                    .child(div().text_color(rgb(DIM)).child(if open { "^" } else { "v" }))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.widgets.toggle_popup(toggle_slot.clone());
                        window.focus(&this.focus, cx);
                        cx.notify();
                    }));
                // the options float under the head (popup_list)
                let options = node.get("options").and_then(Value::as_array).cloned().unwrap_or_default();
                let list = self.popup_list(view, &id, &options, Some(&text("value")), "type to filter", window, cx);
                div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(head).children(list).into_any_element()
            }
            "list" => {
                // `selected`: an index or several; an item: a string or {text, detail?, badge?, color?, badges?}
                let selected: Vec<u64> = match node.get("selected") {
                    Some(Value::Array(list)) => list.iter().filter_map(Value::as_u64).collect(),
                    Some(one) => one.as_u64().into_iter().collect(),
                    None => Vec::new(),
                };
                let multi = node.get("multi").and_then(Value::as_bool).unwrap_or(false);
                let items: &[Value] = node.get("items").and_then(Value::as_array).map_or(&[], Vec::as_slice);
                // A long list is virtualised: rows of one height, and only those that can be on screen are elements
                // (the others are a spacer above and one below). Which rows those are comes from where the list was
                // in the window when it was last painted, so it works inside any scrolling parent; a few extra rows
                // each side cover the frame between a scroll and the next paint.
                const VIRTUAL_FROM: usize = 80;
                const ROW: f32 = 24.0;
                const EXTRA: usize = 10;
                let virtual_list = items.len() > VIRTUAL_FROM;
                let (first, last) = if virtual_list {
                    let top = f32::from(self.widgets.tracks.entry((view.clone(), format!("{id}#list"))).or_default().get().origin.y);
                    let bottom = f32::from(window.viewport_size().height);
                    let first = (((0.0 - top) / ROW).floor().max(0.0) as usize).saturating_sub(EXTRA).min(items.len());
                    let last = ((((bottom - top) / ROW).ceil().max(0.0) as usize) + EXTRA).clamp(first, items.len());
                    (first, last)
                } else {
                    (0, items.len())
                };
                let mut column = div().flex().flex_col();
                if virtual_list {
                    let capture = self.widgets.tracks.entry((view.clone(), format!("{id}#list"))).or_default().clone();
                    column = column.relative().child(canvas(move |bounds, _, _| capture.set(bounds), |_, _, _, _| {}).absolute().size_full()).child(div().flex_none().h(px(first as f32 * ROW)));
                }
                for (index, item) in items.iter().enumerate().take(last).skip(first) {
                    let (view_key, event_id) = (view.clone(), id.clone());
                    let is_selected = selected.contains(&(index as u64));
                    let detail = item.get("detail").and_then(Value::as_str).unwrap_or("").to_string();
                    column = column.child(
                        div()
                            .id(element_id(view, &id, &format!("item-{index}")))
                            .px_2()
                            .py(px(2.))
                            .when(virtual_list, |d| d.flex_none().h(px(ROW)).overflow_hidden())
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap_2()
                            .rounded_sm()
                            .cursor_pointer()
                            .when(is_selected, |d| d.bg(rgb(ACCENT)))
                            .when(!is_selected, |d| d.hover(|d| d.bg(rgb(RAISED))))
                            .child(div().flex_none().max_w(gpui::relative(0.75)).overflow_hidden().whitespace_nowrap().child(SharedString::from(option_text(item))))
                            .child(div().flex_1().min_w(px(0.)).overflow_hidden().whitespace_nowrap().text_xs().text_color(rgb(if is_selected { TEXT } else { DIM })).child(SharedString::from(detail)))
                            .children(badges_of(item))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                    // with `multi`, Cmd-click adds or removes a row and Shift-click takes the range
                                    let value = if multi && event.modifiers.platform {
                                        json!({ "index": index, "mode": "toggle" })
                                    } else if multi && event.modifiers.shift {
                                        json!({ "index": index, "mode": "range" })
                                    } else {
                                        json!(index)
                                    };
                                    this.ui_event(&view_key, &event_id, "select", value);
                                    cx.notify();
                                }),
                            ),
                    );
                }
                if virtual_list {
                    column = column.child(div().flex_none().h(px((items.len() - last) as f32 * ROW)));
                }
                column.into_any_element()
            }
            // ---- v0.2: read-only pictures of numbers
            "meter" => {
                // a bar: `value` 0..1, `text?` over it, `color?`, `width?` in points (default 100)
                let value = number("value").unwrap_or(0.0).clamp(0.0, 1.0) as f32;
                let (fill, _) = named_color(node.get("color").and_then(Value::as_str).unwrap_or("blue"));
                let width = number("width").unwrap_or(100.0) as f32;
                if width <= 0.0 {
                    return div().into_any_element();
                }
                div()
                    .relative()
                    .flex_none()
                    .w(px(width))
                    .h(px(14.))
                    .rounded_sm()
                    .overflow_hidden()
                    .bg(rgb(RAISED))
                    .child(div().absolute().top_0().left_0().h_full().w(gpui::relative(value)).bg(rgb(fill)))
                    .child(div().absolute().top_0().left_0().size_full().flex().items_center().justify_center().text_xs().child(SharedString::from(text("text"))))
                    .into_any_element()
            }
            "spark" => {
                // a small timeline: `values` oldest first, `min?` / `max?` (default: the values' own), `color?`, `width?`
                let values: Vec<f64> = node.get("values").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
                let low = number("min").unwrap_or_else(|| values.iter().copied().fold(f64::MAX, f64::min));
                let high = number("max").unwrap_or_else(|| values.iter().copied().fold(f64::MIN, f64::max));
                let (fill, _) = named_color(node.get("color").and_then(Value::as_str).unwrap_or("blue"));
                let mut bars = div().flex_none().w(px(number("width").unwrap_or(100.0) as f32)).h(px(14.)).flex().flex_row().items_end().rounded_sm().overflow_hidden().bg(rgb(RAISED));
                for value in &values {
                    let ratio = if high > low { ((value - low) / (high - low)).clamp(0.0, 1.0) as f32 } else { 0.0 };
                    bars = bars.child(div().flex_1().h(gpui::relative(ratio.max(0.04))).bg(rgb(fill)));
                }
                bars.into_any_element()
            }
            // ---- v0.1
            "spacer" => div().flex_1().into_any_element(),
            "badge" => badge(&text("text"), node.get("color").and_then(Value::as_str).unwrap_or("gray")).into_any_element(),
            "value" => {
                // a read-only labelled value, in line with the editable rows
                let shown = div().flex_1().overflow_hidden().font_family("Menlo").text_xs().child(SharedString::from(text("text")));
                let shown = match node.get("style").and_then(Value::as_str) {
                    Some("live") => shown.text_color(rgb(0x7ee787)),
                    Some("warn") => shown.text_color(rgb(0xd29922)),
                    Some("dim") => shown.text_color(rgb(DIM)),
                    _ => shown,
                };
                div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(shown).children(badges_of(node)).into_any_element()
            }
            "section" => {
                let slot = (view.clone(), id.clone());
                let open = self.widgets.sections.get(&slot).copied().unwrap_or_else(|| node.get("open").and_then(Value::as_bool).unwrap_or(true));
                let (view_key, event_id) = (view.clone(), id.clone());
                let title = div()
                    .id(element_id(view, &id, "section"))
                    .flex_1()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap_2()
                    .overflow_hidden()
                    .cursor_pointer()
                    .child(div().flex_none().w(px(10.)).text_xs().text_color(rgb(DIM)).child(if open { "v" } else { ">" }))
                    .child(div().font_weight(gpui::FontWeight::BOLD).child(SharedString::from(text("title"))))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.ui_event(&view_key, &event_id, "toggle", Value::Bool(!open));
                        cx.notify();
                    }));
                // the header's own widgets sit at the right; an open picker among them shows its list under the header
                let mut head = div().flex().flex_row().items_center().gap_2().px_2().h(px(26.)).rounded_sm().bg(rgb(RAISED)).child(title);
                let mut panels = Vec::new();
                for item in node.get("header").and_then(Value::as_array).into_iter().flatten() {
                    if item.get("t").and_then(Value::as_str) == Some("picker") {
                        let item_id = item.get("id").and_then(Value::as_str).unwrap_or("");
                        head = head.child(self.picker_head(view, item_id, item, cx));
                        panels.extend(self.picker_panel(view, item_id, item, window, cx));
                    } else {
                        head = head.child(self.render_tree(view, item, window, cx));
                    }
                }
                let mut block = div().flex().flex_col().gap(px(4.)).child(head).children(panels);
                if open {
                    block = block.child(div().flex().flex_col().gap(gap).pl_2().pb_1().children(children(self, window, cx)));
                }
                block.into_any_element()
            }
            "picker" => {
                let head = self.picker_head(view, &id, node, cx);
                let panel = self.picker_panel(view, &id, node, window, cx);
                let row = div().flex().flex_row().items_center().gap_2();
                let row = match node.get("label").and_then(Value::as_str) {
                    Some(label) => row.child(Self::label(label)).child(head),
                    None => row.child(head),
                };
                div().flex().flex_col().gap(px(2.)).child(row).children(panel).into_any_element()
            }
            "vector" => {
                let numbers: Vec<f64> = node.get("value").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
                let custom: Vec<String> = node.get("labels").and_then(Value::as_array).map(|a| a.iter().map(text_of).collect()).unwrap_or_default();
                let labels: Vec<&str> = if custom.is_empty() { vec!["X", "Y", "Z", "W"] } else { custom.iter().map(String::as_str).collect() };
                let boxes = self.vector_boxes(view, &id, node, &numbers, &labels, (0.01, f64::MIN, f64::MAX), window, cx);
                div().flex().flex_row().items_center().gap_1().child(Self::label(&text("label"))).children(boxes).into_any_element()
            }
            "color" => {
                // a swatch with its hex; a click opens the picker (saturation / value square, hue, alpha, hex, numbers)
                let numbers: Vec<f64> = node.get("value").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
                let rgb3 = [numbers.first().copied().unwrap_or(0.0), numbers.get(1).copied().unwrap_or(0.0), numbers.get(2).copied().unwrap_or(0.0)];
                let hex = hex_of(rgb3);
                let slot = (view.clone(), id.clone());
                let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
                let toggle_slot = slot.clone();
                let anchor = self.anchor(&slot);
                let swatch = div()
                    .id(element_id(view, &id, "swatch"))
                    .relative()
                    .flex_none()
                    .w(px(44.))
                    .h(px(20.))
                    .rounded_sm()
                    .border_1()
                    .border_color(rgb(if open { ACCENT } else { LINE }))
                    .bg(rgb(hex))
                    .cursor_pointer()
                    .child(anchor)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.widgets.toggle_popup(toggle_slot.clone());
                        window.focus(&this.focus, cx);
                        cx.notify();
                    }));
                let mut row = div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(swatch).child(div().font_family("Menlo").text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("#{hex:06x}"))));
                if !open {
                    self.widgets.hsv.remove(&slot);
                    // scripts and plugins may still change the numbers of a closed colour
                    self.widgets.vectors.insert(slot.clone(), numbers.clone());
                } else {
                    // the hue and saturation being picked survive a colour that has none (grey, black)
                    let hsv = match self.widgets.hsv.get(&slot).copied() {
                        Some(kept) if hex_of(hsv_to_rgb(kept[0], kept[1], kept[2])) == hex => kept,
                        _ => rgb_to_hsv(rgb3[0], rgb3[1], rgb3[2]),
                    };
                    self.widgets.hsv.insert(slot.clone(), hsv);
                    let alpha = numbers.get(3).copied();
                    let mut panel = div().flex().flex_col().gap_2().p_1().w(px(236.));
                    // one draggable strip: its bounds are remembered, the pointer's place in it goes to color_drag
                    let mut strip = |this: &mut Shell, part: &'static str, height: f32, cx: &mut Context<Shell>| {
                        let cell = this.widgets.anchors.entry((view.clone(), format!("{id}#{part}"))).or_default().clone();
                        let capture = cell.clone();
                        let send = {
                            let (view, id) = (view.clone(), id.clone());
                            move |this: &mut Shell, position: gpui::Point<Pixels>| {
                                let b = cell.get();
                                if b.size.width > px(0.) && b.size.height > px(0.) {
                                    this.color_drag(&view, &id, part, (f32::from(position.x - b.origin.x) / f32::from(b.size.width)) as f64, (f32::from(position.y - b.origin.y) / f32::from(b.size.height)) as f64);
                                }
                            }
                        };
                        let moved = send.clone();
                        div()
                            .id(element_id(view, &id, part))
                            .relative()
                            .w_full()
                            .h(px(height))
                            .rounded_sm()
                            .overflow_hidden()
                            .cursor_pointer()
                            .child(canvas(move |bounds, _, _| capture.set(bounds), |_, _, _, _| {}).absolute().size_full())
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                    send(this, event.position);
                                    cx.notify();
                                }),
                            )
                            .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                                if event.pressed_button == Some(MouseButton::Left) {
                                    moved(this, event.position);
                                    cx.notify();
                                }
                            }))
                    };
                    let hue_rgb = hex_of(hsv_to_rgb(hsv[0], 1.0, 1.0));
                    let stop = |color: gpui::Rgba, at: f32| gpui::linear_color_stop(color, at);
                    let knob = |x: f64, y: f64| div().absolute().left(gpui::relative(x as f32)).top(gpui::relative(y as f32)).ml(px(-5.)).mt(px(-5.)).size(px(10.)).rounded_full().border_2().border_color(rgb(0xffffff)).shadow_md();
                    let mark = |x: f64| div().absolute().left(gpui::relative(x as f32)).top_0().ml(px(-2.)).w(px(4.)).h_full().rounded_sm().border_1().border_color(rgb(0x000000)).bg(rgb(0xffffff));
                    let sv = strip(self, "sv", 132.0, cx)
                        .bg(rgb(hue_rgb))
                        .child(div().absolute().size_full().bg(gpui::linear_gradient(90., stop(rgba(0xffffffff), 0.), stop(rgba(0xffffff00), 1.))))
                        .child(div().absolute().size_full().bg(gpui::linear_gradient(180., stop(rgba(0x00000000), 0.), stop(rgba(0x000000ff), 1.))))
                        .child(knob(hsv[1], 1.0 - hsv[2]));
                    let mut hue = strip(self, "hue", 14.0, cx).flex().flex_row();
                    for segment in 0..6 {
                        let (from, to) = (hex_of(hsv_to_rgb(segment as f64 / 6.0, 1.0, 1.0)), hex_of(hsv_to_rgb((segment + 1) as f64 / 6.0, 1.0, 1.0)));
                        hue = hue.child(div().flex_1().h_full().bg(gpui::linear_gradient(90., stop(rgb(from), 0.), stop(rgb(to), 1.))));
                    }
                    panel = panel.child(sv).child(hue.child(mark(hsv[0])));
                    if let Some(alpha) = alpha {
                        let solid = rgba((hex << 8) | 0xff);
                        let clear = rgba(hex << 8);
                        panel = panel.child(strip(self, "alpha", 14.0, cx).bg(rgb(0x808080)).child(div().absolute().size_full().bg(gpui::linear_gradient(90., stop(clear, 0.), stop(solid, 1.)))).child(mark(alpha)));
                    }
                    let hex_text = match alpha {
                        Some(a) => format!("#{hex:06x}{:02x}", (a.clamp(0.0, 1.0) * 255.0).round() as u32),
                        None => format!("#{hex:06x}"),
                    };
                    let hex_box = self.text_box(view, &format!("{id}#hex"), &hex_text, window, cx);
                    panel = panel.child(div().flex().flex_row().items_center().gap_2().child(div().flex_none().w(px(30.)).h(px(22.)).rounded_sm().border_1().border_color(rgb(LINE)).bg(rgb(hex))).child(div().flex_none().text_xs().text_color(rgb(DIM)).child("Hex")).child(hex_box));
                    let boxes = self.vector_boxes(view, &id, node, &numbers, &["R", "G", "B", "A"], (0.005, 0.0, 1.0), window, cx);
                    panel = panel.child(div().flex().flex_row().flex_wrap().items_center().gap_1().children(boxes));
                    row = row.child(self.popup(&slot, panel, 250.0 + if alpha.is_some() { 22.0 } else { 0.0 }, window, cx));
                }
                row.into_any_element()
            }
            // a widget this editor does not know yet: shown as what it is, with whatever it contains
            other => div()
                .flex()
                .flex_col()
                .gap_1()
                .px_2()
                .py_1()
                .rounded_sm()
                .border_1()
                .border_dashed()
                .border_color(rgb(LINE))
                .child(div().text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("[{other}{}] not drawn by this editor version", if id.is_empty() { String::new() } else { format!(" #{id}") }))))
                .children(children(self, window, cx))
                .into_any_element(),
        }
    }
}

/// The picture a `live` node's file holds.
fn live_frame(bytes: Vec<u8>) -> Option<std::sync::Arc<gpui::RenderImage>> {
    let side = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let (w, h) = (side(0)?, side(4)?);
    let size = (w as usize).checked_mul(h as usize)?.checked_mul(4)?;
    if w == 0 || h == 0 || w > 4096 || h > 4096 || bytes.len() != 8 + size {
        return None;
    }
    let buffer = image::RgbaImage::from_raw(w, h, bytes[8..].to_vec())?;
    Some(std::sync::Arc::new(gpui::RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)])))
}
