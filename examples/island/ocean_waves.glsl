#include "world.glsl"
// One ocean cascade (included by ocean_a.glsl / ocean_b.glsl with CASCADE_* set): a tileable sum of Gerstner waves.
// Every wave vector sits on the 2 pi / L lattice, so the 512 x 512 texel patch of CASCADE_L metres tiles seamlessly.
// Deep-water dispersion (w = sqrt(g k)), sharp crests, and the surface's Jacobian: where the surface folds (crests
// breaking), foam is born; foam then lingers and fades, leaving trails (it lives in alpha, from the previous frame).
// Out: rgb = displacement (x, height, z) in metres, a = foam.

#define CN 512.0

void mainImage(out vec4 o, in vec2 fc)
{
    vec2 x = fc / CN * CASCADE_L;
    float t = iTime;
    float wn = clamp((windSpeed() - 2.0) / 13.0, 0.0, 1.0);
    float amp = mix(CASCADE_CALM, CASCADE_STORM, wn);
    const float baseAng = -0.6435;    // the prevailing swell direction (the trade wind's), fixed so waves never pop

    vec3 D = vec3(0.0);
    float jxx = 0.0, jzz = 0.0, jxz = 0.0;
    for (int i = 0; i < CASCADE_N; i++)
    {
        float fi = float(i);
        float h1 = hash11(fi * 1.618 + CASCADE_SEED);
        float h2 = hash11(fi * 2.718 + CASCADE_SEED * 3.0);
        float h3 = hash11(fi * 0.577 + CASCADE_SEED * 7.0);
        float h4 = hash11(fi * 3.141 + CASCADE_SEED * 11.0);
        float frac = (fi + h1) / float(CASCADE_N);
        float wl = mix(CASCADE_WLMAX, CASCADE_WLMIN, pow(frac, 0.55));
        float ang = baseAng + (h2 - 0.5) * mix(1.4, 2.6, frac);
        vec2 kv = 6.2831853 / CASCADE_L * round(vec2(cos(ang), sin(ang)) * CASCADE_L / wl);
        float k = length(kv);
        if (k < 1e-5) continue;
        float omega = sqrt(9.81 * k);
        float steep = CASCADE_STEEP * amp * (0.55 + 0.9 * h3) / float(CASCADE_N);
        float A = steep / k;
        float Q = CASCADE_Q;
        float th = dot(kv, x) - omega * t + h4 * 6.2831853;
        float s = sin(th), c = cos(th);
        vec2 kh = kv / k;
        D.xz += -kh * (Q * A * s);
        D.y += A * c;
        float qa = Q * A * k * c;
        jxx -= qa * kh.x * kh.x;
        jzz -= qa * kh.y * kh.y;
        jxz -= qa * kh.x * kh.y;
    }
    float J = (1.0 + jxx) * (1.0 + jzz) - jxz * jxz;
    float born = clamp((CASCADE_FOAM - J) * 2.5, 0.0, 1.0);
    float prev = texelFetch(iChannel0, ivec2(fc), 0).a;
    float foam = max(prev * exp(-iTimeDelta * CASCADE_FOAMDECAY), born);
    o = vec4(D, foam);
}
