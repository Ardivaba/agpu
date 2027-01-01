/*
 * net_config.h — project.json "sgpu.net": one parser for the whole multiplayer stack (rollback, state sync, transport,
 * lobbies, the editor). Every key is optional; a game becomes multiplayer with "sgpu": { "net": { "mode": "rollback" } }.
 * Nothing here is a wall: counts and sizes are defaults a game raises. No third-party service is a default: the lobby
 * provider is "standalone": any platform hosts (the host itself answers joins), others join by LAN list, address, link
 * or QR. The provider is a seam: "self" (a server the developer hosts), a later central A&GPU service ("central"), and
 * adapters ("firebase", ...) only when the project names them.
 *
 *   "sgpu": { "net": {
 *     "mode": "rollback",          // "rollback" | "sync" | "off" (default "off": single player, nothing networked)
 *     "tickRate": 60,              // simulation ticks per second (default: the project's tick rate)
 *     "maxPlayers": 8,             // default: "sgpu.players", else 8; no fixed upper bound in the API
 *     "inputDelay": "auto",        // "auto" (adaptive, starts at 2) or ticks
 *     "maxInputDelay": 8,
 *     "rollbackWindow": 8,         // ticks the engine can rewind
 *     "hashInterval": 1,           // ticks between state hashes (0 = off)
 *     "correction": "auto",        // "auto" (on mismatch + every 300 ticks), "mismatch", or a tick interval
 *     "snapshotRate": 20,          // state sync: snapshots per second (per client, lowered under bandwidth)
 *     "interpolation": 0.1,        // state sync: seconds remote [Sync(Interpolate)] fields are shown behind
 *     "bandwidth": 2000000,        // bytes per second per client cap
 *     "port": 27015,               // UDP port of a host (0 = any)
 *     "provider": "standalone",    // "standalone" | "self" | "firebase" | an adapter the host registers ("central" later)
 *     "server": "",                // your own signalling server (tools/net/signal-server.mjs, sgpu-player --signal): 6-letter rooms
 *     "steam": 809710,             // Steam lobbies and NAT traversal under this app id (net_steam.h; 0 = off)
 *     "steamRooms": "friends",     // who sees a host's room on Steam: "friends" (and whoever is invited), "public" (default)
 *     "joinWait": 0,               // seconds a join keeps trying (0 = forever)
 *     "gameId": "",                // what LAN lists / joins match on (default: the project's "name")
 *     "version": "",               // splits incompatible builds (default: the content hash)
 *     "region": "auto",
 *     "joinUrl": "agpu://join/",   // prefix of share links / QR codes (a web build: "https://mygame.example/?join=")
 *     "webSignalling": true,       // native hosts accept browser joiners on TCP <port> (WebSocket signalling)
 *     "lan": true,                // announce and discover on the local network
 *     "ice": [ { "urls": "stun:my.server:3478" } ],   // STUN/TURN for WebRTC peers: none by default
 *     "firebase": { "databaseURL": "https://..." },    // only read when provider = "firebase"
 *     "replicate": ["components"]  // legacy state-sync resources (state, "Buffer A".., modules)
 *   } }
 *
 * Environment overrides (so credentials never live in the repository): SGPU_NET_ICE (JSON array), SGPU_NET_SERVER,
 * SGPU_NET_FIREBASE (database URL), SGPU_NET_PROVIDER (SGPU_NET_SIGNALLING is the older name).
 */
#ifndef SGPU_NET_CONFIG_H
#define SGPU_NET_CONFIG_H

#include <stdint.h>

typedef struct cJSON cJSON;

enum { SG_NET_MODE_OFF = 0, SG_NET_MODE_ROLLBACK = 1, SG_NET_MODE_SYNC = 2 };

#define SG_NET_CONFIG_MAX_ICE 8

typedef struct sg_net_ice_server {
    char urls[256];               /* "stun:host:port" / "turn:host:port?transport=udp" (comma-separated list allowed) */
    char username[128];
    char credential[128];
} sg_net_ice_server;

typedef struct sg_net_config {
    int32_t  mode;                /* SG_NET_MODE_* */
    double   tick_rate;           /* 0 = the project's own tick rate */
    uint32_t max_players;         /* 0 = "sgpu.players" or 8 */
    int32_t  input_delay;         /* -1 = auto (adaptive) */
    int32_t  max_input_delay;     /* 8 */
    int32_t  rollback_window;     /* 8 */
    int32_t  hash_interval;       /* 1; 0 = no hashes */
    int32_t  correction_interval; /* ticks between periodic corrections; 0 = only on mismatch; default 300 ("auto") */
    double   snapshot_rate;       /* 20 */
    double   interpolation;       /* 0.1 s */
    uint32_t bandwidth;           /* 2000000 B/s per client */
    uint16_t port;                /* 27015 */
    uint8_t  lan;                 /* 1 */
    uint8_t  reserved0;
    char     signalling[32];      /* the lobby provider: "standalone" (default), "self", "firebase", ... */
    char     server[256];         /* "self": the developer's server; "" = none */
    char     game_id[64];         /* lobby browser key; "" = the project's "name" */
    char     version[64];         /* "" = the content hash */
    char     region[32];          /* "auto" */
    char     join_url[192];       /* "agpu://join/" */
    uint8_t  web_signalling;      /* 1 */
    int32_t  steam_direct;        /* "steamDirect": two who found each other on Steam play over their home network or VPN when one of its addresses answers; default 1
                                     (SGPU_NET_STEAM_DIRECT overrides) */
    int32_t  steam_friends;       /* "steamRooms": "friends" = 1; default 0, public */
    uint32_t steam_app;           /* "steam": a Steam app id, 0 = off (SGPU_NET_STEAM overrides) */
    double   join_wait;           /* "joinWait": seconds a join keeps trying, 0 = forever */
    uint8_t  reserved1[3];
    char     firebase_url[256];   /* only for signalling = "firebase" */
    uint32_t ice_count;
    sg_net_ice_server ice[SG_NET_CONFIG_MAX_ICE];
} sg_net_config;

/* Fills *out with the defaults, then the project's "sgpu.net" (project = the whole project.json object; NULL = only
   defaults), then the environment overrides. Unknown keys are ignored (other modules may read them). */
void sg_net_config_parse(const cJSON* project, sg_net_config* out);
/* Same from project.json text (for tools and tests). */
void sg_net_config_parse_text(const char* json, sg_net_config* out);
/* The mode as text: "off", "rollback", "sync". */
const char* sg_net_mode_name(int32_t mode);

#endif
