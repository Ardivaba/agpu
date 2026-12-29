/*
 * steam_fake.c — a stand-in for steam_api64.dll for tests/net/steam-test.mjs: the calls net_steam.c makes, between
 * processes of one machine. An "account" is FAKE_STEAM_ID, lobbies are files in FAKE_STEAM_DIR, messages go over UDP
 * on 127.0.0.1 (port 42000 + id % 1000). As with the real one, results come as callbacks, and a stranger's message is
 * held back until the session is accepted. FAKE_STEAM_ID=0: Steam isn't running. Who is in a lobby is a file each, and they
 * stay in it for good when their program ends without a word (the real one notices after a while).
 *   FAKE_STEAM_APP=N          the app id it knows (809710)
 *   FAKE_STEAM_LOSS=0.05      so many of the datagrams this account sends get lost
 *   FAKE_STEAM_DELAY=60       they arrive so many ms later, and up to a third of that later still
 *   FAKE_STEAM_BREAK=A:B      from A to B ms after the start nothing gets through, and the sessions fail
 *   FAKE_STEAM_KICK=A         A ms after the start Steam loses the lobby this account is in (its connection to Steam broke)
 *   FAKE_STEAM_ENTER=N        entering a lobby is answered with N (4: full); 0: "yes", without being in it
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
typedef struct { int id, size; uint8_t data[700]; } cb;

static uint64_t me, calls = 100, my_lobby, in_lobby, results[8];
static int result_count;
static struct { uint64_t call; int id, size; uint8_t data[32]; } answers[16]; static int answers_at;
static struct { double loss; int delay, from, to, kick, enter; } bad;
static struct { ULONGLONG at; int n; struct sockaddr_in to; char b[4096]; } *late; static int late_n;       /* on their way */
static ULONGLONG began; static uint32_t dice = 1;
static uint64_t known[16]; static int known_n;       /* who was in the lobby when we looked last */
static cb queue[64], current; static int qn;
static uint64_t accepted[16]; static int an;
static SOCKET sock; static char dir[400]; static char filter_key[64], filter_value[64];
static message* held[64]; static int hn;
static uint64_t created;
#define LATE 1024
static int ms(void) { return (int)(GetTickCount64() - began); }
static uint32_t rnd(void) { dice ^= dice << 13; dice ^= dice >> 17; dice ^= dice << 5; return dice; }
static int number(const char* name, int other) { const char* e = getenv(name); return e && *e ? atoi(e) : other; }
static int broken(void) { return bad.to && ms() >= bad.from && ms() < bad.to; }

static void post(int id, const void* d, int n) { if (qn < 64) { queue[qn].id = id; queue[qn].size = n; memcpy(queue[qn].data, d, (size_t)n); qn++; } }
static uint64_t done(int id, const void* out, int size)
{
    int k = answers_at++ & 15; answers[k].call = ++calls; answers[k].id = id; answers[k].size = size; memcpy(answers[k].data, out, (size_t)size);
    struct { uint64_t c; int32_t id; uint32_t n; } d = { calls, id, (uint32_t)size }; post(703, &d, 16); return calls;
}
static void path_of(uint64_t lobby, const char* key, char* out) { snprintf(out, 500, "%s\\%llu.%s", dir, (unsigned long long)lobby, key); }
static int there(uint64_t lobby, uint64_t* out, int max)       /* who is in it, the one who made it first */
{
    char p[500]; WIN32_FIND_DATAA f; int n = 0; path_of(lobby, "in-*", p); HANDLE h = FindFirstFileA(p, &f); if (h == INVALID_HANDLE_VALUE) return 0;
    do { const char* a = strstr(f.cFileName, ".in-"); if (a && n < max) out[n++] = strtoull(a + 4, NULL, 10); } while (FindNextFileA(h, &f)); FindClose(h); return n;
}
static void stand(uint64_t lobby, int in) { char k[40], p[500]; snprintf(k, sizeof k, "in-%llu", (unsigned long long)me); path_of(lobby, k, p); if (in) { FILE* f = fopen(p, "wb"); if (f) fclose(f); } else DeleteFileA(p); }
static int ok(uint64_t id) { for (int i = 0; i < an; i++) if (accepted[i] == id) return 1; return 0; }

API int32_t SteamAPI_InitFlat(char* err)
{
    const char* a = getenv("FAKE_STEAM_ID"); me = a ? strtoull(a, NULL, 10) : 0;
    char app[16] = ""; GetEnvironmentVariableA("SteamAppId", app, 16);
    const char* mine = getenv("FAKE_STEAM_APP");
    if (!me || strcmp(app, mine ? mine : "809710")) { strcpy(err, "fake: not running"); return 2; }
    snprintf(dir, sizeof dir, "%s", getenv("FAKE_STEAM_DIR"));
    began = GetTickCount64(); dice = (uint32_t)(me * 2654435761u) | 1u; late = calloc(LATE, sizeof *late);
    bad.loss = getenv("FAKE_STEAM_LOSS") ? atof(getenv("FAKE_STEAM_LOSS")) : 0; bad.delay = number("FAKE_STEAM_DELAY", 0); bad.kick = number("FAKE_STEAM_KICK", 0); bad.enter = number("FAKE_STEAM_ENTER", 1);
    if (getenv("FAKE_STEAM_BREAK")) sscanf(getenv("FAKE_STEAM_BREAK"), "%d:%d", &bad.from, &bad.to);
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
API bool SteamAPI_ISteamNetworkingUtils_SetGlobalConfigValueInt32(void* s, int32_t k, int32_t v) { (void)s; return (k == 104 && v == 0x7fffffff) || ((k == 9 || k == 10 || k == 11) && v > 262144); }
API uint64_t SteamAPI_ISteamUser_GetSteamID(void* s) { (void)s; return me; }

static void went_wrong(void)
{
    static int broke; static ULONGLONG looked;
    if (broken() && !broke) {                          /* every session fails, once: SteamNetConnectionInfo_t */
        broke = 1;
        for (int i = 0; i < an; i++) { uint8_t c[696] = { 0 }; int32_t v[2] = { 16, 8 }, why[2] = { 5, 5003 }; memcpy(c, v, 8); memcpy(c + 8, &accepted[i], 8); memcpy(c + 176, why, 8); strcpy((char*)c + 184, "fake: timed out"); post(1252, c, 696); }
        an = 0;
    }
    uint64_t l = my_lobby ? my_lobby : in_lobby;
    if (bad.kick && ms() >= bad.kick && l) {
        struct { uint64_t l, by; uint8_t lost; } k = { l, 0, 1 }; bad.kick = 0; stand(l, 0);
        if (my_lobby) { char p[500]; path_of(l, "open", p); DeleteFileA(p); path_of(l, "agpu_code", p); DeleteFileA(p); path_of(l, "agpu_host", p); DeleteFileA(p); }
        my_lobby = in_lobby = 0; known_n = 0; post(512, &k, sizeof k); return;
    }
    if (l && GetTickCount64() - looked > 150) {        /* who came, who left */
        looked = GetTickCount64(); uint64_t is[16]; int n = there(l, is, 16);
        struct { uint64_t l, who, by; uint32_t change; uint32_t pad; } c = { l, 0, 0, 0, 0 };
        for (int i = 0; i < n; i++) { int k = 0; while (k < known_n && known[k] != is[i]) k++; if (k == known_n && is[i] != me) { c.who = c.by = is[i]; c.change = 1; post(506, &c, 32); } }
        for (int k = 0; k < known_n; k++) { int i = 0; while (i < n && is[i] != known[k]) i++; if (i == n) { c.who = c.by = known[k]; c.change = 2; post(506, &c, 32); } }
        memcpy(known, is, sizeof is); known_n = n;
    }
}
static void put(const struct sockaddr_in* to, const char* b, int n)
{
    if (broken() || (rnd() % 10000) < (uint32_t)(bad.loss * 10000)) return;
    if (!bad.delay) { sendto(sock, b, n, 0, (const struct sockaddr*)to, sizeof *to); return; }
    if (late_n == LATE) return;
    late[late_n].at = GetTickCount64() + (ULONGLONG)bad.delay + rnd() % (uint32_t)(bad.delay / 3 + 1); late[late_n].n = n; late[late_n].to = *to; memcpy(late[late_n].b, b, (size_t)n); late_n++;
}
static void deliver(void)
{
    int k = 0;
    for (int i = 0; i < late_n; i++) if (late[i].at <= GetTickCount64()) sendto(sock, late[i].b, late[i].n, 0, (struct sockaddr*)&late[i].to, sizeof late[i].to); else { if (k != i) late[k] = late[i]; k++; }
    late_n = k;
}
static void pump(void)
{
    deliver();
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
API void SteamAPI_ManualDispatch_RunFrame(int32_t p)
{
    /* FAKE_STEAM_WINDOW: so many frames after the start Steam's own window opens, 60 later it closes */
    static int frames;
    int at = number("FAKE_STEAM_WINDOW", 0);
    (void)p; pump(); went_wrong(); frames++;
    if (at && (frames == at || frames == at + 60)) { uint8_t d[12] = { frames == at }; post(331, d, sizeof d); }
}
API bool SteamAPI_ManualDispatch_GetNextCallback(int32_t p, cbmsg* m)
{
    (void)p; if (!qn) return false;
    current = queue[0]; memmove(queue, queue + 1, sizeof(cb) * (size_t)--qn);
    m->user = 1; m->id = current.id; m->data = current.data; m->size = current.size; return true;
}
API void SteamAPI_ManualDispatch_FreeLastCallback(int32_t p) { (void)p; }
API bool SteamAPI_ManualDispatch_GetAPICallResult(int32_t p, uint64_t call, void* out, int32_t size, int32_t id, bool* failed)
{
    (void)p; *failed = false;
    for (int k = 0; k < 16; k++) if (answers[k].call == call && answers[k].id == id && answers[k].size == size) { memcpy(out, answers[k].data, (size_t)size); answers[k].call = 0; return true; }
    return false;
}

/* lobbies */
API bool SteamAPI_ISteamMatchmaking_SetLobbyData(void* s, uint64_t l, const char* k, const char* v) { (void)s; char p[500]; path_of(l, k, p); FILE* f = fopen(p, "wb"); if (!f) return false; fputs(v, f); fclose(f); return true; }
API const char* SteamAPI_ISteamMatchmaking_GetLobbyData(void* s, uint64_t l, const char* k)
{
    (void)s; static char v[4][128]; static int at; char p[500]; path_of(l, k, p); char* o = v[at = (at + 1) & 3]; o[0] = 0;
    FILE* f = fopen(p, "rb"); if (f) { size_t n = fread(o, 1, 127, f); o[n] = 0; fclose(f); } return o;
}
API uint64_t SteamAPI_ISteamMatchmaking_CreateLobby(void* s, int32_t type, int32_t max) { (void)type; (void)max; created = my_lobby = 9000 + me % 1000 + 1000 * (GetTickCount64() % 1000000 + 1); SteamAPI_ISteamMatchmaking_SetLobbyData(s, created, "open", "1"); stand(created, 1);
    struct { int32_t r; uint64_t l; } c = { 1, created }; return done(513, &c, sizeof c); }
API void SteamAPI_ISteamMatchmaking_LeaveLobby(void* s, uint64_t l)
{
    (void)s; stand(l, 0); known_n = 0; if (l == in_lobby) in_lobby = 0; if (l != my_lobby) return;
    my_lobby = 0; char p[500]; path_of(l, "open", p); DeleteFileA(p); path_of(l, "agpu_code", p); DeleteFileA(p);
}
API uint64_t SteamAPI_ISteamMatchmaking_JoinLobby(void* s, uint64_t l)
{
    struct { uint64_t l; uint32_t may; uint8_t locked; uint32_t r; } e = { l, 0, 0, 1 }; uint64_t is[16]; int open = SteamAPI_ISteamMatchmaking_GetLobbyData(s, l, "open")[0] != 0;
    int most = atoi(SteamAPI_ISteamMatchmaking_GetLobbyData(s, l, "agpu_max"));
    e.r = !open ? 2u : bad.enter > 1 ? (uint32_t)bad.enter : there(l, is, 16) >= (most ? most : 4) ? 4u : 1u;
    if (e.r == 1) { in_lobby = l; if (bad.enter) stand(l, 1); }
    return done(504, &e, sizeof e);
}
API int32_t SteamAPI_ISteamMatchmaking_GetNumLobbyMembers(void* s, uint64_t l) { (void)s; uint64_t is[16]; return l == my_lobby || l == in_lobby ? there(l, is, 16) : 0; }
API uint64_t SteamAPI_ISteamMatchmaking_GetLobbyMemberByIndex(void* s, uint64_t l, int32_t i) { (void)s; uint64_t is[16]; int n = there(l, is, 16); return i < n ? is[i] : 0; }
API bool SteamAPI_ISteamMatchmaking_SetLobbyJoinable(void* s, uint64_t l, bool open) { (void)s; (void)open; return l == my_lobby; }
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
    uint32_t found = (uint32_t)result_count; return done(510, &found, 4);
}
API uint64_t SteamAPI_ISteamMatchmaking_GetLobbyByIndex(void* s, int32_t i) { (void)s; return i < result_count ? results[i] : 0; }

/* friends: everybody else who has a lobby open */
API int32_t SteamAPI_ISteamFriends_GetFriendCount(void* s, int32_t f) { (void)s; (void)f; uint64_t l[8]; int n = open_lobbies(l, 8), k = 0; for (int i = 0; i < n; i++) k += l[i] != my_lobby; return k; }
API uint64_t SteamAPI_ISteamFriends_GetFriendByIndex(void* s, int32_t at, int32_t f) { (void)f; uint64_t l[8]; int n = open_lobbies(l, 8); for (int i = 0; i < n; i++) if (l[i] != my_lobby && at-- == 0) return strtoull(SteamAPI_ISteamMatchmaking_GetLobbyData(s, l[i], "agpu_host"), NULL, 10); return 0; }
API const char* SteamAPI_ISteamFriends_GetPersonaName(void* s) { (void)s; return "Fake Ada"; }
API const char* SteamAPI_ISteamFriends_GetFriendPersonaName(void* s, uint64_t w) { (void)s; (void)w; return "a friend"; }
API bool SteamAPI_ISteamFriends_GetFriendGamePlayed(void* s, uint64_t w, void* out) { (void)s; struct { uint64_t g; uint32_t ip; uint16_t a, b; uint64_t l; } g = { 809710, 0, 0, 0, 0 };
    uint64_t l[8]; int n = open_lobbies(l, 8); for (int i = 0; i < n; i++) if (strtoull(SteamAPI_ISteamMatchmaking_GetLobbyData(s, l[i], "agpu_host"), NULL, 10) == w) g.l = l[i];
    memcpy(out, &g, sizeof g); return w != 0; }

/* messages */
API bool SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(void* s, const ident* w) { (void)s; if (!ok(w->u.id) && an < 16) accepted[an++] = w->u.id; return true; }
API bool SteamAPI_ISteamNetworkingMessages_CloseSessionWithUser(void* s, const ident* w) { (void)s; for (int i = 0; i < an; i++) if (accepted[i] == w->u.id) accepted[i] = accepted[--an]; return true; }
API int32_t SteamAPI_ISteamNetworkingMessages_SendMessageToUser(void* s, const ident* to, const void* d, uint32_t n, int32_t flags, int32_t ch)
{
    (void)flags; (void)ch; if (to->type != 16 || to->size != 8 || n > 4000) return 8;
    SteamAPI_ISteamNetworkingMessages_AcceptSessionWithUser(s, to);
    char b[4096]; memcpy(b, &me, 8); memcpy(b + 8, d, n);
    struct sockaddr_in a = { 0 }; a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); a.sin_port = htons((u_short)(42000 + to->u.id % 1000));
    put(&a, b, (int)n + 8); return 1;
}
API int32_t SteamAPI_ISteamNetworkingMessages_ReceiveMessagesOnChannel(void* s, int32_t ch, message** out, int32_t max)
{
    (void)s; (void)ch; pump(); int n = 0, k = 0;
    for (int i = 0; i < hn; i++) if (n < max && ok(held[i]->peer.u.id)) out[n++] = held[i]; else held[k++] = held[i];
    hn = k; return n;
}
API int32_t SteamAPI_ISteamNetworkingMessages_GetSessionConnectionInfo(void* s, const ident* w, void* info, void* status)
{
    (void)s; if (!ok(w->u.id)) return 0;
    if (info) memset(info, 0, 696);
    if (status) { memset(status, 0, 120); ((int32_t*)status)[0] = 3; ((int32_t*)status)[1] = 2 * bad.delay; } return 3;
}
API void SteamAPI_SteamNetworkingMessage_t_Release(message* m) { free(m->data); free(m); }
