// Each player's view (the U key) and the game's clock, shared by the components that place or draw things by them.
//
// A view is nothing laid out (kind 0), a ring laid out flat (1: target, theta, u) or a planet flattened round a point
// (2: target, u0, e1, e2, spin). Every player has their own, on their Starfighter: a machine draws the scene as its own
// player's view has it (rgLocalView), and a player's ship moves through the scene as their view has it. gView is the
// view rg_scene.glsl's ring placement (rgRing) and the Starfighter's planet placement follow.
//
// The clock (seconds) turns the rings and the planets. It is the host's, kept by every Starfighter and replicated, so
// they stand the same on every machine; frames see it between the last two ticks; the editor's own views their time.

#ifndef RG_VIEW_GLSL
#define RG_VIEW_GLSL 1

struct RgView {
    int kind;
    uint target;
    float theta;
    float u;
    vec3 u0;
    vec3 e1;
    vec3 e2;
    float spin;
    float t0;          // the clock when it last changed (it lays out or rolls up over RG_UNROLL_TIME from then)
};

#define RG_UNROLL_TIME 0.5

RgView rgViewNone()
{
    return RgView(0, 0u, 0.0, 0.0, vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), 0.0, -1e9);
}

RgView gView = RgView(0, 0u, 0.0, 0.0, vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0), 0.0, -1e9);

// (a Starfighter keeps its view as View[0] = (kind, theta, u, spin), View[1..3] = u0, e1, e2 (View[1].w when it
// changed), and ViewTarget; rolled back up, it keeps what it laid out, so it can be seen rolling up)
RgView rgViewOf(vec4 v[4], uint target)
{
    return RgView(int(v[0].x + 0.5), target, v[0].y, v[0].z, v[1].xyz, v[2].xyz, v[3].xyz, v[0].w, v[1].w);
}

// How bent the view leaves its target at clock t while it lays it out (1 round, going to 0 flat) or rolls it back up
// (0 to 1), eased; -1 once it is done
float rgViewBend(RgView v, float t)
{
    float a = (t - v.t0) / RG_UNROLL_TIME;
    if (a >= 1.0 || a < 0.0) return -1.0;
    float e = a * a * (3.0 - 2.0 * a);
    return v.kind != 0 ? 1.0 - e : e;
}

RgView rgViewOfShip(uint i)
{
    return rgViewOf(Starfighter_Get_View(i), Starfighter_Get_ViewTarget(i));
}

// This machine's player's Starfighter (its Slot is iPlayer), or SG_NONE
uint rgLocalShip()
{
    for (uint i = 0u; i < Starfighter_Count(); i++)
        if (Starfighter_Get_Slot(i) == iPlayer) return i;
    return SG_NONE;
}

RgView rgLocalView()
{
    uint i = rgLocalShip();
    return i == SG_NONE ? rgViewNone() : rgViewOfShip(i);
}

bool rgSameView(RgView a, RgView b)
{
    if (a.kind != b.kind) return false;
    if (a.kind == 0) return true;
    return a.target == b.target && a.theta == b.theta && a.u == b.u && a.spin == b.spin && a.u0 == b.u0 && a.e1 == b.e1;
}

// The clock as the last tick left it (what ticks use), and as a frame sees it (between the last two ticks)
float rgClock()
{
    uint i = rgLocalShip();
    return i == SG_NONE || iEditor != 0 ? iTime : Starfighter_Get_Clock(i);
}

float rgFrameClock()
{
    uint i = rgLocalShip();
    return i == SG_NONE || iEditor != 0 ? iTime : Starfighter_Get_Clock(i) - (1.0 - iTickAlpha) * iTickDelta;
}


// Is Terrain Planet i still whole (not blown to pieces: TerrainPlanet.Shatter; its Planet Chunks are the planet then)?
bool rgPlanetWhole(uint i)
{
    float b = TerrainPlanet_Get_Broken(i).x;
    return b < 0.0 || rgClock() < b;
}

#endif
