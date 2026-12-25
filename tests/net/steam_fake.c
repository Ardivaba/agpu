/*
 * steam_fake.c — a stand-in for steam_api64.dll for tests/net/steam-test.mjs: the calls net_steam.c makes, between
 * processes of one machine. An "account" is FAKE_STEAM_ID, lobbies are files in FAKE_STEAM_DIR, messages go over UDP
 * on 127.0.0.1 (port 42000 + id % 1000). As with the real one, results come as callbacks, and a stranger's message is
 * held back until the session is accepted. FAKE_STEAM_ID=0: Steam isn't running.
 */
#define _CRT_SECURE_NO_WARNINGS
#include <winsock2.h>
#include <windows.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define API __declspec(dllexport)

typedef struct { int32_t type, size; union { uint64_t id; uint8_t b[128]; } u; } ident;
typedef struct { void* data; int32_t size; uint32_t conn; ident peer; } message;
typedef struct { int32_t user, id; uint8_t* data; int32_t size; } cbmsg;
typedef struct { int id, size; uint8_t data[160]; } cb;

static uint64_t me, calls = 100, my_lobby, results[8];
static int result_id, result_count, result_ready;
static cb queue[64], current; static int qn;
static uint64_t accepted[16]; static int an;
static SOCKET sock; static char dir[400]; static char filter_key[64], filter_value[64];
static message* held[64]; static int hn;
static uint64_t created;

static void post(int id, const void* d, int n) { if (qn < 64) { queue[qn].id = id; queue[qn].size = n; memcpy(queue[qn].data, d, (size_t)n); qn++; } }
static void done(uint64_t call, int id) { struct { uint64_t c; int32_t id; uint32_t n; } d = { call, id, 16 }; result_id = id; result_ready = 1; post(703, &d, 16); }
static void path_of(uint64_t lobby, const char* key, char* out) { snprintf(out, 500, "%s\\%llu.%s", dir, (unsigned long long)lobby, key); }
static int ok(uint64_t id) { for (int i = 0; i < an; i++) if (accepted[i] == id) return 1; return 0; }

API int32_t SteamAPI_InitFlat(char* err)
{
    const char* a = getenv("FAKE_STEAM_ID"); me = a ? strtoull(a, NULL, 10) : 0;
    char app[16] = ""; GetEnvironmentVariableA("SteamAppId", app, 16);
    if (!me || strcmp(app, "480")) { strcpy(err, "fake: not running"); return 2; }
    snprintf(dir, sizeof dir, "%s", getenv("FAKE_STEAM_DIR"));
    WSADATA w; WSAStartup(0x202, &w); sock = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in s = { 0 }; s.sin_family = AF_INET; s.sin_addr.s_addr = htonl(INADDR_LOOPBACK); s.sin_port = htons((u_short)(42000 + me % 1000));
    if (bind(sock, (struct sockaddr*)&s, sizeof s)) { strcpy(err, "fake: this account is in use"); return 1; }
    u_long nb = 1; ioctlsocket(sock, FIONBIO, &nb); return 0;
}
API void SteamAPI_ManualDispatch_Init(void) {}
API int32_t SteamAPI_GetHSteamPipe(void) { return 1; }
static int pseudo; 
API void* SteamAPI_SteamUser_v023(void) { return &pseudo; }
API void* SteamAPI_SteamFriends_v018(void) { return &pseudo; }
API void* SteamAPI_SteamMatchmaking_v009(void) { return &pseudo; }
API void* SteamAPI_SteamNetworkingMessages_SteamAPI_v002(void) { return &pseudo; }
API void* SteamAPI_SteamNetworkingUtils_SteamAPI_v004(void) { return &pseudo; }
API void SteamAPI_ISteamNetworkingUtils_InitRelayNetworkAccess(void* s) { (void)s; }
API bool SteamAPI_ISteamNetworkingUtils_SetGlobalConfigValueInt32(void* s, int32_t k, int32_t v) { (void)s; return k == 104 && v == 0x7fffffff; }
API uint64_t SteamAPI_ISteamUser_GetSteamID(void* s) { (void)s; return me; }

static void pump(void)
{
    char buf[4096]; struct sockaddr_in f; int fl = sizeof f, n;
    while ((n = recvfrom(sock, buf, sizeof buf, 0, (struct sockaddr*)&f, &fl)) >= 8) {
        uint64_t from; memcpy(&from, buf, 8);
        message* m = calloc(1, sizeof *m); m->size = n - 8; m->data = malloc((size_t)n); memcpy(m->data, buf + 8, (size_t)(n - 8));
        m->peer.type = 16; m->peer.size = 8; m->peer.u.id = from;
        if (!ok(from)) post(1251, &m->peer, sizeof(ident));
        if (hn < 64) held[hn++] = m; else { free(m->data); free(m); }
        fl = sizeof f;
    }
}
API void SteamAPI_ManualDispatch_RunFrame(int32_t p) { (void)p; pump(); }
API bool SteamAPI_ManualDispatch_GetNextCallback(int32_t p, cbmsg* m)
{
    (void)p; if (!qn) return false;
    current = queue[0]; memmove(queue, queue + 1, sizeof(cb) * (size_t)--qn);
    m->user = 1; m->id = current.id; m->data = current.data; m->size = current.size; return true;
}
API void SteamAPI_ManualDispatch_FreeLastCallback(int32_t p) { (void)p; }
API bool SteamAPI_ManualDispatch_GetAPICallResult(int32_t p, uint64_t call, void* out, int32_t size, int32_t id, bool* failed)
{
    (void)p; (void)call; *failed = false; if (!result_ready || id != result_id) return false; result_ready = 0;
    if (id == 513) { struct { int32_t r; uint64_t l; } c = { 1, created }; if (size != sizeof c) return false; memcpy(out, &c, sizeof c); }
    else { uint32_t n = (uint32_t)result_count; memcpy(out, &n, 4); }
    return true;
}

/* lobbies */
API bool SteamAPI_ISteamMatchmaking_SetLobbyData(void* s, uint64_t l, const char* k, const char* v) { (void)s; char p[500]; path_of(l, k, p); FILE* f = fopen(p, "wb"); if (!f) return false; fputs(v, f); fclose(f); return true; }
API const char* SteamAPI_ISteamMatchmaking_GetLobbyData(void* s, uint64_t l, const char* k)
{
    (void)s; static char v[4][128]; static int at; char p[500]; path_of(l, k, p); char* o = v[at = (at + 1) & 3]; o[0] = 0;
    FILE* f = fopen(p, "rb"); if (f) { size_t n = fread(o, 1, 127, f); o[n] = 0; fclose(f); } return o;
}
API uint64_t SteamAPI_ISteamMatchmaking_CreateLobby(void* s, int32_t type, int32_t max) { (void)type; (void)max; created = my_lobby = 9000 + me % 1000; SteamAPI_ISteamMatchmaking_SetLobbyData(s, created, "open", "1"); done(++calls, 513); return calls; }
API void SteamAPI_ISteamMatchmaking_LeaveLobby(void* s, uint64_t l) { (void)s; char p[500]; path_of(l, "open", p); DeleteFileA(p); path_of(l, "agpu_code", p); DeleteFileA(p); }
API bool SteamAPI_ISteamMatchmaking_RequestLobbyData(void* s, uint64_t l) { uint8_t d[24] = { 0 }; memcpy(d, &l, 8); memcpy(d + 8, &l, 8); d[16] = SteamAPI_ISteamMatchmaking_GetLobbyData(s, l, "open")[0] != 0; post(505, d, 24); return true; }
API void SteamAPI_ISteamMatchmaking_AddRequestLobbyListStringFilter(void* s, const char* k, const char* v, int32_t c) { (void)s; (void)c; strcpy(filter_key, k); strcpy(filter_value, v); }
API void SteamAPI_ISteamMatchmaking_AddRequestLobbyListDistanceFilter(void* s, int32_t d) { (void)s; (void)d; }
API void SteamAPI_ISteamMatchmaking_AddRequestLobbyListResultCountFilter(void* s, int32_t n) { (void)s; (void)n; }
static int open_lobbies(uint64_t* out, int max)
{
    char p[500]; snprintf(p, sizeof p, "%s\\*.open", dir); WIN32_FIND_DATAA f; int n = 0; HANDLE h = FindFirstFileA(p, &f);
    if (h == INVALID_HANDLE_VALUE) return 0;
    do { if (n < max) out[n++] = strtoull(f.cFileName, NULL, 10); } while (FindNextFileA(h, &f)); FindClose(h); return n;
}
API uint64_t SteamAPI_ISteamMatchmaking_RequestLobbyList(void* s)
{
    uint64_t all[8]; int n = open_lobbies(all, 8); result_count = 0;
    for (int i = 0; i < n; i++) if (!strcmp(SteamAPI_ISteamMatchmaking_GetLobbyData(s, all[i], filter_key), filter_value)) results[result_count++] = all[i];
    done(++calls, 510); return calls;
}
API uint64_t SteamAPI_ISteamMatchmaking_GetLobbyByIndex(void* s, int32_t i) { (void)s; return i < result_count ? results[i] : 0; }

/* friends: everybody else who has a lobby open */
API int32_t SteamAPI_ISteamFriends_GetFriendCount(void* s, int32_t f) { (void)s; (void)f; uint64_t l[8]; int n = open_lobbies(l, 8), k = 0; for (int i = 0; i < n; i++) k += l[i] != my_lobby; return k; }
API uint64_t SteamAPI_ISteamFriends_GetFriendByIndex(void* s, int32_t at, int32_t f) { (void)f; uint64_t l[8]; int n = open_lobbies(l, 8); for (int i = 0; i < n; i++) if (l[i] != my_lobby && at-- == 0) return strtoull(SteamAPI_ISteamMatchmaking_GetLobbyData(s, l[i], "agpu_host"), NULL, 10); return 0; }
API const char* SteamAPI_ISteamFriends_GetPersonaName(void* s) { (void)s; return "Fake Ada"; }
API const char* SteamAPI_ISteamFriends_GetFriendPersonaName(void* s, uint64_t w) { (void)s; (void)w; return "a friend"; }
API bool SteamAPI_ISteamFriends_GetFriendGamePlayed(void* s, uint64_t w, void* out) { (void)s; struct { uint64_t g; uint32_t ip; uint16_t a, b; uint64_t l; } g = { 480, 0, 0, 0, 9000 + w % 1000 }; memcpy(out, &g, sizeof g); return w != 0; }

/* messages */
API bool SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(void* s, const ident* w) { (void)s; if (!ok(w->u.id) && an < 16) accepted[an++] = w->u.id; return true; }
API bool SteamAPI_ISteamNetworkingMessages_CloseSessionWithUser(void* s, const ident* w) { (void)s; for (int i = 0; i < an; i++) if (accepted[i] == w->u.id) accepted[i] = accepted[--an]; return true; }
API int32_t SteamAPI_ISteamNetworkingMessages_SendMessageToUser(void* s, const ident* to, const void* d, uint32_t n, int32_t flags, int32_t ch)
{
    (void)flags; (void)ch; if (to->type != 16 || to->size != 8 || n > 4000) return 8;
    SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(s, to);
    char b[4096]; memcpy(b, &me, 8); memcpy(b + 8, d, n);
    struct sockaddr_in a = { 0 }; a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); a.sin_port = htons((u_short)(42000 + to->u.id % 1000));
    sendto(sock, b, (int)n + 8, 0, (struct sockaddr*)&a, sizeof a); return 1;
}
API int32_t SteamAPI_ISteamNetworkingMessages_ReceiveMessagesOnChannel(void* s, int32_t ch, message** out, int32_t max)
{
    (void)s; (void)ch; pump(); int n = 0, k = 0;
    for (int i = 0; i < hn; i++) if (n < max && ok(held[i]->peer.u.id)) out[n++] = held[i]; else held[k++] = held[i];
    hn = k; return n;
}
API void SteamAPI_SteamNetworkingMessage_t_Release(message* m) { free(m->data); free(m); }
