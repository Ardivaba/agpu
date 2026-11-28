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
use gpui::{AnyElement, Bounds, Context, FocusHandle, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, Pixels, SharedString, Window, canvas, div, prelude::*, px, rgb};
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

#[derive(Default)]
pub struct WidgetStates {
    fields: HashMap<(ViewKey, String), FieldState>,
    open_dropdown: Option<(ViewKey, String)>,
    tracks: HashMap<(ViewKey, String), Rc<Cell<Bounds<Pixels>>>>,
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
        match id.strip_suffix("#number") {
            Some(number_id) => {
                if kind == "submit" {
                    if let Ok(value) = text.trim().parse::<f64>() {
                        self.ui_event(view, number_id, "change", json!(value));
                    }
                }
            }
            None => self.ui_event(view, id, kind, Value::String(text)),
        }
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
                    .child(SharedString::from(text("text")))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.ui_event(&view_key, &event_id, "click", Value::Null);
                        cx.notify();
                    }))
                    .into_any_element()
            }
            "toggle" => {
                let on = node.get("value").and_then(Value::as_bool).unwrap_or(false);
                let view_key = view.clone();
                let event_id = id.clone();
                div()
                    .id(element_id(view, &id, "toggle"))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap_2()
                    .cursor_pointer()
                    .child(div().flex_none().w(px(30.)).h(px(16.)).rounded_full().bg(rgb(if on { ACCENT } else { RAISED })).flex().items_center().when(on, |d| d.justify_end()).px(px(2.)).child(div().size(px(12.)).rounded_full().bg(rgb(TEXT))))
                    .child(SharedString::from(text("text")))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.ui_event(&view_key, &event_id, "change", Value::Bool(!on));
                        cx.notify();
                    }))
                    .into_any_element()
            }
            "field" => {
                let input = self.text_box(view, &id, &text("value"), window, cx);
                let row = div().flex().flex_row().items_center().gap_2();
                match node.get("label").and_then(Value::as_str) {
                    Some(label) => row.child(Self::label(label)).child(input),
                    None => row.child(input),
                }
                .into_any_element()
            }
            "number" => {
                let value = number("value").unwrap_or(0.0);
                let step = number("step").unwrap_or(1.0);
                let clamp = |v: f64| v.max(number("min").unwrap_or(f64::MIN)).min(number("max").unwrap_or(f64::MAX));
                let input = self.text_box(view, &format!("{id}#number"), &text("value"), window, cx);
                let down = self.small_button(view, &id, "down", "-", (id.clone(), "change", json!(clamp(value - step))), cx);
                let up = self.small_button(view, &id, "up", "+", (id.clone(), "change", json!(clamp(value + step))), cx);
                div().flex().flex_row().items_center().gap_1().child(Self::label(&text("label"))).child(input).child(down).child(up).into_any_element()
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
                let selected = node.get("selected").and_then(Value::as_u64);
                let mut column = div().flex().flex_col();
                for (index, item) in node.get("items").and_then(Value::as_array).into_iter().flatten().enumerate() {
                    let (view_key, event_id) = (view.clone(), id.clone());
                    let is_selected = selected == Some(index as u64);
                    column = column.child(
                        div()
                            .id(element_id(view, &id, &format!("item-{index}")))
                            .px_2()
                            .py(px(2.))
                            .rounded_sm()
                            .cursor_pointer()
                            .when(is_selected, |d| d.bg(rgb(ACCENT)))
                            .when(!is_selected, |d| d.hover(|d| d.bg(rgb(RAISED))))
                            .child(SharedString::from(text_of(item)))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.ui_event(&view_key, &event_id, "select", json!(index));
                                cx.notify();
                            })),
                    );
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
