/*
 * sgpu_audio.glsl — the OnAudio API of GPU components (src/components/README.md, "OnAudio"). Included by every
 * generated component program after its prefix, so a file compiles the same way into each of them; the helpers do
 * real work only in OnAudio programs (SG_COMP_AUDIO, comp_codegen.c comp_audio_code) and are stubs elsewhere.
 * Everything is in s&box space (inches, X forward, Y left, Z up).
 *
 *   vec2 OnAudio(float t)        a stereo sample (left, right) of this instance at audio time t (seconds since play)
 *   float sgOsc(int k, float hz) phase (cycles, 0..1) of this instance's oscillator k (0..3) running at hz: continuous
 *                                across blocks and frequency changes, e.g. sin(6.2831853 * sgOsc(0, 440.0))
 *   float sgAudioNoise()         white noise in -1..1 (deterministic per sample, instance and call)
 *   vec2 sgAudioPan(vec3 pos)    equal-power (left, right) gains for a source at pos (cos/sin: 0.707 each in front)
 *   float sgAudioFalloff(vec3 pos, float range)  (1 - d / range)^2, 0 beyond range (inches)
 *   vec2 sgAudioAt(vec3 pos, float mono, float range)  mono * sqrt(2) * pan * falloff: a positioned voice
 *   vec3 sgAudioListenerPosition(), vec4 sgAudioListenerRotation()   the game camera (blended across the block)
 *   float sgAudioRate()          samples per second;  uint sgAudioFrame()  absolute sample index
 */
#ifndef SGPU_AUDIO_GLSL
#define SGPU_AUDIO_GLSL 1

#define SG_AUDIO_FIRST 1u   /* push flags: the first type of the block writes the mix instead of adding to it */
#define SG_AUDIO_BLEND 2u   /* the aux/listener records of the previous block are valid */

#ifdef SG_COMP_AUDIO
layout(push_constant) uniform SgAudioPush {
    uvec2 mix;        /* vec2 per sample of the block */
    uvec2 aux;        /* SgAudioAux [2][capacity] */
    uvec2 prev;       /* the previous block's copy of the instance buffer (0 = none) */
    uvec2 glob;       /* SgAudioListener [2] */
    uint  frames;     /* samples in this block */
    uint  flags;      /* SG_AUDIO_* */
    uint  side;       /* aux/listener half read (0/1); the other one is written */
    uint  capacity;   /* aux records per half */
    uint  cursor;     /* absolute sample index of sample 0 (low 32 bits) */
    float rate;       /* samples per second */
    float t0;         /* seconds at sample 0 */
    float pad;
} sg_ap;
struct SgAudioAux { vec4 phase; vec4 freq; vec4 pos; uvec4 meta; };   /* meta: entity, valid */
struct SgAudioListener { vec4 pos; vec4 rot; };                       /* s&box space; pos.w = valid */
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgAudioAuxBuf { SgAudioAux v[]; };
layout(buffer_reference, std430, buffer_reference_align = 16) buffer SgAudioListenerBuf { SgAudioListener v[]; };
layout(buffer_reference, std430, buffer_reference_align = 8) buffer SgAudioMix { vec2 v[]; };

uint  _sgAudioI;          /* sample within the block */
float _sgAudioBlend;      /* 0 at the block's first sample .. (n-1)/n at its last: previous -> current values */
uint  _sgAudioCalls;
vec3  _sgAudioLP;
vec4  _sgAudioLR;
float _sgOscP[4], _sgOscF[4], _sgOscNP[4], _sgOscNF[4];

void _sgAudioListenerNow(out vec3 p, out vec4 r)
{
#ifdef SGPU_SCENE_GLSL
    p = sgToSbox(sg_camera.position.xyz);
    r = normalize(sgQuatToSbox(sg_camera.rotation));
#else
    p = vec3(0.0);
    r = vec4(0.0, 0.0, 0.0, 1.0);
#endif
}

void _sgAudioBegin(uint i)
{
    _sgAudioI = i;
    _sgAudioBlend = float(i) / float(max(sg_ap.frames, 1u));
    _sgAudioCalls = 0u;
    vec3 p; vec4 r;
    _sgAudioListenerNow(p, r);
    SgAudioListener l = SgAudioListenerBuf(sg_ap.glob).v[sg_ap.side];
    if ((sg_ap.flags & SG_AUDIO_BLEND) != 0u && l.pos.w > 0.5) {
        p = mix(l.pos.xyz, p, _sgAudioBlend);
        vec4 q = dot(l.rot, r) < 0.0 ? -l.rot : l.rot;
        r = normalize(mix(q, r, _sgAudioBlend));
    }
    _sgAudioLP = p;
    _sgAudioLR = r;
}

void _sgAudioListenerStore()
{
    vec3 p; vec4 r;
    _sgAudioListenerNow(p, r);
    SgAudioListenerBuf(sg_ap.glob).v[1u - sg_ap.side] = SgAudioListener(vec4(p, 1.0), r);
}

void _sgAudioOscLoad(vec4 phase, vec4 freq)
{
    for (int k = 0; k < 4; k++) { _sgOscP[k] = phase[k]; _sgOscF[k] = freq[k]; _sgOscNP[k] = phase[k]; _sgOscNF[k] = freq[k]; }
    _sgAudioCalls = 0u;
}
vec4 _sgAudioOscNextPhase() { return vec4(_sgOscNP[0], _sgOscNP[1], _sgOscNP[2], _sgOscNP[3]); }
vec4 _sgAudioOscNextFreq() { return vec4(_sgOscNF[0], _sgOscNF[1], _sgOscNF[2], _sgOscNF[3]); }

/* phase (cycles) at this sample: the frequency ramps linearly from the one the previous block ended with (trapezoid
   integral), so pitch changes never jump the phase; the block's last sample stores where the next block starts */
float sgOsc(int k, float hz)
{
    k = clamp(k, 0, 3);
    float f0 = _sgOscF[k] < 0.0 ? hz : _sgOscF[k];
    float ph = fract(_sgOscP[k] + (f0 + hz) * 0.5 * float(_sgAudioI) / sg_ap.rate);
    if (_sgAudioI + 1u == sg_ap.frames) { _sgOscNP[k] = fract(ph + hz / sg_ap.rate); _sgOscNF[k] = hz; }
    return ph;
}

float sgAudioNoise()
{
    uint h = (sg_ap.cursor + _sgAudioI) * 747796405u + _sgIndex * 2891336453u + (_sgAudioCalls++) * 1664525u + 1013904223u;
    h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
    return float(h) * (2.0 / 4294967295.0) - 1.0;
}
float sgAudioRate() { return sg_ap.rate; }
uint  sgAudioFrame() { return sg_ap.cursor + _sgAudioI; }
vec3  sgAudioListenerPosition() { return _sgAudioLP; }
vec4  sgAudioListenerRotation() { return _sgAudioLR; }
#else
float sgOsc(int k, float hz) { return 0.0; }
float sgAudioNoise() { return 0.0; }
float sgAudioRate() { return 48000.0; }
uint  sgAudioFrame() { return 0u; }
vec3  sgAudioListenerPosition() { return vec3(0.0); }
vec4  sgAudioListenerRotation() { return vec4(0.0, 0.0, 0.0, 1.0); }
#endif

vec2 sgAudioPan(vec3 pos)
{
    vec3 d = pos - sgAudioListenerPosition();
    float len = length(d);
    float p = len > 1e-3 ? clamp(dot(d / len, -sgLeft(sgAudioListenerRotation())), -1.0, 1.0) : 0.0;   /* +1 = right */
    float a = (p + 1.0) * 0.78539816;
    return vec2(cos(a), sin(a));
}
float sgAudioFalloff(vec3 pos, float range)
{
    float x = clamp(distance(pos, sgAudioListenerPosition()) / max(range, 1e-3), 0.0, 1.0);
    return (1.0 - x) * (1.0 - x);
}
vec2 sgAudioAt(vec3 pos, float mono, float range) { return mono * 1.41421356 * sgAudioPan(pos) * sgAudioFalloff(pos, range); }

#endif
