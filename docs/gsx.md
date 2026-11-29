# GSX: GPU# with JSX

A `.gsx` file is a GPU# file ([gsharp.md](gsharp.md)) in which you can write JSX. Components are GPU# methods that
return elements, state lives in hooks or in the component's fields, styles come from a stylesheet or a `style`
attribute, layout is flexbox. The compiler (`gsc`) lowers the JSX to GPU# and compiles it with the rest of the
project: the elements are built, laid out, hit-tested and painted on the GPU every frame, inside the GPU UI kit's
context, so screen UI and world panels both work. There is no JavaScript, no DOM and no second toolchain.

```csharp
// Code/Hud.gsx
public sealed class Hud : GpuComponent
{
	[Property] public float Speed { get; set; }
	[Local] public int Laps;

	static Element Stat( string label, float value ) =>
		<div class="stat">
			<span class="label">{label}</span>
			<span class="value">{value:F0}</span>
		</div>;

	Element Render()
	{
		var (open, setOpen) = UseState( true );
		return
			<div class="hud">
				<Stat label="Speed" value={Speed} />
				<button onClick={() => setOpen( !open )}>Laps: {Laps}</button>
				{open && <p class="hint">Hold Tab for the map.</p>}
			</div>;
	}
}
```

```css
/* Code/hud.css */
.hud { padding: 32px; gap: 16px; color: #eaf6f4; font-size: 24px; }
.stat { width: 180px; padding: 16px; background: #152f39; border-radius: 8px; }
button { height: 52px; padding: 0 26px; border-radius: 10px; background: #17404c; transition: 0.12s; }
button:hover { background: #21596a; transform: translateY(-2px); }
```

Example: `examples/gsx` (a game menu: tabs, a garage of keyed cards, sliders and switches, a dialog on a
layer, and the same stylesheet on a sign in the world) and `examples/poker` (Texas hold'em against three
players: the table, cards, chips and betting controls in GSX, the game in the same component).
Test: `node tests/gsx/run.mjs`.
Runtime: `shaders/components/sgpu_gsx.glsl`, [src/ui/README.md](../src/ui/README.md).

## Components

* **A class with `Element Render()`** is a UI: the compiler gives it an `OnUpdate` that mounts the render on the
  screen (`Ui.Begin(); if ( Gsx.Begin() ) Gsx.Mount( Render() ); Ui.End();`). Write `OnUpdate` yourself to mount it
  elsewhere: `Ui.BeginWorld( ... )` for a world panel, `Gsx.Mount( root, rect )` for a part of the screen, kit widgets
  (`Ui.Button`...) before or after it in the same context. `Gsx.Begin()` comes after `Ui.Begin` and before any
  element is built; build the tree only when it returns true.
* **A component is a method that returns `Element`**: `<Stat label="Speed" value={Speed} />` calls
  `Stat( label: "Speed", value: Speed )`. Attributes are the parameters by name (optional parameters are optional
  attributes), what is between the tags is the parameter `Element children`, and `key` is identity (below), not a
  parameter. Static methods of other classes work as `<Widgets.Card />`.
* **Elements are values** for the frame: keep them in variables, return them, pass them. `default` is nothing.
  `<>...</>` is a list without a box. `Gsx.Append( list, item )` collects them in a loop.
* **Children**: text; `{expression}` (text, a number, an element, a component call; `{value:F1}` formats as C#
  interpolation does); `{condition && <A />}` and `{condition ? <A /> : <B />}` build only the branch taken (so do
  `return a ? <A /> : <B />;` and `var x = a ? <A /> : <B />;` in code); `{for ( ... ) <Row />}`,
  `{foreach ...}`, `{if ( ... ) <A /> else <B />}` write the statement directly.
* **Tags**: any lowercase name is a box (`div`, `section`, `header`, your own). `span`, `p`, `label`, `b`, `h1`..`h6`,
  `button` and `row` lay their content out in a row; `button` centres it and takes the keyboard focus; `h1`-`h3` and
  `b` set a size and weight. `img` shows a texture (`src={TextureProperty}`, a size from the styles; `uv={new Vector4( u0, v0, u1, v1 )}` shows a
  part of it: icons of an atlas; with `u1` given negative that part is shown turned a quarter clockwise, for a thing
  that lies the other way round). `input` is a
  slider (`type="range"` with `value`, `min`, `max`, `step`), a switch (`type="checkbox"` with `checked`) or a text
  field (`type="text"` with `placeholder`, and `value` for a field that shows what the code gives it).

## State and identity

GPU# has no closures and no heap, so a render is plain code that runs every frame; what lasts between frames is a
field of the component or a hook.

* `var (value, setValue) = UseState( 0 );` — a value of the element that owns the hook (int, float, bool, Vector2,
  Vector3, Color). `setValue( 5 )` and `setValue( v => v + 1 )` store it for the next frame. Without the pair it is a
  handle: `var open = UseState( false ); ... open.Set( !open )`, which also passes to other components
  (`IntState`, `BoolState`...).
* `UseAnimation( target, rate )` — a float that eases towards the target.
* `UseEffect( () => { ... }, [a, b] );` — runs when the dependencies change and on mount; `[]` on mount only.
* A method named `UseSomething` is your own hook: call it from a render, once per statement.
* **Fields** (`[Local]`, `[State]`, `[Property]`) are the component's state and what other components read; hooks
  are for what only the UI cares about and for state per repeated element.

Identity is the call site within its component, as in React: an element or a hook is "the same one" next frame
when the same code builds it. Elements built by the same code several times (a loop) are told apart by order;
give them `key={id}` when the list can reorder or shrink, so state follows the item. State of an element that
was not built last frame starts fresh.

Event handlers and state rules see last frame's layout: a click runs its handler one frame after the release,
and the value it sets is drawn the frame after. A handler is the body of a lambda, compiled in place:
`onClick={() => Page = 1}`, `onClick={() => { Cash -= price; owned.Set( true ); }}`, or a method name.

| Attribute | Runs when |
|---|---|
| `onClick` | pressed and released on the element (or Enter / Space with the keyboard focus on it) |
| `onPress` | the button goes down on it |
| `onMouseEnter`, `onMouseLeave` | the pointer comes over it / leaves |
| `onContextMenu` | the right button goes down on it: `onContextMenu={at => ...}`, `at` the pointer from its top left corner |
| `onDrop` | something dragged was let go on it: `onDrop={( payload, at ) => ...}` |
| `onDragOver` | every frame something is dragged over it, with the same two values (an outline of where it would land) |
| `onChange` (inputs) | the slider, the switch or the text changed: `onChange={v => Volume = v}`, `onChange={text => Typed = text.Length}`. Inputs are controlled: they show the `value` / `checked` you give them |

**Drag and drop.** `draggable={payload}` makes an element draggable: pressing on it and moving starts a drag that
carries the payload (an int: an item's index) to the `onDrop` of what it is let go on. While it lasts, `Gsx.Dragging`
is true, `Gsx.DragPayload` is the payload and `Gsx.Pointer` the pointer, which is all a "ghost" under the cursor needs
(an absolute element with `pointer-events: none`, so what is under it takes the drop). The rules `:dragging` (the
element being dragged) and `:drag-over` (an element something is dragged over) style the two ends. A click does not
fire at the end of a drag. Example: `examples/synty/Code/SyntyInventory.gsx`.

`modal` (or `modal={open}`) on an element makes the UI a menu while it is built: the keyboard focus stays in it and
the player releases the captured mouse so it can be clicked, taking it back when the menu is gone (`Ui.BeginModal`).
A HUD over a game leaves it out. `disabled={...}` turns an element (and what is in it) off for the pointer and applies `:disabled` rules;
`hidden={...}` removes it from the layout.

## Styles

Every `.css` file of the Code folder is a stylesheet for every `.gsx` file. A rule is for a class (`.card`), a tag
(`button`) or an id (`#title`), alone or with `:hover`, `:active`, `:focus` or `:disabled`; `transition: 0.15s` on
the selector eases its states. Other selectors (descendants, `>`), at-rules and nesting are reported as warnings and
skipped. `class="a b"`, `class={on ? "tab on" : "tab"}` and `class:on={on}` pick the rules; `style={{ Name = value }}`
(or a CSS string) and style names used as attributes (`width={120}`) set single values, after the rules. A value is
an expression (`Width = 120`, `Opacity = 0.5f + glow`, `Width = Length.Percent( fill * 100f )`) or CSS text
(`Width = "50%"`, `Border = "1px solid #fff"`), also as the arms of a `? :`.

Lengths are UI units: a screen is 1080 units tall whatever the window is (`Ui.Begin( unitsTall )` changes that),
`px` means units. Colours are display colours as written.

| Group | Properties |
|---|---|
| Flex container | `flex-direction` (column by default, `row`), `flex-wrap`, `justify-content`, `align-items`, `gap`, `row-gap`, `column-gap` |
| Flex item | `flex`, `flex-grow`, `flex-shrink`, `flex-basis`, `align-self` |
| Box | `width`, `height`, `min-`/`max-width`/`height` (units, `%`, `auto`), `padding`, `margin` (and their sides), `display: none` |
| Position | `position: absolute` with `left`, `top`, `right`, `bottom`, `inset`; `z-index` above 0 draws the element on top of the tree; `overflow: hidden` clips; `overflow: scroll` (or `auto`) clips and lets the wheel move what is in the box when it is taller than the box, with a thumb on its right edge; `transform: translate() scale()`; `opacity` |
| Grid | `grid: 68px 1px rgba(255, 255, 255, 0.1)` draws lines every cell over the box (one record, whatever the size: an inventory's cells) |
| Paint | `background` (a colour or `linear-gradient(top, bottom)`), `background-color`, `border`, `border-width`, `border-color`, `border-radius`, `box-shadow` |
| Text (inherited) | `color`, `font-size`, `font-weight`, `font-family` (a font of project.json `sgpu.ui.fonts`), `line-height`, `letter-spacing`, `text-align`, `white-space`, `text-shadow`, `text-stroke`, `accent-color` (inputs and the focus ring) |
| Other | `pointer-events: none`, `tint` (an image's colour) |

Every element is a flex container and `box-sizing` is always `border-box`. Text wraps at the width it gets. An
element takes the pointer when it is drawn under it; what is drawn later is on top.

## Phones: responsive layout

A screen is 1080 units tall, so its width in units says what it is: about 500 on a phone in portrait, 1920 on a 16:9
monitor, 2400 on a phone in landscape. `Ui.Screen` is the safe area (what a notch, rounded corners and the home
indicator leave; `Ui.FullScreen` is all of it, for backgrounds), and GPU# `Screen.Scale` / `Screen.Insets` /
`Screen.Orientation` say the rest (docs/mobile.md). What the kit does for narrow screens by itself, in GSX and in
immediate-mode `Ui.*` alike:

- **Fit to width**: `Ui.FitText( rect, text, style, minSize = 12 )` draws one line at the style's size, or smaller so
  it fits the rect's width (never under `minSize`); `Ui.FitFontSize( ... )` is the size it would use, to place what
  comes under it. Titles and button labels that must stay on one line.
- **Wrap**: `TextAlign.Wrap` (or GSX's default: text wraps at the width it gets) for sentences and footers.
- `Ui.TitleCard` shrinks its title to the screen's width and wraps its line; slider labels (`Ui.Slider`) shrink to
  their column; `Ui.Subtitle` wraps at the screen's width.
- **Breakpoints**: plain code, `bool narrow = Ui.Screen.Width < 900;` (or a GSX `class:narrow={...}`), then smaller
  margins, stacked cards, a smaller map. `examples/ui-kit` (GameUi.gs) does it for its menu, settings, HUD and
  scoreboard; checked at iPhone SE and iPhone 15 portrait and a Pixel in landscape with the player's `--width
  --height --display-scale --safe-area` (docs/touch.md).
- **The on-screen keyboard**: a focused text field (`Ui.TextEntry`, a GSX `<input>`) asks the host for it, and Enter,
  Escape or a tap elsewhere puts it away (`sg_input_text_requested`, docs/touch.md).

## Limits

* A tree: 4096 elements, 1024 texts, 32 levels deep, 8 layers (`z-index`); 1024 persistent records (hooks and elements
  that react) per mounting context; 16 contexts use GSX at a time. A tree that does not fit drops elements
  (`Gsx.Status` is then non-zero and the UI module's dropped counter grows) instead of corrupting anything.
* A text is a GPU# string: 128 characters. Longer text in the source is cut at spaces into several, which wrap one
  after the other (`p` lays them out as lines).
* Style setters fill the element opened last, so an element can't be built inside another element's attribute
  (`width={Measure( <x /> )}`): the compiler says so. Build it before, in a variable.
* A text field holds 32 characters on one line (the keys of a US layout; no caret movement, selection or paste). A click
  takes the keyboard, Enter, Escape, Tab or a click elsewhere give it back. Strings are not component fields in GPU#,
  so the text lives in the field: the handler reads it (`text == "MIAMI"`, `text.Length`) when it changes. The player's
  own keys still act while typing (P and O are its recorder's unless project.json `sgpu.recorder` says otherwise).
* Scrolling is vertical and by the wheel only (no dragging of the thumb, no keys); a scroll box inside another moves with it.
* Not there: rotation, descendant selectors, CSS variables, grid, `em` units, images without a size, effects with cleanup,
  context, portals. The compiler reports what it does not take.

## Cost

Measured on an RTX A4500 at 1920x1080 with `SGPU_UI_PROFILE=1`, the example's garage page (96 elements, 33 of
them texts, 15 reacting to the pointer) next to the sign: 0.45 ms a frame on top of the 0.13 ms of an empty
component while nothing changes, 0.93 ms on a frame that lays it out again; the kit's passes that draw it cost
0.15 ms. Everything a tree is built from is hashed as it is built, and a tree built the same as last frame keeps
its layout: only the build and the paint run. A text that changes every frame (a clock) lays the tree out every
frame, so keep such a HUD small or in a component of its own: one GPU thread runs a tree, and components with a
tree each run in parallel. The first compile of a tree this size takes the driver about 25 s (the whole UI is one
function to it, as with the kit); it is cached after that.

**What the first compile costs, and how to keep it short.** Measured on the same card with `SGPU_COMPILE_TRACE=1`: an
empty tree compiles in 3 s (the runtime), an element adds about 0.1 s, and the total grows faster than the sum of its
parts (Palm City's HUD, 14 elements: 12 s). The driver inlines every call, so a helper is compiled once per place it is
called from, with everything it calls: Palm City's inventory took 115 s while its `Place` (two loops over a grid and the
items) was reached from 130 places, and 29 s once it was reached from one. So:

* call what is large from one place: note what a handler wants in fields (`DropItem`, `Act`) and do it once after the
  tree is built (`SyntyInventory.Settle`);
* hand out data from tables in a loop instead of a call per entry (`LootKind`, `LootFrom`);
* build what repeats in a loop: `{for ( int i = 0; i < 4; i++ ) <Vital key={i} ... />}` compiles `Vital` once, four
  `<Vital />` in a row four times; elements are values, so a loop can also build the boxes that different parents take
  (`SyntyInventory.Render`: one `<Box />` for the two slots and the two grids).

The style setters are not what costs: with every style write removed the same shaders compile 10% faster. The
compile runs in the background: the game starts, and the UI appears when its pipeline is ready.

## How it compiles

`gsc` finds the JSX (a `<` where an expression starts), replaces each element by a placeholder, lets Roslyn parse
the rest to know the statement every element sits in, and writes GPU# with the elements built before the statements
that use them:

```csharp
Element e1 = Gsx.Open( Gsx.K.Button, Gsx.Key( scope, 0x51206d30u ) );   // identity: scope + call site
__GsxCss.B_t_button();                                                 // the stylesheet's rules
uint e1s = Gsx.Interact( e1 );                                         // one question per element that reacts
__GsxCss.S_t_button( e1s );                                            // :hover / :active, eased
if ( Gsx.Clicked( e1s ) ) { setOpen.Set( !open ); }                    // the handler, in place
Gsx.Text( e1, "Laps: " ); Gsx.Add( e1, Laps );
Gsx.AddNode( parent, e1 );
```

`#line` directives map every piece of your code back, so errors carry the `.gsx` line and column.
`gsc --check --lowered File.gsx look.css` prints the lowered file. Sources:
`tools/gsharp/GSharp.Compiler/Gsx/` (GsxSyntax: the scanner and JSX parser; GsxRewriter: placement of the
built elements, hooks; GsxLowering: elements, attributes, children; GsxStyle: properties and stylesheets),
`GSharp.Api/Gsx.cs` (the runtime's API).
