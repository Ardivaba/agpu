// The walkable planet in pieces: a Planet Chunk drawing itself (PlanetChunk.glsl's own fields), once its planet is shattered:
// each chunk's cell (its planes, in the planet's data frame, and the ball) where its GameObject is now, the planet's
// own data traced inside it (its ground, things and sea, no air), its cut faces rock, molten and glowing when fresh.
// Set gWorldSlot / gAtlasSlot, gChSunW (towards the star, a scene direction), gPSunCol and rwPixel first.

#ifndef RG_PLANET_CHUNKS_GLSL
#define RG_PLANET_CHUNKS_GLSL 1

#define CH_OUTER (1300.0 + 214.0 + 16.0)   // the ball the chunks are cut from (tools/planet-chunks.mjs OUTER)

vec3 gChSunW = vec3(0.0, 0.0, 1.0);    // towards the star (scene direction)

// The rock of a cut face at p (planet frame): strata, darker deeper, the core molten; fresh cuts glow and cool
vec3 chRock(vec3 p, vec3 n, float age)
{
    float r = length(p);
    float depth = clamp((plR() - r) / plR(), 0.0, 1.0);
    float strata = rgNoise(vec3(r * 0.06, dot(p, vec3(0.002, 0.0017, 0.0023)), 0.5));
    float grain = rgNoise(p * 0.035) * 0.65 + rgNoise(p * 0.11) * 0.35;
    vec3 crust = mix(vec3(0.2, 0.16, 0.12), vec3(0.12, 0.11, 0.1), strata);
    vec3 mantle = mix(vec3(0.1, 0.06, 0.045), vec3(0.17, 0.08, 0.04), grain);
    vec3 albedo = mix(crust, mantle, smoothstep(0.05, 0.4, depth)) * (0.7 + 0.6 * grain);
    float ndl = max(dot(n, gPSun), 0.0);
    vec3 lit = albedo * (gPSunCol * ndl * 0.7 + vec3(0.03, 0.035, 0.045));
    // the heat: the deep rock stays molten, the cut through the crust glows a while (minutes) and cools
    float vein = abs(rgNoise(p * 0.012) + 0.35 * rgNoise(p * 0.047) - 0.67) * 2.0;   // (cracks along the noise's middle)
    float crack = smoothstep(0.07, 0.012, vein) * (0.5 + 0.5 * rgNoise(p * 0.08));
    float hot = smoothstep(0.45, 0.8, depth) * (0.4 + 0.6 * crack) + exp(-age / 40.0) * crack * smoothstep(0.0, 0.05, depth + 0.01);
    vec3 glow = mix(vec3(0.9, 0.18, 0.03), vec3(1.0, 0.6, 0.2), hot) * hot * 1.1;
    return lit + glow;
}

bool chunkPixel(uint pi, float shattered, vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    float now = rgFrameClock();
    int planeCount = PlaneCount;
    if (planeCount == 0) return false;
    vec3 cPos = Position;
    vec4 cRot = Rotation;
    float s = 1.0;
    float k = 0.0254 / s;                                  // metres of the data per inch
    vec3 o = plFrameIn(ro, cPos, cRot, s, 0.0);
    vec3 d = plDirIn(rd, cRot, 0.0);
    // its bounding sphere, then the cell: the ball and the half spaces
    float tIn;
    float tOut;
    {
        vec3 q = o - Centroid.xyz;
        float b = dot(q, d);
        float cc = dot(q, q) - Centroid.w * Centroid.w;
        if (cc > 0.0 && (b > 0.0 || b * b < cc)) return false;
        if (!sphereSpan(o, d, CH_OUTER, tIn, tOut)) return false;
    }
    tIn = max(tIn, 0.0);
    tOut = min(tOut, hitT * k);
    vec3 nIn = normalize(o + d * tIn);
    for (int j = 0; j < 24; j++) {
        if (j >= planeCount) break;
        vec4 q = j < 16 ? Planes[j] : Planes2[j - 16];
        float den = dot(q.xyz, d);
        float dist = q.w - dot(q.xyz, o);
        if (abs(den) < 1e-7) {
            if (dist < 0.0) return false;
            continue;
        }
        float t = dist / den;
        if (den > 0.0) tOut = min(tOut, t);
        else if (t > tIn) {
            tIn = t;
            nIn = q.xyz;
        }
    }
    if (tIn >= tOut) return false;
    gPSun = normalize(plDirIn(gChSunW, cRot, 0.0));            // (the light in this chunk's frame)
    float R = plR();
    vec3 p = o + d * tIn;
    float r = length(p);
    float ground = R + plGround(p / max(r, 1e-3));
    if (tIn > 0.0 && (r < ground || r < R)) {
        // into the rock (or the sea) through a cut face
        vec3 col;
        if (r >= ground) col = mix(planetWater(p, d, tIn), vec3(0.008, 0.03, 0.05), 0.75);   // a cut through the sea: its water standing there
        else col = chRock(p, nIn, now - shattered);
        color = col;
        hitT = tIn / k;
        return true;
    }
    // the land inside the cell: its ground, its things, its sea (no air: it was blown away)
    float span = tOut - tIn;
    float s0;
    float s1;
    float tSea = sphereSpan(p, d, R, s0, s1) && s0 > 0.0 ? s0 : 1e9;
    float reach = min(span, tSea);
    float tg = planetGroundHit(p, d, reach);
    RwHit h;
    bool thing = plTraceThings(p, d, tg > 0.0 ? tg : reach, RW_M_ALL, false, h);
    vec3 col;
    float tS;
    if (thing) {
        col = planetThingShade(h, p, d);
        tS = h.t;
    } else if (tg > 0.0) {
        col = planetGroundShade(p + d * tg, d, tIn + tg);
        tS = tg;
    } else if (tSea < span) {
        col = planetWater(p + d * tSea, d, tIn + tSea);
        tS = tSea;
    } else return false;
    color = col;
    hitT = (tIn + tS) / k;
    return true;
}

#endif
