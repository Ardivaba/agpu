# Palm Island

An independent, playable Palm City island for A&GPU. Launch **Palm Island (A&GPU)**
from the Windows desktop, or run `launch.ps1` in this folder. The shortcut starts
the native Vulkan player directly, outside the editor, at 1920 × 1080.

The shoreline encloses approximately **79,908 m²**, **1.97 times** the original
Palm City island's land area. Coordinates are metres with Y up. Terrain, routes,
districts and planting groups are authored in the tools below; rebuilding is
deterministic.

## Places and circulation

- **South Beach:** open swimming frontage, recreational volleyball court with
  clear run-off, shower court, refreshments terrace and small groups of loungers.
  The raised lifeguard station has usable stairs and a rear rescue-ATV approach.
- **South Head:** a red-and-white lighthouse above a rocky shoreline, reached by
  a coastal walking route. The public overlook has seating and ocean-side rails.
- **Casa Palma:** a two-storey villa with open entrances, an interior staircase,
  balcony, kitchen, dining room, lounge, bedroom, bathroom and study. The terrace
  has a 2.2-metre-deep swimming pool with bounded GPU water, entry steps and a ladder.
- **West marina:** an arrival quay, clear pier routes, yacht, sailboat and excursion
  boat berths, and a drivable RIB tender beside a low boarding ledge. Mooring ropes,
  lamps and dock furniture establish the working spaces. Its arrival court has
  a clear turning aisle, two cart bays, a delivery pallet, Synty cycle racks,
  visitor bicycles and a shaded waiting pavilion. The paving meets the quay flush.
- **Palm Royale casino:** a furnished 40 x 30 m ground floor using Synty Casino
  floors, opaque walls, framed openings, ceilings and vault grilles.
  The reference's back-of-house grouping sits west of an L-shaped gaming hall:
  counting room, manager/cashier office, staff room, six-stall washroom and a
  2.5 m staff corridor. A secure vault lobby leads through the grille into the
  vault. The front foyer connects the gaming hall and staff corridor; a separate
  7.5 x 10 m stair/lift core connects to the furnished hospitality floor.
  Room finishes follow the reference: pale octagonal reception/counting floors,
  timber office flooring, red vault tiles and gold suit-scroll gaming carpet.
  The office uses the closest supplied emerald/gold panels; the exact padded
  diamond wall finish in reference 047 was not found in the downloaded pack.
  Counting desks, cash shelves, the executive office, staff kitchenette, reception,
  aquariums, slot machines, blackjack and billiards use owned Synty furnishings.
  Ceiling fixtures illuminate each room in both daytime and nighttime.
  Source modules retain their roughly 3 m height and 2.5 m grid; end walls fit
  adjoining wall faces. Upstairs has a three-table poker salon, two private gaming
  rooms, a 28-seat restaurant, eight-seat private dining room, members lounge,
  cocktail bar, cold-prep kitchen/pantry, security/IT offices and guest washrooms.
  Nineteen separate modules own the rooms and galleries in `tools/casino-upper-rooms/`.
  Each declares its Synty imports, finishes, supported physics props and lighting.
  Both stairs and the two-stop Synty lift are usable. Its interlocked sliding
  doors open only at the cabin's floor; press F to call or travel.
  The Sunset reference exterior uses the pack's original signs, fan pediments,
  luminous columns, coffered canopy, rock fountain and silver sculpture. Three
  GPU water jets animate the basin. Clear pedestrian walks flank the fountain;
  the arrival drive passes outside the court. The hotel crown is signage only.
  The accessible washroom now has original Casino wall-mounted hand rails.
  Missing owned fixtures: commercial range/oven, extractor hood and dishwasher.
  These need a suitable Synty source pack.
  The entrance grounds include six parking bays, an accessible transfer aisle,
  a covered passenger drop-off, fountain-facing seating and a separate delivery
  apron. Existing chairs and benches can be used; slot machines and blackjack
  have local fictional-chip gameplay.
  Vehicle and garden approaches connect the three external doorways to the island.
- **Island interior:** a service-road spine, pedestrian loops and deliberately
  grouped palm groves. Paths remain clear of trunks and major props. The northern
  road ends at a turning apron reserved for the later city connection.

The rescue ATV, estate cart and all four harbour boats are driveable: RIB tender,
sailboat, excursion boat and yacht. The sailboat uses its auxiliary motor with
the sail furled. The parked bicycle is scenery. Jets, helicopters, tanks and the
debug vehicle lineup are absent from this scene.

Board the sailboat and excursion boat with **V** beside their midship boarding
points on the fingers. Walk down the yacht's stern gangway and press **V** near
its swim platform. Mooring lines release when you take control, and the yacht's
gangway stows. **S** reverses the yacht westward out of its berth; the smaller
boats leave forward, then turn toward open water beyond the fingers. **C** changes
between chase and helm cameras, **L** controls navigation/search lights, and
**V** steps off. Near the original berth you return to its dock; away from shore
you step onto the larger boat's deck.
Stop close to the original berth, aligned with it, and disembark to secure the
boat again; its lines and boarding gangway return.

## Controls

| Input | Action |
| --- | --- |
| WASD / mouse | Move / look |
| Shift / Space | Run / jump |
| V near a vehicle | Board or leave |
| WASD while driving | Steer and accelerate/reverse |
| Space while driving | Brake |
| C while driving | Switch camera |
| L | Hand light or vehicle lights |
| N | Toggle day / night with a short transition |
| F1 | Effects panel, including the night switch |
| E | Open/close a door, or pick up/release a loose physics object |
| E while aiming at a casino seat | Sit; slot/blackjack seats open their game |
| Q while seated | Leave; an active game settles before leaving |
| F at the casino lift | Call/open at a landing; travel when inside |
| Space / 1, 2, 3 while playing | Deal/spin / choose chip stake |
| H / S / D at blackjack | Hit / stand / double the initial hand |
| F / C / R at poker | Fold / check or call / bet or raise |
| Right mouse while seated | A closer view |
| Space / Ctrl in deep water | Swim up / down |

## Ground and planting

The terrain uses continuous blends of owned Synty sand, turf and weathered-rock
textures, with irregular coastal edges and a damp shoreline margin. Material
blends are baked into padded 48-metre texture tiles at roughly 4.8 cm per texel;
they receive live day/night lighting. A cached rebuild regenerates them only
when their inputs change. Deep seabed retains a shared repeating texture.
Roads use Synty asphalt aggregate, approaches use concrete, and pedestrian paths
use compacted sand. Paths follow the terrain shading and sit 1.5 cm above it;
solid paving slabs cover their joins. The volleyball court uses the beach sand.

Tree placement checks the actual trunks and low crowns against routes and
buildings. Saplings and underplanting get independent clearance checks. Root
collars remain buried. The grass clumps use the pack's transparent environment
atlas, separately from the similarly named opaque terrain grass texture.

## Night lighting

Night uses cool moonlight and shadows, stars, a visible moon and matching water.
The authored light sources belong to physical fixtures: marina globes and
berth markers, low promenade and road lights, lifeguard shelter and stair lights,
villa ceiling fittings and bedside lamps, veranda lights, recessed pool lights
and a few garden accents. Synty fixtures use luminous companion geometry selected
by the pack's own emissive mask, so their bulbs and shades glow while metal stays
textured. Open beach and woodland remain darker than the routes.
The lighthouse has a lit lantern, rotating beams and restrained masonry uplighting.
Villa windows and glazed Synty doors use clear glass: sunlight and local lights pass
through the panes while the opaque frames cast shadows. At night the actual
lit rooms show through, without opaque window glow overlays.
Closed windows retain static prop collision and a separate `PalmWindow` movement
barrier, since transparent surfaces intentionally do not block scene rays.

Press **N** to transition between day and night in 1.1 seconds. The same switch
is first in the **F1** effects panel; click it, or press Tab then Enter.
The desktop shortcut starts in daylight.

## Pool and loose objects

The pool uses the ocean water shader with calmer waves and clear pool-water settings.
It has scene reflections, refraction, caustics, absorption, an animated waterline
and underwater fog. Swim down with **Ctrl**, up with **Space**, and leave using
the entry steps or ladder. Recessed pool lights illuminate the basin at night.

Loose objects have dynamic physics throughout the mansion and harbour.
Pool toys float and bob; bottles, drinks, books, pillows, portable lamps,
chairs, tables and sofas can move and collide. Walk into furniture to push it,
or aim at a nearby object and press **E** to hold it; press **E** again to release.
Desks, tables and lamps move as complete objects, and a lamp's light
follows it. Building fabric, fitted cabinets and plumbing remain fixed.

`tools/prop-physics.mjs` supplies automatic physics profiles for reusable loose
assets, so future placements of those assets inherit their mass, shape and buoyancy.
Add new loose asset types to that registry; mounted fixtures can opt out with
`physics:false`. Pillows and towels currently use rigid collision shapes.

## Mansion doors and architecture

Fourteen Synty door leaves use native GPU hinges: Palm City's glazed Art Deco
leaves at the three exterior entrances and Casino solid timber leaves indoors.
Walk into a door to push it, or aim at it and press **E** to open/close it. A
bounded torque moves the leaf against its real collisions and hinge stops;
doors remain attached and cannot be picked up. Exterior pairs start open.
Leaves fit measured openings with 3 mm working reveals, frame rebates, bottom
sweeps and moving meeting stiles. Double pairs meet at the doorway centre.
Both width and depth are measured from the actual frame geometry: door panels
sit inside the jambs, with the hinge axis on the opening-side panel face.
Room-side oblique captures and closed-panel runtime measurements verify this
alignment, alongside full-swing, interaction and push-through checks.
Glass follows the moving leaf and lets sunlight through, with a separate
movement barrier so the player cannot walk through a closed glass panel.

Facade plaster and partitions share one palette, including the imported window
wall plaster. Synty villa mouldings finish the room bases and ceilings; source
columns support the veranda and hall and finish partition ends. The covered
veranda has a continuous floor connecting the house to the pool terrace.

## Mansion assets

The furnished rooms use owned Synty assets: Casino suite bed, loose pillows,
nightstands, lamps, armchairs, couch, coffee tables, shower and ceiling fixtures;
Office kitchen units, fridge, microwave, coffee machine, rugs, desk, shelves and
computer accessories; Military wardrobe assemblies and individual books;
Palm City chairs, basins and small props; and a Pirate Realm framed painting.
Architecture, pool construction and shower masonry remain authored level geometry.

The kitchen has food preparation and coffee facilities. A suitable domestic
cooker/oven was not found in the owned packs; request that asset before adding one.
Search the [shared Synty catalog](../../tools/synty-assets/README.md) before making
new furnishings. It includes source paths and material/texture context across
all owned packs and can be refreshed after another download.

## Casino doors and furnishings

The [casino construction guide](CASINO_BUILD.md) records the source assets,
room ownership, dimensions, assembly decisions, lighting, physics and validation
workflow for both floors and the exterior.

Forty-five Synty door leaves use native GPU hinges across both floors: thirty-five
room/entrance leaves and ten washroom cubicle doors. Twenty-four are downstairs
and twenty-one upstairs. Private-room doors open into their rooms, leaving
the staff corridor clear; cubicle doors open outward to clear the toilets. The
public stair pair opens into the gaming hall to keep the stair/lift approach clear.
The two public foyer-to-gaming arches remain open. Doors support pushing and **E**.
Solid leaves fit measured apertures with 3 mm working reveals, source moulding
rebates, bottom sweeps and overlapping meeting stiles on double pairs. The vault
gate retains the source grille openings, which intentionally transmit light.

### The aquariums' fish

The two tanks of the gaming hall (the Casino pack's `SM_Prop_Fishtank_01`) hold 23 fish each in the populated scene:
two schools of the Office pack's tank fish (`SM_Prop_Fish_01`, in its own orange and in other colours of its own
palette) and five of the island's sea fish scaled to the tank (a cruiser, two puffers, a lurker, one that lies on the
sand). [tools/aquarium.mjs](tools/aquarium.mjs) (called by `populate.mjs`) makes them:

* `nav/aquarium.bin`: what is in the tank, baked from its model at the scene's scale. A field of 25 mm cells holding
  the signed distance to the nearest of the rocks, the corals, the plants, the sand, the glass and the surface, with
  the way out of each cell (the model's pieces are told apart by shape: the wide ones are the cabinet, the sand and
  the hood; the water is what can be reached from under the surface). Under it, the tank's places: 48 in open water,
  48 beside the decoration with the way to face it, 16 low by the rocks (those under the arch first) and 16 on the sand.
  Under those, each tank's roster. `node tools/aquarium.mjs --preview out.ppm` draws two slices of the field.
* `models/palmcity/aquarium_school_<n>.glb`: a tank's fish as one mesh, each at rest in its own cell of a grid that
  fills the water.

[Code/PalmAquarium.gs](Code/PalmAquarium.gs) swims them: one instance a tank, every fish simulated each tick and
drawn by the mesh's vertex stage (a vertex's fish is the rest cell it is modelled in; the body bends with the tail's
beat and into turns). A fish feels the field at its place and a little ahead of its nose, turns along whatever it would
meet, and is never let into it; the small ones give the big ones room. Schools go between stretches of open water, the
puffers from coral to coral and hang nose to it, the lurker keeps under the arch. They notice whoever stands at the
glass (schools drift over, a puffer comes to look) and take fright at a shot within 22 m or at somebody running up to
the glass. F1 has a toggle for them.

### The restaurant and its kitchen: one story

Upstairs, the kitchen's crew of six and the restaurant's ten guests play one script
([../synty/tools/kitchen-shift.mjs](../synty/tools/kitchen-shift.mjs); `Code/SyntyKitchen.gs` plays it). The crew
cook, plate, carry and wash up; the guests sit at tables one, two, three, five and six all night, order, eat what is
set before them and send it back. What is said at a table and what is said at the pass are the same events from two
sides: the sauce "on the side, under the fish, but not touching it" is ordered at table one, argued over at the pass
and comes back "in spirit"; table two (three of the casino's own staff, off shift) know who the man at table three
is an hour before the kitchen does; table six can hear the kitchen through the door and follow what happens between
the server and the line cook; and what the man from upstairs says about the fish settles the stove's invoice.

* `CREW` and `GUESTS` are the cast (a guest: voice, table, the spot their plate is set at, body). `SHIFT` is the
  night's story, `ROUTINES` the six orders that go round after it, `TABLES` what a table says to itself when nobody
  is at it (each exchange only once the story has come to what it is about, none twice until the story is over).
* The kitchen's own small talk and the tables' talk do not wait for one another (two rooms); a scripted line waits
  only for talk in its own room.
* A guest with food before them eats: the right hand, fork in it, between the plate and the mouth, not while they
  speak. Their eyes are for whoever near them speaks; a server's for the guest who speaks.
* `tools/populate.mjs` seats them: `GUEST_CHAIRS` names each guest's chair (drawn up and fixed), the covers are the
  script's table spots, and each has a fork and a cup. The guests' bodies are `Diner_01` .. `Diner_10` of
  `../synty/tools/sidekick-source.mjs` (people the game already has, in other clothes).

To change what anybody says or does, edit `kitchen-shift.mjs` and run `../synty/tools/rebuild-people.mjs` with
`ELEVEN_KEY_FILE` set (new lines are recorded, the rest are kept).

### The jukebox

The gaming hall has the Office pack's jukebox against the lift core's wall (`tools/populate.mjs`: `JUKEBOX`), and
`Code/SyntyJukebox.gs` plays it: its records one after another in no order, each once before any comes again and never
the same twice running, each for about three minutes (as many whole times round as come nearest), up over a second
and down over three. The music is a sound in the room like any other: it falls off with distance, is muffled by walls
and answered by the hall. F1 has a switch for it.

The records are made from a music pack its owner has on disk, by
[../synty/tools/make-music.mjs](../synty/tools/make-music.mjs) (run by `rebuild-people.mjs`; `--music-dir` or
`MUSIC_DIR`, by default `D:/Music/Jazz Music Pack`): each piece's "Main" take with its reverb tail folded onto its
start, so that it loops without a seam, mono, FLAC. The records are committed with the rest of the sounds (the pack is
licensed and the repository is private), so the tool is only needed to remake them. The engine streams files this long from the
disk instead of keeping them decoded.

### The poker salon's game

Upstairs, the poker salon has two tables and open floor where a third stood (`tools/populate.mjs` takes it out, with
its chairs and the lamp that hung low over it). At the first table a dollar-ante hold'em has met every week for
thirty years, and `Code/SyntyPoker.gs` plays it from a script
([../synty/tools/poker-night.mjs](../synty/tools/poker-night.mjs)): six hands with the cards the night gives every
place, what each of them does with them and everything they say about it, then the night again.

* Mort (a retired dentist who plays every hand and hums when he bluffs), Marisol (thirty years a pit boss, with a
  ledger of what he has lost to her) and Declan (the ferry's master, who folds) sit along the far side, facing the
  doors. The place beside the dealer is Vance's, the man from upstairs: he said ten minutes and is at table three of
  the restaurant, watching the kitchen; he is dealt in all the same. The night's arc is Mort's last game before the
  Thursday boat.
* Felix, the house's dealer, deals every hand and says what a dealer says: the antes, what is bet and to whom, who
  has folded, the showdown and what takes it; he rules on a string bet, a splashed pot, a hand announced and a folded
  card discussed, and otherwise has no opinion. Once in the night he has one.
* The deck is 52 cards, each a thing of its own (`Code/SyntyCard.gs` with `Poker` set): dealt round the table from
  the dealer's left, looked at with the near end lifted, turned up, thrown to the muck, the board laid out before the
  dealer card by card. The chips are piles that grow and shrink with what each place has, has bet, and with the pot
  (`Code/SyntyPokerChips.gs`).
* What a beat does, a right hand does: chips pushed out, a knock for a check, a look at their own two cards, the
  deal, cards turned over, a pot pushed out and drawn in. Their eyes are for whoever speaks, the speaker's for
  whoever spoke before.
* `tools/make-voices.mjs` turns the script into `Code/SyntyPokerNight.gs` and checks it first: no card twice in a
  hand, nobody betting what they have not got, and whoever takes a showdown holding the best hand shown.
* `tools/populate.mjs` seats them (`POKER_SEATS`: the chair each place has) and lays the table out (`POKER_LAID`).
  Cards and chips lie on the felt, which begins 0.24 m in from the rim; the dealer's side has the chip tray let into
  it.

To change the night, edit `poker-night.mjs` and run `../synty/tools/rebuild-people.mjs` with `ELEVEN_KEY_FILE` set.

### Vance's chair: the game played for real

The empty chair can be taken (E on it). The night then stops where it is, the dealer clears the table and it is
played for real with the walker in Vance's place: limit hold'em with real cards, a five dollar ante, bets of ten
before the turn and twenty from it, three raises to a street. When the walker gets up their hand is folded, the hand
is played out, and the night goes on from the hand it had come to.

* `SyntyPoker` shuffles (`Dealt`), runs the streets (`Stage`), and knows what a hand is worth (`Worth`: the kind of
  hand, then what decides between two of a kind). The three play what they hold, each their own way: `Tight` is how
  much they throw away (Declan most, Mort almost nothing) and `Bold` how readily they bet (Marisol most). After the
  flop a hand the board makes by itself counts for little.
* What is said is said for what happens: `TALK` in `poker-night.mjs` has each player's ways of checking, calling,
  raising, folding, winning and losing, and the dealer's calls (the streets, the hands by name, whose pot it is).
  The walker says nothing; the dealer says what they did. `make-voices.mjs` records them after the night's lines and
  writes where they are (`SyntyPokerNight.TalkAt`, `TalkCount`).
* The walker's chips are the backpack's. Their two cards are the table's own, stood up before them (`GuestTip`,
  `GuestApart`, `GuestBack`, `GuestUp`). The three have 300 each and are topped up when they run short.
* `PalmPoker.gsx` is what the walker sees, on panels in the room: over the middle their turn (fold, check or call
  with what it costs, bet or raise, and the thirty seconds they have, after which they have checked or folded) or
  how the hand went; on the pot what is in it; over their cards what those make with the board; at their left hand
  their chips, a hundred dollars changed for chips, and the way out.
* A pot is shared when hands tie. Somebody short of a call goes in for what they have and can still take the whole
  pot: there are no side pots.

### Somebody who roams: Hugo's round

Hugo is a guest with an evening to kill on the upper floor. He starts on the members' lounge's sofa (twenty seconds),
looks over the bookcase beside it and puts a hand to a book, walks to the accessible washroom, sits, is heard, flushes,
washes his hands at its basin, walks back to the lounge, makes himself a coffee at its machine, takes a sip, leaves
the cup on the counter, and goes to sit on the first stool of the cocktail bar, where he stays.

* `SyntyRoamer` is the round: stops done in their order, each a place to stand, a seat if it is one, the thing the
  hands and eyes go to, and what is done there for how long (sit a while, browse, the toilet, wash hands, make a
  coffee, sit for good). The legs are `SyntyStroll`'s (errand 9: to the stop by its baked way, and onto its seat), the
  arms `RagdollSkin`'s, bent to where the roamer wants the hands. The cup is the lounge's own service cup
  (`SyntyRoamCup`): on the counter, in his hand, where he left it.
* `tools/populate.mjs` lays the round out from the furniture itself (`roamStops`) and adds each stop to the upper
  floor's baked ways. Another roamer is another list of stops.
* He may say something to the walker who comes within a couple of metres: once at each stop and once on each walk
  between two, by chance (`Chatty`, 0.6), with a line for what he is at (`ROAMER` in `../synty/tools/voice-story.mjs`).
  On the toilet anybody near is told it is occupied, every time.
* The sounds are `make-sounds.mjs`'s: `plop`, `flush`, `tap`, `brew`.

### Anybody can be knocked down or shot

Everybody placed in the populated island is a figure that follows a script or a routine and costs next to nothing.
A shot or a punch that lands on one (`RagdollPlay`: the crosshair's ray against where each stands or sits, nothing
between) makes them a ragdoll of the city's solver on the spot, in the pose they were drawn in (`Ragdoll.Fall`: every
part where the skin last had its bone), and from then on they are the solver's and its brain's: they fall, are
hurt by what hit them and where, die of enough of it. Nobody is a ragdoll before that.

Whoever spoke or acted for them stops (`RagdollPlay.Gone`): their legs, their voice, their routine. A table, a
couple or the kitchen stops altogether when one of its people goes down: nothing more is said or done there. The
city's toys (T, Y, F, G and the health readout) are off here (`Toys`).

### Everybody has pockets, and the vault is locked

Everybody placed has pockets (`SyntyInventory`: the container `Pockets` + their person). They are the column on the
right, under their name, with TAB on them, when the walker is close behind somebody sitting or standing (a hand in
their pocket), or within reach of somebody dead or down on the floor. What is in them is given the first time they
are reached: a little money and whatever for most, by who they are. Things can be put into pockets too.

Officer Reyes, who keeps the staff corridor, has the vault's key on him, with a spare magazine, his money, a can and
his pliers. The vault's cage (`Casino / Door / Vault cage access`, `PalmDoor.Locked`) stays shut against a push and
against E until the key is in the walker's backpack; then it is a door like the others. `tools/populate.mjs` says
which door is locked and who holds the key (`KeyHolder`).

### Dragging somebody, and how they fall

With empty hands, the left button held by somebody lying takes the hand or foot of theirs nearest the walker, as it
takes a thing to carry, and lets go when it is let go (or a weapon is drawn). They are heavy: the hold goes to the
walker's hands at a hand's pace and the body trails after it, the walker goes at under half a walk and cannot run,
and the floor is heard under them as fast as they slide (`RagdollPlay`: `DragPace`, `DragHold`; the sound is
`drag`). The hold is the first of the solver's contact blocks: somebody lying fills all sixty-four of them.

Somebody hit where they sit becomes a ragdoll inside their chair and against their table. What pushes them out of
those is kept slow for their first second (`Ragdoll`: `EaseTicks`, `EaseSpeed`) and a bullet pushes them with a
third of what throws a crowd's ragdoll: they slump and slide. A locked door that is tried rattles (`locked`).

### The suppressor

A suppressor (the Military pack's) is in the backpack at the start and in weapon crates. It goes on the loadout's
muzzle slot while the pistol is in the hands (dragged there, or the right click's "Fit to the pistol"), and comes
off with the pistol. Fitted, it is drawn on the pistol's muzzle, the shot is `sounds/fx/silenced` (made by
`make-sounds.mjs`) and carries a few metres, there is no flash, and nobody takes fright at it (`SyntyGun.LoudSeq`
counts only the shots that are heard).

### A place at the blackjack table

The gaming hall's blackjack table deals a real deck to Ray and Howard, and the chair between them is free. Sit
down on it (`Code/PalmCasino.gs` seats the walker) and Camille deals you in: `Code/SyntyBlackjack.gs` has a fourth
hand for a guest. Your bet comes out of the backpack's casino chips and stands on the felt (`Code/SyntyStake.gs`),
your cards are dealt between the other two's, and when the dealer asks you take a card, stay, or double on your
first two. Even money for a better hand than hers, three to two for a blackjack, the bet back for a push, paid into
the backpack. Ray has a word for anybody who takes a card on fifteen, Howard for anybody who does it on seventeen.
Left alone the hand stays, and a guest who gets up is played out and paid. With no bet down the table plays on
without you, after asking once.

What you do there is on the table, not on the screen (`Code/PalmBlackjack.gsx`: panels in the room, `Ui.BeginWorld`).
The head turns freely, the view is a little closer than elsewhere, a dot marks its middle, and the left button
presses what the dot is on. Each panel is there only while it has something to say:

* by the dealer's cards and by yours, what each hand comes to; over your bet, how much rides on the hand;
* over the middle of the table, on your turn: HIT, STAND, DOUBLE and how long the table will wait; and when the hand
  is settled, how it went and what it brought;
* on the rail before you, between hands: your chips, the chip you bet on every hand (chosen, it stays chosen until
  it is pressed again), dollars changed for chips a hundred at a time when you have some, and the way out.

Chips are the backpack's everywhere: the slot machines take their stake out of them and pay into them (the practice
stack and its refill are gone), Sofia at the reception sells them and buys them back, and the table changes dollars
for them. `SyntyInventory` keeps the counts (`Purse`, `Wallet`) and moves what a game takes or pays (`Chip`, `Cash`).
A table's chair where nobody deals is a chair.

### A slot machine is played on the machine

There is no screen laid over the view at a slot machine. The reels the walker watches are the machine's own, turning
in the room (`PalmCasinoReel`); `PalmSlots.gsx` hangs two panels on it in the kit, placed from the seat's eye (`Deck`,
`Over`: metres up and ahead). On the button deck: the chips, the stake (10, 20, 50), the spin, a hundred dollars
changed for chips, and the way out. Over the machine's sign: what a spin paid, when it paid. The head is free and the
dot in the middle of the view is what the left button presses, as at the blackjack table.

### The interface's kit

The interface is being rebuilt from Synty's INTERFACE Modern Menus pack. `../synty/tools/ui-kit.mjs` takes the
pieces in use out of the pack (where it was unpacked: `--pack`, by default the Downloads folder), makes each the
size it is drawn at and packs them onto one sheet, `textures/ui-kit.png`, with `Code/SyntyKit.gs` saying where each
is (`SyntyKit.At( SyntyKit.Capsule )` is an `img`'s `uv`). The pieces are pale and glossy and take a tint where they
are used. The blackjack table is the first screen made of them.

### Keys in the room, and a quiet HUD

What a key does is shown where it does it, as a key cap hanging in the room and nothing else: E on the seat the
walker could take (`PalmSeat.gsx`; a seat offers itself from 0.6 m beyond its reach), TAB on the crate or craft whose
stowage is in reach and E in front of the shopkeeper (`SyntyHud.gsx`, from the backpack's `ShownAt` and the host's
`Spot`). Each cap is pulled a little towards the eye so that what it belongs to does not hide it. Q, the way out of a
plain seat, is a cap at the foot of the view, red while there is no room to stand up into.

The HUD on the screen shows only what has changed: a vital once it has run down (health under 70, stamina under 60,
water and food under 40), and the weapon's rounds only while it is drawn. It carries no key hints.

### Hands that reach, and the counting room

Somebody seated who is to reach something with a hand (a card player's chips, a diner's fork, a wad of notes) has the
arm bent to it by `RagdollSkin`, and where the arm is short of it the back makes up the rest: it bends forward from
the hips by what is wanting, up to some 35 degrees. Nothing is carried by nobody.

The counting room's two cash handlers work that way (`Code/SyntyCounter.gs`). `tools/populate.mjs` lays each station
out within a seated arm's reach (the machine before the left hand with its front to them, the notes waiting left of
it, the counted pile to the right), and a batch is: the left hand takes a wad off the stack, carries it to the note
counter's hopper and lays it in; the machine runs it through; the right hand takes it out of the tray and sets it on
the pile. The wad lies across the palm that holds it and is where that hand is.

### Voices at one loudness, and footsteps

The recorded lines come as loud as each voice happens to be: the loudest voice was 13 dB over the quietest, and two
of them sat at one table. `../synty/tools/make-voices.mjs` turns each voice up or down by one amount for all its
lines, so that what is speech in them is the same level on the whole and a line said under the breath stays under
it; `../synty/tools/voice-levels.json` keeps what each voice was turned by and which recordings have been.

A walk's footsteps are steps of one generated walk (`../synty/tools/make-sounds.mjs`, set `step`: made as a loop, so
it is the same shoe on the same floor throughout), each cut whole, with the scuff after its knock, and only those
that are the same sound again: the tool measures where each step's energy lies, how bright and how long it is, takes
the steps nearest one another and leaves out any that is unlike the rest, without making up the number (four of a
walk's twenty-six were kept). `Code/SyntySteps.gs` plays them in no order, each once before any comes again and never
the same twice running. An earlier walk's thin hard knocks are kept as `heel` (`SyntySounds.Heel`: nothing plays
them yet) for somebody in heels.

### Nobody stares

People look at the walker for a reason: it is the walker they are speaking to, they are afraid, a weapon is out, the
walker is in their face, at their counter or at the line they keep. Without one the walker gets a glance by chance,
now and then, a second or two long (likelier from near, less likely from somebody busy), and not from everybody the
moment they walk in. Otherwise eyes are on whoever is speaking, on the work, or the way their owner faces
(`RagdollSkin`: `Glancing`).

At the poker table nobody does anything on the same beat as the others: antes go in one after another in an order
that changes, heads come round to a speaker each in its own time (and for a dealer's call mostly not at all), and a
pot is pushed out before it is drawn in.

### The backpack

Items lie in cells and are dragged. R turns the one being dragged a quarter round when it is longer one way than
the other, and something stowed for you is turned if that is the only way it fits. The engine draws the turned
picture: an `img` whose `uv` has a negative `u1` shows that part of its texture a quarter clockwise
([GSX](../../docs/gsx.md)). The screen carries no instructions: what can be done with a thing is what dragging it
and right-clicking it offer.

Cash, chips, billiard balls, cues, desktop objects and loose furniture have physics.
Fitted desks and shelves use mesh collision where a box would fill an opening or
chair well. Props sit on the actual worktops and shelf surfaces. The ten room
modules own their placements and finish choices; shared walls assign the correct
material to each room-facing surface without overlapping decorative planes.

## Second-floor layout and research

The upper floor uses the existing 40 x 30 m footprint at Y=8.3063 m. Its nineteen
rooms and circulation spaces are connected by framed openings. The public stair
has two 2.2 m-wide Synty flights, a turning landing and a guarded opening through
the first-floor ceiling. A separate 2.0 m-wide west stair connects the service
lobby to a ground-level path, without passing through the counting room or vault.
The original source lift cabin travels through the reserved shaft with interlocked
sliding doors and a doorway obstruction sensor. The upper floor has a complete source slab roof, hinged room
doors and nineteen furnished room/circulation modules.

The programme adapts real casino hospitality layouts to this island, rather than
copying an entire venue. The [Hippodrome venue guide](https://www.hippodromecasino.com/venue-guide/)
places a steakhouse, cocktail lounge and bar above its main gaming floor, with
poker on a separate higher floor. [Casino Gran Vía's venue brochure](https://www.casinogranvia.com/wp-content/uploads/2024/12/DOSSIER-MENU-CGV_010125_ENG.pdf)
describes private dining, a cocktail bar and a first-floor event space. As another
upper-floor example, [Elements Casino Victoria's Platinum Room brochure](https://casinovictoria.ca/wp-content/uploads/2026/05/ECV-SalesBooklet_Web.pdf)
places its event room and lobby upstairs and includes dedicated catering support.
These sources were reviewed on 9 November 2026; this is a game-level design, not
a reproduction of their plans.

For Palm Royale the resulting arrangement is:

- North: a 125 m² poker salon and two enclosed private gaming rooms, reached from
  a 2.5 m gallery. Their separation keeps quieter play away from the main floor.
- South/centre: a 150 m² restaurant, private dining and members lounge. The
  restaurant gets south-facing windows and a direct service connection.
- East: a cocktail lounge beside the public stair/gallery, with an island view.
- West: kitchen, pantry/wash-up, washrooms, security and equipment rooms. Wet
  rooms stay over the existing service wing; supplies can use the west stair.
- The central and eastern galleries join both stairs and all guest rooms.
  Service access reaches the kitchen and dining rooms without crossing poker.

The imported ceiling slab now uses a floor material on its original upward
triangles while retaining its ivory underside, preserving the furnished rooms
below. No duplicate floor overlay is used. Window wall finishes match adjacent
walls, transparent glass admits light, and movement barriers protect the openings.

`tools/draw-casino-upper-plan.mjs` generates a labelled SVG review plan under
`.sgpu/review/`. `tools/audit-casino-upper.mjs` checks that every room connects to
the public stair, samples actual floor triangles and checks stair headroom.

## Authoring

Run commands from the repository root:

```powershell
node examples/palm-island/tools/build-island.mjs
node examples/palm-island/tools/verify-scene.mjs
node examples/palm-island/tools/audit-placement.mjs
node examples/palm-island/tools/audit-mansion.mjs
node examples/palm-island/tools/audit-dock.mjs
node examples/palm-island/tools/audit-ground.mjs
node examples/palm-island/tools/audit-terrain-materials.mjs
node examples/palm-island/tools/audit-trees.mjs
node examples/palm-island/tools/audit-doors.mjs
node examples/palm-island/tools/audit-casino-surfaces.mjs
node examples/palm-island/tools/audit-casino-doors.mjs
node examples/palm-island/tools/audit-casino-interiors.mjs
node examples/palm-island/tools/audit-casino-upper.mjs
node examples/palm-island/tools/draw-casino-upper-plan.mjs
```

`build-island.mjs` writes this project's `scene.json`, `layout.json`, terrain,
path meshes, lighthouse daymark and illuminated glass derivatives. Its saved Palm City template and
runtime assets are local to this copy. It does not read or modify the original
Palm City scene during normal rebuilding.
`layout.json` includes the casino room bounds, named doorway centres and reserved
upper-floor core. Casino floor imports snap conversion noise within 20 micrometres
back to the source's 2.5 m grid, keeping neighbouring tiles watertight for ground rays.

| File | Responsibility |
| --- | --- |
| `tools/world.mjs` | Coastline, elevation, harbour basin, pool excavation, graded routes and geometry |
| `tools/build-island.mjs` | Connecting routes, planting groves, player start and selected vehicles |
| `tools/coast.mjs` | Beach, lifeguard station and lighthouse district |
| `tools/estate.mjs` | Marina, berths, gangways and estate assembly |
| `tools/harbour-arrival.mjs` | Arrival paving, cart/loading bays, cycle parking and waiting pavilion |
| `tools/casino.mjs` | Synty ground-floor architecture, room plan and public stair enclosure |
| `tools/casino-upper.mjs` | Second-floor architecture, shared slabs, roof and two usable stairs |
| `tools/casino-upper-rooms/*.mjs` | Nineteen upper room/circulation modules, imports and finishes |
| `tools/casino-upper-room-set.mjs` | Upper room registry and material variants |
| `tools/casino-exterior.mjs` / `tools/casino-exterior-assets.mjs` | Sunset facade, canopy, fountain court and source imports |
| `tools/casino-arrival.mjs` | Parking, covered drop-off, planted seating and delivery access |
| `tools/casino-lift.mjs` / `Code/PalmLift.gs` | Measured moving cabin, landing doors, calls and player transport |
| `tools/casino-gameplay.mjs` / `Code/PalmCasino.gs` | Source-furniture seating, slot machines and blackjack |
| `tools/casino-assets.mjs` | Casino v5 source assets and coordinated material variants |
| `tools/casino-rooms/*.mjs` | Ten independently authored room interiors and finish selections |
| `tools/casino-room-api.mjs` | Source-bounds placement, supported props and mounted lighting |
| `tools/casino-finishes.mjs` | Room-facing wall materials without duplicate geometry |
| `tools/casino-doors.mjs` | Measured door openings, GPU hinges and light-blocking seals |
| `tools/harbour-boats.mjs` | Drivable hulls, boarding points, helm cameras and boat physics |
| `Code/PalmMooring.gs` | Stow mooring lines and the yacht gangway on departure |
| `tools/mansion.mjs` | Villa architecture, interiors, pool terrace and pavilion |
| `tools/mansion-doors.mjs` / `Code/PalmDoor.gs` | Synty door placement, native GPU hinges and interaction |
| `tools/mansion-interiors.mjs` | Synty room furnishings, source-aware placement and attached lamp lights |
| `tools/interior-assets.mjs` | Repeatable imports with each interior model's pack and source name |
| `tools/prop-physics.mjs` | Reusable loose-object physics and compound mansion furniture |
| `Code/PalmProp.gs` | Walking pushes, active floating toys and assembled prop followers |
| `tools/night.mjs` | Physical light fixtures, lighting placement and illuminated glass derivatives |
| `Code/PalmNight.gs` | Day/night state, moonlit sky and surfaces, fixture glow and lighthouse beams |
| `tools/geometry.mjs` | Baked mesh geometry and world-space transforms for placement |
| `tools/audit-placement.mjs` | Rendered-object inventory, ground support, duplicates and furniture/wall checks |
| `tools/audit-mansion.mjs` | Mansion walking surfaces, furniture/wall checks and duplicate geometry |
| `tools/audit-casino-surfaces.mjs` | Actual triangle overlap checks across casino modules |
| `tools/audit-dock.mjs` | Coincident upward-facing harbour triangles, including terrain and paving |
| `tools/paint-lighthouse.mjs` | Daymark bands on the existing lighthouse wall geometry |
| `tools/furl-sailboat.mjs` | Folded mainsail for the moored sailboat |
| `tools/palm-city-template.json` | Frozen original environment and proven vehicle/service assemblies |
| `tools/import-assets.mjs` | Reimport selected owned Synty assets into this copy |

Asset reimport uses the installed owned packs under Downloads and the existing
FBX conversion toolchain. Example: `node examples/palm-island/tools/import-assets.mjs --only couch`.
Use `--interiors` to import the mansion's interior candidates from the dedicated
Casino, Office, Military, Pirate Realm and Palm City source directories.
Palm fronds use the source vertex-blue mask to separate foliage from bark.

Automatic prop placement settles against the final terrain triangles after all
grading. Rigid props use their rotated support vertices; palms use a soil line
measured at the top of each model's swollen basal flare, burying the broad foot
instead of resting it on the ground. Rocks embed their lower surfaces. Level pads support furnished areas.
Explicit placement heights remain authoritative for floors, decks and mounted
objects. The placement audit records each rendered object and reports unsupported
ground contacts, duplicate geometry and furniture intersecting solid box walls.

The copied `SyntySea.gs`, `FlatWalker.gs` and `SyntyBuoyancy.gs` support the estate's
bounded pool. `SyntyWaterReflections.gs` selects the nearest visible water surface,
so both the pool and ocean receive scene reflections at their own levels.
Vehicle assemblies preserve their original IDs and sound slots.

Night fixtures are placed after terrain grading, with hanging fittings attached
to the measured roof geometry. The local light grid covers 512 metres and holds
64 lights per cell, accommodating the casino's two lit storeys. Ceiling fittings
emit downwards so their opaque housings do not cast grazing ceiling silhouettes.
Backlit casino signs retain their source palette and bypass the moonlight recolour.
Explicit component `Order` values put moonlight before ambient occlusion, local
lights, water, volumetrics and reflections. The native compiler uses `Order` in
preference to `RenderOrder` when both attributes are present.

## Standalone review

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/capture.ps1 overview
powershell -NoProfile -ExecutionPolicy Bypass -File examples/palm-island/tools/capture.ps1 night-mansion
node examples/palm-island/tools/check-playability.mjs
```

Capture views: `arrival`, `overview`, `coast`, `mansion`, `marina`, `lighthouse`,
`lounge`, `bedroom`, `kitchen`, `dining`, `bathroom`, `study`, `reading`, `pool`,
`pool-underwater`, `ground-beach`, `ground-junction`, `ground-headland`,
`ground-marina`, `ground-north`, `door-dining`, `door-bedroom`, `door-kitchen-room`,
`door-dining-room`, `harbour-arrival`, `harbour-court`, `casino`, `casino-entry`,
`casino-plan`, `casino-hall`, `casino-corridor`, `casino-vault`, `casino-office`,
`casino-counting`, `casino-staff`, `casino-washrooms`, `casino-foyer`,
`casino-billiards`, `casino-core`. The `casino` and `casino-plan` views hide ceiling
tiles and the upper storey for a ground-floor cutaway; room views retain the
complete building. Upper-floor views: `casino-upper`, `casino-upper-plan`,
`casino-upper-gallery`, `casino-upper-dining`, `casino-stair`, `casino-west-stair`.
Detailed views include `casino-upper-poker`, `casino-upper-kitchen`,
`casino-upper-security`, `casino-upper-it`, `casino-upper-washrooms`,
`casino-upper-accessible`, `casino-upper-private-a`, `casino-upper-private-b`,
`casino-upper-private-dining`, `casino-upper-members`, `casino-upper-cocktail`.
`casino-exterior` and `casino-exterior-high` show the complete entrance court.
`casino-arrival`, `casino-dropoff`, `casino-parking` and `casino-deliveries` inspect
the new approaches. `tools/review-casino.ps1` captures all rooms and approaches
in day and night, serially, and writes a validation manifest under `.sgpu/review/`.
Prefix any view with `night-` to start that capture at night.
The helper uses the native player's headless screenshot,
fixed timestep, component dump and Vulkan validation features. Review output is
under `.sgpu/review/`; these files and compiler caches are ignored by Git.
Additional camera views can be supplied in `.sgpu/review/cameras.json` as
`"view-name": [[eyeX, eyeY, eyeZ], [targetX, targetY, targetZ], fovDegrees]`.

The scripted runtime checks cover beach walking, lifeguard stairs and the turn
onto its deck, villa entry and stairs, bedroom and bathroom doorways, pool entry and ladder exit,
tender boarding/return, yacht boarding in both directions and rescue-ATV driving,
plus the night key's held-input behaviour, return to daylight, F1 menu toggle and
lifeguard stair traversal at night. Ten marina checks verify driving every boat,
helm cameras and navigation lights, and disembarking from the three larger vessels
back onto their dock.
Nine additional checks exercise floating toys, pool-ball pickup and release,
diving and surfacing, bottle pickup, chair pushing, and table/lamp assemblies.
Two more verify that the mansion's loose furnishings settle, books stay on their
shelves, and the open shower entrance remains accessible.
Each verifies resulting GPU component state and requires zero Vulkan validation
errors. A single case can be selected by passing its name as an argument;
`node examples/palm-island/tools/check-playability.mjs night` runs the four night checks.
Pass `marina`, `pool`, `mansion`, `door` or `ground` to run those groups.
Pass `casino` to check all 15 framed openings, the full staff corridor, entry
at night, all casino hinges settling open/closed, all loose props settling, office
door pushing and E interaction, and cubicle door interaction and entry.
The casino door geometry audit checks centering and casts normal and oblique rays
through solid-door perimeters and double-door meeting stiles from both sides.
The interior audit checks wall intersections and actual triangle support beneath
desktop, shelf and gaming props. Broad door-sweep bounds include hollow cubicle
assemblies; the runtime swing and entry checks verify their real clearance.
Pass `upper` for complete ascent/descent of both stairs, gallery and room access,
closed-window collision and the stairwell guard. These checks use actual GPU
movement through the authored scene.
Door checks cover all leaves settling open/closed, pushing and E interaction.
Ground checks cross the lighthouse court, refreshment terrace, northern apron
and volleyball sand.

Scene validation checks unique IDs, finite values, local asset references and
physics budgets. Native mesh colliders consume slots and triangles per body,
including repeated meshes. Small furniture and straight rails use measured box
colliders, leaving capacity in the physics broadphase for vehicles and additions.
