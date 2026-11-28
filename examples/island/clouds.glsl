#include "world.glsl"
// Volumetric clouds at half resolution (960 x 540): a raymarch through a layer from 650 to 1900 m of wind-advected 3D
// noise, lit by the sun (a few light samples, Beer + powder, a two-lobe phase) and the sky. The weather sets coverage
// and darkness: rain fills the sky with low, heavy cumulus. Out: rgb = light scattered towards the eye, a =
// transmittance (how much of the sky behind still shows).

#define CB 650.0
#define CT 1900.0

float cloudDensity(vec3 p, float cov, vec3 drift, bool detail)
{
    vec3 q = p * 0.00085 + drift;
    float n = vnoise3(q) * 0.5 + vnoise3(q * 2.03 + 1.7) * 0.25 + vnoise3(q * 4.11 + 3.1) * 0.125;
    n /= 0.875;
    float h = clamp((p.y - CB) / (CT - CB), 0.0, 1.0);
    float shape = smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.45, h);   // flat bases, rounded tops
    float d = n * shape - (1.0 - cov);
    if (detail && d > -0.08)
        d -= (vnoise3(q * 9.7 + drift * 2.0) - 0.5) * 0.12 * (1.0 - h * 0.5);   // erode the edges into wisps
    return max(d, 0.0) * mix(0.022, 0.05, h);
}

float hgPhase(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }

void mainImage(out vec4 o, in vec2 fc)
{
    vec2 uv = fc / vec2(960.0, 540.0);
    vec3 ro = eyeBase();
    vec3 rd;
    cameraRay(uv, iResolution.xy, ro, rd);
    if (rd.y < 0.002) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }

    float rain = rainAmount();
    float cov = mix(0.42, 0.82, rain) + 0.06 * sin(sgStateF(S_TIME) * 0.01);
    vec2 wd = windDir();
    float tw = sgStateF(S_TIME);
    vec3 drift = vec3(wd.x, 0.0, wd.y) * tw * (0.0012 + windSpeed() * 0.00045) + vec3(0.0, tw * 0.002, 0.0);

    float t0 = (CB - ro.y) / rd.y, t1 = (CT - ro.y) / rd.y;
    t1 = min(t1, t0 + 9000.0);
    const int STEPS = 44;
    float dt = (t1 - t0) / float(STEPS);
    float t = t0 + dt * hash12(fc + fract(iTime) * 37.0);   // jitter against banding
    float T = 1.0;
    vec3 L = vec3(0.0);
    float cs = dot(rd, SUN_DIR);
    float phase = mix(hgPhase(cs, 0.65), hgPhase(cs, -0.2), 0.3);
    vec3 sunC = mix(vec3(1.0, 0.86, 0.68) * 18.0, vec3(0.55, 0.6, 0.7) * 6.0, rain);
    vec3 ambTop = mix(vec3(0.45, 0.6, 0.85), vec3(0.32, 0.35, 0.4), rain) * 1.4;
    float flash = sgStateF(S_FLASH);
    for (int i = 0; i < STEPS; i++)
    {
        vec3 p = ro + rd * t;
        float d = cloudDensity(p, cov, drift, true);
        if (d > 0.0)
        {
            // light from the sun: a few steps towards it
            float od = 0.0;
            float ls = 60.0;
            for (int j = 0; j < 4; j++) { od += cloudDensity(p + SUN_DIR * ls, cov, drift, false) * ls; ls *= 1.9; }
            float beer = exp(-od * 1.1);
            float powder = 1.0 - exp(-d * 60.0);
            float h = clamp((p.y - CB) / (CT - CB), 0.0, 1.0);
            vec3 S = sunC * beer * mix(1.0, powder, 0.6) * phase + ambTop * (0.35 + 0.65 * h) * (1.0 - rain * 0.4);
            S += flash * vec3(0.8, 0.85, 1.0) * 30.0 * (0.4 + 0.6 * hash12(floor(p.xz / 400.0)));
            float st = exp(-d * dt);
            L += T * S * (1.0 - st) / 1.0;   // energy-conserving integration (scattering albedo 1)
            T *= st;
            if (T < 0.02) break;
        }
        t += dt;
    }
    // fade the cloud layer into the haze near the horizon
    float fade = smoothstep(0.0, 0.06, rd.y);
    o = vec4(L * fade * 0.8, mix(1.0, T, fade));
}
