/*
 * net_steam.c — see net_steam.h. Written against Valve's flat C interface (steam_api_flat.h), looked up by name in
 * steam_api64.dll, so neither the SDK nor the dll is needed to build the runtime. Callbacks are taken by hand
 * (SteamAPI_ManualDispatch_*). Layouts below are Valve's for 64-bit Windows.
 */
#include "net/net_steam.h"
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
#define RELAY_AND_P2P 0x7fffffff                      /* k_nSteamNetworkingConfig_P2P_Transport_ICE_Enable_All */

enum { CB_JOIN_REQUESTED = 333, CB_LOBBY_DATA = 505, CB_LOBBY_LIST = 510, CB_LOBBY_CREATED = 513, CB_CALL_DONE = 703, CB_SESSION_REQUEST = 1251 };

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
typedef struct call_done { uint64_t call; int32_t id; uint32_t size; } call_done;

typedef char size_identity[sizeof(identity) == 136 ? 1 : -1];
typedef char size_friend_game[sizeof(friend_game) == 24 ? 1 : -1];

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
    X(void, msg_free, "SteamAPI_SteamNetworkingMessage_t_Release", (message* m)) \
    X(void, relay_init, "SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess", (void* self)) \
    X(bool, config_int, "SteamAPI_ISteamNetworkingUtils_SetGlobalConfigValueInt32", (void* self, int32_t key, int32_t value))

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
    /* joining, friends, invitations */
    uint64_t  expect, invite_lobby, invited;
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
    S.relay_init(S.utils);
    sg_log(NULL, SG_LOG_INFO, "net: Steam is on (app %u)", app_id);
    return 1;
}

const char* sg_net_steam_name(void)
{
    const char* n = S.on ? S.my_name(S.friends) : NULL;
    return n && n[0] ? n : NULL;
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
    S.told_room = *r;
    S.tell_after = now() + 1000;
}

static int read_room(uint64_t lobby, sg_net_steam_room* r)
{
    memset(r, 0, sizeof *r);
#define GET(key) S.lobby_get(S.lobbies, lobby, key)
    r->host = strtoull(GET("agpu_host"), NULL, 10);
    if (!r->host) return 0;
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

void sg_net_steam_host(const sg_net_steam_room* room, int hidden)
{
    if (!S.on) return;
    S.hosting = 1;
    S.room = *room;
    S.room.host = S.me;
    if (!S.lobby && !S.create_call && now() >= S.create_after)
        S.create_call = S.lobby_create(S.lobbies, hidden ? 3 : 2, room->max_players ? (int32_t)room->max_players : 4);   /* invisible / public */
    if (S.lobby && now() >= S.tell_after && memcmp(&S.room, &S.told_room, sizeof S.room)) tell();
}

void sg_net_steam_unhost(void)
{
    if (S.on && S.lobby) S.lobby_leave(S.lobbies, S.lobby);
    S.lobby = 0;
    S.hosting = 0;                                    /* (a lobby still being made is left as soon as it is there) */
    S.create_after = 0;
    memset(&S.told_room, 0, sizeof S.told_room);
}

static void ask_list(void)
{
    S.list_match(S.lobbies, "agpu_code", S.code, 0);  /* equal */
    S.list_far(S.lobbies, 3);                         /* worldwide */
    S.list_max(S.lobbies, 8);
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

static void listed(uint32_t n, int failed)
{
    S.find_call = 0;
    int have = 0;
    for (uint32_t i = 0; !failed && i < n && i < 8; i++) {
        sg_net_steam_room r;
        if (!read_room(S.list_at(S.lobbies, (int32_t)i), &r) || r.host == S.me || strcmp(r.code, S.code)) continue;
        if (!have || r.content_hash == S.hash) { S.found = r; have = 1; }
        if (r.content_hash == S.hash) break;
    }
    if (have) S.find_state = 1;
    else if (now() >= S.find_until) S.find_state = -1;
    else S.find_again = now() + 1000;
}

void sg_net_steam_expect(uint64_t host)
{
    if (S.on && S.expect && S.expect != host) { identity i = who(S.expect); S.msg_close(S.messages, &i); }
    S.expect = host;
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

uint64_t sg_net_steam_invited(void)
{
    uint64_t h = S.invited;
    S.invited = 0;
    return h;
}

/* ------------------------------------------------------------------ callbacks */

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
        }
    } else if (m->id == CB_SESSION_REQUEST && m->size >= (int32_t)sizeof(identity)) {
        identity i;
        memcpy(&i, m->data, sizeof i);
        if (S.hosting || i.u.steam_id == S.expect) S.msg_accept(S.messages, &i);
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
        if (d.lobby == S.invite_lobby) { S.invite_lobby = 0; if (ok) S.invited = r.host; }
    } else if (m->id == CB_JOIN_REQUESTED && m->size >= 8) {
        memcpy(&S.invite_lobby, m->data, 8);
        S.lobby_ask(S.lobbies, S.invite_lobby);
    }
}

void sg_net_steam_poll(void)
{
    if (!S.on) return;
    S.dispatch_run(S.pipe);
    callback_msg m;
    while (S.dispatch_next(S.pipe, &m)) { on_callback(&m); S.dispatch_free(S.pipe); }
    if (S.find_state == 0 && !S.find_call && S.find_again && now() >= S.find_again) { S.find_again = 0; ask_list(); }
}

/* ------------------------------------------------------------------ the transport */

void sg_net_steam_addr(uint64_t id, sg_net_addr* a)
{
    memset(a, 0, sizeof *a);
    a->len = 12;
    memcpy(a->data, "STEA", 4);
    memcpy(a->data + 4, &id, 8);
}

static int32_t steam_send(void* user, const sg_net_addr* to, const void* data, uint32_t len)
{
    (void)user;
    if (!S.on || to->len != 12 || memcmp(to->data, "STEA", 4)) return -1;
    uint64_t id;
    memcpy(&id, to->data + 4, 8);
    identity i = who(id);
    S.msg_send(S.messages, &i, data, len, 1 | 32, CHANNEL);      /* unreliable, at once, a broken session starts again. What is lost is lost, like UDP */
    return (int32_t)len;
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
    if (n < 0 || (uint32_t)n > cap) n = 0;                       /* (nothing of ours is that long: an empty datagram is ignored) */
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
void sg_net_steam_transport(sg_net_transport* t) { memset(t, 0, sizeof *t); }
void sg_net_steam_addr(uint64_t id, sg_net_addr* a) { (void)id; memset(a, 0, sizeof *a); }
void sg_net_steam_host(const sg_net_steam_room* room, int hidden) { (void)room; (void)hidden; }
void sg_net_steam_unhost(void) {}
void sg_net_steam_find(const char* code, uint64_t content_hash) { (void)code; (void)content_hash; }
int  sg_net_steam_found(sg_net_steam_room* out) { (void)out; return -1; }
void sg_net_steam_expect(uint64_t host) { (void)host; }
uint32_t sg_net_steam_friends(sg_net_steam_room* out, uint32_t max) { (void)out; (void)max; return 0; }
uint64_t sg_net_steam_invited(void) { return 0; }

#endif
