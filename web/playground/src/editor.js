// The code views: the editable source (CodeMirror 6, C# highlighting, error markers) and the read-only viewers of
// the generated GLSL / JavaScript / WGSL. Colours follow the native in-game editor (mac/player/editor.m),
// which uses VS Code's dark theme.
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars,
  Decoration, ViewPlugin, MatchDecorator, EditorState, Prec, RangeSetBuilder, defaultKeymap, history, historyKeymap, indentWithTab,
  syntaxHighlighting, HighlightStyle, StreamLanguage, indentUnit, bracketMatching, indentOnInput, tags as t,
  searchKeymap, search, highlightSelectionMatches, setDiagnostics, lintGutter, closeBrackets, closeBracketsKeymap,
  csharp, shader, clike, javascript,
} from "../vendor/codemirror.js";

const words = (s) => Object.fromEntries(s.split(" ").map((w) => [w, true]));
const wgsl = clike({
  name: "wgsl",
  keywords: words("fn let var const struct return if else for while loop break continue continuing switch case default discard override alias enable requires"),
  types: words("bool f16 f32 i32 u32 vec2 vec3 vec4 vec2f vec3f vec4f vec2i vec3i vec4i vec2u vec3u vec4u mat2x2 mat3x3 mat4x4 mat4x4f array atomic ptr sampler texture_2d texture_storage_2d"),
  atoms: words("true false"),
  hooks: { "@": (stream) => { stream.eatWhile(/[\w]/); return "meta"; } },
});
const LANGS = { csharp: () => StreamLanguage.define(csharp), glsl: () => StreamLanguage.define(shader), wgsl: () => StreamLanguage.define(wgsl), javascript: () => javascript() };

const style = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: "#569cd6" },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: "#4ec9b0" },
  { tag: [t.number, t.integer, t.float], color: "#b5cea8" },
  { tag: [t.string, t.special(t.string), t.character], color: "#ce9178" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#6a9955" },
  { tag: [t.atom, t.bool, t.null, t.self], color: "#569cd6" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#dcdcaa" },
  { tag: [t.definition(t.variableName), t.propertyName], color: "#9cdcfe" },
  { tag: [t.meta, t.processingInstruction, t.annotation], color: "#c586c0" },
  { tag: t.invalid, color: "#f48771" },
]);

const theme = EditorView.theme({
  "&": { color: "#d4d4d4", backgroundColor: "transparent", height: "100%", fontSize: "12.5px" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.5" },
  ".cm-content": { caretColor: "#fff", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#fff" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "#264f78" },
  ".cm-gutters": { backgroundColor: "transparent", color: "#858585", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 10px", minWidth: "30px" },
  ".cm-activeLine": { backgroundColor: "#ffffff0a" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#c6c6c6" },
  ".cm-matchingBracket": { backgroundColor: "#ffffff1f", outline: "1px solid #888" },
  ".cm-selectionMatch": { backgroundColor: "#add6ff26" },
  ".cm-panels": { backgroundColor: "#252526", color: "#d4d4d4", borderColor: "#3c3c3c" },
  ".cm-panels input, .cm-panels button": { fontSize: "12px" },
  ".cm-textfield": { backgroundColor: "#3c3c3c", color: "#d4d4d4", border: "1px solid #555" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "#3c3c3c", color: "#d4d4d4", border: "1px solid #555" },
  ".cm-tooltip": { backgroundColor: "#252526", color: "#d4d4d4", border: "1px solid #454545" },
  ".cm-diagnostic": { fontFamily: "var(--mono)", fontSize: "12px", padding: "4px 8px" },
  ".cm-diagnostic-error": { borderLeftColor: "#f14c4c" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy #f14c4c", textDecorationSkipInk: "none", textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: "underline wavy #cca700", textUnderlineOffset: "3px" },
  ".cm-sg-errorline": { backgroundColor: "#f14c4c26" },
  ".cm-gutter-lint": { width: "12px" },
  ".cm-lint-marker": { width: "10px", height: "10px" },
  ".cm-sg-base": { color: "#ffb454", fontWeight: "700" },
  ".cm-sg-attr": { color: "#dcdcaa" },
  ".cm-sg-type": { color: "#4ec9b0" },
  ".cm-sg-rule": { color: "#ffb454", fontWeight: "700" },
}, { dark: true });

// what the stream modes don't know: the one word this page is here to change, GPU#'s attributes and engine types
const marks = (() => {
  const base = Decoration.mark({ class: "cm-sg-base" }), attr = Decoration.mark({ class: "cm-sg-attr" }), type = Decoration.mark({ class: "cm-sg-type" });
  const deco = new MatchDecorator({
    regexp: /\b(GpuComponent|CpuComponent|MixedComponent)\b|\[(?:Property|State|Cpu|Local|Title|Category|Icon|Range|Message|Rpc|Draw|Kernel|Buffer|Shared|Owner|Predicted|Order|Size|Description|Sync)\b[^\]\n]*\]|\b(Vector[234]|Rotation|Angles|Color|Transform|GameObject|Rigidbody|Surface|Lighting|MathF|Time|Input|Camera|Scene|vec[234]|ivec[234]|uvec[234]|mat[34]|SgSurface)\b/g,
    decoration: (m) => (m[1] ? base : m[2] ? type : attr),
  });
  return ViewPlugin.fromClass(class { constructor(view) { this.d = deco.createDeco(view); } update(u) { this.d = deco.updateDeco(u, this.d); } }, { decorations: (v) => v.d });
})();

// long lines wrap (the panes are narrow, as in the native editor); what wraps is indented past the line's own indent
const wrapIndent = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(view) {
    const b = new RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      let cols = 0;
      for (const ch of line.text) { if (ch === "\t") cols += 4; else if (ch === " ") cols++; else break; }
      const n = Math.min(cols, 24) + 4;
      b.add(line.from, line.from, Decoration.line({ attributes: { style: `text-indent:-${n}ch;padding-left:calc(${n}ch + 6px)` } }));
      pos = line.to + 1;
    }
    return b.finish();
  }
}, { decorations: (v) => v.decorations });

const common = (lang) => [
  highlightSpecialChars(), drawSelection(), syntaxHighlighting(style), theme, marks, LANGS[lang](),
  EditorState.tabSize.of(4), indentUnit.of("\t"), highlightSelectionMatches(), EditorView.lineWrapping, wrapIndent,
];

// The source editor. One EditorState per file, so every tab keeps its own undo history, selection and unsaved text.
export function createSourceEditor(parent, { onChange = () => {}, onSave = () => {}, onToggle = () => {} } = {}) {
  const states = new Map();
  const extensions = () => [
    lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), bracketMatching(), closeBrackets(), indentOnInput(),
    lintGutter(), search({ top: true }),
    // before the default keymap: Mod-s saves, Mod-e / F2 leaves for the game (on a Mac Ctrl-e is otherwise "end of line")
    Prec.highest(keymap.of([
      { key: "Mod-s", preventDefault: true, run: () => { onSave(); return true; } },
      { key: "Mod-e", preventDefault: true, run: () => { onToggle(); return true; } },
      { key: "Ctrl-e", preventDefault: true, run: () => { onToggle(); return true; } },
      { key: "F2", preventDefault: true, run: () => { onToggle(); return true; } },
    ])),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    ...common("csharp"),
    EditorView.updateListener.of((u) => { if (u.docChanged) onChange(); }),
    EditorView.contentAttributes.of({ "aria-label": "Source code", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: extensions() }) });
  let current = null;
  const api = {
    view,
    has: (path) => states.has(path),
    // show a file; text is used when the file has no state yet (or reset is set)
    open(path, text, { reset = false } = {}) {
      if (current) states.set(current, view.state);
      if (reset || !states.has(path)) states.set(path, EditorState.create({ doc: text, extensions: extensions() }));
      current = path;
      view.setState(states.get(path));
    },
    close(path) { states.delete(path); if (current === path) current = null; },
    forget() { states.clear(); current = null; },
    text(path = current) { if (path === current) return view.state.doc.toString(); const s = states.get(path); return s ? s.doc.toString() : null; },
    setText(text) { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); },
    // replace the first occurrence of find; false when it isn't there
    replace(find, replace) {
      const at = view.state.doc.toString().indexOf(find);
      if (at < 0) return false;
      view.dispatch({ changes: { from: at, to: at + find.length, insert: replace }, selection: { anchor: at + replace.length }, scrollIntoView: true });
      return true;
    },
    replaceRange(from, to, insert) { view.dispatch({ changes: { from, to, insert }, scrollIntoView: true }); },
    // [{ line, column, severity, message }] of the shown file
    diagnostics(list) {
      const doc = view.state.doc;
      const ds = list.filter((d) => d.line >= 1 && d.line <= doc.lines).map((d) => {
        const line = doc.line(d.line);
        const indent = line.text.length - line.text.trimStart().length;
        let from = line.from + Math.min(line.length, d.column > 0 ? d.column - 1 : indent);
        let to = line.to;
        if (from >= to) from = Math.max(line.from, to - 1);
        if (from === to && to < doc.length) to++;
        return { from, to, severity: d.severity === "warning" ? "warning" : "error", message: d.message };
      });
      view.dispatch(setDiagnostics(view.state, ds));
    },
    goto(line, column = 0) {
      const doc = view.state.doc;
      if (line < 1 || line > doc.lines) return;
      const l = doc.line(line);
      view.dispatch({ selection: { anchor: Math.min(l.to, l.from + Math.max(0, column - 1)) }, scrollIntoView: true });
      view.focus();
    },
    focus: () => view.focus(),
    get current() { return current; },
  };
  return api;
}

// A read-only, highlighted view that is as tall as its text (the pane around it scrolls)
export function createViewer(parent, lang, text) {
  const rule = Decoration.mark({ class: "cm-sg-rule" });
  const rules = new MatchDecorator({ regexp: /^\/\/ ={3,}[^\n]*$/gm, decoration: () => rule });
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: text, extensions: [
      ...common(lang), EditorState.readOnly.of(true), EditorView.editable.of(false), lineNumbers(),
      ViewPlugin.fromClass(class { constructor(v) { this.d = rules.createDeco(v); } update(u) { this.d = rules.updateDeco(u, this.d); } }, { decorations: (v) => v.d }),
      EditorView.theme({ "&": { height: "auto" }, ".cm-scroller": { overflow: "visible" }, ".cm-content": { padding: "6px 0 10px" } }),
      EditorView.contentAttributes.of({ "aria-label": "Generated code (read-only)", tabindex: "0" }),
    ] }),
  });
  return { view, destroy: () => view.destroy() };
}
