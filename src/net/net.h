/*
 * net.h — sgpu UDP transport (src/net). Internal module API, not part of the public ABI.
 *
 * Host-authoritative replication transport. The CPU never interprets game data: inputs, snapshots and
 * messages are opaque byte blobs. Everything is polled from the calling thread (no threads, no blocking
 * calls except name resolution inside sg_netc_join). See src/net/README.md for the wire format and for
 * how the game layer (sg_net_host / sg_net_join in sgpu.h) drives this API every frame.
 *
 * Roles
 *   host   : player slot 0, binds a UDP port, accepts up to max_players-1 clients (slots 1..max-1).
 *   client : connects to a host, gets a slot + generation in WELCOME.
 *
 * Not thread-safe; call every function from one thread. Never call sg_netc_destroy from a callback.
 */
#ifndef SGPU_NET_NET_H
#define SGPU_NET_NET_H

#include <stdint.h>
#include <stddef.h>
#include "sgpu.h"   /* sg_result, SG_OK, SG_ERROR_* */

#ifdef __cplusplus
extern "C" {
#endif

#define SG_NETC_PROTOCOL_VERSION 1
#define SG_NETC_MAX_PLAYERS      32      /* including the host (slot 0) */
#define SG_NETC_MAX_INPUT        1024    /* max bytes per input record */
#define SG_NETC_MAX_MESSAGE      1024    /* max bytes per reliable message */
#define SG_NETC_NAME_MAX         32      /* player name buffer incl. NUL */
#define SG_NETC_DEFAULT_PORT     27015

typedef struct sg_netc sg_netc;

enum { SG_NETC_ROLE_HOST = 1, SG_NETC_ROLE_CLIENT = 2 };

enum {
    SG_NETC_STATE_CONNECTING   = 0,  /* client: HELLO sent, waiting for WELCOME */
    SG_NETC_STATE_CONNECTED    = 1,  /* host: always; client: after WELCOME */
    SG_NETC_STATE_DISCONNECTED = 2,  /* client: on_disconnected fired; destroy and rejoin to retry */
};

/* Reasons for on_disconnected (client) and on_player_left (host + clients). */
enum {
    SG_NETC_REASON_NONE           = 0,
    SG_NETC_REASON_LEFT           = 1,  /* peer disconnected gracefully */
    SG_NETC_REASON_TIMEOUT        = 2,  /* nothing received for timeout_ms */
    SG_NETC_REASON_KICKED         = 3,
    SG_NETC_REASON_HOST_SHUTDOWN  = 4,
    SG_NETC_REASON_REJECT_FULL    = 5,
    SG_NETC_REASON_REJECT_VERSION = 6,  /* protocol version mismatch */
    SG_NETC_REASON_REJECT_CONTENT = 7,  /* project content hash mismatch */
    SG_NETC_REASON_REJECT_INPUT   = 8,  /* input record size mismatch */
    SG_NETC_REASON_CONNECT_TIMEOUT= 9,  /* no WELCOME within timeout_ms */
    SG_NETC_REASON_REPLACED       = 10, /* same address reconnected with a new session */
};

typedef struct sg_netc_config {
    uint32_t    size;                 /* sizeof(sg_netc_config) */
    uint16_t    port;                 /* host: UDP port to bind (0 = ephemeral, query sg_netc_port).
                                         client: local port (0 = ephemeral, normal) */
    uint16_t    max_players;          /* host: total slots incl. host, 2..32 (default 8) */
    uint16_t    tick_rate;            /* host: informative, sent to clients in WELCOME (default 60) */
    uint16_t    reserved0;
    uint32_t    input_size;           /* bytes per input record, must match host/client (1..1024, default 128) */
    uint64_t    content_hash;         /* project content hash; host rejects clients with a different one */
    uint32_t    bandwidth;            /* host: max bytes/s sent to each client (default 2 MB/s) */
    uint32_t    timeout_ms;           /* disconnect after this long without packets (default 5000) */
    uint32_t    snapshot_history;     /* host: raw snapshots kept as delta baselines (default 8, 2..64) */
    uint32_t    max_snapshot_bytes;   /* largest snapshot accepted (default 64 MB) */
    const char* name;                 /* local player name (UTF-8, truncated to 31 bytes) */
    const char* bind_address;         /* host: optional local address ("127.0.0.1", "::"); NULL = all */
} sg_netc_config;

typedef struct sg_netc_callbacks {
    /* client: WELCOME received. slot/generation are ours; server_tick is the host tick at accept time. */
    void (*on_connected)(void* user, uint32_t slot, uint32_t generation, uint32_t tick_rate, uint64_t server_tick);
    /* host: a client took a slot. client: a player is in the session (fired for the host, every other
       player and ourselves right after connecting, then for every later join). */
    void (*on_player_joined)(void* user, uint32_t slot, uint32_t generation, const char* name);
    void (*on_player_left)(void* user, uint32_t slot, uint32_t reason);
    /* host only: a client input record, delivered at most once per (slot, tick) in strictly increasing
       tick order per slot. Late (older than the newest delivered) records are dropped. */
    void (*on_input)(void* user, uint32_t slot, uint64_t tick, const void* bytes, uint32_t len);
    /* client only: a complete, verified snapshot (newest wins; bytes valid until the callback returns). */
    void (*on_snapshot)(void* user, uint64_t tick, const void* bytes, uint32_t len);
    /* reliable ordered message. host: slot = sender. client: slot = 0 (host). */
    void (*on_message)(void* user, uint32_t slot, const void* bytes, uint32_t len);
    /* client only: session ended (SG_NETC_REASON_*). Fired once. */
    void (*on_disconnected)(void* user, uint32_t reason);
} sg_netc_callbacks;

typedef struct sg_netc_stats {
    uint32_t size;                    /* sizeof(sg_netc_stats) */
    int32_t  role;                    /* SG_NETC_ROLE_* */
    int32_t  state;                   /* SG_NETC_STATE_* */
    uint32_t local_slot;
    uint32_t player_count;            /* connected players including the host */
    uint32_t rtt_ms;                  /* client: to host. host: mean over clients. peer stats: that peer */
    float    loss_in;                 /* fraction of the peer's packets that did not arrive here */
    float    loss_out;                /* fraction of our packets the peer reports missing */
    float    bytes_in_per_sec;
    float    bytes_out_per_sec;
    uint64_t bytes_in, bytes_out;     /* UDP payload bytes */
    uint64_t packets_in, packets_out;
    uint64_t snapshots_sent;          /* host: snapshot transfers fully acknowledged by client(s) */
    uint64_t snapshots_received;      /* client: snapshots completed, verified and delivered */
    uint64_t snapshots_skipped;       /* host: snapshots never sent to a client (it was still busy) */
    uint64_t fragments_resent;
    uint64_t inputs_received;         /* host: delivered input records */
    uint64_t inputs_duplicate;        /* host: redundant/late records dropped */
    uint64_t messages_sent, messages_received;
    uint32_t last_snapshot_bytes;     /* raw size of the last snapshot sent/received */
    uint32_t last_snapshot_wire;      /* its encoded (delta + compressed) size */
    uint64_t last_snapshot_tick;
} sg_netc_stats;

/* Packet loss / latency simulation applied to datagrams this endpoint sends (debug and tests). */
typedef struct sg_netc_sim {
    float    loss;                    /* 0..1 probability a datagram is dropped */
    float    duplicate;               /* 0..1 probability a datagram is sent twice */
    uint32_t latency_ms;              /* fixed one-way delay */
    uint32_t jitter_ms;               /* + uniform random 0..jitter (reorders packets) */
    uint32_t seed;                    /* 0 = keep current RNG state */
} sg_netc_sim;

const char* sg_netc_last_error(void);  /* thread-local message for the last failure */

sg_result sg_netc_host(const sg_netc_config* cfg, sg_netc** out);
/* address: "host", "host:port", "1.2.3.4:port", "[::1]:port" or a bare IPv6 address. `port` is used when
   the address has none (0 = SG_NETC_DEFAULT_PORT). Resolves synchronously, then returns in CONNECTING. */
sg_result sg_netc_join(const sg_netc_config* cfg, const char* address, uint16_t port, sg_netc** out);
/* Sends a best-effort DISCONNECT to the peer(s) and frees everything. Fires no callbacks. */
void      sg_netc_destroy(sg_netc* net);

/* Receives and processes all pending datagrams, fires callbacks, runs timers (handshake, resend,
   heartbeat, timeouts) and paces snapshot fragments. Call at least once per frame; more often helps
   throughput of large snapshots. `cb` may be NULL or have NULL members. */
void      sg_netc_poll(sg_netc* net, const sg_netc_callbacks* cb, void* user);

/* client: send this tick's input record (len == input_size). The packet also carries the previous 7
   records for loss resilience and goes out immediately. Ticks must increase. Ignored while connecting. */
sg_result sg_netc_send_input(sg_netc* net, uint64_t tick, const void* bytes, uint32_t len);
/* host: publish a snapshot of the replicated state at `tick`. Copied; each client gets it delta-encoded
   against the newest snapshot it acknowledged, paced to the bandwidth cap. Clients still receiving an
   older snapshot skip this one (they get the newest available when they are done). */
sg_result sg_netc_send_snapshot(sg_netc* net, uint64_t tick, const void* bytes, uint32_t len);
/* Reliable ordered message (len <= SG_NETC_MAX_MESSAGE). host: slot = target client or -1 for all
   clients. client: slot ignored (always the host). Fails with SG_ERROR when the send queue is full. */
sg_result sg_netc_send_message(sg_netc* net, int32_t slot, const void* bytes, uint32_t len);
/* host: tell the library the current simulation tick (sent to clients in WELCOME). send_snapshot also
   updates it. */
void      sg_netc_set_tick(sg_netc* net, uint64_t tick);
/* host: disconnect a client (it gets SG_NETC_REASON_KICKED; on_player_left fires on the next poll). */
sg_result sg_netc_kick(sg_netc* net, uint32_t slot);

int32_t   sg_netc_role(const sg_netc* net);
int32_t   sg_netc_state(const sg_netc* net);
uint32_t  sg_netc_local_slot(const sg_netc* net);
uint16_t  sg_netc_port(const sg_netc* net);          /* bound local UDP port */
/* 1 if slot is occupied; optionally returns generation and name (SG_NETC_NAME_MAX bytes). */
int32_t   sg_netc_player(const sg_netc* net, uint32_t slot, uint32_t* generation, char* name);
sg_result sg_netc_stats_get(const sg_netc* net, sg_netc_stats* out);
/* host: stats of the link to one client (slot >= 1). client: slot 0 = link to the host. */
sg_result sg_netc_peer_stats(const sg_netc* net, uint32_t slot, sg_netc_stats* out);
void      sg_netc_set_sim(sg_netc* net, const sg_netc_sim* sim);   /* NULL disables simulation */

/* Codec used for snapshots (exposed for tests). Format: see README. */
size_t    sg_netc_lz_compress(const uint8_t* src, size_t n, uint8_t* dst, size_t cap); /* 0 = didn't fit */
int       sg_netc_lz_decompress(const uint8_t* src, size_t n, uint8_t* dst, size_t raw_len); /* 0 = ok */
uint64_t  sg_netc_hash64(const void* data, size_t n);

#ifdef __cplusplus
}
#endif
#endif
