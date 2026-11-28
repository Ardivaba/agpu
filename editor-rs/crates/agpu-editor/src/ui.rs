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
use gpui::{AnyElement, Bounds, Context, FocusHandle, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, SharedString, Window, canvas, div, prelude::*, px, rgb};
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

pub struct FieldState {
    /// What the field shows: the user's text while they type.
    pub text: String,
    /// The cursor, in characters from the start.
    pub cursor: usize,
    /// The value the plugin's tree last gave: a different one replaces `text`.
    seen: String,
    pub focus: FocusHandle,
}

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
    fields: HashMap<(ViewKey, String), FieldState>,
    /// The one dropdown, picker or colour that is open.
    open_dropdown: Option<(ViewKey, String)>,
    tracks: HashMap<(ViewKey, String), Rc<Cell<Bounds<Pixels>>>>,
    /// Sections the user opened or closed (the tree's `open` is only the start).
    sections: HashMap<(ViewKey, String), bool>,
    /// Every number on screen that can be scrubbed, by view and "id" or "id#index" (as of the last frame).
    scrubbable: HashMap<(ViewKey, String), ScrubInfo>,
    /// The numbers of each `vector` / `color` on screen: one of them changing sends the whole array.
    vectors: HashMap<(ViewKey, String), Vec<f64>>,
    /// The first option each open picker shows: Enter in its search box picks it.
    picker_first: HashMap<(ViewKey, String), Value>,
    scrub: Option<Scrub>,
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
    /// A key into a field (from the keyboard, or a test's script): edits the text at the cursor and tells the plugin.
    /// `key` is GPUI's key name ("backspace", "left", "enter", ...), `typed` the character it produces, if any.
    pub fn field_key(&mut self, view: &ViewKey, id: &str, key: &str, typed: Option<&str>) {
        let Some(field) = self.widgets.fields.get_mut(&(view.clone(), id.to_string())) else { return };
        let mut chars: Vec<char> = field.text.chars().collect();
        field.cursor = field.cursor.min(chars.len());
        let mut changed = false;
        match key {
            "backspace" if field.cursor > 0 => {
                chars.remove(field.cursor - 1);
                field.cursor -= 1;
                changed = true;
            }
            "delete" if field.cursor < chars.len() => {
                chars.remove(field.cursor);
                changed = true;
            }
            "left" => field.cursor = field.cursor.saturating_sub(1),
            "right" => field.cursor = (field.cursor + 1).min(chars.len()),
            "home" => field.cursor = 0,
            "end" => field.cursor = chars.len(),
            "enter" => {
                let text = field.text.clone();
                self.field_commit(view, id, "submit", text);
                return;
            }
            "backspace" | "delete" | "tab" | "escape" | "up" | "down" => {}
            _ => {
                if let Some(typed) = typed.filter(|t| !t.is_empty() && !t.chars().any(char::is_control)) {
                    for c in typed.chars() {
                        chars.insert(field.cursor, c);
                        field.cursor += 1;
                    }
                    changed = true;
                }
            }
        }
        if changed {
            field.text = chars.into_iter().collect();
            let text = field.text.clone();
            self.field_commit(view, id, "change", text);
        }
    }

    /// A field's text goes to its owner. A number field sends a number, and only on Enter.
    fn field_commit(&mut self, view: &ViewKey, id: &str, kind: &str, text: String) {
        if let Some(picker) = id.strip_suffix("#search") {
            // a picker's search box filters its list here; Enter picks the first option left
            if kind == "submit" {
                if let Some(value) = self.widgets.picker_first.get(&(view.clone(), picker.to_string())).cloned() {
                    self.widgets.open_dropdown = None;
                    self.ui_event(view, picker, "change", value);
                }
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
                self.widgets.open_dropdown = if self.widgets.open_dropdown.as_ref() == Some(&slot) { None } else { Some(slot) };
                true
            }
            // a choice made closes the list it was made in (a click did so already; a script's event does here)
            "change" if self.widgets.open_dropdown.as_ref() == Some(&slot) && !self.widgets.vectors.contains_key(&slot) => {
                self.widgets.open_dropdown = None;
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

    /// The head of a picker: a button that opens its list.
    fn picker_head(&self, view: &ViewKey, id: &str, node: &Value, cx: &mut Context<Self>) -> AnyElement {
        let slot = (view.clone(), id.to_string());
        let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
        let wide = node.get("label").is_some() || node.get("wide").and_then(Value::as_bool).unwrap_or(false);
        div()
            .id(element_id(view, id, "picker"))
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
            .child(SharedString::from(node.get("text").map(text_of).unwrap_or_default()))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.widgets.open_dropdown = if this.widgets.open_dropdown.as_ref() == Some(&slot) { None } else { Some(slot.clone()) };
                cx.notify();
            }))
            .into_any_element()
    }

    /// The open list of a picker: a search box (unless `search` is false) and the options it leaves.
    fn picker_panel(&mut self, view: &ViewKey, id: &str, node: &Value, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let slot = (view.clone(), id.to_string());
        if self.widgets.open_dropdown.as_ref() != Some(&slot) {
            return None;
        }
        let search = node.get("search").and_then(Value::as_bool).unwrap_or(true);
        let search_id = format!("{id}#search");
        let mut panel = div().flex().flex_col().gap(px(2.)).p_1().rounded_sm().bg(rgb(0x0f1114)).border_1().border_color(rgb(ACCENT));
        let mut query = String::new();
        if search {
            let input = self.text_box(view, &search_id, "", window, cx);
            query = self.widgets.fields.get(&(view.clone(), search_id.clone())).map(|f| f.text.to_lowercase()).unwrap_or_default();
            let hint = node.get("placeholder").and_then(Value::as_str).unwrap_or("search");
            panel = panel.child(div().flex().flex_row().items_center().gap_2().child(div().flex_none().text_color(rgb(DIM)).child(SharedString::from(hint.to_string()))).child(input));
        }
        let mut shown = 0;
        self.widgets.picker_first.remove(&slot);
        for (index, option) in node.get("options").and_then(Value::as_array).into_iter().flatten().enumerate() {
            let text = option_text(option);
            let detail = option.get("detail").and_then(Value::as_str).unwrap_or("").to_string();
            let badge_text = option.get("badge").and_then(Value::as_str).unwrap_or("");
            let haystack = format!("{text} {detail} {badge_text}").to_lowercase();
            if !query.split_whitespace().all(|word| haystack.contains(word)) {
                continue;
            }
            let value = option.get("value").cloned().unwrap_or_else(|| Value::String(text.clone()));
            if shown == 0 {
                self.widgets.picker_first.insert(slot.clone(), value.clone());
            }
            shown += 1;
            if shown > 40 {
                panel = panel.child(div().px_2().text_color(rgb(DIM)).child("... type to narrow the list"));
                break;
            }
            let (view_key, event_id) = (view.clone(), id.to_string());
            panel = panel.child(
                div()
                    .id(element_id(view, id, &format!("pick-{index}")))
                    .px_2()
                    .h(px(22.))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap_2()
                    .rounded_sm()
                    .when(shown == 1 && search, |d| d.bg(rgb(RAISED)))
                    .hover(|d| d.bg(rgb(ACCENT)))
                    .cursor_pointer()
                    .child(div().flex_none().whitespace_nowrap().child(SharedString::from(text)))
                    .child(div().flex_1().min_w(px(0.)).overflow_hidden().whitespace_nowrap().text_color(rgb(DIM)).text_xs().child(SharedString::from(detail)))
                    .children(badges_of(option))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.widgets.open_dropdown = None;
                        this.ui_event(&view_key, &event_id, "change", value.clone());
                        cx.notify();
                    })),
            );
        }
        if shown == 0 {
            panel = panel.child(div().px_2().text_color(rgb(DIM)).child("nothing matches"));
        }
        Some(panel.into_any_element())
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

    /// The editable text box of `field` and `number`. `state_id` keys its state; `value` is what the tree says.
    fn text_box(&mut self, view: &ViewKey, state_id: &str, value: &str, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let slot = (view.clone(), state_id.to_string());
        let field = self.widgets.fields.entry(slot).or_insert_with(|| FieldState { text: value.to_string(), cursor: value.chars().count(), seen: value.to_string(), focus: cx.focus_handle() });
        let focused = field.focus.is_focused(window);
        if field.seen != value {
            // the plugin's value changed: show it, unless the user is typing here (their text wins until they leave)
            field.seen = value.to_string();
            if !focused {
                field.text = value.to_string();
                field.cursor = field.text.chars().count();
            }
        }
        let cursor = field.cursor.min(field.text.chars().count());
        let before: String = field.text.chars().take(cursor).collect();
        let after: String = field.text.chars().skip(cursor).collect();
        let focus = field.focus.clone();
        let (key_view, key_id) = (view.clone(), state_id.to_string());
        let (click_view, click_id) = (view.clone(), state_id.to_string());
        div()
            .id(element_id(view, state_id, "box"))
            .track_focus(&focus)
            .flex_1()
            .min_w(px(40.))
            .h(px(24.))
            .px_2()
            .flex()
            .flex_row()
            .items_center()
            .rounded_sm()
            .bg(rgb(0x0f1114))
            .border_1()
            .border_color(rgb(if focused { ACCENT } else { LINE }))
            .overflow_hidden()
            .cursor_text()
            .child(SharedString::from(before))
            .when(focused, |d| d.child(div().flex_none().w(px(1.)).h(px(14.)).bg(rgb(TEXT))))
            .child(SharedString::from(after))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, _: &MouseDownEvent, window, cx| {
                    if let Some(field) = this.widgets.fields.get_mut(&(click_view.clone(), click_id.clone())) {
                        window.focus(&field.focus, cx);
                        field.cursor = field.text.chars().count();
                    }
                    cx.notify();
                }),
            )
            .on_key_down(cx.listener(move |this, event: &KeyDownEvent, _, cx| {
                if event.keystroke.modifiers.platform || event.keystroke.modifiers.control {
                    return; // shortcuts are the window's
                }
                this.field_key(&key_view, &key_id, &event.keystroke.key, event.keystroke.key_char.as_deref());
                cx.stop_propagation();
                cx.notify();
            }))
            .into_any_element()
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
                let input = self.text_box(view, &id, &text("value"), window, cx);
                // a hint shows while the box is empty
                let empty = self.widgets.fields.get(&(view.clone(), id.clone())).is_some_and(|f| f.text.is_empty());
                let input = match node.get("placeholder").and_then(Value::as_str).filter(|_| empty) {
                    Some(hint) => div().flex_1().relative().flex().child(input).child(div().absolute().left(px(10.)).top(px(3.)).text_color(rgb(DIM)).child(SharedString::from(hint.to_string()))).into_any_element(),
                    None => input,
                };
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
                div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(bar).child(div().flex_none().w(px(44.)).text_color(rgb(DIM)).child(SharedString::from(text("value")))).into_any_element()
            }
            "dropdown" => {
                let slot = (view.clone(), id.clone());
                let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
                let toggle_slot = slot.clone();
                let head = div()
                    .id(element_id(view, &id, "dropdown"))
                    .flex_1()
                    .h(px(24.))
                    .px_2()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .rounded_sm()
                    .bg(rgb(RAISED))
                    .cursor_pointer()
                    .child(SharedString::from(text("value")))
                    .child(div().text_color(rgb(DIM)).child(if open { "^" } else { "v" }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.widgets.open_dropdown = if this.widgets.open_dropdown.as_ref() == Some(&toggle_slot) { None } else { Some(toggle_slot.clone()) };
                        cx.notify();
                    }));
                let mut column = div().flex().flex_col().gap(px(2.)).child(div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(head));
                if open {
                    // the options open in place, under the head (a floating menu is the next step)
                    let current = text("value");
                    for (index, option) in node.get("options").and_then(Value::as_array).into_iter().flatten().enumerate() {
                        let option = text_of(option);
                        let (view_key, event_id, chosen) = (view.clone(), id.clone(), option.clone());
                        column = column.child(
                            div()
                                .id(element_id(view, &id, &format!("option-{index}")))
                                .ml(px(86.))
                                .px_2()
                                .h(px(22.))
                                .flex()
                                .items_center()
                                .rounded_sm()
                                .bg(rgb(if option == current { ACCENT } else { BG }))
                                .hover(|d| d.bg(rgb(RAISED)))
                                .cursor_pointer()
                                .child(SharedString::from(option))
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.widgets.open_dropdown = None;
                                    this.ui_event(&view_key, &event_id, "change", Value::String(chosen.clone()));
                                    cx.notify();
                                })),
                        );
                    }
                }
                column.into_any_element()
            }
            "list" => {
                // `selected`: an index or several; an item: a string or {text, detail?, badge?, color?, badges?}
                let selected: Vec<u64> = match node.get("selected") {
                    Some(Value::Array(list)) => list.iter().filter_map(Value::as_u64).collect(),
                    Some(one) => one.as_u64().into_iter().collect(),
                    None => Vec::new(),
                };
                let multi = node.get("multi").and_then(Value::as_bool).unwrap_or(false);
                let mut column = div().flex().flex_col();
                for (index, item) in node.get("items").and_then(Value::as_array).into_iter().flatten().enumerate() {
                    let (view_key, event_id) = (view.clone(), id.clone());
                    let is_selected = selected.contains(&(index as u64));
                    let detail = item.get("detail").and_then(Value::as_str).unwrap_or("").to_string();
                    column = column.child(
                        div()
                            .id(element_id(view, &id, &format!("item-{index}")))
                            .px_2()
                            .py(px(2.))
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
                column.into_any_element()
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
                // a swatch; a click opens its numbers (0..1) under it
                let numbers: Vec<f64> = node.get("value").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
                let channel = |i: usize| (numbers.get(i).copied().unwrap_or(0.0).clamp(0.0, 1.0) * 255.0).round() as u32;
                let hex = (channel(0) << 16) | (channel(1) << 8) | channel(2);
                let slot = (view.clone(), id.clone());
                let open = self.widgets.open_dropdown.as_ref() == Some(&slot);
                let swatch = div()
                    .id(element_id(view, &id, "swatch"))
                    .flex_none()
                    .w(px(44.))
                    .h(px(20.))
                    .rounded_sm()
                    .border_1()
                    .border_color(rgb(if open { ACCENT } else { LINE }))
                    .bg(rgb(hex))
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.widgets.open_dropdown = if this.widgets.open_dropdown.as_ref() == Some(&slot) { None } else { Some(slot.clone()) };
                        cx.notify();
                    }));
                let mut column = div().flex().flex_col().gap(px(2.)).child(
                    div().flex().flex_row().items_center().gap_2().child(Self::label(&text("label"))).child(swatch).child(div().font_family("Menlo").text_xs().text_color(rgb(DIM)).child(SharedString::from(format!("#{hex:06x}")))),
                );
                if open {
                    let boxes = self.vector_boxes(view, &id, node, &numbers, &["R", "G", "B", "A"], (0.005, 0.0, 1.0), window, cx);
                    column = column.child(div().flex().flex_row().items_center().gap_1().pl(px(86.)).children(boxes));
                }
                column.into_any_element()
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
