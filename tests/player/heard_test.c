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
sg_result ow_send(sg_game* g, int32_t slot, const void* b, uint32_t len) { return sg_net_app_send(g, slot, b, len); }      /* (who is an owner: owners_test.c) */
bool ow_mine(sg_game* g) { (void)g; return true; }
uint32_t sg_game_sounds_told(sg_game* g, double s, sg_sound_told* out, uint32_t max, double* now) { (void)g; (void)s; (void)max; *now = clock_; memcpy(out, M[now_at].told, M[now_at].many * sizeof *out); return M[now_at].many; }
int32_t sg_game_project_value(sg_game* g, const char* key, char* out, uint32_t cap) { (void)g; int n = 0; if (sscanf(key, "sgpu.events.sounds.%d", &n) == 1 && n < 60) { snprintf(out, cap, "sounds/s%c%c.wav", 'a' + n / 26, 'a' + n % 26); return 1; } return 0; }
void sg_game_set_paused(sg_game* g, int32_t on) { (void)g; (void)on; }
void sg_input_focus_lost(sg_game* g) { (void)g; }
void sg_input_key(sg_game* g, uint32_t key, int32_t down) { (void)g; (void)key; (void)down; }
sg_result sg_game_sound_preview(sg_game* g, uint32_t s, float a, float b, float c, float d) { (void)g; (void)s; (void)a; (void)b; (void)c; (void)d; return SG_OK; }
void bd_say(sg_game* g, const char* t) { (void)g; (void)t; }
const wchar_t* fb_face_of(int k) { (void)k; return L"Segoe UI"; }
/* each machine has its two files: the ticks and what was said */
static struct { char* data; size_t len; } F[MOST][2];
static int which(const wchar_t* n) { return !wcscmp(n, L"sound-ticks.json") ? 0 : 1; }
char* fb_read(const wchar_t* n, size_t* z) { const int w = which(n); if (!F[now_at][w].data) return NULL; char* s = malloc(F[now_at][w].len + 1); memcpy(s, F[now_at][w].data, F[now_at][w].len); s[F[now_at][w].len] = 0; *z = F[now_at][w].len; return s; }
bool fb_write(const wchar_t* n, const void* b, size_t z) { const int w = which(n); free(F[now_at][w].data); F[now_at][w].data = malloc(z + 1); memcpy(F[now_at][w].data, b, z); F[now_at][w].data[z] = 0; F[now_at][w].len = z; return true; }
static void no_files(void) { for (int k = 0; k < MOST; k++) for (int w = 0; w < 2; w++) { free(F[k][w].data); F[k][w].data = NULL; F[k][w].len = 0; } }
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
/* everybody's own ticks, the filter and the catalog */
static void ticks(void)
{
    /* alone: what is good stays in sight until one looks anew, and then only "All" and "Good" have it */
    no_files(); meet(1); M[0].role = 0; be(0); hd_toggle();
    CHECK(H.sift == 1 && H.shown_rows == 5 && H.sift_n[1] == 5 && !H.sift_n[2], "at first all five need work: %d rows, %d, %d", H.shown_rows, H.sift_n[1], H.sift_n[2]);
    const int one = H.rows[1].fam, two = H.rows[2].fam;
    act(A_GOOD, one); CHECK(H.own[one] == 1 && H.shown_rows == 5 && H.sift_n[2] == 1, "a good one stays in sight at first");
    act(A_GOOD, two); act(A_GOOD, two); CHECK(H.own[two] == 0 && H.sift_n[2] == 1, "pressed twice it is taken back");
    hd_toggle(); hd_toggle(); CHECK(H.shown_rows == 4, "opened anew it is gone from what needs work: %d", H.shown_rows);
    act(A_SIFT, 2); CHECK(H.shown_rows == 1 && H.rows[0].fam == one, "the good ones: %d", H.shown_rows);
    act(A_SIFT, 0); CHECK(H.shown_rows == 5, "all: %d", H.shown_rows);
    /* the catalog has every kind, also what was never heard, and one marks there too */
    act(A_TAB, 1); CHECK(H.shown_rows == H.fams && H.fams == 60, "the catalog: %d of %d", H.shown_rows, H.fams);
    act(A_PLAY, 55); act(A_GOOD, 55); CHECK(H.own[55] == 1 && H.sift_n[2] == 2, "good in the catalog");
    mark(56, 2, "too thin"); CHECK(H.own[56] == 2, "rework in the catalog");
    act(A_SIFT, 1); CHECK(H.shown_rows == 58, "the catalog without the good ones: %d", H.shown_rows);
    act(A_SIFT, 3); CHECK(H.shown_rows == 1 && H.rows[0].fam == 56 && H.sift_n[3] == 1, "only what is to be reworked: %d", H.shown_rows); act(A_SIFT, 1);
    hd_toggle();
    /* the program is started again */
    meet(1); M[0].role = 0; be(0); hd_toggle(); CHECK(H.own[one] == 1 && H.own[55] == 1 && H.own[56] == 2 && H.own[two] == 0 && H.sift == 1, "all of it is there the next time");
    hd_toggle();
    /* its files are others now: it is new, and needs work */
    char* p = strstr(F[0][0].data, "\"print\""); p = p ? strchr(p, ':') : NULL; p = p ? strchr(p, '"') : NULL;
    CHECK(p, "there is a print"); if (p) p[1] = p[1] == '0' ? '1' : '0';
    meet(1); M[0].role = 0; be(0); hd_toggle(); CHECK((H.own[one] == 3) + (H.own[55] == 3) == 1, "the one that changed is new"); CHECK(H.sift_n[1] == (H.own[one] == 3 ? 5 : 4), "and needs work");
    hd_toggle();
    /* a file that can't be read is left as it is */
    fb_write(L"sound-ticks.json", "{ broken", 8); meet(1); M[0].role = 0; be(0); hd_toggle(); act(A_GOOD, H.rows[0].fam); CHECK(!strcmp(F[0][0].data, "{ broken"), "nothing is written over a broken file"); hd_toggle();
    /* the first time: this PC's own words are taken over, a guest's aren't */
    no_files(); meet(1); M[0].role = 0; be(0); learn();
    char old[600]; snprintf(old, sizeof old, "{\"marks\":[{\"id\":\"1-0-0\",\"family\":\"%s\",\"verdict\":\"rework\"},{\"id\":\"2-0-1\",\"family\":\"%s\",\"verdict\":\"good\"},{\"id\":\"3-1-2\",\"family\":\"%s\",\"verdict\":\"good\"}]}", H.fam[3].key, H.fam[3].key, H.fam[4].key);
    fb_write(L"sound-marks.json", old, strlen(old)); meet(1); M[0].role = 0; be(0); hd_toggle(); CHECK(H.own[3] == 1 && H.own[4] == 0, "what was said before is taken over: %d %d", H.own[3], H.own[4]); hd_toggle();
    /* two: each has their own, both see who said what; and the catalog of one doesn't turn the other's page */
    no_files(); meet(2); opened(0, 1, 0); opened(1, 1, 0); arrives(-1);
    be(1); const int his = H.rows[0].fam; act(A_GOOD, his); arrives(-1);
    be(1); CHECK(H.own[his] == 1 && H.said[his] == 1 && F[1][0].data && !F[1][1].data, "a guest keeps the tick, not the word");
    be(0); CHECK(H.own[his] == 0 && H.said[his] == 1 && F[0][1].data, "the host has the word, not the tick");
    be(1); act(A_GOOD, his); arrives(-1); be(0); CHECK(H.said[his] == 0 && !H.words[his].who[0], "and it is taken back at both");
    const int before = H.shown_rows; be(1); act(A_TAB, 1); act(A_GROUP, 0); act(A_PLAY, 50); arrives(-1); be(0); CHECK(!H.tab && H.shown_rows == before && H.plays != 50, "one's catalog is one's own");
    be(0); act(A_TIME, 2); arrives(-1); be(1); CHECK(H.tab == 1 && H.span == 1, "and nobody turns it");
    closed(0); closed(1); no_files();
}
int main(void)
{
    ticks();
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
