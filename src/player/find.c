/* find.c — a search that forgives typing errors. See find.h. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include "find.h"

enum { LONG_WORD = 40, WORDS = 8 };

/* small letters without their dots: "Õhtu" as "ohtu" */
static wchar_t plain(wchar_t c)
{
    static const wchar_t from[] = L"\x00E0\x00E1\x00E2\x00E3\x00E4\x00E5\x00E8\x00E9\x00EA\x00EB\x00EC\x00ED\x00EE\x00EF\x00F2\x00F3\x00F4\x00F5\x00F6\x00F9\x00FA\x00FB\x00FC\x00F1\x00E7\x0161\x017E";
    static const char to[] = "aaaaaaeeeeiiiiooooouuuuncsz";
    c = (wchar_t)(uintptr_t)CharLowerW((LPWSTR)(uintptr_t)c);
    const wchar_t* at = c >= 0xE0 ? wcschr(from, c) : NULL;
    return at ? (wchar_t)to[at - from] : c;
}
static bool letter(wchar_t c) { return c >= 0x80 || (c >= L'0' && c <= L'9') || (c >= L'a' && c <= L'z'); }

/* the fewest mistakes with which `q` is the beginning of `w`, up to `most`; more: most + 1 */
static int mistakes(const wchar_t* q, int m, const wchar_t* w, int n, int most)
{
    int a[LONG_WORD + 2], b[LONG_WORD + 2], c[LONG_WORD + 2], *before = a, *last = b, *now = c;
    if (n > m + most) n = m + most;
    for (int j = 0; j <= n; j++) last[j] = j;
    for (int i = 1; i <= m; i++) {
        int least = now[0] = i;
        for (int j = 1; j <= n; j++) {
            int x = last[j - 1] + (q[i - 1] != w[j - 1]);
            if (last[j] + 1 < x) x = last[j] + 1;
            if (now[j - 1] + 1 < x) x = now[j - 1] + 1;
            if (i > 1 && j > 1 && q[i - 1] == w[j - 2] && q[i - 2] == w[j - 1] && before[j - 2] + 1 < x) x = before[j - 2] + 1;
            now[j] = x;
            if (x < least) least = x;
        }
        if (least > most) return most + 1;
        int* t = before; before = last; last = now; now = t;
    }
    int best = most + 1;
    for (int j = 0; j <= n; j++) if (last[j] < best) best = last[j];
    return best;
}

static int word_fits(const wchar_t* q, int m, const wchar_t* w, int n)
{
    if (n >= m && !wmemcmp(q, w, (size_t)m)) return n == m ? 100 : 90;
    if (m > 1) for (int i = 1; i + m <= n; i++) if (!wmemcmp(q, w + i, (size_t)m)) return 70;
    /* (a mistake in a word of four letters, two in one of six; the first letter is right, or the first two are swapped) */
    int most = m < 4 ? 0 : m < 6 ? 1 : 2;
    if (!most || n < m - most || (q[0] != w[0] && !(n > 1 && q[0] == w[1] && q[1] == w[0]))) return 0;
    int d = mistakes(q, m, w, n, most);
    return d <= most ? 50 - 12 * d : 0;
}

/* the words of a text, one after the other: where, how long; false: there is none any more */
static bool next_word(const wchar_t** at, const wchar_t** word, int* n)
{
    const wchar_t* p = *at;
    while (*p && !letter(*p)) p++;
    if (!*p) return false;
    *word = p;
    while (*p && letter(*p)) p++;
    *n = p - *word > LONG_WORD ? LONG_WORD : (int)(p - *word);
    *at = p;
    return true;
}

static wchar_t* folded(const char* s)
{
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
    wchar_t* t = n > 0 ? malloc((size_t)n * sizeof *t) : NULL;
    if (!t) return NULL;
    MultiByteToWideChar(CP_UTF8, 0, s, -1, t, n);
    for (wchar_t* p = t; *p; p++) *p = plain(*p);
    return t;
}

int fd_fits(const char* typed, const char* const* texts, int n)
{
    wchar_t* q = folded(typed);
    const wchar_t *at = q, *w;
    struct { const wchar_t* w; int n, best; } word[WORDS];
    int words = 0, len, sum = 0;
    if (!q) return 0;
    while (words < WORDS && next_word(&at, &w, &len)) { word[words].w = w; word[words].n = len; word[words++].best = 0; }
    for (int i = 0; i < n && words; i++) {
        wchar_t* t = texts[i] && texts[i][0] ? folded(texts[i]) : NULL;
        const wchar_t* p = t;
        while (t && next_word(&p, &w, &len))
            for (int k = 0; k < words; k++) {
                int fits = word_fits(word[k].w, word[k].n, w, len);
                if (fits) fits = 4 * fits + (i ? 0 : 60);
                if (fits > word[k].best) word[k].best = fits;
            }
        free(t);
    }
    for (int k = 0; k < words; k++) { if (!word[k].best) { sum = 0; break; } sum += word[k].best; }
    free(q);
    return sum;
}
