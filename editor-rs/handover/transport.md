# transport — handover (cross-platform multiplayer transport)

Teammate "transport". Brief: `multiplayer-brief.md` (incl. the developer's "no limits that don't scale", "no built-in
third party", "standalone first" principles). Not committed (the lead commits).

## What works (checked, seconds, loopback)

| check | result |
|---|---|
| `node tests/net/run.mjs` (now builds natively on macOS; Windows path unchanged) | codec, join codes + LAN discovery (2 hosts + listener on one machine), host + 3 clients at 20% loss: inputs, reliable messages incl. 5-7 KB split ones, unreliable datagrams both ways, 4 MB delta snapshots, reconnect, timeouts, kick, IPv6, bandwidth cap, two processes; WebRTC loopback |
| WebRTC loopback (`tests/net/rtc_test.c`) | native host on the WebRTC transport only ← native client: channel open in ~5 ms, handshake, inputs, 20 KB message, datagrams, 300 KB snapshot |
| two macOS players | `sgpu-player examples/net-dots --headless --host 27115` + `--join <code>`: joined over UDP, SG_EVENT_NET events in --event-log |
| macOS host ↔ headless Chrome | `node tests/net/web-join.mjs <web export of net-dots>`: the page joins by code via the host's WebSocket signalling + WebRTC in ~1 s, both see 2 players, rtt 28 ms |
| builds | macOS dylib + player (WebRTC linked), Android arm64-v8a + x86_64, iOS device / simulator / Catalyst (all with WebRTC), web runtime (`tools/web/build.mjs`), Windows: net sources + libdatachannel cross-compiled and linked into an .exe with zig |

## What was built

- **net.c on datagram transports** (`sg_net_transport` in sgpu.h): up to 8 per endpoint, peers keyed by (transport,
  address). UDP moved to `net_udp.c`. Protocol 2: u16 slots, max_players up to 65535 (dynamic arrays), platform in
  HELLO + roster, reliable messages split/reassembled up to `max_message` (1 MiB default) with a growable queue,
  32-bit fragment indices, **unreliable datagrams** (`sg_netc_send_datagram` / `on_datagram`, for rollback), per-link
  simulation incl. a bandwidth queue (`sg_netc_set_link_sim`).
- **WebRTC** (`net_rtc.c`, libdatachannel + libjuice + usrsctp + Mbed TLS): one unordered maxRetransmits=0 channel
  "sgpu" per peer, the same as web/js/net.js. `tools/build-datachannel.mjs` (via `fetch-toolchain.mjs --net[=all]`)
  builds pinned sources for macos (universal), ios, ios-sim, ios-catalyst, android-arm64-v8a, android-x86_64, windows
  (zig cross). build.mjs links per target when `.toolchain/datachannel/<target>` exists (`SGPU_HAVE_DATACHANNEL`,
  `RTC_STATIC`), else stubs.
- **Browser signalling served by native hosts** (`net_ws.c`): HTTP + WebSocket on the game port (TCP); GET /sgpu.json
  for info. Web side: `directSignalling` in web/js/net.js; `?join=CODE` / `?join=ip:port` needs no net.json.
- **Join codes** (`net_code.c` = `joinCode/parseJoinCode` in net.js): host IPv4 + port in 4/7/10 letters of
  `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; links ending in a code accepted; uvec2 packing for the GPU.
- **LAN discovery** (`net_lan.c`): 'SGLA' broadcast every 1 s on 27013 (shared port), query 'SGLQ'.
- **Session module** (`net_session.c`, module "netsession" order 31): attaches WebRTC + signalling + LAN to any host,
  SG_EVENT_NET (35) events, the public API: `sg_net_host_room`, `sg_net_join_room`, `sg_net_set_room_state`,
  `sg_net_get_info`, `sg_net_player_info_get`, `sg_net_lan_list`, `sg_net_set_sim`, `sg_net_host_add_transport`,
  `sg_net_join_transport`, `sg_net_code_*`, `sg_net_local_platform`.
- **net_module.c** (small, kept everyone's hooks): `c.platform`, join codes decoded in hook_join (not on web),
  `join_via` + `net_module_join_via` at the end.
- **macOS player**: `--host [PORT]`, `--room`, `--join`, `--name`, `--event-log`, `--frames 0` = forever when
  networking, prints `SGPU_ROOM {...}`; headless host reports platform `headless`.
- Android manifest: INTERNET / ACCESS_NETWORK_STATE / ACCESS_WIFI_STATE; iOS Info.plist: NSLocalNetworkUsageDescription.
- Docs: `src/net/README.md` (files, paths, protocol 2), `docs/multiplayer.md` "Transport" (between the
  `<!-- transport -->` markers; netapi owns the rest of the file).

## Round 2 (lead's items, all checked on loopback)

- **Signalling server** (the developer's choice, optional): `tools/net/signal-server.mjs` (Node, `--tls-port` with a
  real cert, `--www` to serve the export) and `sgpu-player --signal [PORT] [--cert --key]` (`sg_net_signal_serve`,
  net_ws.c relay mode); the same protocol as a host's own endpoint + `host`/`room` messages. Native WebSocket client
  `net_wsc.h` (in net_ws.c). Hosts register a 6-letter room when `sgpu.net.server` / `SGPU_NET_SERVER` is set
  (`sg_net_info.room`); 6-letter codes join through the server (native: WebRTC, net_session.c `server_join`).
  Web: `serverSignalling`, `?server=wss://...` or net.json "server". Tests: `tests/net/signal-test.mjs` — browser host
  + native joiner via Node (joined in 0.5 s) and via `sgpu-player --signal` + a second browser joiner: all 3 see 3 players.
- **wss on the host**: net_ws.c detects TLS per connection on the game port, Mbed TLS, self-signed P-256 cert made at
  start (or SGPU_NET_TLS_CERT/KEY), fingerprint logged; https GET /sgpu.json + wss upgrade checked with Node.
  Which combinations work (phones): table in docs/multiplayer.md.
- **Bonjour** on Apple in net_lan.c (dns_sd: register + browse + resolve + TXT), merged with broadcast;
  SGPU_NET_LAN_NO_BROADCAST=1 = Bonjour only (test: seen in ~1 s). Info.plist gets NSBonjourServices. Android NsdManager
  not built (broadcast there).
- **Join order / stalls**: stall compensation in sg_netc_poll, DISCONNECT(TIMEOUT) to stale sessions, join retries
  forever with CONNECTING events, `sgpu.net.joinWait` cap → FAILED. Test "stalls" in tests/net.

## Round 3 (lead's last two items)

- **Android LAN**: own mDNS/DNS-SD (`net_mdns.c`, `_sgpu._udp.local` on 224.0.0.251:5353) merged into net_lan.c on
  non-Apple platforms; Apple keeps dns_sd (SGPU_NET_LAN_MDNS=1 forces ours). Interop checked on macOS both ways with
  Apple's Bonjour (31 ms / 786 ms). Android player takes a Wi-Fi MulticastLock via JNI + CHANGE_WIFI_MULTICAST_STATE.
  NsdManager itself would need Java listener classes (the APK is hasCode=false); mDNS is the same protocol.
- **Hole punching + STUN through the self-hosted server**: UDP on the server's port (Node + `sgpu-player --signal`):
  STUN Binding responder; 'SGRB' host registration from its game socket (keeps the NAT mapping, learns its public
  address), 'SGRJ' join → 'SGRE' endpoints to the joiner + 'SGRP' to the host, simultaneous 'SGRQ'/'SGRA' probes to
  public + LAN endpoints, winner socket handed to net.c (sg_net_join_transport path). No punch in 4 s / browser host →
  WebRTC through the server. Server STUN auto-added to native and web ICE. Tests: `tests/net/punch-test.mjs` (Node
  and C servers: punched in 0.25 s, plain UDP; STUN answers the sender's address), signal-test still passes
  (native → browser host falls back to WebRTC, 3 players).

## Round 4: relay (SG_NET_PATH_RELAY)

- Server UDP (Node `--relay-rate`/`--no-relay`, C `SGPU_NET_RELAY_RATE`/`SGPU_NET_NO_RELAY`): 'SGRR' room · nonce →
  session (u32) → 'SGRr' to the joiner, 'SGRT' to the host; 'SGRD' session · datagram forwarded between the two
  addresses, token bucket per session (4 MB/s default), idle 60 s expiry.
- net_session.c: `relay_tp` transport (virtual addresses 'L' · session, path RELAY) on the host's game socket (added to
  its endpoint when it registers) and on the joiner's socket. Fallback: LAN + public probes → WebRTC (8 s) → relay.
- Test: `node tests/net/punch-test.mjs --relay` (SGPU_NET_NO_PUNCH + SGPU_NET_NO_WEBRTC on the joiner): joined through
  the relay with the Node and the C server, session still up 1.5 s later. Browsers behind symmetric NATs: TURN via
  sgpu.net.ice (documented), no TURN in our server.

## Round 5: joins that survive slow loads (rollback + blast reports)

- net.c: stall compensation also covers the first poll; DISCONNECT(TIMEOUT) to dropped sessions; keepalive thread
  (PT_KEEPALIVE, native, UDP + relay peers, when the game thread hasn't polled for 400 ms); SGPU_NET_DEBUG=1 trace;
  SGPU_NET_TIMEOUT_MS. tests/net: "stalls" + "keepalive".
- net_module.c: a client connects only once sg_game_loading() is 0 (30 s cap), retries too.
- Rollback: a joiner far behind jumps to a fresh correction (done in rollback.c).
- Host() while already hosting (same port / port 0) is a no-op (logs "already hosting"). It wasn't the cause of
  blast's HOST_SHUTDOWN (instrumented rerun: never fired). Reason 4 explained by blast with the new DISCONNECT trace
  (SGPU_NET_DEBUG=1): the host process ending (its --frames ran out under 7-10 s stalls on an overloaded Mac). Not a bug. Reconnects don't wait for loads.
  Blast's --match repro: session up for the client's whole 18 s; host poll gaps of 2.5-8 s, cause unknown. (WITHDRAWN: "hash
  divergence": 79/289 compared predicted ticks and shows nothing either way.)

## Round 6: datagram timing

- Rollback's "bursty datagrams" were frame stalls (GPU contention between two Office Blast processes on one Mac, same in
  state-sync mode), not net.c: test "datagrams beside 800 KB snapshots" (60/s each way, worst second 59/60). Datagrams
  are no longer charged to the snapshot bucket.

## Round 7: the "LEFT after a catch-up burst" blocker

CORRECTION: the reported drop was never reproduced. The failing "catch-up burst" run had SGPU_NET_NO_KEEPALIVE=1 (set for
the suite): a 2.5 s stall against a 2 s timeout, nothing to do with a burst or a browser. It was then moved to run with
the keepalive on and passed; the 20 s WebRTC timeout is a separate guess that no test exercises. "A stuck native peer is
never dropped" is also false: the keepalive is armed only after a client has PROCESSED the WELCOME (ka_refresh), while the
host's timeout starts at the HELLO. See take3 below.

No log of a spurious LEFT is known (blast relayed the claim from rollback). The surviving LEFT logs
(office-blast/out/loopback-failing-30nov) end in a client exit. Also withdrawn by blast: round 5's "Reason 4 explained"
for the FIRST report (its log is gone) and load as the established cause of those stalls. Both open.

Also don't use 3/441 and 65/1892 (confirmed flags of event 2001): the flag is written only at a tick's first simulation
(sgEmit returns while re-simulating), so it can't say whether inputs arrived. The network is neither cleared nor accused.
HELLO-to-WELCOME unit test: only after ROLLBACK says its measurement is over (lead).

take3 (Android emulator, reason 2), from logs only: the host dropped it (host.log: join, 3568 ms unpolled, drop at
6115 ms silent). The client's own 5 s timeout is ruled out by logcat (connected 03:21:47.3, gone 49.1). Likely but not
proven: the client sent HELLO >= ~7.8 s before it processed WELCOME, unprotected. Unknown: what the client was doing in
that window, whether any packet was lost, why no second HELLO came before the end. No code changed, no run made.


- Not the burst itself (tests/net "catch-up burst": 1500 inputs + 1500 datagrams after a stall, all delivered). Fixed the
  real gap: peers without a keepalive (WebRTC = browsers; a page's own link, now labelled WEBRTC instead of UDP) get at
  least 20 s before a timeout (peer_timeout in net.c); UDP / relay peers keep 5 s + the keepalive thread.
- Built: native runtime + web/build/sgpu.js. Android / iOS players need their rebuild to pick it up.

## Left / next

1. Phone browsers on real devices: verify the "server with a real cert" path and the self-signed accept-once path.
2. Real NATs (integration phase): punching across two home routers, symmetric NAT → needs a relay (TURN or our own
   relay mode of the server, `SG_NET_PATH_RELAY` reserved). Native Firebase adapter only if a project wants it.
4. Android / iOS players now take `--host [PORT]`, `--join CODE|LINK|HOST[:PORT]`, `--name` (Android extras, iOS
   launch args); built, not run on a device (integration phase).
5. Windows: build.mjs links WebRTC on Windows (zig) — not run on a Windows machine; `tests/net/run.mjs` Windows path
   unchanged (rtc test is native-only on macOS/Linux).
6. Integration phase (lead): real devices, emulator Android ↔ iOS sim ↔ web ↔ macOS matrix.
