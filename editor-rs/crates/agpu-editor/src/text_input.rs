//! The editor's one text box (see [`TextInput`]).
#![allow(clippy::too_many_arguments)]
use std::ops::Range;

use gpui::{
    App, Bounds, ClipboardItem, Context, CursorStyle, ElementId, ElementInputHandler, Entity, EntityInputHandler, FocusHandle, Focusable, GlobalElementId, KeyBinding, LayoutId, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, PaintQuad, Pixels, Point, ShapedLine, SharedString, Style, TextRun, UTF16Selection, UnderlineStyle, Window, actions, div, fill, point, prelude::*, px, relative, rgb, rgba, size,
};
use unicode_segmentation::*;

actions!(
    text_input,
    [
        Backspace,
        Delete,
        Left,
        Right,
        SelectLeft,
        SelectRight,
        SelectAll,
        Home,
        End,
        ShowCharacterPalette,
        Paste,
        Cut,
        Copy,
        Undo,
        Redo,
        WordLeft,
        WordRight,
        SelectWordLeft,
        SelectWordRight,
        SelectHome,
        SelectEnd,
        DeleteWordLeft,
        DeleteToStart,
        LineUp,
        LineDown,
        Submit,
        Cancel,
    ]
);

#[derive(Clone, Copy, Debug, PartialEq)]
enum EditKind {
    Typing,
    Deleting,
    Other,
}

/// What an input tells its owner (taken once a frame with [`TextInput::take_events`]).
#[derive(Clone, Debug, PartialEq)]
pub enum InputEvent {
    /// The text changed (typing, paste, cut, undo).
    Change(String),
    /// Enter.
    Submit(String),
    /// Escape.
    Cancel,
}

thread_local! {
    static SCRIPT_CLIPBOARD: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
    static TYPING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// True once after a key went to a focused text input: the window's own key handlers (game keys, single-letter
/// shortcuts) leave that key alone. The input cannot stop the key itself: the input method must still get it.
pub fn typing() -> bool {
    TYPING.with(|t| t.replace(false))
}

/// The keys of every text input. Call once at start.
pub fn bind_keys(cx: &mut App) {
    let c = Some("TextInput");
    cx.bind_keys([
        KeyBinding::new("backspace", Backspace, c),
        KeyBinding::new("delete", Delete, c),
        KeyBinding::new("left", Left, c),
        KeyBinding::new("right", Right, c),
        KeyBinding::new("shift-left", SelectLeft, c),
        KeyBinding::new("shift-right", SelectRight, c),
        KeyBinding::new("alt-left", WordLeft, c),
        KeyBinding::new("alt-right", WordRight, c),
        KeyBinding::new("alt-shift-left", SelectWordLeft, c),
        KeyBinding::new("alt-shift-right", SelectWordRight, c),
        KeyBinding::new("alt-backspace", DeleteWordLeft, c),
        KeyBinding::new("cmd-backspace", DeleteToStart, c),
        KeyBinding::new("cmd-a", SelectAll, c),
        KeyBinding::new("cmd-v", Paste, c),
        KeyBinding::new("cmd-c", Copy, c),
        KeyBinding::new("cmd-x", Cut, c),
        KeyBinding::new("cmd-z", Undo, c),
        KeyBinding::new("cmd-shift-z", Redo, c),
        KeyBinding::new("home", Home, c),
        KeyBinding::new("end", End, c),
        KeyBinding::new("cmd-left", Home, c),
        KeyBinding::new("cmd-right", End, c),
        KeyBinding::new("up", LineUp, c),
        KeyBinding::new("down", LineDown, c),
        KeyBinding::new("shift-home", SelectHome, c),
        KeyBinding::new("shift-end", SelectEnd, c),
        KeyBinding::new("cmd-shift-left", SelectHome, c),
        KeyBinding::new("cmd-shift-right", SelectEnd, c),
        KeyBinding::new("enter", Submit, c),
        KeyBinding::new("escape", Cancel, c),
        KeyBinding::new("ctrl-cmd-space", ShowCharacterPalette, c),
    ]);
}

/// The editor's one text box: a line of text with a cursor, a selection (keys and the pointer), the clipboard, undo
/// and redo of its own, and input-method composition (GPUI's `EntityInputHandler`). Every text box of the editor is
/// one of these: the UI vocabulary's `field` and number boxes (ui.rs), the project pages' fields (welcome.rs).
/// Adapted from GPUI's examples/input.rs (Apache-2.0).
pub struct TextInput {
    focus_handle: FocusHandle,
    content: SharedString,
    placeholder: SharedString,
    /// The value its owner last gave: a different one replaces the text, unless the user is typing here.
    seen: String,
    events: Vec<InputEvent>,
    undo: Vec<(SharedString, Range<usize>)>,
    redo: Vec<(SharedString, Range<usize>)>,
    undo_at: Option<std::time::Instant>,
    /// What the last edit was (typing / deleting merge into one undo step while they go on; anything else is a step).
    last_edit: EditKind,
    /// How far the text is shifted left so the cursor stays in the box.
    scroll: Pixels,
    /// The box's height in points (24 in panels, 30 on the project pages).
    pub height: f32,
    /// Up / Down are not the box's (the palette's list moves with them): they go on to the window.
    pub arrows_out: bool,
    selected_range: Range<usize>,
    selection_reversed: bool,
    marked_range: Option<Range<usize>>,
    last_layout: Option<ShapedLine>,
    last_bounds: Option<Bounds<Pixels>>,
    is_selecting: bool,
}

impl TextInput {
    fn left(&mut self, _: &Left, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.previous_boundary(self.cursor_offset()), window, cx);
        } else {
            self.move_to(self.selected_range.start, window, cx)
        }
    }

    fn right(&mut self, _: &Right, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.next_boundary(self.selected_range.end), window, cx);
        } else {
            self.move_to(self.selected_range.end, window, cx)
        }
    }

    fn select_left(&mut self, _: &SelectLeft, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.previous_boundary(self.cursor_offset()), window, cx);
    }

    fn select_right(&mut self, _: &SelectRight, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.next_boundary(self.cursor_offset()), window, cx);
    }

    fn select_all(&mut self, _: &SelectAll, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
        self.select_to(self.content.len(), window, cx)
    }

    fn home(&mut self, _: &Home, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
    }

    fn end(&mut self, _: &End, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.content.len(), window, cx);
    }

    fn backspace(&mut self, _: &Backspace, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() && self.cursor_offset() == 0 {
            window.play_system_bell();
            return;
        }
        self.act("backspace", window, cx)
    }

    fn delete(&mut self, _: &Delete, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() && self.cursor_offset() == self.content.len() {
            window.play_system_bell();
            return;
        }
        self.act("delete", window, cx)
    }

    fn on_mouse_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.is_selecting = true;
        window.request_virtual_keyboard();

        let at = self.index_for_mouse_position(event.position);
        if event.modifiers.shift {
            self.select_to(at, window, cx);
        } else if event.click_count >= 3 {
            // a third click: the whole line
            self.is_selecting = false;
            self.set_selection(0..self.content.len());
            cx.notify();
        } else if event.click_count == 2 {
            // a double click: the word under the pointer
            self.is_selecting = false;
            let word = self.word_at(at);
            self.set_selection(word);
            cx.notify();
        } else {
            self.move_to(at, window, cx)
        }
    }

    fn on_mouse_up(&mut self, _: &MouseUpEvent, _window: &mut Window, _: &mut Context<Self>) {
        self.is_selecting = false;
    }

    fn on_mouse_move(
        &mut self,
        event: &MouseMoveEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.is_selecting {
            self.select_to(self.index_for_mouse_position(event.position), window, cx);
        }
    }

    fn show_character_palette(
        &mut self,
        _: &ShowCharacterPalette,
        window: &mut Window,
        _: &mut Context<Self>,
    ) {
        window.show_character_palette();
    }

    fn paste(&mut self, _: &Paste, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.replace_text_in_range(None, &text.replace("\n", " "), window, cx);
        }
    }

    fn copy(&mut self, _: &Copy, _: &mut Window, cx: &mut Context<Self>) {
        if !self.selected_range.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(
                self.content[self.selected_range.clone()].to_string(),
            ));
        }
    }
    fn cut(&mut self, _: &Cut, window: &mut Window, cx: &mut Context<Self>) {
        if !self.selected_range.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(
                self.content[self.selected_range.clone()].to_string(),
            ));
            self.replace_text_in_range(None, "", window, cx)
        }
    }

    fn move_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        self.selected_range = offset..offset;
        self.selection_reversed = false;
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify()
    }

    fn cursor_offset(&self) -> usize {
        if self.selection_reversed {
            self.selected_range.start
        } else {
            self.selected_range.end
        }
    }

    fn index_for_mouse_position(&self, position: Point<Pixels>) -> usize {
        if self.content.is_empty() {
            return 0;
        }

        let (Some(bounds), Some(line)) = (self.last_bounds.as_ref(), self.last_layout.as_ref())
        else {
            return 0;
        };
        if position.y < bounds.top() {
            return 0;
        }
        if position.y > bounds.bottom() {
            return self.content.len();
        }
        line.closest_index_for_x(position.x - bounds.left() + self.scroll)
    }

    fn select_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        if self.selection_reversed {
            self.selected_range.start = offset
        } else {
            self.selected_range.end = offset
        };
        if self.selected_range.end < self.selected_range.start {
            self.selection_reversed = !self.selection_reversed;
            self.selected_range = self.selected_range.end..self.selected_range.start;
        }
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify()
    }

    fn offset_from_utf16(&self, offset: usize) -> usize {
        let mut utf8_offset = 0;
        let mut utf16_count = 0;

        for ch in self.content.chars() {
            if utf16_count >= offset {
                break;
            }
            utf16_count += ch.len_utf16();
            utf8_offset += ch.len_utf8();
        }

        utf8_offset
    }

    fn offset_to_utf16(&self, offset: usize) -> usize {
        let mut utf16_offset = 0;
        let mut utf8_count = 0;

        for ch in self.content.chars() {
            if utf8_count >= offset {
                break;
            }
            utf8_count += ch.len_utf8();
            utf16_offset += ch.len_utf16();
        }

        utf16_offset
    }

    fn range_to_utf16(&self, range: &Range<usize>) -> Range<usize> {
        self.offset_to_utf16(range.start)..self.offset_to_utf16(range.end)
    }

    fn range_from_utf16(&self, range_utf16: &Range<usize>) -> Range<usize> {
        self.offset_from_utf16(range_utf16.start)..self.offset_from_utf16(range_utf16.end)
    }

    fn previous_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .rev()
            .find_map(|(idx, _)| (idx < offset).then_some(idx))
            .unwrap_or(0)
    }

    fn next_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .find_map(|(idx, _)| (idx > offset).then_some(idx))
            .unwrap_or(self.content.len())
    }

}

impl TextInput {
    pub fn new(placeholder: &str, cx: &mut Context<Self>) -> Self {
        TextInput {
            focus_handle: cx.focus_handle(),
            content: "".into(),
            placeholder: placeholder.to_string().into(),
            seen: String::new(),
            events: Vec::new(),
            undo: Vec::new(),
            redo: Vec::new(),
            undo_at: None,
            last_edit: EditKind::Other,
            scroll: px(0.),
            height: 24.0,
            arrows_out: false,
            selected_range: 0..0,
            selection_reversed: false,
            marked_range: None,
            last_layout: None,
            last_bounds: None,
            is_selecting: false,
        }
    }

    pub fn text(&self) -> &str {
        &self.content
    }

    pub fn focus(&self) -> FocusHandle {
        self.focus_handle.clone()
    }

    pub fn selection(&self) -> Range<usize> {
        self.selected_range.clone()
    }

    pub fn set_placeholder(&mut self, text: &str) {
        if self.placeholder.as_ref() != text {
            self.placeholder = text.to_string().into();
        }
    }

    /// Replaces the text (no event, the undo history starts over); the cursor goes to the end.
    pub fn set_text(&mut self, text: &str) {
        self.content = text.to_string().into();
        self.seen = text.to_string();
        self.selected_range = text.len()..text.len();
        self.selection_reversed = false;
        self.marked_range = None;
        self.undo.clear();
        self.redo.clear();
    }

    /// The owner's value this frame: a new one is shown, unless the user is typing here (their text wins until
    /// they leave the box).
    pub fn sync(&mut self, value: &str, focused: bool) {
        if self.seen != value {
            self.seen = value.to_string();
            if !focused && self.content.as_ref() != value {
                self.set_text(value);
            }
        }
    }

    pub fn take_events(&mut self) -> Vec<InputEvent> {
        std::mem::take(&mut self.events)
    }

    fn remember(&mut self, kind: EditKind) {
        // one undo step per burst of typing (or of deleting); a cut, a paste, a replaced selection is a step of its own
        let now = std::time::Instant::now();
        let merges = kind != EditKind::Other && kind == self.last_edit && self.undo_at.is_some_and(|at| now.duration_since(at).as_millis() <= 700);
        self.last_edit = kind;
        if !merges || self.undo.is_empty() {
            self.undo.push((self.content.clone(), self.selected_range.clone()));
            if self.undo.len() > 200 {
                self.undo.remove(0);
            }
        }
        self.undo_at = Some(now);
        self.redo.clear();
    }

    /// The one place the text changes: `range` (bytes) becomes `new_text`, the cursor goes after it.
    fn edit(&mut self, range: Range<usize>, new_text: &str) {
        let kind = if range.is_empty() && !new_text.is_empty() && new_text.chars().count() <= 2 { EditKind::Typing } else { EditKind::Other };
        self.edit_as(range, new_text, kind);
    }

    fn edit_as(&mut self, range: Range<usize>, new_text: &str, kind: EditKind) {
        self.remember(kind);
        // one line: a pasted or composed line break is a space
        let new_text = new_text.replace(['\n', '\r'], " ");
        self.content = (self.content[0..range.start].to_owned() + &new_text + &self.content[range.end..]).into();
        self.selected_range = range.start + new_text.len()..range.start + new_text.len();
        self.selection_reversed = false;
        self.marked_range.take();
        self.events.push(InputEvent::Change(self.content.to_string()));
    }

    /// Typed text without a window (a test's script): replaces the selection like a key press does.
    pub fn insert(&mut self, text: &str) {
        self.edit(self.selected_range.clone(), text);
    }

    /// A key by name without a window (a test's script): the same functions the key bindings run. Returns false
    /// for a key the box does not use.
    pub fn press(&mut self, key: &str) -> bool {
        let cursor = self.cursor_offset();
        let extend = |this: &mut Self, to: usize| {
            if this.selection_reversed { this.selected_range.start = to } else { this.selected_range.end = to };
            if this.selected_range.end < this.selected_range.start {
                this.selection_reversed = !this.selection_reversed;
                this.selected_range = this.selected_range.end..this.selected_range.start;
            }
        };
        match key {
            "backspace" | "delete" | "cmd-backspace" | "alt-backspace" => {
                let range = if !self.selected_range.is_empty() {
                    self.selected_range.clone()
                } else {
                    match key {
                        "backspace" => self.previous_boundary(cursor)..cursor,
                        "delete" => cursor..self.next_boundary(cursor),
                        "alt-backspace" => self.word_left(cursor)..cursor,
                        _ => 0..cursor,
                    }
                };
                if !range.is_empty() {
                    let kind = if self.selected_range.is_empty() && matches!(key, "backspace" | "delete") { EditKind::Deleting } else { EditKind::Other };
                    self.edit_as(range, "", kind);
                }
            }
            "left" => {
                let to = if self.selected_range.is_empty() { self.previous_boundary(cursor) } else { self.selected_range.start };
                self.selected_range = to..to;
            }
            "right" => {
                let to = if self.selected_range.is_empty() { self.next_boundary(cursor) } else { self.selected_range.end };
                self.selected_range = to..to;
            }
            "shift-left" => extend(self, self.previous_boundary(cursor)),
            "shift-right" => extend(self, self.next_boundary(cursor)),
            "alt-left" => {
                let to = self.word_left(cursor);
                self.selected_range = to..to;
            }
            "alt-right" => {
                let to = self.word_right(cursor);
                self.selected_range = to..to;
            }
            "home" | "up" => self.selected_range = 0..0,
            "end" | "down" => self.selected_range = self.content.len()..self.content.len(),
            "shift-home" => extend(self, 0),
            "shift-end" => extend(self, self.content.len()),
            "double-click" => self.selected_range = self.word_at(cursor.saturating_sub(1)),
            "cmd-a" => {
                self.selected_range = 0..self.content.len();
                self.selection_reversed = false;
            }
            // a test's script: a clipboard of the process (the system's belongs to the person at the machine)
            "cmd-c" | "cmd-x" => {
                if !self.selected_range.is_empty() {
                    let text = self.selected_text();
                    SCRIPT_CLIPBOARD.with(|c| *c.borrow_mut() = text);
                    if key == "cmd-x" {
                        self.edit_as(self.selected_range.clone(), "", EditKind::Other);
                    }
                }
            }
            "cmd-v" => {
                let text = SCRIPT_CLIPBOARD.with(|c| c.borrow().clone());
                self.edit_as(self.selected_range.clone(), &text, EditKind::Other);
            }
            "cmd-z" => self.undo_step(),
            "cmd-shift-z" => self.redo_step(),
            "enter" => self.events.push(InputEvent::Submit(self.content.to_string())),
            "escape" => self.events.push(InputEvent::Cancel),
            _ => return false,
        }
        true
    }

    /// The selected text, and what a cut leaves (for the clipboard actions and for tests).
    pub fn selected_text(&self) -> String {
        self.content[self.selected_range.clone()].to_string()
    }

    fn undo_step(&mut self) {
        if let Some((content, selection)) = self.undo.pop() {
            self.redo.push((std::mem::replace(&mut self.content, content), std::mem::replace(&mut self.selected_range, selection)));
            self.marked_range = None;
            self.undo_at = None;
            self.events.push(InputEvent::Change(self.content.to_string()));
        }
    }

    fn redo_step(&mut self) {
        if let Some((content, selection)) = self.redo.pop() {
            self.undo.push((std::mem::replace(&mut self.content, content), std::mem::replace(&mut self.selected_range, selection)));
            self.marked_range = None;
            self.undo_at = None;
            self.events.push(InputEvent::Change(self.content.to_string()));
        }
    }

    /// The word (or the run of spaces / punctuation) around byte `offset`.
    pub fn word_at(&self, offset: usize) -> Range<usize> {
        for (at, word) in self.content.split_word_bound_indices() {
            if offset >= at && offset < at + word.len() {
                return at..at + word.len();
            }
        }
        let end = self.content.len();
        self.content.split_word_bound_indices().last().map(|(at, w)| at..at + w.len()).unwrap_or(end..end)
    }

    /// Selects `range` (bytes, clamped to the text).
    pub fn set_selection(&mut self, range: Range<usize>) {
        let end = self.content.len();
        let (a, b) = (range.start.min(end), range.end.min(end));
        self.selected_range = a.min(b)..a.max(b);
        self.selection_reversed = false;
    }

    fn word_left(&self, offset: usize) -> usize {
        self.content.unicode_word_indices().map(|(at, _)| at).filter(|at| *at < offset).last().unwrap_or(0)
    }

    fn word_right(&self, offset: usize) -> usize {
        self.content.unicode_word_indices().map(|(at, word)| at + word.len()).find(|end| *end > offset).unwrap_or(self.content.len())
    }

    fn after_key(&mut self, window: &Window, cx: &mut Context<Self>) {
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn act(&mut self, key: &str, window: &Window, cx: &mut Context<Self>) {
        self.press(key);
        self.after_key(window, cx);
    }
}

impl EntityInputHandler for TextInput {
    fn text_for_range(
        &mut self,
        range_utf16: Range<usize>,
        actual_range: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<String> {
        let range = self.range_from_utf16(&range_utf16);
        actual_range.replace(self.range_to_utf16(&range));
        Some(self.content[range].to_string())
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        Some(UTF16Selection {
            range: self.range_to_utf16(&self.selected_range),
            reversed: self.selection_reversed,
        })
    }

    fn set_selected_text_range(
        &mut self,
        range_utf16: Range<usize>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.selected_range = self.range_from_utf16(&range_utf16);
        self.selection_reversed = false;
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn text_length_utf16(
        &mut self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        Some(self.content.encode_utf16().count())
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Range<usize>> {
        self.marked_range
            .as_ref()
            .map(|range| self.range_to_utf16(range))
    }

    fn unmark_text(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.marked_range = None;
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = range_utf16
            .as_ref()
            .map(|range_utf16| self.range_from_utf16(range_utf16))
            .or(self.marked_range.clone())
            .unwrap_or(self.selected_range.clone());

        self.edit(range, new_text);
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_range_utf16: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = range_utf16
            .as_ref()
            .map(|range_utf16| self.range_from_utf16(range_utf16))
            .or(self.marked_range.clone())
            .unwrap_or(self.selected_range.clone());

        self.content =
            (self.content[0..range.start].to_owned() + new_text + &self.content[range.end..])
                .into();
        if !new_text.is_empty() {
            self.marked_range = Some(range.start..range.start + new_text.len());
        } else {
            self.marked_range = None;
        }
        let insertion_start_utf16 = self.offset_to_utf16(range.start);
        let inserted_length_utf16 = new_text.encode_utf16().count();
        self.selected_range = new_selected_range_utf16
            .map(|selected| {
                self.range_from_utf16(
                    &(insertion_start_utf16 + selected.start.min(inserted_length_utf16)
                        ..insertion_start_utf16 + selected.end.min(inserted_length_utf16)),
                )
            })
            .unwrap_or_else(|| range.start + new_text.len()..range.start + new_text.len());
        self.selection_reversed = false;

        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let last_layout = self.last_layout.as_ref()?;
        if last_layout.text != self.content {
            return None;
        }
        let range = self.range_from_utf16(&range_utf16);
        Some(Bounds::from_corners(
            point(
                bounds.left() + last_layout.x_for_index(range.start),
                bounds.top(),
            ),
            point(
                bounds.left() + last_layout.x_for_index(range.end),
                bounds.bottom(),
            ),
        ))
    }

    fn selection_bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Bounds<Pixels>> {
        self.bounds_for_range(range_utf16, bounds, window, cx)
            .into_iter()
            .collect()
    }

    fn character_index_for_point(
        &mut self,
        point: gpui::Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        let line_point = self.last_bounds?.localize(&point)?;
        let last_layout = self.last_layout.as_ref()?;

        if last_layout.text != self.content {
            return None;
        }
        let utf8_index = last_layout.closest_index_for_x(line_point.x);
        Some(self.offset_to_utf16(utf8_index))
    }
}

struct TextElement {
    input: Entity<TextInput>,
}

struct PrepaintState {
    line: Option<ShapedLine>,
    cursor: Option<PaintQuad>,
    selection: Option<PaintQuad>,
    scroll: Pixels,
}

impl Element for TextElement {
    type RequestLayoutState = ();
    type PrepaintState = PrepaintState;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size.width = relative(1.).into();
        style.size.height = window.line_height().into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let input = self.input.read(cx);
        let content = input.content.clone();
        let selected_range = input.selected_range.clone();
        let cursor = input.cursor_offset();
        let style = window.text_style();

        let (display_text, text_color) = if content.is_empty() {
            (input.placeholder.clone(), gpui::Hsla::from(rgb(crate::shell::DIM)))
        } else {
            (content, style.color)
        };

        let run = TextRun {
            len: display_text.len(),
            font: style.font(),
            color: text_color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let runs = if let Some(marked_range) = input.marked_range.as_ref() {
            vec![
                TextRun {
                    len: marked_range.start,
                    ..run.clone()
                },
                TextRun {
                    len: marked_range.end - marked_range.start,
                    underline: Some(UnderlineStyle {
                        color: Some(run.color),
                        thickness: px(1.0),
                        wavy: false,
                    }),
                    ..run.clone()
                },
                TextRun {
                    len: display_text.len() - marked_range.end,
                    ..run
                },
            ]
            .into_iter()
            .filter(|run| run.len > 0)
            .collect()
        } else {
            vec![run]
        };

        let font_size = style.font_size.to_pixels(window.rem_size());
        let line = window
            .text_system()
            .shape_line(display_text, font_size, &runs, None);

        let cursor_pos = line.x_for_index(cursor);
        // keep the cursor inside the box
        let width = bounds.size.width;
        let mut scroll = input.scroll.min((line.width - width + px(2.)).max(px(0.)));
        if cursor_pos - scroll > width - px(2.) {
            scroll = cursor_pos - width + px(2.);
        }
        if cursor_pos < scroll {
            scroll = cursor_pos;
        }
        if input.content.is_empty() || !input.focus_handle.is_focused(window) {
            // a box that is not being typed in shows the start of its text
            scroll = px(0.);
        }
        let bounds = Bounds::new(point(bounds.origin.x - scroll, bounds.origin.y), bounds.size);
        let (selection, cursor) = if selected_range.is_empty() {
            (
                None,
                Some(fill(
                    Bounds::new(
                        point(bounds.left() + cursor_pos, bounds.top()),
                        size(px(1.5), bounds.bottom() - bounds.top()),
                    ),
                    rgb(crate::shell::TEXT),
                )),
            )
        } else {
            (
                Some(fill(
                    Bounds::from_corners(
                        point(
                            bounds.left() + line.x_for_index(selected_range.start),
                            bounds.top(),
                        ),
                        point(
                            bounds.left() + line.x_for_index(selected_range.end),
                            bounds.bottom(),
                        ),
                    ),
                    rgba(0x2f6fed88),
                )),
                None,
            )
        };
        PrepaintState { line: Some(line), cursor, selection, scroll }
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&gpui::InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let focus_handle = self.input.read(cx).focus_handle.clone();
        window.handle_input(
            &focus_handle,
            ElementInputHandler::new(bounds, self.input.clone()),
            cx,
        );
        if let Some(selection) = prepaint.selection.take() {
            window.paint_quad(selection)
        }
        let line = prepaint.line.take().unwrap();
        let scroll = prepaint.scroll;
        line.paint(
            point(bounds.origin.x - scroll, bounds.origin.y),
            window.line_height(),
            gpui::TextAlign::Left,
            None,
            window,
            cx,
        )
        .unwrap();

        if focus_handle.is_focused(window)
            && let Some(cursor) = prepaint.cursor.take()
        {
            window.paint_quad(cursor);
        }

        self.input.update(cx, |input, _cx| {
            input.last_layout = Some(line);
            input.last_bounds = Some(bounds);
            input.scroll = scroll;
        });
    }
}

impl Render for TextInput {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let focused = self.focus_handle.is_focused(window);
        let line = px(self.height - 8.0);
        div()
            .id("text-input")
            .flex_1()
            .min_w(px(40.))
            .h(px(self.height))
            .px_2()
            .flex()
            .items_center()
            .rounded_sm()
            .bg(rgb(0x0f1114))
            .border_1()
            .border_color(rgb(if focused { crate::shell::ACCENT } else { crate::shell::LINE }))
            .overflow_hidden()
            .key_context("TextInput")
            .track_focus(&self.focus_handle(cx))
            .cursor(CursorStyle::IBeam)
            // a key that reaches a focused box is typing: the window's own key handlers look at `typing()`
            .on_key_down(|_, _, _| TYPING.with(|t| t.set(true)))
            .on_action(cx.listener(Self::backspace))
            .on_action(cx.listener(Self::delete))
            .on_action(cx.listener(Self::left))
            .on_action(cx.listener(Self::right))
            .on_action(cx.listener(Self::select_left))
            .on_action(cx.listener(Self::select_right))
            .on_action(cx.listener(Self::select_all))
            .on_action(cx.listener(Self::home))
            .on_action(cx.listener(|this, _: &LineUp, window, cx| if this.arrows_out { cx.propagate() } else { this.move_to(0, window, cx) }))
            .on_action(cx.listener(|this, _: &LineDown, window, cx| if this.arrows_out { cx.propagate() } else { this.move_to(this.content.len(), window, cx) }))
            .on_action(cx.listener(Self::end))
            .on_action(cx.listener(Self::show_character_palette))
            .on_action(cx.listener(Self::paste))
            .on_action(cx.listener(Self::cut))
            .on_action(cx.listener(Self::copy))
            .on_action(cx.listener(|this, _: &Undo, window, cx| this.act("cmd-z", window, cx)))
            .on_action(cx.listener(|this, _: &Redo, window, cx| this.act("cmd-shift-z", window, cx)))
            .on_action(cx.listener(|this, _: &WordLeft, window, cx| this.act("alt-left", window, cx)))
            .on_action(cx.listener(|this, _: &WordRight, window, cx| this.act("alt-right", window, cx)))
            .on_action(cx.listener(|this, _: &SelectWordLeft, window, cx| {
                let to = this.word_left(this.cursor_offset());
                this.select_to(to, window, cx)
            }))
            .on_action(cx.listener(|this, _: &SelectWordRight, window, cx| {
                let to = this.word_right(this.cursor_offset());
                this.select_to(to, window, cx)
            }))
            .on_action(cx.listener(|this, _: &DeleteWordLeft, window, cx| this.act("alt-backspace", window, cx)))
            .on_action(cx.listener(|this, _: &DeleteToStart, window, cx| this.act("cmd-backspace", window, cx)))
            .on_action(cx.listener(|this, _: &SelectHome, window, cx| this.select_to(0, window, cx)))
            .on_action(cx.listener(|this, _: &SelectEnd, window, cx| this.select_to(this.content.len(), window, cx)))
            .on_action(cx.listener(|this, _: &Submit, window, cx| this.act("enter", window, cx)))
            .on_action(cx.listener(|this, _: &Cancel, window, cx| this.act("escape", window, cx)))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::on_mouse_down))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_up_out(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_move(cx.listener(Self::on_mouse_move))
            .line_height(line)
            .child(div().h(line).w_full().child(TextElement { input: cx.entity() }))
    }
}

impl Focusable for TextInput {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}