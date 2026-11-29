# Handover: blast (Office Blast, ~/workspace/office-blast)

The party example's office floor ("dig and blast") as a standalone game: its own local git repo (no remote), tools
pointing at the engine through `AGPU_ROOT`. README.md = how to run on every platform + current status table;
ARCHITECTURE.md = the deterministic fixed-tick simulation, the input command, the state hash.

## State (29 Nov)

- Game: title over a bots' attract match, vs 1..7 bots or two on one keyboard, rounds to win, settings (volumes,
  particles, shake, fps, render scale via user event 1112), pause, responsive HUD, the office arena (Synty kit from the
  party), bombs / chains / kicks / items / the closing ceiling, 8 animated Sidekick bodies with 25 clips (8.7 MB),
  ElevenLabs sounds + jazz (git-ignored; prompts in tools/make-sounds.mjs).
- Determinism: macOS vs Chrome WebGPU, same Match.Hash at all 40 seconds of the scripted match (tools/determinism.mjs).
- Web: dist/web checked with tools/web-check.mjs (desktop + phone touch, 0 errors); the lead deploys it.
- Android: APK runs on emulator-5554 (title, touch), host was too loaded to play through. iOS sim: launch spinner
  (31-buffer limit, ios's). Catalyst: loads, <1 fps here, not investigated. Editor: Game view + device preview OK.
- Engine findings: [Buffer] fields read 0 on the web (Match uses [Local, Size] arrays); GSX helpers returning strings
  from ternary chains failed naga (fixed since by mobile-runtime's select splitting); acoustics off in this game.
