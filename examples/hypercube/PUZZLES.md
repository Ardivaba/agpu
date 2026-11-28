# Hypercube: the puzzles

The user's note after playing: *"each room should have a proper puzzle I need to survive. Right now I can just walk
through them."* This is the design. Every room becomes one survival puzzle. The puzzle **is** the room's GPU showcase:
the thing the room simulates is the thing that kills you, and the thing you solve it with. You don't flip a switch.

| # | Room | Puzzle in one line | The simulation it is made of | First-timer | Deaths to learn |
|---|---|---|---|---|---|
| 1 | The Cell | **Feed it.** Punch holes under the balls until the floor has eaten five, before the walls close in | the soft-wall membrane, `Well()`, the balls, Danger | ~1 min | 0-1 |
| 2 | The Flood | **Air.** The room fills to the ceiling. Float up with it and punch the valve high on the far wall before the last of the air goes | the shallow-water grid, buoyancy, `Breath` | 1.5 min | 1 |
| 3 | The Swarm | **Don't move while they watch.** Cross the room in the dark, freeze when their lights fall into step, then hold still by the hatch until they light it | boids + Kuramoto fireflies, `Agitation`, the smother | 2 min | 1-2 |
| 4 | The Rewind | **The door was open a moment ago.** A thrown crate slams the exit shut; rewind the room (not yourself) to before it, then run the arm's sweep | the 10 s history ring, the arm, the vents | 2 min | 2 |
| 5 | The Shatter | **Dig out the door.** The exit is bricked over. Blast it open from far enough back that the wall you bring down doesn't bring you down | 16k bricks, support rules, the crush Peril | 2-3 min | 1-2 |
| 6 | The Infinite | **Read the door.** A chasm cuts the exit off. The standing door drops you out of its twin above the room, and the twin drifts. Step through when the view shows the far ledge below | the portals (`Warp`), the views through them | 2 min | 2 |
| 7 | The Fractal | **Read the fold.** The sponge's bridges open and close as it morphs. Wait on the solid rings, cross when the cracks dim | `Field()`, the morph clock, `Solid` | 2-3 min | 2-3 |
| 8 | The Instrument | **Play it back.** June hums three phrases on the room's notes. Strike the walls in order. Wrong notes grow the coral, and the coral burns | the strike ring, the Gray-Scott skin, the sampler | 2-3 min | 2-3 |
| 9 | The Singularity | **Hit it, then hide.** Punch the horizon through the gap in the disk; each hit makes it surge. Shelter behind a slab or be pulled in. Three hits unfold it | `WellAt` (pull, debris, lens), the six slabs | 3 min | 2-4 |

Difficulty climbs in three steps:
- **Rooms 1-3** teach one rule each: feed, breathe, freeze.
- **Rooms 4-6** combine a hazard with a tool: the rewind, the blast, the portal.
- **Rooms 7-9** need timing and reading the room under pressure.

A first-timer takes about 18-22 minutes for the nine rooms, including June and the deaths.

---

## 0. The shared rules (the framework, `Room.gs` / `RoomShow.gs` / `Visitor.gs`: the lead builds these first)

**Locked hatch.** Every room has a puzzle (`Room.Puzzle`, on for all nine).
- **Locked.** The **next** hatch stays shut until the show calls `Solve()`. The way back stays open, so you can always
  retreat.
- **Signs of the lock.** A locked next hatch shows red lights. Its sign reads `> 0N` with a red bar across the name.
  Walking into it rattles (`Sfx.Locked`, at most every 2 s).
- **On the solve:**
  - `Sfx.Solved`: a deep lock release under a chime.
  - The lights go green, the floor chevrons start flowing, and the door slides open.
  - `Room.Solved` stays true. Once solved, the room stays solved (deaths after that don't relock it).
- **Debug cheats stay:**
  - N (the guide) calls `room.ForceSolve()` and walks on.
  - F1-F9 teleport.
  - K kills.

**Death and reset.**
- **Killing.** Every puzzle kills with `v.Kill( impulse )`, through the base helper `KillVisitor( v, impulse, cause )`.
  The helper counts `Deaths` and `DeathsHere`, stamps `DiedAt`, and stores `DeathCause` (an int the narrator reads).
- **Respawn.** `DeadTime` is **2.9 s** (the death is a beat: drained, dark, near-silent beds, then a 0.6 s fade-in; 3.5 s in all). He comes back at the room's
  arrival spot (`Visitor.GoTo`, already there).
- **Reset.** The base calls `protected virtual void OnReset()` on the show when the visitor revives into this room
  (`v.RespawnedAt` changes while `v.InRoom == Room.Number`). The show puts its puzzle back to its start.
  - Progress that the player *earned by learning* may be kept where the room says so (noted per room).
  - The physical state (water, bricks, coral) always resets.

**Fair danger.**
- **Peril.** Every lethal thing raises `Peril` at least **1 s** before it kills (the near-miss detector needs this).
- **Tells.** Every lethal thing has a visual and a sound tell, listed per room.
- **Hint ladder.** After the 1st death in a room June reacts dryly. After the 2nd she hints. After the 4th she gives
  the answer away.
- **Feel.** The player should feel each death was theirs.

**New on RoomShow** (signatures; the lead adds them, room agents use them):
```csharp
[State] public bool Solved;              // mirrored from Room; Solve() sets it
[State] public float SolvedAt = -100;
[State] public int Deaths, DeathsHere;   // in this room: ever, and since he last entered (the hint ladder reads DeathsHere)
[State] public int DeathCause;           // the room's own code for what killed him last (per room, below)
[State] public float Progress;           // 0..1 how far through the puzzle (the narrator and a future HUD read it)
protected void Solve();                  // unlocks the next hatch (Room.SetSolved), Sfx.Solved, raises EvSolved
protected void KillVisitor( Visitor v, Vector3 impulse, int cause );
protected virtual void OnReset() { }     // the visitor revived in this room: put the puzzle back
public const int EvSolved = 7;           // EvD is taken over for the solve in every room (see "Events" below)
```

**Events.** EvA-EvC keep their meanings (ROOMS.md). **EvD becomes "solved" in every room**:
- **Rewind:** its old EvD ("the tape ran out") moves to a field, `TapeOuts`.
- **Cell:** its old EvD ("the floor ate a ball") is now this puzzle's progress, counted in `Eaten`.

The narrator watches `Deaths`, `DeathsHere`, `DeathCause` and `EvD`.

**A floor with a gap** (rooms 6, 7):
- **The property.** `Room.FloorGap` (Vector4: local xmin, xmax, ymin, ymax; zero = none) generalises `Pit`.
- **What it does:**
  - `Push` skips the floor inside it.
  - `Panels` discards the floor there.
  - `Contains` claims the column 1500 in below it.
  - `Visitor` dies (`Kill( Vector3.Zero )`) once his feet are 300 in under the floor anywhere (not only in a Pit room).
- **Room 7** keeps `Pit` (the whole floor).

**Verify headless.** Every room gets two scripts in `tools/playthrough-rooms.mjs`: `n` (solve it) and `n.die` (die
once, then solve). `--rooms n --no-video` must show:
- (die) a `death_sting`, then June's room-specific death line;
- (solve) June's solve line, then `hatch_open` at the next door, and **no** `hatch_open` there before it.

The beat log already lists both (SFX in `*_events.txt`, June in `*_beats.txt`). A new `--check` flag fails the run if
any room's next hatch opened before its solve line, or if a solve script died.

**New SFX** (global): `Solved` (lock release + chime), `Locked` (a shut hatch rattles), `PerilTell` (a low riser under
any lethal tell, for rooms without their own).

---

## 1. The Cell: **Feed it**
*Rule taught: the room is alive, and it's hungry. Difficulty 1.*

**Setup.**
- The 16 balls lie in their cluster.
- Danger starts at 0.2 and **rises on its own**: 1.0 after 70 s with nobody feeding it. A bang (RMB) adds 0.25.
- The next hatch is locked. Its sign reads `> 02 THE FLOOD` with a red bar, and in the floor in front of it a stencil
  reads `FEED 0/5`.

**The puzzle.**
- **The mouth** (Room.Mouth, drawn by Room.MouthLight): one glowing, breathing ring of light (radius 30 in) with a dark
  iris on the soft surface, clearly the target. It starts on the floor a third of the way in, ahead right of the
  door (0, -115: clear of the floor's serial stencil and its hatch). After each feed it gulps shut and reopens 1.4 s later somewhere harder (Room.MouthSpot): the floor
  at (70, 100) and (120, -10), then low on the walls, on the floor seam: the +Y wall at x 100, the +X wall at y 110.
- **Shots.** Punching a ball (LMB: the first ball within its radius + 9 in of his look ray, at any distance) launches
  it along his look at 520 in/s, lofted 150 in/s: looking down at it, it skims and rolls; looking up, it flies.
  Punching the floor or a wall elsewhere still dents it (the drum bounces nearby balls: a secondary tool). RMB bangs.
- **Fed.** His shot (the ball he last punched, for 2.5 s) that touches the mouth's disc (within 24 in of the surface,
  its centre within 30 - 0.3 r of the middle; balls knocked about by a bite or a dent never count) is
  swallowed: one per opening, a big gulp at the mouth, the walls exhale 20 in. It comes back in from the ceiling
  **on the lane**: halfway along the line from the arrival spot to the next mouth, so the room hands him his next shot
  and the supply never runs out. Floor holes no longer eat.
- **Near misses** (the narrator's "almost"): a launched ball that passes within 75 in of the mouth's middle and doesn't
  go in counts in Room.Shots.y, and the Cell raises EvC for each. His first launch is the Cell's Moment().
- Each eaten ball takes 0.15 off Danger. The stencil counts up: `FEED 3/5`.
- **Teaching.** At 12 s the room flicks a ball from its pile into its own mouth (free; Cell.DemoAt: the narrator plays
  C-FEED-INTRO over it). Hint tier 0: the mouth flares. Tier 2: a dashed line of light on the floor from the nearest
  resting ball to the mouth.
- **Five eaten → `Solve()`.** The walls exhale, Danger falls to 0, and the hatch opens.

**The danger.**
- At Danger 0.85 the walls start to **breathe in hard towards him**: `Throb` amplitude ×6, the heartbeat doubles, the
  veins go red, and a red vignette pulses.
- At **1.0 the room bites**: for 0.6 s the four walls swell 150 in at his height.
- If his centre is pushed more than 40 in by two opposite walls at once, he is crushed:
  `KillVisitor( v, Vector3.Up * 300 * Mass, CauseCrush )`. The body pops up out of the squeeze, a ragdoll on the
  membrane.
- Danger then drops to 0.5 (the room is sated for now: its mouth shuts for 5 s). After a death it resets to 0.2. The `Eaten` count is **kept**:
  he learned how to feed it, so a death only costs time.

**Telegraph.**
- The heartbeat speeds up with Danger.
- The walls visibly lean in from 0.85.
- `Peril` = smoothstep(0.7, 1, Danger).
- June warns at the first 0.85.

**Why it's the showcase.** It's the Cube's soft room as a game of shots: a ball punched across a living drumskin, skimming
and bouncing off membrane walls that breathe at you, into a mouth on that same skin. The dents (`Well()`) stay a
secondary tool: a hole beside a ball bounces it on.

**June.**
- `C-FEED-INTRO`: "It's hungry. I'd feed it, if I were you. Use the floor."
- `C-FEED-1`, the first eaten ball: "Oh. It liked that."
- `C-FEED-NEAR`, Danger 0.85, once: "The walls are... closer than they were."
- `C-DIE-1`, the first crush: "Squashed. Noted. Again."
- `C-HINT-1`, second death: "Holes next to them, not on top. Let them roll in."
- `C-HINT-2`, fourth death: "Punch the floor *beside* a ball. It slides in. It goes down. Do that five times."
- `C-SOLVED`: "Fed. Door's open. Don't tell anyone I helped."

**Build.**
- **Files:** `Rooms/Cell.gs` (feed count, Danger drive, bite, eaten-ball parking and re-drop, stencil), `Room.gs`
  (Throb gain from the show via `SetThrob( gain )`; the stencil `FEED n/5` through a `SetFloorText` message, or the
  Cell draws it in a screen pass).
- **The eaten balls** are scene bodies, parked by the Cell's own `OnPhysicsStep` (the members list is in Room). Move
  the eat logic into `Room.OnPhysicsStep`, where the bodies are already in hand: it sets `Eaten++`, and Cell reads it.
- **State:** fields only. `Eaten`, `BiteAt`, `Throb gain`. No sg_state.
- **SFX:** `FloorGulp` (have), `WallGroan` (batch 2), `HeartbeatFast` (batch 2), `Crush` (new: a wet membrane slap).
- **Verify:**
  - Solve: from the arrival pose, aim 23° right and 15° down, then LMB three times 0.25 s apart, then one step and
    LMB 4×, which is enough to eat 5.
  - Die: RMB 4× and stand still. The bite kills him at about 25 s.

---

## 2. The Flood: **Air**
*Rule taught: the room will kill you slowly; use what it gives you. Difficulty 2.*

**Setup.**
- The torrent starts 2 s after he enters, as now, but **doesn't stop at chest height**. The fill depth becomes
  `FillDepth` = 335 in, leaving 49 in of air under the ceiling, reached in about 75 s.
- The pour slows as it rises (½ the rate above 150 in), so he has time to think.
- High on the +X wall, above the exit hatch, there's a **valve plate** at floor + 250 in, a 40 in glowing wheel
  stencilled `RELEASE`.
- The exit hatch is locked.

**The puzzle.**
- He can only reach the valve when the water has lifted him up there: from about 50 s in, **floating**.
- Once afloat at its height, LMB on it from within 60 in → `Solve()`:
  - the floor hatch opens fully (`OpenHatch( 4, 1 )`), the drain roars, and the water level falls;
  - the exit unlocks;
  - he sinks with the water and walks out as it drains.

**The danger.**
- **The air runs out.** At the full level his eyes are under water when he is under the valve's beam: the ceiling
  holds him in at eye level, so in the last 20 in of air he can't breathe.
  - `Breath` fills (14 s) and he drowns: `KillVisitor( v, Vector3.Up * 20 * Mass, CauseDrown )`, limp, floating.
- **The torrent pushes down.** Under the ceiling hatch the falling column drives anything beneath it under (it does
  already). Swimming into it costs breath fast.
- **The fill keeps going until he releases it.** If he dawdles at the top too long the gap closes: about 95 s from
  entry it is gone.

**Telegraph.**
- The air gap is visible: the surface climbs the walls' etched seams.
- The underwater view darkens and muffles as Breath rises.
- A breath meter: the screen edge closes in blue from Breath 0.4.
- The valve pulses in time with the pour.
- `Peril` = Breath, from 0.3.

**Reset.** On a death the water is reset (`fwReset`, an empty room in one tick) and the pour starts again 2 s later.
Nothing is kept.

**June.**
- `F-RISE`, at 120 in of water: "It's not stopping this time."
- `F-VALVE`, when he first floats within 150 in of the valve: "There's a release. Up there. Of course it's up there."
- `F-DIE-1`: "Drowned. I'll put that in the report as 'damp'."
- `F-HINT-1`: "You can't climb to it. Let the water lift you."
- `F-HINT-2`: "Float up beside the release and punch it. Stay out from under the torrent."
- `F-SOLVED`: "Draining. Breathe. You're allowed to breathe."

**Build.**
- **Files:** `Rooms/Flood.gs`:
  - fill target and slowing;
  - the valve: a traced plate or a decal in the screen pass;
  - the punch test: a ray from his eye to the plate's disc, at most 60 in;
  - Solve, drain;
  - Peril from Breath.

  Also `flood_water.glsl`: depth headroom to 335 in. Check that the grid's depth range and the render handle full
  height. The surface pass marches up to `FW_H_MAXS` already.
- **Visitor:** none. Breath, Swimming and Kill exist. Make sure Push holds him under the ceiling: the head sphere
  against face 5 does.
- **State:** fields, plus the existing sg_state block (FW_BASE). No new words.
- **SFX:** `Valve` (new: a heavy wheel turning, then a clunk), `Drain` (batch 2), `Bubbles` (batch 2), `Surface`
  (batch 2).
- **Verify:**
  - Solve: from the arrival pose, walk to x +100 under the valve and look up 45°. From 55 s, hold Space (float)
    0.5 s every 2 s, then LMB 4× at 70-78 s.
  - Die: stand in the corner (-150, -150), never punch, and drown at about 95 s.

---

## 3. The Swarm: **Don't move while they watch**
*Rule taught: read the room before you act. Difficulty 3.*

**Setup.**
- The moths wheel as now, in **three moods**, in a cycle that starts at once:
  - **Asleep**, 7 s: lights drift out of phase and the room is dim.
  - **Stirring**, 1.5 s: the lights pull into step, the wing bed swells to a choir, and the moths turn their heads
    (their streaks align towards him).
  - **Watching**, 4 s: all the lights flash together at 2 Hz, and they hang facing him.
- The exit hatch (+Y) is locked behind a dark glass plate in the hatch frame.

**The puzzle.**
1. **Cross the room to the exit** (about 250 in) during the Asleep phases. Walking is fine then.
2. **Freeze when they're Watching.** Moving faster than 15 in/s while they watch adds `Agitation` +1.2/s. Running
   or punching adds it whatever the mood.
3. **At the hatch, stand still for a whole Watching phase.** They settle round him in rings (EvB, the name beat). Their
   light gathers onto the hatch's glass plate, which fills like a meter over the 4 s.
4. **Filled → `Solve()`.** The plate shatters into moths, and the hatch opens.

**The danger.**
- The existing smother: Agitation above 0.5 and Peril above 0.97 for 1.6 s gives
  `KillVisitor( v, (towards the densest cloud) * 150 * Mass + Up * 200 * Mass, CauseSwarm )`. The body is lifted and
  dragged into them.
- Moving during Watching gets him to the smother in about 2 s of motion. A step or two is survivable, which is fair.

**Telegraph.**
- The Stirring phase **is** the warning: 1.5 s of lights falling into step and a rising choir.
- `Peril` follows Agitation × density.
- June's first-time line comes at the first Stirring.

**Reset.** The mood cycle restarts Asleep. The plate's fill resets to 0. Agitation goes to 0.

**June.**
- `S-WATCH`, the first Stirring: "They're looking. Be furniture."
- `S-DIE-1`: "You moved. They saw. That's the whole rule."
- `S-HINT-1`: "Walk when they're dark. Freeze when they blink together."
- `S-HINT-2`: "Get to the door in the dark. Then stand there. Let them come to you."
- `S-PLATE`, the plate half full: "...They're opening it for you. Don't spoil it."
- `S-SOLVED`: "You were very still. I noticed. They noticed."

**Build.**
- **Files:** `Rooms/Swarm.gs`:
  - mood cycle;
  - Agitation rule per mood;
  - the plate (a screen-pass decal over the hatch, or a glass part of the shell's hatch: the shell's `ShowHatch`
    stays 0 until solved);
  - Solve;
  - reset.

  `sw_*.glsl`: the mood as a uniform word in the swarm block (existing header words: add `SW_H_MOOD` in the block's
  header slack). Sync coupling K up when Stirring/Watching, heads-towards-visitor steering weight.
- **State:** fields, plus 1 header word in the swarm block (no new range).
- **SFX:** `WingsChoir` (new: the wing bed with a rising formant, `Seg2D`), `GlassShatter` (new).
- **Verify:**
  - Solve: script the crossing with a measured cycle (the mood starts at wake, so it's deterministic). Walk 3 s in
    each Asleep phase, stand through each Watching phase, then stand 5 s at the hatch.
  - Die: walk straight across, ignoring the moods.

---

## 4. The Rewind: **The door was open a moment ago**
*Rule taught: you rewind the room, not yourself. Difficulty 4.*

**Setup.**
- The arm's two blades are lengthened to **175 in**, so there's no safe edge any more. The hub (under 10 in) is
  still safe.
- The exit hatch (-X) runs on a **15 s cycle**:
  - it slides **open** at the start of each cycle;
  - 3 s later a floor vent in front of it throws a heavy crate against it;
  - the crate's impact **slams it shut** (a recorded impact, flash and sound).
- **The hatch's openness is recorded in the tape**, one word per tick, so rewinding the room rewinds the hatch too.

**The puzzle.**
- He can't reach the exit in the 3 s it's open: it's about 300 in through the sweep, and he arrives later.
- So: get near the exit, **hold R** (the tape runs back: arm, crate, impacts and the hatch) until the hatch shows open
  again, **let go**, and step through before the crate comes round again.
- He keeps his place while the room runs backwards.
- **Walking through the open exit = `Solve()`.** The cycle stops and the hatch stays open.
- The tape holds only 10 s: if the last open moment is more than 10 s back, it's gone. Wait for the next cycle (the
  arm still hunts him), and rewind sooner.

**The danger.**
- **The arm**, existing:
  - it kills when it sweeps through his feet;
  - `KillVisitor( v, (blade tangent) * blade speed * Mass + Up * 150 * Mass, CauseArm )`: the ragdoll is swept and
    thrown;
  - it's survivable by **rewinding it as it comes** (EvC) or by jumping it.
- The crate, flying: if it hits him on its way to the hatch, that's `CauseCrate`.

**Telegraph.**
- **The arm:** Peril by its ETA, as now, plus a whine that rises as it nears.
- **The crate:** the vent hisses for 1 s and glows before it fires.
- **The hatch:** its lights blink amber for the last second it's open.

**Reset.**
- The tape is cleared, the cycle restarts open, and the arm goes back to angle 0. The bodies are re-spawned at their
  start slots.
- He comes back at the -Y hatch, so the first run happens during the first cycle again. He learns the sweep.

**June.**
- `R-SHUT`, the first slam: "And it's shut. Bad timing. Yours, not mine."
- `R-DIE-1`: "Swept. You know you can push back on it. You've seen the button."
- `R-HINT-1`: "Hold R. Not you: the room. Watch the door."
- `R-HINT-2`: "Get by the door, run it back until it's open, let go, go."
- `R-TAPEGONE`, `TapeOuts`: "That moment's off the tape. Wait for the next one."
- `R-SOLVED`: "You undid a door. I've wanted to do that for... a while."

**Build.**
- **Files:** `Rooms/Rewind.gs`:
  - arm length;
  - the exit cycle and the crate vent;
  - recording the hatch's openness in the tape ring and playing it back while rewinding (the show drives the next hatch through `Room.SetHatch( Next, open )` every tick until solved);
  - Solve on crossing;
  - reset.

  `RewindCrew.gs` if the tape write is parallel.
- **State:** 600 words for the hatch tape. Use spare in Rewind's own block (745,000 words, check its slack), else
  claim **6,458,824..6,459,423** in the registry (free range; state.bytes already covers it).
- **SFX:** `VentHiss` (new), `CrateSlam` (new), `TapeRewind` (have the reversed impacts).
- **Verify:**
  - Solve: walk to (-130, -60) along the -Y edge (the arm reaches it, so timing matters). After the slam, hold R
    about 4 s, let go, and walk 1.2 s into the hatch.
  - Die: stand on the sweep and do nothing.

---

## 5. The Shatter: **Dig out the door**
*Rule taught: what you break falls on someone. Difficulty 5.*

**Setup.**
- The bricks now cover **the exit hatch too**: the -X wall is solid brick across the doorway, two deep.
- The hatch frame glows faintly through the bond's gaps. The shell's hatch lights are visible as amber dots, the only
  clue to where it is.
- The other three walls hide **false frames** (the shell's closed hatches, red).

**The puzzle.**
- Find the real door, the amber glow, and **blast it clear**.
- The doorway region (|across| < 48 in, z < 96 in from the floor) must have no standing bricks. The room checks its
  bitmask: `Solve()` when the door's brick cells are all down. Then the hatch slides open.
- The wall above the door then hangs in an arch, or doesn't, depending on how he blasted.

**The danger.**
- **Bricks on his head**, existing crush Peril → `KillVisitor( v, Vector3.Down * 200 * Mass, CauseBricks )`.
- Undermining a wall from close in brings 64 courses down on him. Blasts land on the face he aims at (up to 180 in),
  so **standing back is the skill**: blast from more than 120 in, then wait for the fall before walking in.
- A blast within 48 in of himself still kills (existing).
- **New: the room's own aftershocks.** Every 20 s the room shudders. Bricks with one support left drop. Any loose
  arch above the door can come down while he walks through, so cross quickly and after a shudder.

**Telegraph.**
- **A wall about to fall** trickles dust, and cracks (existing support rules → a `Crack` sfx at the bricks
  about to drop).
- **An aftershock** is preceded by a 1.5 s rumble and a camera tremor. June's first-time line comes at the first one.
- `Peril` from falling-brick speed and proximity (existing).

**Reset.** Every brick goes back into its wall (the existing sleep restore, triggered by `OnReset`). The door is bricked
again.

**June.**
- `SH-FIND`, at 15 s: "There's a door in here somewhere. It's under all that."
- `SH-DIE-1`: "The wall won. Walls usually do."
- `SH-HINT-1`: "Stand back further. It falls *towards* you."
- `SH-HINT-2`: "The amber one is the door. Blast its bottom from the middle of the room, then wait for the dust."
- `SH-SOLVED`: "There. Door. You can stop blowing things up. You don't have to stop. You can."

**Build.**
- **Files:** `Rooms/Shatter.gs`:
  - brick the doorway (the layout already knows the hatch: remove the hole it leaves);
  - the door-cell check against the standing bitmask;
  - Solve;
  - aftershocks (a timer that flags one-support bricks to drop);
  - reset.
- **State:** the bitmask is already in its block. A door-cell count fits in fields.
- **SFX:** `Crack` (new), `Rumble` (new), `Dust` (batch 2).
- **Verify:**
  - Solve: walk to the middle and aim at the bottom of the -X wall (yaw 0, pitch 12° down). Fire 5 blasts 4 s apart
    across the door width, wait 6 s, then walk out.
  - Die: walk to 40 in from the -X wall and blast it at eye height.

---

## 6. The Infinite: **Read the door**
*Rule taught: the room shows you where you'll land. Difficulty 6.*

**Setup.**
- A **chasm** cuts the room: a gap 170 in wide in the floor (`Room.FloorGap`, the band y ∈ [-10, 160], full width),
  between the entry side and the exit hatch (+Y wall). Below it is the void.
- The standing door stays where it is, on the entry side.
- Its **twin**, the portal you fall out of, now **drifts slowly along the ceiling** across the room: y from -150
  (over the entry side) to +175 (over the far ledge) and back, a 14 s sine.
- **The door shows it.** Through the door you see the room from the twin's place, looking down, so the view shows
  exactly what's below you if you step through now.
- The exit is locked until he stands on the far ledge.

**The puzzle.**
- Watch the view in the door. When it shows the **far ledge** below (the exit hatch's glow in view), step through.
- He drops out of the twin, turned round, 250 in up, and lands on the ledge.
- **Landing on the far ledge → `Solve()`.** The exit opens.
- Step through when the twin is over the chasm and he falls into the void.
- The corridor and the window keep their beats, as the story wants (I-SELF, the endless corridor), but they aren't
  needed to get across.

**The danger.**
- **The void:** 300 in below the floor, `Kill( Vector3.Zero )` (the Visitor rule from §0). He falls with the speed
  the portal fall gave him, a long drop into fog.
- **Walking into the chasm** from the entry side also kills. It's fair: the edge glows, and it is the obvious wrong
  answer.

**Telegraph.**
- The view through the door is the telegraph, and it's honest.
- A thin line of light on the ceiling marks the twin's track.
- `Peril` while he falls in the void.

**Reset.** The twin goes back to its start of the sine (over the entry side). He respawns on the entry side.

**June.**
- `I-GAP`, the first time near the chasm edge: "That's further than it looks. Don't."
- `I-DIE-1`: "You went through the door without looking through it. Most people do."
- `I-HINT-1`: "Look *into* the door. It shows you where you'll come out."
- `I-HINT-2`: "Wait until the door shows the far side. Then step."
- `I-SOLVED`: "Bigger on the inside. You're getting the hang of this place."

**Build.**
- **Files:**
  - `Rooms/Infinite.gs`: the twin's drift, so Warp's map is a function of time; view 3/4 follows it; the landing
    test; Solve; reset.
  - `InfiniteBlock.gs`: draws the twin frame on the ceiling at the drifted place.
  - make-scene: `floorGap: [-200, 200, -10, 160]` for room 6.
  - The lead: `Room.FloorGap`, §0.
- **State:** fields only.
- **SFX:** `PortalWhoosh` (new), `VoidWind` (new bed under the chasm).
- **Verify:**
  - Solve: walk to the door (-32, -40) facing +Y and wait for the measured phase (deterministic from wake). Then W
    1 s and land.
  - Die: walk straight into the chasm.

---

## 7. The Fractal: **Read the fold**
*Rule taught: the ground is a function of time. Difficulty 7.*

**Setup.**
- The sponge's morph clock speeds up (×3) and its twist is made **piecewise**: it holds still for 4 s, then turns for
  2 s, in a loop. So the bridges of stone between the entry pier, the central ring round the core and the exit pier
  **open and close in a readable rhythm**.
- Three **islands** never open: rings of stone at fixed radii (the sponge's level-0 solid at those places, pinned).
- The exit hatch is locked until he stands on the exit pier.

**The puzzle.**
- Cross from the entry pier to the exit pier (about 330 in, with the central pit in the way) by hopping between the
  safe islands **during the holds**. While it turns, stand still on an island.
- The path: entry pier → island A → island B (under the core: the story's "stand under the core") → island C → exit
  pier.
- **Reaching the exit pier → `Solve()`.**

**The danger.**
- **The void**, existing: a fall through a hole that opens under him gives Peril, then `Kill( Vector3.Zero )` after
  more than 40 in below for 2.2 s, or more than 520 in. His ragdoll falls into the shaft.
- The core still breathes overhead, a set piece with no danger.

**Telegraph.**
- **Before a turn:** 1 s before each turn the **edges that are about to open glow** (a crack-light along the field's
  thin parts: `Field()` near zero along its gradient), and a low hum rises.
- **Safe ground:** the islands' tops carry a faint etched ring, so they read as safe.
- `Peril` while falling.

**Reset.** The morph clock goes back to the start of a hold. He respawns on the entry pier. The balls rain back
(existing).

**June.**
- `FR-MOVE`, the first turn: "It's rearranging. You're standing on the part that's rearranging."
- `FR-DIE-1`: "The floor moved. You didn't. Wrong way round."
- `FR-HINT-1`: "Watch for the glow. Glow means it's about to open."
- `FR-HINT-2`: "Wait on the rings. Move when it stops moving."
- `FR-SOLVED`: "Across. On a thing that wasn't there a second ago. Show-off."

**Build.**
- **Files:** `Rooms/Fractal.gs`:
  - the piecewise morph clock;
  - pinned islands, as a `max()` in Field with three ring SDFs: they stay solid;
  - the crack-light (draw);
  - Solve on the exit pier;
  - reset.
- **State:** fields only.
- **SFX:** `FoldHum` (new riser), `StoneGrind` (new, while turning).
- **Verify:**
  - Solve: hop islands at the measured holds (deterministic from wake).
  - Die: walk straight in at once.

---

## 8. The Instrument: **Play it back**
*Rule taught: listen. Difficulty 8.*

**Setup.**
- June hums a phrase on the room's own notes. **Recorded hums are not needed**: the room plays the phrase on its own
  sampler with her "hum" timbre (a soft vocal pad sample at each pitch), and **lights each note's place on the wall
  as it sounds** (a strike ripple with no growth).
- Three rounds: **3 notes, 4 notes, 5 notes**. Each round's phrase replays every 10 s until he plays it.
- The exit hatch is locked.

**The puzzle.**
- Strike (LMB) the walls at the places of the phrase's notes, in order, within 1.5 s of each other.
- A strike within ±18° round the room of the note's place, in the right half (upper or lower), counts.
- The notes come from the existing position → pitch map, so he can also play it **by ear**.
- **All three rounds → `Solve()`.** The room plays the whole melody back with her, and the coral recedes.

**The danger.**
- **Wrong notes grow the coral.** A wrong strike, or a footstep, pumps the Gray-Scott skin at the floor near him
  (feed up, a strong seed).
- **The coral burns.** Where the skin's pattern density under his feet passes 0.6, he takes Peril, and after 1.2 s on
  live coral he's done: `KillVisitor( v, Vector3.Up * 250 * Mass, CauseCoral )`, a jolt off the floor.
- The skin spreads on its own while it's dense, so mistakes **compound**: the safe floor shrinks round him.
- **Balls are notes too.** A thrown or kicked ball is a stray note: it doesn't break a phrase, but it grows coral where
  it hits.

**Telegraph.**
- The coral is the room's visible showcase: it creeps across the floor.
- Burning floor glows red-hot at its edges.
- `Peril` from the density under his feet.
- A sizzle sound.
- June's first-time line comes the first time Peril passes 0.3.

**Reset.**
- The skin is cleared, by clearing the view-5 pattern: the show's screen pass writes the seed state for one frame.
- The current round restarts. **Finished rounds are kept**: he learned them.

**June.**
- `IN-LISTEN`, before round 1: "Hum it back to me. ...On the walls. Hit them."
- `IN-WRONG`, the first wrong note: "Flat. Not you, him. No, you too."
- `IN-BURN`, first Peril: "Don't stand on that. It's... growing."
- `IN-DIE-1`: "Burned. He used to say the wrong notes were the interesting ones. He was wrong."
- `IN-HINT-1`: "Each note lives in one place on the wall. Watch where it lights."
- `IN-HINT-2`: "Same order. Same places. Slower is fine."
- `IN-SOLVED`: "That's his tune. ...Thank you."

**Build.**
- **Files:** `Rooms/Instrument.gs`:
  - the phrase player (the sampler path exists);
  - the strike-match state machine;
  - the coral pump on wrong notes;
  - the burn test, which samples the pattern texture `"view:5"` at his feet's floor UV in `OnShowTick` (Texture
    sampling works in tick code; check that it compiles, or move the test into the screen pass and write the result
    back through a 1-texel trick: ask the lead);
  - Solve; reset.
- **State:** fields: the phrase (5 ints × 3 rounds as constants), the match index, the round.
- **SFX:** `HumPad` (new: a soft vocal "mm" at one pitch, pitched by the sampler), `Sizzle` (new).
- **Verify:**
  - Solve: strike the measured places (the phrases are constants, and the places come from the pitch map) at 0.8 s
    intervals after each replay.
  - Die: strike random walls 12 times, then stand still on the coral.

---

## 9. The Singularity: **Hit it, then hide**
*Rule taught: everything at once. Difficulty 9. The story's ending stays exactly as written.*

**Setup.**
- The hole hangs at head height. The debris orbit it in a **disk with a gap**: a 40° sector kept clear, which turns
  with the disk at about 1 turn per 8 s.
- The six static slabs (InstrumentBodies' room-9 slabs) stand round the room at about 150 in from the hole.
- The exit is the ending: there is no next hatch. **Solved = the unfold.**

**The puzzle.**
- **Before June asks:** the hole **surges** every 12 s, training him. A surge triples the pull for 2 s, enough to
  drag him in from anywhere in the open. **Shelter**: the pull is cut to 15% while a slab stands between him and the
  hole (a ray test against the six slab boxes).
- **After June asks** (`Asked`), his job: punch the horizon (LMB, the existing ray test, at most 170 in).
  - The punch only lands **through the gap in the disk**: a ray that meets debris first is blocked (a ring of sparks,
    a dull thud).
  - **Each landed hit triggers a surge 1.5 s later.** He has to get back behind a slab.
- **Three landed hits → the unfold** (EvC). `Solve()`. The finale plays as written.

**The danger.**
- **The pull and the horizon**, existing: inside the kill radius the hole takes him.
  `KillVisitor( v, (towards the hole) * 400 * Mass, CauseHorizon )`: the ragdoll is sucked in, still pulled
  (OnPhysicsStep pulls the parts).
- Surges are what make it lethal. Walking calmly near the hole is survivable; standing in the open during a surge
  is not.

**Telegraph.**
- **A surge** is preceded by 1.5 s of the floor bending deeper, the photon ring flaring, the drone dropping an octave
  and the debris disk tightening. June's first-time line comes at the first surge.
- **The gap** is visible as a dark sector in the glowing disk.
- `Peril` = the pull's strength over what he can walk against (existing).

**Reset.**
- Landed hits **are kept** (the story counts them, and the narrator's lines would repeat).
- The surge timer restarts. He comes back at the -X hatch.

**June.**
- `SG-SURGE`, the first surge: "Hold onto something. The slabs. Get behind one."
- `SG-BLOCK`, the first blocked punch: "Through the gap. It has to be through the gap."
- `SG-DIE-1`: "...Don't do that. Please." (the story's tone flips here; she's no longer dry)
- `SG-HINT-1`: "Hit it, then hide. Every time."
- `SG-HINT-2`: "Wait for the dark slice to come round. Punch. Run for the slab."

  The existing SG-HIT1, SG-HIT2, SG-OPEN, SG-HI, SG-STOP and SG-END stay.

**Build.**
- **Files:** `Rooms/Singularity.gs`:
  - the disk gap (debris steering keeps a sector clear: a repulsive term in the sector's angle band);
  - the punch's debris occlusion test, a ray march over the disk density, or a test against the gap's angle and the
    ring's radius, which is cheap and enough;
  - the surge timer;
  - `Pull` × 3 in a surge and × 0.15 when a slab shelters him (ray against six boxes);
  - KillVisitor;
  - reset rules.
- **State:** fields only.
- **SFX:** `SurgeRise` (new), `SparkThud` (new), `Shelter` (a muffled pull bed while sheltered: new).
- **Verify:**
  - Solve: after SG-ASK, from behind the slab nearest the -X hatch, step out at the measured gap phase, LMB, and step
    back. Do that three times.
  - Die: stand in the open through the first surge.

---

## The narrator's work (all rooms)

- **New lines:** the ones listed above, 6-7 per room, about 55 in all, short, in her voice (STORY.md §1).
  - Rooms 1-5: dry, "Observation".
  - Rooms 6-8: warming.
  - Room 9: June.
- **Triggers:**
  - `DeathsHere` changing (1 → DIE-1; 2 → HINT-1; 4 → HINT-2; each line once);
  - the room's EvD (SOLVED);
  - the first-time tells (each room's first danger tell, via a `Tell` counter on the show: `[State] int Tells`,
    raised by the show at its tell);
  - `Progress` thresholds where listed.
- **Pacing:** solve lines are spine priority, played at the next gap. Hint lines are reactive (priority 2) and
  dropped if the room is noisy. They are re-requested on the next death.
- The existing death line ladder (G-DEATH0-4) is kept for deaths outside puzzles, and replaced in puzzle rooms by the
  room's own DIE-1. After that, G-DEATH lines alternate with silence, so she doesn't comment on every death.

## Order of work

1. **The lead (framework, §0):**
   - `Room.Puzzle` and the locked next hatch with its signs;
   - Solve and ForceSolve (the N cheat);
   - KillVisitor, Deaths/DeathsHere/DeathCause/Progress/Tells, OnReset;
   - the 1.6 s puzzle respawn;
   - `Room.FloorGap` and the generalised void death;
   - `Sfx.Solved` / `Locked`;
   - the `--check` flag.

   About 2-3 hours. Rooms can start in parallel against the signatures above.
2. **The room agents:** 1-3, 4-5, 6-7, 8-9 as fanned out. Each room is about 3-5 hours, built against the snapshot of
   §0 and verified with its two playthrough scripts.
3. **The narrator:** the lines above, then the triggers.
4. **A full `--rooms 1-9 --no-video --check` pass.**
