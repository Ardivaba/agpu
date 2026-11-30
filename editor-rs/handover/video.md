# Handover: video (cross-platform multiplayer marketing video)

The developer: "Make a easy to understand marketing video how this platform supports cross platform networking
incliding from the editor without any off the fuss, show all the platforms working in unison perfectly, if there's not
enough compute, it's fine to fake the emulator views as long as they're pixel perfect with actual emulators."

## State when work stopped (30 Nov, evening)

ON HOLD by the lead; the developer stopped work. Nothing of video's runs; emulator and simulator are down.
**There is no film of a multiplayer match and no evidence yet that any two platforms stay in sync through one.**
Only Draft 1 exists (37 s, lobby only; `_Latest.mp4` is the same file). Its limits: "Draft1 - KNOWN OFF.txt" on the Desktop.

## Unproven, or known wrong: don't claim

- Match: takes 1-4 hold none (Ctl words all 0). Tests mac2 / mac3 started one and stalled.
- Sync: no lobby hash is evidence (lobby state ignores the seat's input). take3, 364 common Mac ticks, all hashes equal:
  inputs differ on 16 = 11 on Mac lines flagged predicted (seat 0) + 5 not flagged (seat 1, 2146..2150: host 0, Mac 60 hex;
  OPEN, with rollback); 2 more differ in the flag only. take1 iOS ticks 0, 1 differ too (with rollback).
- mac2: match ticks 325..334 unequal (10 of 99), UNEXPLAINED. Event 2001 fires on a tick's first run only; build unknown.
- Withdrawn: "814/814" (lobby demo), "iOS 259/259", "Mac 991/1565", "18 differ", rollback's 644/644.
- Never seen working: leave -> bot takes over, RECONNECTING recovering, bad signal staying smooth, all five together, the
  editor as a stable host with several platforms, Chrome / Android / iOS replays (only macOS ever ran, on a lobby log).
- Android emulator: Menu.OnUpdate does not compile (-1000012000, 211 KB), so no menu. Real phones unknown. Owner: blast.
- take3's drops (Chrome, Android): host timeouts while the host itself stalled 3-6 s; cause not established (transport).
- Stall: joining in the lobby does not avoid it (rollback, one run). Memory is a suspect only.
- Everything runs on ONE Mac and one GPU: never "different machines". Replays are not live footage: never say so.
- pixel-identity: no stand-ins made, nothing proven.

## Standard for any claim (lead)

A match ran (Begin in the host log); ticks total / hashed / non-zero / equal; platforms; build; log path under
~/Desktop/vidwork. Scripted, CHANGING moves on the host and every live client (autopilot is one constant bit: no test);
no prediction / rollback narration without rolled-back ticks. A platform counts as working only with a screenshot of the
running game (Android: with its menu). No Draft 2 before a real networked match is in the logs.

## Tools (tools/video-mac/; the edits after commit 353800d are NOT committed)

| file | state |
|---|---|
| proof.mjs | enforces the standard; `--selftest` 14 made-up cases pass; no real take has passed |
| session.mjs | live takes. Since the last run: build.json, line timestamps, clock pairs, phone NET_DEBUG, ROLLBACK_REPORT, hex Begin: syntax-checked only |
| replay.mjs | macOS run once (lobby); web / Android / iOS never run |
| compose.mjs | refuses match footage without proof.json proven (refusal seen; pass never). Does NOT check rollbackProven |
| roles.mjs, web-take.mjs | used; every role copy is Autopilot |
| sync.mjs | never run |
| overlay, frames, eleven | used for Draft 1; key from the Keychain, in memory only |
| timelines/xplat.mjs | draft script; unearned lines listed at its top |

Work folder ~/Desktop/vidwork/xplat. Evidence logs of mac2, mac3, take1, take3, take4 are write-protected: keep them.
Builds there: office-blast e452100, exported 30 Nov 03:09-03:10 (wasm identical to web/build, 03:07).

## Next steps, in order

1. Wait for the lead's release. rollback asks before rebuilding build/ (answer: yes, video is not recording).
2. Waiting on: rollback (stall, the 5 ticks, predicted lines in the log), blast (Menu split, branch menu-split), one
   engine-level input script for all players and the editor (lead assigns), Chrome reporting rolled-back ticks.
3. Check rollback's two-player match log with proof.mjs. Then re-sync roles and re-export once.
4. One small session: host + one platform, scripted moves, a screenshot of each view. Check that SGPU_ROLLBACK_REPORT
   prints when a player is stopped. Add platforms only once proof.mjs passes.
5. Per-platform replays, then Draft 2 (lead: zoom into the code and the QR; thesis in one breath), fresh-eyes review.

Rules: silent; every multi-process run and render in `editor-rs/tools/slot --exclusive`; devices down right after; own
simulator iPhone 17 (B0244198), emulator-5580; an alarm on a wrapper does not stop its children (mac2 overran the slot).
