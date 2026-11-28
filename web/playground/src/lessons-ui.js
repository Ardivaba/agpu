// The lessons panel: the list, one lesson (explanation, steps that tick themselves, what to look at), and the
// bookkeeping of what the page saw happen (flags). The lessons themselves are data: lessons/lessons.js.
import { lessons } from "../lessons/lessons.js";

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "html") e.innerHTML = v; else if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl+";
export const modKeys = (root) => { for (const k of root.querySelectorAll("kbd.mod")) { if (!k.dataset.done) { k.dataset.done = "1"; k.textContent = MOD + k.textContent; } } };

// host: { root, ctx (see lessons.js; without flags), stored { id, view, progress }, differsFromStart(lesson) -> bool,
//         loadStart(lesson), openFile(path, { reveal }), doStep(lesson, step) -> Promise<bool>, changed(state) }
export function createLessons(host) {
  // the lessons of the demo that is open; the other demos' lessons are entries of the list that lead there
  const all = lessons;
  const mine = all.filter((l) => (l.demo || "main") === host.demo), others = all.filter((l) => (l.demo || "main") !== host.demo);
  const state = { id: host.stored.id && mine.some((l) => l.id === host.stored.id) ? host.stored.id : mine[0].id, view: host.stored.view || "lesson", progress: { ...(host.stored.progress || {}) } };
  const flags = new Set();
  const done = new Map();    // lesson id -> Set of step indices
  for (const l of mine) done.set(l.id, new Set(state.progress[l.id] ? l.steps.map((_, i) => i) : (host.stored.steps || {})[l.id] || []));
  const current = () => mine.find((l) => l.id === state.id) || mine[0];
  const ctx = () => ({ ...host.ctx, flags });
  const save = () => host.changed({ id: state.id, view: state.view, progress: state.progress, steps: Object.fromEntries([...done].map(([k, v]) => [k, [...v]])) });

  function renderList() {
    host.root.replaceChildren(
      el("h2", {}, "Lessons"),
      el("p", { class: "dim" }, "Short lessons for someone who knows C# or Unity and has never seen A&GPU. Each one changes the running game."),
      el("ol", { class: "lesson-list" }, ...mine.map((l) => el("li", {}, el("button", { class: (state.progress[l.id] ? "done " : "") + (l.id === state.id ? "current" : ""), onclick: () => open(l.id) }, el("span", { class: "t" }, l.title)))),
        ...others.map((l) => el("li", {}, el("button", { class: "other", "data-demo": l.demo || "main", onclick: () => host.openDemo(l.demo || "main") }, el("span", { class: "t" }, l.title + (l.demo ? " (another demo: it opens in place of this one)" : " (the first demo)")))))),
    );
  }

  function renderLesson() {
    const l = current(), n = mine.indexOf(l), d = done.get(l.id);
    const steps = el("ol", { class: "steps" });
    const firstOpen = l.steps.findIndex((_, i) => !d.has(i));
    l.steps.forEach((s, i) => {
      const li = el("li", { class: d.has(i) ? "done" : i === firstOpen ? "next" : "", "data-step": i }, el("div", { html: s.text }));
      if (!d.has(i) && (s.edits || s.action)) li.append(el("button", { class: "small do", "data-do": i, onclick: async (e) => { e.target.disabled = true; await host.doStep(l, s); e.target.disabled = false; } }, "Do it for me"));
      steps.append(li);
    });
    const differs = host.differsFromStart(l);
    host.root.replaceChildren(...[
      el("div", { class: "lesson-nav" },
        el("button", { class: "small", onclick: () => { state.view = "list"; save(); render(); } }, "All lessons"),
        el("span", { class: "n" }, `Lesson ${n + 1} of ${mine.length}`),
        el("span", { class: "grow" }),
        el("button", { class: "small", id: "lesson-prev", disabled: n === 0, onclick: () => open(mine[n - 1].id) }, "Previous"),
        el("button", { class: "small" + (state.progress[l.id] ? " primary" : ""), id: "lesson-next", disabled: n === mine.length - 1, onclick: () => open(mine[n + 1].id) }, "Next")),
      el("h2", {}, `${n + 1}. ${l.title}`),
      differs && !state.progress[l.id] ? el("p", { class: "dim start", id: "lesson-start" }, "Your project has changes from before. If a step doesn't match, ",
        el("button", { class: "link", onclick: () => host.loadStart(l) }, "load the original project"), ".") : null,
      el("div", { html: l.intro }),
      el("h3", {}, "Do this"),
      steps,
      state.progress[l.id] ? el("p", { class: "complete" }, n + 1 < mine.length ? "Done. On to the next one." : "Done: that was the last lesson. The Reference in the top bar lists what each side can use.") : null,
      el("h3", {}, "What to look at"),
      el("div", { class: "look", html: l.look }),
    ].filter(Boolean));
    modKeys(host.root);
  }
  function render() { if (state.view === "list") renderList(); else renderLesson(); }

  function open(id) {
    state.id = id; state.view = "lesson";
    flags.clear();
    const l = current();
    save(); render();
    host.root.scrollTop = 0;
    if (l.open) host.openFile(l.open, { reveal: mine.indexOf(l) > 0 });
  }

  // called a few times a second: note what is true now, tick the steps it completes
  function check() {
    host.note(flags);
    const l = current(), d = done.get(l.id), c = ctx();
    let changed = false;
    l.steps.forEach((s, i) => { if (!d.has(i)) { let ok = false; try { ok = !!s.done(c); } catch { } if (ok) { d.add(i); changed = true; } } });
    if (d.size === l.steps.length && !state.progress[l.id]) { state.progress[l.id] = true; changed = true; }
    if (changed) { save(); if (state.view === "lesson") { const top = host.root.scrollTop; render(); host.root.scrollTop = top; } }
    return changed;
  }

  render();
  return { render, check, open, flags, get state() { return state; }, current, stepsDone: (id) => [...done.get(id)],
    forget() { for (const s of done.values()) s.clear(); state.progress = {}; flags.clear(); save(); render(); } };
}
