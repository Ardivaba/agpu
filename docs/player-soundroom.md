# The sound room

The workshop for a game's sounds, for whoever makes them: which sounds played in the last seconds, how often, and tools to
make them better. On a Mac F10 in `sgpu-player` opens it over the game; on Windows F10 opens [what was just heard](player-heard.md), for everybody who plays, and the button *Sound room* in there opens this one, in a window of its own (Edge, else the browser there is). With other players in the game it goes on, and the list with it. A game needs nothing for it but a sound list
(`sgpu.events.sounds`). It needs Node and `ffmpeg` (`SOUNDROOM_FFMPEG`: one that isn't in the PATH).

* **Just played**: the last 3, 10 or 30 seconds, newest on top, fading with their age. A click plays the sound as loud and as high as the game did, and opens it; the
  next click plays its next variant. *Hear the 3 s again* plays all of it once more, each sound at its time.
* **All sounds**, in groups, with a search in their names and in what they are. `ember1` to `ember4` count as one sound with four variants.
* Up and down play the next sound of the list, left and right its variants, space plays it once more.
* **Make them in one go**: one description, how many (2 to 8), ONE long recording from ElevenLabs with silence between them. The room cuts it at the silences (`cut.mjs`), trims each,
  leaves out what is broken, cut off, two in one or there twice (and says why), adds the hall's echo and makes all as loud as the sound they are for. *Record it as a loop* asks for one that
  goes round, and cuts over its end, too. In the picture of the recording a click plays a piece, its edges can be dragged, and a stretch dragged where nothing is becomes one more piece: free.
  *Each by itself* asks once for each. What it costs stands beside the button before the click: until this account has bought once as a range (11 to 40 credits a second), then as it really was.
* **1 2 3 4 ...**: × takes a variant away, + or *Add* puts one more in, dragging changes the order, *Undo* goes back step by step. *One more like this* asks for one with the same
  description. Up to twelve. The running game takes it at once, and its code never has to know how many there are (`variants.json`, below).
* **Change** a take or the sound itself: loudness, pitch, speed, cuts, filters. Costs nothing.
* **Use** puts a take into the game at once, while it runs. *Bring it back* undoes that.
* **Notes**: what is wrong with a sound, for later. *Noted* shows only those.

Without the game: `node tools/soundroom/server.mjs <project>`, and open the address it says.

## Files

| Where | What |
|---|---|
| `<project>/sounds-made/` | every sound that was put into the game here, `made.json` (how each was made) and `notes.json`: for git. A tool that writes the project's sounds has to put these over its own (Cinderdeep's `tools/sounds.py` does) |
| `<project>/sounds-made/variants.json`, `<the sounds' folder>/variants.json` | the sounds with more or fewer variants than the game's list: `{ "ember": { "for": ["ember1", "ember2"], "files": ["sounds/ember1.flac", "sounds/ember_v5.flac"] } }`. The engine reads the second at its start: each sound in `for` plays any of `files`, never the same twice running. The added files lie beside the others and belong into the pack |
| `<project>/.sgpu/soundroom/` | takes, the long recordings, the conversation, and each replaced sound as it was before: on this computer only |
| `<project>/.sgpu/soundroom/bought.txt` | one line for every purchase: when, for which sound, how long, how many credits, what was asked for. In a finished game it lies in `made sounds/workshop` beside the feedback |
| `<project>/soundroom.json` | optional: `hall` (0 to 1, how much echo new sounds get), `sounds` (a `.json` file, `{ family: { says, group } }`: what each sound is in plain words), `style` (a `.css` file of the project, the look of the game's windows) |
| `~/.config/<the game's name>/elevenlabs.key` | the key; or `ELEVENLABS_API_KEY`, or the macOS Keychain (`elevenlabs-api-key`). The server never gives it to the page |

It had an AI program of its own beside it (Codex) until 30 December 2026; what is said about a sound now goes the way of the game's chat (player-heard.md).

On Windows (`src/player/soundroom.c`) the player and the page talk through the server's standard input and output (`SOUNDROOM_PLAYER=1`; the lines stand at the top of that file). F10 once more, *Back to
the game* or closing the page lets the game go on. The room is only there when `tools/soundroom` lies beside the engine's `build`, so not in a packed game: then F10 says so. The same when there is no Node.

The server listens on 127.0.0.1 only and answers nobody without the token of its address. It ends with the player.

In the engine: `sg_game_sounds_heard` (what was played) and `sg_game_sound_replace` (another file for a sound, from its next play on). Tests:
`--sound-room N` opens it at frame N, `SGPU_SOUNDROOM_DO` is a script for the page, `SGPU_SOUNDROOM_SHOT` a picture of it (Mac). `node tests/soundroom/run.mjs [--player]`: the helper, and the Windows player without a window.
