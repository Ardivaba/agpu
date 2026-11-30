# Handover: editor-net (multiplayer playtesting in the editor)

Brief: `editor-rs/handover/multiplayer-brief.md` (team, rules, the developer's principles: standalone, no central
service, no third-party dependency, no limits that don't scale). Teammates: transport a3993b0ec44d7c677, rollback
a371625903e30a0ea, netapi a0a4ef9f697f463c6, blast adab31bda26af5617.

## What is built (29 Nov)

**`crates/agpu-editor/src/multiplayer.rs`** (session, clients, conditions, debugger, strip) and **`qr.rs`** (QR encoder).

- **Session**: the Game view header's **Multiplayer** chip / `net.toggle` / the Network panel's Start. The Game view's
  game hosts (`sg_net_host` on the project's `sgpu.net.port`, else the next free port of 16), or with "Game view is a
  client" (`net.role client`) a hidden host game of the same project is loaded and the Game view joins it.
- **Clients** (up to 7): `local` = another `sg_game` of the project in the editor process (same GPU context), audio
  silent, an offscreen view (384x216, or a device's aspect at 360 px tall with `sg_view_set_display` metrics) whose
  picture is read back round-robin, one client a frame, into the **player strip** under the Game view (tiles with a
  status dot, RTT, bot / preset; device clients drawn in a bezel). `native` = `build/sgpu-player <project> --headless
  --realtime --join 127.0.0.1:PORT --name N --screenshots DIR` (picture: its newest screenshot). `web` =
  `editor-rs/tools/net/web-client.mjs` (headless Chrome via tools/web/browser.mjs, `--mute-audio`, the served web
  export with `?join=ADDR&name=N`, a screenshot every 0.5 s, `AGPU_NET_CLIENT {json}` status lines, CDP network
  emulation for its preset).
- **Bots**: each client presses random WASD / Space (on by default), so a session moves by itself. Clicking a tile
  **drives** that client: the Game view's keys go to it (`route_key` in scene_view.rs / shell.rs); the Game view tile
  drives the Game view again.
- **Conditions** per client: presets Off, LAN, Wi-Fi, 4G, Bad mobile, Satellite, or custom latency / jitter / loss /
  duplicate / bandwidth (a collapsed section per player). With `sg_net_set_sim(game, slot, sim)` (transport, coming):
  applied to both ends of the link (client slot 0 + host's slot of that client), re-applied when the slot changes.
  Without it (today): the `SGPU_NET_SIM_*` variables at the client's join; a changed preset re-joins the client.
- **Pause / step across instances**: `net.pause`, `net.resume`, `net.step [N]` (tick by tick over every in-process
  game, `sg_game_step`; rollback confirmed this advances input exchange correctly when all are paused).
- **Net debugger** (Network panel, dock right): per instance (click a player's name, or its tile) RTT / loss / in / out
  graphs (30 s at 4 Hz), rollback graphs (rollbacks/s, depth, predicted ticks, re-sim ms/s) and values (input delay,
  confirmed tick, max depth, corrections, hash mismatches, stalls), snapshot / input counters, the peers with their
  path badge (udp / webrtc / relay), and the **desync list** from every instance (tick, who, component.field of entity:
  local vs remote, healed / open) with **Inject desync** (`sg_rollback_debug_perturb(game, word, 0xDEADBEEF)`: sets that state word; entries show rollback's `detail` when it names the field).
- **Join from a phone / browser**: LAN address (getifaddrs, en0 first), the room code when the host's debug JSON has
  `room`, the link (project.json `sgpu.net.joinUrl`, else the Export panel's served web export with localhost swapped
  for the LAN IP, + `?join=CODE|ADDR`; else the address itself) and its **QR code** (qr.rs, PNG per text in
  `$TMPDIR/agpu-net-<pid>/`). **Run on phone** adds `--join ADDR` to the app while a session runs (Android `--args`,
  iOS `-- --join`).
- Commands: `net.toggle|start|stop`, `net.role host|client`, `net.clients N`, `net.add local|native|web [device-id|-]
  [preset]`, `net.remove [id]`, `net.sim ID|all PRESET` / `net.sim ID|all LAT JIT LOSS% DUP% KB/s`, `net.bot ID|all
  on|off`, `net.drive ID|0`, `net.pause|resume|step [N]`, `net.desync [id] [word]`, `net.qr [path]` (prints
  `AGPU_NET_QR`), `net.report` (prints `AGPU_NET {json}` incl. which engine entry points exist). Panel widgets are
  `ui:editor/network/<id>:...` (`toggle`, `role`, `add`, `add-kind`, `add-device`, `add-preset`, `all-preset`,
  `inspect.N`, `preset.N`, `lat.N` .. `bw.N`, `bot.N`, `drive.N`, `remove.N`, `desync.N`, `desync-word`; sections
  `join`, `players`, `debugger`, `sim.N`).

**Engine side (mine, small):** `src/net/net_debug.c`: `SG_API size_t sg_net_debug_json(sg_game*, char*, size_t)`
(declared in include/sgpu.h; keys documented at the top of the file) from `sg_netc_stats_get` / `sg_netc_peer_stats` /
`sg_netc_player`, splicing rollback's `sg_rollback_debug_json` fragment (a weak stand-in returning 0 until rollback
links its own). `net_module.c`: one accessor at the end, `sg_netc* net_module_netc(sg_game*)` (agreed with transport).
Every engine call is looked up with dlsym, so the editor runs against older libraries.

## Verified (background window, no focus taken, audio null + silent; pictures looked at)

- `node build.mjs` (macOS) and `cargo build -p agpu-editor` clean; `cargo test qr::` passes; `node tests/net/run.mjs`
  NET TESTS PASSED.
- QR: three codes (v3 URL, v4 address, v10 192 bytes with version info) decode exactly with OpenCV's QRCodeDetector
  (`AGPU_QR_OUT=dir cargo test qr::tests::pictures`, then cv2).
- examples/net-dots (players 4): host + 3 local clients connect in ~1 s, all bots move, tiles show the clients'
  pictures, per-peer stats in `AGPU_NET` (RTT 8-9 ms on loopback, snapshots 1052 B -> 7-25 B wire). 4G on one client:
  RTT 54 ms, loss 0.7 % in its graphs. A 5th client (over `sgpu.players`) is refused by the host and shows offline
  (with a console warning). Client role: hidden host + Game view client + 2 clients, Bad mobile -> 156 ms. Pause all +
  step 3 ticks, then report. net_tick costs ~2.3 ms a frame with 3 clients (update + render of 3 small views + one
  readback).
- Screenshots: `scratchpad/mp2/shot-10.png` (host + 3 clients incl. an iPhone 15 frame, QR, players),
  `mp3/shot-9.png` (Game view as client, Bad mobile 156 ms), `mp4/shot-14.png` (paused, net debugger graphs for the 4G
  client) under `/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/`.

## Update after transport + rollback landed (29 Nov, later)

- Hosting uses `sg_net_host_room` (UDP + browser signalling + LAN announce; room code). `net_debug.c` now adds
  `room`, `address`, `link`, `lan_only`, `web` from `sg_net_get_info`, and per peer `platform` + `path`
  (udp / webrtc / relay / custom) from `sg_net_player_info_get`. The QR is the served web export + `?join=CODE`, else
  the room's link (`agpu://join/CODE`, decoded by OpenCV), else the address.
- `sg_net_set_sim` is live: conditions change while playing, both directions (4G: RTT 108-111 ms, loss 0.9-1.4 %).
- Rollback (examples/net-pong): the debugger shows input delay, confirmed tick, rollbacks, depth, predicted ticks,
  corrections, hash checks; **Inject desync** (`sg_rollback_debug_perturb(game, word, 0xDEADBEEF)`, rollback sets the
  word) -> a desync entry at the tick, `healed: true` after the host's correction. Entries show rollback's `detail`
  when it names the field (their next step).
- Native clients work: `mac/player/main.m` got `--screenshots PREFIX` in the headless loop (one picture every 30
  frames; I added it, transport told). A native client of net-pong joins by address in ~1 s (platform macos, path
  udp), its picture is in the strip, its RTT / loss come from the host's peer entry (Wi-Fi preset: 30 ms). The editor
  ends the process with the session (nothing left running).
- Screenshots (same scratchpad): `mp5/shot-11.png` (net-pong, 4G client, rollback graphs), `mp7/shot-12.png` (room
  AAPD, QR, native client), `mp8/tile.png` (native client tile, green, 30 ms).
- Not run yet: a `web` client (needs a web export served from the Export panel; transport's tests/net/web-join.mjs
  covers macOS host + Chrome joiner by code).

## For the video teammate (30 Nov)

- Players from outside the editor (a phone, a browser, another Mac joining by code / address) are listed from the host's
  peers: a strip tile with the platform big (Mac / Browser / Android / iPhone / Windows / Server, from
  `sg_net_player_info_get`), name, RTT, path, preset; a Players row with badges; `net.report` "externals":
  `[{id: 100 + slot, slot, name, platform, label, path, preset, rtt_ms, loss_in, loss_out}]`. `net.sim 101 Bad-mobile`
  (or by name) sets the host's end of that link. Checked: an outside `sgpu-player --join 127.0.0.1:27015 --name
  Outsider` on net-pong -> id 101, Mac, udp, Bad mobile -> RTT 152 ms, 4 % loss (scratchpad `mp9/strip.png`).
- Editor-launched tiles read "Editor · Player 2", "Mac · Player 3", "Chrome · Player 4". `net.clients N` before
  `net.start` sets the count (0 = none; the automatic first client only comes without it).
- Join link: a `sgpu.net.joinUrl` / `join_url` ending in "=" takes the code as is, `{code}` is replaced; a web export the
  editor serves wins: `export.serve lan [DIR]` (0.0.0.0; also automatic while a session runs; DIR = an existing web
  export folder) -> QR `http://<LAN ip>:<port>/?join=CODE`.

## 30 Nov, later

- Link fix: a served page URL (`.../index.html`) gets `?join=CODE` right after it (was `index.html/?join=`, a 404).
- The editor's games call transport's `sg_net_set_platform(game, 7)` (SG_NET_PLATFORM_EDITOR) before host / join;
  net_debug.c names it "editor"; the strip / Players say "Editor".
- While a session runs the Game view's game steps at most 60 times a second (`net_frame_interval`, shell.rs step;
  `AGPU_NET_FPS=N`, 0 = uncapped), as a vsync-paced player does.
- **Stall seen by the video teammate (Office Blast, editor hosting + one native client): not the editor.** A plain
  `sgpu-player roles/host --host` + `roles/client --join` stalls the same way (rollback trace: from the first 7-tick
  rewind after the join, 0.4 -> 7.7 s between frames). In the editor a `sample` shows the main thread in
  vkWaitForFences (sg_view_begin): GPU-bound, seconds per frame. Net-pong is fine. Handed to rollback with the repro
  (scratchpad `plain/host.log`, `stall/sample1.txt`).

- `export.serve lan [DIR]` now serves https (transport's `serve.mjs --lan --https`, self-signed in ~/.sgpu/lan-tls);
  the join link / QR uses the server's LAN https URL (`https://<ip>:<port>/index.html?join=CODE`, decoded by OpenCV),
  and the host's wss uses the same certificate (SGPU_NET_TLS_CERT / KEY set at host_room when the files exist). The panel
  says a device accepts the certificate once for the page and once for the game host; plain-http LAN links get a
  warning (no WebGPU outside a secure context).

## Editor core: a covered / minimised --background editor keeps drawing (30 Nov, assigned by the lead)

- `shell.rs`: the existing 4 ms ticker now also asks `forced_draw`: for a `--background` run, a running recording, or
  `AGPU_DRAW_OCCLUDED=1`, once the window has had no real frame for 14.5 ms it calls GPUI's own `displayLayer:` on the
  window's content view, outside any GPUI update. That is AppKit's synchronous-frame path in gpui-pre-macos (it takes a
  drawable from the layer with the display link detached), so render() runs: the script clock (welcome::Root),
  the game, the panels, and the recorder's frame hook in GPUI's Metal renderer all see real frames. App Nap is held
  off for a background run too. `AGPU_RESULT` has `forced_frames`; the first forced frame logs one line.
- Script verbs for tests: `window:hide` (orderOut), `window:minimize`, `window:show`.
- Checked (slot --exclusive, silent, net-pong, `--background`): window hidden at 2 s, then `editor.record`,
  `net.start`, `net.report`, record stop, quit all ran on time; the .mp4 has 199 frames at 2800x1800 showing the whole
  editor incl. the Game view's native game surface and the player strip (scratchpad `occl/frame5.png`). Minimised
  instead: 242 frames, 371 forced frames. Forced frames run ~66 fps without a recording and ~20-24 fps while recording
  (each forced frame presents synchronously and waits for the recorder's copy of a retina frame); timestamps are host
  time, so the video plays in real time.

## Waiting on teammates / next

- transport: done (see the update above). Native clients' host-side conditions: only their own uplink (the
  SGPU_NET_SIM_* variables of the process); the host's end could be set by slot once the editor maps the peer.
- rollback: landed (sg_rollback_debug_json strong, perturb sets a word); field-level `detail` in desync entries is their next step. Env helpers: SGPU_ROLLBACK_TRACE=1, SGPU_ROLLBACK_REPORT=1, SGPU_ROLLBACK_PERTURB=FRAME:WORD:VALUE.
- netapi: schema `net` per component / field + `netInput` -> an inspector Network section and decoded per-slot inputs
  in the debugger. docs/multiplayer.md "Editor" section (text sent to netapi).
- Seen on the way (for net-dots' owner): clients' pictures place the dots differently from the host at another view
  size (positions look like pixels of the host's resolution).
