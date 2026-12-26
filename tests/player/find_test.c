/* find_test.c — the board's search: what is found, and what comes first. Run by run.mjs. */
#include <stdio.h>
#include "../../src/player/find.c"
static int bad;
static void check(const char* what, bool ok) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); bad += !ok; }
int main(void)
{
    const char *librarian[] = { "The Ashen Librarian", "You see him fall first, then the page turns", "levels", "Erki" }, *potions[] = { "Potions, curses and the secret room", "35 potions, each with its own picture", "ui" },
               *mouse[] = { "Track Mouse", "Projectiles always turn towards the mouse", "sounds", "Ardi" }, *house[] = { "Capes and coats swing", "a house, a track of stones", "animations" }, *night[] = { "\xC3\x95htu valgus", "Tuled k\xC3\xB6ik", "" };
    #define F(q, t) fd_fits(q, t, (int)(sizeof t / sizeof *t))
    check("a typing error: libarian", F("libarian", librarian) > 0);
    check("two letters swapped: potoin", F("potoin", potions) > 0);
    check("two words, one wrong: mouse trak", F("mouse trak", mouse) > 0);
    check("a part of a word: libr", F("libr", librarian) > 0);
    check("letters inside a word: brar", F("brar", librarian) > 0);
    check("capitals don't count", F("ASHEN", librarian) == F("ashen", librarian) && F("ASHEN", librarian) > 0);
    check("dots don't count: ohtu", F("ohtu", night) > 0 && F("k\xC3\x95ik", night) > 0);
    check("every word has to be there", F("mouse librarian", mouse) == 0);
    check("whose it is, and who made it", F("ardi", mouse) > 0 && F("sounds", mouse) > 0);
    check("another word isn't found: mouse in \"house\"", F("mouse", house) == 0);
    check("short words allow no mistake: caps finds Capes, cat doesn't", F("cape", house) > 0 && F("cat", house) == 0);
    check("right before wrong: mouse", F("mouse", mouse) > F("mosue", mouse) && F("mosue", mouse) > 0);
    check("the title before the text: track", F("track", mouse) > F("track", house) && F("track", house) > 0);
    check("nothing typed, or only signs: nothing", F("", mouse) == 0 && F(" ,. ", mouse) == 0);
    char big[6000]; memset(big, 'a', sizeof big - 1); big[sizeof big - 1] = 0; const char* huge[] = { big, big };
    check("a word as long as a page is no harm", F("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab", huge) >= 0 && F("abcdefgh", huge) == 0);
    printf(bad ? "FIND TEST FAILED (%d)\n" : "FIND TEST PASSED\n", bad);
    return bad != 0;
}
