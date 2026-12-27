/* share_peer.c — src/player/share.c as a host or a guest, without an engine or a graphics card (tests/player/share.mjs).
 *   share_peer host <folder> <port> <seconds>      used.txt / key.txt in the folder say what the runtime would
 *   share_peer guest <folder> <address>            prints "JOIN" or "ALONE", then "LOADFAIL" goes back when asked for
 * PEER_LOSS=0.05 loses datagrams, PEER_DELAY=9 holds them back (ms), PEER_STOP=<bytes> ends the host after so many,
 * PEER_EVIL=<what> makes the host lie. */
/* PEER_ENGINE: another build of the program */
#include <stdlib.h>
static unsigned long long peer_engine(void) { const char* v = getenv("PEER_ENGINE"); return v ? strtoull(v, NULL, 10) : 5; }
#define SGPU_ENGINE_STAMP peer_engine()
#include "../../src/player/share.c"
#include "../../src/player/saves.c"
#include "../../src/player/signals.c"

#undef CAP
static SOCKET g_sock;
static sg_net_foreign_fn g_fn;
static double g_loss, g_delay;
static uint64_t g_stop, g_given;
static bool g_hosting;
static const char* g_dir8;
typedef struct held { double due; struct sockaddr_in to; int len; char b[1200]; struct held* next; } held;
static held *g_first, *g_last;

static char* text_of(const char* name) { static char t[1 << 16]; char p[1200]; snprintf(p, sizeof p, "%s/%s", g_dir8, name); FILE* f = fopen(p, "rb"); size_t n = f ? fread(t, 1, sizeof t - 1, f) : 0; if (f) fclose(f); t[n] = 0; return t; }

sg_result sg_net_set_foreign(sg_game* g, sg_net_foreign_fn fn, void* user) { (void)g; (void)user; g_fn = fn; return SG_OK; }
sg_result sg_net_foreign_send(sg_game* g, uint32_t ip, uint16_t port, const void* b, uint32_t len)
{
    (void)g;
    struct sockaddr_in to = { .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(ip) };
    const char* evil = getenv("PEER_EVIL");
    char spoilt[1200];
    if (evil && !strcmp(evil, "signature") && len == 236 && ((const uint8_t*)b)[4] == K_WELCOME) { memcpy(spoilt, b, len); spoilt[150] ^= 1; b = spoilt; }      /* (in the signature) */
    if (evil && !strcmp(evil, "key") && len == 236 && ((const uint8_t*)b)[4] == K_WELCOME) { memcpy(spoilt, b, len); spoilt[60] ^= 1; b = spoilt; }              /* (in the list's hash) */
    g_given += len;
    if (g_stop && g_given > g_stop) { printf("host: cut\n"); fflush(stdout); TerminateProcess(GetCurrentProcess(), 0); }
    if ((double)rand() / RAND_MAX < g_loss) return SG_OK;
    if (g_delay <= 0) { sendto(g_sock, b, (int)len, 0, (struct sockaddr*)&to, sizeof to); return SG_OK; }
    held* h = malloc(sizeof *h);
    h->due = now_s() + g_delay / 1000.0; h->to = to; h->len = (int)len; h->next = NULL; memcpy(h->b, b, len);
    if (g_last) g_last->next = h; else g_first = h;
    g_last = h;
    return SG_OK;
}
static bool g_playing;
static char g_address[64];
sg_result sg_net_get_info(sg_game* g, sg_net_info* i) { (void)g; i->role = g_hosting ? 1 : g_playing ? 2 : 0; i->state = 2; strcpy(i->address, g_hosting ? "127.0.0.1:1" : g_address); return SG_OK; }
/* the runtime's side of a change, by files in the folder: state.txt = SG_CODE_*; a guest that takes in is ready a moment later */
static int g_state = -1, g_held, g_swaps;
static double g_taken;
void sg_code_hold(sg_game* g, int32_t on) { (void)g; g_held = on; }
void sg_code_swap(sg_game* g) { (void)g; g_swaps++; g_state = 0; g_taken = 0; printf("SWAP\n"); fflush(stdout); }
void sg_code_take(sg_game* g) { (void)g; g_taken = now_s(); }
int32_t sg_code_state(sg_game* g, char* e, uint32_t cap)
{
    (void)g;
    if (e && cap) snprintf(e, cap, "Code/Sim.gs:1:1: error: made up");
    if (!g_hosting) return !g_taken ? 0 : now_s() - g_taken < 0.4 ? SG_CODE_COMPILING : getenv("PEER_BROKEN") ? SG_CODE_BROKEN : SG_CODE_READY;
    return atoi(text_of("state.txt"));
}
int32_t sg_net_turned_away(sg_game* g, char* a, uint32_t c) { (void)g; (void)a; (void)c; return 0; }
/* the game's own connection: a file both see */
sg_result sg_net_app_send(sg_game* g, int32_t to, const void* b, uint32_t n) { (void)g; (void)to; FILE* f = fopen(getenv("PEER_WORD"), "ab"); fwrite(b, 1, n, f); fclose(f); return SG_OK; }
void sg_input_key(sg_game* g, uint32_t k, int32_t down) { (void)g; printf("KEY %u %d\n", k, down); fflush(stdout); }
sg_result sg_net_player_info_get(sg_game* g, uint32_t s, sg_net_player_info* i) { (void)g; strcpy(i->name, "Ada"); i->connected = s <= (uint32_t)atoi(text_of("guests.txt")); return SG_OK; }
void sg_net_set_name(sg_game* g, const char* n) { (void)g; (void)n; }
int32_t sg_net_code_decode(const char* c, char* o, uint16_t* p) { (void)c; (void)o; (void)p; return 0; }
sg_result sg_game_initialize_component_value(sg_game* g, uint32_t e, const char* t, uint32_t n, const char* f, const char* v) { (void)g; (void)e; (void)t; (void)n; (void)f; (void)v; return SG_OK; }
int32_t sg_game_project_value(sg_game* g, const char* k, char* o, uint32_t c) { (void)g; (void)k; if (c) o[0] = 0; return 0; }
const char* sg_last_error(void) { return ""; }
int32_t sg_code_key(sg_game* g, char* out, uint32_t cap) { (void)g; char* t = text_of("key.txt"); t[strcspn(t, "\r\n")] = 0; snprintf(out, cap, "%s", t); return out[0] != 0; }
int32_t sg_cache_used(uint32_t i, char* out, uint32_t cap)
{
    char* t = text_of("used.txt");
    for (; *t; i--) { char* e = strchr(t, '\n'); if (!e) return 0; if (!i) { *e = 0; if (e > t && e[-1] == '\r') e[-1] = 0; snprintf(out, cap, "%s/%s", g_dir8, t); return 1; } t = e + 1; }
    return 0;
}
/* enough of a project.json: "name": "...", "port": 1, "folders": ["a", "b"] by the last part of the key */
int32_t sg_json_value(const char* json, const char* key, char* out, uint32_t cap)
{
    char k[64];
    const char* last = strrchr(key, '.');
    snprintf(k, sizeof k, "\"%s\":", last ? last + 1 : key);
    if (cap) out[0] = 0;
    const char* p = json ? strstr(json, k) : NULL;
    if (!p) return 0;
    p += strlen(k);
    while (*p == ' ') p++;
    size_t n = 0;
    if (*p == '[') { for (p++; *p && *p != ']'; p++) if (*p == '"') { const char* e = strchr(p + 1, '"'); n += (size_t)snprintf(out + n, cap - n, "%.*s\n", (int)(e - p - 1), p + 1); p = e; } return n > 0; }
    if (*p == '"') { const char* e = strchr(p + 1, '"'); snprintf(out, cap, "%.*s", (int)(e - p - 1), p + 1); return 1; }
    snprintf(out, cap, "%d", atoi(p));
    return 1;
}

/* the host's list after a lie: well signed all the same */
static void lie(const char* what)
{
    static bool told;
    if (told || !H.now) return;
    told = true;
    book* b = H.now;
    char line[600], zero[65];
    memset(zero, '0', 64); zero[64] = 0;
    if (!strncmp(what, "path:", 5)) {
        snprintf(line, sizeof line, "%s 5 %s\n", zero, what + 5);
        b->text = realloc(b->text, b->len + strlen(line) + 1);
        memcpy(b->text + b->len, line, strlen(line) + 1); b->len += (uint32_t)strlen(line);
    } else if (!strcmp(what, "sha")) { b->text[b->len - 80] ^= 1; for (uint32_t i = 0; i < b->n; i++) if (!strcmp(b->e[i].path, "sounds/a.wav")) { char h[65], *at; hex(b->e[i].sha, 32, h); at = strstr(b->text, h); b->text[b->len - 80] ^= 1; at[0] = at[0] == '0' ? '1' : '0'; } }
    else if (!strcmp(what, "size")) { char* at = strstr(b->text, " sounds/a.wav"); at[-1] = '9'; at[-2] = '9'; char* s = at - 1; while (s[-1] != ' ') *--s = '9'; }
    sha_of(b->text, b->len, b->id);
}

int main(int argc, char** argv)
{
    WSADATA wsa;
    const char* v;
    WSAStartup(MAKEWORD(2, 2), &wsa);
    if (argc < 4) return 2;
    g_dir8 = argv[2];
    if ((v = getenv("PEER_LOSS")) != NULL) g_loss = atof(v);
    if ((v = getenv("PEER_DELAY")) != NULL) g_delay = atof(v);
    if ((v = getenv("PEER_STOP")) != NULL) g_stop = (uint64_t)atoll(v);
    sv_open(argv[2], true);
    if (!strcmp(argv[1], "sign")) return sh_sign(argv[3]);
    if (!strcmp(argv[1], "verify")) return sh_verify(argv[3]);
    if (!strcmp(argv[1], "guest")) {
        double t = now_s();
        bool join = sh_before_load(argv[2], argv[3], getenv("PEER_WORKSHOP") != NULL, !getenv("PEER_WINDOW"));
        if (sh_ended()) { printf("ENDED after %.2f s\n", now_s() - t); return 0; }
        printf("%s after %.2f s\n", join ? "JOIN" : "ALONE", now_s() - t);
        if (getenv("PEER_LOADFAIL")) printf(sh_load_failed() ? "BACK\n" : "STAYED\n");
        else if (!getenv("PEER_CRASH")) sh_frame((sg_game*)1);
        if (argc > 4) {                                    /* and plays for so many seconds */
            double end = now_s() + atof(argv[4]);
            size_t heard = 0;
            g_playing = true;
            snprintf(g_address, sizeof g_address, "%s", argv[3]);
            while (now_s() < end) {
                uint8_t m[8];
                FILE* w = fopen(getenv("PEER_WORD"), "rb");
                if (w) { fseek(w, (long)heard, SEEK_SET); if (fread(m, 1, 8, w) == 8) { heard += 8; sh_message(0, m, 8); } fclose(w); }
                if (sh_frame((sg_game*)1)) { printf("ANEW\n"); return 0; }
                Sleep(10);
            }
            sh_close((sg_game*)1);
        }
        return 0;
    }
    g_sock = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in me = { .sin_family = AF_INET, .sin_port = htons((u_short)atoi(argv[3])), .sin_addr.s_addr = htonl(INADDR_ANY) };
    if (bind(g_sock, (struct sockaddr*)&me, sizeof me)) return 3;
    u_long on = 1;
    int big = 4 << 20;
    ioctlsocket(g_sock, FIONBIO, &on);
    setsockopt(g_sock, SOL_SOCKET, SO_SNDBUF, (const char*)&big, sizeof big); setsockopt(g_sock, SOL_SOCKET, SO_RCVBUF, (const char*)&big, sizeof big);
    g_hosting = true;
    sh_before_load(argv[2], "", true, true);
    double end = now_s() + atof(argv[4]), next = 0;
    printf("host: ready\n"); fflush(stdout);
    while (now_s() < end) {
        /* like a game: it looks once a picture, 60 times a second */
        if (now_s() < next) { Sleep(1); } else { next = now_s() + 1.0 / 60.0; }
        while (g_first && g_first->due <= now_s()) { held* h = g_first; sendto(g_sock, h->b, h->len, 0, (struct sockaddr*)&h->to, sizeof h->to); g_first = h->next; if (!g_first) g_last = NULL; free(h); }
        if (now_s() + 0.001 < next && next - now_s() < 1.0 / 60.0 - 0.0005) continue;
        { static int calm = -1; int c = atoi(text_of("calm.txt")); if (c != calm) { calm = c; sg_event e = { .type = 1113, .a = (uint32_t)c }; sh_event(&e); } }
        if (sh_frame((sg_game*)1)) { printf("ANEW\n"); fflush(stdout); return 0; }
        if ((v = getenv("PEER_EVIL")) != NULL) lie(v);
        struct sockaddr_in from;
        int fl = sizeof from, n;
        char b[2048];
        while ((n = recvfrom(g_sock, b, sizeof b, 0, (struct sockaddr*)&from, &fl)) > 0) { if ((double)rand() / RAND_MAX >= g_loss) g_fn(NULL, ntohl(from.sin_addr.s_addr), ntohs(from.sin_port), b, (uint32_t)n); fl = sizeof from; }
    }
    sh_close((sg_game*)1);
    return 0;
}
