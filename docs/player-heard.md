# Which sound was that?

F10 in `sgpu-player` (Windows) opens a page over the game, for everybody who plays: every sound it just played, newest first. It is part of the
program (`src/player/heard.c`): no other program, no browser, nothing to start beforehand, and it is there in a packed game, too. A game needs
nothing for it but a sound list (`sgpu.events.sounds`). Alone the game stands still meanwhile.

* A row for each kind of sound: what it is, how often, when, how far away, how loud it came to the ear (the bar), and whether something cut it off or it
  was not played at all. `ember1` to `ember4` are one kind.
* A click plays it by itself: as loud as its file, from the middle. *As you heard it* plays it as it was heard: that loud, from that side, with some of the hall.
* *Good* and *Rework*, with a line about what should change. *Good* once more takes it back.
* *All*, *Not good yet*, *Rework*, *Good* at the top, with how many each has: everybody's own ticks, and they last (below).
* At the left the last 10 seconds, minute or 10 minutes, and what kind; at the top a search that forgives typing errors. The engine remembers the last 4096.
* Where `tools/soundroom` lies beside the engine there is a button to [the sound room](player-soundroom.md), the workshop.

## The catalog

The second page at the top: every sound the game has, heard or not, in the groups of the list of names, with the same search, ticks and filter. A click plays the next variant, one more click stops music and background; a switch gives it some of
the echo of a hall. A sound's entry in the list of names may say `"off": true`: nothing plays it any more, and it is left out.

## Everybody's own ticks

`sound-ticks.json`, in the folder of `feedback.json` on each player's own PC: `{ "show": 1, "marks": { "ember": { "v": "good", "print": "...", "time": "..." } } }`, by the family's name. They hold over every run, start and version.
`print` is what its files were like then. Are they others now, a good one is *new since you marked it* and needs work until it is marked again. Was it changed without a new file (how loud, when it plays), give its entry in the list of
names another `"rev": "2"`. The first time what this PC's own player had said before is taken over from `sound-marks.json`.

## With others in the game: one page for all

Whoever presses F10 opens it for everybody, and the game stands still on every machine. Everybody heard something else, so at the top one picks whose list all look at. Whoever
picks another kind or time, searches or scrolls does it for all; what one clicks all hear; a *Good* or *Rework* appears at once on every machine, with the name. One closes it for
oneself, and it goes on when all have; five seconds after closing it the host may close it for all. Ticks, filter and catalog are each player's own: in the catalog nobody else hears what one plays, and nobody turns the page.

The game has to know it: key 248 is pressed when a player wants the page, 249 when one has closed it (or opens it again), 250 when the host closes it for all. The game stops for all
and says so several times a second, `sgEmit( 1151u, pause, done, open, new Vector4( gone, by, 0, 0 ) )`: the number of this pause, whether this player has closed it, a bit for each player it
waits for and one for each who has closed it, who opened it. With `pause` 0 it is over. If nothing of the kind comes within 1.5 s the game goes on, and each has the page for themselves.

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
does what a hand would (also `whose:1`, `time:2`, `wait:3`, `done:`, `over:`; `tab:1` is the catalog, `show:0` to `3` the filter; `first` is whatever lies on top; with others a thing each half second); `SGPU_HEARD_SHOT=page.bmp` keeps the page as a picture. With `SGPU_FEEDBACK_DIR` the marks go into that folder.
