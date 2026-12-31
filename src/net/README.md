# src/net — host/client replication over any datagram transport

A CPU-side transport and nothing else: inputs, snapshots and messages are opaque bytes; the CPU never
interprets game data. It's polled from the game thread and has no threads of its own (libdatachannel runs its own for
WebRTC, behind a locked queue). One endpoint listens on any number of **datagram transports** at once
(`sg_net_transport` in `sgpu.h`: two callbacks and opaque addresses): UDP for native peers, WebRTC data channels where a
browser is one end, or the developer's own. Files:

| file | what |
|---|---|
| `net.h` | module API (`sg_netc_*`, internal; the public `sg_net_*` in `sgpu.h` are built on it) |
| `net.c` | handshake, sessions, reliable messages (split above 1000 bytes), inputs, unreliable datagrams, snapshot transfer, stats, per-link network simulation; over the endpoint's transports |
| `net_codec.c` | LZ77 codec + 64-bit hash used for snapshot deltas |
| `net_udp.c` | the UDP transport (WinSock / BSD sockets; the web build maps its calls to `web/compat/net_web.h`), addresses, LAN IP |
| `net_rtc.c` | the WebRTC transport: libdatachannel, one unordered `maxRetransmits: 0` channel "sgpu" per peer (wire-compatible with `web/js/net.js`) |
| `net_ws.c` | WebSocket signalling: the endpoint a native host serves on its game port (TCP; https / wss too, through Mbed TLS, own or given certificate), the relay of `sgpu-player --signal` (rooms), and the client native peers use to reach a signalling server (`net_wsc.h`) |
| `net_lan.c` | LAN discovery: UDP broadcast announcements on port 27013, plus Bonjour (`_sgpu._udp`) on Apple platforms |
| `net_code.c` | join codes: the host's IPv4 + port in 4 / 7 / 10 letters |
| `net_mdns.c` | our own mDNS / DNS-SD responder + browser for `_sgpu._udp.local` (Android, Linux, Windows; interoperates with Bonjour) |
| `net_session.c` | the "netsession" module: attaches WebRTC + browser signalling + LAN announce to a host, registers it on the developer's signalling server (WebSocket room + UDP endpoint for hole punching), joins server rooms (punch first, WebRTC fallback), join retries, SG_EVENT_NET events, the public `sg_net_*` queries, `sg_net_signal_serve` (the C server: relay + STUN + rendezvous) |
| `net_module.c` | `sg_module` + `sg_api_hooks` glue for `src/game/module.h` (snapshots, inputs, RPCs, rollback hooks) |
| `net_config.c` | project.json `sgpu.net` (netapi) |
| `../../tests/net/` | `node tests/net/run.mjs`: codec, codes + LAN (+ Bonjour alone), sessions under loss, stalls + rejoin, two processes, WebRTC loopback; `web-join.mjs`: a native host + a headless Chrome joiner; `signal-test.mjs`: a browser host on the signalling server (Node or `sgpu-player --signal`) + a native and a browser joiner |
| `../../tools/net/signal-server.mjs` | the self-hostable signalling server in Node (same protocol as `net_ws.c`'s relay) |

Links against `ws2_32` (+ `iphlpapi`, `bcrypt` with WebRTC) on Windows. `net.c`, `net_codec.c`, `net_udp.c` need only
`sgpu.h`, so the tests build without the rest of the runtime. WebRTC: `node tools/fetch-toolchain.mjs --net[=all]` builds
libdatachannel into `.toolchain/datachannel/<target>`; `build.mjs` links it when present (`SGPU_HAVE_DATACHANNEL`).

## Paths between peers

Native ↔ native (desktop, Android, iOS, a headless host) is plain UDP. A browser on either end is a WebRTC data channel:
a native host serves the browser's signalling itself (`net_ws.c`: `ws://<host>:<port>/sgpu`, JSON
`{"type":"offer","id","sdp","name","platform"}` → `{"type":"answer","id","sdp"}`; non-trickle ICE, the full SDP once
gathered, as the web side does), then `net_rtc.c` carries net.c's datagrams. A browser host needs a signalling
provider: the developer's own signalling server (`tools/net/signal-server.mjs` or `sgpu-player --signal`, rooms of 6
letters; native peers reach it with `net_wsc.h`), BroadcastChannel, or the Firebase adapter. Join codes are the host's address (`net_code.c`, same scheme in
`web/js/net.js`); LAN games announce `'SGLA'` packets by broadcast (`net_lan.c` header documents the format).

## Model

* Host-authoritative. The host is player slot 0. Clients get slots `1..max_players-1` (`max_players` up to 65535; the
  game layer's arrays default to `SG_NETC_MAX_PLAYERS` = 32).
  Each new occupant of a slot gets a fresh generation number (`uint16`, never 0), so `(slot, generation)` identifies a
  player session even when the slot is reused.
* Client → host: one **input record** per tick (fixed size, default 128 bytes). Each packet also carries
  the inputs the host hasn't confirmed yet, up to 8 (the host echoes the newest tick it has). If the client
  stops sending, the unconfirmed ones are resent every 50 ms. The host delivers each `(slot, tick)` at most once,
  in strictly increasing tick order. Late or duplicate records are dropped.
* Host → client: **snapshots**, opaque blobs of any size up to 64 MB. Each one is XOR-delta'd against the newest
  snapshot that client acknowledged, then compressed, fragmented, paced to the client's bandwidth cap, and acked
  per fragment. Lost fragments are resent. The newest complete snapshot wins.
* Both ways: an ordered **reliable message** channel (≤ 1024 bytes each, resent until acked). The transport
  also uses it to send player join/leave notices.
* Module records (GPU component `[Rpc]` calls, `net_module.c` "module records"): reliable messages of `'SGRP'` + up to
  15 opaque 64-byte records (`SG_NET_RECORD_BYTES`, `sg_module.net_outgoing` / `net_incoming` in `game/module.h`).
  The CPU reads only word 2's routing bits (mode All/Owner/Others/Host, destination slot). Clients send every record
  to the host; the host hands those meant for it to its components module and forwards the rest (Owner: to that slot;
  Others/All: to every other client), writing the origin slot into bits 16-23. A full send queue drops the batch
  with a warning.

## Game layer integration (what `net_module.c.pending` does)

Bind to `src/game/module.h`: register an `sg_module` named `"net"` (order 30) and an `sg_api_hooks` with
`net_host / net_join / net_leave`. The hooks create the transport, using
`sg_game_module_state(game, "net")` to find the per-game state.

### Config to pass

```c
sg_netc_config c = { .size = sizeof c };
c.port         = port ? port : project["sgpu"]["net"]["port"] (default 27015);  // host only
c.max_players  = sg_game_max_players(game);          // project "sgpu.players"
c.tick_rate    = 1 / sg_game_tick_delta(game);
c.input_size   = 128;                                // the record below; host and client must agree
c.content_hash = sg_hash64(project JSON text);       // host rejects clients running other content
c.name         = player name;
// bandwidth (2 MB/s per client), timeout_ms (5000), snapshot_history (8): defaults are fine
```

### Every frame, in `update(dt)` (CPU, before the frame is recorded)

**Host**

1. `sg_netc_poll(net, &cb, state)`. Callbacks fire inside the poll:
   * `on_player_joined(slot, gen)`: `sg_game_set_player_input(game, slot, zeros…, connected = 1)`
   * `on_player_left(slot, reason)`: `sg_game_set_player_input(..., connected = 0)`
   * `on_input(slot, tick, rec)`: store the record. Take held keys, toggled keys, mouse and buttons
     from the newest record. OR the pressed bits, and sum `delta`, across all records delivered since you
     last applied them. Several records can arrive per frame and some can be missing, so never assume one per tick.
2. For each connected slot, `sg_game_set_player_input(...)` with the accumulated state, then clear the
   pressed row and the mouse delta.
3. `sg_netc_set_tick(net, sg_game_tick_index(game))`.
4. Every `1 / sgpu.net.rate` seconds (default 20 Hz): read back the replicated resources (state SSBO,
   `Buffer A..D` images, later physics), serialize them into one blob, and call
   `sg_netc_send_snapshot(net, sg_game_tick_index(game), blob, len)`. The tick is the host simulation tick of
   the data. The call copies the blob, so you can reuse your buffer. Calling it at a fixed rate is enough: clients that
   are still busy skip intermediate snapshots by themselves.
5. `sg_game_set_net_status(game, 1, stats.player_count, 0, stats.rtt_ms)`.

**Client**

1. `sg_netc_poll(net, &cb, state)`.
   * `on_connected(slot, gen, tick_rate, server_tick)`: our slot. Record it with
     `sg_game_set_net_status(game, 2, …, slot, …)`. You can align the local tick to `server_tick` here.
   * `on_snapshot(tick, bytes, len)`: the bytes are only valid during the callback. **Copy them, then apply
     after the poll**, because several snapshots may arrive in one poll and only the last one matters. The
     snapshot is verified (64-bit hash) and complete.
   * `on_disconnected(reason)`: tear down (`sg_netc_destroy`) and go offline, or show the reason.
2. If a snapshot arrived, upload it into the replicated GPU resources. Uploading only the newest is correct
   (states, not deltas). The client then keeps simulating locally from that state until the next one arrives
   (implicit prediction). Optionally set the local tick to the snapshot tick plus about `rtt / 2 / tickDelta` ticks.
3. Build this frame's input record and call `sg_netc_send_input(net, seq, rec, 128)`. It goes out immediately.
   `seq` must strictly increase. Use the local tick, bumped by 1 when no tick ran this frame. The tag is used
   only for ordering and dedup on the host.
4. `sg_game_set_net_status(game, 2, stats.player_count, slot, stats.rtt_ms)`.

Never call `sg_netc_destroy` from inside a callback. Call it from `net_leave`, module `destroy`, or after the poll.
`sg_netc_poll` should run at least once per frame. More frequent polling raises snapshot throughput when the
frame rate is low.

### Input record (128 bytes, little endian)

```c
typedef struct net_input_record {
    uint8_t  held[32];     // bit k = JS keyCode k held        (keyboard texture row 0)
    uint8_t  pressed[32];  // went down since the previous record (row 1; host ORs until applied)
    uint8_t  toggled[32];  // toggle state                       (row 2)
    float    mouse[4];     // iMouse (view pixels, bottom-left origin)
    float    delta[2];     // raw mouse motion since the previous record (iMouseDelta; host sums)
    uint32_t buttons;      // bit0 left, bit1 right, bit2 middle
    uint32_t reserved;     // 0
} net_input_record;
```

On the host this unpacks into the `keys768` (3×256 bytes, 0/1) argument of `sg_game_set_player_input`.

### What net_module.c.pending still needs from core

* All the `module.h` accessors it calls must be implemented: `sg_game_state_buffer`, `sg_game_buffer_image`,
  `sg_game_set_player_input`, `sg_game_set_net_status`, `sg_game_max_players`, `sg_game_tick_index`,
  `sg_game_tick_delta`, `sg_game_module_state`, `sg_game_push_event`.
* There's no accessor for the **local** player's input yet. The glue reads `held / pressed_frame / toggled /
  mouse / delta_frame` from `game_internal.h`. Suggested accessor:
  `sg_game_get_local_input(game, keys768, mouse[4], delta[2], &buttons)`.
* Physics replication needs an export/import pair from `src/physics` (body buffer readback and upload).
  `"physics"` in `sgpu.net.replicate` is ignored until that exists.
* Readback and upload use blocking `sg_immediate_*` at the net rate. That's correct because the core barriers are
  ALL_COMMANDS scoped and run on the same queue. An async readback ring would remove the stall.

## Wire format

**Open:** in rollback mode, inputs too big for one datagram (more than about 880 bytes a player and tick, `PK_FRAG` in
`rollback.c`) are not proven: `node tests/net/rollback.mjs` fails in that part. Read the note at the top of
`tests/net/rollback_test.c` before a game's input grows that far.

All integers are little endian. A datagram is at most 1200 bytes. Every datagram starts with
`u16 magic 0x4753 ("SG") · u8 protocol (2) · u8 type`. Protocol 2 (this file): 16-bit slots, the platform in HELLO and
the roster, split messages, 32-bit fragment indices, unreliable datagrams.

| type | body |
|---|---|
| 2 HELLO (c→h) | `u32 nonce · u64 content_hash · u16 input_size · u8 name_len · name · u8 platform` (resent every 200 ms) |
| 3 WELCOME (h→c) | `u32 nonce · u32 token · u16 slot · u16 generation · u16 tick_rate · u16 max_players · u64 server_tick` |
| 4 REJECT (h→c) | `u32 nonce · u8 reason` (FULL, VERSION, CONTENT, INPUT) |
| 5 DISCONNECT | `u32 token · u8 reason`, sent 3× (LEFT, KICKED, HOST_SHUTDOWN, TIMEOUT) |
| 1 DATA | `u32 token · u32 seq · u16 msg_ack` + chunks |

The host matches a DATA packet to a session by `token` **and** (transport, source address). A reconnect from the same address
with a new nonce replaces the old session. `msg_ack` is the next reliable message id this side expects
(cumulative ack). `seq` drives incoming loss measurement. Chunks are `u8 kind` + body:

| chunk | body |
|---|---|
| 1 MSG | `u16 id · u8 kind (0 user, 1 joined, 2 left; +0x80 = more parts follow) · u16 len (≤ 1000) · bytes`. Ordered, 64-message window, growable queue; a message above 1000 bytes goes as consecutive parts and is delivered whole. Resent after `1.5·rtt + 30 ms` (clamped 50..1000) until acked. Joined: `u16 slot · u16 generation · u8 platform · u8 name_len · name`; left: `u16 slot · u8 reason` |
| 2 INPUT (c→h) | `u8 count · u16 size` + count × (`u64 tick · bytes`), newest first, unconfirmed only |
| 7 INPUT_ACK (h→c) | `u64 newest delivered tick` |
| 3 FRAG (h→c) | `u32 snap_id · u32 base_id · u64 tick · u32 raw_len · u32 comp_len · u64 hash · u8 flags · u32 index · u32 count-1 · u16 len · data` (≤ 1100 data bytes) |
| 4 STATUS (c→h) | `u32 snap_id · u32 newest_complete · u8 flags (1 = baseline missing/decode failed) · u32 first_missing · u16 nbytes · bitmap` (fragment bits from first_missing, ≤ 512 bytes) |
| 5 PING | `u32 sender ms` |
| 6 PONG | `u32 echoed ms · u16 held ms · u16 receiver's incoming loss ×10000` |
| 8 DGRAM | `u16 len · bytes` (≤ 1150): unreliable, unordered, never resent (`sg_netc_send_datagram` / `on_datagram`) |

**Snapshot pipeline.** The host keeps the last `snapshot_history` snapshots (refcounted). Each client pins the
newest one it acknowledged as its *baseline*. A transfer is `delta = cur XOR baseline` (over the common length;
the tail goes raw), then `net_codec` LZ (stored raw when that doesn't shrink it), split into 1100-byte fragments.
The encoding is cached per (snapshot, baseline), so clients on the same baseline share it. Up to 4 transfers per
client can be in flight. A new transfer starts only once every in-flight one has had all of its fragments sent once, so a client
that is limited by bandwidth skips snapshots instead of queueing them. Fragments are paced by a token bucket
(`bandwidth` bytes/s, 100 ms burst; every packet to the client counts against it). Loss recovery works two ways. The first is
fast retransmit: a fragment counts as lost once a fragment sent more than `rtt/4 + 5 ms` after it has been acked.
The second is a timeout of `1.5·rtt + 50 ms`. The client reassembles up to 4 snapshots at once and keeps 6 decoded baselines.
It verifies the hash and delivers a snapshot only if it is newer than the last one delivered; older assemblies are then dropped.
If the baseline is missing or the hash doesn't match, it sets flag 1 and the host restarts that client from a full snapshot.

**Codec** (`net_codec.c`). The stream is a series of `varint L · L literals · varint M [· varint D]`. `M = 0` ends it. Otherwise copy `M` bytes
from `D` back, overlap allowed, so zero runs are nearly free. It uses a greedy 64K-entry hash matcher with skip
acceleration. The decoder bounds-checks everything (it's fuzzed in the tests). A 4 MB sparse XOR delta compresses
to about 16 KB in about 2 ms.

**Stalls and keepalive.** A long gap between polls (a load, a debugger) is not counted against peers, and a small
keepalive thread per endpoint (native only) sends `PT_KEEPALIVE` (type 6: `u32 token`) to UDP and relay peers every
200 ms while the game thread hasn't polled for 400 ms, so a stuck but alive peer is never timed out; a vanished one
still is after `timeout_ms` (`SGPU_NET_TIMEOUT_MS`). WebRTC peers (browser tabs, which have no thread to speak while
the page is busy) get at least 20 s. A host answers a dropped session's packets with DISCONNECT(TIMEOUT)
so it rejoins at once, and a joiner connects only once its game has loaded. `SGPU_NET_DEBUG=1` traces handshakes,
`SGPU_NET_NO_KEEPALIVE=1` turns the thread off.

**Timers.** Heartbeat after 100 ms of silence, ping every 250 ms, RTT as an EWMA, disconnect after `timeout_ms`
(default 5 s) without any packet. The client gives up connecting after `timeout_ms`.

## Debugging

* `sg_netc_set_sim(net, &(sg_netc_sim){ .loss = 0.2f, .latency_ms = 25, .jitter_ms = 25, .duplicate = 0.02f })`
  applies loss, latency, jitter (reordering) and duplication to everything this endpoint sends.
* `sg_netc_stats_get` (totals, mean RTT, loss in and out, rates, snapshot and input counters) and `sg_netc_peer_stats(slot)`.

## Tests (`node tests/net/run.mjs`)

* codec: round trips over zeros, random, patterned, sparse and repetitive data at sizes from 0 B to 1 MB.
  Corrupted streams must not crash. Speed is measured on a 4 MB delta.
* session, with a host and 3 clients on loopback, 20% loss, 25±25 ms latency and 2% duplicates on every endpoint:
  * handshake, distinct slots, full rosters and names
  * rejects for wrong content hash, wrong input size and a full server
  * 600 ticks of inputs per client: all delivered, strictly ordered, byte-exact, duplicates dropped
  * 150 reliable messages each way per client, exactly once and in order
  * RTT and loss estimates in range
  * 120 snapshots of about 4 MB (1 MB random, the rest patterned; random mutations every tick; grows at step 30,
    shrinks at step 50). Every delivered snapshot is checked against the host's hash for its tick, and the final
    state is compared byte for byte. Wire bytes must be under 1/8 of raw (in practice about 5 MB for 280 MB raw).
  * graceful leave, then rejoin into the same slot with generation + 1 and a fresh full snapshot
  * timeout detection on both host and client, and kick
* host shutdown notice over IPv6 loopback (skipped if IPv6 isn't available)
* bandwidth cap: 300 KB/s against 400 KB incompressible snapshots at 20 Hz. The measured rate must be within
  0.6–1.08× of the cap, with snapshots skipped.
* two processes over real sockets: `net_test --host 0` and `net_test --client <port>` exchange 200 inputs,
  deterministic snapshots that the client regenerates and compares, and messages, then disconnect gracefully.

## Known limits

* IPv4 and IPv6 (the host socket is dual-stack). No NAT punching or relay yet (the transport seam carries them:
  `SG_NET_PATH_RELAY`); UDP is unencrypted (WebRTC peers get DTLS), and the token only stops stale or
  spoofed-by-accident packets, not attackers.
* A client on the same baseline gets one snapshot per round trip at most when deltas are tiny, multiplied by the
  4-deep pipeline. At 20% loss and about 80 ms RTT, roughly 55% of 20 Hz snapshots reach each client.
* Memory: the host holds `snapshot_history` raw snapshots plus pinned baselines. Each client holds up to 6
  decoded baselines. For 64 MB states that's a lot; lower the history or replicate less.
* Snapshot size: `max_snapshot_bytes` (default 64 MB; 32-bit fragment indices allow 4 GiB). Input record ≤ 1024 bytes
  (one datagram; 8× redundancy only fits for records of ≤ 128 bytes, larger ones get proportionally less). Reliable
  messages: `max_message` (default 1 MiB), growable queue. Datagrams ≤ 1150 bytes.
* Inputs that are lost in every redundant copy *and* overtaken by a newer delivered input are dropped by design (latest-ordered).
