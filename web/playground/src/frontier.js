// [frontier] The Frontier project's game screen: what the site opens with. The game fills the window; over it are a
// scene picker (five scenes with a thumbnail each), a Jump button for fingers (the stick and drag-to-look are
// src/touch.js's), a Code button that shows the playground around the game, and a Reference toggle that swaps the
// picture with the key art the scene recreates.
//
// Scenes are downloaded when they are picked: the export (tools/web/frontier-web.mjs) lists every scene's own
// files in game/scenes.json, the first scene's come with the start. A pick fetches what is missing, writes it into
// the runtime's file system and then presses the scene's number key, which is how the game itself changes scenes
// (Code/FpsCamera.gs: Scene.Load). The number keys of a keyboard go through the same pick, so a scene is never asked
// for before its files are there.
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY_ONE = 49, KEY_SPACE = 32;

// host: { game, mount (the game's element), canvas, base (the export's URL), build, toast(text, ms), onCode(), onUse() }
export async function createFrontier(host) {
  const { game, mount, base, toast } = host;
  const M = game.Module;
  const v = host.build ? "?v=" + host.build : "";
  const info = await (await fetch(base + "game/scenes.json" + v)).json();
  const scenes = info.scenes;
  const state = { current: Math.max(0, scenes.findIndex((s) => s.id === info.first)), loading: -1, progress: 0, ref: false, showRef: false, refLoads: 0, loads: 0, play: true };
  const have = new Set();       // URLs already written into the runtime's file system
  let waiting = null;           // { index, resolve }: a scene the game was asked for

  // ---- the picker
  const cards = scenes.map((s, i) => el("button", { class: "fr-card", role: "radio", "data-scene": s.id, "aria-checked": "false", onclick: () => pick(i) },
    el("span", { class: "fr-thumb" }, s.thumb ? el("img", { alt: "", loading: "lazy", decoding: "async", "data-src": base + s.thumb + v }) : null, el("b", {}, String(i + 1))),
    el("span", { class: "fr-name" }, s.name), el("span", { class: "fr-note" }, "")));
  const refBtn = el("button", { class: "fr-ref", "aria-pressed": "false", onclick: () => setRef(!state.ref) }, "Reference picture");
  const startBtn = el("button", { class: "fr-start", onclick: () => { closeSheet(); startView(true); } }, "Start view");
  const sheet = el("div", { class: "fr-sheet", role: "dialog", "aria-label": "Scenes", hidden: true },
    el("div", { class: "fr-sheet-head" }, el("b", {}, "Scenes"), el("span", { class: "fr-grow" }), el("button", { class: "fr-x", "aria-label": "Close", onclick: () => closeSheet() }, "×")),
    el("div", { class: "fr-cards", role: "radiogroup", "aria-label": "Scene" }, ...cards),
    el("div", { class: "fr-sheet-foot" }, refBtn, startBtn, el("span", { class: "fr-foot-note" }, "Compare the render with the key art it recreates.")));
  const scrim = el("div", { class: "fr-scrim", hidden: true, onclick: () => closeSheet() });
  const scenesBtn = el("button", { class: "fr-btn fr-scenes", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => (sheet.hidden ? openSheet() : closeSheet()) }, el("b", {}, ""), el("span", {}, ""), el("i", { "aria-hidden": "true" }, "▾"));
  const codeBtn = el("button", { class: "fr-btn fr-code", title: "Show the code of this game and edit it while it runs", onclick: () => host.onCode() }, "Code");
  const jumpBtn = el("button", { class: "fr-jump", "aria-label": "Jump" }, "Jump");
  const busy = el("div", { class: "fr-busy", role: "status", "aria-live": "polite", hidden: true }, el("i", {}), el("span", {}, ""));
  // the reference picture: sized as the game's picture is (the full height of the canvas, centred: the game keeps its
  // vertical field of view and shows more or less to the sides)
  const refImg = el("img", { class: "fr-ref-img", alt: "The key art this scene recreates", draggable: "false" });
  const refPill = el("div", { class: "fr-ref-pill" }, el("b", {}, ""), el("span", {}, "tap the picture to flip"), el("button", { class: "fr-x", "aria-label": "Leave the comparison", onclick: (e) => { e.stopPropagation(); setRef(false); } }, "×"));
  const refLayer = el("div", { class: "fr-ref-layer", hidden: true, onclick: () => flip() }, refImg, refPill);
  const top = el("div", { class: "fr-top" }, scenesBtn, el("span", { class: "fr-grow" }), codeBtn);
  const root = el("div", { id: "frontier" }, refLayer, top, jumpBtn, busy, scrim, sheet);
  mount.append(root);

  function paint() {
    const s = scenes[state.current];
    scenesBtn.querySelector("b").textContent = String(state.current + 1);
    scenesBtn.querySelector("span").textContent = s.name;
    cards.forEach((c, i) => {
      c.setAttribute("aria-checked", String(i === state.current));
      c.disabled = state.loading >= 0;
      c.classList.toggle("loading", i === state.loading);
      const need = i !== state.current && scenes[i].files.some((f) => !have.has(f.url));
      c.querySelector(".fr-note").textContent = i === state.loading ? (state.progress < 1 ? `loading ${Math.round(state.progress * 100)}%` : "starting…") : i === state.current ? "you are here"
        : need ? `${(scenes[i].extraBytes / 1048576).toFixed(1)} MB` : "";
    });
    busy.hidden = state.loading < 0;
    if (state.loading >= 0) busy.querySelector("span").textContent = `Loading ${scenes[state.loading].name}` + (state.progress < 1 ? ` ${Math.round(state.progress * 100)}%` : "…");
    refBtn.setAttribute("aria-pressed", String(state.ref));
    refBtn.disabled = !s.ref;
    refLayer.hidden = !state.ref;
    refLayer.classList.toggle("show", state.ref && state.showRef);
    refPill.querySelector("b").textContent = state.showRef ? "Reference picture" : "Live render";
    root.classList.toggle("comparing", state.ref);
  }
  function openSheet() {
    for (const img of sheet.querySelectorAll("img[data-src]")) { img.src = img.dataset.src; img.removeAttribute("data-src"); }
    sheet.hidden = false; scrim.hidden = false; scenesBtn.setAttribute("aria-expanded", "true");
    if (document.pointerLockElement) document.exitPointerLock();
    paint();
  }
  function closeSheet() { sheet.hidden = true; scrim.hidden = true; scenesBtn.setAttribute("aria-expanded", "false"); }

  // ---- a scene's files
  async function fetchFile(f) {
    const res = await fetch(base + f.url + v);
    if (!res.ok) throw new Error(`${f.url}: HTTP ${res.status}`);
    const data = f.url.endsWith(".gz") ? new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : new Uint8Array(await res.arrayBuffer());
    const dir = f.path.slice(0, f.path.lastIndexOf("/"));
    if (dir) M.FS.mkdirTree(dir);
    M.FS.writeFile(f.path, data);
  }
  const present = (f) => { try { return M.FS.analyzePath(f.path).exists; } catch { return false; } };
  async function ensure(i, onProgress = () => {}) {
    const todo = scenes[i].files.filter((f) => !present(f));
    const total = todo.reduce((n, f) => n + f.size, 0) || 1;
    let done = 0;
    const queue = todo.slice();
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) { const f = queue.shift(); await fetchFile(f); done += f.size; onProgress(done / total); }
    }));
    for (const f of scenes[i].files) have.add(f.url);
  }
  for (const f of scenes[state.current].files) have.add(f.url);

  // ---- picking a scene
  async function pick(i) {
    if (state.loading >= 0 || !scenes[i]) return false;
    if (i === state.current) { closeSheet(); return true; }
    state.loading = i; state.progress = 0; paint();
    try {
      await ensure(i, (p) => { state.progress = p; paint(); });
      state.progress = 1; paint();
      const loaded = new Promise((resolve) => { waiting = { index: i, resolve }; });
      M._sgw_key(KEY_ONE + i, 1);
      setTimeout(() => M._sgw_key(KEY_ONE + i, 0), 180);
      const ok = await Promise.race([loaded, sleep(45000).then(() => false)]);
      waiting = null;
      if (!ok) throw new Error("the game didn't answer");
      state.loads++;
      closeSheet();
      if (state.ref) showPicture();
      return true;
    } catch (e) {
      toast(`${scenes[i].name} didn't load: ${e && e.message || e}. Check the connection and pick it again.`, 7000);
      return false;
    } finally { state.loading = -1; paint(); }
  }
  // the runtime's log: "scene 3 'compound' loaded in 412 ms" (src/game/game.c)
  function onLog(text) {
    const m = /scene (\d+) '([^']*)' loaded/.exec(text);
    if (!m) return;
    state.current = +m[1]; state.seen = (state.seen || 0) + 1;
    if (waiting && waiting.index === +m[1]) waiting.resolve(true);
    paint();
  }
  // the scene from its key-art camera again (the comparison lines up only there)
  async function startView(tell) {
    try { await game.reset(); if (tell) toast("Back at the scene's start view."); } catch (e) { toast("The scene didn't start over: " + e.message, 6000); }
  }

  // ---- the reference picture
  function showPicture() {
    const s = scenes[state.current];
    if (!s.ref) { setRef(false); return; }
    const url = base + s.ref + v;
    if (refImg.dataset.url !== url) { refImg.dataset.url = url; refImg.classList.remove("ready"); state.refLoads++; refImg.onload = () => { refImg.classList.add("ready"); }; refImg.src = url; }
  }
  async function setRef(on) {
    if (on === state.ref) return;
    state.ref = on; state.showRef = on;
    closeSheet();
    if (on) {
      if (document.pointerLockElement) document.exitPointerLock();
      showPicture(); paint();
      await startView(false);
      toast("The scene is back at its start view, so the two line up. Tap the picture to flip between it and the render.", 5200);
    }
    paint();
  }
  function flip() { if (!state.ref) return; state.showRef = !state.showRef; paint(); }

  // ---- keys and fingers
  const press = (down) => (e) => { e.preventDefault(); host.onUse(); M._sgw_key(KEY_SPACE, down ? 1 : 0); jumpBtn.classList.toggle("down", down); };
  jumpBtn.addEventListener("pointerdown", (e) => { try { jumpBtn.setPointerCapture(e.pointerId); } catch { } press(true)(e); });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) jumpBtn.addEventListener(t, press(false));
  jumpBtn.addEventListener("contextmenu", (e) => e.preventDefault());
  // 1..5 on a keyboard: the pick above instead of the game's own key (which would ask for files that may not be there)
  const digit = (e) => (e.keyCode >= KEY_ONE && e.keyCode < KEY_ONE + scenes.length && !e.ctrlKey && !e.metaKey && !e.altKey ? e.keyCode - KEY_ONE : -1);
  const forGame = (e) => { const t = e.target; return !(t && t.closest && t.closest("#code, #dock, dialog, input, textarea, select, [contenteditable]")); };
  window.addEventListener("keydown", (e) => { const i = digit(e); if (i < 0 || !forGame(e)) return; e.stopImmediatePropagation(); e.preventDefault(); if (!e.repeat) pick(i); }, true);
  window.addEventListener("keyup", (e) => { if (digit(e) >= 0 && forGame(e)) e.stopImmediatePropagation(); }, true);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!sheet.hidden) closeSheet(); else if (state.ref) setRef(false); } });

  paint();
  return { root, scenes, state, pick, onLog, setRef, flip, openSheet, closeSheet, startView, ensure,
    setPlay(on) { state.play = on; if (!on) { closeSheet(); if (state.ref) setRef(false); } } };
}
