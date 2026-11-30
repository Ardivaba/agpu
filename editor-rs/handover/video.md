# Handover: video (cross-platform multiplayer marketing video)

The developer: "Make a easy to understand marketing video how this platform supports cross platform networking
incliding from the editor without any off the fuss, show all the platforms working in unison perfectly, if there's not
enough compute, it's fine to fake the emulator views as long as they're pixel perfect with actual emulators."

## Plan

One real Office Blast match: the editor hosts (Game view, Multiplayer chip, Network panel), the macOS player, Chrome
(web export), an Android emulator and an iOS simulator join by the room code; every seat on autopilot (Lobby.Autopilot:
the bot brain plays the seat through its input), host auto-starts at 5 players (Lobby.StartWhen/StartSeed/StartSeats/
StartWins, blast). Each view recorded on its own recorder at the same time (editor built-in recorder, macOS player
headless --record-*, Chrome canvas MediaRecorder, adb screenrecord, simctl recordVideo), lined up by wall clock + a
visual event, composed with ffmpeg + headless-Chrome overlays. Narration ElevenLabs eleven_v4 (voice Chris), music bed,
sfx via tools/sfx.mjs. No stand-ins planned; if one is needed, pixel-identity proof goes in the work folder.

## Tools (tracked, tools/video-mac/)

| file | what |
|---|---|
| `roles.mjs` | per-role copies of the game (host / client scene props) in `<work>/roles`, exports web/android/ios to `<work>/builds` (slot --exclusive) |
| `session.mjs` | the filmed take: boots emulator (emulator-5580, -no-window -no-audio) + own simulator (iPhone 17, not the shared iPhone 15), editor in a background window hosting, clients join by code, all recorders, optional `--sim-at` (net.sim) and `--leave`; `<work>/takes/<take>/clock.json` |
| `web-take.mjs` | headless Chrome client + canvas recording |
| `compose.mjs` | timeline -> shots (ffmpeg) -> narration (takes checked by STT) -> mix (music, sfx, ducking) -> sheets |
| `overlay.mjs`, `frames.mjs` | HTML -> transparent PNG (Chrome); device frames (iPhone, Android, Chrome window, Mac window) |
| `eleven.mjs` | ElevenLabs TTS / STT / music; key from Keychain only, in memory |

Work folder: `~/Desktop/vidwork/xplat` (never committed).

## Commands

```bash
node tools/video-mac/roles.mjs --work ~/Desktop/vidwork/xplat                       # role copies + web/android/ios exports
editor-rs/tools/slot --exclusive perl -e 'alarm 900; exec @ARGV' node tools/video-mac/session.mjs --take take1 --seconds 200 --sim-at 90 --leave ios --leave-at 130
node tools/video-mac/sync.mjs ~/Desktop/vidwork/xplat/takes/take1                   # sync.json (clock + brightness correlation)
# write <take>/beats.json (beat times in session seconds, crops, "ready": true), then
XPLAT_TAKE=take1 node tools/video-mac/compose.mjs tools/video-mac/timelines/xplat.mjs --draft --out ~/Desktop/...
```

## State

- 30 Nov 02:35: **Draft 1 on the Desktop** (37 s: title, ONE CLICK, JOIN from live take t5: editor recorder + macOS
  player recorder). Notes: `~/Desktop/vidwork/xplat/Draft1-notes.txt`; timeline `tools/video-mac/timelines/xplat-draft1.mjs`.
- Pipeline checked end to end: roles + exports, session (editor recorder finalises on a normal quit; macOS player
  ends itself so its .mp4 is finished; Chrome records its canvas; emulator/simulator boot+warm+install), compose
  (normalise sources to CFR 60, shots, voice takes + rules, music, sfx, ducking, loudnorm, sheets).
- Live sessions still stall after a join (rollback: physics-with-no-bodies + catch-up fixed; transport: host marks
  the client LEFT after its catch-up burst, open). Plan B (lead): one live proof session with input/hash logs +
  per-platform replays (rollback is adding SGPU_ROLLBACK_LOG / SGPU_ROLLBACK_REPLAY / _SEAT; web via ?replay= in
  player.js preRun M.ENV).
- Findings fixed by teammates: editor link 404 / ?join= twice, EDITOR platform tag (7), 60 fps editor step while
  hosting, LAN link over https (http LAN = no WebGPU), orphaned export.serve children on the timeout exit; blast:
  Autopilot / StartWhen / StartSeed / StartSeats / StartWins / StartDelay / TestSeed demo seed, guest YOU row,
  RECONNECTING banner.
- Rules kept: every multi-process run and every render inside `editor-rs/tools/slot --exclusive`.

## Pending

1. Transport's LEFT fix and rollback's replay mode -> live proof session (host + Chrome + Android + iOS + Mac,
   logs), then per-platform replays filmed one at a time; hashes replay == live kept in the work folder.
2. Editor hero take (film layout: bottom dock closed) incl. net.sim on the Android peer and the leave.
3. Draft 2 with the match; fresh-eyes review; final.
