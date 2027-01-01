/*
 * net_steam.c — see net_steam.h. Written against Valve's flat C interface (steam_api_flat.h), looked up by name in
 * steam_api64.dll, so neither the SDK nor the dll is needed to build the runtime. Callbacks are taken by hand
 * (SteamAPI_ManualDispatch_*). Layouts below are Valve's for 64-bit Windows.
 */
#include "net/net_steam.h"
#include "net/net.h"
#include "core/core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32) && !defined(SGPU_WEB)
#ifndef WIN32_LEAN_AND_MEAN
#  define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <stdbool.h>

#define CHANNEL       0
#define MAX_FRIENDS   16
#define INBOX         32
#define MAX_GUESTS    32
#define WORDS         8
#define RELAY_AND_P2P 0x7fffffff                      /* k_nSteamNetworkingConfig_P2P_Transport_ICE_Enable_All */
#define SEND_RATE     (4 << 20)                       /* bytes a second. Above what net.c sends at most (its "bandwidth"), which paces itself */
#define SEND_BUFFER   (2 << 20)

enum { CB_OVERLAY = 331, CB_JOIN_REQUESTED = 333, CB_LOBBY_ENTER = 504, CB_LOBBY_DATA = 505, CB_LOBBY_CHAT = 506, CB_LOBBY_LIST = 510, CB_LOBBY_KICKED = 512, CB_LOBBY_CREATED = 513,
       CB_CALL_DONE = 703, CB_SESSION_REQUEST = 1251, CB_SESSION_FAILED = 1252 };

#pragma pack(push, 1)
typedef struct identity { int32_t type, size; union { uint64_t steam_id; uint8_t bytes[128]; } u; } identity;
#pragma pack(pop)
typedef struct message {                              /* SteamNetworkingMessage_t, up to what is read here */
    void*    data;
    int32_t  size;
    uint32_t conn;
    identity peer;
} message;
typedef struct callback_msg { int32_t user, id; uint8_t* data; int32_t size; } callback_msg;
typedef struct friend_game { uint64_t game; uint32_t ip; uint16_t port, query; uint64_t lobby; } friend_game;
typedef struct lobby_created { int32_t result; uint64_t lobby; } lobby_created;
typedef struct lobby_data { uint64_t lobby, member; uint8_t ok; } lobby_data;
typedef struct lobby_enter { uint64_t lobby; uint32_t permissions; uint8_t locked; uint32_t response; } lobby_enter;
typedef struct lobby_chat { uint64_t lobby, who, by; uint32_t change; } lobby_chat;       /* change: 1 came, 2 left, 4 lost its connection to Steam */
typedef struct conn_info {                            /* SteamNetConnectionInfo_t */
    identity peer;
    int64_t  user;
    uint32_t listen;
    uint8_t  address[18];
    uint16_t pad;
    uint32_t pop_remote, pop_relay;
    int32_t  state, end_reason;                       /* state: 1 connecting, 2 finding a route, 3 connected, 4 closed by the peer, 5 a problem here */
    char     end_debug[128], description[128];
    int32_t  flags;                                   /* 16: relayed */
    uint32_t reserved[63];
} conn_info;
typedef struct conn_status {                          /* SteamNetConnectionRealTimeStatus_t and room to spare */
    int32_t state, ping; float quality_here, quality_there, packets_out, bytes_out, packets_in, bytes_in;
    int32_t send_rate, waiting, waiting_reliable, unacked;       /* what Steam lets out a second (its own guess); bytes that wait for it */
    int64_t queue_us;                                 /* how long a datagram that is sent now would wait */
    uint32_t more[52];
} conn_status;
typedef struct call_done { uint64_t call; int32_t id; uint32_t size; } call_done;

typedef char size_identity[sizeof(identity) == 136 ? 1 : -1];
typedef char size_friend_game[sizeof(friend_game) == 24 ? 1 : -1];
typedef char at_queue_us[offsetof(conn_status, queue_us) == 48 ? 1 : -1];
typedef char size_conn_info[sizeof(conn_info) == 696 ? 1 : -1];
typedef char size_lobby_enter[sizeof(lobby_enter) == 24 && sizeof(lobby_chat) == 32 ? 1 : -1];

/* return type, our name, Valve's name, arguments */
#define STEAM_CALLS(X) \
    X(int32_t, init, "SteamAPI_InitFlat", (char* err)) \
    X(void, dispatch_init, "SteamAPI_ManualDispatch_Init", (void)) \
    X(void, dispatch_run, "SteamAPI_ManualDispatch_RunFrame", (int32_t pipe)) \
    X(bool, dispatch_next, "SteamAPI_ManualDispatch_GetNextCallback", (int32_t pipe, callback_msg* m)) \
    X(void, dispatch_free, "SteamAPI_ManualDispatch_FreeLastCallback", (int32_t pipe)) \
    X(bool, dispatch_result, "SteamAPI_ManualDispatch_GetAPICallResult", (int32_t pipe, uint64_t call, void* out, int32_t size, int32_t id, bool* failed)) \
    X(int32_t, get_pipe, "SteamAPI_GetHSteamPipe", (void)) \
    X(void*, get_user, "SteamAPI_SteamUser_v023", (void)) \
    X(void*, get_friends, "SteamAPI_SteamFriends_v018", (void)) \
    X(void*, get_lobbies, "SteamAPI_SteamMatchmaking_v009", (void)) \
    X(void*, get_messages, "SteamAPI_SteamNetworkingMessages_SteamAPI_v002", (void)) \
    X(void*, get_utils, "SteamAPI_SteamNetworkingUtils_SteamAPI_v004", (void)) \
    X(uint64_t, my_id, "SteamAPI_ISteamUser_GetSteamID", (void* self)) \
    X(const char*, my_name, "SteamAPI_ISteamFriends_GetPersonaName", (void* self)) \
    X(int32_t, friend_count, "SteamAPI_ISteamFriends_GetFriendCount", (void* self, int32_t flags)) \
    X(uint64_t, friend_at, "SteamAPI_ISteamFriends_GetFriendByIndex", (void* self, int32_t i, int32_t flags)) \
    X(const char*, friend_name, "SteamAPI_ISteamFriends_GetFriendPersonaName", (void* self, uint64_t who)) \
    X(bool, friend_plays, "SteamAPI_ISteamFriends_GetFriendGamePlayed", (void* self, uint64_t who, friend_game* out)) \
    X(uint64_t, lobby_create, "SteamAPI_ISteamMatchmaking_CreateLobby", (void* self, int32_t type, int32_t max)) \
    X(void, lobby_leave, "SteamAPI_ISteamMatchmaking_LeaveLobby", (void* self, uint64_t lobby)) \
    X(uint64_t, lobby_join, "SteamAPI_ISteamMatchmaking_JoinLobby", (void* self, uint64_t lobby)) \
    X(int32_t, lobby_count, "SteamAPI_ISteamMatchmaking_GetNumLobbyMembers", (void* self, uint64_t lobby)) \
    X(uint64_t, lobby_member, "SteamAPI_ISteamMatchmaking_GetLobbyMemberByIndex", (void* self, uint64_t lobby, int32_t i)) \
    X(bool, lobby_open, "SteamAPI_ISteamMatchmaking_SetLobbyJoinable", (void* self, uint64_t lobby, bool open)) \
    X(bool, lobby_set, "SteamAPI_ISteamMatchmaking_SetLobbyData", (void* self, uint64_t lobby, const char* key, const char* value)) \
    X(const char*, lobby_get, "SteamAPI_ISteamMatchmaking_GetLobbyData", (void* self, uint64_t lobby, const char* key)) \
    X(bool, lobby_ask, "SteamAPI_ISteamMatchmaking_RequestLobbyData", (void* self, uint64_t lobby)) \
    X(void, list_match, "SteamAPI_ISteamMatchmaking_AddRequestLobbyListStringFilter", (void* self, const char* key, const char* value, int32_t compare)) \
    X(void, list_far, "SteamAPI_ISteamMatchmaking_AddRequestLobbyListDistanceFilter", (void* self, int32_t distance)) \
    X(void, list_max, "SteamAPI_ISteamMatchmaking_AddRequestLobbyListResultCountFilter", (void* self, int32_t max)) \
    X(uint64_t, list_ask, "SteamAPI_ISteamMatchmaking_RequestLobbyList", (void* self)) \
    X(uint64_t, list_at, "SteamAPI_ISteamMatchmaking_GetLobbyByIndex", (void* self, int32_t i)) \
    X(int32_t, msg_send, "SteamAPI_ISteamNetworkingMessages_SendMessageToUser", (void* self, const identity* to, const void* data, uint32_t size, int32_t flags, int32_t channel)) \
    X(int32_t, msg_recv, "SteamAPI_ISteamNetworkingMessages_ReceiveMessagesOnChannel", (void* self, int32_t channel, message** out, int32_t max)) \
    X(bool, msg_accept, "SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser", (void* self, const identity* who)) \
    X(bool, msg_close, "SteamAPI_ISteamNetworkingMessages_CloseSessionWithUser", (void* self, const identity* who)) \
    X(int32_t, msg_info, "SteamAPI_ISteamNetworkingMessages_GetSessionConnectionInfo", (void* self, const identity* who, conn_info* info, conn_status* status)) \
    X(void, msg_free, "SteamAPI_SteamNetworkingMessage_t_Release", (message* m)) \
    X(void, relay_init, "SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess", (void* self)) \
    X(bool, config_int, "SteamAPI_ISteamNetworkingUtils_SetGlobalConfigValueInt32", (void* self, int32_t key, int32_t value))

/* somebody we talk to */
typedef struct guest { uint64_t id; int let_in, link; ULONGLONG until, bye; } guest;       /* bye: the session is closed then; until: a stranger who knocks is forgotten then; link: what was said of the way last */
typedef struct friend_room { uint64_t lobby; int known; sg_net_steam_room room; } friend_room;

static struct {
    int       on;
    ULONGLONG retry;                                  /* not before this */
    int       told;                                   /* the reason it isn't there was logged */
    uint32_t  app;
    int32_t   pipe;
    void      *friends, *lobbies, *messages, *utils;
    uint64_t  me;
    /* hosting */
    int       hosting;
    uint64_t  create_call, lobby;
    ULONGLONG create_after, tell_after;
    sg_net_steam_room room, told_room;
    /* looking for a code */
    char      code[16];
    uint64_t  hash, find_call;
    ULONGLONG find_until, find_again;
    int       find_state;
    sg_net_steam_room found;
    /* joining: the lobby one enters or is in, and the host in it */
    uint64_t  enter_call, joined, enter_lobby, host;
    ULONGLONG enter_until;
    int       enter_state;
    uint32_t  enter_why;
    /* a host: who has knocked and who is let in; a guest: its host */
    guest     guests[MAX_GUESTS];
    ULONGLONG look_after, link_after;
    struct { uint64_t from; uint32_t len; uint8_t bytes[SG_NET_STEAM_WORD]; } word[WORDS];
    int       words;
    sg_net_steam_link measured;                       /* the worst since it was last asked for */
    int32_t   send_said;                              /* the result of sending that was logged last */
    /* friends, invitations */
    uint64_t  invited;
    friend_room list[MAX_FRIENDS];
    uint32_t  list_count;
    ULONGLONG list_after;
    message*  inbox[INBOX];
    int       inbox_at, inbox_count;
#define X(ret, name, sym, args) ret (*name) args;
    STEAM_CALLS(X)
#undef X
} S;

static ULONGLONG now(void) { return GetTickCount64(); }

static identity who(uint64_t id)
{
    identity i;
    memset(&i, 0, sizeof i);
    i.type = 16;                                      /* k_ESteamNetworkingIdentityType_SteamID */
    i.size = 8;
    i.u.steam_id = id;
    return i;
}

/* ------------------------------------------------------------------ starting */

static int fail(const char* why)
{
    S.retry = now() + 5000;
    if (!S.told) sg_log(NULL, SG_LOG_WARN, "net: no Steam: %s", why);
    S.told = 1;
    return 0;
}

static HMODULE load(void)
{
    const char* e = getenv("SGPU_STEAM_DLL");         /* tests */
    if (e && *e) return LoadLibraryA(e);
    HMODULE self = NULL;
    wchar_t path[MAX_PATH];
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCWSTR)(void*)&load, &self)) return NULL;
    DWORD n = GetModuleFileNameW(self, path, MAX_PATH);
    while (n && path[n - 1] != L'\\') n--;
    if (!n || n + 16 >= MAX_PATH) return NULL;
    memcpy(path + n, L"steam_api64.dll", 16 * sizeof(wchar_t));
    return LoadLibraryW(path);
}

int sg_net_steam_open(uint32_t app_id)
{
    if (S.on) return 1;
    if (!app_id || now() < S.retry) return 0;
    static HMODULE dll;
    if (!dll) {
        dll = load();
        if (!dll) return fail("steam_api64.dll is not next to the runtime");
#define X(ret, name, sym, args) if (!(S.name = (ret (*) args)(void*)GetProcAddress(dll, sym))) { dll = NULL; return fail("steam_api64.dll has no " sym); }
        STEAM_CALLS(X)
#undef X
    }
    char id[16], err[1024] = "";
    snprintf(id, sizeof id, "%u", app_id);
    SetEnvironmentVariableA("SteamAppId", id);        /* instead of a steam_appid.txt in whatever folder this runs from */
    SetEnvironmentVariableA("SteamGameId", id);
    if (S.init(err) != 0) return fail(err[0] ? err : "it doesn't answer");
    S.dispatch_init();
    S.pipe = S.get_pipe();
    void* user = S.get_user();
    S.friends = S.get_friends();
    S.lobbies = S.get_lobbies();
    S.messages = S.get_messages();
    S.utils = S.get_utils();
    if (!user || !S.friends || !S.lobbies || !S.messages || !S.utils) return fail("an interface is missing");
    S.me = S.my_id(user);
    S.app = app_id;
    S.on = 1;
    S.told = 0;
    S.config_int(S.utils, 104, RELAY_AND_P2P);        /* k_ESteamNetworkingConfig_P2P_Transport_ICE_Enable: punch through for everybody, not only friends */
    /* Steam lets out so much a second and lets the rest wait, unreliable datagrams too. A correction goes out at up to 2 MB/s, and every input behind it would
       wait with it; over UDP nothing does. (Valve: both ends the same number, for a rate of one's own) */
    if (!S.config_int(S.utils, 9, SEND_BUFFER) || !S.config_int(S.utils, 10, SEND_RATE) || !S.config_int(S.utils, 11, SEND_RATE))
        sg_log(NULL, SG_LOG_WARN, "net: Steam keeps its own send rate");
    S.relay_init(S.utils);
    sg_log(NULL, SG_LOG_INFO, "net: Steam is on (app %u)", app_id);
    return 1;
}

const char* sg_net_steam_name(void)
{
    const char* n = S.on ? S.my_name(S.friends) : NULL;
    return n && n[0] ? n : NULL;
}

/* ------------------------------------------------------------------ who may talk to us */

static int is_member(uint64_t lobby, uint64_t id)
{
    int32_t n = lobby ? S.lobby_count(S.lobbies, lobby) : 0;
    for (int32_t i = 0; i < n; i++) if (S.lobby_member(S.lobbies, lobby, i) == id) return 1;
    return 0;
}

static guest* guest_of(uint64_t id, int add)
{
    guest* spare = NULL;
    for (int i = 0; i < MAX_GUESTS; i++) {
        guest* g = &S.guests[i];
        if (g->id == id) return g;
        if (!g->id) { if (!spare || spare->id) spare = g; }
        else if (!spare && !g->let_in) spare = g;     /* (a stranger makes room, a player never) */
    }
    if (!add || !spare) return NULL;
    memset(spare, 0, sizeof *spare);
    spare->id = id;
    spare->link = -1;
    return spare;
}

/* A host lets in who is in its lobby, and whoever was in it before (Steam may lose the lobby while the game goes on); a guest its host. */
static int may_talk(uint64_t id)
{
    if (!S.hosting) return id && id == S.host;
    guest* g = guest_of(id, 0);
    return (g && g->let_in) || is_member(S.lobby, id);
}

static void let_in(uint64_t id)
{
    identity i = who(id);
    guest* g = guest_of(id, 1);
    if (g) { g->let_in = 1; g->bye = 0; }
    S.msg_accept(S.messages, &i);
}

static void part(void)                                /* from everybody, in a second: the last datagrams (that one leaves) have to get there */
{
    for (int k = 0; k < MAX_GUESTS; k++) if (S.guests[k].id && !S.guests[k].bye) { S.guests[k].let_in = 0; S.guests[k].bye = now() + 1000; }
}

/* who knocked before Steam told us that they came into the lobby; and what way the datagrams take */
static void look_after_guests(void)
{
    ULONGLONG t = now();
    if (t >= S.look_after) {
        S.look_after = t + 100;
        for (int k = 0; k < MAX_GUESTS; k++) {
            guest* g = &S.guests[k];
            if (!g->id || g->let_in) continue;
            if (g->bye) {
                if (t >= g->bye) { identity i = who(g->id); S.msg_close(S.messages, &i); memset(g, 0, sizeof *g); }
            } else if (may_talk(g->id)) let_in(g->id);
            else if (t >= g->until) {
                sg_log(NULL, SG_LOG_WARN, "net: somebody on Steam who is not in the room wanted in (%llu)", (unsigned long long)g->id);
                identity i = who(g->id);
                S.msg_close(S.messages, &i);
                memset(g, 0, sizeof *g);
            }
        }
    }
    if (t >= S.link_after) {
        S.link_after = t + 1000;
        for (int k = 0; k < MAX_GUESTS; k++) {
            guest* g = &S.guests[k];
            if (!g->id || !g->let_in) continue;
            conn_info c;
            conn_status st;
            memset(&c, 0, sizeof c);
            memset(&st, 0, sizeof st);
            identity i = who(g->id);
            if (S.msg_info(S.messages, &i, &c, &st) != 3) continue;
            int link = c.flags & 16 ? 2 : 1;
            if (link != g->link) sg_log(NULL, SG_LOG_INFO, "net: Steam connects us with %s %s, ping %d ms", S.friend_name(S.friends, g->id), link == 2 ? "over a relay" : "directly", st.ping);
            g->link = link;
            sg_net_steam_link* m = &S.measured;
            m->links++;
            if (link == 2) m->relayed = 1;
            if (st.ping > m->ping) m->ping = st.ping;
            if (st.waiting > m->waiting) m->waiting = st.waiting;
            if (st.queue_us > 0 && (double)st.queue_us / 1000.0 > m->queue_ms) m->queue_ms = (double)st.queue_us / 1000.0;
            if (!m->rate || st.send_rate < m->rate) m->rate = st.send_rate;
            if (m->links == 1 || st.quality_here < m->quality) m->quality = st.quality_here;
            if (st.quality_there >= 0 && st.quality_there < m->quality) m->quality = st.quality_there;
        }
    }
}

/* ------------------------------------------------------------------ rooms as lobbies */

static void set_num(uint64_t lobby, const char* key, uint32_t v)
{
    char t[16];
    snprintf(t, sizeof t, "%u", v);
    S.lobby_set(S.lobbies, lobby, key, t);
}

static void tell(void)
{
    char t[32];
    const sg_net_steam_room* r = &S.room;
    S.lobby_set(S.lobbies, S.lobby, "agpu_name", r->name);
    S.lobby_set(S.lobbies, S.lobby, "agpu_code", r->code);
    snprintf(t, sizeof t, "%016llx", (unsigned long long)r->content_hash);
    S.lobby_set(S.lobbies, S.lobby, "agpu_game", t);
    snprintf(t, sizeof t, "%llu", (unsigned long long)S.me);
    S.lobby_set(S.lobbies, S.lobby, "agpu_host", t);
    set_num(S.lobby, "agpu_players", r->players);
    set_num(S.lobby, "agpu_max", r->max_players);
    set_num(S.lobby, "agpu_state", r->room_state);
    set_num(S.lobby, "agpu_platform", r->platform);
    S.lobby_open(S.lobbies, S.lobby, r->room_state != 2);        /* RoomState.Closed */
    S.told_room = *r;
    S.tell_after = now() + 1000;
}

static int read_room(uint64_t lobby, sg_net_steam_room* r)
{
    memset(r, 0, sizeof *r);
#define GET(key) S.lobby_get(S.lobbies, lobby, key)
    r->host = strtoull(GET("agpu_host"), NULL, 10);
    if (!r->host) return 0;
    r->lobby = lobby;
    snprintf(r->name, sizeof r->name, "%s", GET("agpu_name"));
    snprintf(r->code, sizeof r->code, "%s", GET("agpu_code"));
    r->content_hash = strtoull(GET("agpu_game"), NULL, 16);
    r->players = (uint32_t)atoi(GET("agpu_players"));
    r->max_players = (uint32_t)atoi(GET("agpu_max"));
    r->room_state = (uint32_t)atoi(GET("agpu_state"));
    r->platform = (uint32_t)atoi(GET("agpu_platform"));
#undef GET
    return 1;
}

void sg_net_steam_host(const sg_net_steam_room* room, int hidden, int friends)
{
    if (!S.on) return;
    if (S.joined || S.enter_state) sg_net_steam_leave();
    S.hosting = 1;
    S.room = *room;
    S.room.host = S.me;
    if (!S.lobby && !S.create_call && now() >= S.create_after)
        S.create_call = S.lobby_create(S.lobbies, hidden ? 3 : friends ? 1 : 2, room->max_players ? (int32_t)room->max_players : 4);   /* invisible / friends only / public */
    if (S.lobby && now() >= S.tell_after && memcmp(&S.room, &S.told_room, sizeof S.room)) tell();
}

void sg_net_steam_unhost(void)
{
    if (S.on && S.lobby) S.lobby_leave(S.lobbies, S.lobby);
    if (S.on && S.hosting) part();
    S.lobby = 0;
    S.hosting = 0;                                    /* (a lobby still being made is left as soon as it is there) */
    S.create_after = 0;
    memset(&S.told_room, 0, sizeof S.told_room);
}

static void ask_list(void)
{
    S.list_match(S.lobbies, "agpu_code", S.code, 0);  /* equal */
    S.list_far(S.lobbies, 3);                         /* worldwide */
    S.list_max(S.lobbies, 50);
    S.find_call = S.list_ask(S.lobbies);
}

void sg_net_steam_find(const char* code, uint64_t content_hash)
{
    if (!S.on) { S.find_state = -1; return; }
    snprintf(S.code, sizeof S.code, "%s", code);
    S.hash = content_hash;
    S.find_state = 0;
    S.find_until = now() + 6000;                      /* (a lobby made this very moment takes a second or two to be listed) */
    S.find_again = 0;
    ask_list();
}

int sg_net_steam_found(sg_net_steam_room* out)
{
    if (S.find_state == 1) *out = S.found;
    return S.find_state;
}

static int is_friend(uint64_t id)
{
    int32_t n = S.friend_count(S.friends, 4);
    for (int32_t i = 0; i < n; i++) if (S.friend_at(S.friends, i, 4) == id) return 1;
    return 0;
}

/* A code is the host's address at home in letters, and a million homes have a 192.168.1.5: among several rooms with the same code a friend's is
   the one that was meant, then one with the same game. */
static void listed(uint32_t n, int failed)
{
    S.find_call = 0;
    if (S.find_state) return;                         /* (a friend's was found meanwhile) */
    int best = 0;
    for (uint32_t i = 0; !failed && i < n && i < 50; i++) {
        sg_net_steam_room r;
        if (!read_room(S.list_at(S.lobbies, (int32_t)i), &r) || r.host == S.me || strcmp(r.code, S.code)) continue;
        int fits = 1 + (r.content_hash == S.hash) + 2 * is_friend(r.host);
        if (fits > best) { S.found = r; best = fits; }
    }
    if (best) S.find_state = 1;
    else if (now() >= S.find_until) S.find_state = -1;
    else S.find_again = now() + 1000;
}

/* A room for friends only is in no list that Steam gives: for a code one looks through what the friends play, too. */
static void find_at_friends(void)
{
    if (S.find_state || !S.code[0] || now() >= S.find_until + 1000) return;
    sg_net_steam_friends(NULL, 0);
    for (uint32_t k = 0; k < S.list_count; k++) {
        const sg_net_steam_room* r = &S.list[k].room;
        if (!S.list[k].known || r->host == S.me || strcmp(r->code, S.code)) continue;
        S.found = *r;
        S.find_state = 1;
        return;
    }
}

/* ------------------------------------------------------------------ entering somebody's lobby */

static void enter_failed(uint32_t why, const char* says)
{
    if (S.joined) S.lobby_leave(S.lobbies, S.joined);
    S.joined = 0;
    S.enter_state = -1;
    S.enter_why = why;
    sg_log(NULL, SG_LOG_WARN, "net: the room on Steam: %s", says);
}

void sg_net_steam_enter(uint64_t lobby)
{
    if (!S.on) { S.enter_state = -1; S.enter_why = SG_NETC_REASON_NO_STEAM; return; }
    if (S.joined && S.joined != lobby) S.lobby_leave(S.lobbies, S.joined);
    S.joined = 0;
    S.enter_lobby = lobby;
    S.enter_state = 0;
    S.enter_until = now() + 10000;
    S.enter_call = S.lobby_join(S.lobbies, lobby);
}

int sg_net_steam_entered(uint64_t* host, uint32_t* why)
{
    *host = S.host;
    *why = S.enter_why;
    return S.enter_state;
}

void sg_net_steam_leave(void)
{
    if (S.on && S.joined) S.lobby_leave(S.lobbies, S.joined);
    if (S.on && !S.hosting) part();
    S.joined = S.enter_call = S.enter_lobby = S.host = 0;        /* (an answer that is still on its way finds nobody waiting: on_entered) */
    S.enter_state = 0;
}

int sg_net_steam_host_there(void) { return S.on && S.joined && is_member(S.joined, S.me) ? is_member(S.joined, S.host) : -1; }

uint64_t sg_net_steam_lobby_of(uint64_t id)
{
    friend_game g;
    memset(&g, 0, sizeof g);
    if (!S.on) return 0;
    for (uint32_t k = 0; k < S.list_count; k++) if (S.list[k].known && S.list[k].room.host == id) return S.list[k].lobby;
    return S.friend_plays(S.friends, id, &g) && (g.game & 0xFFFFFFu) == S.app ? g.lobby : 0;
}

static void on_entered(const lobby_enter* e, int failed)
{
    if (failed || e->response != 1) {
        uint32_t r = failed ? 5 : e->response;
        enter_failed(r == 4 ? SG_NETC_REASON_REJECT_FULL : r == 2 ? SG_NETC_REASON_NOT_FOUND : r == 5 || r == 15 ? SG_NETC_REASON_CONNECT_TIMEOUT : SG_NETC_REASON_REFUSED,
                     r == 4 ? "it is full" : r == 2 ? "it is not there any more" : r == 5 ? "Steam couldn't say" : r == 15 ? "asked too often, Steam wants a pause" : "one may not enter it");
        return;
    }
    S.joined = e->lobby;
}

/* one is in the lobby: as soon as it says who hosts, one can talk to them */
static void enter_update(void)
{
    if (S.hosting || S.enter_state || !S.enter_lobby) return;
    sg_net_steam_room r;
    if (S.joined && read_room(S.joined, &r)) {
        if (!is_member(S.joined, r.host)) { enter_failed(SG_NETC_REASON_LEFT, "its host has left"); return; }
        if (S.host && S.host != r.host) part();
        S.host = r.host;
        S.enter_state = 1;
        let_in(r.host);
    } else if (now() >= S.enter_until) enter_failed(SG_NETC_REASON_CONNECT_TIMEOUT, "no answer");
}

uint32_t sg_net_steam_friends(sg_net_steam_room* out, uint32_t max)
{
    if (!S.on) return 0;
    if (now() >= S.list_after) {
        S.list_after = now() + 2000;
        friend_room old[MAX_FRIENDS];
        uint32_t had = S.list_count;
        memcpy(old, S.list, sizeof old);
        S.list_count = 0;
        int32_t n = S.friend_count(S.friends, 4);     /* k_EFriendFlagImmediate */
        for (int32_t i = 0; i < n && S.list_count < MAX_FRIENDS; i++) {
            friend_game g;
            memset(&g, 0, sizeof g);
            uint64_t f = S.friend_at(S.friends, i, 4);
            if (!S.friend_plays(S.friends, f, &g) || (g.game & 0xFFFFFFu) != S.app || !g.lobby) continue;
            friend_room* e = &S.list[S.list_count];
            memset(e, 0, sizeof *e);
            e->lobby = g.lobby;
            for (uint32_t k = 0; k < had; k++) if (old[k].lobby == g.lobby) *e = old[k];
            if (e->known && e->room.host != f) continue;                                  /* a guest: the host has a line of its own */
            if (!e->room.name[0]) snprintf(e->room.name, sizeof e->room.name, "%s", S.friend_name(S.friends, f));
            S.list_count++;
            S.lobby_ask(S.lobbies, g.lobby);          /* CB_LOBBY_DATA */
        }
    }
    uint32_t k = 0;
    for (uint32_t i = 0; i < S.list_count && k < max; i++) if (S.list[i].known) out[k++] = S.list[i].room;
    return k;
}

int sg_net_steam_measured(sg_net_steam_link* out)
{
    *out = S.measured;
    memset(&S.measured, 0, sizeof S.measured);
    return S.on && out->links > 0;
}

uint64_t sg_net_steam_invited(void)
{
    uint64_t h = S.invited;
    S.invited = 0;
    return h;
}

/* ------------------------------------------------------------------ callbacks */

static uint32_t g_overlay_turns;
uint32_t sg_net_steam_overlay(void) { return g_overlay_turns; }

static void on_callback(const callback_msg* m)
{
    if (m->id == CB_CALL_DONE && m->size >= (int32_t)sizeof(call_done)) {
        call_done d;
        memcpy(&d, m->data, sizeof d);
        bool failed = false;
        if (d.call == S.create_call) {
            lobby_created c;
            memset(&c, 0, sizeof c);
            bool got = S.dispatch_result(S.pipe, d.call, &c, sizeof c, CB_LOBBY_CREATED, &failed);
            S.create_call = 0;
            if (!got || failed || c.result != 1 || !c.lobby) {
                S.create_after = now() + 5000;
                sg_log(NULL, SG_LOG_WARN, "net: Steam made no lobby (result %d), trying again", c.result);
            } else if (!S.hosting) S.lobby_leave(S.lobbies, c.lobby);
            else {
                S.lobby = c.lobby;
                tell();
                sg_log(NULL, SG_LOG_INFO, "net: room %s is on Steam", S.room.code);
            }
        } else if (d.call == S.find_call) {
            uint32_t n = 0;
            bool got = S.dispatch_result(S.pipe, d.call, &n, sizeof n, CB_LOBBY_LIST, &failed);
            listed(n, !got || failed);
        } else if (d.id == CB_LOBBY_ENTER) {
            lobby_enter e;
            memset(&e, 0, sizeof e);
            bool got = S.dispatch_result(S.pipe, d.call, &e, sizeof e, CB_LOBBY_ENTER, &failed);
            if (d.call == S.enter_call) { S.enter_call = 0; on_entered(&e, !got || failed); }
            else if (got && !failed && e.response == 1 && e.lobby != S.joined && e.lobby != S.lobby && !(S.enter_call && e.lobby == S.enter_lobby)) S.lobby_leave(S.lobbies, e.lobby);      /* (changed our mind meanwhile) */
        }
    } else if (m->id == CB_SESSION_REQUEST && m->size >= (int32_t)sizeof(identity)) {
        identity i;
        memcpy(&i, m->data, sizeof i);
        if (may_talk(i.u.steam_id)) let_in(i.u.steam_id);
        else if (S.hosting) {                         /* perhaps in the lobby already, and Steam hasn't told us yet */
            guest* g = guest_of(i.u.steam_id, 1);
            if (g) { g->bye = 0; if (!g->until) g->until = now() + 10000; }
        }
    } else if (m->id == CB_SESSION_FAILED && m->size >= (int32_t)sizeof(conn_info)) {
        conn_info c;
        memcpy(&c, m->data, sizeof c);
        c.end_debug[sizeof c.end_debug - 1] = 0;
        guest* g = guest_of(c.peer.u.steam_id, 0);
        if (g) {                                      /* (the next datagram begins a new one) */
            g->link = -1;
            sg_log(NULL, SG_LOG_WARN, "net: Steam lost the way to %s (%d: %s), looking for another", S.friend_name(S.friends, g->id), c.end_reason, c.end_debug);
        }
        S.msg_close(S.messages, &c.peer);
    } else if (m->id == CB_LOBBY_CHAT && m->size >= 28) {
        lobby_chat l;
        memset(&l, 0, sizeof l);
        memcpy(&l, m->data, 28);
        S.look_after = 0;
        guest* g = guest_of(l.who, 0);
        if (g && S.hosting && l.lobby == S.lobby && l.change & 2) g->let_in = 0, g->until = now() + 10000;      /* gone of their own will: they come through the lobby again */
    } else if (m->id == CB_LOBBY_KICKED && m->size >= 8) {
        uint64_t l;
        memcpy(&l, m->data, 8);
        if (l == S.joined) S.joined = 0;              /* (one goes on playing; net_session.c looks for the room again when the host is lost as well) */
        if (l == S.lobby && l) {
            S.lobby = 0;
            S.create_after = now() + 2000;
            memset(&S.told_room, 0, sizeof S.told_room);
            sg_log(NULL, SG_LOG_WARN, "net: Steam lost the room, opening it again");
        }
    } else if (m->id == CB_LOBBY_DATA && m->size >= 17) {
        lobby_data d;
        memset(&d, 0, sizeof d);
        memcpy(&d, m->data, 17);
        sg_net_steam_room r;
        int ok = d.ok && read_room(d.lobby, &r);
        for (uint32_t k = 0; k < S.list_count; k++) if (S.list[k].lobby == d.lobby) {
            S.list[k].known = ok;
            if (ok) { snprintf(r.name, sizeof r.name, "%s", S.friend_name(S.friends, r.host)); S.list[k].room = r; }      /* listed under the friend's name */
        }
    } else if (m->id == CB_JOIN_REQUESTED && m->size >= 8) {
        memcpy(&S.invited, m->data, 8);
    } else if (m->id == CB_OVERLAY && m->size >= 1) {
        g_overlay_turns++;
    }
}

void sg_net_steam_poll(void)
{
    if (!S.on) return;
    S.dispatch_run(S.pipe);
    callback_msg m;
    while (S.dispatch_next(S.pipe, &m)) { on_callback(&m); S.dispatch_free(S.pipe); }
    if (S.find_state == 0 && !S.find_call && S.find_again && now() >= S.find_again) { S.find_again = 0; ask_list(); }
    find_at_friends();
    enter_update();
    look_after_guests();
}

/* ------------------------------------------------------------------ the transport */

void sg_net_steam_addr(uint64_t id, sg_net_addr* a)
{
    memset(a, 0, sizeof *a);
    a->len = 12;
    memcpy(a->data, "STEA", 4);
    memcpy(a->data + 4, &id, 8);
}

uint64_t sg_net_steam_whose(const sg_net_addr* a)
{
    uint64_t id = 0;
    if (a->len == 12 && !memcmp(a->data, "STEA", 4)) memcpy(&id, a->data + 4, 8);
    return id;
}
uint64_t sg_net_steam_me(void) { return S.on ? S.me : 0; }

static int32_t steam_send(void* user, const sg_net_addr* to, const void* data, uint32_t len)
{
    (void)user;
    if (!S.on || to->len != 12 || memcmp(to->data, "STEA", 4)) return -1;
    uint64_t id;
    memcpy(&id, to->data + 4, 8);
    identity i = who(id);
    int32_t r = S.msg_send(S.messages, &i, data, len, 1 | 32, CHANNEL);      /* unreliable, at once, a broken session starts again. What is lost is lost, like UDP */
    if (r != 1 && r != S.send_said) { S.send_said = r; sg_log(NULL, SG_LOG_WARN, "net: Steam didn't take a datagram (result %d)", r); }
    return (int32_t)len;
}

/* "SGRW" ...: not a datagram of the game (net_session.c reads it) */
static int is_word(const message* m)
{
    if (m->size < 4 || m->size > SG_NET_STEAM_WORD || memcmp(m->data, "SGRW", 4)) return 0;
    if (may_talk(m->peer.u.steam_id) && S.words < WORDS) {
        S.word[S.words].from = m->peer.u.steam_id;
        S.word[S.words].len = (uint32_t)m->size;
        memcpy(S.word[S.words++].bytes, m->data, (size_t)m->size);
    }
    return 1;
}

void sg_net_steam_word(uint64_t to, const void* bytes, uint32_t len)
{
    identity i = who(to);
    if (S.on && len <= SG_NET_STEAM_WORD) S.msg_send(S.messages, &i, bytes, len, 1 | 32, CHANNEL);
}

uint32_t sg_net_steam_heard(uint64_t* from, uint8_t out[SG_NET_STEAM_WORD], int pump)
{
    if (!S.on) return 0;
    if (pump) {                                       /* (nobody has joined yet: there is nothing else for us) */
        message* m[8];
        int32_t n = S.msg_recv(S.messages, CHANNEL, m, 8);
        for (int32_t k = 0; k < n; k++) { is_word(m[k]); S.msg_free(m[k]); }
    }
    if (!S.words) return 0;
    uint32_t len = S.word[0].len;
    *from = S.word[0].from;
    memcpy(out, S.word[0].bytes, len);
    memmove(S.word, S.word + 1, (size_t)--S.words * sizeof *S.word);
    return len;
}

static int32_t steam_recv(void* user, sg_net_addr* from, void* buf, uint32_t cap)
{
    (void)user;
    if (!S.on) return -1;
    if (S.inbox_at >= S.inbox_count) {
        S.inbox_at = 0;
        S.inbox_count = S.msg_recv(S.messages, CHANNEL, S.inbox, INBOX);
        if (S.inbox_count <= 0) { S.inbox_count = 0; return -1; }
    }
    message* m = S.inbox[S.inbox_at++];
    int32_t n = m->size;
    if (n < 0 || (uint32_t)n > cap || is_word(m)) n = 0;         /* (nothing of ours is that long: an empty datagram is ignored) */
    memcpy(buf, m->data, (size_t)n);
    sg_net_steam_addr(m->peer.u.steam_id, from);
    S.msg_free(m);
    return n;
}

void sg_net_steam_transport(sg_net_transport* t)
{
    memset(t, 0, sizeof *t);
    t->size = sizeof *t;
    t->name = "steam";
    t->path = SG_NET_PATH_CUSTOM;
    t->send = steam_send;
    t->recv = steam_recv;
}

#else   /* no Steam here */

int  sg_net_steam_open(uint32_t app_id) { (void)app_id; return 0; }
const char* sg_net_steam_name(void) { return NULL; }
void sg_net_steam_poll(void) {}
uint32_t sg_net_steam_overlay(void) { return 0; }
void sg_net_steam_transport(sg_net_transport* t) { memset(t, 0, sizeof *t); }
void sg_net_steam_addr(uint64_t id, sg_net_addr* a) { (void)id; memset(a, 0, sizeof *a); }
uint64_t sg_net_steam_whose(const sg_net_addr* a) { (void)a; return 0; }
uint64_t sg_net_steam_me(void) { return 0; }
void sg_net_steam_host(const sg_net_steam_room* room, int hidden, int friends) { (void)room; (void)hidden; (void)friends; }
void sg_net_steam_unhost(void) {}
void sg_net_steam_find(const char* code, uint64_t content_hash) { (void)code; (void)content_hash; }
int  sg_net_steam_found(sg_net_steam_room* out) { (void)out; return -1; }
uint32_t sg_net_steam_friends(sg_net_steam_room* out, uint32_t max) { (void)out; (void)max; return 0; }
uint64_t sg_net_steam_invited(void) { return 0; }
int sg_net_steam_measured(sg_net_steam_link* out) { (void)out; return 0; }
void sg_net_steam_word(uint64_t to, const void* bytes, uint32_t len) { (void)to; (void)bytes; (void)len; }
uint32_t sg_net_steam_heard(uint64_t* from, uint8_t out[SG_NET_STEAM_WORD], int pump) { (void)from; (void)out; (void)pump; return 0; }
void sg_net_steam_enter(uint64_t lobby) { (void)lobby; }
int  sg_net_steam_entered(uint64_t* host, uint32_t* why) { *host = 0; *why = 0; return -1; }
void sg_net_steam_leave(void) {}
int  sg_net_steam_host_there(void) { return -1; }
uint64_t sg_net_steam_lobby_of(uint64_t id) { (void)id; return 0; }

#endif
