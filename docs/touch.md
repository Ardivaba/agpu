# Touch and mobile input

Fingers, gestures, device tilt, the on-screen keyboard and on-screen controls are an engine feature: the same code
path on Android, iOS, the editor's mobile preview and the macOS / Windows players (`--touch`). A game reads them in
GPU# (`Input.Touches`, `Input.Tap` ...), in GLSL (`sgTouch*`) and in CPU components (the same functions), and older
games that only know the mouse keep working: the first finger is the mouse.

Code: `src/game/touch.c` (+ `touch.h`), `shaders/engine/touch_overlay.frag`, `shaders/include/sgpu.glsl` ("touch"),
`shaders/components/sgpu_cpu.hpp`, `tools/gsharp/GSharp.Api/Services.cs` (`Input`). Example: `examples/touch-lab`.

## Hosts (sgpu.h)

```c
enum { SG_TOUCH_BEGAN = 0, SG_TOUCH_MOVED = 1, SG_TOUCH_ENDED = 2, SG_TOUCH_CANCELLED = 3 };
#define SG_TOUCH_MAX 10
void    sg_input_touch(sg_game*, uint64_t id, int32_t phase, float x, float y, float pressure, float radius);
void    sg_input_set_touch_screen(sg_game*, int32_t on);
typedef struct sg_motion { uint32_t size, flags; float gravity[3], acceleration[3], rotation_rate[3]; } sg_motion;
void    sg_input_motion(sg_game*, const sg_motion*);          /* flags: SG_MOTION_GRAVITY | _ACCELERATION | _ROTATION */
int32_t sg_input_text_requested(sg_game*);
void    sg_input_text(sg_game*, const char* utf8);
/* DPI and safe area: sg_view_set_display (docs/mobile.md) — the on-screen controls read it from the view */
```

- **Fingers**: `x, y` are view pixels with a bottom-left origin (the space of `sg_input_mouse_move`). `id` is anything
  that stays the same for one finger (Android pointer id, a `UITouch*`). `pressure` 0..1 and `radius` (view pixels):
  0 when unknown. Up to 10 at once. A host that calls `sg_input_touch` sends **no** mouse events for fingers.
- **Touch screen**: `sg_input_set_touch_screen(game, 1)` on a phone, a tablet, the editor's mobile preview. Only then
  does the engine draw its on-screen controls. The desktop never shows them.
- **Motion**: screen axes (x right, y up, z out of the screen), already turned to the interface orientation; m/s² and
  rad/s. Gravity points down: (0, -9.81, 0) held upright in portrait, (0, 0, -9.81) flat on a table.
- **Keyboard**: poll `sg_input_text_requested` every frame; show the soft keyboard while it is 1. It is 1 while the
  game asks (`Input.ShowKeyboard`) or while a UI text field (`Ui.TextField`, GSX inputs through the kit) has the focus:
  focusing a field shows it, Enter / Escape / a tap elsewhere puts it away, with no game code. Typed text goes to
  `sg_input_text` (one character per frame becomes a key press of its JavaScript key code, plus `Input.TypedChar`);
  Backspace and Enter as `sg_input_key` 8 / 13.
- `sg_input_focus_lost` (and `sg_game_set_suspended`) cancels every finger and lets go of every key the controls held.

## What happens to a finger

It lands on one owner and keeps it until it lifts:

| Owner | When | Does |
|---|---|---|
| the stick | on it (fixed) or in the lower left (floating: 40 % of the width, the lower 55 %) | presses its four keys past a third of its reach; `Input.Stick` -1..1 |
| a button / the menu button | on it | holds its key while the finger stays |
| the look area | `"look"` set, anywhere else | its drag is mouse motion (`iMouseDelta`, `Input.AnalogLook`): a first-person look; a short tap clicks |
| the game | everything else | `Input.Touches`, the gestures; the first is the mouse |

**The UI comes first.** A finger that lands in the floating stick's zone first moves the pointer there; when the UI
reports interactive screen UI under it (a button, a field: GSX or the kit, one or two frames later), the finger is the
game's (a tap on the UI); otherwise the stick takes it where it landed. Lobby buttons, keypads and menus in the lower
left work under a floating stick. (Without a UI module the stick takes it at once.)

**The controls step aside** while a modal UI is up (`Ui.BeginModal()`, a GSX root with `modal`): hidden, claiming no
finger, and fingers already on them let go. A game hides them itself with `Input.SetTouchControls( false )` (all) or
`Input.SetTouchControl( TouchControl.Stick | Buttons | Menu | Look, visible )`; calling it every frame is fine (GLSL
`sgSetTouchControls(mask, on)`, GPU event 35 / `SG_EVENT_TOUCH_CONTROLS`; CPU components: not yet).

**Mouse emulation**: the first game finger moves `iMouse` and presses the left button a frame later (the game sees the
pointer arrive first), and lets go a frame after the press at the earliest (a tap shorter than a frame still clicks). It
is on unless the game's sources read touches (`Input.Touches`, `Input.Tap/Swipe/Pinch/Pan/LongPress`, `sgTouch*`) or project.json says `"mouse": false` (or the web's
`"pointer": false`); `"mouse": true` keeps it on for a game that reads touches. Whether the sources read touches is a build-time fact in an
exported game: `tools/package.mjs` (every native, Android and iOS export goes through it) writes
`game/.sgpu/touch.json` `{"readsTouches": bool}`, which the runtime reads; only a project run from its folder (the
editor, the player on a source folder) is scanned at load (`.gs/.glsl/.gsx/.cs/.hpp` files, two folders deep).

## project.json

`"sgpu": { "touch": { ... } }` (the web's `"sgpu": { "web": { "touch": ... } }` is the same schema and still read; the
web export takes `sgpu.touch` when there is no `sgpu.web.touch`):

```json
"touch": {
  "stick": [87, 65, 83, 68],                       // keys for up, left, down, right; or { "keys": [...], "mode": "floating" }
  "buttons": [ { "label": "JUMP", "key": 32, "main": true }, { "label": "RUN", "key": 16 } ],   // right to left, up to 6; a row that would reach the stick wraps upward (portrait); key 1 / 2 / 4 = mouse buttons
  "menu": 27,                                      // a corner button that presses this key
  "look": { "sensitivity": 1.4 },                  // or true: drag the free screen to look
  "mouse": true,                                   // the first finger is the mouse ("pointer" is the web's name)
  "size": 1, "opacity": 1,                         // scale and opacity of the controls
  "show": "touch",                                 // "always" (also without a touch screen) or "never"
  "showTouches": false                             // a dot under every finger (tests, videos; env SGPU_TOUCH_SHOW=1)
}
```

The controls are drawn by the engine after the picture is presented (one full-screen draw, `touch_overlay.frag`), at
the display scale of `sg_view_set_display` (sizes are in points: stick 132, main button 92, buttons 64, menu 44;
smaller when the screen is under 420 points tall) and inside its safe area. Labels are up to four characters (A-Z,
0-9, `- + ! ? . < > ^ * / #`). They are in screenshots and recordings.

## Games

GPU# (`Sandbox.Input`, positions in pixels with a bottom-left origin like `iMouse`):

```csharp
var touches = Input.Touches;                      // Count, Get( i ): Id Position StartPosition Delta Phase Down Began Ended Time Pressure Radius
if ( Input.Tap.Happened ) Fire( Input.Tap.Position, Input.Tap.Count );   // Count 2: a double tap
if ( Input.Swipe.Happened ) Dash( Input.Swipe.Direction, Input.Swipe.Speed );
if ( Input.Pinch.Active ) { Zoom *= Input.Pinch.Delta; Yaw += Input.Pinch.Rotation; }   // Scale, Center too
if ( Input.Pan.Active ) Offset += Input.Pan.Delta;                       // Fingers: 1 or 2
if ( Input.LongPress.Happened ) Inspect( Input.LongPress.Position );
Vector3 g = Input.Tilt;                           // gravity in g; Input.RotationRate, Input.Acceleration, Input.HasMotion
Vector2 move = Input.Stick;                       // the on-screen stick, analog
Input.ShowKeyboard( editing );                    // every frame is fine; Input.KeyboardVisible, Input.TypedChar
bool phone = Input.HasTouchScreen;                // Input.TouchControlsVisible
```

GLSL (every pass, and CPU components through `sgpu_cpu.hpp`): `sgTouchCount() sgTouchPos(i) sgTouchId(i)
sgTouchPhase(i) sgTouchDown(i) sgTouchStart(i) sgTouchDelta(i) sgTouchPressure(i) sgTouchRadius(i) sgTouchTime(i)`,
`sgTapped() sgTapPos() sgTapCount() sgSwiped() sgSwipeDir() sgSwipeSpeed() sgPanning() sgPanDelta() sgPanFingers()
sgPinching() sgPinchDelta() sgPinchScale() sgPinchRotation() sgPinchCenter() sgLongPressed() sgLongPressPos()`,
`sgGravity() sgAcceleration() sgRotationRate() sgTilt() sgHasMotion() sgTouchStick() sgTouchScreen()
sgTouchControls() sgTypedChar() sgKeyboardShown() sgShowKeyboard(bool)`.

Edges (a finger began / ended, a tap, a swipe, a long press, a typed character) are seen once by the frame passes
(`OnUpdate`) and once by the tick passes (`OnFixedUpdate`, its first tick of a frame), like the keyboard's "pressed"
row. `Delta` is since the last frame in `OnUpdate` and since the last tick in `OnFixedUpdate`. Gestures are timed by
the game's frame clock (deterministic under the player's fixed `--dt`): a tap is under 0.3 s and 12 points of travel,
a double tap within 0.35 s and 40 points, a long press 0.5 s still, a swipe over 50 points in under 0.5 s.

Where it lives on the GPU: 40 RGBA32F texels in the local player's input row of `sg_players` (row 4p+3, texels 2..41;
layout in `src/game/touch.h`). CPU components get the same block through `SgCpuFrame::touch`.

## Testing without a phone

```bash
build/sgpu-player examples/touch-lab --headless --frames 80 --width 1280 --height 600 --touch --display-scale 2 \
  --safe-area 60,0,60,30 --screenshot out.png \
  --input "4:T:1:b:800:200;5:T:1:e:800:200;20:T:3:b:700:150;22:T:3:m:950:150;23:T:3:e:1000:150;2:g:2.5:-9:-3;70:t:Hi"
```

- `F:T:ID:PHASE:X:Y` a finger (PHASE `b` `m` `e` `c` or 0-3; X Y view pixels from the top left), `F:g:GX:GY:GZ`
  gravity, `F:t:TEXT` typed text, `F:p:X:Y` the pointer (macOS; Windows has `T` and `p`).
- `--touch` turns the touch screen on, `--display-scale S` and `--safe-area L,T,R,B` set the display (view pixels).

## The web

`web/js/touch.js` keeps drawing its DOM controls (and the finger-as-mouse) from the same project.json block; it also
forwards every finger on the canvas to the engine (`sgw_touch`, with the engine's own mouse emulation off) and the
device's gravity (`sgw_motion`, from `devicemotion`), so `Input.Touches`, the gestures and `Input.Tilt` work in a
browser too. `accelerationIncludingGravity` is negated into gravity (Chrome, Firefox, Samsung follow the spec: +9.81 on
z face up) except on iOS WebKit, whose sign is already gravity's; the screen's angle turns it into screen axes. iOS
asks for permission first: touch.js calls `DeviceMotionEvent.requestPermission()` when the first finger lifts (a
gesture iOS accepts); refused, `Input.HasMotion` stays false.

## Examples playable by touch (project.json only)

- `examples/topdown`: the stick walks (WASD), RUN holds Shift.
- `examples/frontier`: the stick walks, a drag on the free screen looks around, JUMP / RUN, the menu button is Esc.
- `examples/audio-town`: as Frontier, plus DUCK (Ctrl).
- `examples/pushover`: the stick walks, a drag looks, PUSH / CHRG are the left / right mouse buttons, JUMP, RUN, the
  menu; its HUD (image.glsl) keeps to `iSafeArea`, scales with the width and drops the key hints under touch controls.
- `examples/touch-lab`: everything above, drawn.
