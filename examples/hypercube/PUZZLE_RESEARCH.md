# Hypercube puzzle research

The research behind [PUZZLES.md](PUZZLES.md), in the style of [STORY_RESEARCH.md](STORY_RESEARCH.md). Principles are
numbered **Q1**… so they don't collide with the story's **P1**…P29. Where a story principle already covers something
(reward prediction error P15, near-misses P19, SDT and scarce praise P17, peril-then-relief P8/P14), it's referenced,
not repeated.

The question, from the user: *what makes puzzles fun and engaging like they were in Portal, what is the psychology,
progression etc, how do you deal with players solving them too fast or getting stuck.*

The answer in one paragraph: a good puzzle is a mechanic plus **one idea the player doesn't have yet**. The fun is the
moment the wrong idea breaks and the right one snaps in. Everything else serves that moment:
- show one thing at a time, in a clean room, where the eye is led;
- let the obvious wrong move fail fast and readably;
- make death cheap, so trying things is free;
- don't let anyone stumble past the idea;
- when someone is stuck, nudge them through the world first and the voice second, and never let them stall for long;
- when someone is fast, notice, because being noticed is the reward.

> **A note on sources.** Portal quotes are from the in-game developer commentary as transcribed on the Portal Wiki
> (fan transcriptions; node and speaker given). Psychology sources are the primary papers. Where I could only reach a
> secondary source, it says so.

---

## 1. What a puzzle is, and why the "aha" feels good

**Q1. A puzzle is one hidden idea, not a task.** The aha is a real reward signal. In an EEG study of anagram solving,
insight solutions produced a burst of gamma activity, and in reward-sensitive people a second burst about 0.1 s later
from the orbitofrontal cortex, a reward region. It came too fast to be conscious appraisal: the insight itself is the
reward.
*Oh, Y., Chesebrough, C., Erickson, B., Zhang, F. & Kounios, J. (2020). An insight-related neural reward signal.
NeuroImage, 214, 116757.* · *Kounios, J. & Beeman, M. (2015). The Eureka Factor. Random House.*
Solutions that come with an aha are also **remembered better**. The effect comes from correctness, certainty and the
pleasurable aha together.
*Danek, A. H., Fraps, T., von Müller, A., Grothe, B. & Öllinger, M. (2013). Aha! experiences leave a mark: facilitated
recall of insight solutions. Psychological Research, 77, 659–669.* · *Danek, A. H. & Wiley, J. (2020). What causes the
insight memory advantage? Cognition, 205.*
→ **For Hypercube:** every room must be able to state its one idea as a **reversal** of what you'd assume. If the line
is only "survive the hazard", it's a task, not a puzzle. The good ones in the draft already do it: *rewind the room, not
yourself* (4); *being still opens the door* (3); *punch beside the ball, not on it* (1).

**Q2. The aha needs a wrong idea to break first (impasse, then restructuring).** Insight happens when a
problem's representation changes: the solver hits an impasse with the default reading, then relaxes a constraint they
didn't know they'd assumed.
*Ohlsson, S. (1992). Information-processing explanations of insight and related phenomena. In M. Keane & K. Gilhooly
(Eds.), Advances in the Psychology of Thinking.* · *Knoblich, G., Ohlsson, S., Haider, H. & Rhenius, D. (1999).
Constraint relaxation and chunk decomposition in insight problem solving. JEP:LMC, 25(6), 1534–1555.*
Valve built the impasse in on purpose: *"By planting shards of the idea in their heads, we allow players to own that
exciting dual collision epiphany"* (Portal 2 commentary, "Bonk Heads", Jeep Barnett).
→ **For Hypercube:** design the obvious wrong move into each room, and make it **fail visibly within seconds and
harmlessly the first time**. In the Cell, punching straight at a ball throws it out: that's the impasse. In the Rewind,
running for the door is the impasse. The room should *invite* the wrong move.

**Q3. Let the player find the truth of the mechanic; don't explain it.** Blow designs by setting up a situation,
working out its underlying "truth", and building puzzles that reveal it. In The Witness no rule is ever stated in
words: the puzzles teach the rules, and each one is a small insight.
*Blow, J. (2011). Designing to Reveal the Nature of the Universe. IndieCade. Coverage: Game Developer, "IndieCade:
Inside Jonathan Blow's puzzle design process", https://gamedeveloper.com/design/indiecade-inside-jonathan-blow-s-puzzle-design-process*
→ **For Hypercube:** each room's puzzle *is* its simulation's truth. The draft's best idea, "the thing the room
simulates is the thing that kills you, and the thing you solve it with", is exactly this. Protect it: no switches, no
keys. June may say *what* is wrong ("It's hungry"), never *how* to fix it, until the hint ladder says so.

## 2. Teaching: one thing at a time, and lead the eye

**Q4. Introduce one element in isolation, in a safe context, then test it.** *"Portal is effectively an extended
player training exercise"* (Portal commentary, Chamber 00, Robin Walker). *"It's absolutely critical that players
quickly wrap their heads around what a portal is"* (Chamber 00, Kim Swift). In Portal 2's co-op, *"we held back on the
vast majority of player actions and let the players focus entirely on the ping tool"* ("Ping Tool", Josh Weier).
→ **For Hypercube:** every lethal thing must appear **once, harmlessly, before it can kill**: the first fold happens
while he's on the pier, the first surge is weak, the first slam happens in front of him. §0 says "Peril at least 1 s
before it kills". That's the minimum telegraph. The first *occurrence* should be a demonstration.

**Q5. A level's structure: introduce, develop, twist, conclude (kishōtenketsu).** Super Mario 3D World's levels follow
a four-beat structure: teach the idea safely, develop it with harder instances, twist it, then let the player show off.
Director Koichi Hayashida took it from kishōtenketsu.
*Brown, M. (2015). Super Mario 3D World's 4 Step Level Design. Game Maker's Toolkit. Coverage:
https://www.mcvuk.com/development/video-nintendos-level-design-secrets-in-four-steps*
→ **For Hypercube:** each room is short (1-3 min), so it gets the four beats in miniature: see the danger safely, do
it once, **the twist** (the room asks the opposite of what you learned in its first 30 s), then the exit walk as the
"show off". The draft has a twist in rooms 3, 4 and 9; rooms 2, 6 and 7 don't yet (see §5).

**Q6. Lead the eye with light, layout and emptiness; clutter hides the puzzle.** *"We quickly realized that unnecessary
objects scattered all over the place distracted players"* (Portal commentary, Chamber 05, Nick Maggiore). One early
tester spent half an hour trying to push a shelf onto a button and ignored a box nearby, which gave Portal its clean
white look (GMTK, "Valve's Secret Weapon", https://gmtk.substack.com/p/valves-secret-weapon). *"We designed this room
to draw the player's eyes to the box. The light from the observation room casts horizontal shadows that point at the
box"* (Chamber 14, Lars Jensvold). In Portal 2: *"we designed this room's layout, lighting, and decals so that players
would see the entire space"* ("Bonk Heads").
→ **For Hypercube:** **one glow per room is the solution's object** (the valve, the door's frame, the hatch plate, the
door view, the amber dots, the gap in the disk). Nothing else in the room glows in that colour. No red herrings (see
the Shatter's false frames, §5).

**Q7. Players fixate on the salient thing, and forget what they already have.** *"Playtesters so strongly associated
boxes with buttons that they'd get stuck searching hopelessly for a box"* (Portal, Chamber 11, Jason Brashill).
*"We often saw playtesters fixate on the excursion funnel"* and forget their portal gun ("Misleading Fixations", Jess
Cliffe). In a long chamber, *"they were confused about which elements were still relevant"* ("Nonlinear Progression",
Greg Cherlin).
→ **For Hypercube:** players arrive in room 3 having punched their way through 1 and 2. **Punch is their reflex verb.**
The rooms that need a different verb (freeze, rewind, wait, look) must make punching fail *readably* and quickly, or
it becomes the "box" they hunt for. Rooms with many moving parts (4, 9) should cut the elements that don't serve the
idea.

**Q8. Every interaction needs a visible response, or players think nothing happened.** Testers shot the moon and
*"instantly turn[ed] away, thinking nothing had happened"* ("Cheating The Speed Of Light", Phil Co). The
emancipation grid got a vortex effect *"to warn players that the grid will destroy objects"*, because *"we needed to
better communicate when an interaction was occurring"* ("Emancipation Grid", Bronwen Grimes).
→ **For Hypercube:** each step of progress gets an immediate, large, *physical* response in the simulation:
- the Cell exhales when it eats;
- the Swarm's plate fills;
- the Rewind's door visibly reopens on the tape;
- the Shatter's door frame lights brighter as cells clear.

  The counter (FEED 3/5) is a backup, not the response.

## 3. Failure: deaths that teach, and cheap retries

**Q9. Make death fast and cheap, or players stop experimenting.** *"The fear of having to wait a long time before
trying again prevented them from simply playing and experimenting"* ("Dying All The Time", Andrea Wicklund, Portal
2). Playdead called Limbo "trial and death": every puzzle expects deaths, with unlimited, generous checkpoints
(https://en.wikipedia.org/wiki/Limbo_(video_game)). Celeste's postcard: *"Be proud of your death count! The more you
die, the more you're learning."* Its death counter only goes up, framed as effort.
→ **For Hypercube:** the 1.6 s respawn is right. But the real cost is **time back to the decisive moment**, not the
respawn. The rule: **the moment that killed you can be retried within 15 s of the respawn.** The Flood breaks it
(about 50 s of waiting before you can reach the valve again), and so do the late-cycle rooms (see §5).

**Q10. Players accept failure they feel responsible for.** Juul's "paradox of failure": we avoid failing, yet seek out
games that make us fail. It works because games let us feel responsible for the failure and then improve.
*Juul, J. (2013). The Art of Failure: An Essay on the Pain of Playing Video Games. MIT Press.*
Portal even killed instantly to make a cause unmistakable: *"We tried to solve this by killing players as soon as they
touched the rails"* (Chamber 07, Jeep Barnett).
→ **For Hypercube:** the death camera must **frame the cause**. It lifts out and looks at what killed him: the brick
that fell, the moth cloud, the blade. Each `DeathCause` gets its own reaction.
**Forgive execution, not understanding.** Portal 2's funnel *detects* a misfired portal and quietly saves the player
("Excursion Funnel", Dave Saunders). We should snap a near-correct landing onto a ledge, and give coyote time on
opening edges, so a death always means *the idea* was wrong, never a few inches.

**Q11. Productive struggle beats learned helplessness, and controllability is the difference.** Repeated failure that
the subject can't control produces helplessness: they stop trying even when a way out appears.
*Seligman, M. E. P. & Maier, S. F. (1967). Failure to escape traumatic shock. J. Exp. Psychol., 74(1), 1–9.*
Struggle before the answer improves learning, if the learner can make attempts that generate ideas.
*Kapur, M. (2008). Productive failure. Cognition and Instruction, 26(3), 379–424.* · *Bjork, R. A. (1994). Memory
and metamemory considerations in the training of human beings ("desirable difficulties").*
→ **For Hypercube:**
- No death may feel random: each needs a tell the player could have seen.
- Struggle is capped by the hint ladder.
- **Learned progress is kept** (the Cell's Eaten, the Instrument's rounds, the Singularity's hits). The draft already
  does this. Extend it to the Swarm (the plate keeps half its fill) and the Shatter (cleared cells stay down; see §5).

**Q12. Flow: challenge matched to skill, clear goals, immediate feedback, a sawtooth ramp.**
*Csikszentmihalyi, M. (1990). Flow: The Psychology of Optimal Experience. Harper & Row.* · *Chen, J. (2007). Flow in
games (and everything else). Communications of the ACM, 50(4), 31–34.*
Difficulty in good puzzle games is a **sawtooth**: each new idea starts with an easy instance, rises, then drops back
for the next idea. A flat line bores; a straight ramp exhausts.
→ **For Hypercube:** the draft's "difficulty 1…9" is a straight line. Make it a sawtooth:
- room 5 is the spike;
- **room 6 starts easy** (a new idea, look before you leap);
- room 8 is a deliberate trough (the story's vulnerability room);
- room 9 is spectacle, not the hardest test (Q20).

**Q13. Rest beats: fatigue sets in after a run of hard rooms.** *"We found that playtesters were getting fatigued at
solving so many complex test chambers in a row"*, so Valve added a long funnel ride as a break ("Elevator Fatigue",
Marcus Egan). Blow said early builds of The Witness *"felt grindy"* with puzzle after puzzle and no break.
→ **For Hypercube:** there are no rest beats in the draft: 18-22 minutes of continuous lethal rooms. Make two rests:
- **Every hatch after a solve is an elevator**: 5-8 s of guaranteed safety where the EXIT and ENTER spine lines play.
  Don't let a room's danger start until he's 60 in inside.
- **Two rooms are lighter**: the Flood (spectacle, little thinking) and the Instrument (memory, slow danger, the
  story's confession).

**Q14. Separate thinking time from doing time.** Portal's chambers are almost never on a clock while you think. The
clocks (energy balls, crushers) arrive *after* the idea, as execution. When they didn't: *"many playtesters read it as
an 'avoid-the-energy-ball' timing puzzle, and simply left the box behind"* (Chamber 17, Chet Faliszek). Time pressure
turned the puzzle into a different, worse one.
→ **For Hypercube:** most of our rooms put a clock on the thinking (the Cell's 70 s, the Swarm's cycle, the Fractal's
fold, the Singularity's surges). The fix is one rule for all nine: **a safe watch spot**. The entry hatch's mouth (the
first 60 in, and the open way back) has Peril 0 always. From there he can watch a full cycle of the room, think, and
step in when he's ready. The danger is the execution. The watching is free.

## 4. Motivation, the pull to resume, and the narrator

**Q15. Competence and autonomy, applied to puzzles.** (Builds on P17.) SDT predicts enjoyment from competence *and*
autonomy. In puzzles, autonomy means **more than one way through**, and competence feedback must be informational, not
controlling.
*Ryan, R. M., Rigby, C. S. & Przybylski, A. (2006). The motivational pull of video games. Motivation and Emotion,
30(4).* · *Deci, E. L., Koestner, R. & Ryan, R. M. (1999). A meta-analytic review of experiments examining the
effects of extrinsic rewards on intrinsic motivation. Psychological Bulletin, 125(6), 627–668*: controlling feedback
undermines intrinsic motivation, informational feedback doesn't.
→ **For Hypercube:** give at least three rooms a second, cleverer solution that June notices:
- the Shatter: bring the arch down first;
- the Singularity: jump and punch over the disk;
- the Cell: a ball rebounded off a bang.

Hints carry information first and the joke second, never the other way round.

**Q16. The pull to resume an interrupted task (Ovsiankina, not Zeigarnik).** People tend to resume interrupted tasks.
A 2025 meta-analysis found this **resumption** tendency is robust (about 67% vs. a 50% baseline), but the famous
Zeigarnik *memory* advantage for unfinished tasks isn't (a recall ratio of 0.99).
*Ghibellini, R. & Meier, B. (2025). Interruption, recall and resumption: a meta-analysis of the Zeigarnik and
Ovsiankina effects. Humanities and Social Sciences Communications, 12.* · *Ovsiankina, M. (1928). Die Wiederaufnahme
unterbrochener Handlungen. Psychologische Forschung, 11.*
→ **For Hypercube:** a death mid-progress should leave the progress **visible and partly kept** (`FEED 3/5` is still
there when he wakes). The urge is "I was nearly there", not "start again". Show `Progress` on the locked hatch's sign
(a bar under the red name) in every room, not just the Cell.

**Q17. Pacing the voice around failure.** Portal 2's early GLaDOS was cut back: *"it was a bit grueling getting
brow-beaten by GLaDOS this early in the game"* ("Slow Burn", Elan Ruskin). In co-op, *"when you die, there is a two
second beat for you to laugh or yell before GLaDOS speaks"* ("Writing for Co-Op", Chet Faliszek). Portal 1's GLaDOS
grows more expressive only after the escape ("Escape Part 1", Erik Wolpaw).
→ **For Hypercube:** June's death lines start **at the respawn (about 1.6-2 s after the death), never during the
ragdoll**. In rooms 1-3, mocking is fine *once*. From the second death on, every death line carries information. A
stuck player being mocked is the "grueling" case Valve cut.

**Q18. The narrator amplifies achievement when she names the method, not the result.** (Builds on P2, P15, P17.) The
aha is private; her reaction makes it social and confirms it. Insight certainty is part of why it's remembered (Q1),
and her "You waited" *confirms* the player's idea was the right one.
→ **For Hypercube:** solve lines should name **the idea** ("You undid a door"), not just "door's open". And they
should **be** the story's spine beats where possible, instead of new lines stacked on top (§5, conflicts).

## 5. Stuck, fast, and accidental

**Q19. Tiered, context-aware hints, triggered by stalling as well as by dying.** Players get stuck without dying far
more often than by dying: in Portal 2 the worst stuck map, "Fizzling Out", wasn't lethal (*"consistently the one that
most of our playtesters would get stuck on"*, Tejeev Kohli). A context-aware hint line beats a generic one: *"we know
the context of where you are in the game, so the hint line can be smart"* (Thimbleweed Park team,
https://waypoint.vice.com/en/article/3kzg4j/if-you-gave-up-on-thimbleweed-park-now-is-a-very-good-time-to-come-back).
Adaptive hints that fire when progress stalls improved experience and balanced difficulty in a small study (Hao et
al., 2022, https://faculty.washington.edu/weicaics/paper/papers/HaoHZC2022.pdf). Good hint ladders escalate: the world
first, then a hint naming the object, then the action, then the answer (Layton's hint coins; Valve fixed stuck maps by
changing the *space*, e.g. "a single hole through the glass, moved down to the eye level").
→ **For Hypercube:** the draft's ladder counts **deaths only (1/2/4)**. It needs a **stall clock** (time since
`Progress` last rose), since three rooms can stall with zero deaths: the Shatter (blasting the wrong wall), the
Infinite (never stepping through) and the Instrument (wrong notes but alive). Spec in §6.

**Q20. The finale should be simpler and more dramatic, not harder.** Testers who loved Portal's puzzles were
frustrated by an action-heavy GLaDOS fight, so Valve kept it simple and put the hard action into optional challenge
maps. Testers found the mid-game fire-pit escape more climactic than expected, so the ending was made *simpler and more
dramatic* (GMTK, "Valve's Secret Weapon"). This is also the peak-end rule (P29): the last minute is what's remembered.
→ **For Hypercube:** the Singularity is "difficulty 9" in the draft. Make it **spectacle 10, difficulty about 6**. It
combines verbs he already owns (punch, take cover, read a rhythm), with generous windows, and June can physically help
if he struggles (§6).

**Q21. Accidental solves steal the aha, and the player pays later.** *"A few playtesters put a portal on the floor here
and used the rising stair pit to skip the rest of the puzzle"* (Portal, Chamber 14, Jeep Barnett). A player who
stumbles past an idea gets no reward signal (Q1) and doesn't learn the rule the next room builds on.
→ **For Hypercube:** check every solve condition against the visitor's real numbers: **walk 150 in/s, run 270 in/s,
jump 330 in/s, G = 800**. That gives a jump apex of 68 in, an airtime of 0.83 s and a **running jump of about 220 in**.
Three draft puzzles can be bypassed with those numbers (the Rewind, the Infinite, the Fractal; §7).

**Q22. Fast players: notice them, and give them somewhere to go.** Portal shipped advanced chambers and challenge maps
(least portals, least steps, least time) for players who found the main line easy. The Witness hides environmental
puzzles in plain sight. Celeste has strawberries and B-sides. All of them are **optional**, so the main line stays
accessible. Being noticed is itself the reward (P18).
→ **For Hypercube:** no difficulty modes. Instead, a per-room **par time** and a **clean** condition, June noticing
both, and a one-screen **lab report** at the end (per room: time, deaths, hints, clean). It's speedrun-friendly for
free, since the rooms are deterministic from wake.

**Q23. Playtest silently, and measure where people stall.** Valve treats designs as hypotheses and playtests as
experiments, tests almost weekly, and has observers stay silent.
*Ambinder, M. (2009). Valve's Approach to Playtesting: The Application of Empiricism. GDC.
https://cdn.fastly.steamstatic.com/apps/valve/2009/GDC2009_ValvesApproachToPlaytesting.pdf*
→ **For Hypercube:**
- Log the stall clock and each hint tier in `*_beats.txt`, so headless runs report "time to solve, deaths, highest
  hint tier".
- Then watch three fresh players without saying a word.
- Any room where most of them reach tier 2 gets its *space* changed, not more June.

---

## 6. The systems to build: stuck, skip and fast

All of this lives in the framework (`RoomShow` plus the Narrator). The rooms only supply their lines, a nudge and a par.

### 6.1 The stall clock
- **Stall** = seconds since `Progress` last rose by ≥ 0.1. It counts only while he's **alive, in the room, and past the
  safe watch spot**, and it pauses while June speaks a spine line.
- It resets on progress. It doesn't reset on death (deaths have their own count).
- Each room defines its milestones that raise `Progress`. Examples:
  - the Cell: a ball eaten;
  - the Flood: afloat at the valve's height, then the punch;
  - the Swarm: first survived Watching, at the hatch, plate half full;
  - the Rewind: first rewind, then rewinding while within 120 in of the door.
- Add `[State] float StallFor` and `[State] int HintTier` (0-4) on RoomShow, next to `DeathsHere`.

### 6.2 The ladder (whichever trigger comes first; one tier at a time; at most one hint per 20 s)

| Tier | Stall | Deaths here | What happens | Tone |
|---|---|---|---|---|
| **0 Nudge** | 30 s | 1 | **Diegetic only**: the room's one glow brightens and pulses (Q6), with no words. June plays her DIE-1 line (the dry joke) if it was a death. | the world |
| **1 Oblique** | 60 s | 2 | June names **the object or the problem**, not the action ("It's hungry." / "There's a door under all that."). | dry, in tier voice |
| **2 Direct** | 120 s | 4 | June names **the action** (the draft's HINT-2 lines). The nudge becomes a pointer: an arrow of light, a lit footprint, the door's rim glowing green at the right moment. | info first, joke as a tag |
| **3 Skip offer** | 240 s | 6 | June offers: *"I can open it. Jump if you want me to."* (the jump channel, P5/P23). Jump → `ForceSolve()` with a *forced* lock sound. No jump in 8 s → the offer is withdrawn, and offered again after 120 s or 2 more deaths. | a favour |
| **4 Same-cause** | — | 3 in a row with the same `DeathCause` | A line about **that cause** ("You keep going under the torrent."), even outside the main ladder. | specific |

Rules:
- **Per-room scaling.** Multiply the stall times by `T/120`, where T is the draft's first-timer minutes × 60 (so the Cell,
  1 min, gets 15/30/60/120 s; the Singularity, 3 min, gets 45/90/180/360 s). Clamp to a minimum of 15/30/60/120 s.
- **A hint is never dropped forever.** The draft makes hints priority 2, dropped if the room is noisy. Keep that, but
  re-check every 5 s until the line plays, so it can't be lost.
- **Delivery.** Hint lines play from the safe watch spot or on respawn, never in the middle of a peril peak (P8).
- **The skip is honest.** It doesn't block the story: tier cues and spine lines still fire. It sets `Skipped` on the
  room. The room's secret X line and the "clean" flag are lost, and the lab report shows "assisted". June's skip line
  is warm, not shaming. By tier:
  - tier 0-1: "I'll log it as a pass. Nobody reads these."
  - tier 2-3: "Don't tell anyone I did that."
  - tier 4: "We're not leaving you in there."
- **The Singularity never offers a skip. June holds the hole still instead** (story-true: she's inside it, so she can
  help a little):
  - after 4 deaths, surges drop to half strength. Her line: "I can hold it. A bit. Go."
  - after 6 deaths, the surge after a hit is off.

  It's the reciprocity of P5 turned round, at the moment it matters most.
- **The debug N cheat stays separate** (it's `ForceSolve()` without the story bookkeeping).

### 6.3 The diegetic nudge, per room (tier 0, then the tier-2 pointer)

| Room | Tier 0 nudge (no words) | Tier 2 pointer |
|---|---|---|
| 1 Cell | the floor next to the nearest ball dimples and darkens, like a mouth | a ball rolls itself into a dent he just punched |
| 2 Flood | the valve's glow brightens and pulses with the pour | a column of bubbles rises along the wall to the valve (the path that avoids the torrent) |
| 3 Swarm | while he's still near the hatch, the plate shows a faint first fill | the moths' lights trace a ring on the floor in front of the hatch: "stand here" |
| 4 Rewind | the door's lights flicker green while R is held, if it's within 120 in | a tape counter on the door frame: `OPEN −3.2 s` |
| 5 Shatter | the door's amber dots flare, and dust trickles from its outline | a crack light runs across the door's bottom course |
| 6 Infinite | the door's view brightens whenever it shows the ledge | the door's rim turns green during the safe window |
| 7 Fractal | the glow (already the telegraph) is stronger | the island that will stay solid is etched brighter |
| 8 Instrument | each note's light lingers twice as long | the replay slows to half speed, and the next note's place glows faintly before he strikes |
| 9 Singularity | the gap brightens as it lines up with him | a slab's edge glows when he's in its shadow (where shelter starts) |

### 6.4 Fast solves and optional mastery
- **Par.** Each room has a par, about 35% of the first-timer time:

  | Room | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
  |---|---|---|---|---|---|---|---|---|---|
  | Par (s) | 20 | 35 | 25 | 30 | 45 | 25 | 40 | 45 | 70 |

  Room 2's floor is the pour itself. Room 9 is timed from SG-ASK.
- **Fast** = solved under par with 0 deaths and no hint above tier 0. This **replaces G-FAST** ("a room crossed in under
  12 s"), which locked hatches make impossible.
  - June's fast lines (X priority, once per tier band, so it's never the same line twice):
    - tier 0-1: "That was fast. I'm checking the equipment."
    - tier 2-3: "Quick. Do the next one slower. I want to watch."
    - tier 4: "You're good at this. [pause] I hate how relieved that makes me."
  - The first fast solve gets the P15 "first" cue.
- **Clean** = a per-room optional mastery condition, never announced, noticed by June with the room's existing secret
  X line where one fits. Proposed:

  | Room | Clean |
  |---|---|
  | 1 | fed 5 with at most 7 punches |
  | 2 | released it without going under (F-SECRET already) |
  | 3 | Agitation never above 0.3 |
  | 4 | one rewind, one exit |
  | 5 | at most 4 blasts, or the arch brought down first |
  | 6 | first portal trip lands on the ledge |
  | 7 | never fell |
  | 8 | no wrong notes |
  | 9 | no deaths |

- **The lab report** (after SG-END, or on F12). One screen in June's lab typography (the room 1-3 subtitle style): per
  room, the time, deaths, hint tier, and `FAST` / `CLEAN` / `ASSISTED` stamps. In the last row she signs it **June**.
  It's speedrun-friendly at no cost.
- **No dynamic difficulty.** Fast players only get *more silence* (a solve under par doubles the next room's tier-0/1
  stall times). Trust earned is the reward.

---

## 7. Applying it to PUZZLES.md

### 7.1 The ramp across the nine rooms

| # | Verb it adds | Its idea (the reversal) | Twist in the room? | Kind of room | Concern |
|---|---|---|---|---|---|
| 1 Cell | punch the floor | *beside, not on top* | yes (the throw-out) | teach | — |
| 2 Flood | float | *the water is the lift* | **no** | rest / spectacle | 50 s retry; no twist |
| 3 Swarm | freeze | *being still opens it* | yes | teach | the cross is trivial |
| 4 Rewind | rewind | *rewind the room, not you* | yes | **the big aha** | **bypass by running or waiting** |
| 5 Shatter | blast | *it falls towards you* | weak | spike | red herrings; no real aha yet |
| 6 Infinite | look through | *the door shows where you land* | — | sawtooth drop | **bypass by running jump** |
| 7 Fractal | wait on the beat | *ground is a function of time* | **no** | timing | **bypass by jumping**; repeats room 3 |
| 8 Instrument | listen, strike | *the room is a keyboard* | could be | trough / story | lethal during the confession |
| 9 Singularity | punch + hide | *hit it, then hide* | — | finale | too many simultaneous reads |

**Each room does introduce a verb**, which is good. Three problems across the run:
1. **"Wait for the phase, then move" appears four times** (3, 6, 7, 9), and room 7 is room 3's rule with stone
   instead of moths ("move in the safe phase, stand still in the danger phase"). Rework 7 as a *prediction* puzzle
   (below) and keep room 6 about *looking*, not timing.
2. **No rest beats** (Q13). Make the Flood and the Instrument the troughs, and make every hatch after a solve an
   elevator.
3. **The ramp is a straight line** (Q12). Make it a sawtooth with the spike at 5 (the story's midpoint, which
   matches) and the finale at about 6 difficulty with 10 spectacle (Q20).

### 7.2 Conflicts with STORY.md the room agents need to know about
- **The jump channel collides with jumping as movement.**
  - **R-ASK** (room 4, "Jump if you can hear me", 6 s in) arrives while the arm forces jumps.
  - **FR-ASK** (room 7, "Jump if yes", 10 s in) arrives in a room where jumping is how you move.
  - **Fix:** a "yes" counts only for a jump **standing in place** (horizontal speed < 30 in/s at take-off), and the ask
    plays only while he's on safe ground (the watch spot or a pier). In room 4, start the arm only after R-ASK's 8 s
    window closes.
- **Solve lines stack on spine beats.** Make the solve **be** the spine beat instead:
  - **Swarm:** the solve *is* S-STILL → S-NAME (being still at the hatch, the moths settle, "Oh. They've never done
    that." → "Terry."). Cut S-SOLVED; the name is the bigger reward (P15).
  - **Shatter:** the solve *is* SH-WELL ("That was... well done"), June's first praise (P17), followed by SH-MGMT. Cut
    SH-SOLVED: its "You can stop blowing things up" **pre-empts SG-STOP**'s "You can stop punching things now", the
    last-room callback.
  - **Instrument:** gate the confession on the rounds (IN-PIANO after round 1, IN-CONFESS after round 2, IN-NEED after
    round 3 = the solve). Her disclosures become the reward for each round, and they land on the come-down (P8).
  - **Infinite:** I-SOLVED repeats I-ENTER's "Bigger on the inside". Rewrite it ("You looked before you leapt. Nobody
    does.", which also pays off I-DIE-1).
  - **Cell:** C-SOLVED "Don't tell anyone I helped" is warm help at tier 0, which spends P3's coldness early.
    Suggested: "Fed. The room's decided to keep you. [pause] Its call, not mine."
- **Room 8 is the story's no-peril room** ("tension: none, vulnerability"). The draft makes it lethal during her
  confession. Keep the coral, but make it slow (below) and never let a death interrupt IN-CONFESS/IN-NEED (hold the
  lines until respawn).

### 7.3 Room by room

For each room: **Insight** (is the one idea clear?) · **Accident** (can it be solved by stumbling?) · **Death** (is it
learnable?) · **Wordless** (is it teachable without text?) · **Ramp** (does it fit?). Then the **changes**, smallest
first.

#### 1. The Cell: Feed it
- **Insight:** clear and physical: *beside, not on top*. It's the showcase and the skill. ✔
- **Accident:** partly. The 16 balls sit in a cluster, so random punching near them eats some. That's acceptable in
  room 1 (a teaching room), and the throw-out on a direct hit still teaches the rule.
- **Death:** the crush is clear, but the link "feeding calms it" must be *seen*, not only counted.
- **Wordless:** yes, apart from the `FEED` stencil (fine).
- **Ramp:** right for room 1. It also teaches the lock system (the red hatch, a counter, a release).
- **Changes:**
  1. **Each eaten ball makes the room exhale, visibly:** the walls pull back 20 in over 0.5 s, the heartbeat slows a
     beat, and there's a gulp. Danger −0.15 is invisible on its own (Q8).
  2. **A demonstration at 4 s.** One ball already sits next to a pre-made dent and rolls in by itself during
     C-FEED-INTRO ("It's hungry."). That shows "the floor eats", but it **doesn't count**, so the player still has to
     find the "beside" idea (Q4).
  3. **Danger doesn't rise until he's 60 in in** (the watch spot, Q14).

#### 2. The Flood: Air
- **Insight:** "let the water lift you" is obvious, and a punching player will hit the glowing valve the moment he
  floats next to it. **It's a task, not a puzzle.** That's fine for a rest/spectacle room, but say so.
- **Accident:** yes, almost certain. Fine at difficulty 2, but there's no aha.
- **Death:** learnable, but **far too expensive**: about 95 s to die, then about 50 s of waiting before the valve is in
  reach again. That breaks Q9's rule (retry the decisive moment within 15 s).
- **Wordless:** yes. The valve is visible from the start: show the goal, withhold the means. ✔
- **Changes:**
  1. **Make the torrent the twist.** Place the ceiling torrent's column directly between the natural float-up point
     and the valve, so floating straight up under the valve gets him driven down (it already does, and costs breath).
     The idea becomes **"rise in the corner, then swim across under the ceiling"**: one small reversal, and
     F-HINT-2 already says it.
  2. **Faster to the decision:** pour so the water reaches valve height in **about 30 s**, not 50 s. Keep the slow
     last 85 in.
  3. **Cheaper retry:** after a death, the room refills at 3× until it's 60 in below the level where he died, then
     resumes the normal rate. It's still a "reset" (the water drains in a tick), but he's back at the problem in about
     12 s.
  4. Peril from Breath from 0.3 is good. Add a **pocket of air** in the far corner at the top (49 in is enough) as the
     visible "safe breath" spot. It gives him the thinking time Q14 asks for.

#### 3. The Swarm: Don't move while they watch
- **Insight:** strong at the hatch. *Being watched while still is what opens the door*: the threat is the key. ✔
- **Accident:** the crossing is trivial. 250 in at walking speed is 1.7 s, and Asleep lasts 7 s, so he's at the
  hatch before the first Watching. That's fine. What's missing is **one Watching in the open**, to learn "freeze"
  before the hatch asks for it.
- **Death:** fair (a step or two survivable; Stirring is a 1.5 s tell). ✔ Punching kills here, which nicely subverts
  rooms 1-2's verb (Q7), but the cause must read: when Agitation comes from a punch, the moths' heads snap to the
  fist.
- **Wordless:** yes. The lights falling into step is a beautiful tell.
- **Changes:**
  1. **The first Stirring starts 2.5 s after he passes the watch spot**, so it catches him mid-room. That's the
     "develop" beat: freeze in the open and survive. The hatch is the twist.
  2. **State that looking is free.** Mouse look never adds Agitation; only `Feet` speed does. Otherwise deaths feel
     unfair.
  3. **The plate keeps half its fill** across a death once it has passed 50% (Q11, Q16).
  4. **The solve is S-STILL → S-NAME** (§7.2). Cut S-SOLVED.

#### 4. The Rewind: The door was open a moment ago
- **Insight:** the best aha in the game. ✔
- **Accident:** **it can be bypassed twice:**
  - *By running.* The draft says "he can't reach the exit in the 3 s it's open", but -Y hatch to -X hatch is about
    270 in. That's **1.0 s at a run** (270 in/s) or 1.8 s walking.
  - *By waiting.* The door re-opens every 15 s on its own, so he can stand next to it and walk through when the next
    cycle opens it. Either way, the idea never happens.
- **Death:** the arm is learnable (the whine, Peril by ETA). Arm + crate + 15 s cycle + 10 s tape + TapeOuts is **too
  many elements** (Q7).
- **Changes:**
  1. **Make the slam proximity-triggered, not cycled.** The door is open while he's more than 120 in away. When he
     comes within 120 in, the vent hisses (1 s) and the crate slams it. It never reopens on its own while he's close,
     and **it reopens when he backs off past 160 in** (the test resets). So there's no bypass and no softlock, and the
     tape limit stops mattering, because the slam is always seconds old when he tries.
  2. **After a rewind is released with the door open**, the vent hisses again at once: a **1.5 s window** to step
     through. The hiss is the "go now".
  3. Drop the 15 s cycle, `TapeOuts` and R-TAPEGONE (or keep R-TAPEGONE for "rewound too far": the room's start).
  4. **Start the arm after R-ASK's window** (§7.2). Consider 150 in blades, not 175, with the hub and the door's mouth
     as the only safe ground. Fewer elements.
  5. A nice consequence to keep: while rewinding, **the arm sweeps backwards at him from the other side**. That's a
     second-order surprise, and readable if the whine plays reversed.

#### 5. The Shatter: Dig out the door
- **Insight:** weak as drafted. "Stand back" is what everyone does anyway (blasts reach 180 in), so the danger rarely
  bites, and "find the amber dots among red false frames" is **search, not insight**: three red herrings (Q6).
- **Accident:** likely. Blasting the door from the middle of the room, the natural spot, solves it without the idea.
- **Death:** clear (bricks, dust, cracks). ✔
- **Wordless:** yes, if the real door is unmistakable.
- **The better idea is already in the draft's last line:** "the wall above the door hangs in an arch, or doesn't,
  depending on how he blasted."
- **Changes:**
  1. **Drop the false frames.** Mark the real door clearly: the amber glow, the floor chevrons pointing at it, and the
     `> 06` sign above the brickwork.
  2. **Make the arch the puzzle.** Clearing only the doorway always leaves an arch hanging. The aftershocks (every
     20 s, with a 1.5 s rumble) bring it down on whoever is in the doorway. That's two solutions (Q15):
     - *brute:* clear the bottom, then cross right after a shudder;
     - *clever:* **bring the upper courses down first, from far back**, so nothing hangs over the door. June notices
       ("You took the roof off first. [pause] Huh.").
  3. **Cleared door cells stay cleared** after a death (bricks reset, except the door's cells). Learned progress is
     kept, and the retry is short.
  4. **Fallen rubble must not refill the doorway** physically (or a blast must clear rubble); otherwise there's a
     soft-lock.

#### 6. The Infinite: Read the door
- **Insight:** clear, and it's exactly Portal's Chamber 11 lesson: *"rather than looking into a portal to see where it
  went, playtesters would often leap blindly to their doom."* ✔ I-DIE-1 is perfect.
- **Accident:** **it can be bypassed:**
  - **A running jump covers about 220 in, and the chasm is 170 in.** He jumps it.
  - Separately, the far ledge (y 160→192) is only **32 in deep**. A correctly timed fall from 250 in up, with the
    portal's carried velocity, can still miss it. That's an unfair death (Q10).
  - Stepping through at random lands on the far ledge maybe 20-25% of the time, which is a high accidental solve rate.
- **Death:** learnable once the view is understood.
- **Changes:**
  1. **Make the chasm unjumpable:** at least **250 in wide** (for example y ∈ [-120, 130]), with the standing door moved
     onto the entry ledge. Or put a clear glass rail, taller than the 68 in jump apex, along the entry edge (the chasm
     still kills portal mis-timing).
  2. **A far ledge at least 60 in deep**, plus a **landing snap**: within 24 in of the ledge, he's nudged onto it
     (forgive execution, Q10).
  3. **The first trip is guaranteed safe:** the twin starts over the entry side, so his first reflex step through the
     door drops him back on the entry side. He sees the twin above him, and learns "the door drops me where that is".
     Then the drift starts.
  4. **A shaped drift, not a sine:** it dwells about 3 s over the chasm, then passes the ledge for about 2 s. That
     cuts random-step solves and makes the view's "now" moment legible.

#### 7. The Fractal: Read the fold
- **Insight:** as drafted, it's room 3's rule again (move in the hold, stand still in the turn), so there's no new
  idea.
- **Accident:** **it can be bypassed:**
  - Three always-solid islands across about 330 in are about 80 in apart, **well inside a 220 in running jump**. He
    hops island to island and ignores the fold entirely.
  - The pinned islands also kill the room's own theme.
- **Death:** fair (the void, Peril, the glow 1 s ahead). ✔
- **Changes (smallest that restores an idea):**
  1. **No permanent islands. The islands take turns.** The fold cycles through three holds (A, B, C). In each, two of
     the three islands are solid and one is open. The glow 1 s before a turn marks **the island that is about to
     open**. The idea becomes *"glow means leave: go to the one that isn't glowing"*: a short prediction, not a
     freeze, so it's new after room 3.
  2. The exit pier is reachable only from the island that's solid in hold C. That's the planning step.
  3. **Coyote time** of 0.2 s on opening ground (Q10).
  4. The story's "stand under the core" (island B) stays.
  5. If the GPU morph can carry a body (I doubt it can), the stronger twist is "ride the turning stone", the literal
     FR-MOVE line. Probably out of scope.

#### 8. The Instrument: Play it back
- **Insight:** as drafted, it's Simon: memory and execution. **The insight is available: the room is a keyboard**
  (position → pitch is fixed).
- **Accident:** no. ✔
- **Death:** "a footstep grows coral" is harsh and unclear:
  - footsteps already strike notes every 62 in (`Instrument.gs`), so wandering kills;
  - wall strikes aim at any distance, so he never needs to walk;
  - the player isn't told.
- **Wordless:** yes for the lights. ✔
- **Ramp:** it should be the **trough** before the finale, and the story's vulnerability room.
- **Changes:**
  1. **Footsteps don't grow coral.** Only wrong strikes and thrown balls do. Coral burns only after **3 wrong notes in a
     round**, so a careful player never faces lethal floor.
  2. **The twist is round 3: no lights.** June hums the 5-note phrase and nothing lights. He plays it **by ear**, using
     the keyboard he has learned. The phrase **is the hold-music hum** (K3) he heard as C-IDLE1 in room 1, so the
     player can recognise it. It's the game's best payoff, made of the puzzle.
  3. **Gate the confession on the rounds** (§7.2). Never interrupt IN-CONFESS or IN-NEED with a death.

#### 9. The Singularity: Hit it, then hide
- **Insight:** clear, and a good combination of earlier verbs (the punch from room 1, K14; the rhythm from 3/6/7;
  cover). ✔
- **Accident:** no. Jumping to punch *over* the disk (68 in apex) is a likely player discovery. **Allow it** as the
  clever alternative (Q15), with June noticing.
- **Death:** clear, but there are **too many simultaneous reads**: a 40° gap turning once per 8 s (a 0.9 s window per
  turn), a 12 s surge clock, a 1.5 s run to a slab, 170 in reach, and spine lines playing over it.
- **Ramp:** should be spectacle 10, difficulty about 6 (Q20, P29).
- **Changes:**
  1. **Put the punch line and the shelter together.** Arrange things so the gap lines up with a line of sight that
     passes **beside a slab's edge** (the slabs at 150 in, the reach at 170). "Hit, then hide" becomes one sidestep,
     not a run.
  2. **A 60° gap and a slower disk** (one turn per 12 s). That gives a window of about 2 s.
  3. **No lethal surges until SG-ASK.** The training surges before it run at ×1.5 and can't kill (their Peril caps at
     0.8). The first one comes *after* June's warning line plays, not as its trigger. The reveal lines shouldn't be cut
     by deaths.
  4. **June's assist instead of a skip** (§6.2): half-strength surges after 4 deaths, no post-hit surge after 6.

---

## What this means for the build (in order of value)
1. **Fix the three bypasses:** the Rewind (proximity slam), the Infinite (a 250 in chasm or a rail, plus a deeper
   ledge), the Fractal (islands take turns).
2. **Add the stall clock and the 5-tier ladder** (§6.1-6.2). Deaths alone miss the most common stuck.
3. **A safe watch spot in every room**, and danger that starts 60 in in (Q14). The hatch after a solve is an elevator
   (Q13).
4. **Retry within 15 s of the respawn**, everywhere. Fix the Flood's refill, keep the Shatter's cleared cells, keep the
   Swarm's plate at half (Q9, Q11).
5. **Make solves the story's spine beats** (S-NAME, SH-WELL, the confession by rounds). Protect SG-STOP (§7.2).
6. **Jump-channel asks count only standing jumps on safe ground** (§7.2).
7. **One glow per room = the answer. No red herrings** (Q6). Drop the Shatter's false frames.
8. **Give the dull rooms their twist:** the Flood's torrent wall, the Shatter's arch, the Instrument's unlit round 3
   (the hum).
9. **The finale is spectacle 10, difficulty 6**, with June's assist (Q20).
10. **Par, clean and the lab report** for fast players. G-FAST is replaced (Q22).
