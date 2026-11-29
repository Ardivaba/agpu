// image.glsl — Pushover's HUD over the GPU-rendered scene (iChannel0 = "scene"). Reads the game state straight from
// the GPU components (PushoverRound, PushoverPlayer).
#include "Code/pushover_shared.glsl"
#include "sgpu_text.glsl"
#include "sgpu_physics.glsl"

vec3 over(vec3 col, vec3 c, float a) { return mix(col, c, clamp(a, 0.0, 1.0)); }

// Prints `msg` with a one font-pixel drop shadow.
#define SHADOWED(COL, FRAG, AT, PX, MSG, INK) { float sh_ = 0.0, tx_ = 0.0; \
    SG_PRINT(sh_, FRAG + vec2(-(PX), (PX)), AT, PX, MSG); SG_PRINT(tx_, FRAG, AT, PX, MSG); \
    COL = over(COL, vec3(0.0), sh_ * 0.6); COL = over(COL, INK, tx_); }

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 col = texture(iChannel0, uv).rgb;
    // font pixel size scales with the window, and with its width too (a phone in portrait)
    float px = max(2.0, floor(min(iResolution.y / 270.0, iResolution.x / 200.0)));
    vec2 c = iResolution.xy * 0.5;
    // the safe area (a phone's notch, corners, home indicator: sg_view_set_display), in pixels from each edge
    float sl = iSafeArea.x, st = iSafeArea.y, sr = iSafeArea.z, sb = iSafeArea.w;
    bool touch = sgTouchControls();   // the engine's on-screen stick and buttons are up: no key hints, FPS out of their way
    float lx = sl + (touch ? 66.0 * max(iScreenScale, 1.0) : 8.0 * px);   // right of the engine's menu button (44 pt + margins)

    int phase = poPhase();
    float left = poTimeLeft();
    uint me = poFindPlayer(iPlayer);

    // crosshair, charge ring, hitmarker
    vec2 d = abs(fragCoord - c);
    float cross_ = (d.x < px * 0.5 && d.y > px * 2.0 && d.y < px * 6.0) || (d.y < px * 0.5 && d.x > px * 2.0 && d.x < px * 6.0) ? 1.0 : 0.0;
    col = over(col, vec3(1.0), cross_ * 0.9);
    if (me != SG_NONE) {
        float charge = PushoverPlayer_Get_Charge(me);
        float r = length(fragCoord - c), ang = atan(fragCoord.x - c.x, fragCoord.y - c.y) / 6.2831853 + 0.5;
        if (charge > 0.0 && abs(r - px * 10.0) < px * 0.8 && ang < charge) col = over(col, vec3(1.0, 0.75, 0.2), 0.9);
        float since = iTime - PushoverPlayer_Get_HitTime(me);
        if (since < 0.25 && d.x > px * 3.0 && d.x < px * 7.0 && abs(d.x - d.y) < px * 0.7) col = over(col, vec3(1.0, 0.3, 0.2), 1.0 - since * 4.0);
    }

    // top centre: timer while playing, banners otherwise
    float big = px * 2.0;
    int secs = int(ceil(max(left, 0.0)));
    if (phase == PO_PHASE_PLAY) {
        vec2 at = vec2(c.x - 2.5 * 8.0 * big, iResolution.y - st - 14.0 * big);
        float t = max(sgPrintInt(fragCoord, at, big, secs / 60, 1), max(sgChar(fragCoord, at + vec2(8.0 * big, 0.0), big, 58),
                      sgPrintInt(fragCoord, at + vec2(16.0 * big, 0.0), big, secs % 60, 2)));
        col = over(col, left < 10.0 ? vec3(1.0, 0.4, 0.3) : vec3(1.0), t);
    } else if (phase == PO_PHASE_WARMUP) {
        const int msg[] = int[](71, 69, 84, 32, 82, 69, 65, 68, 89);         // GET READY
        SHADOWED(col, fragCoord, vec2(c.x - float(msg.length()) * 4.0 * big, c.y + 30.0 * px), big, msg, vec3(1.0, 0.85, 0.3));
        col = over(col, vec3(1.0, 0.85, 0.3), sgPrintInt(fragCoord, vec2(c.x - 4.0 * big * 2.0, c.y - 40.0 * px), big * 2.0, secs, 1));
    } else {
        const int msg[] = int[](82, 79, 85, 78, 68, 32, 79, 86, 69, 82);     // ROUND OVER
        SHADOWED(col, fragCoord, vec2(c.x - float(msg.length()) * 4.0 * big, c.y + 30.0 * px), big, msg, vec3(1.0, 0.85, 0.3));
    }

    // top left: title; bottom: controls
    {
        const int title[] = int[](80, 85, 83, 72, 79, 86, 69, 82);           // PUSHOVER
        SHADOWED(col, fragCoord, vec2(lx, iResolution.y - st - 14.0 * px), px * 1.5, title, vec3(1.0, 0.75, 0.2));
        const int hint[] = int[](87, 65, 83, 68, 32, 77, 79, 86, 69, 32, 32, 76, 77, 66, 32, 80, 85, 83, 72, 32, 32, 82, 77, 66, 32, 67, 72, 65, 82, 71, 69);
        if (!touch) {
            float h = 0.0;
            SG_PRINT(h, fragCoord, vec2(sl + 8.0 * px, sb + 8.0 * px), px, hint);
            col = over(col, vec3(0.85), h * 0.8);
        }
    }

    // bottom right: frames per second and frame time
    if (poHasRound()) {
        float fps = uintBitsToFloat(sg_state[PO_LOCAL_FPS]);
        // one line above the control hints; under the title while the touch controls hold the bottom corners
        vec2 at = touch ? vec2(lx, iResolution.y - st - 36.0 * px) : vec2(iResolution.x - sr - 152.0 * px, sb + 20.0 * px);
        const int lbl[] = int[](70, 80, 83);                                  // FPS
        const int ms[] = int[](77, 83);                                       // MS
        float t = 0.0;
        SG_PRINT(t, fragCoord, at, px, lbl);
        t = max(t, sgPrintInt(fragCoord, at + vec2(32.0 * px, 0.0), px, int(fps + 0.5), 1));
        t = max(t, sgPrintFloat(fragCoord, at + vec2(80.0 * px, 0.0), px, fps > 0.0 ? 1000.0 / fps : 0.0, 2));
        SG_PRINT(t, fragCoord, at + vec2(128.0 * px, 0.0), px, ms);
        // live physics bodies, straight from the GPU physics counters
        const int bl[] = int[](66, 79, 68, 73, 69, 83);                       // BODIES
        vec2 bat = at + vec2(0.0, 10.0 * px);
        SG_PRINT(t, fragCoord, bat, px, bl);
        t = max(t, sgPrintInt(fragCoord, bat + vec2(56.0 * px, 0.0), px, int(sgBodyAliveCount()), 1));
        col = over(col, vec3(0.75, 1.0, 0.75), t);
    }

    // top right: scoreboard, one row per connected player
    int row = 0;
    for (int slot = 0; slot < 8; slot++) {
        uint p = poFindPlayer(slot);
        if (p == SG_NONE || !PushoverPlayer_Get_Connected(p)) continue;
        int score = p != SG_NONE ? PushoverPlayer_Get_Score(p) : 0;
        vec2 at = vec2(iResolution.x - sr - 11.0 * 8.0 * px, iResolution.y - st - (14.0 + float(row) * 11.0) * px);
        vec2 q = fragCoord - at;
        if (q.x > -2.0 * px && q.x < 10.5 * 8.0 * px && q.y > -2.0 * px && q.y < 10.0 * px) col = mix(col, vec3(0.0), 0.35);
        if (q.x >= 0.0 && q.x < 6.0 * px && q.y >= 0.0 && q.y < 8.0 * px) col = poColor(slot);
        float t = max(sgChar(fragCoord, at + vec2(8.0 * px, 0.0), px, 80), sgPrintInt(fragCoord, at + vec2(16.0 * px, 0.0), px, slot + 1, 1));
        t = max(t, sgPrintInt(fragCoord, at + vec2(48.0 * px, 0.0), px, score, 3));
        col = over(col, slot == iPlayer ? vec3(1.0, 0.85, 0.3) : vec3(1.0), t);
        row++;
    }

    // a point was just scored: flash the scorer's colour at the screen edges
    if (poHasRound()) {
        uint scorer = PushoverRound_Get_LastScorer(0u);
        float ago = iTime - PushoverRound_Get_LastScoreTime(0u);
        if (scorer != 0u && ago < 0.6) {
            float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
            col = over(col, poColor(int(scorer) - 1), (1.0 - smoothstep(0.0, 0.03, edge)) * (1.0 - ago / 0.6));
        }
    }

    fragColor = vec4(col, 1.0);
}
