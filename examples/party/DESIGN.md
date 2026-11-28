# Party game — working design

Draft for you to cut up. Working title: **Going Down**. Everything here is a proposal; numbers are starting guesses, not tested values.

## The game in one paragraph

A party at the top of a skyscraper goes wrong: the floor gives way. Two to eight players (bots fill empty seats) fall through the building one storey at a time. Every storey is a 30–60 second minigame with its own rule. When it ends, the floor breaks and everybody ragdolls down to the next one. Nobody is ever out for more than one floor. Points for how you placed on each floor; most points when you hit the street wins.

## Pillars

1. **Nobody sits out.** Lose a floor, fall with everyone else, play the next one.
2. **A laugh a minute.** Short rounds, physical comedy, a big fall between every round.
3. **Readable from across the room.** One shared camera, strong player colours, no text needed to understand a floor.
4. **Scope that bends.** Three floors is a shippable game. Each extra floor is independent.

## Structure of a match

* **Lobby** on the rooftop: players join, pick a colour, mill about. Starts when everyone stands on the hatch (or a short countdown once two or more are ready).
* **Floors**: a match plays a fixed number of floors (suggest 5 for a \~6 minute match), drawn from the pool below, never the same twice in a match. The last floor is always the Street.
* **The fall** between floors (about 5 seconds): the floor breaks, everyone ragdolls down the shaft, the scoreboard shows during the fall, players land in a heap on the next floor. Players can steer a little while falling; landing on someone is funny, not scored (unless we make it a rule later).
* **Finale** on the street: podium, winner, straight back to the rooftop.

## Scoring

* Placement on each floor: 1st = number of players, last = 1. Ties share.
* A small bonus for the floor's own goal where it has one (most knock-offs, most coins).
* Later floors do **not** score more. Keeps it friendly; a "final floor counts double" switch is easy to add if matches feel decided too early.

## Camera

One shared camera, high and angled, framing the whole storey. It pulls back or tightens to keep every living player in view, and drops with the players through the hole during the fall. Controls are screen-relative (push up, go up the screen).

## Controls

Move (stick or WASD), one action button (floor-dependent: dash, jump, drop bomb, honk), one taunt. If a floor needs more than that, the floor is too complicated.

## Players and bots

* 2–8 players. Each has a colour and a simple shape or number over their head so they stay readable when small.
* Bots take empty seats. Every floor has its own bots, each seat with a character of its own (skill, nerve, mischief) dealt from the match's luck, and mistakes a person would make. They exist so two judges can play a full match.
* Characters: Synty's Sidekick characters, thirty-four bodies on one rig. Each match the bots are dealt a body each and a look to go with it.
* **The wardrobe:** from the title, or the pause menu while on the roof, the player dresses their own character: body, skin, hair, shirt, pants, shoes, hat and glasses (forty hats, twenty-three things for the face). The shirt is the seat's colour unless another is chosen; the ring, the mark over the head, the badge and the vehicles stay the seat's colour either way, so players are still told apart. The look is kept with the player's profile.

## The floors

Order below is top to bottom as a suggested pool, not a fixed sequence. **Tier A** = build first, **B** = build if A is solid, **C** = stretch.

**As built**, top to bottom: the Roof, the Freezer, the Pool, the Office, Lights Out, the Arcade, the War Room, the Skyline, the Grand Prix, the Beat, the Skatepark, the Dirt Track, the Floor Is Lava, the Diner, the Pitch, the Seesaw, Tic Tac Toe, the Lift, the Bell, the Street. A match plays them all in that order for now; drawing five a match is still to do. Every storey can be jumped to from the effects panel (F1).

### 0\. The Rooftop — lobby (A)

* **What:** rooftop party at night. String lights, speakers, a hatch in the middle.
* **Rule:** none. Join, pick colour, push each other around.
* **Exit:** the hatch opens under everyone.
* **Reuse:** the current stage, lamps, haze.
* **New:** join flow, colour pick, roof dressing.
* **Soundtrack:** laid-back party music as if from the roof's own speakers, slightly muffled and off to one side. It cuts dead when the hatch opens.
* **Sounds (6):** crowd murmur loop · glass clink · player joins (party popper) · colour pick (pop) · countdown tick · hatch clunk and drop.

### 1\. The Freezer — ice floor (A, build first)

* **What:** a cold-storage floor, everything iced over.
* **Rule:** you slide; steering is weak. Dash to shove. Last one on the ice wins.
* **Pressure:** floor tiles crack and drop out from the edges inward.
* **Exit:** the last tiles go.
* **Reuse:** lighting only.
* **New:** sliding movement, shove, breaking tiles. Simplest floor to make fun, which is why it goes first.
* **Soundtrack:** bright, brittle and fast: glockenspiel or music-box lead over a quick beat. Thins out as the floor does.
* **Sounds (6):** skate scrape loop (pitch follows speed) · ice creak (a tile about to go) · ice crack and shatter · tile splash into the dark below · body slap on ice · freezer hum loop.

### 2. The Pool — bumper boats (A)

* **What:** a flooded storey, everyone in a small boat.
* **Rule:** ram to capsize. Last one afloat wins.
* **Pressure:** the water drains toward a plughole in the middle that swallows boats.
* **Hazards:** floating mines, or a swell every few seconds.
* **Exit:** everyone goes down the plughole.
* **Reuse:** Palm Island's sea, buoyancy and boat model.
* **New:** a bounded indoor pool instead of open ocean, boat-on-boat hits that can capsize, several boats at once, smaller sillier boats (check owned packs first). I have not read the sea code yet, so the effort here is unknown.
* **Power-ups (5, floating crates, one held at a time, used with the action button):**
  1. **Boost** — a few seconds of full throttle; ramming at boost speed always capsizes.
  2. **Mine** — drop one behind you.
  3. **Wave** — a ring of swell pushes every boat near you outward.
  4. **Anchor** — for a few seconds you cannot be pushed or capsized, but you barely move.
  5. **Magnet** — pulls the nearest boat toward you (into your bow, or into the plughole).
* **Soundtrack:** surf rock: twangy guitar, rolling drums. Gets a low-pass "underwater" filter for anyone capsized.
* **Sounds (6):** outboard motor loop (pitch follows throttle) · hull bump · capsize splash · plughole gurgle loop (louder as the water drops) · a slap on the water (the taunt here) · power-up crate pop.

### 3\. The Arcade — pinball you ride in (B)

* **What:** the storey is a pinball table. Players are small; a few car-sized steel balls roll around.
* **Rule:** survive. Bumpers and flippers throw both balls and players. Each player controls one flipper as their action button.
* **Pressure:** more balls over time. The table warms up: for the first twenty seconds it is flatter and the balls slower, so an early ball shoves where a later one flattens.
* **Exit:** the table tilts and everything rolls down the drain.
* **New:** bumpers, flippers, ball physics at scale. Good showcase for physics; needs tuning to feel fair.
* **Soundtrack:** chiptune arcade loop that speeds up with every ball added.
* **Sounds (6):** bumper "boing" with bell · flipper clack · steel ball rolling loop · ball-on-ball clank · score chime run · tilt buzzer.

### 4\. The Dance Floor — bullet hell in a ring (B)

* **What:** a nightclub floor. A disco ball in the middle fires patterns of light in time with the music.
* **Rule:** touch a beam and you are stunned and pushed toward the edge; fall off the ring and you place. Players can shove.
* **Pressure:** patterns get denser; the ring shrinks.
* **Exit:** the ring is gone.
* **Reuse:** lamps (the beams can be real lights)
* **New:** pattern sequencer tied to the music beat, volumetric haze / fog
* **Soundtrack:** four-on-the-floor disco/house at a fixed tempo. The beams fire on its beat, so this track is the level design.
* **Sounds (6):** beam charge-up · beam zap · stun wobble · crowd cheer on a knock-off · ring segment dropping away · record scratch (round over).

### 5\. The Office — dig and blast (B)

* **What:** an open-plan office packed with desks, partitions and crates.
* **Rule:** Minebomber-style. Drop bombs to clear paths and catch each other. One hit and you place.
* **Pressure:** bomb timers shorten; sprinklers flood the edges.
* **Exit:** the blast damage takes the floor out.
* **New:** destructible grid, bombs, chain reactions.
* **Soundtrack:** deliberately bland hold music / bossa nova that carries on calmly through the explosions.
* **Sounds (6):** bomb placed (thunk) · fuse hiss loop · blast · partition and desk debris clatter · sprinkler hiss loop · office phone ringing somewhere (random, for texture).

### 6\. Lights Out — tag in the dark (B)

* **What:** a server floor after a power cut. The only light is the lamp each player carries.
* **Rule:** one player is "it" and glows red; tag passes it on. Whoever is "it" when the timer ends places last; being "it" the least wins.
* **Reuse:** this is the floor that shows off our lighting most for the least code.
* **New:** tag rule, carried lamps, a simple maze of server racks.
* **Soundtrack:** almost none: a low synth drone and a heartbeat pulse that quickens for whoever is "it". The quiet is the point.
* **Sounds (6):** tag (sharp zap) · "it" alarm tone loop, heard by everyone, positioned on the tagged player · footsteps on raised floor · server fan hum loop · lamp flicker buzz · rack bump (metal rattle).

### 7\. The Beat — stand on the lit tiles (A)

* **What:** a nightclub's dance floor of thirty-six big glass tiles over a lit pit, with a DJ, a wall of screens and a light show. A sixty-second cut of one track plays for exactly the round.
* **Rule:** every few beats the floor changes. The tiles of the pattern to come are outlined in their colour; the rest warn red and amber on the beats before and drop away on the beat. Stand on one and you fall and are out. Last one dancing wins.
* **Fair:** a pattern is only laid if everyone still standing can walk to one of its tiles in the time there is. Dropped tiles are back a quarter of the way to the next change.
* **The build:** the floor changes every eight beats, then four, two and one, and less of it is lit each time, so players are pushed onto the same few tiles and shoving decides it. In the last bars nothing comes back and the island peels away from its edges.
* **Perfect:** step onto a tile of the coming pattern right on a beat and it is a perfect: a chime, a little push, and perfects break ties.
* **Controls:** walk and shove, as on the roof.
* **Exit:** the song's last kick drops everything that is left.
* **Reuse:** walking and shoving, the Office's dropping grid.
* **New:** a beat counted from the song itself, patterns in nine shapes (rows, rings, checkerboards, islands, a crawling snake), bots that read the floor and dance.
* **Soundtrack:** "Bulletin", 125 beats a minute, a kick on every beat to the end. The game measures the song's beat and starts it with the round, so the tiles change on the kick.
* **Sounds (6):** tile lights (a soft tone on the song's own scale, F minor) · the warning tick, in key · tiles dropping away · a step onto a tile · the perfect's chime, climbing the scale with a streak · a player falling (descending whistle).

### 8\. The Shaft — the fall as a floor (C)

* **What:** a long drop down the lift shaft instead of a normal fall.
* **Rule:** steer to avoid obstacles, if you're hit by an obstacle you either slow down or stop, having to get to max fall velocity again
* **New:** scrolling shaft, obstacles.
* **Soundtrack:** fast drum and bass, pitched and sped with the leader's falling speed.
* **Sounds (6):** wind rush loop (volume and pitch follow speed) · girder clang (hit) · cable twang · near-miss whoosh · speed regained "whoomp" · lift bell passing floors.

### 10\. The War Room — plane, tank, infantry (A)

* **What:** a war-game sand table the size of the storey: trenches, sandbags, a ruined village in miniature. Every player is a soldier, a tank or a plane, and changes between them.
* **Rule:** rock, paper, scissors with weapons. Plane beats tank, tank beats infantry, infantry beats plane. One hit and you place. Last one standing wins.
* **The three:**
  * **Infantry** — quick on foot. Carries a launcher: hold fire on a plane to lock on and loose a homing missile; against another soldier it fires a straight rocket that has to be aimed, with spread. A tank shrugs both off.
  * **Tank** — slow, turns slowly. Lobs a shell: hold fire to set the range, release, and it lands a second later, so you lead the target. The blast takes infantry and other tanks; it cannot touch a plane.
  * **Plane** — never stops, turns wide, flies over everything. Drops a bomb that falls for about a second and carries on forward, so you release before you are over the target. The blast takes tanks; a soldier walks out of it. A bomb let go right in front of another plane brings that plane down.
* **Who can hurt whom:** a weapon kills the kind the triangle names and its own kind, and nothing else. Only a plane or another tank can kill a tank; only a soldier or another plane can kill a plane; only a tank or another soldier can kill a soldier. The easy kill is the one the triangle names (the homing missile, the shell's blast on foot soldiers, the bomb on a slow tank); your own kind is the skill shot.
* **Switching:** Space changes you to the next kind, soldier → plane → tank → soldier, with a cooldown of a couple of seconds. That order makes one press the way out of the attack you are weak to: a tank with a bomb falling on it becomes a soldier and walks out of the blast; a soldier with a shell coming becomes a plane and climbs away from it; a plane with a missile locked becomes a tank and the missile loses it. Against your own kind's attack the same press does not save you: a tank that turns soldier under another tank's shell dies in its blast.

| Incoming | Soldier | Tank | Plane |
| --- | --- | --- | --- |
| Bomb (from a plane) | safe | dies (the easy kill) | dies on a direct hit |
| Shell (from a tank) | dies (the easy kill) | dies | safe |
| Missile or rocket (from a soldier) | dies on a direct hit | safe | dies (the easy kill) |

* **Controls:** move as everywhere; Space switches; a second key fires (hold for the tank's range and the soldier's lock).
* **Pressure:** from the second half a barrage closes in from the table's edges.
* **Exit:** the last salvo breaks the table's back.
* **Reuse:** walking, the shared camera, the blast and debris effects of the Office.
* **New:** three ways of moving, three weapons with flight time, lock-on, changing kind, bots that play all three.
* **Soundtrack:** a driving electronic march.
* **Sounds (6):** plane engine loop · tank engine and tracks loop · bomb whistle and blast · tank gun and its shell landing · lock-on tone and missile launch · the change (a mechanical snap, one for each kind).

### 11\. The Skyline — helicopters and a game of chicken (A)

* **What:** a model city fills the storey and every player is a helicopter over it. Each has a tower of their own colour at the city's edge with a landing pad on top.
* **Rule:** cargo turns up in the streets — usually one piece, never more than three. Come down over a piece and you hook it; carry it to your own tower's pad to bring it home. Whoever brings home the most wins.
* **The chicken:** two helicopters that touch both go down in flames and an explosion. They drop what they carried where they fell and fly again from their towers a few seconds later. So every race for the one piece is a question of who swerves — and a rival with nothing to lose can end your delivery by flying into you.
* **Cargo:** all sorts — a crate, a piano, a toilet, a car, a safe, a teddy, a sofa, a vending machine. The heavier it is the more it is worth and the slower it makes you.
* **Finding your way:** an arrow bounces over every piece that is waiting, bigger and warmer the more it is worth, and a dashed line runs from you to the nearest; once you carry one, an arrow in your colour stands over your own pad. Beside your badge are the burst's cooldown and what is on your hook, and it flashes red when a crash is close.
* **Seen from above:** the camera holds the whole city; every helicopter's rotor is rimmed in its seat's colour, and that rim is exactly what crashes.
* **Controls:** move to fly; the action is a short burst of speed with a three-second cooldown.
* **In the way:** a few spires taller than the flying height. They bounce you off; only another helicopter brings you down.
* **Nobody goes out:** the storey is placed by what each brought home, with fewer crashes breaking ties.
* **Pressure:** in the last third two and then three pieces are out at once, and each is worth more.
* **Exit:** the last crash of the round brings the table down.
* **Reuse:** the shared camera, the War Room's units and blasts.
* **New:** flight with momentum, the sling and its swinging load, the mid-air crash, bots that play chicken.
* **Soundtrack:** bright funk.
* **Sounds (6):** rotor loop · the hook latching · the delivery chime · the mid-air crash · the collision alarm when another helicopter is closing · a load hitting the street.

### 12\. The Grand Prix — a kart race (A)

* **What:** an indoor kart hall fills the storey and every player is in a kart. The circuit is a figure of eight that crosses itself twice: once on the floor, once in the air, off a ramp and over the floor road.
* **Rule:** four laps. Whoever is furthest round when the race ends wins; the race ends when everyone is home, twelve seconds after the first kart finishes, or when the round's time is up.
* **Driving:** push the stick the way you want to go and the kart drives and turns toward it. Turn hard at speed and it drifts on its own; hold the drift to charge it and straighten out for a burst of speed, a bigger one from a drift held right round a loop. On the keys, the key nearest the road's direction drives along the road.
* **The jump:** a boost pad throws you at the ramp. Hit it at speed and you fly the gap over whoever is passing underneath; arrive too slow and you drop into it and are lifted back before the ramp.
* **Items:** boxes on the road give a turbo, an oil slick to drop behind you, or a rocket that runs up the road at whoever is ahead. The leaders mostly get oil; the back of the field gets turbos and rockets. Space uses it. A rocket's target is warned (a red mark overhead, chevrons on the road behind, quickening beeps), and a swerve at the last moment gets out of its way.
* **Contact:** karts push each other about and bounce off the tyre walls. Oil or a rocket spins you out; nothing puts you out.
* **The start:** three lights. Push as they go out for a flying start; push too early and you stall.
* **Nobody goes out:** the storey is placed by the order of the race.
* **Exit:** the chequered flag brings the hall down.
* **Reuse:** the shared camera, the Skyline's fixed frame and its way of placing by score.
* **New:** kart physics with drift and air time, a circuit that crosses itself in the air, items, bots that race.
* **Soundtrack:** driving electro.
* **Sounds:** engine loop · tyre squeal · boost · bump · tyre wall · landing · spin-out · item box · roulette · rocket away · rocket hit · oil · start beeps and horn · lap bell · final lap · finish · the rescue winch.

### 13\. The Skatepark — a session for points (A)

* **What:** an indoor skatepark fills the storey and every player is on a skateboard: two quarter pipes that meet in the far corner, a bank, a funbox with a rail down its middle, a kicker, a launch ramp, a ledge and two more rails.
* **Rule:** skate for points until the time is up. Tricks landed one after another build a combo; its points are multiplied by how many different things are in it and banked once you have rolled away clean for a second and a half. Most points wins.
* **Skating:** push the stick the way you want to go and the skater pushes itself along and carves toward it. A slope slows you going up and speeds you coming down; off a lip you fly, and a pipe turns you round and brings you back down into itself.
* **The ollie:** hold Space to crouch, let go to pop, higher for a longer crouch. Held through a lip it pops off the lip.
* **In the air:** tap Space for a kickflip; with the stick to a side it is a heelflip or a shove-it, pulled back a varial, and held with the stick forward a grab that pays by the second. The stick held square to your line spins you, half a turn at a time.
* **Rails:** come down roughly along a rail or the ledge's edge and you grind it; carve up a pipe along its lip without crouching and you grind the coping. Every metre is worth more than the last, a trick on the way on or off is worth more than on the flat, and coming down across the rail is a boardslide.
* **The corner:** the two pipes meet. Fly out of one toward the other, or pop off a coping by the corner, and you are carried round it and down into the other pipe: the transfer, the biggest single thing in the park.
* **Bails:** a small hop forgives everything. A big air landed mid-flip or between two half turns, a rail ridden off its end at full speed, or being run into hard in the air or on a rail is a bail: the combo is lost and you lie there for a moment. Being greedy is what puts you down.
* **The spot:** one part of the park at a time is lit gold and everything on it counts double. In the last ten seconds everything counts double everywhere.

| What | Points |
| --- | --- |
| Kickflip, shove-it, heelflip, varial | 100, 110, 120, 200 |
| Grab | 60, and 240 a second held |
| Spin | 100 for a half turn, 250, 450, 700 |
| Air | 100 a metre above the lip |
| Kicker gap, funbox gap, pipe transfer | 150, 300, 500 |
| Onto a rail | 80, or 200 out of an air with a trick in it |
| Grind | 45 a metre, rising to three times that over the first eight metres; a boardslide a quarter more |
| Tricks and spins in an air popped off a rail | half as much again |
| The same thing again in one combo | less each time |

* **Nobody goes out:** the storey is placed by score, fewer bails breaking ties.
* **Exit:** a wave runs out from the funbox and throws the park into the air.
* **Reuse:** the shared camera, the Skyline's and the Grand Prix's way of placing by score.
* **New:** a skateboard's physics on slopes and pipes, the ollie and its tricks, grinds, combos, bails, the spot, bots that skate lines in three styles (tech, vert, rails).
* **Soundtrack:** funk.
* **Sounds:** wheels loop (pitch follows speed) · grind loop · ollie pop · landing · flip · push · bail · bump · combo banked · the spot's light · the crowd's cheer for a big combo.

### 14\. The Dirt Track — a side-on motocross brawl (A)

* **What:** an indoor motocross arena seen from the side, the first storey not seen from above. Everyone is on a dirt bike, four lanes side by side, and the course scrolls past: ramps, double jumps, whoops, mud, oil.
* **Rule:** nobody goes out. Whoever is furthest along rides at the picture's right edge; whoever falls back is carried along at its left. When the time is up the storey is placed by who is furthest along.
* **Riding:** push right for full throttle. It is fast, but it heats the engine, and an engine that boils over stalls for a moment; hands off is a cooler cruise; left brakes. Up and down change lane.
* **Jumps:** a ramp taken at speed throws you into the air, where left and right tip the bike. Land with the wheels to the ground and you keep your speed, both wheels at once and you get a burst; land badly and you crash.
* **The course:** every piece lies in only some of the lanes, so the lane you choose is the race. Whoops shake a slow bike and are skimmed by a fast one; mud slows you and heats you twice as fast; oil makes you wobble and slides you a lane; a cooler takes the heat off; a booster throws you forward.
* **The wheelie:** hold Space and the front wheel comes up. The higher it stands the faster you go, fastest right at the point where the bike balances; past that point it goes over backwards and you crash, unless you brake it back down. Holding it at the top takes a feathered thumb.
* **The fight:** with both wheels down nobody can touch you: whoever changes lane into you is turned back and slowed. With your wheel up, anyone who changes into your lane beside you rides you down. So the speed is paid for with risk, and a rival's wheelie is your chance.
* **Camera:** it frames the pack, closing in when the riders bunch up and opening out as they string along the course, always with room ahead of the leader.
* **Falling off:** a crash throws the rider over the bars and the bike cartwheels on. The rider tumbles, runs back, picks the bike up and rides on, a couple of seconds lost while the course scrolls away.
* **The start:** three lights and a gate. Throttle held as it drops is a good start; too early is wheelspin.
* **Pressure:** the course runs faster and its pieces come closer together as the round goes on.
* **Exit:** the arena falls apart under the pack.
* **Reuse:** the Grand Prix's start lights, placing by the race's order, the Skatepark's tumble and getting up.
* **New:** a storey seen from the side and scrolling, lanes, engine heat, landings judged by the bike's pitch, the wheelie and riding a wheelie down, the crash with the rider and the bike apart, bots that read the lanes ahead, wheelie as high as their skill holds and swerve into yours.
* **Soundtrack:** funk with a hard snare.
* **Sounds:** engine loop (pitch follows speed and throttle) · mud loop · landing · crash · the hit that rides a wheelie down · stall · cooler · boost · skid · remount · the start gate.

### 15\. The Floor Is Lava — climb the falling blocks (A)

* **What:** a foundry floor. Big blocks in the seven tetromino shapes fall from above, lying flat, and pile up. Then the lava comes.
* **Rule:** fall in the lava and you are out; be under a block when it lands and you are out. Last one standing wins. Whoever is out stays out.
* **First the blocks:** each block's shadow shows on the floor and on the pile before it lands, with a ring that closes as it comes down, so there is always time to step out from under it.
* **Then the lava:** once enough blocks are down the lava starts to rise, slowly at first and faster as the round goes on. From then on the only way to live is up: onto the blocks, and onto the next ones as they land.
* **Moving:** walk as everywhere. Space jumps: a tap is a hop over one layer, held it is the full jump over two; in the air the body steers nearly as on the ground and stops when the stick is let go. Jump at a block's edge and you grab it and pull yourself up; a block two layers high can be climbed with a jump and a grab.
* **The stomp:** landing from a jump or a drop sends a ring of knockback out from your feet, harder from higher up. Land beside someone on a small block and they go off it.
* **The blocks play fair:** the building keeps choosing where the next block goes so that everyone still alive has somewhere to climb to that the lava will not reach before the next one lands, and it never drops one where a player has no way out from under it. It is fair, not kind: as the round goes on the safe places get fewer, smaller and further apart.
* **Reading it:** every layer of the pile has its own colour band, the lava glows and lights the blocks' sides from below, and a line on each block shows where the lava will be in a few seconds. In the air a player's ring lies on what is below and closes as they come down, and a dashed circle shows how far the stomp of that landing will reach; the stomp itself is a ring that runs out to exactly there, and whoever it knocks flashes in the colour of whoever did it.
* **Pressure:** the lava rises faster, the blocks come faster, and the last seconds leave one tower.
* **Exit:** the lava reaches the top and the whole pile sinks through the floor.
* **Reuse:** walking, the knockout storeys' way of placing, the Office's dropping-grid thinking turned upside down.
* **New:** jumping and climbing, a pile that grows, a block dropper that reasons about where players can still go, rising lava, the stomp, bots that climb and fight for the high ground.
* **Soundtrack:** "Pure": a pounding C minor four-on-the-floor at 128 beats a minute, a kick on every beat and heavy bass, never letting up. It goes round on the bar, and from the moment the lava starts to rise it winds up, faster and louder, until the round ends.
* **Sounds:** a block whistling down · a block landing (heavier the bigger the drop) · lava bubbling (loop, louder as it rises) · a jump · a grab and pull-up · the stomp · a player going into the lava · a player squashed · the warning when the lava starts.

### 16\. The Diner — build the burger (A)

* **What:** a burger joint after closing. Every seat has a plate at the edge of the floor and builds the same giant burger on it, three metres across, from layers that fall into the middle.
* **Rule:** the first whole burger ends the round and wins it. If the clock runs out first, the tallest burger wins, and of two as tall the one built earlier. Nobody goes out.
* **The burger:** five layers, bottom up: bottom bun, patty, cheese, lettuce, top bun. A plate only takes the layer its burger needs next; any other lies loose beside it.
* **The deck:** one of each layer for every seat, and never all at once: half the bottom buns first, then half the patties, and so on, the other halves later. Every wave is short, so it is fought over, and nobody is left without in the end. A layer shows its shadow on the floor before it lands; stand under it and it knocks you aside.
* **Dragging:** hold the action by a loose layer and it is yours to drag, one at a time and slower than walking. Let go, or get knocked by a dash, and it lies where it fell for anyone to take. Bring it to your own plate and it goes on, if it is the next one.
* **Stealing:** only the top layer of a plate can be taken. Stand by another's plate and hold the action for three seconds, in plain sight: the burger shakes, the layer comes up, and then it is in your hands. The three seconds belong to the plate, not the thief: knocked off or stepping away, the thief loses nothing at once, the layer only sinks back slowly while nobody works it, so a second try or a second thief goes on where the first stopped. Whoever is being robbed has to keep the thieves off, not just interrupt them.
* **Controls:** move; the action held by a layer drags it, held by a rival's plate pries it, pressed with nothing to take is a dash.
* **Reading it:** each plate's rim is in its seat's colour and the burger on it shows how far that seat has come. A falling layer has a shadow that closes as it comes down; a plate being pried shakes, its top layer most.
* **Pressure:** the last layers are the scarce ones, and a burger one layer short is the one everybody robs.
* **Exit:** the order-up bell, and the floor goes with every burger on it.
* **Reuse:** walking and the dash, the lava floor's shadows for what falls, placing by a count as the race floors do.
* **New:** dragging something behind you, a stack that only grows in order, a theft that takes time in the open, bots that fetch, guard and rob.
* **Look:** Synty's shop and diner pieces: counters, a grill and fryers along the walls, booths, pendant lamps, neon signs; the layers are the packs' own bun, patty, cheese and lettuce, scaled up to three metres.
* **Soundtrack:** "Cat Alley" from the jazz pack: 127 beats a minute, the busiest and brightest of the pack by measurement (twice the office's swing in new sound a second, its spectrum centred an octave higher), level from its first bar to its ending, no breakdowns. The jukebox of a burger joint, and the only storey besides the office that is not funk or electronic. It hurries in the last ten seconds like the others.
* **Sounds:** a layer whistling down · a layer landing, one sound for each kind (a bun's padded thump, lower for the bottom bun and higher for the top; a patty's wet slap; a cheese's flap; a lettuce's rustle), the same again and lighter when one is let go · a layer taken up · the scrape of the layer you drag (loop, louder and higher the faster you go) · a layer going on a plate, a note higher for every layer under it, the fifth an octave up · the strain of a pry (loop, rising over its three seconds) · a kitchen timer alarm while it is your plate that is pried (loop, rising with it), with a warning blip as it starts · the snap as the layer comes away, with the crowd's "ooh" when it was yours · the order-up bell and a cheer · the kitchen behind it all (loop: a griddle, a fan, plates).
* **How loud:** your own sounds are heard whole and dry wherever the camera stands; a rival's come from where they happen, raised for the camera's distance and still under yours. Measured against the track and the kitchen (the loudest tenth of a second of each sound against the bed's loud moments): your own stand 4 to 12 dB over it, the bell and cheer 10, a rival's within 5 dB of it either way, and the alarm climbs from 2 to 6 dB over it as the pry nears its end. The alarm, the bell and a layer landing on your head are never in the world: they are always whole.

### 17\. The Pitch — everyone's goal (A)

* **What:** an eight-sided football pitch under floodlights. Every seat has its own goal on one side of it, and there are two balls.
* **Rule:** put a ball in someone else's goal and you gain a point; a ball in your own goal costs you a point, whoever put it there. Points never go below nought. The round runs its clock out and is placed by points. Nobody goes out.
* **Own goals:** the point for a goal goes to the last seat that touched the ball. If that was the goal's own seat, nobody gains: it only loses. A clumsy clearance is the classic way to grief yourself.
* **The balls:** two, a metre across. Walk into one to push it along; dash into one to strike it hard. Nothing aims the ball: it goes the way from your middle through its own, as hard as you came, so a shot has to be lined up with your feet, by getting behind the ball on the line to the goal you want. The dash is the dash as everywhere, so a shove off the ball is always on.
* **The goals:** a goal frame on every seat's side, its tape and the turf before it in the seat's colour. A side with no seat is boards, and a ball comes back off them.
* **The net:** a real net hangs in every goal. It gives when a ball hits it, a ripple runs over it, and it holds the ball. A moment later a new ball falls into the middle, its shadow first.
* **Controls:** move; the action is the dash, and a dash into a ball is a strike.
* **Reading it:** each goal shows its seat's colour; a ball within a dash of you wears an arrowhead on the side a strike from where you stand would send it; a ball wears the colour of the last seat to touch it, so everyone can see whose goal it would be; the points stand by each badge.
* **Pressure:** two balls and as many goals as seats means nobody can watch everything: while you chase one ball the other is rolling at your line.
* **Exit:** the final whistle, and the pitch goes with the goals on it.
* **Reuse:** walking and the dash, the diner's falling shadow for a new ball, placing by a count.
* **New:** balls that are pushed and struck by the body, a goal of one's own to keep, a net that moves, points that can be lost.
* **Look:** the Military pack's goal posts, the Shops pack's football a metre across, the racing pack's grandstands, crowd and stadium lights, painted turf.
* **Soundtrack:** "High Grade" from the electronic pack, full from its first bar. It is put on from its first bar as the storey begins (it shares the diner's voice: all 32 are taken), and hurries in the last ten seconds like the others.
* **Sounds:** the referee's whistle at kick-off · a kick's crack · the thump of a ball pushed (when it changes hands) · the ball's bounce on the turf and its bang off the boards, louder and lower the harder it hit · the clang of a post · the net's swish as a ball drives in · a new ball's thud · the crowd's roar for a goal you score · the crowd's groan for a goal against you and for an own goal, quieter when it is somebody else's · a short far cheer for every other goal on the floor. Nothing cartoon: no horn, no squeals, no laughs · the final whistle, two short and one long, a second before the clock runs out · the stands behind it all (loop), which rise while a ball is within six metres of any goal and jump with every goal, most for yours.
* **How loud:** your own kick and push are heard whole and dry; a rival's come from where they happen, raised for the camera's distance and still under yours; the ball's own sounds are in the world, louder the nearer you stand. The goals' sounds, the whistles and a post of your own goal are never in the world: they are always whole. Measured against the track and the stands (the loudest tenth of a second of each sound against the bed's loud moments): your kick 6 dB over it and a rival's 1 under; a hard bounce or bang level with it up to 6 over, a soft one 1 to 13 under; a post 6 over at your goal and level elsewhere; a new ball's thud 4 over beside you; a goal you score, one against you and your own goal 9 over; the whistles 5 to 7 over; somebody else's goal 4 over. The stands themselves come up 4 dB with a ball near a goal and 5 with a goal (above 300 Hz, where the track leaves them room).

### 18\. The Seesaw — hold the floor up, until you don't (A)

* **What:** the whole floor is one round steel plate balanced on a column through its middle, over a drop. It leans under the weight on it.
* **Rule:** go over the rim and you are out. The last one on the plate wins; the rest are placed by when they fell.
* **The lean:** weight counts by how far from the middle it stands, so one seat at the rim outweighs two by the column. To keep the plate level everyone has to spread out and balance each other, enemies included; to win you break that balance at the right moment.
* **Sliding:** on a gentle lean a walking seat holds. On a steeper one it is carried downhill, and walking uphill is slow; on the steepest only a dash gains ground. A seat that has been shoved has no hold at all and slides like a crate, so a dash on a leaning floor is deadly.
* **It starts stiff and ends wild:** a spring holds the plate level and a stop limits its lean. Through the round the spring slackens and the stop opens, so the same weight that tipped it 3 degrees at the start swings it to 24 by the end. The plate is heavy and slow, a few seconds a swing, so it can be read, ridden and pumped.
* **Crates:** fall onto the plate, a shadow and a closing ring first. A crate weighs three seats. Walk into one to push it along, dash into it to send it across; one that slides into you knocks you over. A crate on the rim tips everyone toward it until it slides off.
* **The column:** nobody stands in the middle: the column's head is there.
* **Controls:** move; the action is the dash.
* **Reading it:** chevrons run downhill over the plate, faster and redder the steeper it is; the low rim flashes red once you would slide; a cream dot shows where the middle of all the weight is; the plate's bands show how far out you stand.
* **Skill:** shoving someone when they are on the downhill side; riding the swing (the high rim is the safest place now and the worst when it swings back); rocking the plate by running in time; stepping off the balance when others depend on you.
* **Bots:** each knows the spot where its own weight would level the plate. A steady bot stands there; a mean one leaves it to dash at whoever is nearest the rim or downhill, more often as the round goes on. All of them step out from under a falling crate and turn uphill when the rim is near.
* **Exit:** the plate and the column go down the shaft.
* **Reuse:** walking, the dash and the shove, falling out of the round, a falling thing's shadow.
* **New:** a floor that moves under everyone, weight as the thing fought over, crates that are pushed.
* **Look:** a steel yard: the plate banded in two greys with white spokes and an amber rim, the Military pack's crate, the Shops and Build packs' pallets, beams and barriers in the wings.
* **Soundtrack:** "Preamp" from the electronic pack, on the diner's voice (all 32 are taken).
* **Sounds:** all from sounds already in the building: a crate's landing · a crate struck by a dash · a seat knocked over · the plate's clang on its stop · a crate going over the rim · the plate's creak as it swings.

### 19\. Tic Tac Toe — five in a row (A)

* **What:** the floor is a board of square cells. Only the three by three in the middle are open when the round starts.
* **Rule:** put your own shape down on an open, empty cell. The first with five of their shapes in a row, along, across or diagonally, wins the round at once. If the clock runs out, everyone is placed by their longest row; of equals the one with more shapes down, then the one who got there first.
* **The board grows:** a shape opens every cell within two cells of it, so the board grows out from wherever it is played at its edge, up to thirteen by thirteen.
* **Stamping:** stand on the cell and press the action. Your stamp is ready again 2.5 seconds later.
* **No dash, no shove:** nobody is pushed about here. The fight is over the shapes.
* **Taking a shape:** stand on a rival's shape and hold the action for 3 seconds: it becomes yours, and breaks their row. Let go or step off and the hold is lost.
* **Breaking a swap:** anyone who presses the action right beside someone who is swapping (1.6 m) breaks it, and the swapper is stunned for 2 seconds.
* **Danger:** a swap that would give its seat five in a row is shown and sounded to the whole floor for as long as it is held: three seconds to get there and break it.
* **Controls:** move; press the action to stamp or to break a swap beside you; hold it on a rival's shape to take it.
* **Reading it:** every seat stamps the shape and colour of its badge; your stamp's charge shows on you; the cell you would stamp is lit; everyone's longest row is drawn through its shapes, and a row of four with an open end flashes for the whole floor to see.
* **Pressure:** with six playing, somebody always has three in a row somewhere. Blocking one rival opens the way for another, every block costs your own stamp, and a swapper has to stand still for three seconds where everyone can reach them.
* **Exit:** the winning row lights, and the board goes.
* **Reuse:** walking, placing by a count, the diner's held action.
* **New:** a board that grows, rows, shapes taken by a hold that anyone can break.
* **Soundtrack:** "Space Intruder" from the corporate pack, on the diner's voice (all 32 are taken).

### 20\. The Lift — get in first (A)

* **What:** a lift lobby seen square on. Five platform lifts stand in a row along the far wall, at the top of the picture. Each is as wide as the players it takes: one, two or three, and always the same size.
* **Rule:** be standing on a lift's platform when it shuts. When the last lift of a lap has shut, everyone who is not riding goes through the floor and is out. The last one riding wins; the rest are placed by the lap they went out in.
* **A lap:** some of the lifts are called, with room between them for fewer players than are left: two fewer while six or more are in, one fewer after that. Each called lift counts down to its own arrival, one after another, about a second apart, the smallest first and the biggest last, so everyone can see which comes next and how much it takes: an early single is a sure ride for whoever holds it, the big one at the end is the scramble. A lift is open 4.2 seconds in the first lap and 0.3 less each lap after, never less than 2.2; its gate slides shut over the last 0.8.
* **No spots, no doorway:** a platform is open on three sides and you ride by standing anywhere on it. If more stand on it than it takes when it shuts, the ones furthest from its middle are put off.
* **A shut lift is a cage:** its riders are safe and nobody else gets on. So an early lift is a sure ride for whoever holds it, and the later ones get more crowded.
* **The fight:** the dash shoves, as everywhere. A platform has no side walls, so a shove along the wall puts someone off it. Nobody is thrown by a wall: the only walls are the lobby's own.
* **The lobby runs out:** after every lap a strip of the floor four metres deep drops away at the near end, so there is less and less room in front of the lifts: twenty-one metres at the start, five by the fourth lap. Whoever is shoved or walks over that edge is out at once, and when only one player is left in, they have won. So late in the round a shove can end it without a lift.
* **No head start:** which lifts are called, in what order, is shown by their countdowns and not known before the call. Everyone starts the round in one knot at the near end, and each later lap at the far wall, having just stepped off a lift; a lap prefers lifts the one before did not use, so nobody starts it standing on a lift that is coming.
* **Controls:** move; the action is the dash.
* **Reading it:** each called lift shows its countdown and how many it takes; an open platform shows who stands on it and flashes when it is over full; a shut lift shows its riders.
* **Exit:** the winner's lift, and the floor goes.
* **Reuse:** walking, the dash and the shove, falling out of the round.
* **New:** laps, a place that only some can have, lifts that come one after another, a floor that runs out.
* **Why it was remade:** the first version had a lift on each of four sides, walled cars entered through a doorway, and marked spots. Players were thrown about at the doorway, half the cars were seen from behind, and which lift came was hidden until it opened. The research (tools/party-design-research.md, and the ranking videos) says what sinks a minigame is loss of control and outcomes out of the player's hands, and what lifts it is a clear skill and pressure that rises: so the lifts moved to one wall facing the camera, the doorway and the spots went, and the arrivals became something to read.
* **Soundtrack:** "Velvet Lounge" from the jazz pack: lift music, on the diner's voice (all 32 are taken).

### 21\. The Bell — swing the bell at them (A)

* **What:** a round wooden floor at the top of a bell tower, open all round, with the tower's great bell hanging low over the middle on a long rope. Everyone is inside a ball two metres across that they roll by running in it.
* **Rule:** go over the edge and you are out. The last one on the floor wins; the rest are placed by when they fell.
* **The bell:** two seconds in it is pulled and swings like a pendulum, slowly, where everyone can see it coming. A ball it meets is thrown hard, far enough to go over the edge. At the ends of a wide swing it is too high to touch anyone; a red ring on the floor under it shows when it can.
* **Ram it:** a ball that runs into the bell pushes its swing, so the bell can be sent at the others. Whoever struck it last is credited with whom it throws.
* **Momentum:** a ball gathers speed, keeps it and is slow to stop, and two balls that meet bounce off each other; of two that meet hard the slower is dazed for a quarter of a second, so a ram toward the edge puts people over too.
* **The action is a burst of speed**, as on the freezer.
* **The floor shrinks:** ten metres to the edge at the start; from eight seconds in the outermost ring of planks drops away every four and a half seconds after trembling, down to two metres. Every ring that drops drives everyone further in toward the bell, and the bell is pulled a little harder: it cannot stall.
* **Controls:** move; the action bursts.
* **Reading it:** the bell, its rope and the ring under it; the ring of planks that goes next trembles and reddens.
* **Skill:** carrying speed without carrying it over the edge; where to be when the bell comes back; ramming the bell so its next swing goes through someone; ramming a rival at the edge.
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** the freezer's sliding walk and burst, falling out of the round, a floor that drops away from its edge.
* **New:** balls with momentum, a hazard that the players swing.
* **Why it was remade:** its first rule, a ring wound up and let go, could not be seen or understood: nobody could tell what the bell had to do with it or why they were thrown. Now the bell is the thing that hits you. From the research: a twist earns its place when it can be read, used against a rival and adds to the verb; the shove-off ranks first where the floor shrinks (Sumo) and forty-third where it can stall (Bumper Balls) (tools/party-design-research.md, and the ranking videos).
* **Soundtrack:** "Nobody Knows" from the funk pack, on the diner's voice (all 32 are taken).

### 22\. The Carousel — jump the bar, stand in the doorway, faster and faster (A)

* **What:** a fairground carousel's deck with a post in the middle. Everyone stands in a row along its near side, at the bottom of the picture, each in their own lane in the order of their badges.
* **Lanes:** you walk only in and out along your lane, between three rows, and never change places with anyone: your character is always where your badge is.
* **Rule:** an arm that touches you takes a life (three; two when more than four play) and knocks you down for a moment. No lives left and you are thrown off; the last one on wins.
* **Bars:** a low padded beam from the post to the rim comes along the row from the right, one seat after the next. Jump it; the action is the jump.
* **Gates:** a wall with one doorway comes along the row from the left. Stand on the row its doorway is on. The doorway moves to another row while the gate is round the far side, in plain sight, never while it crosses the row.
* **It speeds up:** one bar at the start, a gate at 8 seconds, a bar at 16, a gate at 26, bars at 36 and 48, each coming in on the far side and shown a second and a half before it can touch anyone; and all of them go round faster all round long.
* **Controls:** in and out along your lane; the action jumps.
* **Reading it:** your lane is painted in your colour; the three rows are lines on the stand; every arm has its lane drawn on the deck, the gate's doorway open in it; a shadow under every jumper shows the height; lives are on the badges; the deck's speed is a gauge that gains a notch every ten seconds.
* **Skill:** the jump's timing as the bars come closer together; reading where the doorway has gone before the gate arrives; doing both at once.
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** walking, falling out of the round, the bell's and the lift's way of telling events to bots, marks and sounds.
* **New:** a jump, lanes, lives.
* **Why it was remade:** in its first form the deck carried everyone round the whole circle and nobody could find their own character, and one touch put a seat out, which was too hard. Now everyone stays at the bottom of the picture in badge order, as in the games this comes from, and a touch costs a life. From the research: surviving a rising hazard by jumping is the top tier in three of the four games we catalogued (Hot Rope Jump first of sixty-five: "super deep and fun to play even if they are just as simple as pressing only a single button"; Twisted System second of forty-five), both are played side by side with no contact, and limited lives are praised where one mistake ending the round is not (tools/party-design-research.md, the catalogue and the ranking videos).
* **Soundtrack:** "Color Swing" from the electronic pack, on the diner's voice (all 32 are taken).

### 23\. The Court — hit it back, and every hit makes it faster (A)

* **What:** a squash court with walls all round, twenty-two metres by fifteen, and one ball that flies straight and bounces off the walls.
* **Rule:** a ball that reaches you takes a life (three; two when more than four play), knocks you down for a moment and falls back to its slowest. No lives left and you are out; the last one in wins.
* **The swing is the action:** nobody dashes here. A swing is live for three tenths of a second; if the ball comes within reach while it is, you hit it back the way you are steering, and it leaves faster than it came (a tenth faster and nine tenths of a metre a second more). A swing that meets nothing leaves you unable to swing for four tenths of a second.
* **The smash:** a swing pressed at the very last moment, no more than a tenth of a second before the ball would have reached you, sends the ball away a fifth faster and more. Waiting for it is a bet with a life.
* **Whose ball:** a ball wears the colour of whoever hit it last and cannot hurt them. Hitting your own ball turns it but adds no speed.
* **It winds up:** a ball starts at 6 metres a second and can reach 44. A rally between two players who do not miss is the round's spectacle: the speed is the scoreboard, shown as one gauge everyone can see and heard in the pitch of every hit.
* **It cannot stall:** an unhit ball keeps flying. A round that runs out of time places whoever is left by the lives they took, then lives left, then hits, so hiding does not win. The slowest speed rises all round long (6 to 20 metres a second), a second ball comes at 10 seconds and a third at 28, each hanging over the middle for a moment before it is let go.
* **Gentle to start:** the first ball is slow, a struck seat is spared for two and a half seconds and gets a slow ball back, a ball takes no life in the first sixth of a second after a hit (it bounces off whoever stood right in front of the swing), and walking out of the ball's line is always allowed. The ball's line is drawn on the floor a fixed time ahead, and a ring under a threatened seat closes at the moment a swing would connect.
* **Controls:** move; the action swings; the ball goes where you steer.
* **Skill:** the timing as the ball gets faster; the smash; aim (bank shots, the player who is looking elsewhere, past one player at another); where to stand (close gives a rival less time, and you less too); keeping your own coloured ball in play as a shield and a weapon.
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** walking, the bell's way of telling events to bots, marks and sounds.
* **New:** a ball as a weapon, a swing with a timing window, lives.
* **From the research and the brief:** "easy to understand but hard to master, one that would look impressive to everyone if you've mastered its skill, but getting started with it shouldn't be punishing". The rule is Lethal League's, which our research does not cover, so the evidence is by analogy: the catalogue's best-loved game, Hot Rope Jump, is loved for a streak everyone watches climb ("everyone who was watching was going wild"), and the liked floors make rivals the only hazard and never leave a player helpless (tools/party-design-research.md, the ranking videos).
* **Soundtrack:** "Vanilla" from the electronic pack, on the diner's voice (all 32 are taken).

### 24\. Eight Ball — you are the ball (A)

* **What:** a pool table the size of a hall, six pockets, seen from the long side. Every player is one of its balls.
* **The shot is the action:** nobody walks. Turn where you steer, hold the action to draw back, let go to shoot yourself that way: seven to twenty-three metres a second by how long you held, full in nine tenths of a second. You roll, slow and stop like a ball and can shoot again once you have all but stopped.
* **Rule:** roll into a pocket and you are potted: a life gone (three; two when more than four play), back on a spot, and nothing can pot you for two seconds. No lives left and you are out; the last ball on the table wins.
* **It is pool:** you come off the cushions, and what you hit takes your speed: hit a rival full on and you stop dead where they stood while they go where you were going. The table's own six balls are there to be sent at people and through people. Whoever sent you into the pocket, straight, off a cushion or off another ball, is credited.
* **The break:** the round opens with the table's balls racked and the white driven through them.
* **You can be broken:** a shot being drawn is lost if you are knocked hard.
* **It cannot stall:** the pockets grow all round long, from a metre and a quarter to over three metres across their half.
* **Gentle to start:** nobody can be potted in the first three and a half seconds; a potted ball comes back protected; your aim is drawn as a line from your ball to what it will meet and where that will go, as in every pool game; point and tap is already a shot.
* **Controls:** steer to aim; hold the action and let go to shoot.
* **Skill:** aim; how hard (too hard toward a pocket and you follow them in); banks off the cushions; combinations through other balls; where you stop; when not to be in line with a pocket.
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** the freezer's sliding bodies and their bounce, the court's lives.
* **New:** a body that is shot and not walked, cushions, pockets, a table's own balls.
* **Why this one:** a rule everyone already knows needs no explaining ("familiar metaphors do the teaching that new controls cannot"); depth comes from interactions between simple things, never from new inputs; rivals are the only thing that pots you, or you do it to yourself; every cause can be seen, which the bell's first rule failed; and one long bank shot that pots someone is a thing the whole room sees (tools/party-design-research.md).
* **Soundtrack:** "Street Corners" from the jazz pack, on the diner's voice (all 32 are taken).

### 25\. The Alley — you are the pins (A)

* **What:** a bowling lane seen from its near end, and every player is one of the ten pins on the deck; the lane's own pins fill up the rack. Giant balls come down the lane at you.
* **The ball:** each is set down at the far end, waits a moment, and is bowled at a pin: where the pins stand thickest on one ball, at anyone on the next. You watch it come the whole way.
* **Rule:** a pin the ball reaches is knocked down: it flies, a life gone (three), it lies a moment and is set back up on a free spot, where nothing can knock it down for two seconds. A pin that flies knocks down the pins it meets. No lives left and you are out; the last pin standing wins.
* **The action is a jump:** a ball passes under a pin that is in the air.
* **Send it to your friends:** steer left or right while the ball is under you and you kick it off that way, a little faster. It is your ball from then on: whoever it knocks down is your doing. The rails send it back across the lane.
* **It cannot stall:** the balls come bigger (a metre and a quarter to almost two and a half metres in radius), faster (nine to sixteen metres a second) and sooner (every four seconds at first, under a second apart by the middle of the round, so two or three roll at once), and from the sixth they curve.
* **Gentle to start:** the first balls are slow and straight and walking out of the way is enough; a pin set back up is protected.
* **Controls:** walk; the action jumps; steer in the air to kick.
* **Skill:** reading the ball's line and its curve; the jump's timing; the kick and where it sends the ball, off a rail if need be; where not to stand (behind a friend who is about to fly).
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** the carousel's jump, eight ball's lives and spots, the court's owned ball.
* **New:** a hazard that is aimed at one player and can be passed on to another; bodies that knock each other down in chains.
* **Why this one:** the developer's own idea: "you're a bowling pin and feel all the stress of this giant bowling ball coming your way, seeing your friend get knocked down", and "you win by redirecting them to your friends or jumping over them, free choice". A rule everyone knows; one shared moment that everyone watches arrive; three levels of play on one button (walk away, jump, jump and kick).
* **Soundtrack:** "The Right One" from the funk pack, on the diner's voice (all 32 are taken).

### 26\. The Conga — steal the party (A)

* **What:** a dance floor with thirty-two party guests on it, real people dancing. Every player leads a conga line.
* **Collect:** walk into a guest who dances alone and they join the tail of your line, in your colour, and follow the one ahead.
* **Rob:** dash through a rival's line and it is cut there: the guest you went through and everyone behind them run over and join the tail of yours. The front of a line holds on and cannot be cut (two fifths of it; three fifths in the last seconds), so the best cut is just behind that; after a cut both lines are safe for four seconds.
* **Rule:** nobody is ever out. When the time is up the longest line wins; between equal lines, the one that led more guests for longer.
* **Keep dancing:** a line whose leader dawdles loses its last guest, and another, and another: they stroll off to dance alone somewhere else. A conga has to keep moving, so the lines sweep the whole floor.
* **The one ahead is the one to rob:** a long line makes its leader slower and cannot be hidden.
* **Gentle to start:** nobody can be robbed in the first three seconds; after a cut both lines are safe for a moment; there is always a line to cut, so a seat with nothing is never out of it.
* **It cannot stall:** guests come in three waves, everyone walks faster as the round goes on, and in the last twelve seconds lines are safe for only half as long, though only their back third comes loose.
* **Controls:** walk; the action is the dash, as on the first floors.
* **Skill:** where to cut (the head, not the tail); the dash's line across a moving chain; keeping your own line coiled, along a wall, away from whoever is hunting it; when to take the lead and when to let someone else carry it until the end.
* **Exit:** the time runs out, and the floor goes.
* **Reuse:** the first floors' walk, dash and shove; the street's crowd as the guests.
* **New:** a crowd of people that belongs to whoever leads it; a score that is a thing on the floor and can be taken.
* **Why this one:** walk and one action, one shared crowd everyone fights over directly, a rule seen in a second (tools/party-design-research.md: contact is welcome when it is the contest; nobody sits out); the jam's theme is PARTY and this is the party.
* **Soundtrack:** "Please Stay" from the funk pack, on the diner's voice (all 32 are taken).

### 27\. Rock Paper Scissors — played as tag (A)

* **What:** a ring, and every player carries a sign over their head: rock, paper or scissors.
* **Rule:** when two players touch, the sign that beats the other wins: rock beats scissors, scissors beat paper, paper beats rock. The loser is knocked away, a life gone (five), and cannot be touched for three seconds; and whoever beat you cannot beat you again for five. The same sign is a bump. No lives left and you are out; the last one standing wins.
* **The action throws the next sign:** rock to paper to scissors to rock, always the sign that beats the one you had. Then the hand rests for a moment before it can throw again.
* **So:** run from the sign that beats you, hunt the sign you beat, and when you meet your own sign, throw at the right moment: as you touch, and they are beaten before they can answer; too early, and they answer with a throw of their own. When two of the same sign touch while both hands rest, the one who threw last has caught the other.
* **It cannot stall:** the ring closes in all round long, and a hunter close to its prey walks a little faster.
* **Gentle to start:** nobody can be beaten in the first two and a half seconds; a beaten player comes back protected; running away is always a move.
* **Controls:** walk; the action throws.
* **Skill:** the throw's timing; baiting a throw out of a rival and punishing the resting hand; reading three rivals at once; using the ring's edge.
* **Exit:** the last one standing, and the floor goes.
* **Reuse:** the first floors' walk, the court's lives.
* **New:** a relation between every two players that either of them can change with one press.
* **Why this one:** the rule is known to everyone on earth, so there is nothing to explain; depth is in timing and in reading people, not in new inputs; every beating has a cause both players saw (tools/party-design-research.md).
* **Soundtrack:** "Latest Kicks" from the corporate pack, on the diner's voice (all 32 are taken).

### 9\. The Street — finale (A)

* **What:** everyone lands on the street outside. Podium made of whatever is lying around. Top 3 would fall from shaft into their correct podiums in a cool way with losers falling in front of them in ragdolled fashion.
* **Rule:** none. Winner on top, confetti, taunts work.
* **Exit:** a lift takes everyone back to the roof.
* **Reuse:** the street light we already have.
* **New:** podium, results screen.
* **Soundtrack:** a short brass win fanfare, then the rooftop track returns, clear instead of muffled.
* **Sounds (6):** podium landing thud · losers' ragdoll pile-up thuds · confetti cannon · crowd cheer · car alarm set off by the landing · lift arriving "ding" and doors.

## Look

* **Setting:** one building at night, each storey a different room. Lit by lamps, not daylight: this is where our lighting carries the look.
* **Tone:** bright, saturated party colours against a dark building. Player colours are the brightest things on screen.
* **Assets:** Synty packs we own first. Tell me what is missing before anything gets made by hand. Jam rule to keep in mind: **AI-generated art, audio, video or images costs points**, so no generated textures, sounds or music.

## UI style

Proposal: **lift panel meets party poster.** Big, flat, loud, almost no words.

* **Type:** Anton, on our scale only (18 / 24 / 32 / 44 / 64).
* **Floor indicator:** a lift display in a top corner showing the storey number, ticking down as you fall.
* **Timer:** a bar that shrinks, in the floor's accent colour. No digits unless the last five seconds.
* **Players:** a row of badges (colour, shape, score). A badge shakes when its player is hit and greys when they have placed this floor.
* **Between floors:** during the fall the badges reorder into the current standings. No separate scoreboard screen.
* **Floor intro:** the storey's name slams in for a second ("THE POOL") and goes. No instructions; the floor has to explain itself in its first three seconds.
* **No hint or tutorial text anywhere.** If a floor needs a label to be understood, the floor changes.
* **Menus:** main menu on the rooftop itself (the camera is already there). Settings reuse the Base Defense pages, reskinned.
* **Loading screen:** same approach as Base Defense, in this game's style.

## Sound

* **The restriction:** every floor gets **exactly six sounds of its own** to start with (listed under each floor) and one soundtrack. If a floor seems to need a seventh, first try pitching, layering or looping one of its six. Loops count as one sound.
* **Music:** one track per floor that fits the room (see each floor's **Soundtrack**). If we can get stems, add layers as the timer runs down; if not, raise tempo or filter instead. The fall cuts the music to a whoosh and the next track lands with the players.
* **Shared sounds (used on every floor, outside the six):**
  * **Players:** shove · hit · land · taunt · placed-out ("aww" sting).
  * **The fall:** floor crack · wind · bodies thudding · crowd "ooooh".
  * **UI:** lift "ding" per floor · tick for the last five seconds · score blips during the fall · floor-name slam.
* **Source:** must not be AI-generated (jam rule). Options: free libraries with a licence that allows commercial use, or recorded ourselves. Base Defense's sounds were generated, so they cannot be reused here.

## Multiplayer

* Target: online, 2–8 players, one host.
* **Unknown:** how well our networking holds up with eight players and physics. Decide in the first two days.
* **Fallback:** the same game on one machine with bots (and shared keyboard or pads if input allows). The shared camera means this needs no split screen.

## Build order (11 days)

1. Characters moving on the stage, shared camera framing them, two players plus bots.
2. The fall between two empty floors. This is the game's signature; it has to feel great.
3. The Freezer, with scoring and the badge row.
4. Rooftop lobby and the Street finale. At this point it is a complete, small game.
5. The Pool.
6. Networking decision made by here at the latest.
7. Lights Out, then other B floors in order of how well they are going.
8. Last two days: music, sounds, polish, no new floors.

## Open questions for you

1. **Submission:** the jam requires entries on the s\&box platform. This runs on our own runtime. How do we submit?
2. **Online or local first?** Changes what gets built in step 1.
3. **Match length:** 5 floors (\~6 minutes) or longer?
4. **Characters:** which Synty characters, and do they keep their ragdolls from the Synty project?
5. **Music:** do you have a source in mind that is safe under the no-AI rule?
6. **Title:** "Going Down" is a placeholder.

