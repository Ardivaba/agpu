# Handover: rollback (engine rollback + prediction)

Brief: `multiplayer-brief.md` design point 2. Docs: `docs/multiplayer.md` section between `<!-- rollback -->` markers
(netapi owns the rest of the page). Status 29 Nov: implemented end to end and working on macOS; field-level desync
naming and a few hardening items left (below).

## Files

| file | what |
|---|---|
| `src/net/rollback.h/.c` | the session core: pure C, no Vulkan/sockets/threads, no fixed caps (seats, input bytes, window, history grow). Input rings per seat, prediction (repeat last, `rb_predict_fn` override), confirmed/predicted bookkeeping, rewind decisions, host relay with acks + redundancy over unreliable datagrams, roster (join/leave at host-chosen ticks), forced inputs for seats behind the window, time sync (ping/pong host clock estimate, ±1 tick nudges, catch-up/hold), adaptive delay, stalls, hash settle/compare, correction requests, desync reports, debug JSON. Wire format at the top of rollback.c. |
| `src/net/rollback_module.c/.h` | the engine module `"rollback"` (order 32, only created when `sgpu.net.mode == "rollback"`): GPU snapshot ring, per-tick input rows, GPU hash, corrections through net_module's snapshot pipeline, public `sg_rollback_*` API, env test hooks. |
| `shaders/engine/net_hash.comp` | integer 64-bit hash (fnv lane + murmur lane), chunked partials + ordered fold. |
| `src/game/frame.c`, `game.c`, `game_internal.h`, `module.h` | `sg_game_rewind` (back = re-simulate, forward = jump), `sg_game_ticks_due/set_ticks_due` (paused: step_ticks), `sg_game_resimulating`, `sg_game_keyboard_image/players_image`; module hooks `rollback_size(hashed)/save/load`, `tick_input`, `post_tick`; resim ticks run first in the frame, don't count against the catch-up cap; `u.internal[3]` bit0 = resim. |
| `shaders/include/sgpu.glsl` | `sgEmit` drops everything while resimulating (fire once); `sgNetSlotFlags/InputWord/Resimulating/PredictedTicks/ConfirmedTick/Desyncs/InputDelay/RollbackActive`, `SG_NET_*` flag bits. |
| `src/components/comp_module.c` | `comp_rollback_size/save/load`: hashed = records of types with net_mode default/rollback; saved = their [Local] (unless keeplocal), message heads, both inboxes; inbox parity per ring address. `comp_restore_record` now skips `//@ net local` types (never replicated). |
| `src/physics/physics_module.c` | `physics_rollback_*`: hashed bodies (grow-only power-of-two high-water), saved counters, scratch, joints, body extras, islands, warm-start hash keys/data. |
| `src/net/net_module.c` | rollback hooks guarded by `rbm_active` (see "net_module hooks"). |
| `include/sgpu.h` | `sg_rollback_info`, `sg_rollback_status`, `sg_game_is_resimulating`, `sg_rollback_set_local_input`, `sg_rollback_input`, `sg_rollback_debug_json`, `sg_rollback_debug_perturb`. |
| `tests/net/rollback_test.c`, `tests/net/rollback.mjs`, `tests/net/rollback_project/` | core test (simulated time, <1 s) and `--engine` two-player test (7 s). |

## Data layout (contract with netapi)

Net block in `sg_players` row 4p+3 (no free binding in 24..31 in draw programs): texel 64 = (slot flags, resim, predicted
ticks, input delay); 65 = (confirmed lo16, hi16, desyncs, active); 68.. = input words as exact 16-bit halves, 2 words a
texel (376 words now; more rows when needed). Rebuilt per tick (tick variants 1+2 of sg_players and sg_keyboard via
one upload slot per frame); frame variant gets the newest tick's net texels only (keys/mouse stay live).
Input: `sg_components_net_capture` (weak) when `sg_components_net_input_words(game) > 0`, else the 128 B raw record
(held/pressed/toggled bits, iMouse, delta, buttons), from which keyboard rows of every seat are rebuilt per tick.

## Per frame

update: seal io slots, collect hash readbacks → `rb_hash`, host RTT → `rb_set_link`. begin_frame: `rb_frame_plan`;
rewind = restore ring slot (if present) → apply correction blob (`net_module_apply_snapshot`) / host records one
(`net_module_record_snapshot`, labelled with the restored tick) → `sg_game_rewind` → re-save slot → `rb_rewound`;
ticks_due from plan (stall/adjust); capture N local records; build all tick blocks. tick_input: copy block. post_tick:
`rb_simulated`, save ring slot t+1, hash it. frame: `rb_flush` (send).

## net_module hooks (transport keeps them)

on_connected → `rbm_session_start(client)`, hook_host → start(host), net_stop → stop; on_player_joined/left (host) →
seat join/leave; on_message with 'SGRB' magic → rollback reliable; on_datagram → rollback; on_snapshot → correction;
client doesn't `send_input`, host no periodic snapshots; default replicate = components + physics in rollback mode.

## Tests (run these)

- `node tests/net/rollback.mjs` — core: host + 3 clients, 40±10 ms, 10 % loss, a drifting client healed, late join,
  leave. Passes.
- `node tests/net/rollback.mjs --engine` (after `node build.mjs`) — two headless players; last run: host 14 rollbacks,
  client 10 (max depth 7), 347 hash checks, 1 mismatch (injected), healed, rtt 118 ms. Passes.

## Office Blast performance (29 Nov, M1 Pro, autostart match, hosting)

Before: ring 10 x 5,887,216 B (physics buffers saved although the world has no bodies), host gpu_ms 1778 (blast).
After: ring 10 x 731,040 B (state + Match/SgNetCapture records + message inboxes; physics out while body-free; inboxes
only when a rolled-back type receives messages); rollback GPU per tick 0.08-0.10 ms tick_input + ~0.10 ms post_tick
(save + hash), SGPU_GPU_PROFILE scopes `module:rollback.*`; SGPU_GPU_FRAMES mean 10.7 ms hosting vs 9.9 ms offline.
Fixed the same day: several captures per frame scheduled only the first tick (client deadlocked behind its own seat
after a catch-up); host relay sends a lagging client's backlog oldest-first; client_retry_later stops the rollback
session (dangling sg_netc*). Open (transport): a client joining during its slow first load times out and never gets
back in.

## Completed 29 Nov evening (the lead's "left" list)

1. **Desync naming**: corrections are now the host's whole ring slot ("SGRL" blob, same state shape) loaded into the
   client's ring and restored from there: bit-identical, warm starts and inboxes included (fallback: the replicated
   SGSN subset when shapes differ, then an exact correction is requested at once). On an open mismatch the client reads
   back its own slot of the correction's tick and diffs it section by section on the CPU:
   `sg_components_rollback_diff` (Type#instance (entity E).Field[i] word W, here vs host), `sg_physics_rollback_diff`
   (body B float F / solver state), state words. Shown as the desync "detail" (editor shows it), logged as
   "rollback: desync diagnosis". Seen live: "BlastBody#0 (entity 2).Here word 12: -0.0339069 here, -0.033891 on the host".
2. **[NetHash]** honoured: a type with `hash_word` contributes only that word per instance to the hashed part (gathered
   with one copy region per instance); its records move to the saved-but-unhashed part.
3. **Big inputs**: inputs larger than a datagram travel as FRAG pieces (up to 8 unacked ticks a frame, oldest first,
   reassembled in 4 slots a seat). Core test `--big` (3000-byte inputs) passes. Also fixed: acks were dropped for big inputs.
4. **Spawns**: the component section is laid out by a grow-only power-of-two capacity per type, so clones don't change
   the layout; the slots past the count are zeroed (hash-stable); each saved tick remembers every type's count; a restore
   to a tick with fewer instances leaves the newer ones (logged once: rollback doesn't undo spawns, spawn from pools —
   netapi's networked spawn should allocate from a pool for rollback types).
5. **Builds**: macOS, Android (arm64-v8a), iOS (libsgpu.a + player) and web (sgpu.wasm, wasm-ld with the weak symbols) build;
   net_hash.comp translates through spvweb + naga (`node tools/web/spvweb-test.mjs build/spv/net_hash_comp.spv`).
6. **Physics determinism** (demolition, `SGPU_ROLLBACK_SELFTEST=20:8`: rewind 8 ticks every 20 frames offline and compare
   each re-simulated tick's hash with its first run): mismatches while bodies move, none once they sleep. Two plain
   offline runs of demolition already differ from tick 10 (hash per tick logged with SGPU_ROLLBACK_TRACE), so the GPU
   physics itself is not bit-deterministic run to run on the same Mac (atomic ordering in the solver/broadphase): physics
   rollback games converge through corrections; exact rollback needs a deterministic physics mode (physics owner).
   Two-player demolition in rollback mode: the client's frames take seconds right after joining (heavy physics while
   catching up); catch-up is now capped at 4 ticks a frame. Physics ring section ~6-8 MB a tick (4 MB of it the warm-start
   hash table): copy only its used part next.

## Completed 29 Nov, late (second "left" list)

- **CPU / Mixed components roll back**: their CPU-side records and transforms are saved per ring slot (comp_rb_parity.cpu)
  and restored with the GPU records; CPU ticks (cpu_run from pre_tick, re-simulated ticks included) read the local seat's
  keys/mouse of the tick being simulated (`sg_rollback_tick_keys`, raw-record games), not the live keyboard.
- **Deterministic physics** (`"physics": { "deterministic": true }`, SG_PHYSICS_DETERMINISTIC): the pair list is sorted
  after the broadphase (bitonic network, kernel PairSort, ~log2(pairs)^2/2 dispatches), colouring uses fixed limits (all
  colour slots, max Jones-Plassmann rounds) and skips the racing speculative round, the overflow colour is put in pair
  order before its serial solve (ColorArgs), Jacobi/fused modes off. Demolition: two offline runs give identical hashes
  every tick (they differed from tick 10 before); costs ~30 ms a frame on demolition (vs 8) for the sort: opt-in.
- **Scene instances in the ring**: the scene module saves the instance records + GPU spawn pool allocator (components read
  Position in a re-simulated tick: it must be that tick's). This was the last gap: demolition with deterministic physics,
  `SGPU_ROLLBACK_SELFTEST=20:8` = 152 checks, 0 mismatches (31 before). Office Blast 152/0, rollback_project 112/0.
  Physics also saves the contact events buffer now.
- **Incremental inboxes**: shaders/engine/net_copy.comp copies an inbox's header + used records only (GPU-driven count);
  the layout keeps the capacity.
- **Windows**: every changed file compiles for x86_64-windows-gnu (zig cc, -DSGPU_BUILD); full Windows link not run here.
- Builds: macOS, Android, iOS, web (wasm) rebuilt after all of it; net_hash / net_copy / PairSort / ColorArgs translate
  through spvweb + naga.

## Completed 30 Nov (third list)

- **Deterministic events / commands** (deterministic physics mode): EventClaim records the smallest pair index per body
  pair, so the same sub-manifold writes each contact record; CmdApplyDet sorts the command queue (up to 1024 records,
  by a 64-bit hash of the whole record) in one workgroup and applies it serially, so spawns take the same body slots
  every run (queues longer than 1024: the rest in queue order).
- **Sort cost**: PairSort now = one groupshared pass for 512-pair blocks + global passes only for masks >= 512 (21
  dispatches for 16K pairs, ~0.9 ms); fixed colour limit lowered to 8 slots (SGPU_PHYSICS_DET_COLORS), the fused
  substep allowed (bit-identical results either way, checked). Demolition: deterministic 7.1 ms/frame vs 6.4 default
  (was 30 ms). Two runs: identical hashes; self-test 152 / 0.
- **Warm-start table packed**: HashPack/HashUnpack store (slot, key, 16 floats) records of used slots only (bounded by
  the pair capacity); demolition's saved tick 7.0 MB -> 4.0 MB (rest: joints 0.7 MB, bodies, scratch, scene instances).
- **Physics tests on macOS**: tests/physics/run.mjs now builds and runs natively (cc + mac/compat, Homebrew's validation
  layer). 108 PASS; FAIL: stress16384 (18.6 ms/step on the M1 Pro against a 16 ms budget set on an RTX A4500: hardware),
  ragdoll_settles (fox maxv 399) and ragdoll_owner_body: in code paths rollback doesn't touch (default physics, no
  rollback module); for the physics/ragdoll owner.
- **Rejoin / far behind**: a client more than 4 x window behind asks for a fresh correction and jumps; a dropped client
  holds its simulation (rbm_session_hold) until the rejoin's correction instead of free-running; Local types skip
  OnFixedUpdate / OnStart / tick kernels / CPU ticks while re-simulating.
- Slow peers: nobody waits for the slowest; the host is the clock (see the video teammate's question).

## Office Blast two-player stall (30 Nov) — findings and fixes

Repro: host `build/sgpu-player ~/Desktop/vidwork/xplat/roles/host --headless --realtime --frames 5400 --host --name HOST`,
8 s later client `... roles/client ... --join 127.0.0.1:27015 --name MAC` (SGPU_ROLLBACK_TRACE=1; my scripts in
/private/tmp/claude-501/rb/plain/).
- A second Office Blast process started while one runs has ~30 s of slow first frames on the M1 Pro even OFFLINE (two
  plain players, no net: second one's first 120 frames 215 ms mean / 1.1 s worst, then 5 ms). Film advice: start and
  join clients in the lobby early.
- Physics stepped its full ~150-300 dispatches every tick with zero bodies (~10 ms/tick on MoltenVK): an empty world (no
  body slot ever used, no joints, no host commands this step; never in deterministic mode) now only applies commands and
  answers queries (0.3 ms). SGPU_PHYSICS_IDLE=0 turns it off.
- Client side fixed: corrections staged through non-blocking upload slots (was a fence wait), catch-up 1 tick/frame and
  only while the machine keeps up (due <= 1), gaps > 2 x window jump via a correction, a client re-requests its
  correction every second until synced, rollback datagrams <= 900 B, Local types skip tick work in resim.
- (The LEFT seen at first was the client hitting its --frames budget, not a bug.)
- Datagram "bursts" were the players' own multi-second frames (transport measured net.c delivering 59-60/60 per second
  beside 800 KB snapshots; datagrams are no longer charged to the snapshot bucket).
- STILL OPEN: GPU contention between two Office Blast processes on one M1 Pro. Whichever submits long command buffers
  starves the other for seconds (host frames 540->660 took 10 s while the client rendered at 60 fps; one host frame
  measured 28 s with every kernel uniformly inflated). Also in state-sync mode (SGPU_NET_MODE=sync: client ~12 fps beside
  the host), so not rollback-specific; rollback suffers because a starved host relays inputs at a few per second and the
  client stalls, then corrections. Next: cap GPU work per submission (split a frame's ticks across command buffers or a
  per-frame tick budget), measure with SGPU_GPU_PROFILE_EVERY=1 on both processes. SGPU_NET_MODE=off|sync|rollback now
  overrides the project's mode for A/B checks.
- Also on my side since: host corrections throttled to <= 2/s (back-to-back 800 KB corrections starved the link); a
  client stalled on unchanged confirmed inputs for 60 frames asks for a correction; a host relaying to a client whose
  ack is older than the input history flags a correction.
- Debug aids added: SGPU_GPU_PROFILE_EVERY=N (frames per profile report), SGPU_TRACE_DESTROY=1 (who destroys GPU
  buffers), rollback debug json now has dg_in/dg_out/rel_in/stored and per-seat acked1, trace lines print timestamps and
  "ms between frames", SGPU_RB_NOSCENE=1 (leave the scene instances out of the ring).

## Record / replay and per-frame budget (30 Nov, late)

- **Tick budget**: at most SGPU_ROLLBACK_TICK_BUDGET (default 4) ticks a frame, re-simulated first; a longer re-simulation
  continues next frame (sg_game_resimulate(game, until, limit) in module.h/game.c/frame.c; settle never trusts hashes of
  [pos, frontier) while a spread re-simulation is under way).
- **Record**: SGPU_ROLLBACK_LOG=<file> writes `SGRB-LOG 1 words=W seats=S` then per final tick `tick hash flags:w0,w1,...`
  per seat. Host/client log a tick only a window behind the present (no rewind reaches it afterwards).
- **Replay**: SGPU_ROLLBACK_REPLAY=<log> SGPU_ROLLBACK_REPLAY_SEAT=k on an offline player: inputs, slot flags, net role
  (host if k == 0), local slot and player count from the log; holds at its end; with SGPU_ROLLBACK_LOG it logs its own
  hashes. Web: ?replay=<url>&replaySeat=k, ?rollbacklog (window.__rollbackLog()). Verified: host+client live, client quits at
  tick 424, host continues; replay of the host log as seat 0: 644/644 hashes equal (scripts in /private/tmp/claude-501/rb/rp).
- **Two Office Blast processes on one M1 Pro**: each needs ~10-12 ms GPU per frame at 60 fps; together they exceed the
  GPU and macOS starves one side for seconds (seen in both state-sync and rollback modes). Use replay to film; for live
  multi-instance runs lower render cost per instance.

## Left / next
1. Joints buffer (0.7 MB on demolition) and the body high-water region are whole copies: pack them like the hash table.
3. GPU-written input words (blast's Ctl) go through netapi's ui-buffer readback into capture — netapi.
4. Correction blob = net_module's SGSN (state + replicated sections); `[Local]` stays from the restored ring slot.
   Correction older than the ring: applied on live state without restoring Local (ok, logged by trace).
5. Not yet built/run: web (weak symbols with wasm-ld, buffer_reference hash shader through spvweb — same pattern as
   comp_merge), Windows, Android/iOS. No emulators until the lead opens integration.
6. Hardening: clones/spawns that change a type's count invalidate the ring (logged; healed by a correction) — rollback
   games should use pools until networked spawn lands (netapi). Physics resim exactness across ring restore is
   untested with a real physics scene (the parts list is everything a step reads; check with a determinism run).
7. Inbox save is whole buffers (~360 KB each): copy only the used records with a small GPU copy kernel reading the
   inbox count (incremental), and trim tick_input to the one players/keyboard variant the tick binds.
8. Larger inputs than one datagram (> ~1100 B a tick) need splitting in send_inputs_to.

## 30 Nov, 03:00-03:20 (new rollback session)

- **Log = a real hash on every line**: SGPU_ROLLBACK_LOG now keeps the ring + GPU hash on while offline too (a host's
  lobby before Host is part of its session; it was all 0000 before), hashes are kept in a module cache (8192 ticks,
  survives the offline -> host session switch), a client's log restarts at its join (its pre-join offline ticks are
  another timeline) and leaves out ticks a correction jumped over. RBM_IO_SLOTS 4 -> 8 (hash readbacks never run out).
- **Roster in the log** (for the replay views video films): `R tick slot connected platform transport rtt name` on any
  seat change (rtt at most once a second), `N tick code room_state flags link` on room changes. A replay answers
  sg_net_player_info_get / sg_net_get_info from them (net_session.c calls rbm_replay_player_info / rbm_replay_net_info):
  names, platforms, rtt (a client seat sees the host at its own rtt), state CONNECTED, role + local slot of the seat,
  code + link (QR) for seat 0. Tick-line parsers (replay_load, video's proof.mjs) skip R/N lines.
- **Web hashes**: the hash kernel stores to the readback slot through a buffer address, which vkweb can't see; without
  `vkweb_cmd_wrote` (RBM_WROTE) every web hash was 0, so web clients never did desync checks. Fixed.
- Verified (/private/tmp/claude-501/rb/rp2: run.sh, cmp.sh, web-replay.mjs): macOS host + client live, host log replayed
  as seat 0 and 1 on macOS and in headless Chrome: 644/644 equal hashes each (client 345/345), no zero hashes.
- Builds: macOS 03:03, Android arm64-v8a + iOS sim/device 03:05, web 03:15 (the web fix is #ifdef __EMSCRIPTEN__ only).
