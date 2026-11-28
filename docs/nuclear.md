# The thermonuclear blast

`Code/NuclearWarhead.gs` is the weapon (flight, detonation, the surface sampler, the point light every material
reads); `Code/NuclearVolume.gs` is the blast's appearance: the fireball, the cloud, the shock front and the flash.
The phenomenology follows Glasstone & Dolan, *The Effects of Nuclear Weapons*, for a megaton-class burst at the
miniature world's scale: lengths are in the world's metres (the fireball's maximum is 55 m at VisualScale 1), the
timeline runs in real seconds (slow motion sells the scale: a cloud this size that moved like a 55 m cloud would
read as a firework).

## The weapon

- Left mouse launches the lowest free slot while piloting; R detonates the newest in flight; a flight ends in a
  surface burst by itself. Four slots (`Slot` 0..3), each a `NuclearWarhead` entity; `NuclearArsenal` owns the input.
- The missile is a winged vehicle in air-relative terms: the body's spin and orbit carry it every tick
  (`SurfaceCarry`), and its lift holds the heading along the small world's curve (180 m/s exceeds this world's
  orbital speed, so a ballistic missile would escape). `OnFixedUpdate` re-levels the velocity against the local up
  after every sub-step.
- `Detonate` records the burst's chart point, altitude over the ground, the water fraction under it and the air
  density; `SampleSurface` keeps a 64-point cache of the ground height and wetness round the burst.
- `FlashIntensity` is the fireball as a point light (irradiance x distance squared), the thermal pulse of the real
  event: a brief first pulse, the dip at 52 ms, the second maximum at 0.87 s, then the decline (`ThermalPulse`), in
  the fireball's blackbody colour (`CoreTemperature`). Terrain, ocean, foliage, probes and the globe's shading from
  orbit (`PlanetTerrain.ShadeSolidRelative`) all read it through `Irradiance*`/`SurfaceLight`; it stops at 20 s.
- `Lifetime` (120 s) is the cloud's life and the slot's rearm time; the cloud fades over its last 30 s.

## The timeline (VisualScale 1)

| Age | Fireball | Cloud | Shock and light |
|---|---|---|---|
| 0.017 s | 19 m, 8000 K | | whiteout (veiling glare), the first pulse |
| 0.052 s | 29 m, the dip to 3000 K | | the shock separates (breakaway at 72 ms) |
| 0.87 s | 45 m, the second maximum, 7700 K | | the condensation dome behind the front (0.15 to 2 s) |
| 2 s | 48 m, 5500 K, cauliflower | surface burst: the stem and the base surge begin | the lens line runs out |
| 5 to 14 s | reaches 55 m, 3800 to 2800 K, hands over to the torus | buoyant rise from 2.5 s | glow lights the ground to 20 s |
| 10 s | | 1.4 radii up, the torus rolls (one turn per 30 s), cap radius 1.15 R | |
| 30 s | | 4.4 radii up, cap 2.9 R, the glow dying inside the roll | |
| 60 s | | 7 radii up, cap 5.4 R, the top whitening with condensation | |
| 90 to 120 s | | fades | |

`FireballGrowth`: Sedov-Taylor R ~ t^0.4 to breakaway (0.62 of the maximum at 72 ms), then R ~ t^0.1 to the
maximum. The rise is 9.8 R (1 - exp(-(t - 2.5)/45)); the cap radius R (0.3 + 0.085 t); an airburst's stem is thin
and late (from 20 s), a surface burst's thick (0.45 of the cap) from 2 s; the base surge reaches 1.6 R.

## The volume renderer

Everything is per blast, in `PrepareVolume` (the simulation's OnUpdate) and three Frame kernels:

1. **Screen tile.** The bound sphere of every part (with its displacement) is projected to a screen rectangle
   (`ScreenRectangle`, the tangent directions in each axis). The march resolution follows the rectangle: two texels
   per pixel below 256 px, one above, 32 to 1024 texels a side (512 with several blasts, each in its quadrant of the
   1024x1024 atlases). A blast seen from orbit is as crisp as one filling the screen; a sub-pixel blast composites
   the tile's mean scaled by its share of the pixel (energy, not a texel).
2. **MarchCoarse** (a quarter of the tile): 24 shape-only steps with envelope leaps find where matter lies along
   each ray (first and last depth).
3. **MarchFine**: the 3x3 coarse neighbourhood's interval, 48 steps with envelope leaps through empty space, early
   out at 1 % transmission. Temporal: every texel marches while the fireball grows fast (age < 1.5 s), a checker
   after, a quarter once the cloud rolls slowly (> 10 s); the other texels reproject last frame's atlas along the
   same view direction (the atlases alternate by `VolumePhase`; the previous camera and rectangle are Locals).
   Output per texel: premultiplied radiance and transmission, and the first, last and median (transmission 0.5)
   matter depths for the composite's soft depth test.
4. **DrawVolume** (a screen Draw by the lowest live slot): `ScreenShock` for every blast, then the blasts' layers
   in per-ray entry order, each `VolumeLayer` sampling its tile bilinearly, raising the transmission to the opaque
   surface's fraction of the matter interval (the sky's `CloudOver` formula) and keeping the sky's clouds in front.

**Shape** (`PartDistances`): four signed-distance parts in the blast's local frame: the fireball sphere, the torus
(vortex ring tube plus a dome), the stem cylinder, the base surge (a rolling ring plus a sheet). The nearest part
by its envelope defines the material. Each is displaced by 0.3 of its size by the detail, so the surfaces billow;
the undisplaced parts (`ShapeDensity`) serve the shadow taps and the fireball's light.

**Detail**: a periodic 128^3 noise atlas baked once by slot zero (`BakeNoise`, 2080x1040, bordered 130-texel
slices so bilinear taps never cross slices): billowed value noise 1 - |2n - 1| in coarse (4, 8 cycles) and fine
(16, 32) channels, inverted Worley cells, and a low-frequency warp source. The noise domain of the cap is unrolled
round the vortex ring and rotated by the roll (the cauliflower rides the roll-over), re-embedded at a radius that
never collapses onto the axis; the stem's drafts upward; the surge's spreads. The fine octaves fade out when a
texel's world footprint spans them, the coarse after (band-limited by distance: no sparkle from orbit).

**Light**: blackbody emission by temperature (`Incandescence`: Stefan-Boltzmann's fourth power, 300 at the second
maximum, an orange 6 by ten seconds, a dark red 1 by half a minute); hot matter's albedo falls to almost nothing
(soot and glowing gas); the sun through four exponential shadow taps with a detail tap shading the creases, three
multiple-scattering octaves (Wrenninge) so thick cloud keeps a glow, a dual-lobe Henyey-Greenstein phase; the
fireball as the cloud's own lamp through two shape taps; sky ambient by depth. The lights are held over two matter
steps. Cloud albedo is soot and nitrogen dioxide (brown-red in the lobes, grey in the creases), the stem and surge
ground dust (white spray and steam over water), the cap top condensation-white after a minute.

**Shock** (`ScreenShock`, screen space): the shock front is a thin spherical shell of index excess (Gladstone-Dale
from the density jump, which weakens as the front runs out); the sight line's deflection is the gradient of the
optical path through the shell (`ShellDeflection`), diverging at the limb: a lens line a few pixels wide, the
scene sampled at that offset, with the gradient of the deflection as a bright/dark pair (schlieren). Nothing moves
inside the shell. The condensation dome is an analytic thin shell at 0.9 of the shock radius, seen mostly at its
limb, from 0.15 to 2 s in humid air. The flash's veiling glare whites the frame for the first tenths of a second
(capped at 6, bloom caps at 64 and AgX clips above about 16).

## Cost and budget

The tile bounds the work: a far blast marches a few thousand texels, a blast filling a 1280x720 screen about
740k, each 48 steps at most with the lights every second step. Measured on the RTX A4500 at 1280x720 (ground view,
surface burst 500 m away): 24.4 ms without the blast, 26.4 ms at 3 s (the fireball over a third of the screen),
24.4 ms at 12 s (the quarter-rate march). The goal is the blast under 3 ms at its worst, and it is.

## Reviewing

`C:\w\nukefx.sh <dir> ex ez eyeHeight targetLift` builds a throwaway fixture (a copy of island-gs with a review
camera at the chart point and slot zero detonating 25 m over the garrison compound at tick 120); `nukefx-ground`
(500 m, 20 m up) and `nukefx-orbit` (2.5 km up) are the two views. Tile the frames with `node C:\w\pngtile.cjs`
and delete the capture folder afterwards.
