---
name: game-sounds
description: Make the sound effects and voice lines of an A&GPU game with ElevenLabs - write the prompts, generate with tools/sfx.mjs, cut and master the results, register them in project.json, and check them by capture without ever playing them. Use it whenever a game needs a new sound, a loop (engine, breath, ambience), footsteps or any set of alike one-shots, a spoken line, or when existing sounds have gaps, clicks at the loop seam, uneven loudness or one take that sticks out.
---

# Sounds for a game

Sounds are generated, never recorded or taken from a library: ElevenLabs, always its newest model. What makes them good
is not the generation, it is the cutting afterwards. A raw take has silence before and after it, a loop has a dead
stretch and a seam, and one take in five sounds like something else. Every sound goes through the same four steps:
**prompt, generate, cut and master, check by capture.**

## Rules that do not bend

- **The key stays in the Keychain.** `tools/sfx.mjs` reads `ELEVENLABS_API_KEY`, else
  `security find-generic-password -s elevenlabs-api-key -w`. Read it into a variable inside the script that calls the
  API. Never print it, log it, write it to a file or commit it.
- **Always the newest model.** `tools/sfx.mjs` tries the newest sound-effects model first and steps down (its `MODELS`
  list; add a newer name at the front when one is announced). For speech, look up the current newest speech model in
  ElevenLabs' docs before the first line; do not assume last month's.
- **Send only the prompt.** No names, no project details, nothing personal in what goes to the API.
- **Never play a sound to judge it.** Tests are silent (`SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1`, `--headless`).
  Judge by numbers and by the player's `--audio-capture out.wav`.
- **Never overwrite a sound that is in use.** New takes get new names; the old file stays until the game has moved off it.
- **Generated audio is not for public repositories** (ElevenLabs' terms: it may ship in a game, not be distributed on
  its own). Track the prompts and the mastering scripts always; the audio only in a private repository.

## 1. The prompt

One sound, one source, one place. Say what it is, how close, how dry, and what must not be in it:

- the thing and the action: "a stiff steel valve handwheel being turned shut by hand";
- its character in plain words: "slow gritty metallic ratcheting creak";
- the microphone: "very close, dry" (the engine's own acoustics add the room: a baked-in reverb is heard twice);
- what to leave out: "no voice, no music, nothing else";
- for a set of one-shots, ask for **several in one recording, apart**: "one hard snap, then two seconds of silence, then
  another, different, five in all". One recording is one microphone and one object, so the set sounds like the same
  thing; five separate generations do not;
- for something continuous: "steady and continuous, without pause".

Keep the prompts in a list in the game's `tools/` (name, prompt, duration, loop or not, takes), so the whole set can be
made again: see `tools/sounds2.mjs` of a game that has one. Two or three takes of each; the cut picks the best.

## 2. Generating

```
node tools/sfx.mjs "<prompt>" --out sounds/raw/<name>-a.wav --duration <0.5..30> --influence .5 --raw      # to cut yourself
node tools/sfx.mjs "<prompt>" --out sounds/raw/<name>-a.wav --duration <s> --influence .5 --loop          # generated as a loop
```

`--raw` leaves the take untouched for your own cutting (always, for sets). Without it a one-shot is trimmed and peak
normalised, which is enough for a single simple sound. Results are cached by prompt and options, so asking twice costs
nothing. The API returns interleaved stereo 16-bit PCM at 48 kHz for one-shots.

### What must be generated with the loop option

Anything rhythmic or continuous: an engine, a hum, breath, a leak, crawling legs, **and footsteps**. With loop enabled
the model keeps one pace, one surface and one loudness from the first second to the last, and does not fade in or out,
so every step of a long take is usable and they are all alike. A footstep take without it speeds up, drifts and trails off.

## 3. Cutting and mastering

Do it in a script (`tools/master_*.py`: numpy, soundfile, librosa, pedalboard or ffmpeg), so it can be run again when a
take is replaced. Print what was kept and what was thrown away, with numbers.

### One-shots

- Cut the silence off the front to the onset, keeping about 5 ms of lead-in; cut the tail where it has sunk to the
  floor (about -58 dB) and fade the last 10 ms or more. **No empty delay before the sound**: a click that starts 80 ms
  late is felt as lag in the hand.
- Remove DC and anything under what the sound needs (a high-pass at 30 to 80 Hz).

### Loops: no dead air, no seam

A loop is heard thousands of times; the ear finds its one flaw at once.

- **Prune it.** Cut out every stretch of silence or near-silence: the lead-in, the tail, and any gap in the middle where
  the take paused. Find them from the level in 10 ms steps against the take's own median; what is more than about 12 dB
  under it for longer than a moment is not part of the loop. A loop with a quiet half second in it sounds like a
  machine that keeps stalling.
- **Take the steadiest stretch**, not the whole take: the window (three seconds or more) whose level and spectrum vary
  least. Generated loops often open or close with an event; leave those outside.
- **Close the seam.** Either cut at two points that are alike (same phase of the rhythm, a zero crossing, the
  correlation of the two ends highest) or crossfade the last 50 to 500 ms into the start with an equal-power curve.
  Then check: the last sample and the first must be within a hair of each other (print `abs(y[0] - y[-1])`), and the
  level across the seam must not dip (an equal-gain crossfade of unlike material dips by 3 dB: that is heard as a pulse).
- **A rhythmic loop is a whole number of periods long** (a heartbeat, a walk, a pump), or the rhythm stumbles at the seam.
- If the loop is played at a varying pitch, check the seam at the extremes too.

### Sets of alike sounds (footsteps, bites, clicks, impacts)

Generate long, split, and throw away what does not belong:

1. **Generate one long take with loop enabled** (16 to 22 s) asking for the events apart: "one step, then a full second
   of silence, all steps alike".
2. **Split it at the silences.** Level in 10 ms steps; an event runs from where it rises over the floor to where it has
   sunk back. Join what belongs together (heel and toe up to 190 ms apart are one step). Drop what touches the take's
   ends (the loop's seam runs through it) and what runs into its neighbour.
3. **Cut the clear outliers.** For each piece measure at least its loudness (A-weighted, over its loudest 150 ms), its
   length and its brightness (spectral centroid). Take the medians; score each piece by how far it is from them (for
   example `abs(loud - median) / 4 dB + abs(length - median) / 0.5 s`); keep the nearest N. The double step, the scuff,
   the one with a squeak, the one twice as loud: all go. Eight footsteps that are alike are better than twelve with two
   strangers among them. Print the scores, so the cut can be argued with.
4. **Then make them one set**: the same loudness as heard (match the A-weighted level, not the peak), the same onset
   position (the transient at the same few milliseconds in every file, or the walk's rhythm limps), the same tail fade.
5. Name them `name1..nameN`. In the game pick at random without repeating the last one, with a little pitch and level
   variation, so eight files do not sound like eight files.

### Loudness

Master to how loud the sound is to be *in the game's mix*, measured, not guessed: LUFS for loops and long sounds,
A-weighted peak level over 150 ms for short ones. Keep a table in the mastering script (name, target). Peaks under
-1 dBFS. A sound that must cut through (a warning) is not louder everywhere, it is clearer between 2 and 4 kHz.

### What the sound is heard through

Bake in only what belongs to the source or to what always stands between it and the ear (a radio's band and noise, a
helmet's dullness, a loudspeaker's box). Never the room: the engine's acoustics add it, and it changes as one walks.

## 4. Into the game, and the check

- Put the file in the game's `sounds/`, add it to `project.json`, regenerate `Code/Sfx.gs` if the project has one.
- Loops play in voice slots: check the game's own table of slots before taking one; two loops on one slot cut each
  other off every tick, and that sounds like a fault in the sound itself.
- **Check by capture.** Run the moment headless with `--audio-capture out.wav` and look at the numbers: is the sound
  there at all (a silent slot is the commonest fault), when does it start against the input that caused it, how loud is
  it against what plays with it, is there a dip or a click every loop length (the level in 10 ms steps, folded at the
  loop's length, shows a seam as a notch that repeats).
- Compare before and after when replacing a sound: same script, same frames, two captures.

## When it sounds wrong

| What is heard (or measured) | What it usually is |
|---|---|
| A pulse or click once every few seconds | the loop's seam: not closed, or a dip from the crossfade |
| The machine "stalls" now and then | dead air left inside the loop |
| The walk limps | onsets at different positions in the step files, or one step longer than the rest |
| One step in eight makes one look round | an outlier left in the set |
| Lag between key and sound | silence left before the onset |
| The sound is in the file but not in the game | slot taken by another loop, or more voices than the project allows |
| It sounds like a bathroom | reverb baked in, and the engine's on top |
| Half speed, an octave low | stereo PCM written as mono |
