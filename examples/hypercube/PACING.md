# Hypercube: pacing

The user's note: *"the pacing should be properly figured out, the excitement and the relief, the necessary pauses, the
unexpected turns etc."*

This is the timing layer that sits on top of [PUZZLES.md](PUZZLES.md) (what each room asks), [STORY.md](STORY.md)
(what June says) and [SOUND.md](SOUND.md) (what it sounds like). It decides **when** each of those happens: when the
room is quiet, when it builds, when it peaks, when it lets go, and where it breaks a rule on purpose.

[PUZZLE_RESEARCH.md](PUZZLE_RESEARCH.md) found the run had no rest beats and its difficulty was a straight line (Q12,
Q13). This document gives the run a sawtooth with real valleys, a fixed shape for every room, a rest beat between
rooms, six turns, and the audio levels for each beat. Principles are numbered **T1…** so they don't collide with the
story's P1… or the puzzles' Q1….

The short version:
- **Every room has the same shape:** arrive in safety → see the danger harmlessly → build → peak → solve → *hold your
  breath* → June → exhale → the doorway.
- **Every gap between rooms is a rest beat** of 15-30 s, and that's where the story lives.
- **The run is a sawtooth:** the peaks climb 6 → 7 → 7 → 6 → **9** (the midpoint) → 7 → 8 → **4** (the trough) → **10**
  (the finale). Every valley drops to about 1.
- **Six turns,** each fair in hindsight, and none of them adds a puzzle:
  1. the Flood stops, then doesn't;
  2. the Shatter's false victory;
  3. the Infinite catches your first fall;
  4. the Fractal holds still while June talks;
  5. the Instrument's unlit round;
  6. the Singularity goes dark.
- **There is no music.** Silence is the score. The only melody in the game is June's hum: it's planted in room 1, played
  in room 8, and it ends the game.

---

## 1. Research, applied

**T1. Intensity runs in cycles: build, a short peak, a fade, then a long relax.** Left 4 Dead's AI Director models
each survivor's "intensity" and paces the threats in four states: **Build Up** (full threat until intensity crosses a
peak threshold), **Sustain Peak** (a few seconds more), **Peak Fade** (minimal threat until intensity decays), and
**Relax** (minimal threat for 30-45 s, or until the team nears the next safe room). Booth's stated goal was to enforce
tempo and pacing regularly, so players never sit at constant pressure.
*Booth, M. (2009). The AI Systems of Left 4 Dead. AIIDE / Valve,
https://cdn.fastly.steamstatic.com/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf.* The state names and durations
are as I remember them from the slides. I couldn't machine-extract the PDF's text, so check them against the deck.
→ **For Hypercube:** peaks last seconds, and the relax after a peak lasts several times longer. Every room ends in a
Relax of at least 10 s (§3). Inside a room, each survived danger gets its own small fade (§4). And there's a
**Strain** valve (§6.1): after a long run of high peril, the room may not start a new lethal event for 6 s.

**T2. A threat that has pressed hard backs off, and stays near.** Alien: Isolation's director AI tracks a "menace"
gauge. When the menace has peaked, it sends the alien away to a neighbouring area or into the vents, so the dread stays
at a steady medium instead of tiring the player out.
*Game Developer, "The Perfect Organism: The AI of Alien: Isolation",
https://www.gamedeveloper.com/design/the-perfect-organism-the-ai-of-alien-isolation.*
→ **For Hypercube:** this is the same Strain valve. The danger is never switched off, only paused. The Swarm adds one
more Asleep phase, the Singularity skips a surge, and the Cell's hunger stops climbing. It's a breather, not easier
difficulty, and it never fires before the room's first death (the first attempt is for learning).

**T3. A safe room is relief *because* it's temporary.** Resident Evil's save rooms are rests between peaks of tension,
with a recognisable calm motif. Writers describe it as "anxious calm": you know you can't stay. The rooms let the game
modulate its pacing, and give the player a reason to go back out.
*Film Stories, "How save rooms relieved the stresses of survival horror",
https://filmstories.co.uk/features/resident-evil-save-rooms-kept-us-safe-from-the-stresses-of-survival-horror/.* ·
*Laced Records, "The anxious calm of Resident Evil save room music",
https://www.lacedrecords.com/blogs/blog/vgm-subgenres-the-anxious-calm-of-resident-evil-save-room-music.*
→ **For Hypercube:** every room's **safe spot** (the entry hatch's mouth, `InSafeSpot`) is a save room. No hazard
reaches it, the room's bed plays low, and June's spine lines play there. The room's danger is **visible and faintly
audible from it**, so the calm is anxious.

**T4. Suspense is a bomb the audience can see; surprise is the bang.** Hitchcock to Truffaut: a bomb that goes off
unannounced gives the audience fifteen seconds of surprise. Show them the bomb first and you give them fifteen minutes
of suspense.
*Truffaut, F. (1966). Hitchcock/Truffaut. Simon & Schuster. Discussed by Bordwell,
https://www.davidbordwell.net/blog/.*
→ **For Hypercube:** almost all of the run is **suspense**. Each room shows its danger once, harmlessly, from the safe
spot (Q4), and every lethal event has a tell. **Surprise is rationed: at most one per room, in six rooms.** Those are
the turns (§5). Each lasts seconds and goes straight back into suspense.

**T5. Structure: set-up and pay-off, a midpoint that raises the stakes, a false victory, and a dark moment before the
end.** Snyder's beat sheet puts a false victory (or a false defeat) at the midpoint, which raises the stakes. The
"All Is Lost" beat mirrors it, followed by the "dark night" before the finale.
*Snyder, B. (2005). Save the Cat! Michael Wiese Productions.*
→ **For Hypercube:** STORY.md already places the midpoint at room 5 (SH-MGMT, "There's me."). Pacing gives the
midpoint its **false victory**: the room fights back after the solve (§5, turn 2). The **All Is Lost** is room 8's
"I need you to open it" (the stakes). The **dark moment** is literal: the Singularity takes the light just before the
last hit (turn 6). The set-ups and pay-offs are the hum (1 → 8 → 9) and June "holding" things (6 → 7 → 9, §5).

**T6. People remember the peak and the end, not the length.** Patients' memories of a colonoscopy were predicted by
the worst moment and the last moment. The length (4-69 min) didn't matter. Adding a few gentler minutes at the end made
the memory better.
*Redelmeier, D. A. & Kahneman, D. (1996). Patients' memories of painful medical treatments. Pain, 66(1), 3–8.* ·
*Kahneman, D., Fredrickson, B. L., Schreiber, C. A. & Redelmeier, D. A. (1993). When more pain is preferred to less.
Psychological Science, 4(6), 401–405.*
→ **For Hypercube:** this applies to every room, not just the run (P29 covers the run). Each room **ends on its
gentlest seconds**: the held breath, June's line, the exhale. A death is never the last thing in a room. The run ends
on SG-HI (the peak), SG-END (the laugh), then a slow tail: the hum and her signature.

**T7. Silence is the strongest sound, used sparingly and with a reason.** Inside (Playdead; audio by Martin Stig
Andersen) runs for most of its length on environment alone: rain, machinery, the boy's breath. An early chase has no
music at all. Loud cues are rare, and failure is handled calmly with no sting.
*Kill Screen, "The mad science behind Inside's soundtrack", https://www.killscreen.com/mad-science-behind-insides-soundtrack/.*
Horror sound design calls it contrast: near-silence before a hit is what makes the hit land. Constant beds dull the
listener and give the scare away. Total silence used often feels sterile, and abrupt cuts sound like a bug, so motivate
them.
*Wayline, "Silence is scary: sound design in horror games",
https://www.wayline.io/blog/silence-is-scary-sound-design-horror-games.*
→ **For Hypercube:** SOUND.md already says "horror comes from low end, organic textures and silence". Pacing turns
that into a schedule:
- **beds drop *before* lethal events**, a short suck-out, never at random;
- **eight deliberate silences** across the run (§7.3), each motivated by the world (the torrent sputters, the moths
  settle, the dust hangs, the hole swallows sound);
- **one total silence**, in room 9.

**T8. Comedy lands after the threat has been judged safe.** Benign violation: amusement comes from something that
violates expectations *and* is seen as benign. The threat raises arousal, then the "it's okay" judgement flips it into
a laugh.
*McGraw, A. P. & Warren, C. (2010). Benign violations. Psychological Science, 21(8), 1141–1149.*
Portal 2's co-op leaves "a two second beat for you to laugh or yell before GLaDOS speaks" (PUZZLE_RESEARCH Q17).
STORY.md already has June speak 0.4-1.8 s *after* the event.
→ **For Hypercube:** June jokes **on the way down**, never at the peak:
- near-miss lines when Peril falls below 0.3 (they already do);
- death lines at the respawn (they already do);
- solve lines after the held breath (new: 1.8 s).

At a peak (Peril > 0.6) she says nothing except a first-time warning. From room 6 her jokes get fewer and closer to
the bottom of the release (comedy density 80% → 20%, STORY §3).

**T9. Rest beats are where the story goes.** Valve gave Portal 2's testers a funnel ride when back-to-back chambers
tired them (PUZZLE_RESEARCH Q13). Half-Life 2 alternates fighting, puzzles and story so that no mode runs long. Critics
called it exhausting where combat ran on without a break, and said cutting a puzzle "destroys the pacing by giving you
no room to breathe".
*Shamus Young, Twenty Sided, https://www.shamusyoung.com/twentysidedtale/?p=25921.*
→ **For Hypercube:** June's off-task talk goes in the valleys:
- the clue barks K1-K14;
- the EXIT and ENTER spine;
- the disclosures.

Barks (priority C) play **only during a rest** (§6.2). A clue told during a peak is a clue lost.

---

## 2. The whole-run curve

Intensity is a 0-10 judgement of how much the player is under pressure (peril, time pressure, the unknown). It isn't
difficulty. **Emotion** is a separate column: room 8 is low intensity and high emotion.

The table assumes a first-timer with one death in rooms 3, 5, 7 and 9: about **23 min**. A skilled player takes about
14 min. The rests are fixed length, so they shrink proportionally less, which is right: a fast player needs them more.

| Time | Where | Beat | Intensity | What the player feels |
|---|---|---|---|---|
| 0:00 | Cell, safe spot | 2 s of black, then OP-01..03, C-ODDS, C-FEED-INTRO; a ball rolls into a dent by itself | **1** | curious; "a lab, a voice, I'm the subject" |
| 0:30 | Cell | step out: the hunger starts. Punching, comedy (C-PUNCH1) | 3 | playful |
| 1:00 | Cell | Danger 0.85: the walls lean in and the heartbeat doubles (C-FEED-NEAR) | 5 | first fear |
| 1:15 | Cell | the bite, or the last ball eaten | **6** | panic, then "it ate it!" |
| 1:25 | Cell → doorway | **rest:** the walls exhale, held breath, C-SOLVED, C-EXIT | **1** | relief, a little smug |
| 1:50 | Flood, safe spot | F-ENTER, F-ODDS; a dry floor and the valve visible high up | 1 | "where's the water?" |
| 2:00 | Flood | the ceiling opens: the torrent, the spectacle | 3 | awe |
| 2:25 | Flood | **turn 1:** the pour sputters and stops. Four seconds of drips | **2** | "oh, it stopped" |
| 2:30 | Flood | the hatch slams wide open, double the pour. F-RISE "It's not stopping this time." | 5 | the floor drops out |
| 3:00 | Flood | floating, the air gap, Breath | **7** | claustrophobia |
| 3:15 | Flood | the valve: the drain roars | — | release, loud |
| 3:20 | Flood → doorway | **rest:** draining, F-SOLVED "Breathe.", F-EXIT "...Huh." (tier 1) | **1** | relief; *she noticed* |
| 3:45 | Swarm, safe spot | the dark. A harmless demo stirring from the safe spot (S-WATCH) | 2 | dread: the bomb is shown |
| 4:00 | Swarm | crossing in the dark; freezing through Watching phases | 4-6 sawtooth | suspense, held breath |
| 5:00 | Swarm | a death (moved while watched), respawn, S-DIE-1 | 6 → 1 | "fair" |
| 5:30 | Swarm | at the hatch, still, while they ring him | **7** | the threat is the key |
| 5:45 | Swarm | **solve, then hush:** S-STILL "Oh. They've never done that.", S-NAME "Terry." | 2 (emotion high) | named. Act 1's emotional peak |
| 6:05 | Swarm → doorway | **rest:** the moths drift up; S-RAIN if he lingers; S-EXIT | **1** | warm |
| 6:15 | Rewind, safe spot | R-ENTER (tier 2), R-ASK "Jump if you can hear me", R-YES "Hello, Terry." | 1 | contact |
| 6:40 | Rewind | the arm wakes; the door slams as he nears (R-SHUT) | 4 | a puzzle, not panic |
| 7:30 | Rewind | rewinding with the arm sweeping back at him; the vent's 1.5 s window | **6** | cleverness under pressure |
| 8:10 | Rewind | **solve:** the arm spins down, R-SOLVED "I've wanted to do that for... a while." | — | the aha |
| 8:15 | doorway → Shatter safe spot | **rest:** R-EXIT, SH-ENTER, SH-ODDS ("rounding"), SH-WAIT "could you wait a second?" → he waits → SH-WAITED | **1** | trusted; stillness as a gift |
| 8:45 | Shatter | blasting: loud, physical; SH-BLAST1, SH-BLAST3 (the first laugh) | 5 | power |
| 9:45 | Shatter | collapses and aftershocks; a death (SH-DIE-1) | **8** | danger he caused |
| 10:50 | Shatter | the door's bricks clear: **solve**, the hatch opens | 3 | victory |
| 10:53 | Shatter | **turn 2:** the arch shudders and falls in front of the door. Dust. SH-FALL1 "Watch out—" | **9** | the room fights back |
| 11:00 | Shatter | **the mid-run quiet:** the dust settles round the open green door. SH-WELL, then 3 s of nothing, then SH-MGMT "There isn't any management. There's me." | **1** (emotion high) | the midpoint: it's personal now |
| 11:30 | Infinite, safe spot | SH-EXIT, I-ENTER (K9 slip), I-ODDS | 1 | uncanny calm |
| 11:50 | Infinite | the window, the corridor, the door; I-GAP at the edge | 3 | wonder, a little sick |
| 12:30 | Infinite | **turn 3:** he falls into the chasm, and falls out of the ceiling. I-CAUGHT "Got you. ...The room did that." | 7 → 2 | "she caught me?" |
| 13:30 | Infinite | reads the door, steps, a long fall onto the ledge | **5** | trust in the rule |
| 13:50 | Infinite → doorway | **rest:** I-SOLVED "You looked before you leapt.", I-PORTAL4 "We.", I-EXIT | **1** | "we" |
| 14:15 | Fractal, safe spot | FR-ENTER (K11), FR-ODDS (the "nine" lie); the stone already turning | 2 | vertigo from safety |
| 14:40 | Fractal | islands, glow-means-leave, FR-MOVE | 6 | concentration |
| 15:10 | Fractal | **turn 4:** on the middle island the whole room stops. Silence. FR-ASK, FR-YES "It's been the same afternoon for me." | **2** (emotion high) | stillness in a moving room |
| 15:40 | Fractal | it lurches back into motion; the last crossing; a fall (FR-FALL "Terry! ...Please.") | **8** | the hardest stretch |
| 16:40 | Fractal → doorway | **rest:** the fold slows to a stop, FR-SOLVED "Show-off.", FR-NAME if unplayed, FR-EXIT "We're nearly there." | **1** | close to her |
| 17:10 | Instrument, safe spot | IN-ENTER ("I'm not doing the number"), IN-LISTEN | 1 | hush |
| 17:30 | Instrument | round 1 (lit) → IN-PIANO; round 2 (dimmer) → IN-CONFESS | 3 | listening |
| 18:50 | Instrument | **turn 5:** round 3 is unlit; she hums; he plays by ear | **4** | "I know this tune" |
| 19:30 | Instrument | **solve:** the room plays the hum back with her. IN-SOLVED, IN-NEED "I need you to open it.", IN-WHY | 2 (emotion highest yet) | All Is Lost: the stakes |
| 20:00 | Singularity, safe spot | **rest/reveal:** IN-EXIT, SG-ENTER "Hi. This is where I live.", SG-WHAT, SG-ME, SG-YOU, SG-ASK | 3 | awe, dread |
| 20:40 | Singularity | the first surge (it can't kill yet), SG-SURGE; slabs | 6 | the rules of the end |
| 21:10 | Singularity | hit 1, SG-HIT1 "Again!", hide; a death (SG-DEATH) | **8** | everything at once |
| 22:00 | Singularity | hit 2, SG-HIT2 "...don't stop, don't—" | 9 | almost |
| 22:03 | Singularity | **turn 6:** the dark. All light and sound gone for 1.5 s. Then SG-DARK "Terry? ...I've got it. One more. Go." | 9 → 0 → 6 | dark moment: lost, then held |
| 22:20 | Singularity | hit 3: the unfold. SG-OPEN, SG-HI "Hi, Terry. I'm June." | **10** | the peak |
| 22:35 | Singularity | SG-STOP (laugh), SG-END "One hundred percent. I rounded." | 2 | the end |
| 22:45 | — | 3 s of silence, then the hum played on the piano; the lab report, G-REPORT "June." | **0** | the tail |

**The shape** (one column per beat in the table above, in order, not to time scale; the numbers mark where each room starts and `·` marks a rest):

```
10 |                                                                                                  █     
 9 |                                                  █                                         █     █     
 8 |                                              █   █                     █                 █ █     █     
 7 |                  █           █               █   █       █             █                 █ █     █     
 6 |      █           █       █   █         █     █   █       █         █   █               █ █ █   █ █     
 5 |    █ █         █ █     █ █   █         █   █ █   █       █   █     █   █               █ █ █   █ █     
 4 |    █ █         █ █     █ █   █       █ █   █ █   █       █   █     █   █       █       █ █ █   █ █     
 3 |  █ █ █     █   █ █     █ █   █       █ █   █ █ █ █     █ █   █     █   █     █ █     █ █ █ █   █ █     
 2 |  █ █ █     █ █ █ █   █ █ █   █ █     █ █   █ █ █ █     █ █ █ █   █ █ █ █     █ █ █   █ █ █ █   █ █ █   
 1 |█ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █ █   █ █ █   
 0 +--------------------------------------------------------------------------------------------------------
    1       · 2         · 3           · 4     · 5         · 6       · 7       · 8       · 9
```

**Acts:**
- **Set-up** (rooms 1-2): rules and clues (K1-K5).
- **Catalyst** (room 3): she names him.
- **Fun and games** (rooms 3-4).
- **Midpoint** (room 5): the false victory, then "There's me."
- **Bad guys close in** (rooms 6-7): harder rooms, her slips.
- **All Is Lost** (room 8): "I need you to open it."
- **Dark moment and finale** (room 9).

**Rules the curve follows:**
1. **Every valley gets to about 1** for at least 10 s. Rooms 5 and 9 have long valleys of about 25 s (the midpoint, the
   reveal).
2. **No two neighbouring peaks are the same height.** Rooms 4, 6 and 8 are the drops.
3. **High emotion sits at low intensity:** the name (3), the midpoint (5), the disclosure (7), the confession (8). The
   big lines are never spoken over danger.
4. **The run's highest intensity (9) comes twice, at the midpoint and in the finale's dark moment.** Both turn
   straight into the run's most personal lines.

---

## 3. The rest beat: from a solve to the next room

The rooms are cubes 416 in apart with 192 in half-widths, so the doorway between them is only 32 in deep. There's no
corridor to decompress in. So the rest beat is built from the **end of the solved room**, the **doorway** and the
**safe spot of the next room**, 15-30 s in all:

| Phase | Length | What happens | June | Bed |
|---|---|---|---|---|
| **Solve** | instant | the room's reward sound and image (§4); the hazard stands down within 0.5 s | — | the room's bed drops to 0.25 over 1 s |
| **Hold** | 1.8 s | **nobody speaks.** The room settles visibly. The player takes it in | silent | 0.25 |
| **React** | 2-5 s | June's solve line (dry, pleased, proportionate) | SOLVED | ducked |
| **Exhale** | 4-10 s | the room calms (per room, §4); the chevrons flow; the next room is faintly audible through the open hatch | a rest bark if one's waiting | 0.2 |
| **Threshold** | 1-2 s | stepping through: `Sfx.Arrival` and the title scan (they exist) | — | the old room's bed fades out, the new one's comes in at 0.35 |
| **Arrive** | 8-25 s, his choice | the safe spot: no hazard reaches him; the room shows its danger once, harmlessly; the clock hasn't started | EXIT (n-1), ENTER, ODDS, the room's ask | 0.35 |
| **Engage** | — | his first step out of the safe spot starts the room | — | Build |

**Rules:**
1. **A solved room never kills.** Turn 2 (the Shatter's arch) obeys this: the arch only falls when he's at least 100 in
   from the door, and never on him.
2. **The next room's hazard doesn't start until he engages** (`EngagedAt`, §6.1). He chooses when the rest ends. If
   he never steps out, the hints still don't run (the safe spot already pauses the stall clock).
3. **The safe spot is a save room** (T3): no hazard reaches it, the bed is low, and the danger is in view.
4. **A rest is at least 10 s** (Hold + React + Exhale ≥ 8 s, plus the threshold). The player can cut it short by
   walking straight through. That's allowed: the beats travel with him into the next room's safe spot, since the
   spine queue plays there.
5. **After a death, the respawn is a mini-rest.** The respawn lands in the safe spot. The bed is at 0.2 while he's
   dead, and goes back to 0.35 with `Sfx.Respawn`. June's death line plays at the respawn (it already does), and the
   room's clock restarts when he steps out again (`EngagedAt` is reset on the revive).
6. **Two rests are long, about 25 s:**
   - **the mid-run quiet** in the Shatter's settling dust (SH-WELL → 3 s → SH-MGMT);
   - **the reveal** at the Singularity's door (SG-ENTER → SG-ASK).

   These are the "quiet room-scale moments".
7. **Stories go here.** Barks (C) are only allowed during a rest: Exhale, Arrive, or a breather. The ENTER and ODDS
   spine is already shaped for the Arrive. One small re-trigger each puts I-PORTAL4 ("We.") and FR-NAME ("My name
   isn't Observation") in an exhale.

---

## 4. The rooms, beat by beat

**The template.** Times are seconds from the moment he crosses the hatch (t), or from his first step out of the safe
spot (**E**). Columns:
- **Phase:** Arrive, Tell (the harmless demonstration), Build, Peak, Solve, Hold, React, Exhale.
- **June:** **silent** means a deliberate silence, not just no line.
- **Bed:** the gain applied to the room's loop beds (`RoomShow.Bed`, §6.1).

The SFX are constants in `Code/Sfx.gs`.

### 1. The Cell: Feed it
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-2 | Arrive | black, then the title (opening only) | silent | nothing |
| 2-25 | Arrive | the Cell, still. During C-FEED-INTRO **one ball rolls into a ready-made dent and is swallowed** (it doesn't count) | OP-01..03, C-ODDS, C-FEED-INTRO | `RoomToneSeg` 0.35, `Heartbeat` resting, `FloorGulp` on the demo |
| E | Build | the hunger starts (it's already gated on the safe spot: `Flags & 16`) | C-PUNCH1/6 (comedy is fine at intensity 3) | bed 0.6 |
| E+? | Build, a micro-release | **each ball eaten:** the walls pull back 20 in, the heartbeat skips one beat, a gulp | C-FEED-3 at three | `FloorGulp`, then one missed `HeartbeatFast` beat |
| Danger 0.85 | Tell | the walls lean, the veins go red | C-FEED-NEAR (the first tell only) | `WallGroan`, `HeartbeatFastSeg` ∝ Danger |
| Danger ≥ 0.97 | Peak | **the suck-out: one heartbeat is skipped (0.6 s of nothing),** then the bite | silent | then `Crush` on a kill |
| solve | Solve | five eaten: the walls exhale 60 in over 1.5 s, the veins fade, the heartbeat slows over 3 s and stops | — | `Solved`, `WallGroan` at pitch 0.7 (a sigh) |
| +1.8 | React | | C-SOLVED | ducked |
| +5…12 | Exhale | the room is soft and pink, still. The next room's faint drip comes through the hatch | C-SECRET / a bark if waiting | bed 0.2 |

### 2. The Flood: Air (turn 1)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-10 | Arrive | a dry floor. The valve glows high on the far wall, and the etched seams run all the way to the ceiling (the hindsight clue) | C-EXIT, F-ENTER, F-ODDS | `RoomToneSeg` 0.35, slow `Bubbles`-style drips |
| E+2 | Tell / Build | the ceiling hatch opens: the torrent. Spectacle, little danger | F-2006 (a bark: Peril is still 0) | `TorrentSeg` 0.7 |
| E+25 | **Turn 1** | at about 110 in (chest height) **the pour sputters and stops** over 1 s. The surface settles flat and the light calms. 4 s of drips | **silent** (she lets him believe it) | the torrent segments stop; only drips, `Splash` small |
| E+30 | Build | the ceiling hatch **slams fully open**, and the pour comes back at 1.5× | F-RISE "It's not stopping this time." | `HatchOpen` loud, `SplashBig`, `TorrentSeg` 1.0 |
| E+30-60 | Build | the water rises; he floats; the valve comes into reach | F-FLOAT1, F-VALVE | bed 0.9 |
| E+60-85 | Peak | the air gap; Breath; the muffle | F-UNDER / F-DEEP (she speaks *at* the peak only to warn) | `UnderwaterSeg` crossfaded by `under` |
| solve | Solve | the valve: the floor hatch drops open, the drain roars, the torrent cuts | — | `Valve`, `ValveThud`, `Solved`, `Drain` (a loud release: right for this room) |
| +1.8 | Hold → React | he sinks with the water | F-SOLVED "Breathe." | the drain is ducked |
| +5…15 | Exhale | the water drains for about 8 s; a wet floor, drips, the light dancing | F-HATE if still, F-SECRET | `Drain` tail, `Surface`, drips; bed 0.2 |

*Why turn 1 is fair:* the seams to the ceiling and the valve at 250 in are visible from the safe spot. The room told
him it would fill. It teaches, early and cheaply, that **relief can be false**, which turn 2 cashes in.

### 3. The Swarm: Don't move while they watch
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-8 | Arrive | the dark, the drifting lights | F-EXIT "...Huh." (tier 1), S-ENTER, S-ODDS | `WingsSeg` 0.25 |
| ~8 | **Tell** (harmless) | **one demonstration Stirring then Watching while he's in the safe spot** (it adds no Agitation there). The bomb is shown (T4) | S-WATCH "Be furniture." | `WingsChoirSeg` swell, then Watching |
| after the demo | Arrive | the cycle holds in Asleep until he steps out | | bed 0.25 |
| E+2.5 | Build | the first live Stirring catches him mid-room. Freeze | silent (he knows the rule) | choir swell |
| Watching | Peak, ×n | **beds drop to 0.1; only `WatchPulse` at 2 Hz. His own footsteps are left unducked, so they're the loudest thing in the room** | silent | `WatchPulse`; `Footstep` at full |
| Asleep again | micro-release | the lights fall out of phase, the murmur returns | S-RAIN / S-BARK only if Rest | `WingsSeg` 0.4 |
| at the hatch | Peak | still through a Watching phase: they ring him, the plate fills | S-PLATE at half | `Settle` as the rings close |
| solve | Solve | the plate breaks into moths; the hatch opens **quietly** | — | `GlassShatter` 0.5, `Solved` 0.5 (`SolveVolume`, §6.1) |
| +1.8 | Hold | the swarm settles round him; the room is hushed | silent | `Settle`; bed 0.15 (Intimate) |
| +2-12 | React | the name, in near-silence | S-STILL → S-NAME → S-NAME2 | Intimate |
| +12… | Exhale | the moths drift up into the dark; the room lightens a little | S-RAIN if he lingers | bed 0.2 |

### 4. The Rewind: The door was open a moment ago
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-14 | Arrive | the arm stands still. **R-ASK plays in the safe spot**, and the arm waits until its 8 s window closes | S-EXIT, R-ENTER (tier 2), R-ODDS, R-ASK → R-YES "[surprised] Huh. ...Hello, Terry." | `RoomToneSeg` 0.35 |
| max(E, ask + 8) | Build | the arm spins up | | `ArmMotorSeg` rising, bed 0.6 |
| near the door | Tell | the vent hisses for 1 s, then the crate slams the door | R-SHUT | `VentHiss`, `CrateSlam` |
| rewinding | Build, a minor twist | the room runs back. **The arm sweeps at him backwards from the other side** | R-HOLD1, R-SAME, R-ME | `RewindStart`, `RewindLoopSeg`, `ArmSwingRev`, reversed impacts |
| released, door open | Peak | the vent hisses: a 1.5 s window. **The arm's bed is not scheduled across the window: the hiss stands alone** | silent | `VentHiss` alone (pre-hush) |
| solve | Solve | through the door: the arm spins down | — | `Solved`, `ArmMotor` at pitch 0.6 → off |
| +1.8 | React | (he's already in the doorway) | R-SOLVED "...a while." | |
| → room 5 | Exhale + Arrive | the Shatter's safe spot is the exhale | R-EXIT | |

### 5. The Shatter: Dig out the door (turn 2: the midpoint)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-15 | Arrive | dust motes, still walls. **The room is dead calm until he's waited or moved after SH-WAIT**: no aftershocks, no dust | SH-ENTER, SH-ODDS ("rounding"), SH-WAIT → SH-WAITED / SH-NOWAIT | `RoomToneSeg` 0.3 |
| E | Build | SH-FIND at 15 s | SH-FIND | bed 0.5 |
| blasts | Build | the loudest room | SH-BLAST1, SH-BLAST3 (laughing *with* him: benign) | `Shockwave`, `BrickHit`, `Collapse`, `Debris` |
| every 20 s | Tell → Peak | an aftershock: **0.5 s pre-hush (the debris tails stop),** then a 1.5 s rumble and the drop | SH-NEAR after a near-miss | `Rumble`, `Crack` |
| solve | Solve | the door's cells are clear: the hatch opens, green through the dust | — | `Solved` |
| +1.8 | Hold | **silent**: dust only. He thinks it's over | silent | bed 0.2 |
| +2.5 | **Turn 2** | if he's ≥ 100 in from the door: **the arch shudders (1.5 s, dust from the arch) and falls *in front of* the door.** The doorway stays clear (rubble mustn't block it). Dust fills the room. A camera shake | SH-FALL1 "[startled] Watch out— ...You're fine. I wasn't worried. I was logging." (if not played yet; that's the tier-3 cue) | `Rumble` → `Collapse` + `BrickThud` + `Debris`; then **all beds 0** |
| +6…10 | Hold | the dust hangs and slowly settles; the green door glows through it | silent | `Debris` tails, then nothing |
| +10 | React | | SH-WELL "That was... well done." | Intimate |
| +3 s silence | **The mid-run quiet** | nothing moves | SH-MGMT "There isn't any management. [quietly] There's me." | Intimate, bed 0.1 |
| +… | Exhale | the dust floor, the open door | | bed 0.15 |

*If he walks straight through the door after the solve* (a fast player), the turn is skipped and SH-WELL and SH-MGMT
play in room 6's safe spot instead. *Why it's fair:* the arch has visibly hung over the door since the bricks came out,
dust trickling. This is the false victory at the midpoint (T5). The danger he made comes down once more, it misses,
and June shows her first worry.

### 6. The Infinite: Read the door (turn 3)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-12 | Arrive | the window, the standing door, the chasm. The chasm's fog **glows faintly in the portal's colour** (the hindsight clue) | SH-EXIT, I-ENTER, I-ODDS | `PortalHumSeg` 0.3, `VoidWindSeg` by distance to the edge |
| E | Build | the corridor, the window, the door's view | I-SELF, I-GAP, I-WINDOW | bed 0.5 |
| first fall in the gap | **Turn 3** | Peril, the fog closes in for 1.2 s… then **he falls out of the ceiling twin over the entry side** and lands hard. Once per run (`Caught`) | silent for 1 s, then **I-CAUGHT** (new) "[breathless] Got you. [pause] ...The room did that. Not me. [quickly] The room." | `FallWindSeg`, `VoidDrop` → `PortalWhoosh`, `LandHard`, then 1 s of nothing |
| later falls | — | they kill (I-DIE-1 at the respawn) | I-DIE-1 | `DeathSting` |
| the step | Peak | reads the view, steps, falls 250 in onto the ledge | silent during the fall | `Portal`, `FallWindSeg` |
| solve | Solve | lands on the ledge | — | `LandHard`, `Solved` |
| +1.8 | React | on a ledge over the void | I-SOLVED "You looked before you leapt." | |
| +… | Exhale | the void wind fades | I-PORTAL4 "We. ...We should keep moving." (the first "we", re-triggered here if not played) | bed 0.15 |

*Why it's fair and not a free pass:* the first fall shows the room's own rule (the door drops you from above) and costs
the same 1.6 s as a respawn. It doesn't solve anything. It's June acting for him, and denying it (K9). The catch is
**set-up 1** of the "holding" thread (§5).

### 7. The Fractal: Read the fold (turn 4)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-12 | Arrive | the stone turning across the pit, seen from the pier | I-EXIT, FR-ENTER (K11), FR-ODDS (the lie) | `FractalDroneSeg` 0.35 |
| E | Build | the islands take turns; glow means leave | FR-ON, FR-MOVE | `FoldHum` riser 1 s before each turn, `StoneGrindSeg` while turning |
| on island B during a hold (or E+25 s) | **Turn 4** | **the fold stops.** The clock freezes, the core stops breathing, the glows go steady. The drone falls to nothing over 2 s. The only moving thing in the run, still | FR-ASK "Can I tell you something? Jump if yes." → FR-YES / FR-NO | **silence**: Intimate, bed 0 |
| the line + 2 s | Turn 4, the end | **it lurches back:** a grind, the drone back at full, then the next turn after its normal 1 s glow | silent | `StoneGrind` at 1.0 |
| the last crossing | Peak | island C to the exit pier | FR-FALL "[gasps] Terry! ...Please." on a near-miss | bed 0.9 |
| solve | Solve | the exit pier. **The fold slows to a stop over 2 s** (the room exhales by standing still) | — | `Solved`, a long `StoneGrind` tail, the drone fades out |
| +1.8 | React | | FR-SOLVED "Show-off." | |
| +… | Exhale | the still sponge, the core breathing slowly | FR-NAME / FR-FUDGE if unplayed (rest barks) | bed 0.2 |

*Why it's fair:* the freeze only *removes* danger, and the restart is telegraphed like every other turn. It's also the
standing-jump fix for FR-ASK (PUZZLE_RESEARCH §7.2): he's on still ground when she asks. It's **set-up 2** of the
holding thread: she can hold a room.

### 8. The Instrument: Play it back (turn 5: the trough)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-15 | Arrive | warm light, silent walls | FR-EXIT, IN-ENTER, IN-LISTEN | almost nothing: `LampHumSeg` 0.15 |
| round 1 | Build (gentle) | 3 notes, each lit as it sounds | IN-NOTE1, IN-WRONG | `HumPad` phrase, `Marimba`/`Piano` strikes |
| round 1 done | micro-release | | IN-PIANO "My dad's piano." | |
| round 2 | Build | 4 notes; **the lights are half as bright** (the hindsight set-up for round 3) | | |
| round 2 done | micro-release | | IN-CONFESS "I'm in the next room." | Intimate |
| round 3 | **Turn 5** | **no lights.** She hums the 5-note phrase, and it **is the hold-music hum** from room 1 (C-IDLE1). He plays by ear | the phrase as `HumPad` (or her hum) | **beds 0**; only the hum |
| wrong notes | Peak (low) | coral; it burns only after 3 wrong notes in a round | IN-BURN | `WallGrow`, `Sizzle` |
| solve | Solve | **the room plays the whole tune back** with her humming, and the coral recedes. **No `Solved` chime here: the hatch opens on the tune's last note** | — | `PianoSoft` melody, `HatchOpen` on the last note |
| +1.8 | React | | IN-SOLVED "That's his tune. ...Thank you." → IN-NEED → (3 s) IN-WHY | Intimate |
| +… | Exhale | the coral gone, the walls warm | | bed 0.15 |

Deaths never interrupt IN-CONFESS, IN-NEED or IN-WHY: lines wait for the respawn (PUZZLE_RESEARCH §7.2). This is the
run's **trough** (intensity 4) and its emotional high before the end.

### 9. The Singularity: Hit it, then hide (turn 6)
| t | Phase | What happens | June | Audio |
|---|---|---|---|---|
| 0-30 | **Arrive / the reveal** | he's at the door; the hole turns slowly; the surges are off; the room is huge and slow | IN-EXIT, SG-ENTER "Hi. This is where I live.", SG-WHAT, SG-ME, SG-YOU, SG-ASK | `HoleDroneSeg` 0.4, `ClockFlicker`; the voice dry and close (Intimate) |
| after SG-ASK | Tell (harmless) | the first surge: **its tell starts after SG-SURGE plays**, and it can't kill (Peril capped at 0.8) | SG-SURGE "Hold onto something." | `SurgeRise` 1.5 s → `Pull` |
| E… | Build | punch through the gap, hide behind a slab | SG-BLOCK on a blocked punch | `SparkThud`, `ShelterSeg` while sheltered |
| hit 1 | Peak | the surge 1.5 s later is lethal from now on | SG-HIT1 "[gasps] Again!" | `HorizonHit`, `SurgeRise` |
| a death | — | | SG-DEATH "No— There you are." (at the respawn) | `DeathSting` |
| hit 2 | Peak | | SG-HIT2 "...don't stop, don't—" (cut off by the turn) | `HorizonHit` |
| hit 2 + 0 | Turn 6, the tell | **a long tell: 2.5 s.** The drone drops an octave, the ring flares, the debris tightens | silent | `SurgeRise` stretched |
| +2.5 | **Turn 6: the dark** | *if he's sheltered:* **every light and every sound goes for 1.5 s.** The only total silence in the game: all beds, the GPU hum, and one-shots. Then the light comes back slowly. He's still behind his slab, the disk is thin, and the gap is wide and facing him. *If he's not sheltered:* a normal lethal surge | silent | **0**. Then `HoleDroneSeg` back at 0.3 |
| +4.5 | Turn 6, held | **the surge after hit 3 is off.** She's holding it | **SG-DARK** (new) "[whispers] Terry? [pause] ...I've got it. One more. Go." | Intimate |
| hit 3 | **Peak 10** | the unfold: light floods in | SG-OPEN "Oh, it's bright out here." | `Unfold` (the one bright sound) |
| +1.5 | Peak | | SG-HI "Hi, Terry. I'm June." | Intimate, bed 0 |
| +2 / +2.5 | the end | | SG-STOP (the last laugh: benign, T8), SG-END "I rounded." | |
| +3 s | the tail | silence, then **the hum played once on the piano**, slowly; the lab report fades in under it | G-REPORT "...June." as she signs | `PianoSoft` melody |

After the unfold nothing can hurt him (the pull is gone). If he died during SG-HIT2, the turn waits for the next hit
2 (it's kept with `Hits`). SG-HOLD (the 4-death assist) still applies before hit 2.

---

## 5. The turns

| # | Room | The turn | Kind | Fair in hindsight because | Story tie | Adds |
|---|---|---|---|---|---|---|
| 1 | Flood | the pour stops at chest height, then comes back harder | a rule changes (false relief) | the seams run to the ceiling; the valve is high | F-RISE gets its moment | a pour schedule (one pause) |
| 2 | Shatter | after the solve the arch falls (never on him) | false victory, the room fights back | the arch has hung there since the dig, trickling dust | **midpoint**: her first worry (SH-FALL1), then "There's me" | one scripted aftershock |
| 3 | Infinite | the first fall into the chasm drops him out of the ceiling | a fake-out death | the fog glows in the portal's colour; the door already drops you from above | June saves him, then denies it (K9) | `Caught` flag, 1 line |
| 4 | Fractal | the moving room stops while she asks her question | a rule changes (the one constant stops) | it stops when she starts speaking; it restarts with the normal tell | she can hold things; the disclosure lands in stillness | freeze the clock |
| 5 | Instrument | round 3 has no lights; it's the hum | a rule changes (sight → ear) | round 2's lights were dimmer; the tune was heard in room 1 | **K3 paid** as gameplay | a light gain per round |
| 6 | Singularity | after hit 2 the hole takes all light and sound; then she holds it | the dark moment, a fake-out | the long tell; it only happens behind a slab | **pay-off**: she holds the hole as she held the Fractal | a blackout, 1 line |

**Threads they build:**
- **"Holding":** room 6, she catches him (secretly); room 7, she holds the room (openly); room 9, she holds the hole
  (for him), and then **he opens her door**. The reciprocity of P5, made physical.
- **"False relief":** room 2 teaches that relief can lie (cheaply: it's a fill pause). Room 5 cashes it in at the
  midpoint. Room 9's blackout is the last lie, and the one that turns out to be safe.
- **"June surprised":** these already exist and need protecting with silence: R-YES "[surprised] Huh. ...Hello,
  Terry.", S-STILL "They've never done that.", and SH-FALL1. The odds line is the running gag of her being wrong
  (6% → "one hundred percent. I rounded.").

**Limits:** at most one surprise per room. None in rooms 1, 3, 4 (those rooms are suspense). No turn adds a solve
condition or a skippable step, and a fast player who walks out early simply misses turns 2 and 3.

---

## 6. Implementation hooks

### 6.1 The framework (`RoomShow.gs`: the lead)
```csharp
/// The room's pacing phase, for audio and the narrator: 0 Arrive (safe spot, not engaged), 1 Build, 2 Peak (Peril > 0.6),
/// 3 Hold (1.8 s after SolvedAt), 4 Exhale (solved, after Hold), 5 Dead (the visitor is dead in here).
[State] public int Pace;
/// His first step out of the safe spot in this life (-100 = not yet; reset on revive). Rooms start their hazard clocks here.
[State] public float EngagedAt = -100;
public bool Engaged => EngagedAt > -50;
/// The bed gain (0..1, eased ~1 s) for Pace: Arrive 0.35, Build BuildBed (per room, default 0.6), Peak 1, Hold 0.25,
/// Exhale 0.2, Dead 0.2; times 0.15 while the narrator is Intimate; times the hush. Multiply every Seg2D bed by it.
public float Bed;
protected virtual float BuildBed => 0.6f;
/// A scheduled silence: Bed returns `level` between from and to. Seg2D beds update per 2 s segment, so schedule hushes
/// at least 2 s ahead (every room knows its next lethal event), or use a GPU-synth layer for an instant cut.
protected void Hush( float from, float to, float level = 0.1f );
/// Leaky integral of Peril (tau 20 s). Above 8, one 6 s breather (CanEscalate false), at most once per 60 s, only after the
/// room's first death in this visit.
[State] public float Strain;
public bool CanEscalate;
/// A rest: solved, or every living visitor in the safe spot, or Peril < 0.1 for 5 s. The narrator's barks wait for it.
public bool Rest;
/// Solve()'s chime volume (0 = the room plays its own reward instead: room 8).
protected virtual float SolveVolume => 0.9f;
/// The visitor is dead in here: the hazard pauses, Bed 0.2 (the world holds its breath).
```
- **Pace changes go into the beat log** (`*_beats.txt`), with Peril and Bed. Then `tools/playthrough.mjs --rooms 1-9
  --no-video` prints the **real curve**, and a `--check-pace` flag fails it if:
  - two peaks (Peril > 0.6) are less than 10 s of rest apart across a solve;
  - June speaks a B or C line during Peril > 0.6 (other than tells, warnings and near-misses);
  - a solved room kills.
- **`Mood.z` = Intimate** (Narrator → `Room.SetMood( duck, warmth, intimate )` → `RoomShow.Intimate`): beds ×0.15, and
  non-essential one-shots ×0.6 (ball bounces, debris). His own body sounds stay.

### 6.2 The narrator (`Narrator.gs`)
- **The held breath:** a SOLVED line (C-, F-, R-, I-, FR-, IN-SOLVED), and S-STILL and SH-WELL in their rooms, waits
  until `SolvedAt + 1.8` (a `NotBefore`, not the `Gap`).
- **Silent at the peak:** while `Peril > 0.6`, only first-tell lines, warnings (F-DEEP, SG-PULL) and spine A lines play.
  B lines wait, and are dropped after 2.5 s as now. C lines wait for `show.Rest`.
- **Barks only in rests:** C priority needs `show.Rest` (it already needs `BarkQuiet`).
- **Intimate lines** (sets Mood.z for their length): S-NAME, SH-MGMT, FR-YES, IN-CONFESS, IN-NEED, IN-WHY, SG-ENTER,
  SG-ME, SG-YOU, SG-DARK, SG-HI, SG-END, G-REPORT.
- **New lines (2):**
  - **I-CAUGHT** (B, room 6, the catch, tier 3): "[breathless] Got you. [pause] ...The room did that. Not me.
    [quickly] The room." Cites P4, P27 K9, P5.
  - **SG-DARK** (A, room 9, the dark, tier 4): "[whispers] Terry? [pause] ...I've got it. One more. Go." Cites P5,
    P8.

  Add both to STORY.md's tables and generate them with the other lines.
- **Re-triggers:**

  | Line | New trigger |
  |---|---|
  | F-RISE | the Flood's restart after the false stop (turn 1) |
  | SH-WELL | 4 s after the arch's dust settles (or 4 s after the solve, if the turn was skipped) |
  | I-PORTAL4 | also: after I-SOLVED, if not played yet |
  | FR-ASK | on island B during a hold, or E + 25 s; the Fractal freezes while it and its answer play |
  | IN-PIANO / IN-CONFESS / IN-NEED | gated on rounds 1 / 2 / 3 |
  | SG-SURGE | plays *before* the first surge's tell, which waits for it |

- **Death lines** stay at the respawn, at least 0.4 s after `Sfx.Respawn`.

### 6.3 Per room (the room agents; small changes on top of the puzzles)
| Room | Change |
|---|---|
| **1 Cell** | The demo ball during C-FEED-INTRO (doesn't count). Each eat: walls back 20 in and one skipped heartbeat. Skip one beat at Danger ≥ 0.97 before the bite. On solve: a 60 in exhale over 1.5 s, the heartbeat slows over 3 s and stops, `WallGroan` at pitch 0.7. Beds × `Bed`. |
| **2 Flood** | The pour starts at E + 2, not on entry. **Turn 1**: at about 110 in, Pour → 0 for 4 s (stop scheduling `TorrentSeg`; drips), then `CeilingHatch` to full with `HatchOpen` + `SplashBig` and Pour × 1.5; raise an event for F-RISE. The solve stacks `Valve` + `ValveThud` + `Solved` + `Drain`. |
| **3 Swarm** | One demo Stirring/Watching while he's in the safe spot (no Agitation there), then hold Asleep until E; the first live Stirring at E + 2.5. During Watching, `Bed` 0.1 and `Footstep` unducked. `SolveVolume` 0.5; `GlassShatter` 0.5; hold the settle hush through S-NAME. A breather = one extra Asleep phase. |
| **4 Rewind** | The arm stays idle until max(E, R-ASK + 8 s). Don't schedule `ArmMotorSeg`/`ArmWhineSeg` across the 1.5 s vent window (`Hush`). On solve, the arm spins down: `ArmMotor` pitch 0.6, then off. |
| **5 Shatter** | Calm (no aftershocks, no dust) until E and the SH-WAIT window closes. A 0.5 s `Hush` before each aftershock's rumble. **Turn 2**: at Solved + 2.5 s, if he's ≥ 100 in from the door, a scripted aftershock drops the arch in front of the door (the doorway kept clear; never lethal), then beds 0 until SH-MGMT ends. Raise an event when the dust settles (for SH-WELL). |
| **6 Infinite** | **Turn 3**: `[State] bool Caught` (kept for the run). The first fall below the gap past 250 in warps him out of the ceiling twin over the entry side (Warp) instead of killing him; play `PortalWhoosh`, then 1 s of no sound; raise an event for I-CAUGHT. The chasm's fog is tinted the portal's colour. |
| **7 Fractal** | **Turn 4**: on FR-ASK (the narrator sets a `Holding` flag through Room), freeze `Clock`, stop the core's breath, steady the glows, `Hush` the drone to 0 over 2 s. When it's released: `StoneGrind` at 1.0, and the next turn only after its normal 1 s glow. On solve, ease the clock rate to 0 over 2 s. |
| **8 Instrument** | Light gain per round 1 / 0.5 / 0. The round-3 phrase = the pitches of the C-IDLE1 hum (transcribe them with the `music` pitch estimate in `tools/sfx/process.mjs`). `SolveVolume` 0: the solve plays the full tune on `PianoSoft` and opens the hatch on its last note. Hold the confession through deaths. |
| **9 Singularity** | Surges off until SG-SURGE has played; the first can't kill. **Turn 6**: after hit 2, a 2.5 s tell; if he's sheltered, 1.5 s blackout (screen to black, `Bed` 0, the GPU hum 0, one-shots muted), then the light back over 1 s, the disk thinned, the gap turned towards him, no surge after hit 3; raise an event for SG-DARK. The tail: after SG-END, 3 s of silence, then the hum on `PianoSoft` under the lab report. |

---

## 7. Audio pacing

### 7.1 There's no music, and that's the point
There's no score, and SOUND.md keeps melodic music out of the effects. The beds are the rooms' own loops (`*Seg`
constants), and the GPU hum follows `Danger`. Pacing works with three levers:
- **Bed level** (`RoomShow.Bed`): Arrive 0.35, Build about 0.6-0.9, Peak 1.0, Hold 0.25, Exhale 0.2, Dead 0.2,
  Intimate × 0.15.
- **Scheduled hushes** (`Hush`): a beat of near-silence before a known lethal event (the suck-out, T7). Every room's
  dangers run on clocks the show owns, so it knows 2 s ahead.
- **The theme:** the only melody in the game is June's hum. It's heard idly in room 1 (C-IDLE1), as the wall notes in
  room 8 (IN-NOTES8, round 3, the solve), and once at the very end on the piano. Nothing else may play a tune.

### 7.2 Ducking under June
- Beds and one-shots already duck by `Sfx.Duck( Duck )` (−6 dB) and `DuckLight` (−2 dB). Loops pick up the duck per
  2 s segment and one-shots at their start, since there's no bus (SOUND.md §3). So **June's lines should start into an
  already-quiet moment**:
  - the held breath (1.8 s) is exactly one segment of bed fading before the solve line;
  - the death line waits for the respawn;
  - the spine plays in the safe spot at bed 0.35.
- **Intimate lines** (§6.2) take beds to 0.15 and drop non-essential one-shots. The voice processing already opens up
  towards room 9 (STORY §4). The quieter mix around it makes the closeness audible.
- **Never duck the player's own body during suspense**: footsteps in the Swarm's Watching, breath under water. Hearing
  yourself is the tension.

### 7.3 The deliberate silences
| # | Where | Silence | Motivated by |
|---|---|---|---|
| 1 | the opening | 2 s of black before OP-01 | the lab before the log |
| 2 | Flood, turn 1 | 4 s of drips | the torrent sputtering out |
| 3 | Swarm, Watching | beds 0.1; only the pulse and his steps | they're listening |
| 4 | Swarm, the name | the settle hush through S-NAME | they've settled |
| 5 | Shatter, the midpoint | about 10 s of dust, then 3 s of nothing before SH-MGMT | the dust hanging |
| 6 | Fractal, turn 4 | the drone gone while she asks | the room stopped |
| 7 | Instrument, round 3 | beds 0, only the hum | the lights went out |
| 8 | Singularity, turn 6 | **total: 1.5 s, everything** | the hole swallowed it |
| (9) | the end | 3 s after SG-END, before the hum | the room is gone |

Total silence happens **once** (8). Everything else is "only one thing left", which never sounds like a bug.

### 7.4 The reward sounds (the solve)
`Sfx.Solved` (a lock release under a chime) is the standard reward, at 0.9. Rooms adjust it with `SolveVolume` and
layer their own exhale:

| Room | Solve layer |
|---|---|
| 1 | `WallGroan` at pitch 0.7 (a sigh) |
| 2 | `Valve`, `ValveThud`, then the `Drain` roar |
| 3 | `GlassShatter`, `Solved` both at 0.5, then `Settle` |
| 4 | the arm's spin-down |
| 5 | `Solved`, then turn 2 |
| 6 | `LandHard` |
| 7 | the `StoneGrind` tail |
| 8 | the tune (no chime) |
| 9 | `Unfold` |

---

## 8. Checklist for the routing

1. **The lead:**
   - RoomShow: Pace, EngagedAt, Bed, Hush, Strain/CanEscalate, Rest, SolveVolume, Intimate;
   - Pace in the beat log and `--check-pace`.
2. **The narrator:**
   - the 1.8 s held breath;
   - silent at peaks;
   - barks only in rests;
   - Intimate lines;
   - I-CAUGHT and SG-DARK (write and generate them);
   - the re-triggers in §6.2.
3. **The rooms:** §6.3, one row each. All of them multiply their beds by `Bed` and start their hazard clocks at
   `EngagedAt`.
4. **Verify:** a full headless pass, then read the curve from the beat log against §2 (valleys about 1, at least 10 s;
   peaks as listed).
