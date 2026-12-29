# The sound room

F10 in `sgpu-player` pauses the game and opens a page, on a Mac over the game, on Windows in a window of its own (Edge, else the browser there is): which sounds played in the last seconds, how often, and tools to
make them better. With other players in the game it goes on, and the list with it. A game needs nothing for it but a sound list
(`sgpu.events.sounds`). It needs Node and `ffmpeg`.

* **Just played**: the last 3, 10 or 30 seconds, newest on top, fading with their age. A click plays the sound as loud and as high as the game did, and opens it; the
  next click plays its next variant. *Hear the 3 s again* plays all of it once more, each sound at its time.
* **All sounds**, in groups, with a search in their names and in what they are. `ember1` to `ember4` count as one sound with four variants.
* Up and down play the next sound of the list, left and right its variants, space plays it once more.
* **Make new ones**: ElevenLabs makes takes from a description. They are trimmed, get the echo of the hall and are made as loud as the sound they are for.
* **Change** a take or the sound itself: loudness, pitch, speed, cuts, filters. Costs nothing.
* **Use** puts a take into the game at once, while it runs. *Bring it back* undoes that.
* **Notes**: what is wrong with a sound, for later. *Noted* shows only those.
* **Codex**: a session of the player's own Codex (the command `codex`). It sees the selected sound and what just played, can read the project but not write in it,
  and changes sounds only with the tools of `tools/soundroom/mcp.mjs`. It may spend 1500 credits in a conversation (`SOUNDROOM_AGENT_CREDITS`). The model is the one in
  the player's `config.toml` (`SOUNDROOM_MODEL`).

Without the game: `node tools/soundroom/server.mjs <project>`, and open the address it says.

## Files

| Where | What |
|---|---|
| `<project>/sounds-made/` | every sound that was put into the game here, `made.json` (how each was made) and `notes.json`: for git. A tool that writes the project's sounds has to put these over its own (Cinderdeep's `tools/sounds.py` does) |
| `<project>/.sgpu/soundroom/` | takes, the conversation, and each replaced sound as it was before: on this computer only |
| `<project>/soundroom.json` | optional: `hall` (0 to 1, how much echo new sounds get), `about` (what Codex should know about the game's sounds), `sounds` (a `.json` file, `{ family: { says, group } }`: what each sound is in plain words), `style` (a `.css` file of the project, the look of the game's windows) |
| `~/.config/<the game's name>/elevenlabs.key` | the key; or `ELEVENLABS_API_KEY`, or the macOS Keychain (`elevenlabs-api-key`). The server never gives it to the page or to Codex |

On Windows (`src/player/soundroom.c`) the player and the page talk through the server's standard input and output (`SOUNDROOM_PLAYER=1`; the lines stand at the top of that file). F10 once more, *Back to
the game* or closing the page lets the game go on. The room is only there when `tools/soundroom` lies beside the engine's `build`, so not in a packed game: then F10 says so. The same when there is no Node.

The server listens on 127.0.0.1 only and answers nobody without the token of its address. It ends with the player.

In the engine: `sg_game_sounds_heard` (what was played) and `sg_game_sound_replace` (another file for a sound, from its next play on). Tests:
`--sound-room N` opens it at frame N, `SGPU_SOUNDROOM_DO` is a script for the page, `SGPU_SOUNDROOM_SHOT` a picture of it (Mac). `node tests/soundroom/run.mjs [--player]`: the helper, and the Windows player without a window.
