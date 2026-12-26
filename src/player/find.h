/* find.h — a search that forgives typing errors (find.c). */
#ifndef SGPU_PLAYER_FIND_H
#define SGPU_PLAYER_FIND_H
/* How well a thing fits what was typed: 0 not at all, else the higher the better. `texts`: what is written in it, UTF-8, NULL are left out; the first is its title.
   Every word typed has to be found somewhere in it, in any order; capitals and dots over letters don't count. A word that stands there is better than one that begins so, that better
   than one with the letters inside, and that better than one with a mistake or two (letters missing, too many, others, or two swapped). In the title it counts more. */
int fd_fits(const char* typed, const char* const* texts, int n);
#endif
