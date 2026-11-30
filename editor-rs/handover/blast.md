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

## Multiplayer (29 Nov, team of five: brief in multiplayer-brief.md)

Office Blast is the flagship of cross-platform rollback multiplayer. Decisions:
- **Seats = player slots 0..7** (host slot 0); more peers may join and watch (no transport cap beyond the arena's 8
  spawn cells). A seat without a connected slot is a **bot run on every peer** from the state (deterministic, no
  traffic, survives rollback); a player who leaves becomes a bot on the tick the host stamps the leave; a mid-match
  joiner watches until the next match.
- **Input** `BlastInput { [Bits(6)] Cmd; int Ctl; }`: Cmd = the 5-bit command + ready (bit 5), captured on the CPU
  per tick; **Ctl** = the host's lobby command (generation | op Begin/Lobby/Pause/Resume | seats | wins | seed,
  Net.Pack) set from the GSX lobby via Network.SetInputWord, so match start and pause go through the confirmed input
  stream, never through local [Message]s.
- **State**: everything Match hashes is `[State]` now (scratch + HashAt stay `[Local]`); Match.Hash -> `[NetHash]`.
- **Cosmetics**: Fx keys every one-off sound by the event's tick (BlTick per blast slot, LaidTick, PickTick,
  OutTick, PhaseTick, countdown beat), so resim / host corrections never double-play; presentation types get
  `[Network(NetMode.Local)]` on the rollback path (rollback restores [Local] of rollback types).
- **Lobby** (Code/Lobby.gsx + lobby.css): title > PLAY ONLINE > QUICK MATCH (first open LAN room else host + bots),
  HOST A ROOM (code tiles + "same Wi-Fi" note; QR via netapi's `<qr>` when it lands), JOIN WITH A CODE (32-key
  keypad, codes of 4 / 7 / 10 chars = the host address, transport), GAMES NEARBY (LAN list). Room: seats with colour,
  name, device tag, HOST, READY; host steps SEATS / ROUNDS and STARTs when all are ready; LEAVE. In match: per-seat
  ping bars (top right), "X LEFT. A BOT TAKES OVER" toast, WATCHING for spectators, end screen PLAY AGAIN / LOBBY for
  the host and WAITING FOR THE HOST / LEAVE for clients; the pause menu doesn't pause an online match.
- **Code/Net.gs** = the one adapter, now on the engine's rollback API (netapi's Network.*, BlastInput.Capture,
  SetInputWord 0 = ready / 1 = Ctl, Player(k).Connected/Name/Platform/Rtt/Quality, RoomCodeChar, Lan(i),
  SetRoomState). project.json `net: { mode: 'rollback', inputDelay: 2 }`; Match `[State, NetHash] Hash`; all 13
  presentation types `[Network(NetMode.Local)]`. Offline single player reads Capture too (Net.Cmd(0)).
- No Firebase or other third-party service in the game: it only calls Net.Host / Join / QuickMatch / Leave.

Status (29 Nov, latest): on the rollback path and committed. Loopback (`node tools/loopback.mjs --seconds 16` inside
the slot; two headless macOS players, host + join 127.0.0.1): both rollback sessions up, 125 of 125 common ticks with
equal Match.Hash. Offline play with scripted keys OK; lobby shots OK desktop + phone (`--set Lobby.OpenAt=1..4`).
Sent to rollback: snapshot ring is 5.9 MB a tick (Match is ~11 KB: Local types / physics should be left out), host
gpu_ms 1778 vs 9 offline, the client timed out once on join, and only 136 of 968 client hash events were logged.
Still to come from netapi: `<qr>` for the join link. Note: the player's `--input` wants `F:KEY:1/0` or `down/up`
lowercase (uppercase DOWN is ignored silently).

Rerun after rollback's fixes (29 Nov): `node tools/loopback.mjs --seconds 20 --join-after 8000`: ring 731 KB a tick, host gpu_ms 8.8,
client 5.5, join held, 167/167 equal hashes. The client starts from the host's state (tick 479 here), so its 167 events = every tick it ran; no re-simulations with idle humans.
Join a few seconds after the host has loaded until transport's reconnect-after-timeout lands.

QR (29 Nov): Network.DrawQr in the room: beside the panel on wide screens, SHOW QR CODE page on phones (panel see-through
there, inline style: a stylesheet class loses to menu.css by load order). Both decode to agpu://join/<code>. Open: phone
touch controls (floating stick: lower-left 40% x lower 55%) sit over lobby buttons and there is no API to stand them
down while a modal UI is up (the lead gave it to input). joinUrl = https://agpu-engine.web.app/?join= (QR decodes to it),
with the agpu://join/<code> app link + hint under the QR (https reaches a LAN host only via a real-cert signal server).

Filming support (30 Nov, for teammate "video"): Lobby [Property] Autopilot (input bit 64: the bot brain plays this
human seat on every peer, deterministic), StartWhen N (host auto-starts once N are in the room), StartSeed, StartSeats,
StartWins. tools/loopback.mjs --match [--client-seconds S] runs that flow with a mid-match leave. Bug found and fixed: a
GPU# identifier named `auto` breaks MoltenVK (MSL keyword) and silently kills the pipeline (-3); reported to netapi/gsc.

Integration (30 Nov, with video): fedf334 = autopilot + auto-start + match-tagged hashes. On the 00:10 engine the join no
longer times out, but the client drops ~1 s after joining (reason 4, retrying, never back), then free-runs offline; the
host never sees a leave. Sent to transport + rollback (repro: tools/loopback.mjs --match --seconds 30 --join-after 6000
--client-seconds 18). Leave-beat for the film waits on that fix.

Status (30 Nov 00:55): df0d5d8. Latest engine (keepalive, rollback hold + jump correction, Local types not re-run in
resim): one session holds, desyncs 0, confirmed hashes equal (9/9), but a booted iOS simulator (55C220B2, owner unknown)
stalls every headless player 3-9 s at a time (control run without game changes: tick 526 in 20 s). Clean check +
video's film wait for that load to go (asked the lead). Hash log x = confirmed tick, y = engine desyncs.

Status (30 Nov ~01:10): simulator shut down by the lead; machine quiet. Clean check still fails: the client's frame
freezes 3-4 s (CPU-side, gpu_ms 8.35), the host waits from the join tick; reproduces in plain control mode (no
autopilot), so an engine regression since 00:10 (sent to rollback). 7814971 = guest seat YOU / RECONNECTING / EDITOR tag.

Status (30 Nov 03:10): 03:03 lib (transport catch-up-burst fix): control run net-clean (no stalls, no stray
DISCONNECT), host 1..1195 (1123 confirmed), but the joined client only advances 486 -> 590 in ~12 s (60 events, 28
confirmed, desyncs 0). Sent to the new rollback session a133feeee33cf4e1f. Not clear to film yet. Latest game: e452100.

CORRECTIONS (30 Nov; they replace the conflicting status notes above). From df0d5d8 on, loopback.mjs prints only CONFIRMED
ticks, and I read its "ticks A..B" as ticks simulated. So "host reached 526 of 1200", "host stops at 478 / 757 at the
join" were never shown (kept 02:38 log: host ran 1..1195; client joined at host frame 756, the host exited at 1200 while
the client had run 9 frames). The client freezes ("not polled") were real, but that they came from the iOS simulator was
not shown: they went on after it was shut down. "Regression since 00:10 / clean at 00:00" has no baseline either: the
167/167 run was on 29 Nov, before --match and without a confirmed filter. 9/9 and 1/1 equal confirmed ticks are too few
to show anything. A spurious LEFT was never in my logs (I relayed it): the LEFTs I have are the client process ending.
Kept logs: out/loopback-control (02:38 lib, control), out/loopback-failing-30nov (not my run). The 03:03 run is gone.

Android menu (30 Nov, open): the emulator refuses Menu.OnUpdate (216,460 B of SPIR-V, -1000012000). Branch menu-split in
office-blast: Menu.gs (state, acts) + MenuPages.gsx (MenuPage, MenuTitle, MenuPause, MenuOptions), worktree ob-menu in the
session scratchpad. NOT COMPILED. The main working tree stays at e452100 (others run from it). Cached sizes (03:03 macOS
build): Menu 216 KB, two more UI programs 264 and 329 KB (Hud / Lobby, not told apart), one non-UI 202 KB (probably
Match). take3 refuses only Menu, so size alone does not explain it. To do: compile, all sizes, split Hud / Lobby, desktop
shots before / after, Android screenshot (later).

NUMBER AUDIT (30 Nov). Confirmed-only, misread as simulated: 526, 478, 757, client "479..964", and the tool line "host
exit 0, N match ticks". Raw event counts (not misread): host 1387 / 1446 / 1908, client 486..590. Events are not ticks run:
re-simulated ticks log none and corrections jump ticks. Before the join the host confirms every tick, so confirmed totals
mislead: 02:38 control 754/754 before, 3/441 after; 17:09 run 477/477 before, 65/1892 after. 03:03 host 1123: at most
~640 can be after the join; log gone. Equal-hash counts before df0d5d8 (64/295, 79/289, 248/340) prove no desync:
predicted ticks were compared. The "~12 s" of 486..590 was assumed, not timed.

EVENT 2001 IS NOT A ROLLBACK TEST (lead, 30 Nov): sgEmit drops events while re-simulating, so its confirmed flag is only a
tick's first simulation. A low ratio means remote input came later than inputDelay then, nothing more; 125/125 and 167/167
hardly cover a rewound tick. Use SGPU_ROLLBACK_LOG final hashes: tools/rollback-log.mjs (menu-split branch; tested on
made-up logs only). Also false: the tool's "joined: true" (its pattern matches "disconnected"); --match autopilot is a
constant input bit and provokes almost no rewinds (use --keys). loopback-failing-30nov = the 03:24 run (17:09 is the copy
time): 63/1890 after the leading confirmed run = 65/1892 from the join frame; loopback (17:10): 96/2253 = 98/2255.

SGPU_ROLLBACK_LOG is not final per-tick state yet (rollback, 30 Nov): its hash cache has no generation check, so a hash from
before a late rewind can be in it. Wait for that fix and the per-tick simulation count (the parser then needs the new
format; it reports lines it does not understand). Client logs leave out ticks whose hash never landed. Still holding.

rollback-log.mjs 859edbd (menu-split): moves / words / flags counted apart, predicted lines left out. take1, read only: 972
host/mac input differences all on lines flagged predicted; host/ios differ on ticks 0..1 unflagged (told rollback); 240
equal of 240 pairs with both hashes landed, no match in the log. mac2 10 of 99 event-2001 differences (match ticks
325..334): inconclusive either way. Parser: waits for rollback's new log format.

STOPPED (developer, 30 Nov). master = e452100, clean. Branch menu-split (worktree in the session scratchpad, ob-menu; if
it is gone: git worktree prune, then check the branch out again): NOT COMPILED, do not merge. Next: 1) rollback releases
the machine; 2) on the branch: node tools/build.mjs, gsc, SPIR-V size of every program, split Hud / Lobby as needed; 3)
desktop shots before / after; 4) Android screenshot with the menu, no "Menu never goes live" in logcat; 5) the new
SGPU_ROLLBACK_LOG format (simulation count) in rollback-log.mjs, then one loopback with --keys. Never seen in a live
session: guest seat, RECONNECTING, bot takeover, StartDelay. Nothing of mine is running.
