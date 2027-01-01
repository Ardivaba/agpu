/* owners.c — who the game belongs to.
 *
 *   project.json  "sgpu": { "owners": ["7656119...", ...] }      their numbers on Steam, as strings
 *
 * The pages for making the game (the board of tasks and its talk, the feedback window, the page of sounds) are for them alone: nobody else opens them, nothing of them is sent to
 * anybody else, and what comes from anybody else counts for nothing, whatever program it was sent with. A project without that list has no owners: then everybody is one, as before.
 *
 * Steam itself says who somebody is (net_steam.c): never a name, never what a player's program says about its player. Without Steam:
 *   - on one's own PC one is an owner where the game is worked on (its folder is git's), and in a run without a window (tests). SGPU_OWNER=1 or 0 says it outright (0: an owner looks
 *     at the game as anybody else has it). That opens one's own pages and nothing of anybody else's: whether a guest is one the host decides, and the host alone
 *   - a guest is one only on the host's own PC (127.0.0.1). SGPU_OWNER_GUESTS=0 at the host: not there either (tests of what others get)
 */
#include "owners.h"
#include "signals.h"

#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define OWNERS 16
#define SEATS  8
static struct {
    uint64_t id[OWNERS];
    uint32_t ids;
    bool     listed, here, never, headless, near_;      /* near_: guests of this same PC count */
    int      told;                      /* 1 + whether the log says that this is an owner */
} O;

static bool in_list(uint64_t id)
{
    for (uint32_t i = 0; id && i < O.ids; i++) if (O.id[i] == id) return true;
    return false;
}

void ow_init(sg_game* game, const char* project_dir, bool headless)
{
    memset(&O, 0, sizeof O);
    O.headless = headless;
    char key[32], v[64];
    for (uint32_t i = 0; i < OWNERS; i++) {
        snprintf(key, sizeof key, "sgpu.owners.%u", i);
        if (!sg_game_project_value(game, key, v, sizeof v)) break;
        O.listed = true;                /* (a number that can't be read is nobody, not everybody) */
        char* end = NULL;
        uint64_t id = strtoull(v, &end, 10);
        if (id && end && !*end) O.id[O.ids++] = id;
        else printf("[warn] owners: \"%s\" is no number of Steam's\n", v);
    }
    char git[1100];
    snprintf(git, sizeof git, "%s\\.git", project_dir && project_dir[0] ? project_dir : ".");
    const char* e = getenv("SGPU_OWNER");
    const char* n = getenv("SGPU_OWNER_GUESTS");
    O.near_ = !(n && n[0] == '0');
    O.never = e && e[0] == '0';
    O.here = e && e[0] ? e[0] == '1' : headless || GetFileAttributesA(git) != INVALID_FILE_ATTRIBUTES;
}

bool ow_mine(sg_game* game)
{
    if (!O.listed || O.here) return true;
    return !O.never && !O.headless && in_list(sg_net_steam_id(game));
}

static int role(sg_game* game, uint32_t* local)
{
    sg_net_info i = { .size = sizeof i };
    *local = 0;
    if (sg_net_get_info(game, &i) != SG_OK) return 0;
    *local = i.local_slot;
    return i.role;
}

bool ow_seat(sg_game* game, uint32_t slot)
{
    uint32_t local;
    int r = role(game, &local);
    if (!O.listed) return true;
    if (slot == local && !(r == 2 && !slot)) return ow_mine(game);      /* (a guest that has no seat yet stands on 0 as well, and that is the host's) */
    if (!r) return false;
    sg_net_player_info p = { .size = sizeof p };
    if (sg_net_player_info_get(game, slot, &p) != SG_OK || !p.connected) return false;
    if (in_list(p.steam_id)) return true;
    if (r == 1) return O.near_ && !strncmp(p.address, "127.", 4);
    sg_net_info i = { .size = sizeof i };
    return slot == 0 && sg_net_get_info(game, &i) == SG_OK && !strncmp(i.address, "127.", 4);
}

bool ow_hears(sg_game* game, uint32_t from) { return ow_mine(game) && ow_seat(game, from); }

sg_result ow_send(sg_game* game, int32_t to, const void* bytes, uint32_t len)
{
    if (!O.listed) return sg_net_app_send(game, to, bytes, len);
    uint32_t local;
    int r = role(game, &local);
    if (r == 2) return ow_seat(game, 0) ? sg_net_app_send(game, 0, bytes, len) : SG_OK;
    if (to >= 0) return ow_seat(game, (uint32_t)to) ? sg_net_app_send(game, to, bytes, len) : SG_OK;
    sg_result all = SG_OK;
    for (uint32_t k = 0; k < SEATS; k++) {
        sg_net_player_info p = { .size = sizeof p };
        if (k == local || sg_net_player_info_get(game, k, &p) != SG_OK || !p.connected || !ow_seat(game, k)) continue;
        sg_result one = sg_net_app_send(game, (int32_t)k, bytes, len);
        if (one != SG_OK) all = one;
    }
    return all;
}

void ow_frame(sg_game* game)
{
    uint32_t local;
    const int r = role(game, &local);
    const bool mine = ow_mine(game);
    signal_set(game, 251u, mine);
    /* (a guest's machine doesn't know it of the others: there the host's game says it) */
    for (uint32_t k = 0; k < 4; k++) {
        sg_net_player_info p = { .size = sizeof p };
        bool on = r == 2 ? false : k == local ? mine : r == 1 && sg_net_player_info_get(game, k, &p) == SG_OK && p.connected && ow_seat(game, k);
        signal_set(game, 252u + k, on);
    }
    if (O.listed && O.told != 1 + mine) { O.told = 1 + mine; printf("[info] owners: whoever plays here is %s\n", mine ? "one of them" : "a player"); fflush(stdout); }
}
