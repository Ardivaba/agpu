# Palm Royale casino: construction and maintenance guide

This records the building as assembled on 9 November 2026: the furnished first
floor, nineteen furnished second-floor rooms/circulation spaces, two usable
stairs, and the Sunset-inspired entrance court. It is the handover for continuing
the building without losing its source assets, dimensions or gameplay routes.

## Design references and development stages

Shadow's references are on the local desktop:

- `C:/Users/Shadow/Desktop/casino_Finals_033_0005.webp`: first-floor plan and room grouping.
- `C:/Users/Shadow/Desktop/casino_Finals_047_0003.webp`: interior/office finish reference.
- `C:/Users/Shadow/Desktop/casino_Finals_054_0003.webp`: Sunset Hotel casino frontage,
  gold fans, illuminated columns, original signage and sculptural fountain.

The previous casino was replaced with a layout assembled from owned Synty Casino
architecture. The first pass established floors, walls and openings before
furnishing. Ten room modules then furnished the first floor. A second-floor
programme was researched, blocked out and connected with stairs before nineteen
separate room assignments furnished it. The exterior was adapted to that playable
two-storey footprint; the reference's hotel tower was not built.

Useful Git checkpoints:

| Commit | Stage |
| --- | --- |
| `ba34bf2ae` | Replacement architectural shell |
| `d23183fbb` | Furnished first floor |
| `8495c25f2` | Upper-floor blockout and stairs |
| `22ed0b239` | Furnished upper floor and Sunset entrance court |

The upper programme follows hospitality uses found above casino gaming floors:
restaurant, cocktail lounge, private dining and quieter gaming, supported by a
kitchen and service rooms. Research links and their original review date are
retained in [README.md](README.md#second-floor-layout-and-research). These are
programme references, not copied building plans.

## Coordinates, structure and circulation

Authored coordinates are **metres, Y up**. X increases east; negative Z is north
in the plan. Room bounds are `[minX, minZ, maxX, maxZ]`, measured to wall axes.
The building footprint is X=5..45, Z=-35..-5: **40 x 30 m per floor**. Internal
clear dimensions are smaller than the plan rectangles because walls occupy space.

| Datum or dimension | Value |
| --- | --- |
| First-floor walking surface | Y=5.2 m |
| First-floor ceiling underside | Y=8.2057 m |
| Second-floor walking surface | Y=8.30630741421 m |
| Second-floor ceiling underside | Y=11.31205021421 m |
| Normal source module grid | 2.5 m |
| Ordinary structural wall thickness | 0.225 m |
| Public stair flight width | 2.2 m |
| West escape/service stair flight width | 2.0 m |
| Main service/gallery widths | 2.5 m |

The south entrance is centred at `[23.75,5.2,-5]`. The first-floor gaming hall
wraps around the west service wing and secure vault. The public stair is in the
southeast core, with two flights and a turning landing. Its opening through the
shared slab is X=39..44.5, Z=-12.5..-7.5, protected by rails. The separate west
stair reaches the upstairs west lobby near `[5,8.3063,-28.75]` from a ground path.
It does not pass through the vault or counting room.

The reserved lift bay is now operational: an original Synty cabin travels between
the floors, with separate cabin and landing leaves. See the lift implementation
section below. The existing stairs remain independent routes.

## First-floor organisation

[tools/casino.mjs](tools/casino.mjs) owns the shell and named room rectangles.
[tools/casino-room-set.mjs](tools/casino-room-set.mjs) registers ten furnishing
modules in [tools/casino-rooms](tools/casino-rooms):

| Module | Function and major elements |
| --- | --- |
| `counting.mjs` | Counting desks, cash storage and working clearances |
| `office.mjs` | Manager/cashier office, desk, records and guest seating |
| `staff.mjs` | Staff seating and kitchenette |
| `washrooms.mjs` | Six cubicles, sanitary fixtures and hinged cubicle leaves |
| `corridor.mjs` | West staff circulation, signs and fixtures |
| `vault.mjs` | Secure lobby, original grille entrance and vault storage |
| `foyer.mjs` | Reception, arrival space and aquarium features |
| `core.mjs` | Public stair/lift approach |
| `gaming-north.mjs` | Northern gaming area |
| `gaming-main.mjs` | Connected central/southern gaming, slots, blackjack and billiards |

First-floor finishes follow the reference grouping: pale octagonal reception and
counting floors, timber office flooring, red vault tiles and gold patterned
gaming flooring. Emerald/gold source panels are the closest owned office finish;
the exact padded diamond finish in reference 047 was not found in the pack.

## Second-floor room ownership and finishes

[tools/casino-upper.mjs](tools/casino-upper.mjs) owns room bounds, walls, openings,
stairs, shared slabs, roof and assembly. Each of the following modules lives in
[tools/casino-upper-rooms](tools/casino-upper-rooms), exports `assets`, `finish`
and `build(world,{F,light,base,ceiling})`, and owns its furnishing placements.
The [registry](tools/casino-upper-room-set.mjs) imports all nineteen and creates
their floor/wall material variants. Texture names below are original Casino
texture stems; a filename containing `wallpaper` can intentionally be used as a
patterned floor finish.

| Module | Plan size, m | Contents | Wall / floor texture |
| --- | --- | --- | --- |
| `security.mjs` | 7.5 x 5 | Two workstations, four monitors, records | `tile_tex_07` / `tile_tex_05` |
| `it.mjs` | 5 x 5 | Three server cabinets and diagnostic workstation | `tile_tex_09` / `tile_tex_05` |
| `west-lobby.mjs` | 12.5 x 2.5 | Clear escape/service landing, signs and safety fixtures | `tile_tex_09` / `tile_tex_10` |
| `pantry.mjs` | 12.5 x 2.5 | Storage, washing and supported serviceware | `tile_tex_09` / `tile_tex_05` |
| `kitchen.mjs` | 12.5 x 10 | Cold preparation, refrigeration, counters and trolley | `tile_tex_09` / `tile_tex_05` |
| `washrooms.mjs` | 7.5 x 10 | Four cubicles, three basins and privacy screen | `tile_tex_09` / `tile_tex_03` |
| `washroom-lobby.mjs` | 5 x 5 | Seating, signs and clear door approaches | `hotelwall_04` / `tile_tex_03` |
| `accessible.mjs` | 5 x 5 | Single toilet, source assist rails, wall-hung basin, transfer and turning space | `tile_tex_09` / `tile_tex_03` |
| `service.mjs` | 2.5 x 30 | Service corridor, signs, lighting and safety fixtures | `tile_tex_09` / `tile_tex_10` |
| `poker.mjs` | 12.5 x 10 | Three tables, eighteen gaming seats, host/waiting area | `hotelwall_04` / `wallpaper_tex_02` |
| `private-a.mjs` | 7.5 x 10 | Blackjack for four, sofa and refreshments | `hotelwall_04` / `wallpaper_tex_02` |
| `private-b.mjs` | 5 x 10 | Longitudinal poker table, six seats and waiting area | `hotelwall_04` / `wallpaper_tex_02` |
| `north-gallery.mjs` | 25 x 2.5 | Connection to all three gaming rooms | `hotelwall_04` / `tile_tex_01` |
| `private-dining.mjs` | 7.5 x 7.5 | Eight-seat joined dining table and service station | `hotelwall_04` / `wood_tex_01` |
| `members.mjs` | 7.5 x 7.5 | Eight seats, reading shelf and refreshments | `hotelwall_04` / `wood_tex_01` |
| `restaurant.mjs` | 15 x 10 | Twenty-eight seats, table settings and service station | `hotelwall_04` / `wood_tex_01` |
| `east-gallery.mjs` | 2.5 x 17.5 | Main public circulation between stair and hospitality | `hotelwall_04` / `tile_tex_01` |
| `cocktail.mjs` | 7.5 x 7.5 | Nine seats and three original modular bar counters | `hotelwall_04` / `wood_tex_01` |
| `public-lobby.mjs` | 7.5 x 10 | Public stair arrival and working lift frontage | `hotelwall_04` / `tile_tex_01` |

The restaurant sits on the south windows. Quiet gaming is north of the gallery.
Kitchen, pantry and wet rooms occupy the west service wing. Food/service access
reaches dining without crossing the poker salon. Furniture positions preserve
these routes, chair pullback, door swings and working sides of counters.

## Synty asset pipeline

Use suitable owned Synty assets before making geometry. Begin at the
[shared Synty catalog](../../tools/synty-assets/README.md). The imported runtime
catalog is [models/palmcity/catalog.json](models/palmcity/catalog.json); it records
model bounds and generated parts. Exact selected source model names and import
options live in the asset registries and each room's `assets` export.

| Source | Role |
| --- | --- |
| `POLYGON_Casino_SourceFiles_v5` | Modular architecture, doors, gaming furniture, bathroom fixtures, decorative lights, signs and fountain |
| `POLYGON_Office_SourceFiles_v4/SourceFiles` | Tables, chairs, workstations, kitchen/service units, signs and accessories |
| `POLYGON_Palm_City_SourceFiles_v3/SourceFiles` | Palms, planting and wall-hung basin, plus existing island assets |
| Other owned packs selected by room exports | Supporting props; inspect the explicit source prefix before replacing |

Sources are read from Downloads by default. `SYNTY_SOURCE_DIR` or `--source-dir`
can point the importer to another pack root. FBX extraction, material-slot
mapping and texture copying are handled by [tools/import-assets.mjs](tools/import-assets.mjs).
Room assets use dedicated keys (`up_*` upstairs) so placements and bounds remain
traceable. Conversion writes this project's GLBs/textures, not the source packs.

Core architecture uses `SM_Bld_Base_Wall_01`, the matching single/double doorway
modules, `SM_Bld_Base_Wall_Window_01`, and `SM_Bld_Base_Floor_Combined_01`.
Stairs, railings, mouldings, doors and facade details are source meshes too.
Measured resizing and material reassignment adapt them to the plan. Invisible
collision supports are authored separately where needed for reliable physics.

## Assembly rules that prevent previous defects

1. **Measure actual geometry.** `casinoRoomApi.F` rotates/scales the catalog bounds
   and places the measured footprint centre at X/Z and its lowest point on the
   supplied support height. That height is not always the room floor: desktop
   and shelf props use their actual support surface. Plain `world.place` uses
   source-origin semantics, so do not interchange these calls blindly.
2. **Use exact transforms and watertight joints.** Architecture uses precise
   quarter-turn quaternions. Floor imports snap tiny conversion noise within
   20 micrometres to the 2.5 m grid. Walls stop at adjoining wall/frame faces.
3. **Assign finishes to source triangles.** `casino-finishes.mjs` chooses the
   room-facing material on the original wall faces, including window walls.
   It does not add wallpaper planes. Upstairs wall runs end at adjacent room
   boundaries before tiling: otherwise one large triangle can carry a
   neighbouring room's wallpaper across a partition. The upper audit samples
   near triangle corners to detect this failure, not just at triangle centres.
4. **Share the floor/ceiling slab.** Upstairs floor finishes replace only upward
   triangles of the original slab; its downstairs-facing underside stays ivory.
   The stair void is excluded. There is no coplanar floor overlay. A full source
   slab roof closes the second-floor rooms.
5. **Measure openings, not decorative frame bounds.** `casinoAperture` reads the
   real clear aperture. Leaves are centred in it with 3 mm working reveals.
   Source moulding rebates, bottom sweeps and moving meeting stiles block light.
   The west escape jamb rebates extend 90 mm below floor to block oblique corner
   rays. Public arches remain open where doors would obstruct circulation.
6. **Separate fitted fixtures from loose objects.** Plumbing and mounted/fitted
   elements stay fixed. Loose cards, chips, cups and movable furniture receive
   native bodies and `PalmProp`; moving assembly parts follow their root.
   Hollow desks/cubicles must not acquire solid boxes across their usable voids.
7. **Support thin cards robustly.** Five gaming tables have invisible 80 mm-deep
   contact pads entirely within their tops, flush with the source felt. Thin
   cards previously fell through triangle-mesh tables during speculative contact
   resolution. Keep the cards dynamic and preserve these pads when moving tables.

There are **45 casino hinged leaves**: 24 downstairs and 21 upstairs, including
ten cubicle doors across the two floors. With the mansion's fourteen, the island
uses 59 joints; `project.json` reserves 128. Doors can be pushed or operated with
**E**. Open/closed settling, interaction and passage are tested separately.

Upper doorway frames use three measured box colliders for jambs/header. Their
openings stay empty, while avoiding unnecessary consumption of the native large
mesh-body budget. Do not replace every small fixture with a mesh collider.

## Sunset exterior

[tools/casino-exterior.mjs](tools/casino-exterior.mjs) builds the court after the
two floors. [tools/casino-exterior-assets.mjs](tools/casino-exterior-assets.mjs)
contains the fifteen selected exterior source assets and conversion options.

The composition uses navy/gold lower cladding, green upper cladding, cornices,
gold fans, original palm-topped Casino sign and Sunset Hotel crown. A supported
rooftop screen carries the crown; it is signage, not a completed hotel floor.
The roughly ten-metre coffered portico has original luminous green columns and
bulb/downlight fixtures. Cladding skips actual windows, doors and the west stair;
the lower west cornice also stops clear of that stair landing.

The original crescent basin sits at `[23.75,5.2,8.3]`, with its matching source
water mesh, rock mound and silver twisting sculpture. Three GPU particle jets
animate the fountain. The water currently uses a translucent source surface;
it is not the mansion pool's full swimming/underwater system. Keep the water
mesh aligned to the basin's source origin rather than recentering it independently.

Two unobstructed walks flank the basin. Palms have buried root flares, with rock
beds offset from trunks. Garden rails define the frontage, and the drive passes
outside the pedestrian court around Z=19. The ground pads and route grading are
owned by `casino.mjs`/`world.mjs`; paving must retain ground clearance when edited.

## Day/night lighting

Physical Synty fixtures own the room lights. Ceiling lights point downwards:
omnidirectional lights fitted flush to the ceiling previously cast large grazing
silhouettes from neighbouring housings. Luminous companion meshes select source
emissive-mask regions, leaving metal/textured housings intact. Companion names
follow their parent so cutaway captures hide both together.

`SyntyLights.gs` has 64 lights per spatial cell to accommodate both storeys.
`PalmNight.gs` handles the day/night transition, and `PalmSign.gs` preserves the
original sign atlas while adding night backlighting. Sign materials bypass the
moonlight recolouring pass. Facade, fountain and palm uplights belong to visible
fixtures. Transparent windows transmit daylight and local light; `PalmWindow`
supplies the separate movement barrier needed by transparent openings.

## Arrival, lift and playable casino pass

The next pass retains the approved room plan and makes the building usable as a
destination. [tools/casino-arrival.mjs](tools/casino-arrival.mjs) owns the added
grounds. It imports three original Synty assets (road tile, line marking and
accessible parking sign), reusing owned benches, troughs, planting, columns,
coffers, lamps, wheel stops and delivery props.

- East parking: six spaces, with a wider accessible bay and adjacent transfer
  aisle, a six-metre manoeuvring aisle and a level pedestrian link to the east
  garden route. The parking approach joins the arrival drive beyond the court.
- West frontage: a drive-through covered passenger drop-off, waiting bench,
  taxi sign and bollards outside the carriageway. Its nominal roof height above
  the paving is 3.75 m.
- West service side: a separate delivery approach/apron, a marked van bay and
  an unloading strip. The pallet and two crates have physics and measured support.
- Fountain court: inward-facing benches backed by planted troughs, while both
  through walks remain clear. New parking/service exclusions are consumed by
  the grove generator before placing trunks and understory.

Exact bounds, bay dimensions, transfer aisle and routes are stored in
`layout.json` under `casino.arrival`. Keep the first-floor source slabs, path
grading and new paving joined without coplanar overlap. Arrival props use measured
box colliders where their shape permits, preserving the native large-body budget.

### Lift implementation

[tools/casino-lift.mjs](tools/casino-lift.mjs) and its asset registry place the
original Casino elevator shell, cabin insert and separate source sliding leaves.
The shaft is the reserved X=37.5..40, Z=-15..-12.5 bay. The shared slab excludes
that bay; the cabin supplies its own floor. Landing threshold strips meet the
source sill. Source shell joints are inset slightly to avoid coincident faces.

[Code/PalmLift.gs](Code/PalmLift.gs) owns a two-stop state machine: open, closing,
travelling, opening and closed at a landing. **F** at a landing calls/opens the
lift; **F** inside selects the other floor. Only the aligned landing can open.
A doorway sensor reopens the doors when the walker occupies the threshold.
Movement accelerates/decelerates and the cabin light follows the cabin.

The leaf imports are recentered on their measured body centres. This avoids a
native kinematic-body transform offset for non-centred source geometry. Do not
reimport the original leaves without preserving that pivot correction.

`PalmLiftPart` drives native kinematic bodies. `FlatWalker` applies cabin travel
before walking input, even while F1 is open. `Flat.gs` uses the current cabin
floor datum so ray-scene updates cannot make a rider sink or jitter by one tick.
Analytic landing barriers supplement real doors during travel, and a measured
head-height limit keeps jumping inside the cabin ceiling.

### Seating and games

[tools/casino-gameplay.mjs](tools/casino-gameplay.mjs) runs after both floors and
arrival have been assembled. It attaches stations to existing Synty furniture;
it does not duplicate chairs. Seat eye positions use source cushion heights.
[Code/PalmCasino.gs](Code/PalmCasino.gs) owns the local wallet, selected station,
input and seated camera; `PalmCasinoStation.gs` supplies the furnishing transform.

**E** sits at the indicated seat, and **Q** leaves. At a slot machine, **Space**
spins; at blackjack it deals. **1/2/3** choose the stake, and **H/S/D** hit, stand
or double an initial two-card blackjack hand. An unfinished round settles before
leaving. The wallet starts with 1,000 fictional chips; no money or external
account is involved. The HUD presents rules, current stake, outcome and return.

Blackjack uses a shuffled single deck, aces adjusted to avoid bust where possible,
dealer standing on all 17, a 3:2 natural-blackjack return, and doubling on the
first two cards. Split and insurance are not implemented. Slots use five rotating
original Synty reel cylinders and consecutive matching symbols from the left.
Returns include the stake: two matching returns the stake, three pays 5x, four
pays 15x, and five pays 50x. A stake-only return is shown as a push. **R** replenishes
the local wallet when it falls below the minimum stake. State resets on relaunch.

`SyntyCarry` defers E when the casino controller owns a valid use target or seated
session, while an already-held prop keeps priority. The effects panel suppresses
gameplay input. Keep door/pickup regression checks when changing targeting.

### Service-room details

The source `SM_Prop_Hand_Rail_01` was found in the Casino pack and inspected in
the standalone player. It is 0.948 m long, with two actual wall plates. The
accessible washroom now mounts one grip beside the toilet and another above the
source's tall cistern/open lid; the transfer side remains free. The paper holder
was moved clear of the side grip. No custom grab-bar mesh was required.

The kitchen has an additional source extinguisher by the clear exit-side aisle.
Its layout metadata records the cold-prep workflow, reserved cooking bay and
missing appliances. The commercial range/oven, extractor hood and dishwasher
still require an additional suitable Synty pack.

## Rebuild, inspect and extend

Run these from the repository root:

```powershell
# Reimport only when introducing/changing an asset definition.
node examples/palm-island/tools/import-assets.mjs --only up_access_sink

# Regenerate the authored scene and review plan.
node examples/palm-island/tools/build-island.mjs
node examples/palm-island/tools/verify-scene.mjs
node examples/palm-island/tools/draw-casino-upper-plan.mjs

# Geometry, material, door and furnishing checks.
node examples/palm-island/tools/audit-casino-surfaces.mjs
node examples/palm-island/tools/audit-casino-doors.mjs
node examples/palm-island/tools/audit-casino-lift.mjs
node examples/palm-island/tools/audit-casino-interiors.mjs
node examples/palm-island/tools/audit-casino-upper.mjs

# Actual GPU movement, hinge and prop checks in the standalone player.
node examples/palm-island/tools/check-playability.mjs upper
node examples/palm-island/tools/check-playability.mjs casino
node examples/palm-island/tools/check-casino-arrival.mjs
node examples/palm-island/tools/check-casino-lift.mjs
node examples/palm-island/tools/check-casino-gameplay.mjs

# Standalone native captures, outside the editor.
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/capture.ps1 casino-upper-plan -Frames 90
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/capture.ps1 casino-exterior -Frames 90
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/capture.ps1 night-casino-exterior -Frames 90
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/review-casino.ps1 -Frames 90
```

Edit the authoring modules, not generated `scene.json` or `layout.json`, then
rebuild and commit both source changes and their generated runtime assets.
`layout.json` records room bounds, openings, stairs, furnishing summaries and
exterior routes for audits and future work. Do not hand-edit component IDs.

Capture cameras live in `tools/review-camera.mjs`; prefix a view with `night-`.
The README lists individual room views. Captures run `sgpu-player.exe` headless
with fixed timestep, Vulkan validation, screenshots, component dumps and GPU
timings. Results are under ignored `.sgpu/review/`. Run captures serially because
they share `project-review.json` and the generated review scene. Temporary camera
overrides can be placed in `.sgpu/review/cameras.json`.

## Validation snapshot and remaining work

The arrival/gameplay pass adds 117 measured seat stations, nine playable slot
cabinets and three player positions at one blackjack table. The 49 casino/upper
movement, door and prop checks passed, as did the mansion bottle-pickup regression
and all 11 gameplay cases. The gameplay suite checks deck uniqueness, ace totals,
chip accounting, held-key input, deferred departure and source reel stop/symbol
agreement. Reports are under `.sgpu/review/casino-destination-verification.json`,
`playability-mansion-bottle-grab.json` and `casino-games/results.json`.

All eight lift runtime cases passed with zero Vulkan validation errors: ascent,
round trip, remote call/boarding/exit, closed-shaft blocking, doorway reopening,
jumping with the effects menu during both ascent and descent, and loose cargo.
The cargo case uses a disposable scene copy with an existing Synty billiard ball;
its final centre is 8.350539 m (upper deck plus its 44.3 mm radius), with zero
velocity. Moving-part poses are checked as well as player height. Results are in
`.sgpu/review/casino-lift-verification.json`.

All six arrival cases also passed on the final scene: parking, accessible
transfer, night drop-off, drop-off to foyer, deliveries and pallet/crate settling.
The aggregate is `.sgpu/review/casino-arrival/results.json`. Together these suites
contain 75 passing native cases, each with zero Vulkan validation errors.

The complete visual pass captured and reviewed 66 day/night views. It found
missing emissive masks on poker and Private B pendants; both now use the original
Casino emissive atlas, with corrected night captures reviewed afterward. The
current scene has 5,714 entities, 622 meshes, 2,150 bodies, 59 hinges and 205 large
bodies, leaving 51 large-body slots. Current geometry audits report 19 reachable
upper spaces, 55 supported floor samples (the moving shaft is excluded), 4,218
correct upper wall-finish samples, zero same-facing overlaps and all 93,708
hinged-door perimeter rays blocked. The lift's two landing seals additionally
block all 5,100 tested normal and oblique rays. Source leaf seams have a measured
overlap with a 2 mm depth/height stagger to prevent coplanar faces and end caps.

### Earlier furnished-building checkpoint

The furnished-building checkpoint passed 24 selected native cases with zero
Vulkan validation errors: stairs, room access, window/stair guards, court access,
door settling/interaction and loose-prop settling. This is a selected integration
suite, not a claim that every island scenario was rerun. The report is stored
locally at `.sgpu/review/casino-final-verification.json`.

After the wallpaper boundary fix, geometry audits reported:

- All 19 upper spaces reachable; 56 floor samples supported.
- 4,218 upper wall-finish samples, zero mismatches.
- Zero same-facing casino surface overlaps.
- Zero door-centering/reveal errors; all 93,708 solid-door perimeter rays blocked.
- Whole scene: 5,347 entities, 2,088 bodies, 59 hinges and 198 large bodies,
  leaving 58 large-body slots. These counts are a snapshot, not target constants.

Native captures and GPU component compilation work. Required managed
`SboxBuild build`, `test` and `format --verify` commands were attempted but could
not start because this machine has no .NET SDK installed.

Outstanding source assets: a Synty commercial range/oven, extractor hood and
dishwasher. The kitchen currently functions
as a cold-prep/banqueting room. Ask Shadow for suitable packs instead of inventing
substitute fixtures. The lift now works; the hotel tower/rooms are not built.
Subsequent layout changes must preserve the
measured openings, clear routes, support heights and source asset provenance above.
