# Base Defense

A base-building wave defence: hold a survivors' camp against wave after wave, from the gun on the line, and build
the camp up between them. Synty's apocalypse packs, on A&GPU.

## The first map: Pine Camp, at night

`tools/build.mjs` makes everything: it converts the models it names from the owned packs (read in place from
`D:/Survival`, or `--source-dir`) into `models/kit`, paints the floor, and lays the map out into `scene.json`.

    node examples/basedefense/tools/build.mjs            # convert and lay out
    node examples/basedefense/tools/build.mjs --scene-only
    node examples/basedefense/tools/shot.mjs             # a picture of it (C:/w/bd-shot)

* The camp is on the west side: a house, a water tower, tents, stores, a fire. It is held at a line of sandbags
  (`WALL`), with barricades and spikes before it and the gun's nest in its middle.
* The road the dead come down runs in from the east through a clearing two floodlights reach; wrecks lie on it.
* The wood is thick all round and thinned between the camera and the clearing.
* `tools/synty-convert.mjs` is the converter (one glb per model, a primitive per material slot, cut-out slots in
  their own glb); `tools/ground.mjs` paints the floor as one picture from the packs' tiling textures, so the road,
  the yard and the wood's litter run into one another.
* The Woodland Apocalypse Map's own models are painted with other packs' textures: the converter looks those up in
  the Apocalypse packs (`fallback`). Its two large pines want a Nature Biomes texture that is not among the packs,
  so the wood is the Apocalypse pack's pines for now.

The light is the scene's own: a cold moon with shadows, and unshadowed point and spot lights for the fire, the
floodlights and the lamps.

## The stronghold

Built by the player on a grid of 5 m cells, three by three and four storeys high, its front to the east
(`tools/stronghold.mjs` lays every piece any cell could show into the scene, `Code/Stronghold.gsx` decides what
stands and draws the interface). The middle cell on the ground, the command post, is there from the start. SCAFFOLD
shows where a cell can go: beside another on the ground, or on top of one. A scaffold becomes a lab, a workshop or a
barracks; any open deck takes the M2 or a guard post. The gun's range grows with every storey it is mounted on, and
the ring on the ground shows it. Pointing at a room lifts away its roof and front walls.

Every deck keeps what stands on it when a storey goes on top: survivors, sentries and the gun stay on their floor.
A room built over a deck that is in use stands open at the front, and the deck's seats line up along that front.
A survivor dragged onto another deck walks there over the decks and up or down the ladders (`Squad.Toward` finds the
way; a ladder hangs on a cell's east face wherever nothing adjoins it), and engineers reach their work the same way.

A room says what it is for and has three orders (`Code/Works.gsx`, keys 1 to 3 with the room selected): the first
from the day it is built, the second once its research is done, the third from wave eight. The lab's LONG STUDY takes
any open upgrade at half price, paid when it finishes 75 s later; every lab runs one study of its own, up to four. Orders that last show as chips under the gun plate
while they run. The bioplant (research BIOPLANT, key H on a scaffold) takes two sweepers each: they walk out to
where the dead fell (`Blood.Pool`), sweep the blood off the ground and carry it back as biomass, which RENDER turns
into scrap.

Out of build mode the open orders of every room stand in a row above the tabs, on the number keys. Things may happen
in a wave on a roll of their own (`Code/Events.gsx`); the first is the supply drop, a crate that parachutes in under a
flare and pays its scrap if the gun breaks it open before the dead break it up.

The game opens on its cover (`Code/Menu.gsx`): the title over the camp, the camera turning slowly round it. Escape in a
run brings the same cover up as a pause, and the wave really stops (the game asks the player to hold its clock: user
event 1110). From either: SETTINGS (`Settings.gsx`: five sound levels as belts of ten rounds, the picture's grade and
switches, a few of the game's habits, the keys), MEDALS (`Medals.gsx`: twenty-four, pinned as they are earned, with a
plate that slides in when one is) and THE LEDGER (`Ledger.gsx`: everything done across every run). `Profile.gs` counts,
awards and keeps all of it in save slots 1 to 3, which `launch.ps1` hands back at the next start.

`node tools/web.mjs` makes the browser build (WebGPU) with the engine's web export: it stages the files the game runs
on, lets the native player compile exactly this version's shaders into the stage's own cache, and packs the result
into `C:/w/bd-web/web` (`--serve` opens it, `--shot file.png` takes a picture in headless Chromium). In the browser
the saves live in the page's localStorage and go back into the scene by project.json `sgpu.saves`.

The interface is GSX with the Military Combat HUD's sprites: `tools/hud-kit.mjs` packs the chosen ones into
`textures/hud-kit.png` and writes `Code/HudKit.gs`. WASD or the arrows pan the camera, the wheel zooms.
`tools/shot.mjs --preset <0..3> [--peek <cell>] [--input "F:p:X:Y;F:1000:1"]` takes a picture.
