/*
 * sgpu_perf.glsl: what a frame costs, for a page of the game itself (GPU#: Perf; src/game/perf.c fills it). It lies in the
 * UI buffer (header word 37: where, 38: how many words). Display data only: another machine has other numbers.
 */
#ifndef SGPU_PERF_GLSL
#define SGPU_PERF_GLSL 1

#include "sgpu_ui.glsl"

#define SG_PERF_HEADER 16u
#define SG_PERF_RING   256u
#define SG_PERF_FRAME  5u     /* whole, gpu, cpu, wait (ms), measured part by part */
#define SG_PERF_PART   16u    /* length of its name, ms, most, -, the name */

uint  sgPerfW(uint i) { uint b = sg_ui[37]; return b != 0u && i < sg_ui[38] ? sg_ui[b + i] : 0u; }
float sgPerfF(uint i) { return uintBitsToFloat(sgPerfW(i)); }

/* 0 off, 1 the frames, 2 the parts too. It may be said every frame: only a change is sent */
void  sgPerfWatch(int what) { if (int(sgPerfW(0u)) != clamp(what, 0, 2)) sgEmit(1129u, uint(clamp(what, 0, 2)), 0u, 0u, vec4(0.0)); }
int   sgPerfFrames() { return int(sgPerfW(2u)); }
/* back: 0 is the newest frame that is whole. which: 0 the whole frame, 1 GPU, 2 CPU, 3 the CPU's waiting (ms), 4: 1 when its parts were measured (that costs a little: leave it out of a curve) */
float sgPerfFrame(int back, int which)
{
    if (back < 0 || back >= sgPerfFrames() || which < 0 || which > 4) return 0.0;
    uint at = SG_PERF_HEADER + ((sgPerfW(1u) - 4u - uint(back)) & (SG_PERF_RING - 1u)) * SG_PERF_FRAME + uint(which);   /* (the last three have no GPU time yet) */
    return which == 4 ? float(sgPerfW(at)) : sgPerfF(at);
}
int   sgPerfCount() { return int(sgPerfW(3u)); }
int   sgPerfAll()   { return int(sgPerfW(4u)); }
float sgPerfTotal() { return sgPerfF(5u); }
uint  sgPerfRow(int i) { return SG_PERF_HEADER + SG_PERF_RING * SG_PERF_FRAME + uint(i) * SG_PERF_PART; }
float sgPerfMs(int i)   { return i >= 0 && i < sgPerfCount() ? sgPerfF(sgPerfRow(i) + 1u) : 0.0; }
float sgPerfMost(int i) { return i >= 0 && i < sgPerfCount() ? sgPerfF(sgPerfRow(i) + 2u) : 0.0; }
SgText sgPerfName(int i)
{
    SgText t = sgTextEmpty();
    if (i < 0 || i >= sgPerfCount()) return t;
    uint r = sgPerfRow(i), len = min(sgPerfW(r), 48u);
    for (uint k = 0u; k < len; k++) sgTextPut(t, (sgPerfW(r + 4u + (k >> 2u)) >> ((k & 3u) * 8u)) & 0xFFu);
    return t;
}
/* which: 0 KB in a second, 1 KB out, 2 input delay (ticks), 3 lost (0..1) */
float sgPerfNet(int which) { return which >= 0 && which < 4 ? sgPerfF(8u + uint(which)) : 0.0; }

#endif
