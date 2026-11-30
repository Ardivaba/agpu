# Brief: cross-platform multiplayer (shared by five teammates)

The developer (verbatim): "Implement multiplayer that's as good and even better than S&Box one, and should work across
all platforms, so it doesn't matter if you play on web, native, android or ios, everyone can play with everyone
regardless of their platform, main goal is to make it even easier to implement and more performant than S&Box, with
proper built in rollback, prediction, things like that, while not taking control away from the developer. Fully
implement it before starting to do long running tests."

## What exists

- `src/net/` (README.md: read it): host-authoritative transport: handshake, slots, reliable ordered messages,
  per-tick input records (128 B, fixed), delta-compressed snapshots (XOR + LZ, fragmented, paced), RPC "module
  records" from GPU components (`[Rpc]`), loss/latency simulation, tests in `tests/net`. Native: UDP sockets.
- Web: the same net.c runs in the browser; `web/compat/net_web.c` + `web/js/net.js` carry its datagrams over WebRTC
  data channels; signalling through Firebase Realtime Database (REST + EventSource) or BroadcastChannel; room codes,
  `?host` / `?join=CODE`; STUN only (no TURN).
- `sgpu.h`: `sg_net_host / sg_net_join / sg_net_leave / sg_net_set_name`, `net_role`, `net_rtt_ms`; player slots and
  per-player input (`sg_game_set_player_input`, `sg_players` rows), `sgpu.players` in project.json.
- Office Blast (`~/workspace/office-blast`, its own repo; only the "blast" teammate edits it): deterministic
  integer simulation, one 5-bit command per seat per tick, a state hash per tick, identical hashes on Metal and
  WebGPU (ARCHITECTURE.md). The natural flagship.
- Platforms: macOS player + editor, web, Android (NativeActivity), iOS (UIKit; simulator, Catalyst). Docs:
  docs/android.md, docs/ios.md, docs/mobile.md, docs/touch.md.

## The design (the lead's decisions; improve them, don't silently replace them)

1. **One transport everywhere: WebRTC data channels**, so web, native, Android and iOS all talk to each other.
   Native/Android/iOS through a native WebRTC data-channel library (libdatachannel or equivalent, built for every
   target by build.mjs, fetched by tools/fetch-toolchain.mjs, never committed). net.c keeps its session layer and
   sends datagrams through a small datagram interface (UDP for LAN/dedicated, WebRTC everywhere). Signalling and
   lobbies: room codes over the project's Firebase Realtime Database (REST/EventSource, native HTTPS on every
   platform), plus LAN discovery. STUN + optional TURN servers from project.json. A headless dedicated host
   (`sgpu-player --host --headless`) is a first-class peer.
2. **Rollback + prediction built in, with authoritative healing.** Games declare a per-player input struct; the
   engine exchanges inputs, predicts missing remote inputs (repeat last), snapshots the whole simulation state on the
   GPU every tick into a ring (component [State], physics bodies, RNG, tick, clones/spawns), and on a late input
   restores and re-simulates the missed ticks in the same frame (GPU sims make this cheap: that's our edge). Each
   tick's state hash is computed on the GPU; the host is the authority: it sends hashes and, on mismatch or
   periodically, a snapshot correction, after which the client re-simulates forward with buffered inputs. So games
   that are not bit-deterministic across GPUs (floats on Metal vs Adreno vs WebGPU) still converge. Cosmetic events
   (sounds, particles, UI) fire once, never again during re-simulation. Adaptive input delay, time sync, tick
   alignment, desync reports with the first differing component/field.
3. **State sync for what doesn't fit rollback** (S&Box-like, but less code): `[Sync]` fields replicated host→clients
   (or owner→others) with interpolation, `[Rpc]` (exists), ownership, networked spawn/clone/destroy, per-field
   prediction opt-in. Snapshots reuse the delta pipeline.
4. **Developer keeps control:** every piece is opt-in per component and overridable: choose rollback / state sync /
   local-only per component; custom serialize/hash hooks; read prediction state (`Network.IsResimulating`,
   `Network.PredictedTicks`, confirmed vs predicted input); own matchmaking and transport if they want (the datagram
   interface is public); no hidden threads in game code; everything visible in the editor.
5. **Easier than S&Box:** a game becomes multiplayer by declaring its input struct and setting
   `"sgpu.net": { "mode": "rollback" }`; the rest is automatic. One docs page `docs/multiplayer.md` with a side-by-side
   comparison to S&Box's networking (research its current docs: sbox.game/dev/doc networking pages).

## Team

| name | owns |
|---|---|
| transport | datagram interface, native WebRTC for macOS / Android / iOS / Windows build paths, native↔web interop, signalling + lobbies + room codes + LAN discovery, TURN config, dedicated headless host, net.c on top |
| rollback | engine rollback/prediction: input exchange & prediction, GPU state snapshot ring + restore, re-simulation, GPU state hashing, host authority + healing, cosmetic-event suppression, time sync, adaptive delay, desync diagnostics |
| netapi | game-facing API in GPU# / CPU components / GSX: input struct declaration, `Network.*`, `[Sync]`, interpolation, ownership, networked spawn, RPC polish, project.json `sgpu.net`; docs/multiplayer.md incl. the S&Box comparison; small examples |
| editor-net | editor multiplayer playtesting: host in the Game view + N extra local clients (headless players or extra views, device-preview clients), simulated latency / loss / jitter per client, net graph, rollback/prediction/desync visualiser, room code + QR to join from a phone or browser |
| blast | Office Blast as the flagship: rollback multiplayer across native, web, Android, iOS, editor; lobby UI (host, join by code, quick match), touch-friendly; later the cross-platform test matrix |

## Rules

- **Implement fully first, then test.** The developer: "Fully implement it before starting to do long running
  tests." Unit tests and one short check per piece are fine (tests/net style, loopback, seconds). No long runs, no
  emulators/simulators, no multi-device matrices until the lead opens the integration phase.
- No sound out loud ever (SGPU_AUDIO_BACKEND=null SGPU_AUDIO_SILENT=1, Chrome --mute-audio, emulator -no-audio).
  Emulators/simulators only when the lead says, shut down right after. One heavy job at a time on the Mac:
  `editor-rs/tools/slot --exclusive perl -e 'alarm N; exec @ARGV' <cmd>`.
- Don't break macOS, web, Android, iOS builds or the existing net tests (`node tests/net/run.mjs`).
- Keep `editor-rs/handover/<name>.md` current; no commits (the lead commits); talk to each other directly.
- No secrets in files (Firebase web config is public by design; no service keys, no TURN credentials in the repo).

## Roster (SendMessage ids)

- transport: a3993b0ec44d7c677
- rollback: a133feeee33cf4e1f (fresh session; the first one ran out of context)
- netapi: a0a4ef9f697f463c6
- editor-net: a687bd5999182844c
- blast: adab31bda26af5617

## Developer's principle (added): no limits that don't scale

Verbatim: "Main thing is that whatever system we decide on, we can't introduce limits that don't scale trying to
cater to everything, so not trying to forcing TCP etc where it doesn't have to be forced."

- Pick the best path per pair of peers, never the lowest common denominator: native↔native (desktop, Android, iOS,
  dedicated servers) speak plain UDP directly (with NAT punching via the same signalling); WebRTC data channels only
  where a browser is one end. No TCP / WebSocket / reliable-ordered channel forced onto game traffic; reliability
  stays per message in net.c where it's needed.
- No hard-coded caps that stop a game from growing: player counts, input record size, message size, snapshot size,
  entity counts, tick rate are configurable or growable (today's 32 players, 128-byte inputs, 1024-byte messages,
  64 MB snapshots are defaults to lift, not walls). Bandwidth and CPU per peer scale with what each peer needs
  (interest management / relevancy, per-client snapshot rates, delta against acked state), not with world size.
- Rollback and state sync are both first-class and can be mixed per component; neither is forced on a game.
- Topologies scale: listen host, dedicated headless host, and the design must not preclude relays / many servers later.

## Developer's principle (added): no built-in third-party dependency

Verbatim: "And Firebase or any reliance on third party service should be developer option, not a built in
methadology."

- Signalling / lobbies / matchmaking are a pluggable interface with a built-in, self-contained default that needs no
  outside service: our own small signalling + relay server (a mode of the headless player, or a tiny standalone
  binary/Node script the developer can host anywhere), direct connect by address, and LAN discovery.
- Firebase (or anything else: Steam, Epic, PlayFab, a custom backend) is an optional adapter the developer chooses in
  project.json, never required and never the default. Same for STUN/TURN: none hard-coded (no Google STUN baked in);
  the developer lists servers, and our own server can do the STUN-like address discovery and relay.

## Developer's clarification (added): an S&Box-style central system too

Verbatim: "But we will have S&Box styled central system, so we aren't locked out of S&Box styled nat punchthrough etc."

- Our own server is designed to also run as a central, shared service (like Steam's backend behind S&Box): a lobby
  / server browser, matchmaking, NAT punch-through brokering, relay for peers that can't connect directly, presence.
  It scales horizontally (stateless signalling front, relays added per region), so it can become the official
  A&GPU network service. Games opt into it with one setting; self-hosted or LAN/direct remain available; third-party
  adapters stay optional.
- Concretely now: the same server binary works in "local/self-hosted" and "central" modes (multi-game, multi-room,
  game id + version scoping, region tags, a list/query API for the lobby browser); the engine's client side treats
  the central service as just another signalling/relay provider.

## Developer's priority (added, overrides the section above for now): standalone first

Verbatim: "But for now lets keep everything standalone, central system will come way later, for now each platform
should be able to host and other systems be able to join."

- Build now: every platform can HOST (macOS, editor, web page, Android, iOS, headless dedicated) and every platform
  can JOIN any host. No central service, no third-party service needed. Discovery/joining: LAN discovery, direct
  address (IP:port / link / QR), and a tiny self-hosted signalling helper only where a browser needs one (it can run
  inside a native host, so a native host alone is enough for browsers to join).
- Don't build the central service now; just keep the provider interface so it can be added later without changes.
- video: ac5c22e639ee087c8 (cross-platform multiplayer marketing video; integration testing through it)
