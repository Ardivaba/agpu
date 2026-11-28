// What the page uses of CodeMirror 6, bundled into vendor/codemirror.js by tools/vendor.mjs (no CDN at run time).
export { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars,
  Decoration, ViewPlugin, MatchDecorator } from "@codemirror/view";
export { EditorState, Compartment, Prec, Transaction, RangeSetBuilder } from "@codemirror/state";
export { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from "@codemirror/commands";
export { syntaxHighlighting, HighlightStyle, StreamLanguage, indentUnit, bracketMatching, indentOnInput } from "@codemirror/language";
export { tags } from "@lezer/highlight";
export { searchKeymap, search, highlightSelectionMatches, openSearchPanel } from "@codemirror/search";
export { setDiagnostics, lintGutter } from "@codemirror/lint";
export { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
export { csharp, shader, clike } from "@codemirror/legacy-modes/mode/clike";
export { javascript } from "@codemirror/lang-javascript";
