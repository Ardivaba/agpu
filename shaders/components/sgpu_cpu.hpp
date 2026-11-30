// sgpu_cpu.hpp — what a CPU component's code is compiled against (src/components/comp_cpu.c).
//
// A CPU component is the same component source as a GPU one (GLSL, written by hand or generated from GPU#), compiled
// as C++ into a library the runtime loads. This header is the GLSL it needs: the vector types with their operators
// and swizzles, the built-in functions, and the engine helpers a standalone component uses (rotations, time, keys).
// Everything is in the global namespace, as in GLSL. comp_cpu.c prepares the source first: float literals get an `f`,
// `inout T x` / `out T x` become `T& x`, and each type's code goes into its own namespace.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstring>

typedef unsigned int uint;

struct vec2; struct vec3; struct vec4;

// a swizzle: N components of the vector it lives in (a union member), read as and assigned from the N-vector V
template <class V, int N, int A, int B> struct sg_sw2 {
    float d[N];   // N: the components of the vector this is a member of, so the union stays that size
    operator V() const { return V(d[A], d[B]); }
    sg_sw2& operator=(const V& v) { float a = v.x, b = v.y; d[A] = a; d[B] = b; return *this; }
    sg_sw2& operator=(const sg_sw2& o) { V v = o; return *this = v; }
    template <int M, int C, int D> sg_sw2& operator=(const sg_sw2<V, M, C, D>& o) { V v = o; return *this = v; }
    sg_sw2& operator+=(const V& v) { return *this = V(*this) + v; }
    sg_sw2& operator-=(const V& v) { return *this = V(*this) - v; }
    sg_sw2& operator*=(const V& v) { return *this = V(*this) * v; }
    sg_sw2& operator*=(float s) { return *this = V(*this) * s; }
    sg_sw2& operator/=(float s) { return *this = V(*this) / s; }
};
template <class V, int N, int A, int B, int C> struct sg_sw3 {
    float d[N];
    operator V() const { return V(d[A], d[B], d[C]); }
    sg_sw3& operator=(const V& v) { float a = v.x, b = v.y, c = v.z; d[A] = a; d[B] = b; d[C] = c; return *this; }
    sg_sw3& operator=(const sg_sw3& o) { V v = o; return *this = v; }
    template <int M, int E, int F, int G> sg_sw3& operator=(const sg_sw3<V, M, E, F, G>& o) { V v = o; return *this = v; }
    sg_sw3& operator+=(const V& v) { return *this = V(*this) + v; }
    sg_sw3& operator-=(const V& v) { return *this = V(*this) - v; }
    sg_sw3& operator*=(const V& v) { return *this = V(*this) * v; }
    sg_sw3& operator*=(float s) { return *this = V(*this) * s; }
    sg_sw3& operator/=(float s) { return *this = V(*this) / s; }
};

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wgnu-anonymous-struct"
#pragma clang diagnostic ignored "-Wnested-anon-types"

struct vec2 {
    union {
        struct { float x, y; };
        struct { float r, g; };
        sg_sw2<vec2, 2, 0, 1> xy; sg_sw2<vec2, 2, 1, 0> yx; sg_sw2<vec2, 2, 0, 0> xx; sg_sw2<vec2, 2, 1, 1> yy;
    };
    vec2() : x(0), y(0) {}
    explicit vec2(float s) : x(s), y(s) {}
    vec2(float a, float b) : x(a), y(b) {}
    vec2(const vec2& o) : x(o.x), y(o.y) {}
    vec2& operator=(const vec2& o) { x = o.x; y = o.y; return *this; }
    inline explicit vec2(const vec3& v);
    inline explicit vec2(const vec4& v);
    float& operator[](int i) { return (&x)[i]; }
    float operator[](int i) const { return (&x)[i]; }
};

struct vec3 {
    union {
        struct { float x, y, z; };
        struct { float r, g, b; };
        sg_sw2<vec2, 3, 0, 1> xy; sg_sw2<vec2, 3, 0, 2> xz; sg_sw2<vec2, 3, 1, 2> yz; sg_sw2<vec2, 3, 1, 0> yx; sg_sw2<vec2, 3, 2, 0> zx; sg_sw2<vec2, 3, 2, 1> zy;
        sg_sw2<vec2, 3, 0, 1> rg;
        sg_sw3<vec3, 3, 0, 1, 2> xyz; sg_sw3<vec3, 3, 0, 2, 1> xzy; sg_sw3<vec3, 3, 1, 0, 2> yxz; sg_sw3<vec3, 3, 1, 2, 0> yzx;
        sg_sw3<vec3, 3, 2, 0, 1> zxy; sg_sw3<vec3, 3, 2, 1, 0> zyx; sg_sw3<vec3, 3, 0, 1, 2> rgb; sg_sw3<vec3, 3, 2, 1, 0> bgr;
    };
    vec3() : x(0), y(0), z(0) {}
    explicit vec3(float s) : x(s), y(s), z(s) {}
    vec3(float a, float b, float c) : x(a), y(b), z(c) {}
    vec3(const vec2& v, float c) : x(v.x), y(v.y), z(c) {}
    vec3(float a, const vec2& v) : x(a), y(v.x), z(v.y) {}
    vec3(const vec3& o) : x(o.x), y(o.y), z(o.z) {}
    vec3& operator=(const vec3& o) { x = o.x; y = o.y; z = o.z; return *this; }
    inline explicit vec3(const vec4& v);
    float& operator[](int i) { return (&x)[i]; }
    float operator[](int i) const { return (&x)[i]; }
};

struct vec4 {
    union {
        struct { float x, y, z, w; };
        struct { float r, g, b, a; };
        sg_sw2<vec2, 4, 0, 1> xy; sg_sw2<vec2, 4, 0, 2> xz; sg_sw2<vec2, 4, 1, 2> yz; sg_sw2<vec2, 4, 2, 3> zw; sg_sw2<vec2, 4, 0, 3> xw; sg_sw2<vec2, 4, 1, 0> yx;
        sg_sw2<vec2, 4, 0, 1> rg;
        sg_sw3<vec3, 4, 0, 1, 2> xyz; sg_sw3<vec3, 4, 1, 2, 3> yzw; sg_sw3<vec3, 4, 0, 2, 1> xzy; sg_sw3<vec3, 4, 2, 1, 0> zyx; sg_sw3<vec3, 4, 0, 1, 2> rgb;
        sg_sw3<vec3, 4, 1, 0, 2> yxz; sg_sw3<vec3, 4, 2, 0, 1> zxy; sg_sw3<vec3, 4, 1, 2, 0> yzx;
    };
    vec4() : x(0), y(0), z(0), w(0) {}
    explicit vec4(float s) : x(s), y(s), z(s), w(s) {}
    vec4(float a, float b, float c, float d) : x(a), y(b), z(c), w(d) {}
    vec4(const vec3& v, float d) : x(v.x), y(v.y), z(v.z), w(d) {}
    vec4(float a, const vec3& v) : x(a), y(v.x), z(v.y), w(v.z) {}
    vec4(const vec2& a, const vec2& b) : x(a.x), y(a.y), z(b.x), w(b.y) {}
    vec4(const vec2& a, float c, float d) : x(a.x), y(a.y), z(c), w(d) {}
    vec4(const vec4& o) : x(o.x), y(o.y), z(o.z), w(o.w) {}
    vec4& operator=(const vec4& o) { x = o.x; y = o.y; z = o.z; w = o.w; return *this; }
    float& operator[](int i) { return (&x)[i]; }
    float operator[](int i) const { return (&x)[i]; }
};

#pragma clang diagnostic pop

static_assert(sizeof(vec2) == 8 && sizeof(vec3) == 12 && sizeof(vec4) == 16, "the vectors are their components (component records, SgCpuFrame)");
inline vec2::vec2(const vec3& v) : x(v.x), y(v.y) {}
inline vec2::vec2(const vec4& v) : x(v.x), y(v.y) {}
inline vec3::vec3(const vec4& v) : x(v.x), y(v.y), z(v.z) {}

struct ivec2 { int x, y; ivec2() : x(0), y(0) {} explicit ivec2(int s) : x(s), y(s) {} ivec2(int a, int b) : x(a), y(b) {} explicit ivec2(const vec2& v) : x((int)v.x), y((int)v.y) {} };
struct ivec3 { int x, y, z; ivec3() : x(0), y(0), z(0) {} explicit ivec3(int s) : x(s), y(s), z(s) {} ivec3(int a, int b, int c) : x(a), y(b), z(c) {} explicit ivec3(const vec3& v) : x((int)v.x), y((int)v.y), z((int)v.z) {} };
struct ivec4 { int x, y, z, w; ivec4() : x(0), y(0), z(0), w(0) {} ivec4(int a, int b, int c, int d) : x(a), y(b), z(c), w(d) {} };
struct uvec2 { uint x, y; uvec2() : x(0), y(0) {} uvec2(uint a, uint b) : x(a), y(b) {} };
struct uvec3 { uint x, y, z; uvec3() : x(0), y(0), z(0) {} uvec3(uint a, uint b, uint c) : x(a), y(b), z(c) {} };
struct uvec4 { uint x, y, z, w; uvec4() : x(0), y(0), z(0), w(0) {} uvec4(uint a, uint b, uint c, uint d) : x(a), y(b), z(c), w(d) {} };
inline ivec2 operator+(ivec2 a, ivec2 b) { return ivec2(a.x + b.x, a.y + b.y); }
inline ivec2 operator-(ivec2 a, ivec2 b) { return ivec2(a.x - b.x, a.y - b.y); }
inline ivec3 operator+(ivec3 a, ivec3 b) { return ivec3(a.x + b.x, a.y + b.y, a.z + b.z); }
inline ivec3 operator-(ivec3 a, ivec3 b) { return ivec3(a.x - b.x, a.y - b.y, a.z - b.z); }

// a bool as it is stored in a component record: 4 bytes
struct sg_bool32 { uint v; operator bool() const { return v != 0; } sg_bool32& operator=(bool b) { v = b ? 1u : 0u; return *this; } };

// ---- operators (component-wise, with a scalar on either side)
#define SG_V(V, E) \
    inline V operator+(const V& a, const V& b) { return E(+); } \
    inline V operator-(const V& a, const V& b) { return E(-); } \
    inline V operator*(const V& a, const V& b) { return E(*); } \
    inline V operator/(const V& a, const V& b) { return E(/); } \
    inline V operator+(const V& a, float s) { return a + V(s); } inline V operator+(float s, const V& a) { return V(s) + a; } \
    inline V operator-(const V& a, float s) { return a - V(s); } inline V operator-(float s, const V& a) { return V(s) - a; } \
    inline V operator*(const V& a, float s) { return a * V(s); } inline V operator*(float s, const V& a) { return V(s) * a; } \
    inline V operator/(const V& a, float s) { return a / V(s); } inline V operator/(float s, const V& a) { return V(s) / a; } \
    inline V& operator+=(V& a, const V& b) { return a = a + b; } inline V& operator-=(V& a, const V& b) { return a = a - b; } \
    inline V& operator*=(V& a, const V& b) { return a = a * b; } inline V& operator/=(V& a, const V& b) { return a = a / b; } \
    inline V& operator+=(V& a, float s) { return a = a + s; } inline V& operator-=(V& a, float s) { return a = a - s; } \
    inline V& operator*=(V& a, float s) { return a = a * s; } inline V& operator/=(V& a, float s) { return a = a / s; }
#define SG_E2(o) vec2(a.x o b.x, a.y o b.y)
#define SG_E3(o) vec3(a.x o b.x, a.y o b.y, a.z o b.z)
#define SG_E4(o) vec4(a.x o b.x, a.y o b.y, a.z o b.z, a.w o b.w)
SG_V(vec2, SG_E2) SG_V(vec3, SG_E3) SG_V(vec4, SG_E4)
inline vec2 operator-(const vec2& a) { return vec2(-a.x, -a.y); }
inline vec3 operator-(const vec3& a) { return vec3(-a.x, -a.y, -a.z); }
inline vec4 operator-(const vec4& a) { return vec4(-a.x, -a.y, -a.z, -a.w); }
inline bool operator==(const vec2& a, const vec2& b) { return a.x == b.x && a.y == b.y; }
inline bool operator==(const vec3& a, const vec3& b) { return a.x == b.x && a.y == b.y && a.z == b.z; }
inline bool operator==(const vec4& a, const vec4& b) { return a.x == b.x && a.y == b.y && a.z == b.z && a.w == b.w; }
inline bool operator!=(const vec2& a, const vec2& b) { return !(a == b); }
inline bool operator!=(const vec3& a, const vec3& b) { return !(a == b); }
inline bool operator!=(const vec4& a, const vec4& b) { return !(a == b); }

// ---- scalar built-ins GLSL has and <cmath> hasn't (sin, cos, pow, sqrt, floor... come from <cmath>'s float overloads)
inline float fract(float x) { return x - std::floor(x); }
inline float mod(float x, float y) { return x - y * std::floor(x / y); }
inline float mix(float a, float b, float t) { return a + (b - a) * t; }
inline float clamp(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }
inline int   clamp(int x, int lo, int hi) { return x < lo ? lo : x > hi ? hi : x; }
inline uint  clamp(uint x, uint lo, uint hi) { return x < lo ? lo : x > hi ? hi : x; }
inline float step(float edge, float x) { return x < edge ? 0.0f : 1.0f; }
inline float smoothstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0f, 1.0f); return t * t * (3.0f - 2.0f * t); }
inline float sign(float x) { return x > 0.0f ? 1.0f : x < 0.0f ? -1.0f : 0.0f; }
inline int   sign(int x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }
inline float radians(float d) { return d * 0.017453292519943295f; }
inline float degrees(float r) { return r * 57.29577951308232f; }
inline float inversesqrt(float x) { return 1.0f / std::sqrt(x); }
inline float min(float a, float b) { return a < b ? a : b; }
inline float max(float a, float b) { return a > b ? a : b; }
inline int   min(int a, int b) { return a < b ? a : b; }
inline int   max(int a, int b) { return a > b ? a : b; }
inline uint  min(uint a, uint b) { return a < b ? a : b; }
inline uint  max(uint a, uint b) { return a > b ? a : b; }
inline float atan(float y, float x) { return std::atan2(y, x); }
inline float length(float x) { return std::fabs(x); }
inline float floatBitsToUintF(uint u) { float f; std::memcpy(&f, &u, 4); return f; }
inline uint  floatBitsToUint(float f) { uint u; std::memcpy(&u, &f, 4); return u; }
inline int   floatBitsToInt(float f) { int u; std::memcpy(&u, &f, 4); return u; }
inline float uintBitsToFloat(uint u) { float f; std::memcpy(&f, &u, 4); return f; }
inline float intBitsToFloat(int u) { float f; std::memcpy(&f, &u, 4); return f; }

// ---- the same, component-wise on vectors
#define SG_F1(name) \
    inline vec2 name(const vec2& v) { return vec2(name(v.x), name(v.y)); } \
    inline vec3 name(const vec3& v) { return vec3(name(v.x), name(v.y), name(v.z)); } \
    inline vec4 name(const vec4& v) { return vec4(name(v.x), name(v.y), name(v.z), name(v.w)); }
#define SG_F2(name) \
    inline vec2 name(const vec2& a, const vec2& b) { return vec2(name(a.x, b.x), name(a.y, b.y)); } \
    inline vec3 name(const vec3& a, const vec3& b) { return vec3(name(a.x, b.x), name(a.y, b.y), name(a.z, b.z)); } \
    inline vec4 name(const vec4& a, const vec4& b) { return vec4(name(a.x, b.x), name(a.y, b.y), name(a.z, b.z), name(a.w, b.w)); } \
    inline vec2 name(const vec2& a, float b) { return vec2(name(a.x, b), name(a.y, b)); } \
    inline vec3 name(const vec3& a, float b) { return vec3(name(a.x, b), name(a.y, b), name(a.z, b)); } \
    inline vec4 name(const vec4& a, float b) { return vec4(name(a.x, b), name(a.y, b), name(a.z, b), name(a.w, b)); }
using std::sin; using std::cos; using std::tan; using std::asin; using std::acos; using std::atan; using std::exp; using std::log;
using std::sqrt; using std::abs; using std::floor; using std::ceil; using std::pow; using std::round; using std::trunc; using std::exp2; using std::log2;
SG_F1(sin) SG_F1(cos) SG_F1(tan) SG_F1(asin) SG_F1(acos) SG_F1(exp) SG_F1(log) SG_F1(sqrt) SG_F1(abs) SG_F1(floor) SG_F1(ceil)
SG_F1(fract) SG_F1(sign) SG_F1(radians) SG_F1(degrees) SG_F1(round) SG_F1(trunc) SG_F1(inversesqrt)
SG_F2(min) SG_F2(max) SG_F2(mod) SG_F2(pow)
inline vec2 atan(const vec2& y, const vec2& x) { return vec2(atan(y.x, x.x), atan(y.y, x.y)); }
inline vec2 step(float e, const vec2& v) { return vec2(step(e, v.x), step(e, v.y)); }
inline vec3 step(float e, const vec3& v) { return vec3(step(e, v.x), step(e, v.y), step(e, v.z)); }
inline vec2 step(const vec2& e, const vec2& v) { return vec2(step(e.x, v.x), step(e.y, v.y)); }
inline vec3 step(const vec3& e, const vec3& v) { return vec3(step(e.x, v.x), step(e.y, v.y), step(e.z, v.z)); }
inline vec2 clamp(const vec2& v, float lo, float hi) { return vec2(clamp(v.x, lo, hi), clamp(v.y, lo, hi)); }
inline vec3 clamp(const vec3& v, float lo, float hi) { return vec3(clamp(v.x, lo, hi), clamp(v.y, lo, hi), clamp(v.z, lo, hi)); }
inline vec4 clamp(const vec4& v, float lo, float hi) { return vec4(clamp(v.x, lo, hi), clamp(v.y, lo, hi), clamp(v.z, lo, hi), clamp(v.w, lo, hi)); }
inline vec2 clamp(const vec2& v, const vec2& lo, const vec2& hi) { return vec2(clamp(v.x, lo.x, hi.x), clamp(v.y, lo.y, hi.y)); }
inline vec3 clamp(const vec3& v, const vec3& lo, const vec3& hi) { return vec3(clamp(v.x, lo.x, hi.x), clamp(v.y, lo.y, hi.y), clamp(v.z, lo.z, hi.z)); }
inline vec4 clamp(const vec4& v, const vec4& lo, const vec4& hi) { return vec4(clamp(v.x, lo.x, hi.x), clamp(v.y, lo.y, hi.y), clamp(v.z, lo.z, hi.z), clamp(v.w, lo.w, hi.w)); }
inline vec2 mix(const vec2& a, const vec2& b, float t) { return a + (b - a) * t; }
inline vec3 mix(const vec3& a, const vec3& b, float t) { return a + (b - a) * t; }
inline vec4 mix(const vec4& a, const vec4& b, float t) { return a + (b - a) * t; }
inline vec2 mix(const vec2& a, const vec2& b, const vec2& t) { return a + (b - a) * t; }
inline vec3 mix(const vec3& a, const vec3& b, const vec3& t) { return a + (b - a) * t; }
inline vec4 mix(const vec4& a, const vec4& b, const vec4& t) { return a + (b - a) * t; }
inline vec2 smoothstep(float a, float b, const vec2& v) { return vec2(smoothstep(a, b, v.x), smoothstep(a, b, v.y)); }
inline vec3 smoothstep(float a, float b, const vec3& v) { return vec3(smoothstep(a, b, v.x), smoothstep(a, b, v.y), smoothstep(a, b, v.z)); }
inline float dot(const vec2& a, const vec2& b) { return a.x * b.x + a.y * b.y; }
inline float dot(const vec3& a, const vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline float dot(const vec4& a, const vec4& b) { return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w; }
inline float length(const vec2& v) { return std::sqrt(dot(v, v)); }
inline float length(const vec3& v) { return std::sqrt(dot(v, v)); }
inline float length(const vec4& v) { return std::sqrt(dot(v, v)); }
inline float distance(const vec2& a, const vec2& b) { return length(a - b); }
inline float distance(const vec3& a, const vec3& b) { return length(a - b); }
inline float distance(float a, float b) { return std::fabs(a - b); }
inline vec2 normalize(const vec2& v) { float l = length(v); return l > 0.0f ? v / l : v; }
inline vec3 normalize(const vec3& v) { float l = length(v); return l > 0.0f ? v / l : v; }
inline vec4 normalize(const vec4& v) { float l = length(v); return l > 0.0f ? v / l : v; }
inline vec3 cross(const vec3& a, const vec3& b) { return vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
inline vec2 reflect(const vec2& i, const vec2& n) { return i - 2.0f * dot(n, i) * n; }
inline vec3 reflect(const vec3& i, const vec3& n) { return i - 2.0f * dot(n, i) * n; }

// ---- what the engine hands a call (comp_cpu.c comp_cpu_frame: the same layout)
struct SgCpuFrame {
    float time, delta, tickDelta, frameDelta;
    int   tick, frame, isTick, player;
    vec3  position; float pad0;
    vec4  rotation;
    vec3  scale; float pad1;
    uint  entity, index;
    int   enabled, pad2;
    const unsigned char* keys;   // 256 held, 256 pressed since the last tick (or frame), 256 toggled
    vec4  mouse;
    vec2  mouseDelta;
    void (*log)(const char* text);
    const float* touch;          // the touch block (src/game/touch.h): 40 texels of 4 floats
    void* host;
    void (*keyboard)(void* host, int show);
};
static_assert(sizeof(SgCpuFrame) == 160, "SgCpuFrame is comp_cpu_frame (comp_cpu.h)");
extern thread_local SgCpuFrame* sg_frame;


#define iTime        (sg_frame->time)
#define iTimeDelta   (sg_frame->frameDelta)
#define iTickDelta   (sg_frame->tickDelta)
#define iTick        (sg_frame->tick)
#define iFrame       (sg_frame->frame)
#define iPlayer      (sg_frame->player)
#define iMouse       (sg_frame->mouse)
#define iMouseDelta  (sg_frame->mouseDelta)
#define Position     (sg_frame->position)
#define Rotation     (sg_frame->rotation)
#define Scale        (sg_frame->scale)
#define EntityId     (sg_frame->entity)
#define ComponentIndex (sg_frame->index)
#define Enabled      (sg_frame->enabled)
const uint SG_NONE = 0xFFFFFFFFu;

inline bool  sgIsTick() { return sg_frame->isTick != 0; }
inline float sgDeltaTime() { return sg_frame->delta; }
inline float sgKey(int code) { return sg_frame->keys ? (float)sg_frame->keys[code & 255] : 0.0f; }
inline float sgKeyPressed(int code) { return sg_frame->keys ? (float)sg_frame->keys[256 + (code & 255)] : 0.0f; }
inline float sgKeyToggled(int code) { return sg_frame->keys ? (float)sg_frame->keys[512 + (code & 255)] : 0.0f; }
inline bool  sgKeyDown(int code) { return sgKey(code) > 0.5f; }
#define SG_KEY_LEFT 37
#define SG_KEY_UP 38
#define SG_KEY_RIGHT 39
#define SG_KEY_DOWN 40
#define SG_KEY_SPACE 32
#define SG_KEY_SHIFT 16
#define SG_KEY_CTRL 17
#define SG_KEY_ESC 27

// ---- s&box-space rotations (quaternions xyzw), the same math as sgpu_components.glsl / sgpu_gsharp.glsl
inline vec4 sgRotationAxisAngle(const vec3& axis, float deg) { return vec4(normalize(axis) * std::sin(radians(deg) * 0.5f), std::cos(radians(deg) * 0.5f)); }
inline vec3 sgRotate(const vec4& q, const vec3& v) { vec3 qv(q.x, q.y, q.z); vec3 t = 2.0f * cross(qv, v); return v + q.w * t + cross(qv, t); }
inline vec4 sgRotationMul(const vec4& a, const vec4& b)
{
    vec3 av(a.x, a.y, a.z), bv(b.x, b.y, b.z);
    return vec4(a.w * bv + b.w * av + cross(av, bv), a.w * b.w - dot(av, bv));
}
inline vec3 sgForward(const vec4& q) { return sgRotate(q, vec3(1, 0, 0)); }
inline vec3 sgLeft(const vec4& q) { return sgRotate(q, vec3(0, 1, 0)); }
inline vec3 sgUp(const vec4& q) { return sgRotate(q, vec3(0, 0, 1)); }
inline vec4 sgRotationInverse(const vec4& q) { return vec4(-q.x, -q.y, -q.z, q.w); }
inline vec4 sgRotationFromYaw(float d) { return vec4(0.0f, 0.0f, std::sin(radians(d) * 0.5f), std::cos(radians(d) * 0.5f)); }
inline vec4 sgRotationFromPitch(float d) { return vec4(0.0f, std::sin(radians(d) * 0.5f), 0.0f, std::cos(radians(d) * 0.5f)); }
inline vec4 sgRotationFromRoll(float d) { return vec4(std::sin(radians(d) * 0.5f), 0.0f, 0.0f, std::cos(radians(d) * 0.5f)); }
inline vec4 sgAnglesToRotation(const vec3& pitchYawRoll)
{
    vec3 h = radians(pitchYawRoll) * 0.5f;
    float sp = std::sin(h.x), cp = std::cos(h.x), sy = std::sin(h.y), cy = std::cos(h.y), sr = std::sin(h.z), cr = std::cos(h.z);
    float srcp = sr * cp, crsp = cr * sp, crcp = cr * cp, srsp = sr * sp;
    return vec4(srcp * cy - crsp * sy, crsp * cy + srcp * sy, crcp * sy - srsp * cy, crcp * cy + srsp * sy);
}
inline vec3 sgRotationToAngles(const vec4& q)
{
    float x = q.x, y = q.y, z = q.z, w = q.w;
    float sp = 2.0f * (w * y - z * x);
    float pitch = std::fabs(sp) >= 1.0f ? sign(sp) * 90.0f : degrees(std::asin(sp));
    float yaw = degrees(std::atan2(2.0f * (w * z + x * y), 1.0f - 2.0f * (y * y + z * z)));
    float roll = degrees(std::atan2(2.0f * (w * x + y * z), 1.0f - 2.0f * (x * x + y * y)));
    return vec3(pitch, yaw, roll);
}
inline vec4 sgRotationLerp(const vec4& a, vec4 b, float t) { if (dot(a, b) < 0.0f) b = -b; return normalize(mix(a, b, t)); }
inline vec4 sgRotationSlerp(const vec4& a, vec4 b, float t)
{
    float c = dot(a, b);
    if (c < 0.0f) { b = -b; c = -c; }
    if (c > 0.9995f) return normalize(mix(a, b, t));
    float th = std::acos(clamp(c, -1.0f, 1.0f));
    return (a * std::sin((1.0f - t) * th) + b * std::sin(t * th)) / std::sin(th);
}
inline vec3 sgPerpendicular(const vec3& v) { vec3 a = std::fabs(v.x) < 0.9f ? vec3(1, 0, 0) : vec3(0, 1, 0); return normalize(cross(v, a)); }
inline vec3 sgAnalogMove(int, int forward, int back, int left, int right) { return vec3(sgKey(forward) - sgKey(back), sgKey(left) - sgKey(right), 0.0f); }
inline vec3 sgLookDelta(int) { return vec3(-sg_frame->mouseDelta.y, -sg_frame->mouseDelta.x, 0.0f) * 0.15f; }
inline void sgLogText(const char* text) { if (sg_frame->log) sg_frame->log(text); }

// ---- touch (sgpu.glsl has the same functions for the GPU; docs/touch.md)
#define SG_TOUCH_BEGAN 0
#define SG_TOUCH_MOVED 1
#define SG_TOUCH_ENDED 2
#define SG_TOUCH_CANCELLED 3
inline vec4  sgTouchTexel(int k) { const float* t = sg_frame->touch; return t && k >= 0 && k < 40 ? vec4(t[k * 4], t[k * 4 + 1], t[k * 4 + 2], t[k * 4 + 3]) : vec4(0.0f); }
inline int   sgTouchCount() { return (int)sgTouchTexel(0).x; }
inline int   sgTouchFlags() { return (int)sgTouchTexel(0).y; }
inline bool  sgTouchScreen() { return (sgTouchFlags() & 1) != 0; }
inline bool  sgTouchControls() { return (sgTouchFlags() & 2) != 0; }
inline vec2  sgTouchStick() { vec4 v = sgTouchTexel(0); return vec2(v.z, v.w); }
inline vec2  sgTouchPos(int i) { vec4 v = sgTouchTexel(10 + 3 * i); return vec2(v.x, v.y); }
inline int   sgTouchId(int i) { return (int)sgTouchTexel(10 + 3 * i).z; }
inline int   sgTouchPhase(int i) { return (int)sgTouchTexel(10 + 3 * i).w; }
inline bool  sgTouchDown(int i) { return i < sgTouchCount() && sgTouchPhase(i) <= SG_TOUCH_MOVED; }
inline vec2  sgTouchStart(int i) { vec4 v = sgTouchTexel(11 + 3 * i); return vec2(v.x, v.y); }
inline vec2  sgTouchDelta(int i) { vec4 v = sgTouchTexel(11 + 3 * i); return vec2(v.z, v.w); }
inline float sgTouchPressure(int i) { return sgTouchTexel(12 + 3 * i).x; }
inline float sgTouchRadius(int i) { return sgTouchTexel(12 + 3 * i).y; }
inline float sgTouchTime(int i) { return sgTouchTexel(12 + 3 * i).z; }
inline vec3  sgGravity() { vec4 v = sgTouchTexel(1); return vec3(v.x, v.y, v.z); }
inline vec3  sgAcceleration() { vec4 v = sgTouchTexel(2); return vec3(v.x, v.y, v.z); }
inline vec3  sgRotationRate() { vec4 v = sgTouchTexel(3); return vec3(v.x, v.y, v.z); }
inline bool  sgHasMotion() { return sgTouchTexel(1).w > 0.5f; }
inline vec3  sgTilt() { return sgGravity() / 9.81f; }
inline bool  sgTapped() { return sgTouchTexel(4).z > 0.5f; }
inline vec2  sgTapPos() { vec4 v = sgTouchTexel(4); return vec2(v.x, v.y); }
inline int   sgTapCount() { return (int)sgTouchTexel(4).z; }
inline bool  sgSwiped() { return sgTouchTexel(5).w > 0.5f; }
inline vec2  sgSwipeDir() { vec4 v = sgTouchTexel(5); return vec2(v.x, v.y); }
inline float sgSwipeSpeed() { return sgTouchTexel(5).z; }
inline bool  sgPanning() { return sgTouchTexel(6).w > 0.5f; }
inline vec2  sgPanDelta() { vec4 v = sgTouchTexel(6); return vec2(v.x, v.y); }
inline int   sgPanFingers() { return (int)sgTouchTexel(6).z; }
inline bool  sgPinching() { return sgTouchTexel(7).w > 0.5f; }
inline float sgPinchDelta() { return sgTouchTexel(7).x; }
inline float sgPinchScale() { return sgTouchTexel(7).y; }
inline float sgPinchRotation() { return sgTouchTexel(7).z; }
inline vec2  sgPinchCenter() { vec4 v = sgTouchTexel(8); return vec2(v.x, v.y); }
inline bool  sgLongPressed() { return sgTouchTexel(9).z > 0.5f; }
inline vec2  sgLongPressPos() { vec4 v = sgTouchTexel(9); return vec2(v.x, v.y); }
inline int   sgTypedChar() { return (int)sgTouchTexel(9).w; }
inline bool  sgKeyboardShown() { return (sgTouchFlags() & 24) != 0; }
inline void  sgShowKeyboard(bool on) { if (sg_frame->keyboard) sg_frame->keyboard(sg_frame->host, on ? 1 : 0); }
inline int   sgTouchHidden() { return (sgTouchFlags() >> 5) & 15; }
inline void  sgSetTouchControls(int, bool) { }   // (CPU components: not yet; a GPU component or the game's GPU code does it)
