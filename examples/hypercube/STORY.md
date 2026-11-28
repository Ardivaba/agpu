# Hypercube: the story

Terry walks nine rooms. A woman's voice on the intercom logs him like an ant in a jar. He keeps surviving rooms she
calls unsurvivable, and her attention, the rarest thing in the building, becomes the reward for playing well. By room 9
she isn't watching him any more. She's waiting for him.

Research and principles: [STORY_RESEARCH.md](STORY_RESEARCH.md). Each beat cites principles **P1–P29**. The trigger
contract and the Narrator are at the end. Voice files go in `sounds/voice/<ID>.mp3`, and the manifest is
`sounds/voice/manifest.json`.

---

## 1. Character bible

### Who she seems to be: "Observation"
- She's the facility's test supervisor on the intercom. She logs, measures and predicts, and she's bored.
- She treats Terry as a sample. She states his **predicted survival** before each room with absurd precision, and cites
  previous subjects by number in grim footnotes.
- How she talks:
  - "Noted." "Logging that." "Management has been notified."
  - Long subject numbers read out in full.
  - Never his name ("There's a name on the file. I won't be using it.").
- Between lines she hums the same few bars of tuneless hold music.

### Who she is: Dr. June Hale
- June is a physicist. She designed the Hypercube: nine rooms folded into the space of one, a building bigger inside than
  out.
- The ninth fold was meant to fold a room into a point. It worked, with her inside it.
- She has been sitting at the edge of the singularity ever since. Near the horizon, time runs slow:
  - For June, it has been **one afternoon**.
  - Outside, the facility's automation has run years of test subjects through her rooms.
  - She found the intercom, and from her side the subjects flash past in seconds: blurs, "flickering". **Four thousand
    one hundred and sixteen of them, this afternoon.**
- Playing Observation is how she copes. The protocol is the only thing in the building that still works, and treating
  subjects as data hurts less than watching people.
- Terry is different:
  - He survives.
  - The deeper he gets, the nearer he comes to the horizon, and the more his time slows to match hers. **He comes into
    focus**, physically and personally.
- Room 9's horizon can only be opened from outside. She built it soft, like the Cell's walls, on purpose: you punch
  through it. Every hole Terry punched in room 1 was rehearsal.
- She put her life into the rooms, the way designers do:
  - the flood that filled her street the summer she learned to float;
  - the starlings over the pier;
  - her dad's piano, with the flat F, in the Instrument's walls.

### Voice and comic engine
- **Dry, alto, unhurried, precise.** A clever person on a long shift: warmth buried under procedure.
- **Comedy comes from indifference first** (P10: distance makes grim things funny), then statistics losing to
  Terry (P11), then teasing *with* him (P6).
- **Understatement.** The event is the setup and she's the flat tag (P12–3–3–4–4). She speaks 0.4–0–1.8 s *after* the event, so
  the player reacts first.
- **Not GLaDOS, not anyone:**
  - She's human, not a machine.
  - She never threatens, never bribes, never promises a reward.
  - She isn't menacing. She's bored, then baffled, then caught out caring.
  - Her jokes are about statistics, paperwork and her own slips, never about killing him.

### The relationship dial (measurable)
| Tier | Name | She calls him | Odds are… | Her register |
|---|---|---|---|---|
| 0 | **Specimen** | "the subject", "it", "itself" | contempt, precise | logs, "Noted", hums hold music |
| 1 | **Notices** | "he", then **"Terry"** (once, reluctantly) | irritation: "Recalculating" | a first "huh", a first real reaction |
| 2 | **Curious** | "you", "Terry" | disbelief: "Running it again" | asks questions (the jump channel), reacts to choices |
| 3 | **Invested** | "Terry", **"we"** | rounded "out of respect", then up "for morale" (a lie) | worries, laughs *with* him, slips |
| 4 | **Personal** | "Terry", "we", "you" softly | withheld: "I don't want to know it" → "one hundred percent. I rounded." | discloses, needs him, no logging voice at all |

The logging words ("Noted", "Logging", "Subject") end by room 5. "Observation" is dropped in room 7: "That's a sign on a
door."

---

## 2. Reward design: her attention is the reward

### Closeness meter (Narrator state)
- **Interest** (a float) earns points:

  | Event | Points |
  |---|---|
  | Survived a room (left through the next hatch) | +1 |
  | Near-miss survived (the room's `Peril` > 0.8, then < 0.3 within 4 s) | +1 |
  | Kindness or doing what she asked: came up from the water, answered by jumping, waited for her | +1 |
  | Hidden achievement (an X line) | +1.5 |
  | Death, at tier ≥ 2 (her worry grows) | +0.25 |

- **Tier** comes from Interest (thresholds 2 / 4 / 6.5 / 9), clamped per room:

  | Room | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
  |---|---|---|---|---|---|---|---|---|---|
  | **Floor** | 0 | 0 | 1 | 2 | 2 | 3 | 3 | 4 | 4 |
  | **Cap** | 0 | 1 | 1 | 2 | 3 | 3 | 4 | 4 | 4 |

  - The floor means the story always progresses, even on the autopilot tour.
  - The cap means nobody hits "personal" in room 2.
  - What the player *earns* is **when and how** each step lands: early, on his own act and with a cue, instead of the
    exit-line fallback. He also earns the hidden lines (P15, P18).
- **Tier-up cue** (P15, P18: make it felt):
  - a soft two-note chime in the key of her hold-music hum (Narrator `OnAudio`);
  - for 3 s, the room's light warms by one step and the screen grade warms 3% (Narrator draw, plus `Room.Glow` reading
    `Narrator.Warmth` if the lead agrees).
  - The grade stays slightly warmer per tier: the building is literally warmer by room 8.

### The reward ladder
| Achievement (gameplay) | Tier 0 reaction | Tier 2 reaction | Tier 4 reaction | Closeness step |
|---|---|---|---|---|
| Survive a room against her odds | "The odds were wrong. I'll fix the odds." | "Both directions." (dry pride) | "Thank you for getting this far." | +1 |
| Near-miss | "Survived. Recalculating." | "That's not possible. Running it again." | "[gasps] Terry! …Don't do that. Please." | +1 |
| Die | "Statistically, that was expected." | "Recalculating. Oh, you're back." | "[shaky] There you are." | 0 / +0.25 |
| Do what she asked | (she doesn't ask yet) | "Huh. …Hello, Terry." | "Again! It's working." | +1 |
| Kindness (wait, don't punch, stand still) | "Odd subject." | "You waited. Nobody waits." | (the finale is the kindness) | +1.5 |
| Off-script (go back, spectate, autopilot) | "Bold." / "Relatable." | "You came back? Nobody comes back." | "I've got all afternoon. Literally." | +1.5 |

### Firsts (each happens once, gets the cue, and is never repeated in that form; P15)
| First | Line | Room | Earned by |
|---|---|---|---|
| first "huh" | F-EXIT | 2 | surviving 0.8% |
| first "you" | F-DEEP | 2 | staying under water too long |
| first time she uses his name | S-NAME | 3 | standing still until the swarm settles (fallback: S-NAME-LATE at the exit) |
| first question to him | R-ASK | 4 | being in the Rewind room |
| first "hello" | R-YES | 4 | answering by jumping |
| first worry | SH-FALL1 | 5 | the first wall coming down near him |
| first laugh | SH-BLAST3 | 5 | blasting three times |
| first "well done" | SH-WELL | 5 | bringing a wall down and surviving it |
| first "we" | I-PORTAL4 | 6 | going through portals |
| first "please" | FR-FALL | 7 | a near-fall |
| first time she needs him | IN-NEED | 8 | reaching room 8 |
| her name | SG-HI | 9 | opening the horizon |

---

## 3. The arc: beat chart

The odds line is the barometer (P13, P19): **6% → 0.8% → 0.03% → "depends which way" → "rounding, out of respect" →
"does it matter?" → "ninety… nine, for morale" → "I don't want to know it" → "one hundred percent. I rounded."**

| Room | Showcase = experiment | Tier in → out | Pronoun | Comedy | Tension → relief | Firsts | Clues |
|---|---|---|---|---|---|---|---|
| 1 Cell | soft walls, the floor eats balls | 0 → 0 | it, the subject | **high** (indifference) | walls close in (bang) → "Recalculating" | — | K1, K2, K3, K4, K14 |
| 2 Flood | GPU fluid, buoyancy | 0 → 1 | the subject → **you** (slip) | high | drowning → "for the data" | huh, you | K5 |
| 3 Swarm | 100k flocking creatures | 1 → 1 | he → **Terry** | high | swarmed → they *settle* | name | K6 |
| 4 Rewind | everything runs backwards | 2 → 2 | you, Terry | medium-high | low tension, curiosity | question, hello | K4, K7, **K8** |
| 5 Shatter | brick walls collapse | 2 → 3 | Terry | medium (with him) | collapse → laugh → **midpoint** | worry, laugh, well done | **K2 paid** |
| 6 Infinite | bigger inside, portals | 3 → 3 | Terry → **we** | medium | uncanny → "we" | we | K9, K10 |
| 7 Fractal | walk on a morphing fractal | 3 → 4 | we | medium-low | falling → "please" | please | K11, K12, K1/K4 told |
| 8 Instrument | collisions play notes | 4 → 4 | Terry, we | low, warm | none: vulnerability | need | K3 paid, K13 |
| 9 Singularity | a black hole eats the room | 4 | Terry, I | low, then the last laugh | pull → open → **peak, then end** | her name | K1, K4, K14 paid |

**Comedy density** falls as closeness rises: about 80% jokes in room 1, 50% in room 5, 20% in room 8. Two jokes are kept
for the end (P14, P29). **Midpoint:** room 5, SH-MGMT (P28). **Peak:** SG-HI. **End:** SG-END (P29).

### Clues (each works as a joke first and a fact after; P27)
| ID | Clue | First read | After the reveal |
|---|---|---|---|
| K1 | "Subject four thousand one hundred and seventeen. This afternoon." | bureaucratic boredom | literally one afternoon of her time |
| K2 | "Management has been notified." | passive-aggressive procedure | there's no management (paid in room 5) |
| K3 | the hold-music hum | a bored employee | her dad's piano tune (paid in room 8) |
| K4 | "Lovely afternoon out there. …I assume." / "Still afternoon." | small talk | her time has stopped; she can't see outside |
| K5 | "I hate this room. Professionally." | grumpy staff | the flood of her childhood |
| K6 | "From underneath they sound like rain. …I read that somewhere." | trivia | she stood under the starlings as a girl |
| K7 | "You keep going back to the same second. I know the feeling." | a quip | she's stuck in one second |
| K8 | "That doesn't work on me, by the way. I've tried." | a joke about rewinding a voice | she's tried to undo the accident |
| K9 | "I designed it that— It was designed that way." / "I used to stand where you're standing." | a slip | she's the architect |
| K10 | "If you see someone else in the window… wave." | a creepy joke | she's in there (environmental, see §7) |
| K11 | "The others flickered. You've stopped flickering." | odd | time dilation: he's reaching her time |
| K12 | "My name isn't Observation. That's a sign on a door." | a quip | she has a name; she'll tell him |
| K13 | "The F was always flat." | an oddly specific complaint | it's her dad's piano |
| K14 | "The walls are the one part that was built properly. Punch away." | contempt for the facility | the horizon is built the same way; punching is the key |

---

## 4. Audio tags and delivery
- Model `eleven_v4`, stability 0.4, similarity 0.75, 3 takes per line, scribe check ≥ 0.92, take nearest the median
  length, silence trimmed (narration.md).
- At most 2 emotion tags per line; `[pause]` and `...` carry timing. CAPITALS mark stress (rarely; she's flat).
- Numbers are spelled as words. "Terry" is fine as written.
- **Hums** (C-IDLE1, IN-NOTES8) have no words, so they skip the STT check and are picked by length.
- **Intercom processing** (baked into the files, by tier/room). This is an audio storytelling device: the filter falling
  away means she's coming closer.

  | Tier / room | Processing |
  |---|---|
  | Tier 0 | narrow band (400–3000 Hz), a little grit |
  | Tier 1–2 | 300–4000 Hz |
  | Tier 3 | 200–7000 Hz |
  | Room 8 | almost full band |
  | Room 9 | **dry and close**: she's in the room |

---

### Subtitles (part of her character)
- **The look:**
  - White text with a thin black outline and a soft drop shadow, bottom centre, at most 2 rows of about 52 characters.
  - Breaks prefer punctuation and never leave a word alone on a row.
  - Numbers are written the way a lab writes them: "Subject 4,117", "0.8%", "0.000...".
- **The animation:**
  - Each word fades in and settles up 7 px at the moment she says it. Onsets come from scribe word timestamps of
    the final take, aligned to the subtitle's words, so her pauses hold the text.
  - A thin caret draws itself under the word she's saying.
  - The line lingers 0.8 s after she stops, then fades over 0.4 s.
- **The arc:** the style follows the room.

  | Rooms | Text | Label | Extras |
  |---|---|---|---|
  | 1–3 | clinical mono | `16:40 · OBSERVATION`: the stuck clock, clue K4 | a faint scan sweeps each word in |
  | 4–5 | mono | `OBSERVATION` | |
  | 6–8 | a humane sans | "Observation" | a softer caret |
  | 9 | semilight sans | no chrome, just her words | from SG-HI on, the label is **June** |

  Hums show as a quiet *(hums)* cue.
- **How it's built:**
  - The GPU UI kit draws the subtitles from the `OnUpdate` of three components on the Narrator's GameObject,
    `NarratorSubtitles0-2`. Each holds a third of the tables, because the whole set in one pipeline failed to build
    (`vkCreateComputePipelines -13`). Each draws the Narrator's line when it falls in its range: one `Ui.Text` per word, laid out with
    `Ui.MeasureText`, with an SDF outline and a text shadow. The caret is a `Ui.Fill`.
  - The lab rooms use `fonts/RobotoMono-Medium.ttf` (project.json `sgpu.ui.fonts`). The rest use the built-in Roboto.
  - In the lab styles, a word arrives in instrument cyan and cools to white.
  - `Code/NarratorSubtitles.gs` (`Subtitle`) holds each line's text, row break, label, style, and each word's
    character span and onset. It's generated from the manifest and the takes' word timestamps.

### Dialogue pacing (after the playtests: "a constant stream, hard to follow")
Portal's GLaDOS is the reference: sparse, set off by what the player does, with long silences, and never talking over
the action. She is watching *him*. Implemented in Code/Narrator.gs (playback).

- **Budget.** June speaks for at most about 25% of a room's time. Each room keeps its best 3-5 lines plus the hint
  ladder. Lines on timers with no action to hang on are cut (`Narrator.Cut`), and most barks never play. The cut lines
  stay in the script and the voice files: they can come back.
- **Classes and priority:** gate > spine > solve (and warnings) > hint (and answers to her questions) > reaction > bark.
  - **Queue.** It holds two lines (a spine line or a gate may take a third place). A better line pushes out the worst.
  - **Expiry.** A reaction expires 4 s after what set it off, and a warning or a bark after 3 s. Nothing is played late.
    A dropped reaction, warning or bark is stale for good: the rule that asked for it can't bring it back later.
  - **Logging.** Dropped lines are logged (user event 1088, "June dropped" in the beat log).
- **Gates** (`Narrator.IsGate`): the lines a room's play waits on.
  - Room 9's surges and hits start after SG-ASK, so its whole entry chain (SG-ENTER, SG-WHAT, SG-ME, SG-YOU, SG-ASK)
    is gated. Her two questions, R-ASK and FR-ASK, are gates too.
  - A gate is never dropped and never held by the pace or the gap rule: it starts 1 s after the line before it (a
    chain's 2 s), and it may cut a reaction or a bark.
  - The questions come after the room's ODDS line: R-ASK 12 s in, FR-ASK 10 s in. An ODDS line that hasn't started by
    then is dropped. Neither question is asked once the room is solved.
- **Gaps.** After a line ends, the next waits 6 s plus half the last line's length.
  - Only a warning, the room's spine and its solve beat may come 2 s after.
  - A chain (a beat of several lines) keeps 2 s between its lines; the finale has its own longer breaths.
- **The Pace gate** (PACING.md): she reads the room's `Pace`.
  - In the build: only warnings, and short reactions while it's calm (Peril under 0.3).
  - At the peak (or Peril over 0.6): warnings only.
  - In the Hold: nothing.
  - The solve line comes in the Exhale.
  - Barks only in a rest.
- **Arrival.** Whatever was queued in the old room is dropped as he walks into the new one (the room is `Visitor.InRoom`,
  read the tick he crosses the hatch); a line already playing may finish. After 1.5 s of silence comes the arrival
  line: ENTER (room 4's R-ENTER too: "Hold R" comes before he finds it), with its ODDS line chained after it. Room 8
  starts with its instruction instead: IN-LISTEN as round 1's phrase starts, then IN-ENTER chained after it.
  - The arrival line may still start in the build while it's calm. If it hasn't started 10 s after he came in, it's
    lost.
  - Then silence until he steps out (`Engaged`); after that, her lines follow what he does.
- **Every line belongs to a room**, and none starts in another. The solve line and the room's exit line play in its
  Exhale, chained after the solve. If he leaves before they start, they're lost. Once a room is solved, the arrival,
  ODDS and question lines he hasn't heard yet are dropped: the solve beat comes next.
- **Deaths.**
  - She stops at once: a near-silent one-shot on her channel cuts the line with a fade, and its subtitle fades out.
  - The queue keeps only the spine and the gates. A cut spine line of this room is said again from its start, before
    the line it had chained; nothing else is resumed.
  - Silence through the death, the revive, and 1.5 s after he's up.
  - Then at most one line, chosen by what killed him: a new hint tier, the same-cause line, or DIE-1. A death outside
    the puzzle gets her tier's G-DEATH line. It goes first, before anything that waited, and is lost if it can't start
    within 6 s. After it, 6 s of quiet.
- **One voice.** Every line goes through this one queue and plays on her channel (1). A new line only starts once the
  last one has ended, so she's never heard twice at once.
  - `Say` only notes the line. Once a tick, `TakeRequests` queues the tick's requests in order. `Say` is called from
    about a hundred places and the GPU compiler inlines every call, so the queue logic at each call site made the
    pipeline take many minutes to build.
- **Readable subtitles.** One line at a time. Each stays up for at least its reading time (15 characters a second,
  `Voice.Chars`; `Narrator.SubEnd`), and the next line waits until it has faded.
- **Checks** (`tools/playthrough.mjs`, every run):
  - two lines overlapping fails;
  - a line off channel 1 fails;
  - a room's line playing in another room fails. This check takes the room from the script's marks. When the walk
    drifts off the plan, a line can be counted against the wrong room although it played in his room.

## 5. The script

Columns:
- **Pri:** A = spine (queued, always plays); B = reactive (shelf life 2.5 s, dropped if stale); C = bark or idle (droppable,
  once per room, at most 2 barks per room); X = hidden achievement (B priority, +1.5 interest).
- **Tier:** the line plays only at these tiers.
- **Cites:** principles from STORY_RESEARCH.md.

Triggers name the abstract act; §6 maps each onto the rooms' `EvA`..`EvD` events, `Peril`, deaths (`Visitor.RespawnedAt`) and input.
Interest effects are in the trigger column.

### Opening: first meeting (title moment)
The game opens in the Cell with the room's title card. She waits two seconds and lets the room be seen first.

| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| OP-01 | A | game start + 2 s | 0 | [flat] Observation log. New subject in the Cell. | P3 |
| OP-02 | A | after OP-01 | 0 | Subject four thousand one hundred and seventeen. [pause] This afternoon. | P27 K1, P12 |
| OP-03 | A | after OP-02 | 0 | There's a name on the file. [deadpan] I won't be using it. | P7, P3 |

### Room 1: The Cell (Specimen)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| C-ODDS | A | after OP-03 | 0 | Predicted survival: six percent. [pause] The walls get clingy. | P11, P19 |
| C-PUNCH1 | B | first punch (LMB) in room 1 | 0 | Subject is punching the wall. [deadpan] Very scientific. | P10, P12 |
| C-EAT1 | B | `Cell.Events` 0→1 (the floor ate a ball) | 0 | And the floor eats it. ... Noted. | P12 |
| C-PUNCH6 | B | 6th punch in room 1 | 0 | Subject has found a hobby. | P12 |
| C-PUNCH12 | B | 12th punch in room 1 | 0 | The walls are the one part that was built properly. [pause] Punch away. | P27 K14 |
| C-BANG1 | B | first bang (RMB) | 0 | Don't bang on the glass. It upsets the room. | P10 |
| C-PERIL | B | `Peril` (Room.Danger) > 0.7 | 0 | The walls are coming in. [pause] That's on you, specifically. | P19 |
| C-NEAR | B | near-miss, +1 | 0 | Survived. [sighs] Recalculating. | P11, P19 |
| C-MGMT | C | 3rd bang | 0 | Management has been notified. | P27 K2, P13 |
| C-IDLE1 | C | still for 20 s | 0 | [hums] Mm, mm-mm, mm-mm-mm... | P24, K3 |
| C-IDLE2 | C | still for 40 s | 0 | Subject is standing. [pause] Like a lamp. | P12 |
| C-BARK1 | C | 30 s in room | 0 | Lovely afternoon out there. ...I assume. | P27 K4 |
| C-BARK2 | C | 45 s in room | 0 | It's a jar. A cube-shaped jar. [pause] You're the ant. | P10 |
| C-SECRET | X | left room 1 with zero punches | 0 | Didn't punch a single wall. ... Odd subject. | P18, P15 |
| C-EXIT | A | entered room 2, +1 | 0 | Subject has left the Cell. The odds were wrong. [pause] I'll fix the odds. | P11, P17 |

### Room 2: The Flood (Specimen → Notices)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| F-ENTER | A | entered room 2 | 0 | The Flood. [pause] Predicted survival: zero point eight percent. | P19 |
| F-ODDS | A | after F-ENTER | 0 | Subjects aren't buoyant. As a rule. | P12 |
| F-FLOAT1 | B | first float (`Flood.Events` 0→1) | 0–1 | Subject is floating. [deadpan] Subject looks pleased with itself. | P10, P7 |
| F-UNDER | B | `Peril` > 0.4 (head under) | 0 | Subject is underwater. ... Noted. | P12, P10 |
| F-DEEP | B | `Peril` > 0.8 | 0–1 | You can come up now. [quickly] For the data. | P5, P4, P7 (first "you") |
| F-SURFACE | B | after F-DEEP, `Peril` < 0.2 (obeyed, a near-miss), +2 | 0–1 | [exhales] Right. ...Logging that as buoyant. | P8, P14 |
| F-2006 | C | 20 s in room | 0 | Subject two thousand and six tried to drink it. [pause] All of it. | P10 |
| F-BARK | C | 35 s in room | 0–1 | Keep your mouth closed. Basic advice. Nobody takes it. | P12 |
| F-HATE | C | still for 15 s | 0–1 | I hate this room. [pause] Professionally. | P27 K5 |
| F-SECRET | X | left room 2 and `Peril` never > 0.4 | 0–1 | Didn't go under once. [pause] Statistically rude. | P18, P11 |
| F-EXIT | A | entered room 3, +1 → **tier 1 cue** | 0–1 | Subject survived the Flood. Zero point eight percent. [pause] ...Huh. | **P15 first huh**, P3 |

### Room 3: The Swarm (Notices)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| S-ENTER | A | entered room 3 | 1 | The Swarm. One hundred thousand of them. [pause] One of him. | P7 (he), P19 |
| S-ODDS | A | after S-ENTER | 1 | Predicted survival: zero point zero three percent. [pause] Don't run. They like it when you run. | P11 |
| S-RUN | B | sprinting and `Peril` > 0.5 | 1 | Running. Wonderful. [dry] Now they're interested. | P12 |
| S-PERIL | B | `Peril` > 0.8 | 1 | He's in the middle of them. [pause] That's not a great place to be. | P19 |
| S-NEAR | B | near-miss, +1 | 1 | That's... not possible. [pause] Running it again. | P11, P19 |
| S-STILL | B | still for 5 s with the swarm round him (`Swarm.Events` 0→1), +1.5 | 1 | [quietly] Oh. [pause] They've never done that. | P18, P15 |
| S-NAME | A | after S-STILL → **name cue** | 1 | Terry. [pause] ...It says Terry. On the file. | **P7, P15 first name** |
| S-NAME2 | A | after S-NAME | 1 | Fine. Terry. [dry] Don't make it weird. | P12, P4 |
| S-NAME-LATE | A | leaving room 3 if S-NAME never played → **name cue** | 1 | Fine. Terry. You've earned a name. [pause] Barely. | P7, P17 |
| S-RAIN | C | still for 12 s | 1 | From underneath they sound like rain. [pause] ...I read that somewhere. | P27 K6 |
| S-BARK | C | 25 s in room | 1 | They're not birds. Birds would be kinder. | P10 |
| S-EXIT | A | entered room 4, +1 | 1 | Zero point zero three percent. [sighs] I need a new calculator. | P11, P13 |

### Room 4: The Rewind (Curious)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| R-ENTER | A | entered room 4 → **tier 2 cue** | 2 | The Rewind. Hold R, and the room runs backwards. [pause] Mistakes included. | P22 |
| R-ODDS | A | after R-ENTER | 2 | Predicted survival: ...depends which way you're going. | P11, P13 |
| R-ASK | A | 12 s in room, after R-ODDS (a gate: never dropped; not once solved) | 2 | Can I try something? [pause] Jump if you can hear me. | **P1, P23, P5 first question** |
| R-YES | B | jumped within 8 s after R-ASK, +1 | 2 | [surprised] Huh. ...Hello, Terry. | P2, P15 |
| R-NO | B | no jump within 8 s after R-ASK | 2 | No? Fine. [dry] Rude, but fine. | P12 |
| R-HOLD1 | B | first time R is held (`Rewind.Acts` 0→1) | 2 | And back it all goes. [pause] Undo. Isn't that nice. | P22 |
| R-SAME | B | R held 6 s in one go, or 3rd rewind | 2 | You keep going back to the same second. [quietly] I know the feeling. | P27 K7 |
| R-ME | A | after 2 rewinds, or 20 s in room | 2 | That doesn't work on me, by the way. [pause] I've tried. | **P27 K8**, P4 |
| R-UNDO | C | 30 s in room | 2 | What would you undo? [pause] Don't answer. You can't. It's a design feature. | P1, P12 |
| R-STILL | C | still for 15 s | 2 | Still afternoon. | P27 K4, P13 |
| R-NEVER | X | left room 4 without rewinding | 2 | You didn't use it. Either very wise... [pause] or you didn't read the sign. | P18 |
| R-EXIT | A | entered room 5, +1 | 2 | Terry survived the Rewind. [pause] Both directions. | P17 |

### Room 5: The Shatter (Curious → Invested; the midpoint)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| SH-ENTER | A | entered room 5 | 2 | The Shatter. Predicted survival: zero point zero zero zero... | P19, P13 |
| SH-ODDS | A | after SH-ENTER | 2 | I'm rounding. [pause] Out of respect. | **P13 rounding #1**, P17 |
| SH-WAIT | A | 4 s in room | 2 | Terry, could you wait a second? I need to find a number. | **P5 the favour** |
| SH-WAITED | B | stood still for 4 s after SH-WAIT, +1.5 | 2–3 | You waited. [quietly] Nobody waits. | P2, P5, P18 |
| SH-NOWAIT | B | moved during those 4 s | 2–3 | Or don't. That's also data. | P12 |
| SH-FALL1 | B | first wall collapse (`Shatter.Events` 0→1) → **tier 3 cue** | 2–3 | [startled] Watch out— [pause] ...You're fine. I wasn't worried. I was logging. | **P4, P8 first worry** |
| SH-BLAST1 | B | first shockwave (`Shatter.Acts` 0→1) | 2–3 | Oh, good. Make it worse. | P10 |
| SH-BLAST3 | B | 3rd shockwave | 3 | Do it again. [laughs] For science. ...Mostly for me. | **P6 first laugh** |
| SH-NEAR | B | near-miss, +1 | 2–3 | That one had your name on it. [pause] I checked. | P19, P8 |
| SH-WELL | A | `Events` ≥ 1 and `Peril` < 0.2 for 3 s | 3 | That was... well done. [pause] Don't let it go to your head. | **P17 first praise** |
| SH-MGMT | A | 8 s after SH-WELL, or leaving room 5 | 3 | Management has been notified. [long pause] There isn't any management. [quietly] There's me. | **P28 midpoint, K2 paid** |
| SH-BARK1 | C | 20 s in room | 2 | If you're going to be crushed, be quick. It's tidier. | P10 |
| SH-BARK2 | C | 20 s in room | 3 | Don't get crushed. [pause] That's not advice. It's a request. | P10 (distance closing) |
| SH-EXIT | A | entered room 6, +1 | 3 | I've stopped writing "subject." [pause] I don't know when that happened. | P7 |

### Room 6: The Infinite (Invested)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| I-ENTER | A | entered room 6 | 3 | The Infinite. Bigger on the inside. [pause] I designed it that— ...It was designed that way. | **P4, P27 K9** |
| I-ODDS | A | after I-ENTER | 3 | Predicted survival: does it matter? [dry] You keep ignoring it. | P6, P13 |
| I-SELF | B | looks down the endless corridor (EvC) or into the window (EvA) | 3 | The corridor's longer than the room. [pause] I measured. [dry] Twice. | P12, P27 K9 |
| I-PORTAL1 | B | first portal trip (`Infinite.Acts` 0→1) | 3 | You're over there now. Don't think about it. [pause] I did once. Lost a week. | P12, P27 |
| I-PORTAL4 | B | 4th portal trip, or 25 s in room | 3 | Okay, we should— [pause] We. Listen to me. ...We should keep moving. | **P6, P7 first "we"** |
| I-WINDOW | C | 15 s in room | 3 | If you see someone else in the window... [pause] wave. It's polite. | P27 K10 |
| I-STAND | C | still for 15 s | 3 | I used to stand right where you're standing. ...On the plans. On paper. | P27 K9 |
| I-EXIT | A | entered room 7, +1 | 3 | Nobody's seen the sixth room before. [pause] Except me. [quickly] On the plans. | P4 |

### Room 7: The Fractal (Invested → Personal)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| FR-ENTER | A | entered room 7 | 3 | You're getting clearer. [pause] The others flickered. You've stopped flickering. | **P27 K11** |
| FR-ODDS | A | after FR-ENTER | 3 | The Fractal. Predicted survival: ninety percent. [pause] ...Nine. It's nine. I rounded up. For morale. | **P13 rounding #2 (a lie)** |
| FR-ON | B | first step onto the fractal (`Fractal.Acts` 0→1) | 3–4 | It's never the same shape twice. Like a thought you can't stop having. | P1 |
| FR-ASK | A | 10 s in room, after FR-ODDS (a gate: never dropped; not once solved) | 3 | Can I tell you something? [pause] Jump if yes. | P1, P23 |
| FR-YES | B | jumped within 8 s after FR-ASK, +1 → **tier 4 cue** | 3–4 | It's been the same afternoon for me. The whole time. [pause] Every subject. One afternoon. | **P1 disclosure, K1/K4 told** |
| FR-NO | B | no jump within 8 s after FR-ASK | 3–4 | [laughs softly] Fair. I'll tell you anyway. ...Later. | P2 |
| FR-FALL | B | near-miss or fall (`Peril` > 0.8), +1 | 3–4 | [gasps] Terry! [pause] ...Don't do that. Please. | **P8 first please** |
| FR-NAME | C | 25 s in room | 3–4 | My name isn't Observation, by the way. [pause] That's a sign on a door. | P27 K12 |
| FR-FUDGE | C | after FR-FALL or a death | 3–4 | I've been fudging the numbers. [pause] In your favour. Since the Shatter. | P13, P4 |
| FR-EXIT | A | entered room 8, +1 | 4 | Two more. [quietly] We're nearly there. | P6 |

### Room 8: The Instrument (Personal)
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| IN-ENTER | A | entered room 8 | 4 | The Instrument. [pause] I'm not doing the number. I don't want to know it. | **P13 odds withheld** |
| IN-NOTE1 | B | first note (`Instrument.Acts` 0→1) | 4 | [softly] Oh. It's still in tune. [pause] Mostly. The F was always flat. | P27 K13 |
| IN-NOTES8 | B | 8th note | 4 | [hums] Mm, mm-mm, mm-mm-mm... | **K3 paid**, P6 |
| IN-PIANO | A | after IN-NOTES8, or 15 s in room | 4 | My dad's piano. I put it in the walls. [pause] Sentimental. | P1, P4 |
| IN-CONFESS | A | after IN-PIANO | 4 | Terry... I'm not supervising you. [pause] I'm in the next room. I've been in there all afternoon. | **P1 deep disclosure** |
| IN-NEED | A | after IN-CONFESS | 4 | It only opens from the outside. [pause] I need you to open it. ...Please. | **P5 the big favour** |
| IN-WHY | A | after IN-NEED, 3 s gap | 4 | Four thousand one hundred and sixteen people this afternoon. [pause] You're the first one I could see. | P18, P27 K1 |
| IN-BARK | C | 30 s in room | 4 | You're terrible at this. [pause] Keep going. | P6 (teasing with him) |
| IN-EXIT | A | entered room 9, +1 | 4 | Last door. [quietly] Thank you for getting this far. | P2 |

### Room 9: The Singularity (Personal; the reveal, peak and end)
Her voice is dry and close here: no intercom. From SG-ASK on, the Narrator sets `Narrator.Asked = true` and the
Singularity show makes its horizon punchable (§6).

| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| SG-ENTER | A | entered room 9 | 4 | Hi. [pause] This is where I live. | P1, P9 |
| SG-WHAT | A | after SG-ENTER | 4 | Nine rooms in the space of one. That was the idea. [pause] The ninth one folded further than planned. | P27 |
| SG-ME | A | after SG-WHAT | 4 | With me in it. [pause] Near the edge, time goes slowly. One afternoon, for me. | **P27 K1/K4 resolved** |
| SG-YOU | A | after SG-ME | 4 | I don't know how long it's been for you. [long pause] ...Don't tell me. | P4 |
| SG-PULL | B | `Peril` > 0.6 (the pull) | 4 | Careful. Not too close. [pause] Not yet. | P8 |
| SG-ASK | A | after SG-YOU → `Asked` | 4 | You know what to do. [pause] You've been doing it since the first room. | **P13 K14 callback**, P5 |
| SG-ASK2 | C | 12 s after SG-ASK, no hits | 4 | Punch it. It's soft, like the Cell. [pause] I built them the same way. On purpose. | P27 K14 |
| SG-ASK3 | C | 30 s after SG-ASK, no hits | 4 | It's okay if you don't. You got further than anyone. [quietly] That's plenty. | P2 (agency, no guilt) |
| SG-HIT1 | B | first horizon punch (`Singularity.Acts` 0→1) | 4 | [gasps] Again! | P15 |
| SG-HIT2 | B | retired: the second hit is now the dark and SG-DARK (PACING.md, turn 6) | 4 | It's working. Keep going, don't stop, don't— | P23 (written to be cut off) |
| SG-OPEN | A | `Singularity.Events` 0→1 (opened); interrupts | 4 | [breathless] Oh. ...Oh, it's bright out here. | P14 |
| SG-HI | A | after SG-OPEN, 1.5 s gap | 4 | Hi, Terry. [pause] I'm June. | **P29 peak** |
| SG-STOP | A | after SG-HI, 2 s gap | 4 | [laughs softly] You can stop punching things now. | P13, P6, P14 |
| SG-END | A | after SG-STOP, 2.5 s gap | 4 | Predicted survival: one hundred percent. [pause] I rounded. | **P29 end, P13 rounding #3** |
| SG-DEATH | B | death in room 9 | 4 | No— [pause] There you are. Don't do that. Not this close. | P8 |

### Anywhere: fallbacks and hidden achievements
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| G-DEATH0 | B | death (first) | 0 | Statistically, that was expected. | P10, P20 |
| G-DEATH0B | B | death (later) | 0 | Expected. Again. | P25 |
| G-DEATH1 | B | death | 1 | Expected. Again. [pause] ...Mostly. | P10 |
| G-DEATH2 | B | death | 2 | Recalculating. [pause] Oh. You're back. | P11 |
| G-DEATH3 | B | death | 3 | Hey. Hey, you're fine. You're back. | P10 (no longer funny to her) |
| G-DEATH4 | B | death | 4 | [shaky] There you are. | P8 |
| G-BACK0 | X | first walk back into an earlier room | 0–1 | Subject is going backwards. [deadpan] Bold. | P18 |
| G-BACK2 | X | first walk back into an earlier room | 2–4 | You came back? [pause] Nobody comes back. | P18, P2 |
| G-IDLE2 | C | no input for 60 s | 2–3 | Still there? [pause] Jump if you're still there. | P24 |
| G-IDLE4 | C | no input for 60 s | 4 | Take your time. I've got all afternoon. [laughs softly] Literally. | P27 K4, P6 |
| G-SPECT | X | first spectator camera (F) | 1–4 | Watching yourself from the outside. [pause] Now you know what it's like. | P18, P27 |
| G-AUTO | X | autopilot (P) switched on | 0–4 | Autopilot. [dry] Relatable. | P18 |

That's 122 story lines (about 8 minutes of audio).

### The puzzles (PUZZLES.md): every room is a survival puzzle

Every room locks its next hatch until it's solved, and it can kill him. Each room gets the same shape of lines:
- the first-danger line, when the room's first tell fires;
- DIE-1 at the first death in a visit;
- HINT-1 at the second death and HINT-2 at the fourth;
- SOLVED when the room is solved (EvD).

How they're written:
- **Deaths carry the comedy.** In rooms 1-5 she is the lab, filing his deaths under procedure (P10: distance makes it
  funny). From room 6 the deaths start to cost her something ("I did.", "Come back."). Room 9's death is the existing
  SG-DEATH, no longer a joke.
- **Hints actually help.** HINT-1 points at the mechanism without the answer: what the room wants, what to watch.
  HINT-2 is nearly the answer: where to stand, what to do, in what order. Her tone ramps with the arc: "subject" in
  rooms 1-2, "Terry" from room 4, "we" in room 6, her father in room 8 (P1, P3).
- **Solves are rewards.** Each is a dry line that is unmistakably pleased, in proportion to the room (P15, P17). Room
  5's solve leads into the midpoint (SH-MGMT), and room 8's into her confession (IN-PIANO onwards).
- **Lines that mustn't be lost wait instead of going stale:** deaths and hints go to the front of the queue, and
  first-danger lines wait their turn.

### Room 1 puzzle: Feed it
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| C-FEED-INTRO | A | after C-ODDS (the opening) | 0 | Note for the log: the room is hungry. [pause] Subjects who feed it leave. [deadpan] Subjects who don't, don't. | P11, P27 |
| C-LAUNCH | B | the first ball he launches (the Cell's Moment) | 0 | Subject is throwing things now. [deadpan] Very scientific. | P10, P12 |
| C-MISS | B | the first near miss at the mouth (the Cell's EvC) | 0 | Almost. [pause] It was looking forward to that. | P12, P19 |
| C-FEED-NEAR | B | the first tell (Danger reaches 0.85) | 0 | The walls are closer than they were. [pause] I'd do something about that. | P12, P19 |
| C-FEED-3 | B | Progress 0.6 (three balls eaten) | 0 | Three. [pause] It's purring. [deadpan] That's not a technical term. | P12, P15 |
| C-DIE-1 | B | the first death in a visit, at the respawn | 0 | Subject has been... compressed. [pause] Logging that under "learning." | P10, P12 |
| C-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 0 | It doesn't want you. [pause] It wants the balls. | P2 |
| C-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 0 | Line a ball up with the mouth. [pause] Hit the ball. [pause] Five of those. | P2, P5 |
| C-SOLVED | A | solved (EvD) | 0 | Fed. [pause] The room's decided to keep you. [deadpan] Its call, not mine. | P3, P10 |

### Room 2 puzzle: Air
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| F-RISE | B | the first tell (the water passes 120 in) | 0–1 | It's not stopping this time. [pause] I've updated the odds. | P13, P19 |
| F-VALVE | B | the first moment (afloat near the release) | 0–1 | There's a release. Up there. [pause] [dry] Of course it's up there. | P12 |
| F-DIE-1 | B | the first death in a visit, at the respawn | 0–1 | Drowned. [pause] I'll put that in the report as "damp." | P10, P12 |
| F-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 0–1 | The release is too high to reach. [pause] The water isn't. | P2 |
| F-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 0–1 | Float up beside the release and punch it. [pause] Beside it. Not under the waterfall. | P2, P5 |
| F-SOLVED | A | solved (EvD) | 0–1 | Draining. [pause] Breathe. [deadpan] You're allowed to breathe. | P12, P17 |

### Room 3 puzzle: Don't move while they watch
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| S-WATCH | B | the first tell (the first stirring) | 1 | They're looking. [pause] Be furniture. | P12 |
| S-PLATE | B | the first moment (the hatch plate half lit) | 1 | They're opening it for you. [pause] Don't spoil it. | P15 |
| S-DIE-1 | B | the first death in a visit, at the respawn | 1 | You moved. They saw. [pause] That's the whole rule. | P10, P11 |
| S-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 1 | They blink together before they look. [pause] Watch the blinking. | P2 |
| S-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 1 | Walk while they're dark. Freeze when they blink together. [pause] At the door, stand still and let them come. | P2, P5 |

### Room 4 puzzle: The door was open a moment ago
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| R-SHUT | B | the first tell (the first slam) | 2 | And it's shut. [pause] Bad timing. Yours, not mine. | P12 |
| R-TAPEGONE | B | the first moment (the tape ran out) | 2 | That moment's off the tape. [pause] Wait for the next one. | P2 |
| R-DIE-1 | B | the first death in a visit, at the respawn | 2 | Swept. [pause] There's a button for this, Terry. You've seen the button. | P10, P7 |
| R-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 2 | The door was open a moment ago. [pause] The room remembers. | P2 |
| R-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 2 | Stand by the door. Hold R until it's open. [pause] Let go. Go. | P2, P5 |
| R-SOLVED | A | solved (EvD) | 2 | You undid a door. [pause] I've wanted to do that for... [pause] a while. | P27 K8, P17 |

### Room 5 puzzle: Dig out the door
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| SH-FIND | B | 15 s in the room | 2–3 | There's a door in here somewhere. [pause] It's under all that. | P12 |
| SH-DIE-1 | B | the first death in a visit, at the respawn | 2–3 | The wall won. [pause] Walls usually do. | P10, P12 |
| SH-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 2–3 | It falls towards you, Terry. [pause] Think about where you're standing. | P2 |
| SH-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 2–3 | The amber bricks are the door. [pause] Blast their bottom from the middle of the room. Then wait for the dust. | P2, P5 |

### Room 6 puzzle: Read the door
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| I-GAP | B | the first tell (near the chasm's edge) | 3 | That's further than it looks. [pause] Don't. | P8 |
| I-CAUGHT | B | the catch (the first fall into the chasm drops him out of the ceiling: the Infinite's first Moment) | 3 | [breathless] Got you. [pause] ...The room did that. Not me. [quickly] The room. | P4, P27 K9, P5 |
| I-DIE-1 | B | the first death in a visit, at the respawn | 3 | You went through without looking through it. [pause] Everyone does. [quietly] I did. | P27 K9, P4 |
| I-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 3 | It's not a door. [pause] It's a window. | P2 |
| I-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 3 | Wait until the door shows the far ledge below you. [pause] Then step. Not before. | P2, P5 |
| I-SOLVED | A | solved (EvD) | 3 | You looked before you leapt. [pause] Nobody does. | P2, P13 (pays off I-DIE-1) |

### Room 7 puzzle: Read the fold
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| FR-MOVE | B | the first tell (the first turn) | 3–4 | It's rearranging. [pause] You're standing on the part that's rearranging. | P12 |
| FR-DIE-1 | B | the first death in a visit, at the respawn | 3–4 | The floor moved and you didn't. [pause] Wrong way round. [softly] Come back. | P8, P10 |
| FR-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 3–4 | It glows before it opens. [pause] Watch the glow. | P2 |
| FR-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 3–4 | Wait on the rings. [pause] When the cracks go dark, cross. Not before. | P2, P5 |
| FR-SOLVED | A | solved (EvD) | 3–4 | Across. On something that wasn't there a second ago. [pause] Show-off. | P6, P17 |

### Room 8 puzzle: Play it back
| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| IN-LISTEN | A | after IN-ENTER (before round 1) | 4 | I'll hum it. [pause] You play it back. On the walls. | P1, P5 |
| IN-WRONG | B | the first moment (the first wrong note) | 4 | Flat. [pause] Not you. Him. [pause] ...No, you too. | P27 K13, P6 |
| IN-BURN | B | the first tell (the coral's first peril) | 4 | Don't stand on that. [pause] It's... growing. | P8 |
| IN-DIE-1 | B | the first death in a visit, at the respawn | 4 | Burned. [pause] He used to say the wrong notes were the interesting ones. [pause] He was wrong. | P1, P4 |
| IN-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 4 | Every note lives in one place on the wall. [pause] Watch where it lights. | P2 |
| IN-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 4 | Same order. Same places. [pause] Slower is fine. [quietly] I'm not going anywhere. | P2, P27 |
| IN-SOLVED | A | solved (round 3), then IN-NEED and IN-WHY | 4 | That's his tune. [pause] ...Thank you. | P1, P2 |

### Room 9 puzzle: Hit it, then hide
The first death is SG-DEATH ("No— There you are. Don't do that. Not this close."), and the unfold (EvC, or EvD)
starts the finale as before.

| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| SG-SURGE | B | the first tell (the first surge) | 4 | Hold onto something. [pause] The slabs. Get behind one. | P8 |
| SG-BLOCK | B | the first moment (a punch blocked by the disk) | 4 | Through the gap. [pause] It has to be through the gap. | P2 |
| SG-DARK | A | the dark after the second hit (1.5 s of nothing, then this) | 4 | [whispers] Terry? [pause] ...I've got it. One more. Go. | P5, P8 |
| SG-HINT-1 | B | hint tier 1 (stuck about 60 s, or the 2nd death) | 4 | The slabs aren't decoration. [pause] Neither is the gap. | P2, P13 |
| SG-HINT-2 | B | hint tier 2 (stuck about 120 s, or the 4th death) | 4 | Wait for the dark slice to come round. [pause] Punch. Then run for a slab. | P2, P5 |

### The puzzles: anywhere (skip, same cause, fast solves, the lab report)
The skip offer comes at hint tier 3, never in room 9. A standing jump on safe ground accepts it. The accepted line
depends on her tier, and it's warm, never shaming. The same-cause line plays after three deaths in a row from the same
thing. The fast lines play when a room is solved under par with no deaths and no hint above tier 0, once per band. The
report line is her signature on the lab report after the finale.

| ID | Pri | Trigger | Tier | Line | Cites |
|---|---|---|---|---|---|
| G-SKIP | B | hint tier 3 (stuck about 240 s, or the 6th death), not room 9 | 0–4 | I can open it. [pause] Jump if you want me to. | P5, P23 |
| G-SKIP0 | B | the skip accepted | 0–1 | I'll log it as a pass. [pause] Nobody reads these. | P10 |
| G-SKIP2 | B | the skip accepted | 2–3 | Don't tell anyone I did that. | P4 |
| G-SKIP4 | B | the skip accepted | 4 | [softly] We're not leaving you in there. | P2, P6 |
| SG-HOLD | B | room 9, the 4th death: the surges drop to half | 4 | I can hold it. [pause] A bit. [quietly] Go. | P5 (turned round) |
| G-SAME0 | B | three deaths in a row from the same cause | 0–2 | Three times. The same way. [pause] It isn't going to change its mind. You could. | P2 |
| G-SAME3 | B | three deaths in a row from the same cause | 3–4 | Same thing, three times, Terry. [pause] Try it from somewhere else. | P2, P8 |
| G-QUICK0 | X | a fast solve | 0–1 | That was fast. [pause] I'm checking the equipment. | P15, P17 |
| G-QUICK2 | X | a fast solve | 2–3 | Quick. [pause] Do the next one slower. I want to watch. | P15, P6 |
| G-QUICK4 | X | a fast solve | 4 | You're good at this. [pause] I hate how relieved that makes me. | P15, P4 |
| G-REPORT | A | the lab report, as she signs it | 4 | Lab report, signed. [pause] Not "Observation." [pause] June. | P27 K12, P29 |

That's 60 puzzle lines. With the 121 story lines, the script has 181.


---

## 6. Triggers as built (ROOMS.md, "Events for the narrator")

The Narrator (`Code/Narrator.gs`) **reads**:
- every show's `EventCount[k]` and `Peril`, through `Scene.All<RoomShow>()` and `show.Room.Number`. It reacts when the
  current room's counts change, and counts are taken relative to the visitor's arrival.
- the host's visitor (slot 0):
  - `InRoom` gives room entry, survival (reaching a higher room), going back, and fast crossings.
  - `Velocity` and `Grounded` give stillness and the jump channel (a jump within 8 s of a question means "yes").
  - `RespawnedAt` gives deaths: `Respawn(room)`, drowning, getting lost.
  - `Autopilot` and the F key are hidden achievements.
- the Cell's `Room.Danger`, as part of room 1's peril.

The near-miss is `Peril` above 0.8, falling below 0.3 within 4 s.

| Room | Events the Narrator voices |
|---|---|
| 1 Cell | EvA hole → C-PUNCH1/6/12, EvB bang → C-BANG1/C-MGMT, EvD the floor ate a ball → C-EAT1; Peril/Danger → C-PERIL, C-NEAR |
| 2 Flood | EvA first float → F-FLOAT1; Peril (breath) → F-UNDER, F-DEEP, F-SURFACE; drowning → a death |
| 3 Swarm | EvB settled round a still visitor → S-STILL → S-NAME → S-NAME2, cutting ahead of any still-waiting S-ENTER/S-ODDS (dropped) so the name lands while the swarm glows (fallback: standing still 5 s); Peril → S-RUN, S-PERIL, S-NEAR |
| 4 Rewind | EvA rewind started → R-HOLD1 (3rd: R-SAME), EvB over 3 s → R-SAME; 2 rewinds → R-ME |
| 5 Shatter | EvA shockwave → SH-BLAST1/3, EvB wall collapsed → SH-FALL1, EvC more than half the bricks down → SH-WELL + SH-MGMT (fallback: once it's safe after a collapse); Peril → SH-NEAR |
| 6 Infinite | EvA looked into the window or EvC down the endless corridor → I-SELF ("The corridor's longer than the room. I measured. Twice."), EvB portal trip → I-PORTAL1 (4th: I-PORTAL4) |
| 7 Fractal | EvC first stood on the fractal → FR-ON, EvB fell off → FR-FALL; Peril → FR-FALL |
| 8 Instrument | EvA note → IN-NOTE1, EvB eight notes → IN-NOTES8, then the confession |
| 9 Singularity | EvA came close → SG-PULL, EvB a punch while asked → SG-HIT1/2, EvC the unfold → the finale; Peril → SG-PULL |

The puzzles (PUZZLES.md §0, PUZZLE_RESEARCH.md §6): the Narrator reads, per room show:
- `DeathsHere`: the 1st death queues the room's DIE-1, and room 9's 4th queues SG-HOLD.
- `HintTier`: 1 gives HINT-1, 2 gives HINT-2, 3 gives the skip offer G-SKIP (not room 9). A standing jump within
  8 s (`Visitor.StandingJumpAt`) calls `Room.Skip()`.
- `SameCause` reaching 3 gives G-SAME by tier, once per room.
- `Tells` (the first danger tell) and `Moments` (the room's secondary beat) give their room's lines.
- `Progress`: in the Cell, the balls eaten; in the Instrument, the rounds (IN-PIANO at 1/3, IN-CONFESS at 2/3).
- `Solved` (not raw EvD), with `Skipped` and `Fast`, plays the room's solve beat:
  - a skipped room gets G-SKIP0/2/4 instead of praise;
  - a fast solve gets G-QUICK by tier band, the first with the chime.

Death, same-cause and hint lines wait until he's alive, 1.8 s after the respawn, and not at a peril peak (Peril
0.5 or more). Then they go to the front of the queue: the death line, the same-cause line, then the hint. G-REPORT
follows SG-END.

Playback rules worth knowing:
- Answers and one-time firsts wait instead of going stale: R-YES/NO, FR-YES/NO, SH-WAITED/NOWAIT and FR-ON go to the
  front of the spine queue and play as soon as the current line ends.
- Barks (idle lines) stay out of an open question or wait, so the answer owns that silence.
- The unfold (Singularity EvC) cuts the current line. Its subtitle fades out in 0.25 s and SG-OPEN starts at once.
  GPU# can't stop a playing sound yet, so the cut line's audio tail still runs under SG-OPEN.

The Narrator **pushes** (rooms never reference it):
- `Room.SetMood( Duck, Warmth )` to every room whenever either changes:
  - `Duck` (0..1, eased) while she speaks: the room's audio ducks by 1 − 0.5·Duck.
  - `Warmth` (tier / 4, plus a pulse on each tier-up): the room's light and seams warm.
- `Room.SetAsked( true )` to room 9 when SG-ASK plays. From then on, punches on the horizon count (EvB). The third
  starts the unfold (EvC), the Narrator drops everything else, and it plays SG-OPEN, SG-HI, SG-STOP and SG-END over the
  unfold (about 20 s with the pauses). Room 9 sets its wall clock from 4:40 to 4:41.

The Narrator also draws on screen:
- the subtitles: `textures/subtitles.png`, one cell per line with the speaker label. The label is OBSERVATION, and
  JUNE from SG-HI on.
- a 1%-per-tier warm grade.

**Sounds:**
- The chime and the 122 lines come first in `sgpu.events.sounds` (0-based: the chime is 0, line i is i + 1).
- The voice pipeline regenerates `sounds/voice/*.mp3`, `manifest.json`, `Code/NarratorLines.gs`, the atlas and that list
  from this file's §5.

## 7. Environmental clues (optional asks to the lead, by value)
1. **A wall clock stuck at 4:40** in every room (digits.png), the same time everywhere. In room 9, after the unfold, it
   ticks to **4:41**. This pays off K1, K4 and "one afternoon" without a word.
2. **The sign over room 8's last hatch** reads "> 09 THE SINGULARITY". At tier 4 it flickers once to "> 09 JUNE".
3. **The Instrument's F is flat**: detune one pitch class by about 40 cents (K13).
4. **The Infinite's window** at tier ≥ 3: a faint seated figure far down the repeated rooms, gone when you look straight
   at it (K10).
5. **Room tint warms with closeness** (`Narrator.Warmth`). The rooms get physically warmer as she does.
