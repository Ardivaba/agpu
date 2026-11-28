#include "world.glsl"
// The game: one thread at the 60 Hz tick. The player (first person: walk, run, jump, swim), the footprints, the
// weather (wind and rain on an automatic cycle, or set with 1 clear / 2 windy / 3 storm / 4 auto) and, once, the palms.

void placeTrees()
{
    int n = 0;
    for (int i = 0; i < 4000 && n < NTREES; i++)
    {
        vec2 h2 = hash22(vec2(float(i) * 1.37 + 0.5, float(i) * 0.71 + 3.1));
        vec2 p = (h2 - 0.5) * 300.0;
        float h = islandHeight(p);
        // palms like the top of the beach and the lower slopes, with a few further inland
        bool beach = h > 0.9 && h < 4.0;
        bool inland = h >= 4.0 && h < 16.0 && hash12(p) > 0.4;
        if (!beach && !inland) continue;
        bool clear = true;
        for (int j = 0; j < n; j++)
            if (distance(p, sgStateV2(S_TREES + j * 4)) < 7.5) { clear = false; break; }
        if (!clear) continue;
        float height = 6.5 + 4.5 * hash12(p + 7.0);
        sgSetV4(S_TREES + n * 4, vec4(p.x, p.y, height, hash12(p + 13.0)));
        n++;
    }
    for (int j = n; j < NTREES; j++) sgSetV4(S_TREES + j * 4, vec4(1e5, 1e5, 0.0, 0.0));   // unused slots, far away
}

void mainCompute(uvec3 id)
{
    float dt = iTickDelta;
    if (sgStateI(S_INIT) == 0)
    {
        // spawn on the beach facing the sea (and the sun's glitter)
        vec2 dir = normalize(vec2(1.0, 0.35));
        float r = 30.0;
        for (int i = 0; i < 300; i++) { if (islandHeight(dir * r) < 1.2) break; r += 1.0; }
        vec2 p = dir * (r - 9.0);
        sgSetV3(S_FEET, vec3(p.x, islandHeight(p), p.y));
        sgSetV3(S_VEL, vec3(0.0));
        sgSetF(S_YAW, atan(dir.x, dir.y));
        sgSetF(S_PITCH, -0.06);
        sgSetV2(S_WIND, normalize(vec2(0.8, -0.6)));
        sgSetF(S_WINDSTR, 6.0);
        sgSetF(S_RAIN, 0.0);
        sgSetI(S_MODE, 0);
        sgSetI(S_STAMPTICK, -1);
        sgSetF(S_TIME, 0.0);
        placeTrees();
        sgSetI(S_INIT, 1);
    }

    // ---- weather ----
    for (int k = 0; k < 4; k++) if (sgKeyPressed(49 + k) > 0.5) sgSetI(S_MODE, k == 3 ? 0 : k + 1);
    int mode = sgStateI(S_MODE);
    float wt = sgStateF(S_TIME) + dt;
    sgSetF(S_TIME, wt);
    // the automatic cycle: a squall rolls through every few minutes
    float stormy = smoothstep(0.55, 0.8, fbm2(vec2(wt / 150.0, 3.7), 2));
    float rainTarget = mode == 1 ? 0.0 : mode == 2 ? 0.0 : mode == 3 ? 1.0 : stormy;
    float windTarget = mode == 1 ? 3.0 : mode == 2 ? 11.0 : mode == 3 ? 15.0 : mix(4.0 + 6.0 * fbm2(vec2(wt / 70.0, 1.3), 2), 14.0, stormy);
    float rain = sgStateF(S_RAIN);
    rain += (rainTarget - rain) * (1.0 - exp(-dt / 12.0));
    sgSetF(S_RAIN, rain);
    float ws = sgStateF(S_WINDSTR);
    ws += (windTarget - ws) * (1.0 - exp(-dt / 8.0));
    sgSetF(S_WINDSTR, ws);
    float wa = 0.6 + 0.9 * (fbm2(vec2(wt / 240.0, 9.1), 2) - 0.5);   // the wind veers slowly
    sgSetV2(S_WIND, vec2(cos(wa), -sin(wa)));
    // lightning in a storm
    float flash = sgStateF(S_FLASH) * exp(-dt * 7.0);
    if (rain > 0.7 && hash12(vec2(float(iTick), 3.3)) < 0.0025 * rain) flash = 1.0;
    sgSetF(S_FLASH, flash);

    // ---- V: jump between viewpoints (the beach, under the palms, the hilltop, out in the lagoon) ----
    if (sgKeyPressed(86) > 0.5)
    {
        int view = (sgStateI(S_VIEW) + 1) % 4;
        sgSetI(S_VIEW, view);
        vec2 p; float yawV; float pitchV = -0.05;
        if (view == 0)
        {
            vec2 dir = normalize(vec2(1.0, 0.35));
            float r = 30.0;
            for (int i = 0; i < 300; i++) { if (islandHeight(dir * r) < 1.2) break; r += 1.0; }
            p = dir * (r - 9.0); yawV = atan(dir.x, dir.y);
        }
        else if (view == 1)
        {
            vec2 tr = sgStateV2(S_TREES);
            vec2 out2 = normalize(tr);
            p = tr - out2 * 5.0 + vec2(-out2.y, out2.x) * 2.0;
            vec2 look = normalize(out2 * 3.0 + vec2(out2.y, -out2.x));
            yawV = atan(look.x, look.y); pitchV = 0.12;
        }
        else if (view == 2)
        {
            vec2 best = vec2(0.0); float bh = -100.0;
            for (int i = 0; i < 900; i++) { vec2 q = (hash22(vec2(float(i), 7.7)) - 0.5) * 220.0; float h = islandHeight(q); if (h > bh) { bh = h; best = q; } }
            p = best; vec2 d = normalize(vec2(1.0, 0.35)); yawV = atan(d.x, d.y); pitchV = -0.18;
        }
        else
        {
            vec2 dir = normalize(vec2(0.9, 0.6));
            float r = 60.0;
            for (int i = 0; i < 400; i++) { if (islandHeight(dir * r) < -2.0) break; r += 1.0; }
            p = dir * (r + 25.0); yawV = atan(-dir.x, -dir.y); pitchV = 0.02;
        }
        float h = islandHeight(p);
        sgSetV3(S_FEET, vec3(p.x, max(h, -1.35), p.y));
        sgSetV3(S_VEL, vec3(0.0));
        sgSetF(S_YAW, yawV);
        sgSetF(S_PITCH, pitchV);
    }

    // ---- look ----
    // the mouse, or the arrow keys
    float yaw = sgStateF(S_YAW) - iMouseDelta.x * 0.0022 - (sgKey(39) - sgKey(37)) * 1.6 * dt;
    float pitch = clamp(sgStateF(S_PITCH) + iMouseDelta.y * 0.0022 + (sgKey(38) - sgKey(40)) * 1.2 * dt, -1.45, 1.45);
    sgSetF(S_YAW, yaw);
    sgSetF(S_PITCH, pitch);

    // ---- move ----
    vec3 feet = sgStateV3(S_FEET);
    vec3 vel = sgStateV3(S_VEL);
    vec2 fwd = vec2(sin(yaw), cos(yaw));
    vec2 right = vec2(-fwd.y, fwd.x);   // the screen right of a view looking along fwd (y up)
    vec2 wish = fwd * (sgKey(87) - sgKey(83)) + right * (sgKey(68) - sgKey(65));
    if (dot(wish, wish) > 1.0) wish = normalize(wish);
    float ground = groundHeight(feet.xz);
    bool swim = ground < -1.25 && feet.y < 0.3;
    bool onGround = sgStateI(S_GROUND) == 1;
    float speed = swim ? 1.8 : (sgKeyDown(16) ? 6.0 : 3.0);
    float accel = onGround || swim ? 10.0 : 1.5;
    vel.xz += (wish * speed - vel.xz) * (1.0 - exp(-accel * dt));

    if (swim)
    {
        // float with the head above water (the image pass rides the eye on the waves)
        vel.y += ((-1.35 - feet.y) * 6.0 - vel.y * 2.5) * dt;
        onGround = false;
    }
    else
    {
        vel.y -= 9.81 * dt;
        if (onGround && sgKeyPressed(32) > 0.5) { vel.y = 4.6; onGround = false; }
    }
    vec3 next = feet + vel * dt;
    // the palms' trunks are solid
    for (int i = 0; i < NTREES; i++)
    {
        vec4 tr = sgStateV4(S_TREES + i * 4);
        vec2 dlt = next.xz - tr.xy;
        float dd = length(dlt);
        if (dd < 0.45 && dd > 1e-4) next.xz = tr.xy + dlt / dd * 0.45;
    }
    float g = groundHeight(next.xz);
    if (!swim && next.y <= g)
    {
        next.y = g;
        vel.y = 0.0;
        onGround = true;
    }
    else if (!swim && next.y > g + 0.08) onGround = false;
    if (!swim && onGround) next.y = g;   // stick to the slope while walking
    if (length(next.xz) > 650.0) next.xz = normalize(next.xz) * 650.0;
    sgSetV3(S_FEET, next);
    sgSetV3(S_VEL, vel);
    sgSetI(S_GROUND, onGround ? 1 : 0);
    float swimF = sgStateF(S_SWIM);
    sgSetF(S_SWIM, swimF + ((swim ? 1.0 : 0.0) - swimF) * (1.0 - exp(-dt * 3.0)));

    // ---- footprints and the walk bob ----
    float moved = length(next.xz - feet.xz);
    if (onGround) sgSetF(S_BOB, sgStateF(S_BOB) + moved * 2.4);
    float stride = sgStateF(S_STRIDE) + (onGround ? moved : 0.0);
    bool sand = g > -0.3 && g < 5.5;
    if (stride > (sgKeyDown(16) ? 1.05 : 0.72) && onGround)
    {
        stride = 0.0;
        int side = sgStateI(S_SIDE);
        vec2 sideOff = right * (side == 0 ? -0.12 : 0.12);
        if (sand)
        {
            sgSetV4(S_STAMP, vec4(next.xz + sideOff, yaw, float(side)));
            sgSetI(S_STAMPTICK, iTick);
        }
        sgSetI(S_SIDE, 1 - side);
    }
    sgSetF(S_STRIDE, stride);
}
