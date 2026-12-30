# Which sound was that?

F10 in `sgpu-player` (Windows) opens a page over the game, for everybody who plays: every sound it just played, newest first. It is part of the
program (`src/player/heard.c`): no other program, no browser, nothing to start beforehand, and it is there in a packed game, too. A game needs
nothing for it but a sound list (`sgpu.events.sounds`). Alone the game stands still meanwhile; with others in it it goes on, and the list with it.

* A row for each kind of sound: what it is, how often, when, how far away, how loud it came to the ear (the bar), and whether something cut it off or it
  was not played at all. `ember1` to `ember4` are one kind.
* A click plays it by itself: as loud as its file, from the middle. *In the game* plays it as it was heard: that loud, from that side, with some of the hall.
* *Good* and *Rework*, with a line about what should change.
* At the left the last 10 seconds, minute or 10 minutes, and what kind; at the top a search that forgives typing errors. The engine remembers the last 4096.
* Where `tools/soundroom` lies beside the engine there is a button to [the sound room](player-soundroom.md), the workshop.

## What the sounds are called

`<project>/soundroom.json` names a file: `{ "sounds": "tables/sounds.json" }`, and in there `{ "ember": { "says": "Enemy fire bolt is thrown", "group": "Enemy attacks" } }`.
Both have to be in the pack. A sound that isn't in there goes by the name of its file.

## Where it goes

`sound-marks.json`, beside `feedback.json` on the host's PC ([player-feedback.md](player-feedback.md)), one entry a word; the top of `heard.c` says what stands in it. A guest's goes to the
host. Each is a line of the players' talk as well (`said.json`, [player-board.md](player-board.md)): `[sound 517, Shaman's fire, room 8] rework: too thin`.
The game may say in which room it is: `sgEmit( 1150u, room, 0u, ... )`.

## In the engine

`sg_game_sounds_told` (what was played, how it reached the listener, what became of it) and `sg_game_sound_preview` (one sound by itself, also while the game stands still).

Tests, without a window: `SGPU_HEARD_AT=600` presses F10 at that frame and writes the page's rows into the log; `SGPU_HEARD_DO="good:ember|rework:pillar:too thin|play:ember|as:ember"`
does what a hand would; `SGPU_HEARD_SHOT=page.bmp` keeps the page as a picture. With `SGPU_FEEDBACK_DIR` the marks go into that folder.
