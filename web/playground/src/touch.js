// The game under a finger (owner: responsive): an on-screen stick that walks and a drag on the picture that looks
// around. Both feed the engine through the same two entry points the keyboard and the mouse use in
// web/js/player.js: sgw_key (W A S D, Shift to run) and sgw_mouse_delta (what a locked mouse sends).
// Nothing was added to player.js: the bridge has `Module`, and these are its exports.
// The mock engine has no camera to move: there, and for the tests, `sent` holds what went out.
const KEY = { W: 87, A: 65, S: 83, D: 68, SHIFT: 16 };
const REACH = 38;          // px the knob travels from the middle
const WALK = 0.34;         // how far (0..1) before a direction counts
const RUN = 0.93;          // pushed to the rim: run
const LOOK = 1.6;          // a finger's pixel in mouse counts (a swipe across a phone turns about a quarter circle)

export function createTouch({ game, canvas, stick, onUse = () => {} }) {
  const M = game && game.Module;
  const sent = { keys: new Set(), look: [0, 0], looks: 0 };
  const key = (code, down) => {
    if (down === sent.keys.has(code)) return;
    if (down) sent.keys.add(code); else sent.keys.delete(code);
    if (M && typeof M._sgw_key === "function") M._sgw_key(code, down ? 1 : 0);
  };
  const look = (dx, dy) => {
    sent.look[0] += dx; sent.look[1] += dy; sent.looks++;
    if (M && typeof M._sgw_mouse_delta === "function") M._sgw_mouse_delta(dx, dy);
  };
  const release = () => { for (const k of [...sent.keys]) key(k, false); stick.classList.remove("run"); stick.style.setProperty("--x", "0px"); stick.style.setProperty("--y", "0px"); };

  // ---- the stick
  let stickId = null, centre = [0, 0];
  const push = (e) => {
    let dx = e.clientX - centre[0], dy = e.clientY - centre[1];
    const d = Math.hypot(dx, dy);
    if (d > REACH) { dx *= REACH / d; dy *= REACH / d; }
    stick.style.setProperty("--x", dx.toFixed(1) + "px"); stick.style.setProperty("--y", dy.toFixed(1) + "px");
    const x = dx / REACH, y = dy / REACH, run = Math.min(1, d / REACH) > RUN;
    key(KEY.W, y < -WALK); key(KEY.S, y > WALK); key(KEY.A, x < -WALK); key(KEY.D, x > WALK); key(KEY.SHIFT, run);
    stick.classList.toggle("run", run);
  };
  stick.addEventListener("pointerdown", (e) => {
    if (stickId !== null) return;
    stickId = e.pointerId;
    try { stick.setPointerCapture(e.pointerId); } catch { }
    const r = stick.getBoundingClientRect();
    centre = [r.left + r.width / 2, r.top + r.height / 2];
    push(e); onUse("walk"); e.preventDefault();
  });
  stick.addEventListener("pointermove", (e) => { if (e.pointerId === stickId) { push(e); e.preventDefault(); } });
  const stickUp = (e) => { if (e.pointerId === stickId) { stickId = null; release(); } };
  stick.addEventListener("pointerup", stickUp); stick.addEventListener("pointercancel", stickUp); stick.addEventListener("lostpointercapture", stickUp);
  stick.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- drag the picture: look around (fingers and pens; a mouse keeps its own way, the pointer lock)
  let lookId = null, last = [0, 0];
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || lookId !== null) return;
    lookId = e.pointerId; last = [e.clientX, e.clientY];
    try { canvas.setPointerCapture(e.pointerId); } catch { }
    onUse("look");
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== lookId) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    if (dx || dy) look(dx * LOOK, dy * LOOK);
  });
  const lookUp = (e) => { if (e.pointerId === lookId) lookId = null; };
  canvas.addEventListener("pointerup", lookUp); canvas.addEventListener("pointercancel", lookUp);
  // a finger on the game is the game's: no scrolling, no long-press menu, and no made-up mouse events after a tap
  canvas.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); });

  return { sent, release };
}
