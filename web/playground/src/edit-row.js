// A row of editing keys under the source, on touch screens (owner: responsive): what a keyboard does with Ctrl / Cmd
// shortcuts and what an on-screen keyboard hides two layers deep. Undo, redo, find, Tab, the brackets and the
// semicolon; "Done" puts the on-screen keyboard away. Pressing a key here doesn't take the focus from the editor, so
// the keyboard stays as it was (up while typing, down while reading).
import { undo, redo, openSearchPanel } from "../vendor/codemirror.js";

export function createEditRow(root, view) {
  const insert = (text) => view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.type" });
  const keys = [
    ["Undo", "↶", () => undo(view)], ["Redo", "↷", () => redo(view)], ["Find in the file", "Find", () => openSearchPanel(view)], null,
    ["Tab", "⇥", () => insert("\t")], ...["{", "}", "(", ")", "[", "]", ";", "=", "."].map((c) => [c, c, () => insert(c)]),
    ["Put the keyboard away", "Done", () => view.contentDOM.blur(), "done"],
  ];
  root.replaceChildren(...keys.map((k) => {
    if (!k) return Object.assign(document.createElement("span"), { className: "sep" });
    const b = document.createElement("button");
    b.type = "button"; b.textContent = k[1]; b.setAttribute("aria-label", k[0]); b.title = k[0];
    if (k[3]) b.className = k[3];
    b.addEventListener("pointerdown", (e) => e.preventDefault());     // the editor keeps the focus (and the keyboard)
    b.addEventListener("click", () => { if (!view.contentDOM.inert) k[2](); });
    return b;
  }));
  root.hidden = false;
}
