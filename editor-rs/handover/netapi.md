# Handover: netapi (game-facing multiplayer API, docs, examples)

Brief: `multiplayer-brief.md` (design points 3-5 + the developer's later rules: no caps that don't scale, no
third-party service by default, standalone first). Teammates: rollback (engine contract), transport (sessions),
editor-net, blast (Office Blast, first customer). The docs page is `docs/multiplayer.md` (mine; rollback and
editor-net blocks between their markers; a `<!-- transport -->` block is reserved).

## Contracts in force

- **Input words / flags (rollback)**: each seat's `sg_players` input row 4p+3: texel 64 = (slot flags, resim,
  predicted ticks, delay), 65 = (confirmed lo16, hi16, desyncs, networked), 68.. = input words as exact 16-bit halves.
  GLSL in `shaders/include/sgpu.glsl` (rollback's): `sgNetInputWord`, `sgNetSlotFlags` (1 connected, 2 predicted,
  4 joined, 8 left, 16 local), `sgNetResimulating`... Rollback captures through `sg_components_net_capture` once per new
  tick. State sync / single player: `src/net/net_api.c` captures each frame and `net_module.c` carries the words after
  the 128-byte key record (`sg_game_set_player_net_input` -> `frame.c upload_input` writes the same texels).
- **[NetHash]** marks a uint [State] field -> `comp_file.hash_word` (rollback honours it: on their list).
- **Modes**: `//@ net rollback|sync|local [keeplocal] [rate=N] [radius=N] [relevance=M]` -> `comp_file.net_mode` etc.
- **Sessions (transport, `sgpu.h`)**: `sg_net_host_room`, `sg_net_join_room`, `sg_net_get_info`, `sg_net_player_info_get`,
  `sg_net_lan_list`, `sg_net_set_room_state`; codes = host address in `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, 4/7/10
  chars, GPU form uvec2 (x chars 0..5, y chars 6..9 + length in bits 28..31). GPU requests = user events 1120..1127
  handled in `net_api.c`.
- **Schema for editor-net**: per type `"net"`, `"owner"`, `"hashWord"`, `"netKeepLocal"`, `"netRate"`, `"netRadius"`,
  `"netRelevance"`; per field `"net": {sync, interpolate, fromOwner, predicted, reliable?, hash?, rate?}`; `"netInput"`
  on the SgNetCapture type: `{name, words, bits, fields: [{name, type, bits, offset, min?, max?}]}`.

## What landed (29 Nov)

- `tools/gsharp/GSharp.Api/Network.cs`: `Network.*`, `NetPlayer`, `LanGame`, `[NetInput]`, `[Bits]`, `[Quantize]`,
  `[Network( NetMode, KeepLocal, Rate, Radius, Relevance )]`, `SyncFlags` + `[Sync( flags, Rate )]`, `[NetHash]`, enums;
  `[Rpc( Reliable )]`, `OnPlayerJoined/Left` virtuals (Component.cs); member-level `[Include]`.
- gsc: `GSharp.Compiler/NetInput.cs` (layout, GLSL unpack `sgNetInput_T(slot)`, CPU pack into the synthetic CPU
  component `SgNetCapture`'s `SgOut` field, `//@ netinput` line); `Network.Input<T>` / `SgPack<T>` intrinsics
  (FuncEmitter.Calls.cs); `//@ net` header, `[Interpolate]/[FromOwner]/[Reliable]/[SyncRate]/[NetHash]` field attrs,
  `OnPlayerJoined/Left` dispatch wrapping `OnFixedUpdate`, relevance method root (Unit.cs); synthetic source (Compiler.cs).
- Runtime: `comp_parse.c` (+ comp.h fields, schema), `comp_cpu.c comp_cpu_net_capture` (scratch record of SgNetCapture),
  `comp_module.c` (`sg_components_net_input_words/net_capture`, state sync interpolation: `shaders/engine/comp_interp.comp`,
  last two snapshots per type, blended before OnUpdate on clients for instances not owned locally), `src/ui/ui_module.c`
  (net region after the header: lobby display data filled by `net_api.c sg_net_ui_fill`, GPU pending words read back
  with the modal copy: `sg_ui_net_pending`), `src/game` (`sg_game_set_player_net_input`, row texels), `net_module.c`
  (state sync words in the input record), `src/net/net_api.c` (module "netapi": events -> session API, display fill,
  local capture outside rollback), `src/net/net_config.[ch]` (the one `sgpu.net` parser; rollback and transport use it).
- GLSL: `shaders/components/sgpu_net.glsl` (input bits, connected, predicted), `sgpu_net_ui.glsl` (session data, codes,
  LAN list, join / name requests, pending words). Web CPU translator: touch helpers (`translate.js`, `lib.js`).
- Docs: `docs/multiplayer.md` (quick start, concepts, state sync, spawning, RPCs, control, sessions, API, schema, s&box
  comparison, examples, status), `docs/gsharp.md` (fields table, API bullet, RPC note).
- Examples: `examples/net-pong` (rollback, 3-bit input, integer physics + [NetHash], GSX lobby), `examples/net-arena`
  (state sync, 4 pawns + physics crates, [Owner] + [Predicted] + [Sync(Interpolate)], 17-bit input).
- Checks (29 Nov, late): gsc builds; `node tests/gsharp/run.mjs build example player errors` 23/23; `node tests/cpu/run.mjs`,
  `node web/playground/cpu/test/run.mjs`, `node tests/net/run.mjs` pass. net-pong offline (W moves the paddle) and
  loopback host + client: room code and names in the HUD, the client's paddle moves, both show 2:0 at the end, clean
  exit, 0 validation errors. net-arena offline (W) and loopback (validation on the client: 0 errors). The web CPU
  translator translates net-pong's capture library (node, not yet in a browser).

## Round 2 (lead's list, 29 Nov late)

- Interest management: gsc adds `[State] uint SgNetRelevant[8]` to types with `[Network( Radius / Relevance )]` and
  computes the per-client bits on the host in the OnFixedUpdate wrapper (viewers from `Network.SetViewer`: GPU-written
  rows at the end of the UI buffer's net region, `sgNetViewerOf`); `comp_module.c sg_components_net_filter` lists per
  type the mask word, `[Sync( Rate )]` / `[Network( Rate )]` ranges and Reliable ranges; `net_module.c send_interest`
  builds one snapshot per client (irrelevant records and not-due ranges keep that client's last bytes; Reliable fields
  stay current) and sends it with the new `net.c sg_netc_send_snapshot_to` (per-peer `own` snapshot, shared id space;
  test `test_per_client` in tests/net/net_test.c). Local types are no longer in state-sync snapshots.
  Check (net-arena, Radius 250, one moving far pawn): the far pawn freezes on the other client, host mean transfer
  172 B vs 257 B with `SGPU_NET_NO_INTEREST=1`. `SGPU_NET_REPORT=1` prints session totals at the end.
- `[Sync( FromOwner )]`: generated `[Rpc(Host, Unreliable)] SgOwn_F` sent by the owner every 3 ticks + Predicted on the
  owner. `[Sync( Reliable )]`: generated `[Rpc(Others)] SgRel_F` on every change (hidden `[Local] SgPrev_F`). Checked
  with logs: the host sees the client's Facing, the client sees the host's Dashes.
- Unreliable RPCs: `[Rpc( Reliable = false )]` -> GLSL `[Rpc(To, Unreliable)]` -> w2 bit 24 -> net_module packs them in
  'SGRU' datagrams (16 records), host routes them like the rest.
- State sync joins / leaves: `sg_game_net_player_event` -> slot flags 4 / 8 in the first tick's rows only.
  Checked: OnPlayerJoined / Left fire once each on host and client.
- QR: `src/net/net_qr.[ch]` (port of editor-net's encoder, versions 1-10, decoded by OpenCV for v2 and v8); net_api.c
  fills the link's bitmap into the net region; `Network.DrawQr( rect )`, `QrSize`, `QrDark( x, y )`; net-pong draws it
  (decoded from the host's screenshot).
- `sgpu.net.joinWait` (transport) added to net_config; docs updated (state sync table, relevancy, RPCs, QR, status,
  host migration design).

- After rollback's round: docs say rollback spawns are pools (a rewind doesn't undo a spawn); gsc warns when a CPU /
  mixed component is in a rollback game without `[Network( NetMode.Local )]` (the synthetic SgNetCapture is Local).

- gsc (blast's report): user identifiers named after C++ / MSL / HLSL / WGSL keywords (`auto`, `kernel`, `device`...)
  get a trailing underscore (Symbols.cs Reserved): before, MoltenVK's MSL compile failed at load with no source line.
  Note: `node tests/gsharp/run.mjs citizen` fails its screenshot comparison with or without this change (pre-existing).

## Next

1. Host migration (design in docs/multiplayer.md "Status"); physics bodies are not relevancy-filtered yet.
2. Web: run net-pong in a browser build.
3. Relevancy cap: `SgNetRelevant[8]` covers 256 client slots (raise the array if a game needs more).
