/* acoustics_materials.c — the acoustic material table (docs/audio-design.md "Materials").
 *
 * Per material, per octave band (62.5, 125, 250, 500, 1k, 2k, 4k, 8k Hz):
 *   absorption   random-incidence energy absorption coefficient (ISO 354 sense)
 *   scattering   fraction of the reflected energy scattered diffusely (ISO 17497-1)
 *   transmission energy fraction through the whole element, from its sound reduction index R: 10^(-R/10)
 *
 * Absorption, 125 Hz .. 4 kHz: the usual published octave-band tables (M. Vorländer, "Auralization", Springer 2008,
 * appendix A; H. Kuttruff, "Room Acoustics", 5th ed., table 6.1; F. A. Everest, K. Pohlmann, "Master Handbook of
 * Acoustics", appendix C). 62.5 Hz repeats the 125 Hz value and 8 kHz the 4 kHz value (tables rarely go further; porous
 * materials keep rising slowly, rigid ones stay flat, so the repeat errs by a few percent of the coefficient).
 * "As built", not laboratory chambers: concrete is painted concrete block and plaster is gypsum board on studs (the
 * usual surfaces of built rooms; their panel and pore absorption at low frequencies keeps a corridor from ringing like
 * a reverberation chamber: smooth sealed concrete would give it 10 s at 125 Hz). Stone, brick and tile keep their
 * rigid values: a stone hall does ring.
 * Scattering: typical measured coefficients of surfaces of that kind (Vorländer 2008, 7.4; ISO 17497-1 round robin
 * values: smooth plane surfaces 0.05..0.1, rising with frequency once roughness reaches a quarter wavelength).
 * Transmission: sound reduction indices of typical constructions (mass law + coincidence dip; Vorländer 2008, 8.1;
 * Kuttruff; EN 12354-1 example values): 150 mm concrete, 110 mm brick, plasterboard stud wall, 40 mm solid wood door,
 * 4 mm float glass, 1 mm steel sheet; ground (soil, grass, water) is treated as massive.
 */
#include "acoustics.h"

#include <ctype.h>
#include <math.h>
#include <string.h>

typedef struct mat_def {
    const char* name;
    const char* keywords;      /* '|' separated, matched case-insensitively as substrings of render material / mesh / entity names */
    float abs6[6];             /* 125 .. 4k */
    float sca3[3];             /* low (62.5..250), mid (500, 1k), high (2k..8k) */
    float r_db[8];             /* sound reduction index per band (dB) */
} mat_def;

static const mat_def k_defs[] = {
    /* name       keywords                                   absorption 125..4k                       scattering        R (dB) 62.5..8k */
    { "generic",  "",                                        { 0.10f, 0.10f, 0.10f, 0.12f, 0.14f, 0.16f }, { 0.10f, 0.20f, 0.30f }, { 28, 32, 36, 40, 45, 50, 52, 54 } },
    { "concrete", "concrete|cement",                         { 0.10f, 0.05f, 0.06f, 0.07f, 0.09f, 0.08f }, { 0.05f, 0.10f, 0.15f }, { 38, 40, 44, 50, 58, 65, 70, 75 } },
    { "brick",    "brick",                                   { 0.03f, 0.03f, 0.03f, 0.04f, 0.05f, 0.07f }, { 0.10f, 0.20f, 0.30f }, { 30, 32, 36, 42, 48, 55, 60, 63 } },
    { "stone",    "stone|rock|marble|granite|cobble|cliff",  { 0.02f, 0.02f, 0.03f, 0.04f, 0.05f, 0.05f }, { 0.10f, 0.20f, 0.35f }, { 40, 44, 48, 55, 62, 70, 75, 80 } },
    { "plaster",  "plaster|gypsum|drywall|wallpaper",        { 0.29f, 0.10f, 0.05f, 0.04f, 0.07f, 0.09f }, { 0.05f, 0.08f, 0.12f }, { 14, 18, 26, 34, 40, 43, 38, 44 } },
    { "wood",     "wood|plank|timber|log|oak|pine|crate|barrel|fence", { 0.15f, 0.11f, 0.10f, 0.07f, 0.06f, 0.07f }, { 0.10f, 0.15f, 0.20f }, { 16, 18, 20, 23, 26, 29, 27, 30 } },
    { "glass",    "glass|window|pane",                       { 0.35f, 0.25f, 0.18f, 0.12f, 0.07f, 0.04f }, { 0.02f, 0.04f, 0.05f }, { 13, 16, 20, 24, 28, 31, 24, 28 } },
    { "metal",    "metal|steel|iron|alumin|tin|copper|pipe", { 0.05f, 0.05f, 0.04f, 0.04f, 0.04f, 0.04f }, { 0.05f, 0.10f, 0.10f }, { 8, 12, 18, 24, 30, 36, 42, 46 } },
    { "carpet",   "carpet|rug",                              { 0.02f, 0.06f, 0.14f, 0.37f, 0.60f, 0.65f }, { 0.10f, 0.20f, 0.30f }, { 2, 2, 3, 3, 4, 5, 6, 7 } },
    { "curtain",  "curtain|drape|velour|banner|tapestry",    { 0.07f, 0.31f, 0.49f, 0.75f, 0.70f, 0.60f }, { 0.10f, 0.30f, 0.50f }, { 1, 1, 2, 2, 3, 4, 5, 6 } },
    { "tile",     "tile|ceramic|porcelain",                  { 0.01f, 0.01f, 0.01f, 0.01f, 0.02f, 0.02f }, { 0.05f, 0.10f, 0.10f }, { 30, 32, 36, 42, 48, 55, 60, 63 } },
    { "grass",    "grass|lawn|meadow",                       { 0.11f, 0.26f, 0.60f, 0.69f, 0.92f, 0.99f }, { 0.20f, 0.40f, 0.60f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "dirt",     "dirt|ground|soil|mud|earth|terrain",      { 0.15f, 0.25f, 0.40f, 0.55f, 0.60f, 0.60f }, { 0.30f, 0.50f, 0.70f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "water",    "water|lake|sea|ocean|river|pool",         { 0.01f, 0.01f, 0.01f, 0.015f, 0.02f, 0.03f }, { 0.01f, 0.02f, 0.05f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "foliage",  "foliage|leaf|leaves|bush|hedge|tree|shrub|plant|palm", { 0.03f, 0.06f, 0.11f, 0.17f, 0.27f, 0.31f }, { 0.40f, 0.70f, 0.90f }, { 1, 1, 2, 2, 3, 4, 5, 6 } },
    { "asphalt",  "asphalt|road|tarmac",                     { 0.02f, 0.03f, 0.03f, 0.03f, 0.03f, 0.02f }, { 0.10f, 0.20f, 0.30f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "fabric",   "fabric|cloth|cushion|sofa|couch|bed|mattress|seat|upholster", { 0.19f, 0.37f, 0.56f, 0.67f, 0.61f, 0.59f }, { 0.20f, 0.40f, 0.60f }, { 2, 3, 4, 5, 6, 7, 8, 9 } },
    { "foam",     "foam|acoustic_panel",                     { 0.08f, 0.25f, 0.60f, 0.90f, 0.95f, 0.90f }, { 0.20f, 0.40f, 0.60f }, { 3, 4, 6, 8, 10, 12, 14, 15 } },
    { "gravel",   "gravel|pebble",                           { 0.25f, 0.60f, 0.65f, 0.70f, 0.75f, 0.80f }, { 0.30f, 0.50f, 0.70f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "snow",     "snow",                                    { 0.45f, 0.75f, 0.90f, 0.95f, 0.95f, 0.95f }, { 0.30f, 0.50f, 0.60f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "sand",     "sand|beach|desert|dune",                  { 0.15f, 0.35f, 0.40f, 0.50f, 0.55f, 0.80f }, { 0.20f, 0.30f, 0.50f }, { 60, 60, 60, 60, 60, 60, 60, 60 } },
    { "open",     "",                                        { 1, 1, 1, 1, 1, 1 },                         { 0, 0, 0 },              { 0, 0, 0, 0, 0, 0, 0, 0 } },
};
#define DEF_COUNT (sizeof k_defs / sizeof k_defs[0])

static void expand(const mat_def* d, ac_material* m)
{
    memset(m, 0, sizeof *m);
    snprintf(m->name, sizeof m->name, "%s", d->name);
    for (int b = 0; b < AC_BANDS; b++) {
        int k = b == 0 ? 0 : b == 7 ? 5 : b - 1;
        m->absorption[b] = d->abs6[k];
        m->scattering[b] = d->sca3[b <= 2 ? 0 : b <= 4 ? 1 : 2];
        m->transmission[b] = powf(10.0f, -d->r_db[b] / 10.0f);
    }
}

void ac_materials_defaults(ac_material_table* t)
{
    memset(t, 0, sizeof *t);
    for (uint32_t i = 0; i < DEF_COUNT && i < AC_MAX_MATERIALS; i++) expand(&k_defs[i], &t->m[t->count++]);
}

static int eq_ci(const char* a, const char* b)
{
    while (*a && *b && tolower((unsigned char)*a) == tolower((unsigned char)*b)) { a++; b++; }
    return *a == 0 && *b == 0;
}

uint32_t ac_material_find(const ac_material_table* t, const char* name)
{
    if (!name || !*name) return AC_MAT_NONE;
    for (uint32_t i = 0; i < t->count; i++)
        if (eq_ci(t->m[i].name, name)) return i;
    return AC_MAT_NONE;
}

static int contains_ci(const char* hay, const char* needle, size_t n)
{
    size_t h = strlen(hay);
    for (size_t i = 0; i + n <= h; i++) {
        size_t k = 0;
        while (k < n && tolower((unsigned char)hay[i + k]) == tolower((unsigned char)needle[k])) k++;
        if (k == n) return 1;
    }
    return 0;
}

uint32_t ac_material_keyword(const ac_material_table* t, const char* text)
{
    if (!text || !*text) return AC_MAT_NONE;
    /* project materials first, by their own name as the keyword */
    for (uint32_t i = DEF_COUNT; i < t->count; i++)
        if (contains_ci(text, t->m[i].name, strlen(t->m[i].name))) return i;
    for (uint32_t i = 0; i < DEF_COUNT; i++) {
        const char* k = k_defs[i].keywords;
        while (*k) {
            const char* e = strchr(k, '|');
            size_t n = e ? (size_t)(e - k) : strlen(k);
            if (n && contains_ci(text, k, n)) return ac_material_find(t, k_defs[i].name);
            k += n + (e ? 1 : 0);
        }
    }
    return AC_MAT_NONE;
}

/* 8 values, or 3 (low, mid, high) */
static int read_bands(const cJSON* a, float out[AC_BANDS])
{
    if (cJSON_IsNumber(a)) { for (int b = 0; b < AC_BANDS; b++) out[b] = (float)a->valuedouble; return 1; }
    int n = cJSON_GetArraySize(a);
    if (!cJSON_IsArray(a) || (n != 8 && n != 3)) return 0;
    for (int b = 0; b < AC_BANDS; b++) {
        int k = n == 8 ? b : (b <= 2 ? 0 : b <= 4 ? 1 : 2);
        const cJSON* v = cJSON_GetArrayItem(a, k);
        out[b] = cJSON_IsNumber(v) ? (float)v->valuedouble : 0.0f;
    }
    return 1;
}

void ac_materials_from_project(ac_material_table* t, const cJSON* materials)
{
    const cJSON* it;
    cJSON_ArrayForEach(it, materials) {
        if (!cJSON_IsObject(it) || !it->string) continue;
        uint32_t idx = ac_material_find(t, it->string);
        if (idx == AC_MAT_NONE) {
            if (t->count >= AC_MAX_MATERIALS) continue;
            idx = t->count++;
            t->m[idx] = t->m[0];   /* unspecified fields as generic */
            snprintf(t->m[idx].name, sizeof t->m[idx].name, "%s", it->string);
        }
        ac_material* m = &t->m[idx];
        read_bands(cJSON_GetObjectItemCaseSensitive(it, "absorption"), m->absorption);
        read_bands(cJSON_GetObjectItemCaseSensitive(it, "scattering"), m->scattering);
        read_bands(cJSON_GetObjectItemCaseSensitive(it, "transmission"), m->transmission);
        float db[AC_BANDS];
        if (read_bands(cJSON_GetObjectItemCaseSensitive(it, "transmissionLossDb"), db))
            for (int b = 0; b < AC_BANDS; b++) m->transmission[b] = powf(10.0f, -db[b] / 10.0f);
        for (int b = 0; b < AC_BANDS; b++) {
            m->absorption[b] = fminf(fmaxf(m->absorption[b], 0.0f), 1.0f);
            m->scattering[b] = fminf(fmaxf(m->scattering[b], 0.0f), 1.0f);
            m->transmission[b] = fminf(fmaxf(m->transmission[b], 0.0f), 1.0f);
        }
    }
}
