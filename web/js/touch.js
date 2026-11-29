// A game under fingers: an on-screen stick and buttons that press the game's keys, and taps that are its mouse.
// Asked for by project.json:
//   "sgpu": { "web": { "touch": { "stick": [87, 65, 83, 68],               // the keys for up, left, down, right
//                                 "buttons": [{ "label": "ACT", "key": 32, "main": true }, { "label": "T", "key": 84 }],
//                                 "menu": 27,                                // a small corner button that presses this key
//                                 "pointer": true } } }                      // a finger on the picture is the mouse
// Everything goes through the entry points the keyboard and the mouse use (sgw_key, sgw_mouse_move, sgw_mouse_button),
// so the game needs no code for it. The controls appear with the first touch (or at once on a device whose main
// pointer is a finger) and stay out of the way of a mouse and a keyboard.
//   const touch = createTouch({ game, canvas, config, root: document.body });   touch.sent: what is held (tests)
const REACH = 44;          // px the knob travels from the middle
const PUSH = 0.34;         // how far (0..1) before a direction counts

const STYLE = `
.sg-touch { position: fixed; inset: 0; pointer-events: none; z-index: 5; display: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; touch-action: none; }
.sg-touch.on { display: block; }
.sg-stick { position: absolute; left: calc(env(safe-area-inset-left, 0px) + 22px); bottom: calc(env(safe-area-inset-bottom, 0px) + 22px); width: 132px; height: 132px; border-radius: 50%;
  background: rgba(255,255,255,0.10); border: 2px solid rgba(255,255,255,0.35); pointer-events: auto; touch-action: none; box-sizing: border-box; }
.sg-stick i { position: absolute; left: 50%; top: 50%; width: 58px; height: 58px; margin: -29px 0 0 -29px; border-radius: 50%; background: rgba(255,255,255,0.55);
  transform: translate(var(--x, 0px), var(--y, 0px)); box-shadow: 0 2px 10px rgba(0,0,0,0.45); }
.sg-buttons { position: absolute; right: calc(env(safe-area-inset-right, 0px) + 22px); bottom: calc(env(safe-area-inset-bottom, 0px) + 22px); display: flex; align-items: flex-end; gap: 14px; flex-direction: row-reverse; }
.sg-button { width: 64px; height: 64px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.4); background: rgba(255,255,255,0.12); color: #fff; font: 600 15px/1 system-ui, sans-serif;
  letter-spacing: 0.04em; pointer-events: auto; touch-action: none; padding: 0; margin: 0; text-shadow: 0 1px 2px rgba(0,0,0,0.6); -webkit-tap-highlight-color: transparent; }
.sg-button.main { width: 92px; height: 92px; font-size: 18px; background: rgba(255,196,0,0.28); border-color: rgba(255,214,64,0.8); }
.sg-button.down { background: rgba(255,255,255,0.45); transform: scale(0.94); }
.sg-button.main.down { background: rgba(255,196,0,0.6); }
.sg-menu { position: absolute; left: calc(env(safe-area-inset-left, 0px) + 12px); top: calc(env(safe-area-inset-top, 0px) + 10px); width: 44px; height: 44px; border-radius: 10px;
  border: 1px solid rgba(255,255,255,0.35); background: rgba(0,0,0,0.35); color: #fff; font: 600 20px/1 system-ui, sans-serif; pointer-events: auto; touch-action: none; padding: 0; -webkit-tap-highlight-color: transparent; }
.sg-menu.down { background: rgba(255,255,255,0.35); }
@media (max-height: 420px) { .sg-stick { width: 116px; height: 116px; bottom: calc(env(safe-area-inset-bottom, 0px) + 12px); } .sg-button.main { width: 80px; height: 80px; } .sg-button { width: 56px; height: 56px; }
  .sg-buttons { bottom: calc(env(safe-area-inset-bottom, 0px) + 12px); } }
`;

export function createTouch({ game, canvas, config = {}, root = document.body, onUse = () => {} }) {
  const M = game && game.Module;
  const sent = { keys: new Set(), taps: 0, shown: false };
  const key = (code, down) => {
    if (!code || down === sent.keys.has(code)) return;
    if (down) sent.keys.add(code); else sent.keys.delete(code);
    if (M && typeof M._sgw_key === "function") M._sgw_key(code, down ? 1 : 0);
  };
  if (!document.getElementById("sg-touch-style")) {
    const st = document.createElement("style"); st.id = "sg-touch-style"; st.textContent = STYLE; document.head.append(st);
  }
  const layer = document.createElement("div"); layer.className = "sg-touch";
  const held = [];   // release functions, for a lost focus
  const show = () => { if (!sent.shown) { sent.shown = true; layer.classList.add("on"); document.documentElement.classList.add("sg-touching"); onUse("touch"); } };

  // ---- the stick
  // the stick's keys: [up, left, down, right], or the engine-wide form { "keys": [...], "mode": ... } (docs/touch.md)
  const stickKeys = Array.isArray(config.stick) ? config.stick : config.stick && Array.isArray(config.stick.keys) ? config.stick.keys : null;
  if (stickKeys && stickKeys.length === 4) {
    const [UP, LEFT, DOWN, RIGHT] = stickKeys;
    const stick = document.createElement("div"); stick.className = "sg-stick"; stick.setAttribute("aria-label", "Move");
    stick.append(document.createElement("i"));
    let id = null, centre = [0, 0];
    const release = () => { id = null; for (const k of stickKeys) key(k, false); stick.style.setProperty("--x", "0px"); stick.style.setProperty("--y", "0px"); };
    const push = (e) => {
      let dx = e.clientX - centre[0], dy = e.clientY - centre[1];
      const d = Math.hypot(dx, dy);
      if (d > REACH) { dx *= REACH / d; dy *= REACH / d; }
      stick.style.setProperty("--x", dx.toFixed(1) + "px"); stick.style.setProperty("--y", dy.toFixed(1) + "px");
      const x = dx / REACH, y = dy / REACH;
      key(UP, y < -PUSH); key(DOWN, y > PUSH); key(LEFT, x < -PUSH); key(RIGHT, x > PUSH);
    };
    stick.addEventListener("pointerdown", (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { stick.setPointerCapture(e.pointerId); } catch { }
      const r = stick.getBoundingClientRect();
      centre = [r.left + r.width / 2, r.top + r.height / 2];
      push(e); e.preventDefault();
    });
    stick.addEventListener("pointermove", (e) => { if (e.pointerId === id) { push(e); e.preventDefault(); } });
    const up = (e) => { if (e.pointerId === id) release(); };
    stick.addEventListener("pointerup", up); stick.addEventListener("pointercancel", up); stick.addEventListener("lostpointercapture", up);
    stick.addEventListener("contextmenu", (e) => e.preventDefault());
    held.push(release);
    layer.append(stick);
  }

  // ---- the buttons
  const button = (el, code) => {
    let id = null;
    const release = () => { id = null; key(code, false); el.classList.remove("down"); };
    el.addEventListener("pointerdown", (e) => {
      if (id !== null) return;
      id = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { }
      key(code, true); el.classList.add("down"); if (game && game.resumeAudio) game.resumeAudio(); e.preventDefault();
    });
    const up = (e) => { if (e.pointerId === id) release(); };
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); el.addEventListener("lostpointercapture", up);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    held.push(release);
  };
  if (Array.isArray(config.buttons) && config.buttons.length) {
    const box = document.createElement("div"); box.className = "sg-buttons";
    for (const b of config.buttons) {
      const el = document.createElement("button"); el.type = "button"; el.className = "sg-button" + (b.main ? " main" : ""); el.textContent = String(b.label || "");
      el.dataset.key = String(b.key);
      button(el, +b.key); box.append(el);
    }
    layer.append(box);
  }
  if (config.menu) {
    const el = document.createElement("button"); el.type = "button"; el.className = "sg-menu"; el.textContent = "≡"; el.setAttribute("aria-label", "Menu"); el.dataset.key = String(config.menu);
    button(el, +config.menu); layer.append(el);
  }
  root.append(layer);

  // ---- every finger on the picture also goes to the engine as a finger (GPU# Input.Touches, the gestures: docs/touch.md);
  // the page keeps the finger-as-mouse below, so the engine is told not to do its own (web_main.c sgw_touch)
  if (canvas && M && typeof M._sgw_touch === "function") {
    const finger = (phase) => (e) => {
      if (e.pointerType === "mouse") return;
      const r = canvas.getBoundingClientRect();
      M._sgw_touch(e.pointerId, phase, (e.clientX - r.left) * canvas.width / r.width, canvas.height - (e.clientY - r.top) * canvas.height / r.height, e.pressure || 0);
    };
    canvas.addEventListener("pointerdown", finger(0)); canvas.addEventListener("pointermove", finger(1));
    canvas.addEventListener("pointerup", finger(2)); canvas.addEventListener("pointercancel", finger(3));
    // gravity in screen axes (x right, y up, z out of the screen), from the device's frame turned by the screen's angle.
    // accelerationIncludingGravity is the reaction to gravity: +9.81 on z lying face up in browsers that follow the spec
    // (Chrome, Firefox, Samsung); iOS WebKit reports the opposite sign. Gravity is its negation, or itself on iOS.
    if (typeof M._sgw_motion === "function" && window.DeviceMotionEvent) {
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const sign = ios ? 1 : -1;
      const listen = () => window.addEventListener("devicemotion", (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null) return;
        const ang = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * Math.PI / 180;
        const gx = sign * a.x, gy = sign * a.y, gz = sign * a.z;
        // screen turned by ang (landscape-primary: 90, the device turned counter-clockwise): screen up = device +x
        M._sgw_motion(gx * Math.cos(ang) - gy * Math.sin(ang), gx * Math.sin(ang) + gy * Math.cos(ang), gz);
      });
      // iOS 13+: motion needs a permission asked for from a user gesture: the first finger that lifts
      if (typeof DeviceMotionEvent.requestPermission === "function") {
        const ask = () => { DeviceMotionEvent.requestPermission().then((r) => { if (r === "granted") listen(); }).catch(() => { }); };
        window.addEventListener("touchend", ask, { once: true });
      } else listen();
    }
  }

  // ---- a finger on the picture is the mouse: where it is, and the left button while it is down
  // The game must see three things in three of ITS frames (not the page's animation frames: a heavy game renders less
  // often than the page paints): the pointer arriving, the press, the release. A tap faster than a game frame (a quick
  // finger, devtools / CDP taps: down and up in the same millisecond) used to lose its press: the press waited two
  // animation frames and was dropped when the finger had already lifted, so a GSX button never clicked.
  if (config.pointer !== false && canvas) {
    let id = null, pressed = false, lifted = false, seq = 0;
    const at = (e) => {
      const r = canvas.getBoundingClientRect();
      if (M && M._sgw_mouse_move) M._sgw_mouse_move((e.clientX - r.left) * canvas.width / r.width, canvas.height - (e.clientY - r.top) * canvas.height / r.height);
    };
    // fn once the game has rendered n more frames (or after a second, should it stall)
    const afterFrames = (n, fn) => {
      const start = game && typeof game.frame === "number" ? game.frame : null, t0 = performance.now();
      const poll = () => {
        if (start === null ? performance.now() - t0 > 34 * n : game.frame >= start + n || performance.now() - t0 > 1000) fn();
        else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    };
    const release = (mine) => { if (mine !== seq) return; pressed = false; if (M && M._sgw_mouse_button) M._sgw_mouse_button(0, 0); };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      show();
      if (id !== null) return;
      id = e.pointerId;
      if (pressed && M && M._sgw_mouse_button) M._sgw_mouse_button(0, 0);   // the last tap's release, now
      const mine = ++seq;
      pressed = false; lifted = false;
      try { canvas.setPointerCapture(e.pointerId); } catch { }
      at(e);
      // the game sees the pointer arrive a frame before the press, as it would a mouse that moved there
      afterFrames(2, () => {   // (two: a deferred GSX tree hit-tests against the layout of the frame before)
        if (mine !== seq) return;
        if (M && M._sgw_mouse_button) { M._sgw_mouse_button(0, 1); sent.taps++; }
        pressed = true;
        if (lifted) afterFrames(2, () => release(mine));   // a tap shorter than a frame: the release a frame later
      });
      if (game && game.resumeAudio) game.resumeAudio();
    });
    canvas.addEventListener("pointermove", (e) => { if (e.pointerId === id) at(e); });
    const up = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      lifted = true;
      const mine = seq;
      if (pressed) afterFrames(2, () => release(mine));   // (still waiting for its press: the press lets go a frame later)
    };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    // a finger on the game is the game's: no scrolling, no long-press menu, no made-up mouse events after a tap
    canvas.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  }

  const releaseAll = () => { for (const r of held) r(); };
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
  // shown at once where the main pointer is a finger; anywhere else with the first touch
  if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) show();
  window.addEventListener("touchstart", show, { passive: true, once: true });
  return { sent, layer, show, release: releaseAll };
}
