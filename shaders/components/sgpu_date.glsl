/*
 * sgpu_date.glsl — this PC's clock as one number (GPU#: Time.Minutes): minutes since 1 January 2020, local time.
 * For screens and saves only, never for a game's rules: every machine has its own. Right until 2099.
 */
#ifndef SGPU_DATE_GLSL
#define SGPU_DATE_GLSL 1

int sgMinutes()
{
    int m = int(iDate.y) + 1, y = int(iDate.x);              /* (iDate's months begin at 0) */
    if (m < 3) { m += 12; y--; }                             /* (a year from March on: the leap day is its last) */
    return (365 * y + y / 4 + (153 * (m - 3) + 2) / 5 + int(iDate.z) - 737746) * 1440 + int(iDate.w) / 60;
}

#endif
