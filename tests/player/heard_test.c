/* The page of what was just heard (src/player/heard.c), for several players, without a game: each "machine" has the file's own state (H), and what they send each other goes through a queue here,
   so that every order in which things can arrive is tried: a list before or after the page opens, a second time in the same game, two, three and four players. Run: node tests/player/run.mjs */
#include "../../src/player/heard.c"
#include "../../src/player/find.c"
#include "../../third_party/cjson/cJSON.c"

enum { MOST = 4 };
static struct { char state[sizeof H]; int role; sg_sound_told told[40]; uint32_t many; } M[MOST];
static struct { int from, to; uint32_t len; uint8_t* m; } Q[256];
static int now_at, players, queued, wrong, right;
static double clock_;
#define CHECK(ok, ...) do { if (ok) right++; else { wrong++; printf("WRONG: " __VA_ARGS__); printf("\n"); } } while (0)

/* ---- what the engine and the rest of the player say */
sg_result sg_net_get_info(sg_game* g, sg_net_info* i) { (void)g; i->role = M[now_at].role; i->local_slot = (uint32_t)now_at; i->player_count = (uint32_t)players; return SG_OK; }
sg_result sg_net_player_info_get(sg_game* g, uint32_t slot, sg_net_player_info* p) { (void)g; p->connected = slot < (uint32_t)players; snprintf(p->name, sizeof p->name, "P%u", slot); return p->connected ? SG_OK : SG_ERROR_INVALID_ARG; }
sg_result sg_net_app_send(sg_game* g, int32_t to, const void* m, uint32_t len) { (void)g; Q[queued].from = now_at; Q[queued].to = to; Q[queued].len = len; Q[queued].m = malloc(len); memcpy(Q[queued++].m, m, len); return SG_OK; }
uint32_t sg_game_sounds_told(sg_game* g, double s, sg_sound_told* out, uint32_t max, double* now) { (void)g; (void)s; (void)max; *now = clock_; memcpy(out, M[now_at].told, M[now_at].many * sizeof *out); return M[now_at].many; }
int32_t sg_game_project_value(sg_game* g, const char* key, char* out, uint32_t cap) { (void)g; int n = 0; if (sscanf(key, "sgpu.events.sounds.%d", &n) == 1 && n < 60) { snprintf(out, cap, "sounds/s%c%c.wav", 'a' + n / 26, 'a' + n % 26); return 1; } return 0; }
void sg_game_set_paused(sg_game* g, int32_t on) { (void)g; (void)on; }
void sg_input_focus_lost(sg_game* g) { (void)g; }
void sg_input_key(sg_game* g, uint32_t key, int32_t down) { (void)g; (void)key; (void)down; }
sg_result sg_game_sound_preview(sg_game* g, uint32_t s, float a, float b, float c, float d) { (void)g; (void)s; (void)a; (void)b; (void)c; (void)d; return SG_OK; }
void bd_say(sg_game* g, const char* t) { (void)g; (void)t; }
const wchar_t* fb_face_of(int k) { (void)k; return L"Segoe UI"; }
char* fb_read(const wchar_t* n, size_t* z) { (void)n; (void)z; return NULL; }
bool fb_write(const wchar_t* n, const void* b, size_t z) { (void)n; (void)b; (void)z; return true; }
bool sr_there(void) { return false; }
const char* sr_lacks(void) { return NULL; }
bool sr_toggle(void) { return true; }

/* ---- the machines */
static void be(int k) { memcpy(M[now_at].state, &H, sizeof H); now_at = k; memcpy(&H, M[k].state, sizeof H); }
static void meet(int many)
{
    static char fresh[sizeof H];
    static bool first = true;
    if (first) { memcpy(fresh, &H, sizeof H); first = false; }
    players = many; queued = 0; clock_ = 100;
    for (int k = 0; k < MOST; k++) memcpy(M[k].state, fresh, sizeof H);
    now_at = 0; memcpy(&H, fresh, sizeof H);
    for (int k = 0; k < many; k++) {
        be(k); hd_init((sg_game*)1, "nowhere", NULL); M[k].role = k ? 2 : 1; M[k].many = 5 + 3 * (uint32_t)k;      /* (each has heard another number of sounds, and others) */
        for (uint32_t i = 0; i < 40; i++) M[k].told[i] = (sg_sound_told){ .base = { .sound = (uint32_t)k * 10 + i % 7, .from = 99, .to = 99.5 - i * .1, .volume = .5f, .pitch = 1 }, .gain = 1, .metres = 3 };
    }
}
/* what lies in the queue arrives: only at this one, or (-1) at all, and what they send on because of it too */
static void arrives(int at)
{
    for (int i = 0; i < queued; i++) {
        if (!Q[i].m || (at >= 0 && Q[i].to != at)) continue;
        uint8_t* m = Q[i].m; Q[i].m = NULL;
        const int was = now_at; be(Q[i].to); hd_message((uint32_t)Q[i].from, m, Q[i].len); free(m); be(was);
    }
    bool left = false; for (int i = 0; i < queued; i++) left |= Q[i].m != NULL;
    if (!left) queued = 0;
}
static void opened(int k, uint32_t pause, int by) { be(k); const sg_event e = { .type = HD_EVENT + 1, .a = pause, .c = (1u << players) - 1, .y = (float)by }; hd_event(&e); }
static void closed(int k) { be(k); const sg_event e = { .type = HD_EVENT + 1 }; hd_event(&e); }
static void all_see(const char* what)
{
    for (int k = 0; k < players; k++) {
        be(k);
        CHECK(H.mine == (uint32_t)k, "%s: P%d thinks to be P%u", what, k, H.mine);
        for (int j = 0; j < players; j++) {
            CHECK(H.of_whom[j].many == M[j].many && H.of_whom[j].told && H.of_whom[j].told[0].base.sound == M[j].told[0].base.sound, "%s: P%d has %u of P%d's %u sounds", what, k, H.of_whom[j].many, j, M[j].many);
            H.whose = (uint32_t)j; look(); CHECK(H.shown_rows == (M[j].many < 7 ? (int)M[j].many : 7), "%s: P%d sees %d rows of P%d", what, k, H.shown_rows, j);
        }
        H.whose = H.mine; look();
    }
}
int main(void)
{
    char what[80];
    for (int many = 2; many <= MOST; many++) for (int by = 0; by < many; by++) for (int order = 0; order < 4; order++) {
        meet(many);
        for (uint32_t pause = 1; pause <= 2; pause++) {      /* (the second time in the same game as well) */
            snprintf(what, sizeof what, "%d players, P%d presses, order %d, time %u", many, by, order, pause);
            if (order == 0) for (int k = 0; k < many; k++) { opened(k, pause, by); arrives(-1); }                      /* the host's list comes before a guest's page is open: as it was in the real game */
            else if (order == 1) { for (int k = 0; k < many; k++) opened(k, pause, by); arrives(-1); }                  /* first all pages, then the lists */
            else if (order == 2) for (int k = many - 1; k >= 0; k--) { opened(k, pause, by); arrives(-1); }             /* the host last */
            else { opened(0, pause, by); arrives(1); for (int k = 1; k < many; k++) opened(k, pause, by); arrives(-1); }
            arrives(-1); be(many - 1); CHECK(H.whose == (uint32_t)by, "%s: the list of P%u is shown first", what, H.whose);
            all_see(what); for (int k = 0; k < many; k++) closed(k); clock_ += 1; for (int k = 0; k < many; k++) M[k].many++;
        }
    }
    /* a page of one's own, open before anybody was there: then somebody joins, and it opens for all */
    meet(2); M[1].role = 0; be(1); hd_toggle(); CHECK(H.open && !H.together, "alone it opens at once"); M[1].role = 2; opened(0, 1, 0); arrives(-1); be(1); hd_frame(); opened(1, 1, 0); arrives(-1); all_see("one that was open alone");
    if (wrong) printf("heard: %d WRONG, %d right\n", wrong, right); else printf("heard: ALL %d RIGHT\n", right); return wrong ? 1 : 0;
}
