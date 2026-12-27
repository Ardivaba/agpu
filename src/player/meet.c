/* meet.c — whom one has played with, and one window of a game on a PC.
 *
 * friends.txt, beside the saves: a line for each, the newest first, "100.64.0.2:27015<tab>Ada". A guest remembers its host, a host its guests (their own game
 * would answer on the port this game hosts on). sg_net_lan_list then has them first, also when they don't answer; so a friend who is reached over Tailscale,
 * where nothing can be broadcast, stands in the same list as a game in the next room. Only the player's own PC has this file, and only these addresses are asked.
 *
 * machine.txt: a number of this PC's own, made once. A host gives all programs of one PC one seat (sg_net_set_machine), so nobody stands in a game twice: three
 * windows opened out of impatience once made enemies for four players. It is no secret and says nothing about the PC.
 *
 * A second start brings the window that is there to the front and ends. "The same game" is the same save folder: tests with one of their own aren't affected,
 * nor is anything without a window; SGPU_MANY=1 lets several through.
 *
 * running.txt is there while the game runs and goes when it is closed: one that lies there at a start tells that the last one broke off.
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <bcrypt.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "meet.h"
#include "saves.h"

#define MOST 8
static sg_net_friend g_friends[MOST];
static uint32_t g_count;
static HANDLE g_one;
static bool g_windowed, g_broke;
static wchar_t g_mark[40];             /* the name of the window's property */

static uint64_t folder_number(void)
{
    wchar_t p[1100];
    uint64_t h = 1469598103934665603ull;
    if (!sv_path(L"", p, 1100)) return 0;
    CharLowerW(p);
    for (const wchar_t* c = p; *c; c++) { h ^= (uint64_t)*c; h *= 1099511628211ull; }
    return h;
}

static BOOL CALLBACK marked(HWND h, LPARAM found) { if (!GetPropW(h, g_mark) || !IsWindowVisible(h)) return TRUE; *(HWND*)found = h; return FALSE; }
static HWND its_window(void) { HWND h = NULL; EnumWindows(marked, (LPARAM)&h); return h; }

static void to_front(HWND h)
{
    if (IsIconic(h)) ShowWindowAsync(h, SW_RESTORE);
    SetForegroundWindow(h);
    FLASHWINFO f = { sizeof f, h, FLASHW_ALL, 3, 0 };
    FlashWindowEx(&f);
}

/* it is there but doesn't move any more. True: the player wants it gone, and it is */
static bool end_hung(HWND h)
{
    if (MessageBoxW(NULL, L"The game is open already, but it doesn't answer any more.\n\nEnd it and start again?", L"Open already", MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND) != IDYES) return false;
    DWORD pid = 0;
    GetWindowThreadProcessId(h, &pid);
    if (!GetPropW(h, g_mark)) return true;             /* (it has ended meanwhile, and the number may be another program's) */
    HANDLE p = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pid);
    if (!p) return false;
    TerminateProcess(p, 1);
    WaitForSingleObject(p, 5000);
    CloseHandle(p);
    return true;
}

bool mt_alone(bool headless, bool anew)
{
    const char* many = getenv("SGPU_MANY");
    uint64_t n = folder_number();
    g_windowed = !headless;
    if (n) { char t[8]; g_broke = sv_read(L"running.txt", t, sizeof t); }
    if (headless || !n || (many && many[0] == '1') || g_one) return true;
    wchar_t name[64];
    _snwprintf(g_mark, 40, L"sgpu.open.%016llx", (unsigned long long)n);
    _snwprintf(name, 64, L"Local\\sgpu-open-%016llx", (unsigned long long)n);
    g_one = CreateMutexW(NULL, FALSE, name);
    if (!g_one) return true;
    /* one that is being closed has no window any more and needs a few seconds; so does the one that has started this one */
    for (int i = 0; i < (anew ? 100 : 40); i++) {
        DWORD r = WaitForSingleObject(g_one, 200);
        if (r == WAIT_OBJECT_0 || r == WAIT_ABANDONED) return true;
        HWND h = anew ? NULL : its_window();
        if (!h) continue;
        if (IsHungAppWindow(h)) { if (!end_hung(h)) return false; continue; }
        printf("[info] player: this game is open already: its window comes to the front\n");
        to_front(h);
        return false;
    }
    if (anew) return true;                             /* (rather twice than not at all) */
    MessageBoxW(NULL, L"The game is open already and is still starting.\n\nAfter an update that can take a few minutes. It comes by itself.", L"Open already", MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND);
    return false;
}

void mt_window(void* hwnd) { if (hwnd && g_mark[0]) SetPropW((HWND)hwnd, g_mark, (HANDLE)1); }

bool mt_broke_off(void) { return g_broke; }

static void read_friends(void)
{
    char t[2000];
    g_count = 0;
    if (!sv_read(L"friends.txt", t, sizeof t)) return;
    for (char* l = strtok(t, "\r\n"); l && g_count < MOST; l = strtok(NULL, "\r\n")) {
        char* tab = strchr(l, '\t');
        if (!tab || tab == l || (size_t)(tab - l) >= sizeof g_friends[0].address || !tab[1]) continue;
        *tab = 0;
        sg_net_friend* f = &g_friends[g_count++];
        snprintf(f->address, sizeof f->address, "%s", l);
        snprintf(f->name, sizeof f->name, "%s", tab + 1);
    }
}

static void write_friends(void)
{
    char t[MOST * (sizeof(sg_net_friend) + 4)];
    size_t n = 0;
    for (uint32_t i = 0; i < g_count; i++) n += (size_t)snprintf(t + n, sizeof t - n, "%s\t%s\n", g_friends[i].address, g_friends[i].name);
    sv_write(L"friends.txt", t, n);
}

static size_t host_part(const char* a) { const char* c = strrchr(a, ':'); return c ? (size_t)(c - a) : strlen(a); }

/* true: the list is another one now */
static bool met(const char* address, const char* name)
{
    size_t n = host_part(address);
    char plain[32];
    if (!n || !name[0] || !strncmp(address, "127.", 4) || !strncmp(address, "steam:", 6)) return false;
    snprintf(plain, sizeof plain, "%s", name);
    for (char* c = plain; *c; c++) if ((unsigned char)*c < 32) *c = ' ';
    uint32_t at = 0;
    while (at < g_count && (host_part(g_friends[at].address) != n || strncmp(g_friends[at].address, address, n))) at++;
    if (at == 0 && g_count && !strcmp(g_friends[0].name, plain) && !strcmp(g_friends[0].address, address)) return false;
    if (at == g_count) { if (g_count < MOST) g_count++; else at = MOST - 1; }
    memmove(g_friends + 1, g_friends, at * sizeof *g_friends);
    snprintf(g_friends[0].address, sizeof g_friends[0].address, "%s", address);
    snprintf(g_friends[0].name, sizeof g_friends[0].name, "%s", plain);
    return true;
}

void mt_open(sg_game* game, double seconds)
{
    char t[16];
    unsigned number = 0;
    wchar_t p[1100];
    if (!sv_path(L"", p, 1100)) return;                /* (no folder: a test, nobody to remember) */
    if (g_windowed) sv_write(L"running.txt", "open\n", 5);
    if (!sv_read(L"machine.txt", t, sizeof t) || sscanf(t, "%8x", &number) != 1 || !number) {
        while (!number) if (BCryptGenRandom(NULL, (PUCHAR)&number, sizeof number, BCRYPT_USE_SYSTEM_PREFERRED_RNG)) return;
        snprintf(t, sizeof t, "%08x\n", number);
        if (!sv_write(L"machine.txt", t, strlen(t))) return;
    }
    sg_net_set_machine(game, number);
    read_friends();
    sg_net_set_friends(game, g_friends, g_count);
    sg_net_set_join_wait(game, seconds);
}

void mt_frame(sg_game* game)
{
    static ULONGLONG looked;
    static uint32_t seen[MOST];                        /* a host: whose generation in which seat is written down already; [0]: a guest's host */
    ULONGLONG now = GetTickCount64();
    if (now - looked < 1000) return;
    looked = now;
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(game, &i) != SG_OK || !i.role) { memset(seen, 0, sizeof seen); return; }
    bool new_one = false;
    if (i.role == 2) {
        sg_net_player_info host = { .size = sizeof host };
        if (i.state != SG_NET_STATE_CONNECTED || seen[0] || sg_net_player_info_get(game, 0, &host) != SG_OK || !host.name[0]) return;
        seen[0] = 1;
        new_one = met(i.address, host.name);
    } else for (uint32_t s = 1; s < MOST; s++) {
        sg_net_player_info p = { .size = sizeof p };
        if (sg_net_player_info_get(game, s, &p) != SG_OK || !p.connected || seen[s] == p.generation || !p.name[0]) continue;
        seen[s] = p.generation;
        /* where the guest's own game would answer: the port this one hosts on */
        char at[64];
        const char* port = strrchr(i.address, ':');
        snprintf(at, sizeof at, "%.*s%s", (int)host_part(p.address), p.address, port ? port : ":27015");
        if (p.address[0]) new_one |= met(at, p.name);
    }
    if (new_one) { write_friends(); sg_net_set_friends(game, g_friends, g_count); }
}

void mt_close(void)
{
    wchar_t p[1100];
    if (!g_windowed) return;
    if (sv_path(L"running.txt", p, 1100)) DeleteFileW(p);
    if (sv_path(L"hosting.txt", p, 1100)) DeleteFileW(p);       /* (also one of an older version, which left it on purpose) */
}
