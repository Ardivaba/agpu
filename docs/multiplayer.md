# Multiplayer

<!-- netapi owns this page; the sections between the rollback / transport / editor-net markers are written by those
teammates. -->

Every A&GPU game can be multiplayer, on every platform at once: a phone, a browser tab, a Mac and a headless server
play in the same room. A single-player game becomes a rollback multiplayer game with one project setting and one input
struct, and you keep full control: every piece is per component, overridable and visible.

| | |
|---|---|
| **Rollback built in** | late inputs rewind and re-simulate on the GPU in the same frame; the host's state hash heals any drift, so float games converge too |
| **State sync built in** | `[Sync]` fields, interpolation, owner prediction, ownership, RPCs: the s&box model, in fewer lines |
| **Mixed per component** | `[Network( NetMode.Rollback / Sync / Local )]`: a rollback match, a state-synced world, a local HUD, in one game |
| **Cross-platform** | native UDP between native peers, WebRTC where a browser is one end; any platform hosts (docs below: "Sessions") |
| **GPU snapshots** | the whole simulation is copied, hashed and restored on the GPU: no CPU serialisation, no per-object code |
| **One input path** | a `[NetInput]` struct, bit-packed (a Pong player sends 3 bits a tick), read the same way offline, rolled back or state synced |

## Quick start: from single player to multiplayer

1. Put what a player does in one struct, with a `Capture()` that reads this machine's input:

   ```csharp
   [NetInput]
   public struct PongInput
   {
   	[Bits( 2 )] public int Move;   // -1, 0, +1
   	public bool Serve;
   	public static PongInput Capture() => new PongInput
   	{
   		Move = (Input.Down( "W" ) ? 1 : 0) - (Input.Down( "S" ) ? 1 : 0),
   		Serve = Input.Down( "space" ),
   	};
   }
   ```

2. Read each player's input in `OnFixedUpdate` instead of `Input.*`:

   ```csharp
   var left = Network.Input<PongInput>( 0 );    // slot 0: the host (or you, offline)
   var right = Network.Input<PongInput>( 1 );
   ```

3. Turn it on in `project.json`:

   ```json
   "sgpu": { "players": 2, "net": { "mode": "rollback" } }
   ```

That's the whole port. Offline, slot 0 is this machine and the game plays as before. `Network.Host()` from a button
(or `sgpu-player --host`) opens a room on any platform; others join with the room code, a link, a QR code or the LAN
list (`Network.Join( code )`, `sgpu-player --join CODE`). Complete game: [`examples/net-pong`](../examples/net-pong)
(rollback, integer physics, a bot on the empty side, a GSX lobby, 120 lines). State sync with physics and prediction:
[`examples/net-arena`](../examples/net-arena).

## Concepts

* **Slots.** Every player has a slot: 0 is the host (or the only player offline), clients get 1, 2, ... up to
  `maxPlayers` (no fixed cap). `Network.LocalSlot` is this machine's. Seats a game fills with bots are just slots
  nobody is connected to (`Network.Player( s ).Connected`).
* **Every machine runs the same code.** There is no "server code" and "client code": `OnFixedUpdate` runs everywhere.
  What differs is who is the authority for which data, chosen per component and per field.
* **Modes, per component type.** The project's `sgpu.net.mode` is the default; `[Network( NetMode.X )]` overrides it.
  * `Rollback`: every machine simulates the type from everyone's inputs; late inputs rewind and re-simulate; the host's
    hash decides. Best for anything input-driven and competitive (fighting games, platformers, sports, Office Blast).
  * `Sync`: the host simulates and sends snapshots of the `[Sync]` / `[State]` fields; clients run the same code between
    snapshots, predict what their own player drives (`[Predicted]`) and blend everyone else (`SyncFlags.Interpolate`).
    Best for big worlds, physics props, many players.
  * `Local`: this machine's only: HUD, camera, effects, menus. Never rewound, hashed, corrected or replicated.
* **Fields.** `[Property]` and `[State]` / `[Sync]` travel; `[Local]` (and plain fields) stay on this machine.
* **Input.** The `[NetInput]` struct is the one way player intent travels in both modes. Capture() runs on the CPU
  (zero readback latency) once per tick; GPU code that needs to put something in the next input (a lobby command a
  GSX button decided) calls `Network.SetInputWord( w, v )` and Capture() reads it with `Network.InputWord( w )`.
* **Owner.** `[Owner] int Slot` names the player who controls an instance: its input drives it, `[Predicted]` fields
  are kept on its machine, `Rpc.Owner` reaches it, `Network.Controls( Slot )` is true there (s&box's `!IsProxy`).
  Transfer ownership by writing the field on the authority (the host, or through an `[Rpc( To = Rpc.Host )]`).

<!-- rollback -->
## Rollback and prediction

`"sgpu": { "net": { "mode": "rollback" } }` turns it on. The game declares its input once (a `[NetInput]` struct,
or nothing: then every seat's raw keys and mouse travel as a 128-byte record and `Players.Input(slot)` keeps working),
reads it in `OnFixedUpdate` with `Network.Input<T>(slot)`, and the engine does the rest: every peer simulates every
seat, nobody waits for anybody, and a late input rewrites the past in the same frame.

### What happens every tick

1. **Capture.** Each machine captures its own seat's input once per new tick (the game's `Capture()`, compiled for the
   CPU, so it costs no readback) and schedules it `inputDelay` ticks ahead. The input goes to the host in an
   unreliable datagram that repeats every tick the host hasn't acknowledged; the host relays every seat's inputs to
   every client the same way.
2. **Predict.** A seat whose input for this tick hasn't arrived gets a prediction: its newest known input repeated.
   `sgNetSlotFlags(slot) & SG_NET_PREDICTED` (`Network` in GPU#) tells the game which seats are guessed.
3. **Snapshot.** After every tick the whole simulation state is copied, on the GPU, into a ring of `rollbackWindow + 2`
   ticks: the state buffer, every rolled-back component type's records ( `[State]`, `[Property]`, `[Local]`, message
   inboxes), the physics bodies with their warm-start caches, joints and islands, and any `Buffer A..D` listed in
   `"replicate"`. No CPU readback, no headers: plain buffer copies, sized by what the modules report.
4. **Rewind.** When a real input arrives and differs from the prediction used, the next frame restores the ring slot of
   that tick and re-simulates up to the present before its new ticks, all in one command buffer. GPU simulations make
   this cheap: a re-simulated tick is the same dispatches as a normal one.
5. **Hash.** Every saved tick is hashed on the GPU (64-bit, integer-only, fixed order: the same bits on Metal, Vulkan,
   Adreno and WebGPU for the same words). The hash covers the cross-machine state only (component records, physics
   bodies, the state buffer), not `[Local]` fields or caches. The result is read back a few frames later.

### Host authority and healing

The host is the authority. It sends the hashes of its confirmed ticks (every seat's input known) and each client
compares them with its own confirmed ticks. A mismatch is recorded as a desync report and answered with a
**correction**: the host restores the state of a confirmed tick from its ring, sends it through the delta snapshot
pipeline, and the client loads it at that tick and re-simulates forward with the inputs it has buffered. Games that
are bit-identical across GPUs (integer simulations like Office Blast) never need one; games that aren't (floats on
different GPUs) converge anyway, a correction at a time. `"correction": "auto"` also sends one every 300 ticks;
`"mismatch"` only on demand; a number sets the interval. A joining client always starts from a correction, so late
joins need nothing else. A correction is the host's whole saved tick (same build, same state shape), loaded into the
client's ring and restored from there, so the corrected state is bit-identical to the host's; if the shapes differ
(a scene still loading) the replicated part goes first and an exact correction follows.

Every desync report names what differs: the client compares its own saved tick with the host's correction word by
word and reports the first difference, e.g. `BlastBody#0 (entity 2).Here word 12: -0.0339069 here, -0.033891 on the
host` (component type, instance, entity, field and array index; a physics body and float; or a state word).

Joins and leaves are part of the confirmed stream: the host picks the tick a seat joins or leaves and every peer
applies it at exactly that tick, re-simulation included (`SG_NET_JOINED` / `SG_NET_LEFT` in the slot flags). A seat
that falls further behind than the window doesn't stall the room: the host declares its predicted inputs final and
tells its owner, who re-simulates.

### Fire once

Events emitted by a re-simulated tick (sounds, particles, logs, user events, scene loads) are dropped: they fired the
first time the tick ran. Frame code (`OnUpdate`) runs once per frame after every re-simulated tick, so presentation
always reads the newest state. `Network.IsResimulating` / `sgNetResimulating()` is there for anything else that must
not repeat. Presentation components that keep their own bookkeeping mark themselves `[Network(NetMode.Local)]`:
never rolled back, hashed or corrected.

### Time, delay and stalls

Clients run at the host's tick: ping/pong estimates the host's clock, and a client a little ahead or behind drops or
adds a tick every few frames (far behind: catches up at once). `"inputDelay": "auto"` adapts between 0 and
`maxInputDelay` from the measured round trip and jitter (one tick per second at most), hiding part of the latency and
predicting the rest. A machine that would have to predict further than `rollbackWindow` ticks holds its new ticks for
a frame instead (a stall, counted in the stats).

A client that fell behind (its PC was busy) gives its input to the first tick the host still takes it for. Put on an earlier one, it would come after
the host has closed that tick with its own guess, and the player would see their hero go and be taken back. So for that moment the keys work a
little later instead (`late_inputs`, `late_ticks` in the debug JSON).

### Configuration

| `sgpu.net` key | default | |
|---|---|---|
| `mode` | `"off"` | `"rollback"` |
| `inputDelay` | `"auto"` | ticks, or adaptive |
| `maxInputDelay` | 8 | adaptive ceiling |
| `rollbackWindow` | 8 | ticks that can be rewound (the ring holds 2 more) |
| `hashInterval` | 1 | every Nth confirmed tick's hash is sent (0 = no hashes) |
| `correction` | `"auto"` | `"auto"` (on mismatch + every 300 ticks), `"mismatch"`, or ticks |
| `replicate` | components + physics | what a correction carries (`"state"`, `"Buffer A"`, module names) |

Nothing is a wall: input size follows the declared struct (inputs bigger than a datagram travel in pieces), seats grow
with `maxPlayers`, the ring grows with the state. `[NetHash]` on a `[State]` field makes that word the type's
contribution to the state hash. Spawning keeps the saved ticks (each type's part has a capacity that only grows), but
a rewind doesn't undo a spawn: rollback games spawn from pools. GPU physics isn't bit-deterministic run to run by
default (atomics decide the order of contact pairs); `"physics": { "deterministic": true }` sorts the pairs and fixes the
colouring, so the same state gives the same bits on every run and every re-simulation (contact pairs, colours,
collision events and the command queue all in a fixed order; verified on the demolition scenes: identical hashes run to
run and through re-simulation, about 0.7 ms a frame more than the default solver there). Without it, physics-heavy rollback games converge through corrections.
CPU components roll back too (their CPU records are saved with each tick, and their ticks read the tick's input).

### Engine API (sgpu.h)

| | |
|---|---|
| `sg_rollback_status(game, &info)` | tick, confirmed tick, predicted ticks, input delay, rollbacks, depths, corrections, hash checks / mismatches, stalls, clock offset, ring bytes |
| `sg_game_is_resimulating(game)` | 1 while re-simulated ticks are recorded |
| `sg_rollback_set_local_input(game, bytes, len)` | the local seat's next input from host code instead of the game's capture |
| `sg_rollback_input(game, slot, tick, out, cap)` | a seat's input for a tick as the simulation uses it, with its flags |
| `sg_rollback_debug_json(game, out, cap)` | `"rollback":{...},"desync":[...]` for debuggers (inside `sg_net_debug_json`) |
| `sg_rollback_debug_perturb(game, word, value)` | debug: change one state word on this machine; the next compare reports and heals it |

GLSL (every pass): `sgNetSlotFlags(slot)`, `sgNetInputWord(slot, w)`, `sgNetResimulating()`, `sgNetPredictedTicks()`,
`sgNetConfirmedTick()`, `sgNetDesyncs()`, `sgNetInputDelay()`, `sgNetRollbackActive()`. The data lives in each seat's
input row of `sg_players` (texels 64 and up), rebuilt per tick, so CPU components read the same values.

Two who found each other on Steam (a friend, an invitation, a code) don't have to play through Steam: each tells the other over Steam, and nobody else, where it is in
its home network and in Tailscale, both knock there at once, and what answers first is played over by plain UDP. When nothing answers within two seconds it goes over
Steam. `"steamDirect": false` in `sgpu.net` (or `SGPU_NET_STEAM_DIRECT=0`) turns it off. Files of the host don't come over this way (they come to an address one has joined).

While somebody else is in the game, the log has a line every ten seconds, and one for the whole session at its end: ping (the usual and the worst; both programs look for post once a picture, so it is some milliseconds more than the wire's), loss, bytes, how many ticks a second ran, the
input delay, how often and how far the game was set back, corrections, the longest picture, and over Steam what waits in its queue ("lets out": bytes a second Steam
sends at most). No names and no addresses. It tells a bad line (loss, ping), Steam's queue (waiting) and a PC that can't keep up (long pictures, few ticks) apart.

Modules join rollback through three callbacks in `src/game/module.h` (`rollback_size` with its hashed prefix,
`rollback_save`, `rollback_load`); the game calls `tick_input` / `post_tick` around every tick. Environment for tests:
`SGPU_ROLLBACK_TRACE=1` (logs input changes, rewinds, corrections), `SGPU_ROLLBACK_REPORT=1` (prints the debug JSON at
exit), `SGPU_ROLLBACK_PERTURB=FRAME:WORD:VALUE`, `SGPU_ROLLBACK_SELFTEST=EVERY:DEPTH` (offline: rewind DEPTH ticks every EVERY
frames and compare each re-simulated tick's hash with its first run).

### Tests

`node tests/net/rollback.mjs` runs the session core: a host and three clients in one process over a simulated network
(40 ms ± 10, 10 % loss), with a client whose simulation drifts, a late joiner and a seat that leaves; states must match
the host's at confirmed ticks and the drift must heal. `--engine` adds two headless `sgpu-player`s in rollback mode
over loopback with simulated latency and loss and an injected desync on the client.
<!-- /rollback -->

## State sync

`"mode": "sync"` (or `[Network( NetMode.Sync )]` on a type in a rollback game). The host simulates; every
`sgpu.net.snapshotRate` per second (default 20) each client gets a snapshot of the replicated fields, XOR-delta'd
against the newest one it acknowledged, compressed and paced to its bandwidth (`src/net/README.md`). Between
snapshots a client runs the same `OnFixedUpdate`, so motion continues instead of freezing.

```csharp
[Network( NetMode.Sync )]
public sealed class Pawn : GpuComponent
{
	[Property, Owner] public int Slot { get; set; }
	[Sync( SyncFlags.Interpolate ), Predicted( Tolerance = 40 )] public Vector3 Pos;   // mine: predicted; others: smooth
	[Sync] public int Score;                                                         // the host's

	protected override void OnFixedUpdate()
	{
		var input = Network.Input<ArenaInput>( Slot );
		Pos += new Vector3( input.Move.x, input.Move.y, 0 ) * 220 * Time.Delta;
		Rigidbody.SetKinematicTarget( Pos, Rotation.Identity );   // pushes physics crates (physics replicates too)
	}
}
```

| Field attribute | Effect |
|---|---|
| `[Sync]` / `[State]` | replicated from the authority (the host) in every snapshot |
| `[Sync( SyncFlags.Interpolate )]` | on clients, instances they don't own show the field blended between the last two snapshots, one snapshot interval behind: smooth at any snapshot rate (float and vector fields; a GPU kernel per type per frame, before `OnUpdate`) |
| `[Predicted]` / `[Predicted( Tolerance = t )]` | the owner's machine keeps its own value over snapshots (no rubber-banding); with a tolerance the host's value wins once they differ by more than `t` (a knockback, a respawn) |
| `[Sync( SyncFlags.FromOwner )]` | the owner's machine is the authority: it sends its value to the host about 20 times a second (an unreliable RPC the compiler writes, newest wins), keeps its own value over snapshots, and the host passes it on to everyone else |
| `[Sync( SyncFlags.Reliable )]` | the host sends every change, in order (a reliable RPC the compiler writes), and the field stays current in every client's snapshot even where the instance is out of that client's interest |
| `[Sync( Rate = n )]`, `[Network( Rate = n )]` | at most n updates per second of the field (the type's whole record) per client: between them each client's snapshot repeats what it already has, a zero delta |
| `[Local]` (or no attribute) | this machine's only |

**Relevancy (interest management).** `[Network( Radius = 2000 )]` sends a client only the instances within that many
inches of its viewer (`Network.SetViewer( slot, position )`, set each tick by the host's code: usually the client's
pawn), and `[Network( Relevance = nameof( SeenBy ) )]` asks the type's own `bool SeenBy( int slot )`; both together
must agree, and an instance's owner always gets it. Every tick the host computes a relevancy bit per client per
instance on the GPU (a hidden `SgNetRelevant` field the compiler adds) and builds one snapshot per client: an instance
that client doesn't see keeps the bytes it got last time, so the delta against what it acknowledged is zero there and
its bandwidth follows what it sees, not the world's size (`sg_netc_send_snapshot_to`, one id sequence and baseline
per client). On that client an out-of-interest instance stays where it was last seen. In `examples/net-arena`
(`Radius = 250`), a far pawn stops reaching the other client and the host's mean snapshot transfer drops from 257 to
172 bytes with one moving pawn.

## Spawning, cloning, destroying

There is no `NetworkSpawn()`: simulation code runs on every machine, so whatever it creates, every machine creates.

* **Rollback: pools.** A rewind restores every instance's state but does not undo a spawn, so in a rollback type make
  spawning part of the rolled-back state: pre-size a pool (N instances in the scene, or one component holding `[State]`
  arrays like Office Blast's bombs) and activate / deactivate entries inside `OnFixedUpdate` (`[State] bool Alive`,
  a free-list in state). Then a re-simulated tick re-spawns exactly what it should, and the hash covers it.
* **State sync: clones.** `GameObject.Clone( count, tag )` called from `OnFixedUpdate` happens everywhere, in the same
  order, with the same new ids; the host's snapshot carries the clones' records and a client that joins late gets
  them with its first snapshot. Give the clone's component an `int CloneTag` (or `CloneIndex`) field and set its
  `[Owner]` from it in `OnStart`. A clone made from frame code or a `Local` component stays on that machine.
* CPU and mixed components' CPU-side state is not rewound by rollback yet: in a rollback game keep simulation state in
  GPU components and mark CPU ones `[Network( NetMode.Local )]` (the compiler warns otherwise).

## RPCs and messages

`[Message]` calls stay on one machine (applied before the next tick, deterministic order). `[Rpc]` calls cross
machines: `[Rpc( To = Rpc.Owner )]`, `Rpc.Host`, `Rpc.All` (default), `Rpc.Others`; only the machine controlling the
sender emits it, so each call is sent once. RPCs are for one-off things (a chat line, "I picked this skin"); state
belongs in `[Sync]` fields and inputs belong in the `[NetInput]` struct, which is how they survive rollback, late
joins and host migration. `[Rpc( Reliable = false )]` sends the call as a datagram (16 calls per datagram, routed by
the host like the others): no resends, no ordering, for effects and frequent updates that may be lost. In a rollback session a `[Message]` sent from a `Local` component (a menu) into rollback state
runs on one machine only and desyncs it: put the request in the input instead (`Network.SetInputWord`).

## Developer control

* Per type: `[Network( NetMode.Rollback | Sync | Local, KeepLocal = true )]` (KeepLocal: rollback leaves this machine's
  `[Local]` fields alone when it rewinds).
* Your own hash: `[State, NetHash] public uint Hash;` makes rollback compare your number for the type instead of
  hashing its records (Office Blast's `Match.Hash`).
* Read the prediction state: `Network.IsResimulating`, `Network.PredictedTicks`, `Network.ConfirmedTick`,
  `Network.IsPredicted( slot )`, `Network.InputDelay`, `Network.DesyncCount`.
* Your own input source: `sg_rollback_set_local_input` (C) replaces Capture() for a tick: AI agents, replays, tests.
* Your own transport and matchmaking: the datagram interface and the session API are public (`sgpu.h`); signalling
  providers are pluggable (`sgpu.net.provider`).
* No hidden threads in game code; everything above is visible in the editor's Network panel.

## Sessions and rooms

Standalone first: any platform hosts, the others join by code, link, QR code, LAN list or address. No third-party
service is involved unless the project names one.

```csharp
<button onClick={() => Network.Host()}>Host</button>                          // any platform
<p>Room {Network.RoomCode}</p>                                                // e.g. "K7QP": the host's address in letters
<input type="text" onChange={text => code = text} />                         // then Network.Join( code )
{Network.LanCount > 0 && <button onClick={() => Network.JoinLan( 0 )}>Join {Network.Lan( 0 ).Name}</button>}
```

| GPU# | |
|---|---|
| `Network.SimulateLag( slot, ms, jitter = 0, loss = 0 )`, `Network.Measured( NetMeasure )` | a worse line than there is, while the game runs, and how the line does (set back how often and how far, corrections, pictures that went back...) |
| `Network.Host( maxPlayers = 0 )`, `Join( string code )`, `Join( lo, hi, length )`, `JoinLan( i )`, `RefreshLan()`, `QuickMatch()`, `Leave()` | requests from `OnUpdate` / GSX handlers (user events 1120..1127, handled by `src/net/net_api.c`; never sent from a re-simulated tick) |
| `Network.SetRoomState( RoomState.Lobby / Match / Closed )`, `Network.SetName( name )` | what LAN lists show; this player's name |
| `Network.State` (`Offline`, `Connecting`, `Connected`, `Failed`), `Network.FailReason` | the session, for screens |
| `Network.RoomCode`, `RoomCodeLength`, `RoomCodeChar( i )`, `CodeChar( text, i )`, `JoinLink`, `IsLanOnly` | the code (alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`: no 0 O 1 I), the share link (`sgpu.net.joinUrl` + code), "same Wi-Fi only" |
| `Network.LanCount`, `Network.Lan( i ).Name / Players / MaxPlayers / Platform / State / Code` | games announced on the local network (none in a browser; listening starts with the first `RefreshLan` / `JoinLan` / `QuickMatch`) |
| `Network.DrawQr( rect )`, `QrSize`, `QrDark( x, y )` | the join link as a QR code, drawn with the UI kit (inside `Ui.Begin()` .. `Ui.End()`), or read module by module |
| `Network.Player( slot ).Connected / Name / Platform / Rtt / Loss / Quality / IsLocal / IsHost / IsPredicted` | the player list (`Connected` is per tick and deterministic; the rest is display data) |

A QR code under a GSX lobby (write the HUD's `OnUpdate` yourself to draw after the tree):

```csharp
protected override void OnUpdate()
{
	Ui.Begin();
	if ( Gsx.Begin() ) Gsx.Mount( Render() );
	if ( Network.IsHost && Network.IsActive ) Network.DrawQr( new Rect( 28, 430, 220, 220 ) );
	Ui.End();
}
```

From the command line: `sgpu-player game --host [PORT]`, `sgpu-player game --join CODE|LINK|HOST[:PORT]`,
`--name NAME`, `--headless --frames 0` for a dedicated host. Scripted input for tests: `--input "60:87:1;240:87:0"`
(frame:key code:1 / 0, or lowercase `down` / `up`; an uppercase `DOWN` is ignored without a warning).

<!-- transport -->
### Transport: every platform with every other

Each pair of peers takes the best path, never the lowest common denominator:

| host ↓ / joiner → | macOS, Windows, Linux, Android, iOS, headless | browser |
|---|---|---|
| **native** (any of those, the editor, a dedicated `--headless` host) | plain UDP, direct | WebRTC data channel; the host serves the signalling itself |
| **browser** | WebRTC data channel through a signalling provider | WebRTC through a signalling provider |

* **No forced reliability.** Game traffic is datagrams: UDP, or one WebRTC data channel per peer opened unordered with
  `maxRetransmits: 0` (the same channel on both sides: `web/js/net.js` and `src/net/net_rtc.c`). `net.c` adds
  reliability only where it is asked for (reliable messages, snapshot fragments); inputs ride redundant copies,
  rollback rides unreliable datagrams (`sg_netc_send_datagram`).
* **Standalone.** A join code is the host's address in 4, 7 or 10 letters (`K7QP` = 192.168.x.y on the default port), so
  it needs no server to resolve. LAN games announce themselves by UDP broadcast once a second (port 27013). A native host
  answers browser joiners on its own game port: a small WebSocket endpoint (`src/net/net_ws.c`) takes the page's
  WebRTC offer and returns the answer; from then on it is peer to peer. Nothing third party is involved, no STUN server
  is built in (host candidates are enough on one network; list STUN / TURN in `sgpu.net.ice` for the internet).
* **No walls.** Players up to 65535 per host (slots are 16-bit on the wire), reliable messages up to `max_message`
  (1 MiB by default, split into parts and reassembled), snapshots up to 4 GiB (32-bit fragment indices), any number of
  transports per host at once (UDP + WebRTC + yours).
* **Bring your own transport.** Any datagram carrier (Steam sockets, a relay, a custom backend) plugs in as an
  `sg_net_transport` (two callbacks, opaque addresses): `sg_net_host_add_transport` next to the built-in ones,
  `sg_net_join_transport` to join over it. Signalling providers are a seam too: the web page takes `?net=local`
  (BroadcastChannel) or the optional Firebase adapter (`net.json`) for browser-hosted rooms.

* **Steam** (Windows, `src/net/net_steam.c`): `"sgpu": { "net": { "steam": 809710 } }` (the game's app id on Steam, which the players' accounts have to
  own; 480 is Valve's public test app). A host also opens a Steam lobby that carries its room code; `Network.Join( code )` looks there first and falls back
  to the local network; `Network.LanCount / Lan( i ) / JoinLan( i )` also list friends who host. A guest enters that lobby, and the host lets in the
  datagrams of its members only. They go through ISteamNetworkingMessages: peer to peer where Steam punches through the NATs, else over Valve's relays
  (the log says which, and the ping). No ports to forward. A room code is the host's address at home, so two rooms in the world can have the same one: a
  friend's comes first. An invitation is accepted while the game runs, or starts it (`+connect_lobby <id>`, which Steam passes). When the way
  between two breaks, Steam looks for another; when the host's game broke off and is started again, its guests find the new room by themselves; when a
  host loses its lobby, it opens another and the game goes on. When joining comes to nothing, `Network.FailReason` says why (`NotFound`, `Full`,
  `Version`, `Refused`, `NoSteam`, `Timeout`). Needs `steam_api64.dll` next to `sgpu.dll` (put Valve's into `.toolchain/steam/`; build.mjs and
  package.mjs copy it), Steam running, and two different accounts. Without any of that the other transports carry on.
  `SGPU_NET_STEAM=0` turns it off (tests). Test: `node tests/net/steam-test.mjs` (a stand-in for the dll).
* **A player's name**: `--name`, else what the player typed (the game sends it with `sgEmit( 1112, ... )`, 24 letters, four each
  in a b c, three each in x y z w; the player program keeps it as `name.txt` with the saves, `src/player/saves.c`), else the name on Steam when Steam is
  on for the game and runs, else "host" / "player".

**C API** (`sgpu.h`, "multiplayer sessions on every platform"):

| call | |
|---|---|
| `sg_net_host_room(game, &desc)` | UDP host + browser signalling + WebRTC + LAN announce; busy ports move up by one |
| `sg_net_join(game, text, 0)` / `sg_net_join_room` | a code, a link ending in one (`agpu://join/K7QP`, `https://…/?join=K7QP`) or `host:port` |
| `sg_net_get_info` | role, state, last reason, `code`, `address`, `link`, `SG_NET_INFO_LAN_ONLY`, `SG_NET_INFO_WEB` |
| `sg_net_player_info_get(game, slot, &p)` | name, platform (`SG_NET_PLATFORM_*`), path (`SG_NET_PATH_UDP / WEBRTC / RELAY / CUSTOM`), rtt |
| `sg_net_lan_list` / `sg_net_set_room_state` | the LAN browser (0 entries in a browser) / LOBBY, MATCH, CLOSED in announcements |
| `sg_net_set_sim(game, slot, &sim)` | loss, duplicates, latency, jitter, bandwidth per link, kept across reconnects |
| `sg_net_code_encode / decode / pack / unpack` | codes ↔ addresses; two uints for the GPU |
| `SG_EVENT_NET` (35) | `a` = hosting, connecting, connected, player joined / left (`c` = path), disconnected, failed, LAN list changed |

**Players.** `sgpu-player game --host [PORT]` prints `SGPU_ROOM {"code","address","link","web","lan_only"}` once; a
dedicated server is `sgpu-player game --headless --host --realtime --frames 0` (it reports itself as platform
`headless`). The web export joins with `?join=CODE` (or `?join=192.168.1.5:27015`).

**Platforms.** The WebRTC stack (libdatachannel + libjuice + usrsctp + Mbed TLS, no media, no WebSocket client) is built
from pinned sources for macOS (universal), iOS device / simulator / Catalyst, Android arm64-v8a / x86_64 and Windows
(x86_64, cross-built with zig) by `node tools/fetch-toolchain.mjs --net=all`, and linked by `build.mjs` when present.
Without it a target still plays with every native peer over UDP; only browsers can't join that host. Android apps
declare `INTERNET` (tools/android/apk.mjs), iOS apps carry `NSLocalNetworkUsageDescription`.

**Your own signalling server (optional, the developer's choice).** Needed only when no native host is involved: a
browser hosting, browsers joining each other, or phones whose https page needs a trusted certificate. Game traffic
never passes through it; it only forwards WebRTC offers and answers between peers, in the same protocol a native host
serves itself.

```bash
node tools/net/signal-server.mjs --port 27100 [--tls-port 443 --cert fullchain.pem --key privkey.pem] [--www web-export/]
sgpu-player --signal 27100 [--cert fullchain.pem --key privkey.pem]      # the same server in C, no Node needed
```

It listens on TCP (HTTP + WebSocket) and UDP on the same port number: the UDP side answers STUN and brokers hole punching
for native peers (see the table). Point games at it with `"sgpu": { "net": { "server": "signal.example.com:27100" } }` (or `SGPU_NET_SERVER`), and pages
with `?server=wss://signal.example.com/sgpu` (or `"server"` in the export's `net.json`). Then a host (native or browser)
also registers a 6-letter room there (`sg_net_get_info().room`; the share link uses it), and a 6-letter code joins
through the server: native peers use their own WebSocket client (`net_wsc.h`, plain `ws://` to the server's plain port),
pages use `wss://`. Codes never collide: 4, 7 and 10 letters are host addresses, 6 letters are server rooms.
`--www DIR` serves a web export from the same trusted origin.

**Which combinations work**

| joiner → host | how | status |
|---|---|---|
| native → native | UDP by code / address / LAN list | works (tested on macOS) |
| desktop browser (http or localhost page) → native host | host's own `ws://` signalling + WebRTC | works (tested, headless Chrome) |
| native → browser host | your signalling server (room code) + WebRTC | works (tested, macOS player + Chrome, Node and C servers) |
| browser → browser host | your signalling server + WebRTC | works (tested, two Chrome pages) |
| phone browser (https page) → native LAN host, via your server with a real certificate | the host registers its room on the server; the page uses `wss://` there; game traffic stays peer to peer on the LAN | built, same path as the browser tests; to verify on devices |
| phone browser (https page) → native LAN host directly by address code | the host serves `wss://` on its port with its own self-signed certificate (fingerprint in its log) | phone browsers don't trust it: only after the player opens `https://<host>:<port>/` once and accepts the warning (Android Chrome allows this; iOS Safari is not dependable). Prefer the server row above |
| native → native host over the internet (both behind NATs) | your signalling server: the joiner asks for the room over UDP, the server tells both sides each other's public + LAN endpoint, both probe at once (UDP hole punching), then plain UDP; no punch within 4 s → WebRTC through the server | works (tested on loopback with the Node and C servers, 0.25 s); real NATs at integration |
| native → native host when no hole opens (symmetric NAT, strict firewall) | the server relays: a session per join, datagrams wrapped `'SGRD' session · payload` and forwarded between the two registered addresses, rate-limited per session (`--relay-rate`, `SGPU_NET_RELAY_RATE`; `--no-relay` / `SGPU_NET_NO_RELAY` turns it off), idle sessions expire after 60 s. Peers show `SG_NET_PATH_RELAY` | works (tested on loopback with punching and WebRTC forced off, Node and C servers) |
| browser ↔ anything over the internet | the server answers STUN on its UDP port, so every WebRTC peer of the game gets server-reflexive candidates (`stun:<server>:<port>` is added automatically; pages: `?stun=` / net.json `"stun"` overrides) | works on loopback. Behind symmetric NATs a browser needs TURN: run a TURN server (coturn, `turnserver --lt-cred-mech --user u:p --realm game`) and list it in `sgpu.net.ice` / net.json `"ice"` (credentials from `SGPU_NET_ICE`, never the repo); our server has no TURN of its own |
| any → a host with a forwarded port | the host's public address code (10 letters) | works without any server |

**LAN lists on phones.** Hosts announce by UDP broadcast and, on Apple platforms, also over Bonjour (`_sgpu._udp`, the
state in TXT records); listeners merge both. iOS apps may not broadcast without Apple's multicast entitlement, but
Bonjour needs only `NSBonjourServices` + `NSLocalNetworkUsageDescription`, which `tools/ios/package.mjs` writes. Android,
Linux and Windows publish and browse the same DNS-SD records with our own small mDNS (`src/net/net_mdns.c`), so an
Android host appears in an iPhone's list and the other way round (checked against Apple's Bonjour both ways on macOS).
The Android player holds a Wi-Fi MulticastLock (JNI, `CHANGE_WIFI_MULTICAST_STATE` in the manifest), without which Wi-Fi
drivers drop multicast and sometimes broadcast. (NsdManager itself needs Java listener classes; the APK has no Java code,
and mDNS is what NsdManager speaks anyway.) A browser has no LAN list.

**Fallback order** for a native joiner by room code: the host's LAN address and its public address are probed together
(direct LAN wins on one network; otherwise the punched hole), then WebRTC through the server (8 s), then the server's
relay. Joins keep trying in that order until one works. A relay keeps only small per-session entries, so several
servers can run side by side, each with its own rooms.

**Join order never matters.** A joiner keeps trying until the host answers (it may still be loading, or not started
yet), with an `SG_NET_EV_CONNECTING` event per attempt; `sgpu.net.joinWait` (seconds, `SGPU_NET_JOIN_WAIT`) caps it and
then `SG_NET_EV_FAILED` arrives. A peer that stops polling for a while (a long load) doesn't time the others out for its
own silence, and a client the host already dropped is told at once and rejoins.
<!-- /transport -->

### Whom one has played with, and one hero for each PC

* **Friends** (`src/player/meet.c`, Windows player): a guest remembers its host and a host its guests, by name and address, in `friends.txt` beside the saves. They stand
  first in `Network.Lan`, or after everybody who answers when they don't (`MaxPlayers` 0). While nothing is hosted or joined their PCs are asked directly once a second, so a
  friend who is reached over Tailscale is found as well. Another host application gives them with `sg_net_set_friends`.
* **One hero for each PC**: `sg_net_set_machine` with a number the host application keeps (`machine.txt`). A host has one seat for all programs with that number: who joins last
  gets it and goes on with the same hero, the older one gets `NetState.Failed` with `NetFailReason.Replaced` and stops trying.
* **One window for each PC**: a second start of the same game brings the first window to the front and ends. The same game is the same save folder; `SGPU_MANY=1` lets several
  through.
* **A start by hand** (no `--host`, no `--join`, not started anew by itself, and the last one didn't break off) opens and joins nothing. Key 239 is down then: the game may ask
  what the player wants. A game that broke off while others were in it is open again at the next start, so they find their way back.
* A join the player asks for in such a start is given up after 20 seconds (`sg_net_set_join_wait`), or after four when the host turns it away: `State` is `Failed` until something
  new is begun, and `FailReason` says why.
* `"sgpu": { "require": "components" }`: a finished game that is nothing without its own code. When its components don't start, or a program
  of theirs can't be made (twice), the player says so in a window and ends (headless: exit code 2); without this line it goes on with an
  empty world, so that a mended file starts it (`sg_game_broken`, test `tests/required`).
* `"sgpu": { "splash": "game" }`: the small window "Loading" stays over the game's until the game sends event 1119 (it shows something itself), with how many programs are ready.

### Files for the others

Only equal versions play together: project.json, the starting scene and all of `Code/` are compared when somebody joins
(reason 7 when they differ). With `sgpu.sync` a guest with another version gets the host's (`src/player/share.c`, Windows
player):

```json
"sgpu": { "sync": { "folders": ["Code", "art", "models", "sounds"], "files": ["project.json", "scene.json"] } }
```

* `--join <address>`: before the project is loaded, the guest asks the host for its list of files, fetches what differs,
  exchanges it as a whole and starts with it. Joining from inside the game: whoever is turned away for another version
  starts anew by itself with `--join`.
* It includes what the host's run used of `.sgpu/cache` (SPIR-V, generated GLSL, the CPU components' library), so the
  guest needs no compilers. The engine itself (`sgpu.dll`) never goes over: both need the same build
  (`SGPU_ENGINE_STAMP`, a hash of its sources).
* Over the host's game port (UDP), pieces of 1 KB that the guest asks for; nothing else has to be let through a firewall.
  Only Tailscale (100.64.0.0/10), private networks and this PC; never over Steam or a data channel.
* The guest is asked once per host (its key is remembered in `trusted.txt` with the saves). Paths, kinds of files, sizes,
  checksums and the host's signature are checked; the version before stays in `.sgpu/before` and comes back when the new
  one doesn't load. A copy with compilers (`--tools`) or a `.git` is never changed.
* **Another build of the program at the host**: `sgpu-player ... --updater "C:\Games\update.bat"` ends this program and starts that file, in its own
  folder and with nothing handed over, instead of only saying that the builds differ. Its name comes from the command line and never from
  project.json, which the host gives; it has to be a .bat, .cmd or .exe that exists outside the game's folder. Twice in five minutes without
  the builds becoming the same (`SGPU_UPDATED`, inherited by the updater and what it starts), and it is only said. `--sign FILE` puts a signature with the host's
  key into FILE.sig, `--verify FILE` checks it: exit code 0 right, 3 right but by a PC nobody has said yes to here, 1 wrong.
* **While they play** a host whose files change (a developer saving code) takes everybody along. With guests connected the
  runtime compiles a change in the background and holds it (`sg_code_hold`); every guest fetches it at 600 KB/s at most,
  puts it in place and prepares it too (`sg_code_take`, no compilers needed); when all are ready the host says the word at a
  calm moment and all swap (`sg_code_swap`), state kept as in every hot reload. Broken code stays with the host
  (`.sgpu/update-error.txt`). A change that isn't only code (scene, pictures, sounds, or another `[NetInput]` struct) waits
  for the camp: then all programs start anew and meet again. Only for guests who said yes to this host.
  The game takes part with one event and four keys: `sgEmit( 1113, a )` from the host's game, a = 0 a fight, 1 a calm
  moment, 2 the camp (a new start is fine), 3 the host wants it now; keys 243 something new is on its way, 244 everybody has
  it, 245 it needs a new start, 246 the change is broken. A game that never sends 1113 never swaps while others are there.
* Tests: `node tests/player/share.mjs`. `SGPU_SHARE=0` turns it off, `SGPU_SHARE=1` lets headless runs take part.

A player's saves: `"save": { "entity": 2, "type": "Profile", "folder": "My Game" }` keeps them in `%LOCALAPPDATA%\My Game`,
the same for every copy of the game on the PC (`src/player/saves.c`); without `folder` they lie in the project's `.sgpu`.

### A run that goes on after a new start

`"save": { ..., "file": "run.sav", "every": 5, "version": 1, "resumed": "Sim.Away[4]", "only": [ "Sim" ], "local": false }` (`sg_game_save_enable`): the `[State]` of the types in `only` is written every
`every` seconds, when it has changed, and once more when the game closes; the next start puts it back as soon as those types run. Neither the card nor the disk is waited for.

- **What fits** is found by names: a new field keeps its default, a list that grew keeps its rows. For that write a list by rows as a product, `[State, Size( Seats * Things )]`: `gsc` passes the factors on.
  What a number *means* nobody can check: when the ids in a table are given out anew, raise `version`, then the old file is put aside (`run.sav.old`).
- **`resumed`** is a number the program sets to 1 once everything is back. The game then does what a new start needs: here it stands still until everybody who was in is there again.
- **Seats**: the players' names are in the file. Who joins under a name that was there gets that seat, also without a new start; a stranger gets one that was nobody's, as long as there is one.
- **`"load": false`**: the file is written, but never put back. For a game whose run is over when it is closed, and that still wants the file
  for its tools: so nothing of an old run can get into a new one. `resumed` stays 0. Without the word everything is as before; the player's own files (`own`) are always put back.
- **Only at the host.** A machine that joined somebody else's game neither reads nor writes one. Two games open at once: the second keeps nothing.
- `run.sav.before` is the state the last start began with: to look at when something went wrong.
- Tests: `--save-dir DIR` (without a window nothing is kept otherwise), `--no-save`.
- **What is the player's own**, not the run's: `"own": [ { "file": "builds.sav", "only": [ "Builds" ], "every": 1, "version": 1 } ]` inside
  `"save"`, up to four files. A component with `[Local]` fields named there is written a second after it has changed, on a guest's
  machine as well, and is back a few frames after its programs run, on every start and after a reset of the scene. The game does nothing
  for it. A missing or damaged file leaves the fields as they begin (a damaged one is put aside as `builds.sav.old`).
- An update that needs a new start comes by itself in the camp (event 1113 a = 2), in a run when the host says so (a = 3).

## API reference

**GPU# (`Network`, `Sandbox.Gpu`)**

| Member | |
|---|---|
| `IsActive`, `IsHost`, `IsClient`, `LocalSlot`, `MaxPlayers`, `PlayerCount` | roles (`IsHost` is true offline: the authority) |
| `Player( slot )` → `NetPlayer` | see above |
| `Controls( ownerSlot )` | this machine controls an instance owned by that slot (owner, or the host for -1 / gone) |
| `Input<T>( slot )` | the `[NetInput]` struct of a slot at the tick being simulated |
| `IsPredicted( slot )`, `IsResimulating`, `PredictedTicks`, `ConfirmedTick`, `InputDelay`, `DesyncCount`, `IsRollback` | prediction state |
| `SetInputWord( w, v )` (GPU), `InputWord( w )` (in Capture) | GPU-decided words for the next input, read back a few frames later |
| `SetViewer( slot, position )` | relevancy viewer (state sync) |
| session members | see "Sessions and rooms" |

Attributes: `[NetInput]` (struct), `[Bits( n )]`, `[Quantize( min, max, bits )]` (its fields), `[Network( mode, KeepLocal,
Rate, Radius, Relevance )]` (class), `[Sync( flags, Rate )]`, `[Predicted( Tolerance )]`, `[Owner]`, `[NetHash]`
(fields), `[Rpc( To, Reliable )]` (methods). Callbacks: `OnPlayerJoined( int slot )`, `OnPlayerLeft( int slot )` run at
the start of the tick the host stamped, on every machine (re-simulations included).

**`[NetInput]` packing.** Fields in declaration order, LSB first across 32-bit words: `bool` 1 bit, `int` / `uint` /
enums 32 bits or `[Bits( n )]` (ints sign-extended), `float` / vectors / `Angles` / `Rotation` 32 bits per component or
`[Quantize( min, max, bits )]`. Every machine unpacks the same bits, so unquantized floats are exact. At most 8192 bits
a tick. The compiler writes a hidden CPU component, `SgNetCapture`, whose code is Capture() plus the packer
(`tools/gsharp/GSharp.Compiler/NetInput.cs`); the engine calls it through `sg_components_net_capture`.

**GLSL** (hand-written components; `#include "sgpu_net.glsl"`, and `sgpu_net_ui.glsl` for the session data):
`sgNetBits( slot, bitOffset, count )`, `sgNetConnected`, `sgNetIsPredicted`, `sgNetMaxPlayers`, `sgNetPlayerCount`,
`sgNetPlayerName / Platform / Rtt / Loss / Quality`, `sgNetState`, `sgNetRoomCodeText`, `sgNetJoinLinkText`,
`sgNetLanCount`, `sgNetLanName( i )`..., `sgNetSetInputWord`, plus rollback's `sgNetInputWord`, `sgNetSlotFlags`,
`sgNetResimulating`... Field attributes: `[Interpolate]`, `[FromOwner]`, `[Reliable]`, `[SyncRate(n)]`, `[NetHash]`;
type metadata: `//@ net rollback|sync|local [keeplocal] [rate=N] [radius=N] [relevance=M]`.

**C** (`sgpu.h`, `src/components/comp.h`, `src/net/net_config.h`): `sg_components_net_input_words`,
`sg_components_net_capture`, `sg_game_set_player_net_input`, `sg_net_config_parse`; the schema JSON
(`sg_component_schema_json`) carries `"net"` per type, `"net": {sync, interpolate, fromOwner, predicted}` per field,
`"owner"`, `"hashWord"` and the `"netInput"` layout (name, words, bits, fields with offsets) for tools.

## project.json: `sgpu.net`

Every key is optional. Counts and sizes are defaults you raise, not walls.

| Key | Default | |
|---|---|---|
| `mode` | `"off"` | `"rollback"`, `"sync"` |
| `tickRate` | the project's `sgpu.tickRate` | |
| `maxPlayers` | `sgpu.players`, else 8 | |
| `inputDelay`, `maxInputDelay` | `"auto"`, 8 | rollback |
| `rollbackWindow`, `hashInterval`, `correction` | 8, 1, `"auto"` | rollback |
| `snapshotRate` | 20 | state sync snapshots per second per client |
| `interpolation` | 0.1 | seconds remote state is shown behind |
| `bandwidth` | 2000000 | bytes per second per client |
| `replicate` | components + physics | what snapshots / corrections carry |
| `port` | 27015 | a host's UDP port (busy: the next one) |
| `provider` | `"standalone"` | `"self"` (your server), `"firebase"` (an optional adapter), others a host app registers |
| `server` | | your own signalling server (`tools/net/signal-server.mjs` or `sgpu-player --signal`): hosts also get a 6-letter room code there |
| `joinWait` | 0 | seconds a join keeps trying (0 = until it connects) |
| `joinUrl` | `"agpu://join/"` | prefix of share links and QR codes (a web build: `"https://mygame.example/?join="`) |
| `webSignalling` | true | native hosts accept browser joiners on their port |
| `lan` | true | announce and discover on the local network |
| `ice` | none | STUN / TURN servers for browser peers over the internet (`[{ "urls": "turn:...", "username", "credential" }]`) |
| `steam` | 0 | a Steam app id: lobbies by room code, friends' rooms, NAT traversal and relays through Steam |
| `firebase` | | `{ "databaseURL": "https://..." }` when `provider` is `"firebase"` |
| `gameId`, `version`, `region` | project name, content hash, `"auto"` | what LAN lists match on |

Credentials never belong in the repository: `SGPU_NET_ICE` (JSON array), `SGPU_NET_SERVER`, `SGPU_NET_FIREBASE` and
`SGPU_NET_PROVIDER` override the file. Parser: `src/net/net_config.c` (one for the whole stack).

## Compared with s&box

s&box's networking ([docs](https://sbox.game/dev/doc/networking/)) is owner-authoritative state sync: `NetworkSpawn()`
an object, `[Sync]` properties flow from its owner, RPCs (`[Rpc.Broadcast]`, `[Rpc.Owner]`, `[Rpc.Host]`), ownership
transfer, host migration, Steam lobbies. It is deliberately simple and has no prediction or rollback; the owner's own
object is simply not corrected. Here is the same small game in both.

**A player moved by its owner, others see it smoothly**

```csharp
// s&box
public sealed class Player : Component
{
	[Sync( SyncFlags.Interpolate )] public Vector3 Pos { get; set; }
	protected override void OnUpdate()
	{
		if ( IsProxy ) return;                                  // only the owner moves it
		Pos += Input.AnalogMove * 200 * Time.Delta;
		WorldPosition = Pos;
	}
}
// + NetworkHelper (or OnActive: Clone the prefab, NetworkSpawn( connection )) to give each player one

// A&GPU
public sealed class Player : GpuComponent
{
	[Property, Owner] public int Slot { get; set; }
	[Sync( SyncFlags.Interpolate ), Predicted] public Vector3 Pos;
	protected override void OnFixedUpdate()
	{
		Pos += Network.Input<Move>( Slot ).Dir * 200 * Time.Delta;   // every machine, from the owner's input
		WorldPosition = Pos;
	}
}
// one Player per slot in the scene (Slot = 0..3); empty slots are parked or played by bots
```

The s&box owner is trusted with its position (a cheater moves anywhere); here the host simulates it from the owner's
input, the owner predicts it, and the host corrects it beyond the tolerance.

**Turning a game multiplayer**

| | s&box | A&GPU |
|---|---|---|
| Lines to make a single-player game networked | a NetworkHelper / OnActive spawn, `NetworkSpawn`, `IsProxy` checks in every controller, `[Sync]` on state | `"mode": "rollback"` + a `[NetInput]` struct + `Network.Input<T>( slot )` |
| Input | each owner reads its own `Input` and writes `[Sync]` state | one struct, bit-packed, every machine sees every player's input |
| Prediction | none (owner authority) | rollback (whole simulation) or owner prediction with tolerance (state sync) |
| Rollback / re-simulation | none | built in, on the GPU, with fire-once effects |
| Desync detection | none needed (no simulation is shared) | per-tick GPU hash, host corrections, reports down to the field and word ("Type#i.Field[k]: a here, b on the host") |
| Interpolation | `SyncFlags.Interpolate` | `SyncFlags.Interpolate`, a GPU kernel over all instances |
| Authority | the owner (host for `FromHost`) | the host; per field `FromOwner` (owner-authoritative, predicted on the owner) |
| Spawning | `NetworkSpawn()`, orphan modes | nothing to register: pools in rollback, the same `Clone` on every machine in state sync |
| Ownership | `TakeOwnership`, `DropOwnership`, transfer modes | an `[Owner]` field written by the authority |
| RPC targets | Broadcast, Owner, Host, filters, `NetFlags` | All, Others, Owner, Host, `Reliable` |
| Snapshots | per-object serialisation, `INetworkSnapshot` for custom data | the GPU records themselves, XOR-delta + LZ, any size |
| Interest management | network visibility per object | `[Network( Radius / Relevance )]`: per-client snapshots, zero deltas for what a client doesn't see |
| Host migration | yes (state migrates, code doesn't) | not yet; every machine already holds the full state, which is what migration needs |
| Platforms that play together | Windows (Steam) | macOS, iOS, Android, web, headless; Windows / Linux builds next |
| Lobbies | Steam lobbies | standalone: room codes, links, QR, LAN list; providers pluggable |
| Testing | extra game instances from the editor | clients inside the editor with simulated networks, pause / step all, a rollback debugger (below) |

<!-- editor-net -->
## Editor: playtest multiplayer without juggling devices

Click **Multiplayer** in the Game view's header (or `net.toggle`). The Game view hosts on the project's port (or, with "Game view is a client" in the Network panel, a hidden host joins the session and the Game view is a client), and local clients join it: extra copies of the game in the editor, each with its own picture in the strip under the Game view, optionally inside a phone or tablet frame. Clients can also be a native player process (`sgpu-player --headless --join`) or a headless browser on the served web export. Every client runs a bot (random WASD / Space) until you click its picture, which hands it the keyboard.

Each client has network conditions: presets LAN, Wi-Fi, 4G, Bad mobile, Satellite, or your own latency, jitter, loss, duplication and bandwidth, applied to both directions of its link. The **Network** panel is the net debugger: per player RTT, loss and bandwidth graphs, the path of each peer (UDP direct, WebRTC, relay), rollback numbers (rollbacks per second, depth, predicted ticks, re-simulation time, input delay, corrections), snapshot and input counters, and every desync with its tick and the first differing component field. Pause all, Step tick (every instance advances one tick together) and Inject desync (flips one word of a client's state; the next hash check reports and heals it) make problems reproducible. Join from a real phone or browser with the LAN address or the QR code in the panel; Run on phone joins the running session by itself. Everything is a command (`net.add local iphone-15 4G`, `net.sim all Bad-mobile`, `net.step 5`, `net.report`), so tests and agents drive it too.
<!-- /editor-net -->

## Examples

| | |
|---|---|
| [`examples/net-pong`](../examples/net-pong) | rollback: a 3-bit `[NetInput]`, integer physics with its own `[NetHash]`, a bot on an empty seat, a `Local` GSX lobby (host, join by code, LAN, players, prediction numbers) |
| [`examples/net-arena`](../examples/net-arena) | state sync: four kinematic pawns pushing replicated physics crates, `[Owner]` + `[Predicted( Tolerance )]` + `[Sync( Interpolate )]`, a 17-bit `[NetInput]` with a quantized `Vector2` |
| Office Blast (its own repository) | the flagship, below |

**Office Blast** (`~/workspace/office-blast`, its own repository; ARCHITECTURE.md "Multiplayer"): a full rollback game
for up to 8 players on an 11x11 grid, with bombs, chains, items, a closing ceiling and bots, an online lobby, on every
platform.

* Input: `[NetInput] BlastInput { [Bits( 6 )] int Cmd; int Ctl; }`, 8 bytes a tick. Cmd is the 5-bit move / bomb
  command plus a ready bit. Ctl is the host's lobby command (generation, op Begin / Lobby / Pause / Resume, seats, wins,
  seed), so starting and pausing a match go through the confirmed input stream and land on the same tick everywhere.
  The GSX lobby sets both words with `Network.SetInputWord( 0 / 1, ... )` and `Capture()` reads them back with
  `Network.InputWord`.
* State: one Match component holds the whole simulation in integer `[State]` arrays (about 2,700 ints), and
  `[State, NetHash] uint Hash` is its own FNV digest. The bots' scratch arrays stay `[Local]`.
* Seats are player slots. Empty seats are bots computed from the state on every machine (no traffic; they roll back with
  the rest). `Network.Player( k ).Connected` turns a leaving player's seat into a bot at the tick the host stamped.
* Presentation (Fx, Hud, Menu, Lobby, Cam, Crew, the grid pieces) is `[Network( NetMode.Local )]`. Each one-off sound
  is keyed by the tick of its event (a blast slot's tick, a bomb's lay tick), so a re-simulated tick never plays twice.
* Lobby (`Code/Lobby.gsx`): quick match, host (the room code from `RoomCodeChar`), join with a code (a 32-key keypad
  into `Network.Join( lo, hi, length )`), games nearby (`Network.Lan( i )`), a room with names, devices, ready,
  seats / rounds and start; `SetRoomState` marks lobby vs match.
* Check: `node tools/loopback.mjs --seconds 16` runs two headless macOS players (host + join) and compares the per-tick
  hashes: 125 / 125 equal on 29 Nov.

## Status

Built and checked over loopback: the `[NetInput]` struct end to end (compiler, CPU capture on native, packing, both
modes; the web translator converts it), `Network.*`, per-component modes, `[NetHash]`, `OnPlayerJoined` /
`OnPlayerLeft` in both modes, state sync interpolation, owner prediction, interest management (radius, custom
predicate, per-client snapshots), `[Sync( Rate )]`, `FromOwner`, `Reliable`, unreliable RPCs, the session requests and
display data, the join-link QR code, `sgpu.net` parsing, the schema for tools. Next: host migration (below), a browser
run of the examples. Physics bodies replicate in full to every client (relevancy covers component instances).

**Host migration (design).** Every client already holds the whole replicated state (state sync: the last snapshot;
rollback: the confirmed ring), so migration needs no state transfer: when the host leaves gracefully it names the
longest-connected client (lowest slot) as the new host in its last reliable message; that client opens a host session
on its own address, keeps its slot as slot 0's successor, and the others rejoin it through the room code it
re-announces (LAN) or the signalling server (`server`), keeping their slots by generation. Rollback resumes from the
newest confirmed tick; state sync from the newest snapshot. A crash of the host ends the session (as in s&box) until
the clients agree on the lowest connected slot by themselves.
