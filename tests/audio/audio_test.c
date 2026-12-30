/* Audio module test: runs without an output device (miniaudio noDevice) so it works headless. */
#include "../../src/audio/audio.h"
#include "../../src/audio/spatial.h"
#include "../../src/audio/spatial_internal.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures;
#define CHECK(c, ...) do { if (!(c)) { failures++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

/* One second and a half of the same sounds round the listener (one-shots, a loop that wanders, a voice in a slot, one without a
   place) into a WAV; mode 0: without acoustics, 1: with them, asleep, 2: awake, 3: awake and put to sleep before anything
   sounds, 4: awake, with the ear at (0, 0, 60) */
static unsigned char* mix_of(const char* assets, const char* path, int mode, long* size)
{
    const char* sounds[] = { NULL, "sounds/tone.wav" };
    sg_audio_desc d = { assets, ".", sounds, 2, 2, 1.0f, 1 };
    d.capture_path = path;
    d.voices = 8;
    d.acoustics = mode > 0;
    d.asleep = mode == 1;
    d.hrtf = 1;
    sg_audio* a = NULL;
    *size = 0;
    if (sg_audio_create(&d, &a) != SG_OK || !a) return NULL;
    if (mode == 3) { sg_event off = { SG_AUDIO_EVENT_CONTROL, 2u }; sg_audio_event(a, &off); }
    const float one = 1.0f;
    uint32_t pitch;
    memcpy(&pitch, &one, 4);
    for (int i = 0; i < 90; i++) {
        const uint32_t reach = (2000u / 4u) << SG_AUDIO_RANGE_SHIFT;
        if (mode == 4) {
            sg_event ear = { SG_AUDIO_EVENT_EAR, 0, 0, 0, 0, 1, 0, 0 };
            const float ahead = 60.0f;
            memcpy(&ear.c, &ahead, 4);
            sg_audio_event(a, &ear);
        }
        if (i % 15 == 2) { sg_event e = { SG_EVENT_SOUND, 1, reach | (3u << SG_AUDIO_HIDDEN_SHIFT), pitch, (float)(i - 40) * 3.0f, 0, 80, .6f }; sg_audio_event(a, &e); }
        if (i == 20) { sg_event e = { SG_EVENT_SOUND, 1, SG_AUDIO_FLAT, pitch, 0, 0, 0, .4f }; sg_audio_event(a, &e); }
        if (i == 30) { sg_event e = { SG_EVENT_SOUND, 1u | (3u << SG_AUDIO_SLOT_SHIFT), reach | SG_AUDIO_SLOT, pitch, 50, 10, -70, .5f }; sg_audio_event(a, &e); }
        sg_event l = { SG_AUDIO_EVENT_LOOP, 1u | (2u << SG_AUDIO_SLOT_SHIFT), reach, pitch, 100.0f - 2.0f * (float)i, 0, 120, .3f };
        sg_audio_event(a, &l);
        sg_audio_update(a, 1.0 / 60);
    }
    sg_audio_destroy(a);
    FILE* fp = fopen(path, "rb");
    if (!fp) return NULL;
    fseek(fp, 0, SEEK_END);
    *size = ftell(fp);
    rewind(fp);
    unsigned char* b = malloc((size_t)*size + 1);
    if (fread(b, 1, (size_t)*size, fp) != (size_t)*size) *size = 0;
    fclose(fp);
    return b;
}

/* a sound has as many variants as variants.json says, whatever the list counts on */
static void any_number_of_variants(const char* assets)
{
    const char* sounds[] = { NULL, "sets/ping1.wav", "sets/ping2.wav", "sets/ping10.wav" };
    sg_audio_desc d = { assets, ".", sounds, 4, 2, 1.0f, 1 };
    sg_audio* a = NULL;
    CHECK(sg_audio_create(&d, &a) == SG_OK && a, "create");
    if (!a) return;
    CHECK(sg_audio_variants(a, 1) == 2 && sg_audio_variants(a, 2) == 2, "two that are there, the one that isn't is left out: %d, %d", sg_audio_variants(a, 1), sg_audio_variants(a, 2));
    CHECK(sg_audio_variants(a, 3) == 1, "ping10 is no variant of ping: %d", sg_audio_variants(a, 3));
    char three[1200], none[1200], last[1200] = "";
    snprintf(three, sizeof three, "%s/sets/three.sound", assets);
    snprintf(none, sizeof none, "%s/sets/nothing.sound", assets);
    CHECK(sg_audio_replace(a, 1, three) && sg_audio_replace(a, 2, three) && sg_audio_variants(a, 1) == 3, "a third one while it runs: %d", sg_audio_variants(a, 1));
    CHECK(!sg_audio_replace(a, 1, none) && sg_audio_variants(a, 1) == 3, "a list that isn't there changes nothing: %d", sg_audio_variants(a, 1));
    int again = 0, each[3] = { 0 };
    const float one = 1.0f;
    uint32_t pitch;
    memcpy(&pitch, &one, 4);
    for (int i = 0; i < 300; i++) {
        sg_event e = { SG_EVENT_SOUND, 1u + (uint32_t)(i * 7 % 3 % 2), SG_AUDIO_FLAT, pitch, 0, 0, 0, .4f };
        sg_audio_event(a, &e);
        const char* p = sg_audio_picked(a);
        if (!p) { CHECK(0, "nothing was played"); break; }
        if (!strcmp(p, last)) again++;
        snprintf(last, sizeof last, "%s", p);
        each[strstr(p, "ping1.") ? 0 : strstr(p, "ping2.") ? 1 : 2]++;
        sg_audio_stop_all(a);
    }
    CHECK(!again, "the same one twice running, %d times", again);
    CHECK(each[0] > 50 && each[1] > 50 && each[2] > 50, "all of them are heard: %d %d %d", each[0], each[1], each[2]);
    sg_audio_destroy(a);
}

static void asleep_is_gone(const char* assets, const char* out)
{
    unsigned char* b[6];
    long n[6];
    char path[600];
    for (int m = 0; m < 6; m++) {   /* the sixth: the first once more */
        snprintf(path, sizeof path, "%s.mix%d.wav", out, m);
        b[m] = mix_of(assets, path, m == 5 ? 0 : m, &n[m]);
        CHECK(b[m] && n[m] > 1000, "mix %d", m);
        if (!b[m]) return;
    }
#define SAME(x, y) (n[x] == n[y] && !memcmp(b[x], b[y], (size_t)n[x]))
    CHECK(SAME(0, 5), "the mix is not the same twice");
    CHECK(SAME(0, 1), "acoustics asleep: not the mix without them");
    CHECK(SAME(0, 3), "acoustics put to sleep: not the mix without them");
    CHECK(!SAME(0, 2), "acoustics awake change nothing");
    CHECK(!SAME(2, 4), "an ear of its own changes nothing");
#undef SAME
    for (int m = 0; m < 6; m++) free(b[m]);
}

/* A click two metres ahead in a room that answers from 30 ms on, through the renderer alone: how loud the click itself comes (the first 25 ms) and how loud
   the room (from 50 ms on). strength < 0: nothing said about it; lets: what the direct way lets through */
#define ROOM_FRAMES 48000
static void click(float strength, float lets, float* out, double* direct, double* room)
{
    sg_spatial_config c = { .ir_seconds = 0.2f, .synchronous = 1, .fixed_budget = 1 };
    sg_spatial* sp = sg_spatial_create(&c);
    *direct = *room = 0;
    CHECK(sp != NULL, "the renderer");
    if (!sp) return;
    if (strength >= 0.0f) sg_spatial_set_strength(sp, strength, 1);
    const float t60[8] = { .6f, .6f, .6f, .6f, .6f, .6f, .6f, .6f }, pos[3] = { 0, 0, 2 };
    static float data[40 * 32], in[1600];
    float late[8];
    memset(data, 0, sizeof data);
    for (int b = 0; b < 8; b++) { late[b] = 0.002f; for (int i = 6; i < 40; i++) data[(i * 8 + b) * 4] = 0.004f; }
    sg_spatial_set_reverb(sp, t60, NULL, 0.05f);
    sg_spatial_voice_begin(sp, 0, 0, 1, 0);
    sg_spatial_voice_set(sp, 0, pos, 0.5f, 0.0f, 0.0);
    sg_spatial_path way = { .length_m = 2.0f, .dir = { 0, 0, 1 } };
    for (int b = 0; b < 8; b++) way.gain[b] = lets;
    sg_spatial_set_paths(sp, 0, 0, &way, 1);
    sg_spatial_set_reflections(sp, 0, 0, data, 40, 0.005f, late, 0.0);
    double now = 0;
    const float* ptr[SG_SPATIAL_SOURCES] = { in };
    for (int at = -48000; at < ROOM_FRAMES; at += 800) {      /* (a second for it to settle) */
        static float quiet[1600];
        sg_spatial_update(sp, now);
        now += 800.0 / 48000.0;
        in[0] = in[1] = at == 0 ? 1.0f : 0.0f;
        memset(quiet, 0, sizeof quiet);
        float* to = at < 0 ? quiet : out + at * 2;
        memset(to, 0, sizeof quiet);
        sg_spatial_process(sp, ptr, 800, to, NULL);
    }
    for (int i = 0; i < ROOM_FRAMES; i++) { const double e = (double)out[i * 2] * out[i * 2]; if (i < 1200) *direct += e; else if (i >= 2400) *room += e; }
    *direct = sqrt(*direct);
    *room = sqrt(*room);
    sg_spatial_destroy(sp);
}
static void how_strong_the_room_is(const char* assets)
{
    static float a[ROOM_FRAMES * 2], b[ROOM_FRAMES * 2];
    double d0, r0, d, r;
    click(-1, 1, a, &d0, &r0);
    CHECK(d0 > 1e-3 && r0 > 1e-3, "the click %g and the room %g are there", d0, r0);
    click(1, 1, b, &d, &r);
    CHECK(!memcmp(a, b, sizeof a), "strength 1 isn't the room as it was");
    click(0.25f, 1, b, &d, &r);
    CHECK(fabs(d / d0 - 1) < 0.02, "a quarter of the room: the click itself changed, %g", d / d0);
    CHECK(fabs(r / r0 - 0.25) < 0.02, "a quarter of the room is %g of it", r / r0);
    click(0, 1, b, &d, &r);
    CHECK(fabs(d / d0 - 1) < 0.02 && r / r0 < 1e-3, "no room: click %g, room %g", d / d0, r / r0);
    click(1, 0.01f, b, &d, &r);
    const double behind = d;
    click(0.25f, 0.01f, b, &d, &r);
    CHECK(fabs(20 * log10(d / behind) - 30) < 1.0, "behind a pillar, 40 dB: a quarter of them would be 30 dB louder, it is %.1f", 20 * log10(d / behind));
    click(0.25f, 0, b, &d, &r);
    CHECK(fabs(20 * log10(d / d0) + 15) < 1.0, "behind a wall: %.1f dB, 15 were meant", 20 * log10(d / d0));
    /* said by the game: eased, and what is no number changes nothing */
    const char* sounds[] = { NULL, "sounds/tone.wav" };
    sg_audio_desc desc = { assets, ".", sounds, 2, 2, 1.0f, 1 };
    desc.acoustics = 1;
    sg_audio* au = NULL;
    CHECK(sg_audio_create(&desc, &au) == SG_OK && au && sg_audio_spatial(au), "create");
    if (!au || !sg_audio_spatial(au)) return;
    sg_event e = { SG_AUDIO_EVENT_CONTROL, 4u, 0xFFFFFFFFu, 0, 0, 0, 0, 0.25f };
    for (int i = 0; i < 5; i++) sg_audio_update(au, 1.0 / 60);
    sg_audio_event(au, &e);
    sg_audio_update(au, 1.0 / 60);
    float s = sg_spatial_strength(sg_audio_spatial(au));
    CHECK(s < 0.95f && s > 0.3f, "one picture later %g: it is eased", s);
    for (int i = 0; i < 9; i++) sg_audio_update(au, 1.0 / 60);
    s = sg_spatial_strength(sg_audio_spatial(au));
    CHECK(fabsf(s - 0.25f) < 0.03f, "a sixth of a second later %g", s);
    e.w = NAN;
    sg_audio_event(au, &e);
    e.w = 1;
    sg_audio_event(au, &e);
    for (int i = 0; i < 60; i++) sg_audio_update(au, 1.0 / 60);
    s = sg_spatial_strength(sg_audio_spatial(au));
    CHECK(s == 1.0f, "a second later all of it again, exactly: %g", s);
    sg_audio_destroy(au);
}

/* A fight: 40 sounds within half a second, awake. The simulation hands its places to one-shots in turn, and with 48 voice slots there are 16 of them: until
   29 December 2026 each sound was cut off by the sixteenth after it. None may be cut now, for with the renderer's own places there is room for 48. */
static void nobody_is_cut(const char* assets)
{
    const char* sounds[] = { NULL, "sounds/tone.wav" };
    sg_audio_desc d = { assets, ".", sounds, 2, 2, 1.0f, 1 };
    d.voices = 48;
    d.acoustics = 1;
    d.hrtf = 1;
    sg_audio* a = NULL;
    CHECK(sg_audio_create(&d, &a) == SG_OK && a, "create (a fight)");
    if (!a) return;
    const float slow = 0.25f;                       /* long enough: nobody ends by itself meanwhile */
    uint32_t pitch;
    memcpy(&pitch, &slow, 4);
    const uint32_t reach = (2000u / 4u) << SG_AUDIO_RANGE_SHIFT;
    for (uint32_t k = 0; k < 40; k++) {
        const uint32_t place = 48u + k % 16u, gen = (k / 16u) & 7u;
        sg_event e = { SG_EVENT_SOUND, 1u | (place << SG_AUDIO_SLOT_SHIFT), reach | SG_AUDIO_ACOUSTIC | (gen << SG_AUDIO_ACOUSTIC_GEN_SHIFT), pitch, (float)((int)k - 20) * 5.0f, 0, 80, .3f };
        sg_audio_event(a, &e);
        if (k % 4 == 3) for (int i = 0; i < 3; i++) sg_audio_update(a, 1.0 / 60);
    }
    for (int i = 0; i < 12; i++) sg_audio_update(a, 1.0 / 60);     /* (whoever was cut has faded by now) */
    CHECK(sg_audio_active_voices(a) == 40, "of 40 sounds in a fight %u still sound", sg_audio_active_voices(a));
    sg_audio_destroy(a);
}

int main(int argc, char** argv)
{
    const char* assets = argc > 1 ? argv[1] : "fixtures";
    any_number_of_variants(assets);
    asleep_is_gone(assets, argc > 2 ? argv[2] : "capture_test.wav");
    nobody_is_cut(assets);
    how_strong_the_room_is(assets);
    const char* sounds[] = { NULL, "sounds/loop.sound", "sounds/shot.sound", "sounds/tone.wav", "missing.sound" };
    sg_audio_desc d = { assets, ".", sounds, 5, 2, 20.0f, 1 };
    sg_audio* a = NULL;
    CHECK(sg_audio_create(&d, &a) == SG_OK && a, "create");
    if (!a) return 1;

    /* Falloff: loop.sound (a copy of ../shaders ship_thruster.sound) has Distance 5000 and a curve through (0,1) (0.1,0.5) (0.35,0.14) (1,0). */
    float g0 = sg_audio_falloff(a, 1, 0.0f);
    float g1 = sg_audio_falloff(a, 1, 500.0f / 20.0f);   /* t = 0.1 */
    float g2 = sg_audio_falloff(a, 1, 1750.0f / 20.0f);  /* t = 0.35 */
    float g3 = sg_audio_falloff(a, 1, 6000.0f / 20.0f);  /* beyond range */
    CHECK(fabsf(g0 - 1.0f) < 1e-4f, "g0 %f", g0);
    CHECK(fabsf(g1 - 0.5f) < 1e-4f, "g1 %f", g1);
    CHECK(fabsf(g2 - 0.14f) < 1e-4f, "g2 %f", g2);
    CHECK(g3 == 0.0f, "g3 %f", g3);
    float prev = 2.0f; int mono = 1;
    for (int i = 0; i <= 100; i++) { float g = sg_audio_falloff(a, 1, i * 2.5f); if (g > prev + 1e-3f) mono = 0; prev = g; }
    CHECK(mono, "falloff not monotonic");
    CHECK(sg_audio_falloff(a, 4, 0.0f) == 0.0f, "missing sound should be invalid");

    /* Slots: first call primes (no one-shot), loop in slot 1 starts. */
    float slots[24] = { 0 };
    slots[0] = 2; slots[1] = 1; slots[2] = 1; slots[3] = 1; slots[7] = 5.0f;   /* slot 0: explosion one-shot, stamp 5 */
    slots[12] = 1; slots[13] = 3; slots[14] = 1; slots[15] = 1; slots[18] = 10; /* slot 1: thruster loop 10 units ahead */
    sg_audio_slots(a, slots, 2);
    sg_audio_update(a, 1.0 / 60);
    CHECK(sg_audio_active_voices(a) == 1, "after prime voices=%u (want loop only)", sg_audio_active_voices(a));
    slots[7] = 6.0f; /* new stamp → one-shot */
    sg_audio_slots(a, slots, 2);
    CHECK(sg_audio_active_voices(a) == 2, "after stamp voices=%u", sg_audio_active_voices(a));
    sg_audio_slots(a, slots, 2); /* same stamp: nothing new */
    CHECK(sg_audio_active_voices(a) == 2, "same stamp voices=%u", sg_audio_active_voices(a));
    slots[13] = 0; /* loop off */
    sg_audio_slots(a, slots, 2);
    for (int i = 0; i < 30; i++) sg_audio_update(a, 1.0 / 60);
    CHECK(sg_audio_active_voices(a) <= 1, "loop should be gone, voices=%u", sg_audio_active_voices(a));

    /* Events */
    sg_event ev = { SG_EVENT_SOUND, 3, SG_AUDIO_FLAT, 0, 0, 0, 0, 1 };
    uint32_t before = sg_audio_active_voices(a);
    sg_audio_event(a, &ev);
    CHECK(sg_audio_active_voices(a) == before + 1, "event voice");

    /* Stream */
    static float pcm[4800 * 2];
    for (int i = 0; i < 4800; i++) pcm[i * 2] = pcm[i * 2 + 1] = 0.1f * sinf(i * 0.05f);
    sg_audio_stream_push(a, pcm, 4800, 48000);
    CHECK(sg_audio_stream_queued(a) == 4800, "stream queued %u", sg_audio_stream_queued(a));

    /* a sound that comes from another file from now on (the sound room): its next play opens that one */
    sg_audio_stop_all(a);
    CHECK(sg_audio_replace(a, 3, "no/such/file.wav") == 1, "replace");
    sg_audio_event(a, &ev);
    CHECK(sg_audio_active_voices(a) == 0, "the new path is what is opened (voices %u)", sg_audio_active_voices(a));
    char own[1200];
    snprintf(own, sizeof own, "%s/sounds/tone.wav", assets);
    CHECK(sg_audio_replace(a, 3, own) == 1, "replace again");
    sg_audio_event(a, &ev);
    CHECK(sg_audio_active_voices(a) == 1, "the replaced sound plays (voices %u)", sg_audio_active_voices(a));
    CHECK(!sg_audio_replace(a, 0, own) && !sg_audio_replace(a, 99, own), "no such sound");

    sg_audio_stop_all(a);
    CHECK(sg_audio_active_voices(a) == 0, "stop_all voices=%u", sg_audio_active_voices(a));

    /* Voice slots (GPU# Sound.Loop / Loop2D / PlayVoice / Stop): a loop follows its records and fades out without them */
    {
        float vol = 0;
        float half = 0.5f, pitch = 1.0f;
        uint32_t pbits; memcpy(&pbits, &pitch, 4);
        sg_event lp = { SG_AUDIO_EVENT_LOOP, 3u | (3u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_FLAT, pbits, 0, 0, 0, half };
        sg_audio_event(a, &lp);
        CHECK(sg_audio_voice_looping(a, 3, &vol) && fabsf(vol - 0.5f) < 1e-4f, "loop2d starts (volume %f)", vol);
        for (int i = 0; i < 30; i++) { if (i % 2 == 0) sg_audio_event(a, &lp); sg_audio_update(a, 1.0 / 144); }   /* 60 Hz records, 144 fps */
        CHECK(sg_audio_voice_looping(a, 3, NULL), "loop refreshed every other frame keeps playing");
        sg_audio_event(a, &lp);
        sg_audio_update(a, 0.3);   /* one long frame right after a record */
        CHECK(sg_audio_voice_looping(a, 3, NULL), "a long frame doesn't cut a refreshed loop");
        for (int i = 0; i < 6; i++) sg_audio_update(a, 1.0 / 60);   /* (SG_AUDIO_LOOP_UPDATES: so many updates and a tenth of a second) */
        CHECK(!sg_audio_voice_looping(a, 3, NULL), "loop without records fades out");
        for (int i = 0; i < 30; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == 0, "faded loop released, voices=%u", sg_audio_active_voices(a));

        lp.w = 0.8f;
        sg_audio_event(a, &lp);
        CHECK(sg_audio_voice_looping(a, 3, &vol) && fabsf(vol - 0.8f) < 1e-4f, "loop volume follows (%f)", vol);
        lp.w = 0.0f;
        sg_audio_event(a, &lp);
        CHECK(!sg_audio_voice_looping(a, 3, NULL), "volume 0 stops the loop");

        /* positional loop with a range: 800 units ahead of 1600 = (1600 / 20) / 800 = 0.1 */
        const uint32_t range1600 = (uint32_t)(1600.0f / SG_AUDIO_RANGE_UNIT) << SG_AUDIO_RANGE_SHIFT;
        sg_event pl = { SG_AUDIO_EVENT_LOOP, 3u | (5u << SG_AUDIO_SLOT_SHIFT), range1600, pbits, 0, 0, 800, 1 };
        sg_audio_event(a, &pl);
        CHECK(sg_audio_voice_looping(a, 5, &vol) && fabsf(vol - 0.1f) < 1e-3f, "positional loop attenuated by range (%f)", vol);
        sg_event st = { SG_AUDIO_EVENT_STOP, 5, 0, 0, 0, 0, 0, 0.1f };
        sg_audio_event(a, &st);
        CHECK(!sg_audio_voice_looping(a, 5, NULL), "stop event stops the loop");

        /* slot -1: a loop, a slot's one-shot and one without a slot, all of them end */
        sg_event whole[4] = { { SG_AUDIO_EVENT_LOOP, 3u | (5u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_FLAT, pbits, 0, 0, 0, 1 }, { SG_EVENT_SOUND, 3u | (7u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_SLOT | SG_AUDIO_FLAT, pbits, 0, 0, 0, 1 },
            { SG_EVENT_SOUND, 3u, SG_AUDIO_FLAT, pbits, 0, 0, 0, 1 }, { SG_AUDIO_EVENT_STOP, SG_AUDIO_STOP_ALL, 0, 0, 0, 0, 0, 0.05f } };
        for (int i = 0; i < 3; i++) sg_audio_event(a, &whole[i]);
        CHECK(sg_audio_active_voices(a) >= 3, "three play (%u)", sg_audio_active_voices(a));
        sg_audio_event(a, &whole[3]);
        CHECK(!sg_audio_voice_looping(a, 5, NULL), "stop all: the loop");
        for (int i = 0; i < 30; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == 0, "stop all: nothing plays (%u)", sg_audio_active_voices(a));

        /* a slot one-shot replaces the slot's last one, and stop cuts it */
        for (int i = 0; i < 30; i++) sg_audio_update(a, 1.0 / 60);
        uint32_t v0 = sg_audio_active_voices(a);
        sg_event so = { SG_EVENT_SOUND, 3u | (7u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_SLOT | SG_AUDIO_FLAT, pbits, 0, 0, 0, 1 };
        sg_audio_event(a, &so);
        CHECK(sg_audio_active_voices(a) == v0 + 1, "slot one-shot plays");
        sg_audio_event(a, &so);
        for (int i = 0; i < 6; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == v0 + 1, "slot one-shot replaced the previous one (voices %u)", sg_audio_active_voices(a));
        st.a = 7;
        sg_audio_event(a, &st);
        for (int i = 0; i < 20; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == v0, "stop cut the slot one-shot (voices %u)", sg_audio_active_voices(a));

        /* a slot one-shot that is followed: placed again by where its source is now, with the range it began with */
        sg_event sp = { SG_EVENT_SOUND, 3u | (9u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_SLOT | range1600, pbits, 0, 0, 800, 1 };
        sg_audio_event(a, &sp);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && fabsf(vol - 0.1f) < 1e-3f, "a slot one-shot 800 off begins at 0.1 (%f)", vol);
        sg_event fo = { SG_AUDIO_EVENT_SHAPE, 9u, 1u, 0, 0, 0, 160, 0 };
        sg_audio_event(a, &fo);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && fabsf(vol - 0.5f) < 1e-3f, "followed to 160 off it is at 0.5 (%f)", vol);
        fo.z = 2000;
        sg_audio_event(a, &fo);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && vol == 0.0f, "followed past its range it is silent (%f)", vol);
        fo.z = 80;
        fo.b = 1u | (15u << SG_AUDIO_HIDDEN_SHIFT);
        sg_audio_event(a, &fo);
        for (int i = 0; i < 3; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && fabsf(vol - SG_AUDIO_HIDDEN_GAIN) < 0.01f, "next to it but wholly hidden: what gets through (%f)", vol);
        /* and told a volume: eased to, a third of the way a record */
        fo.b = 1u; fo.z = 160; fo.w = 0.5f;
        sg_audio_event(a, &fo);
        for (int i = 0; i < 3; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && vol < 0.5f - 0.01f && vol > 0.25f + 0.01f, "a followed volume is eased to (%f after one record)", vol);
        for (int i = 0; i < 14; i++) sg_audio_event(a, &fo);
        for (int i = 0; i < 3; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_voice_shot(a, 9, &vol) && fabsf(vol - 0.25f) < 0.005f, "and reached: half its volume at half its level by distance (%f)", vol);
        st.a = 9;
        sg_audio_event(a, &st);
        for (int i = 0; i < 20; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(!sg_audio_voice_shot(a, 9, NULL), "stopped");

        /* range attenuation of plain files, front/back; a .sound file keeps its own curve */
        float g_near = sg_audio_gain_at(a, 3, 0, 0, 50, 1600), g_far = sg_audio_gain_at(a, 3, 0, 0, 1600, 1600);
        float g_mid = sg_audio_gain_at(a, 3, 0, 0, 400, 1600), g_back = sg_audio_gain_at(a, 3, 0, 0, -400, 1600);
        float g_none = sg_audio_gain_at(a, 3, 0, 0, 5000, 0);
        CHECK(fabsf(g_near - 1) < 1e-4f && g_far == 0 && fabsf(g_mid - 0.2f) < 1e-4f && fabsf(g_none - 1) < 1e-4f,
              "range gains near %f mid %f far %f none %f", g_near, g_mid, g_far, g_none);
        CHECK(fabsf(g_back / g_mid - 0.71f) < 0.01f, "behind the listener -3 dB (%f)", g_back / g_mid);
        float g_curve = sg_audio_gain_at(a, 1, 0, 0, 500.0f / 20.0f, 10);
        CHECK(fabsf(g_curve - sg_audio_gain_at(a, 1, 0, 0, 500.0f / 20.0f, 0)) < 1e-4f && g_curve > 0, "a .sound falloff curve wins over range (%f)", g_curve);

        /* decoded once: tone.wav played many times is one cached file */
        uint32_t c0 = sg_audio_cached_files(a);
        sg_event one = { SG_EVENT_SOUND, 3, SG_AUDIO_FLAT, 0, 0, 0, 0, 1 };
        for (int i = 0; i < 5; i++) { sg_audio_event(a, &one); for (int f = 0; f < 40; f++) sg_audio_update(a, 1.0 / 60); }
        CHECK(c0 >= 1 && sg_audio_cached_files(a) == c0, "decoded files cached: %u, after 5 more plays %u", c0, sg_audio_cached_files(a));

        /* channels (Sound.Play2D( id, volume, pitch, channel )): a new one-shot on a channel cuts the channel's last
           one within 60 ms, other channels and channel 0 don't */
        sg_audio_stop_all(a);
        sg_event ch = { SG_EVENT_SOUND, 3u | (2u << SG_AUDIO_SLOT_SHIFT), SG_AUDIO_FLAT | SG_AUDIO_CHANNEL, 0, 0, 0, 0, 1 };
        sg_audio_event(a, &ch);
        sg_audio_event(a, &ch);
        CHECK(sg_audio_active_voices(a) == 2, "second play on channel 2 starts (voices %u)", sg_audio_active_voices(a));
        for (int i = 0; i < 7; i++) sg_audio_update(a, 1.0 / 60);   /* 117 ms: the 60 ms fade is over */
        CHECK(sg_audio_active_voices(a) == 1, "the first play on channel 2 was cut (voices %u)", sg_audio_active_voices(a));
        ch.a = 3u | (5u << SG_AUDIO_SLOT_SHIFT);
        sg_audio_event(a, &ch);
        for (int i = 0; i < 7; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == 2, "a play on channel 5 leaves channel 2 alone (voices %u)", sg_audio_active_voices(a));
        ch.a = 3u;   /* channel 0: fire and forget */
        sg_audio_event(a, &ch);
        sg_audio_event(a, &ch);
        for (int i = 0; i < 7; i++) sg_audio_update(a, 1.0 / 60);
        CHECK(sg_audio_active_voices(a) == 4, "channel 0 plays overlap (voices %u)", sg_audio_active_voices(a));
    }
    sg_audio_stop_all(a);
    sg_audio_destroy(a);

    /* preload: every listed file decoded at create */
    {
        sg_audio_desc pd = { assets, ".", sounds, 5, 0, 20.0f, 1, NULL, 0, 1 };
        sg_audio* p = NULL;
        CHECK(sg_audio_create(&pd, &p) == SG_OK && p, "create (preload)");
        if (p) {
            uint32_t n = sg_audio_cached_files(p);
            CHECK(n >= 3, "preload decoded %u files (loop, shot, tone)", n);
            sg_event one = { SG_EVENT_SOUND, 3, SG_AUDIO_FLAT, 0, 0, 0, 0, 1 };
            sg_audio_event(p, &one);
            CHECK(sg_audio_cached_files(p) == n, "a play after the preload decodes nothing new");
            sg_audio_destroy(p);
        }
    }

    /* Two streams mixed + capture: the WAV holds exactly dt x rate frames of their sum, paced by sg_audio_update. */
    {
        const char* wav = argc > 2 ? argv[2] : "capture_test.wav";
        sg_audio_desc cd = { assets, ".", NULL, 0, 0, 1.0f, 1, wav };
        sg_audio* c = NULL;
        CHECK(sg_audio_create(&cd, &c) == SG_OK && c, "create (capture)");
        if (c) {
            CHECK(sg_audio_is_live(c), "a capture counts as live");
            CHECK(sg_audio_sample_rate(c) == 48000, "rate %u", sg_audio_sample_rate(c));
            static float s0[4800 * 2], s1[4800 * 2];
            for (int i = 0; i < 4800; i++) {
                s0[i * 2] = s0[i * 2 + 1] = 0.25f;                                   /* Sound pass stream: DC */
                s1[i * 2] = 0.5f * sinf(i * 0.0575958f); s1[i * 2 + 1] = -s1[i * 2];  /* component stream: 440 Hz */
            }
            sg_audio_stream_push_ex(c, SG_AUDIO_STREAM_SOUND_PASS, s0, 4800, 48000);
            sg_audio_stream_push_ex(c, SG_AUDIO_STREAM_COMPONENTS, s1, 4800, 48000);
            CHECK(sg_audio_stream_queued_ex(c, SG_AUDIO_STREAM_COMPONENTS) == 4800, "component stream queued");
            for (int f = 0; f < 6; f++) sg_audio_update(c, 1.0 / 144.0);   /* 2000 frames */
            CHECK(sg_audio_stream_queued_ex(c, SG_AUDIO_STREAM_COMPONENTS) == 2800, "consumed by the capture: %u left",
                  sg_audio_stream_queued_ex(c, SG_AUDIO_STREAM_COMPONENTS));
            sg_audio_destroy(c);
            FILE* fp = fopen(wav, "rb");
            CHECK(fp != NULL, "capture file");
            if (fp) {
                static unsigned char buf[44 + 2000 * 8 + 64];
                size_t got = fread(buf, 1, sizeof buf, fp);
                fclose(fp);
                uint32_t data = 0;
                memcpy(&data, buf + 40, 4);
                CHECK(got == 44 + 2000 * 8 && data == 2000 * 8 && !memcmp(buf, "RIFF", 4), "wav size %zu data %u", got, data);
                float worst = 0;
                /* (miniaudio's sound nodes start one frame late; the master limiter delays the mix by its look-ahead) */
                const int lag = 1 + (int)SG_AUDIO_LIMITER_DELAY;
                for (int i = lag; i < 2000 && got >= 44 + 2000 * 8; i++) {
                    float l, r;
                    memcpy(&l, buf + 44 + i * 8, 4);
                    memcpy(&r, buf + 48 + i * 8, 4);
                    int k = i - lag;
                    float el = fabsf(l - (s0[k * 2] + s1[k * 2])), er = fabsf(r - (s0[k * 2 + 1] + s1[k * 2 + 1]));
                    if (el > worst) worst = el;
                    if (er > worst) worst = er;
                }
                CHECK(worst < 1e-3f, "captured mix differs from the streams' sum by %f", worst);
            }
        }
    }

    /* Master limiter: two loud one-shots on top of each other stay at or under -1 dBFS; a quiet mix is bit-identical
       to the mix without the limiter (delayed by its look-ahead) */
    {
        float loud_on = 0, loud_off = 0, gain = 1;
        int same = 1, samples = 0;
        static float on_q[2 * 9600], off_q[2 * 9600];
        for (int pass = 0; pass < 4; pass++) {
            int limiter = pass % 2 == 0, loud = pass < 2;
            char wav[1100];
            snprintf(wav, sizeof wav, "%s.lim%d.wav", argc > 2 ? argv[2] : "capture_test.wav", pass);
            sg_audio_desc ld = { assets, ".", sounds, 5, 0, 20.0f, 1, wav, 0, 1, !limiter };
            sg_audio* c = NULL;
            CHECK(sg_audio_create(&ld, &c) == SG_OK && c, "create (limiter pass %d)", pass);
            if (!c) continue;
            sg_event shot = { SG_EVENT_SOUND, 3, SG_AUDIO_FLAT, 0, 0, 0, 0, loud ? 3.0f : 0.15f };
            sg_audio_event(c, &shot);
            if (loud) sg_audio_event(c, &shot);   /* the same sound twice, in phase */
            for (int f = 0; f < 12; f++) sg_audio_update(c, 1.0 / 60.0);   /* 9600 frames */
            if (limiter && loud) gain = sg_audio_limiter_min_gain(c);
            sg_audio_destroy(c);
            FILE* fp = fopen(wav, "rb");
            CHECK(fp != NULL, "limiter capture %d", pass);
            if (!fp) continue;
            static unsigned char b[44 + 9600 * 8];
            size_t got = fread(b, 1, sizeof b, fp);
            fclose(fp);
            int n = got > 44 ? (int)((got - 44) / 4) : 0;
            float peak = 0;
            for (int i = 0; i < n; i++) {
                float v;
                memcpy(&v, b + 44 + i * 4, 4);
                if (fabsf(v) > peak) peak = fabsf(v);
                if (!loud && i < 2 * 9600) (limiter ? on_q : off_q)[i] = v;
            }
            if (loud) { if (limiter) loud_on = peak; else loud_off = peak; }
            if (!loud && !limiter) samples = n;
        }
        CHECK(loud_off > 1.0f, "without the limiter the two shots clip (peak %f)", loud_off);
        CHECK(loud_on <= SG_AUDIO_LIMITER_CEILING + 1e-6f && loud_on > 0.8f && gain < 0.7f,
              "limited to -1 dBFS: peak %f (%.2f dBFS), lowest gain %f", loud_on, 20 * log10f(loud_on), gain);
        const int lagf = (int)SG_AUDIO_LIMITER_DELAY;
        float quiet_peak = 0;
        for (int i = 0; i + 2 * lagf < samples && i < 2 * 9600 - 2 * lagf; i++) {
            if (on_q[i + 2 * lagf] != off_q[i]) same = 0;
            if (fabsf(off_q[i]) > quiet_peak) quiet_peak = fabsf(off_q[i]);
        }
        CHECK(same && quiet_peak > 0.01f, "a quiet mix passes the limiter bit-identical (peak %f, delayed %d frames)", quiet_peak, lagf);
    }
    printf(failures ? "audio tests: %d FAILED\n" : "audio tests: all passed\n", failures);
    return failures ? 1 : 0;
}
