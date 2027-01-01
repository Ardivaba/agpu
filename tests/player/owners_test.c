/* owners_test.c — who is an owner, and that nothing of the owners' pages goes to or comes from anybody else (src/player/owners.c), with players that are only pretended. Run by run.mjs. */
#include "../../src/player/owners.c"
static int bad;
static void check(const char* what, bool ok) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); bad += !ok; }

static const char* g_list[4];
static uint64_t g_me;                                     /* who Steam says plays here */
static int g_role; static uint32_t g_local; static char g_host[64];
static struct { bool there; uint64_t id; const char* from; } g_seat[8];
static int g_sent[9]; static int g_times;
static bool g_key[256];
int32_t sg_game_project_value(sg_game* g, const char* path, char* out, uint32_t cap)
{
    (void)g;
    int i = atoi(path + strlen("sgpu.owners."));
    if (strncmp(path, "sgpu.owners.", 12) || i > 3 || !g_list[i]) return 0;
    snprintf(out, cap, "%s", g_list[i]);
    return 1;
}
uint64_t sg_net_steam_id(sg_game* g) { (void)g; return g_me; }
sg_result sg_net_get_info(sg_game* g, sg_net_info* o) { (void)g; o->role = g_role; o->local_slot = g_local; snprintf(o->address, sizeof o->address, "%s", g_host); return SG_OK; }
sg_result sg_net_player_info_get(sg_game* g, uint32_t s, sg_net_player_info* o)
{
    (void)g;
    if (s > 7) return SG_ERROR;
    o->connected = g_seat[s].there; o->steam_id = g_role == 2 && s ? 0 : g_seat[s].id;      /* (a guest knows it only of the host) */
    snprintf(o->name, sizeof o->name, "Ada"); snprintf(o->address, sizeof o->address, "%s", g_role == 1 && g_seat[s].from ? g_seat[s].from : "");
    return SG_OK;
}
sg_result sg_net_app_send(sg_game* g, int32_t to, const void* b, uint32_t n) { (void)g; (void)b; (void)n; g_sent[to < 0 ? 8 : to]++; g_times++; return SG_OK; }
void signal_set(sg_game* g, uint32_t key, bool on) { (void)g; g_key[key] = on; }

#define ADA 76561190000000001ull
#define BOB 76561190000000002ull
#define EVE 76561190000000003ull
static void begins(bool list, int role, uint64_t me, const char* owner)
{
    memset(g_seat, 0, sizeof g_seat); memset(g_key, 0, sizeof g_key); g_host[0] = 0;
    g_list[0] = list ? "76561190000000001" : NULL; g_list[1] = list ? "76561190000000002" : NULL;
    g_role = role; g_me = me; g_local = role == 2 ? 2 : 0;
    g_seat[g_local].there = true; g_seat[g_local].id = me;
    _putenv_s("SGPU_OWNER", owner); _putenv_s("SGPU_OWNER_GUESTS", "");
    ow_init(NULL, "C:\\nowhere", false);
}
static int sends(int to) { memset(g_sent, 0, sizeof g_sent); g_times = 0; ow_send(NULL, to, "x", 1); return g_times; }

int main(void)
{
    begins(false, 1, EVE, ""); g_seat[1].there = true; g_seat[1].id = EVE; ow_frame(NULL);
    check("a game without the list: everybody is one", ow_mine(NULL) && ow_seat(NULL, 1) && ow_hears(NULL, 1) && g_key[251] && g_key[252] && g_key[253]);
    check("  and it is sent to all at once, as before", sends(-1) == 1 && g_sent[8] == 1);

    begins(true, 0, ADA, ""); ow_frame(NULL);
    check("alone, an owner by Steam's number", ow_mine(NULL) && g_key[251] && g_key[252] && !g_key[253]);
    begins(true, 0, EVE, ""); ow_frame(NULL);
    check("alone, somebody else isn't one", !ow_mine(NULL) && !g_key[251] && !g_key[252]);
    begins(true, 0, 0, ""); check("without Steam nobody is one", !ow_mine(NULL));
    begins(true, 0, 0, "1"); check("SGPU_OWNER=1: on one's own PC", ow_mine(NULL));
    begins(true, 0, ADA, "0"); ow_frame(NULL); check("SGPU_OWNER=0: an owner looks at it as somebody else", !ow_mine(NULL) && !g_key[251]);

    begins(true, 1, ADA, "");
    g_seat[1].there = true; g_seat[1].id = BOB; g_seat[2].there = true; g_seat[2].id = EVE; g_seat[3].there = true; g_seat[3].from = "192.168.1.5:5000";
    ow_frame(NULL);
    check("a host knows each: Bob is one, Eve and whoever comes without Steam aren't", ow_seat(NULL, 1) && !ow_seat(NULL, 2) && !ow_seat(NULL, 3) && g_key[252] && g_key[253] && !g_key[254] && !g_key[255]);
    check("  to all goes to Bob alone", sends(-1) == 1 && g_sent[1] == 1);
    check("  to Eve goes nothing, and that is no error", sends(2) == 0 && ow_send(NULL, 2, "x", 1) == SG_OK);
    check("  what Bob says is heard, what Eve says isn't", ow_hears(NULL, 1) && !ow_hears(NULL, 2) && !ow_hears(NULL, 3) && !ow_hears(NULL, 9));
    g_seat[1].id = EVE; ow_frame(NULL);
    check("  Bob leaves, Eve takes that seat: at once nothing more", !ow_seat(NULL, 1) && sends(-1) == 0 && !g_key[253]);
    g_seat[1].there = false; g_seat[1].id = BOB; check("  an empty seat is nobody's", !ow_seat(NULL, 1));
    g_seat[3].from = "127.0.0.1:5000"; check("a guest on the host's own PC is one", ow_seat(NULL, 3));
    _putenv_s("SGPU_OWNER_GUESTS", "0"); ow_init(NULL, ".", false); check("  not with SGPU_OWNER_GUESTS=0", !ow_seat(NULL, 3));

    begins(true, 1, EVE, ""); g_seat[1].there = true; g_seat[1].id = BOB;
    check("somebody else hosts: nobody's pages are heard there", !ow_hears(NULL, 1));

    begins(true, 2, BOB, ""); g_seat[0].there = true; g_seat[0].id = ADA; ow_frame(NULL);
    check("a guest who is one, with a host who is: it is sent and heard", ow_mine(NULL) && ow_hears(NULL, 0) && sends(0) == 1 && g_key[251] && !g_key[252]);
    g_seat[0].id = EVE; check("  with somebody else as host nothing leaves this PC", sends(0) == 0 && !ow_hears(NULL, 0));
    g_local = 0; check("  also before this guest has a seat of its own", sends(0) == 0 && !ow_seat(NULL, 0));
    begins(true, 2, EVE, ""); g_seat[0].there = true; g_seat[0].id = ADA; check("somebody else as guest: what the host sends of it isn't heard", !ow_hears(NULL, 0));

    g_list[0] = "Ada"; g_list[1] = NULL; g_role = 0; g_local = 0; ow_init(NULL, "C:\\nowhere", false);
    check("a list nobody can read means nobody, not everybody", !ow_mine(NULL));
    printf(bad ? "OWNERS TEST FAILED (%d)\n" : "OWNERS TEST PASSED\n", bad);
    return bad != 0;
}
