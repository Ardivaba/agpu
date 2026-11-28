/* scene_lighting.glsl — the scene's sky, fog and surface lighting (internal space: meters, +Y up), shared by the scene's
   own pipelines (scene_common.glsl, forward.frag) and the components' mesh draw hooks and render programs
   (OnRenderPixel / traced draws; sgLightingStandard in shaders/components/sgpu_draw.glsl).
   Before including, define SL_FRAME (the frame constants block, default `frame`) and, for sceneShade, SL_SHADOW_MAP
   (the sun shadow map sampler2D). sg_lights / SgLight come from sgpu_scene.glsl. */
#ifndef SCENE_LIGHTING_SKY_GLSL
#define SCENE_LIGHTING_SKY_GLSL
#ifndef SL_FRAME
#define SL_FRAME frame
#endif
#ifndef SCENE_FLAG_SHADOWS
#define SCENE_FLAG_SHADOWS  4u
#endif
#ifndef SCENE_FLAG_FOG
#define SCENE_FLAG_FOG      8u
#endif

vec3 sceneSky(vec3 rd, bool sunDisk) {
    float y = rd.y;
    vec3 col;
    if (y >= 0.0) col = mix(SL_FRAME.skyHorizon.rgb, SL_FRAME.skyZenith.rgb, pow(clamp(y, 0.0, 1.0), 0.5));
    else          col = mix(SL_FRAME.skyHorizon.rgb, SL_FRAME.skyGround.rgb, clamp(-y * 4.0, 0.0, 1.0));
    col *= SL_FRAME.skyZenith.w;
    float sd = dot(rd, SL_FRAME.sunDir.xyz);
    /* soft glow + disk */
    col += SL_FRAME.sunColor.rgb * 0.02 * pow(max(sd, 0.0), 64.0);
    if (sunDisk && sd > SL_FRAME.sunColor.w && y > -0.02) col += SL_FRAME.sunColor.rgb * 20.0;
    return col;
}

vec3 sceneApplyFog(vec3 col, vec3 worldPos) {
    if ((SL_FRAME.counts.w & SCENE_FLAG_FOG) == 0u) return col;
    vec3 d = worldPos - SL_FRAME.cameraPos.xyz;
    float dist = max(length(d) - SL_FRAME.fogParams.x, 0.0);
    float density = SL_FRAME.fogColor.w;
    float f = 1.0 - exp(-density * dist);
    if (SL_FRAME.fogParams.y > 0.0) {
        /* height falloff: thinner fog above y = 0 */
        float h = max(worldPos.y, 0.0);
        f *= exp(-SL_FRAME.fogParams.y * h);
    }
    return mix(col, SL_FRAME.fogColor.rgb, clamp(f, 0.0, 1.0));
}
#endif

#if defined(SL_SHADOW_MAP) && !defined(SCENE_LIGHTING_SHADE_GLSL)
#define SCENE_LIGHTING_SHADE_GLSL
const float SL_PI = 3.14159265359;

float D_GGX(float NoH, float a) {
    float a2 = a * a;
    float d = NoH * NoH * (a2 - 1.0) + 1.0;
    return a2 / (SL_PI * d * d);
}
float V_SmithGGXCorrelated(float NoV, float NoL, float a) {
    float a2 = a * a;
    float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
    float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
    return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH) { return f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0); }

vec3 brdf(vec3 N, vec3 V, vec3 L, vec3 albedo, float rough, float metal) {
    vec3 H = normalize(V + L);
    float NoV = max(dot(N, V), 1e-4);
    float NoL = max(dot(N, L), 0.0);
    float NoH = max(dot(N, H), 0.0);
    float VoH = max(dot(V, H), 0.0);
    float a = max(rough * rough, 0.002);
    vec3 f0 = mix(vec3(0.04), albedo, metal);
    vec3 F = F_Schlick(f0, VoH);
    vec3 spec = D_GGX(NoH, a) * V_SmithGGXCorrelated(NoV, NoL, a) * F;
    vec3 diff = (1.0 - F) * (1.0 - metal) * albedo / SL_PI;
    return (diff + spec) * NoL;
}

float sunShadow(vec3 world, vec3 N) {
    if ((SL_FRAME.counts.w & SCENE_FLAG_SHADOWS) == 0u || SL_FRAME.sunDir.w == 0.0) return 1.0;
    float ndl = clamp(dot(N, SL_FRAME.sunDir.xyz), 0.0, 1.0);
    vec3 p = world + N * SL_FRAME.shadowParams.y * (1.0 - ndl * 0.5);
    vec4 c = SL_FRAME.shadowViewProj * vec4(p, 1.0);
    vec3 s = c.xyz / c.w;
    vec2 uv = s.xy * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || s.z < 0.0 || s.z > 1.0) return 1.0;
    float texel = SL_FRAME.fogParams.w;
    /* slope-scaled: a texel of the map covers texel / ndl of a grazing receiver along the sun; a step of that depth
       is the acne the constant bias cannot cover without lifting every contact shadow */
    float slope = min(sqrt(max(1.0 - ndl * ndl, 0.0)) / max(ndl, 0.08), 8.0);
    float texelM = 2.0 / (max(length(vec3(SL_FRAME.shadowViewProj[0][0], SL_FRAME.shadowViewProj[1][0], SL_FRAME.shadowViewProj[2][0])), 1e-9) * max(SL_FRAME.cameraParams.z, 1.0));   /* a shadow texel in metres */
    float depthPerM = length(vec3(SL_FRAME.shadowViewProj[0][2], SL_FRAME.shadowViewProj[1][2], SL_FRAME.shadowViewProj[2][2]));
    float bias = SL_FRAME.shadowParams.x + texelM * slope * 1.5 * depthPerM;
    float r = max(SL_FRAME.shadowParams.z, 0.0);
    /* bilinear-weighted 3x3 PCF built from textureGather (reverse-Z: lit when receiver depth >= occluder depth) */
    float lit = 0.0, wsum = 0.0;
    float size = 1.0 / texel;
    for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
            vec2 suv = uv + vec2(x, y) * texel * r;
            vec2 st = suv * size - 0.5;
            vec2 f = fract(st);
            vec2 guv = (floor(st) + 1.0) / size;   /* center of the 2x2 footprint */
            vec4 d = textureGather(SL_SHADOW_MAP, guv, 0);   /* (0,1) (1,1) (1,0) (0,0) */
            vec4 l = step(d, vec4(s.z + bias));
            float top = mix(l.w, l.z, f.x), bottom = mix(l.x, l.y, f.x);
            lit += mix(top, bottom, f.y);
            wsum += 1.0;
        }
    lit /= wsum;
    return mix(1.0, lit, SL_FRAME.shadowParams.w);
}

/* sun (shadowed) + punctual lights + hemispherical ambient + sky reflection; no emissive, no fog */
vec3 sceneShade(vec3 world, vec3 N, vec3 V, vec3 albedo, float rough, float metal) {
    /* sun (the shadow lookup only where the sun reaches: brdf is 0 for N.L <= 0) */
    vec3 col = vec3(0.0);
    if (dot(N, SL_FRAME.sunDir.xyz) > 0.0)
        col = brdf(N, V, SL_FRAME.sunDir.xyz, albedo, rough, metal) * SL_FRAME.sunColor.rgb * sunShadow(world, N);

    /* punctual lights */
    uint lc = min(SL_FRAME.counts.y, 256u);
    for (uint i = 0u; i < lc; i++) {
        SgLight l = sg_lights[i];
        uint type = uint(l.direction.w + 0.5);
        vec3 L;
        float atten = 1.0;
        if (type == SG_LIGHT_DIRECTIONAL) {
            L = -normalize(l.direction.xyz);
        } else {
            vec3 d = l.position.xyz - world;
            float dist2 = max(dot(d, d), 1e-4);
            L = d * inversesqrt(dist2);
            float range = max(l.position.w, 1e-3);
            float x = dist2 / (range * range);
            if (x >= 1.0) continue;   /* out of range */
            /* s&box-style (non-physical) falloff: smooth window that reaches 0 exactly at the radius,
               (1 - (d/r)^2)^2, no inverse-square term */
            float window = clamp(1.0 - x, 0.0, 1.0);
            atten = window * window;
            if (type == SG_LIGHT_SPOT) {
                float cd = dot(-L, normalize(l.direction.xyz));
                atten *= smoothstep(l.spot.y, l.spot.x, cd);
            }
        }
        /* x PI: color * intensity 1 fully lights a facing white surface at the light (as in s&box) */
        if (atten > 0.0 && dot(N, L) > 0.0) col += brdf(N, V, L, albedo, rough, metal) * l.color.rgb * (atten * SL_PI);
    }

    /* ambient: hemisphere + crude specular from the sky in the reflection direction */
    float hemi = N.y * 0.5 + 0.5;
    vec3 amb = SL_FRAME.ambient.rgb * mix(0.35, 1.0, hemi);
    vec3 f0 = mix(vec3(0.04), albedo, metal);
    float NoV = max(dot(N, V), 1e-4);
    vec3 Fr = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - NoV, 5.0);
    vec3 R = reflect(-V, N);
    vec3 envSpec = sceneSky(R, false) * (1.0 - rough) * (1.0 - rough);
    col += amb * albedo * (1.0 - metal) + Fr * (envSpec + amb * rough * 0.3);
    return col;
}
#endif
