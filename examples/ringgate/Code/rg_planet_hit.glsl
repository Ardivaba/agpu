// The weapons (Weapons.gs) against the walkable planet: how high a point is over the ground of the nearest whole
// Terrain Planet (missiles hitting it; the planet buster).

#ifndef RG_PLANET_HIT_GLSL
#define RG_PLANET_HIT_GLSL 1

#include "planet_look.glsl"

// How high p (s&box space) is over the ground (or the sea) of the nearest whole Terrain Planet (metres; 1e9 none near),
// that planet's GameObject, and p in its frame (metres)
float rgwOverPlanet(vec3 p, out uint planet, out vec3 q)
{
    planet = 0u;
    q = vec3(0.0);
    float best = 1e9;
    float clock = rgClock();
    for (uint i = 0u; i < TerrainPlanet_Count(); i++) {
        if (!rgPlanetWhole(i)) continue;
        uint e = TerrainPlanet_Get_Entity(i);
        gWorldSlot = TerrainPlanet_Get_World(i);
        if (rwW(0).x < 0.5) continue;
        float day = TerrainPlanet_Get_DayLength(i);
        vec3 x = plFrameIn(p, sgEntityPosition(e), sgEntityRotation(e), sgEntityScale(e).x, day > 0.0 ? clock * RG_TAU / day : 0.0);
        float r = length(x);
        if (r > plR() + 6000.0 || r < 1e-3) continue;
        float h = r - (plR() + max(plGround(x / r), 0.0));
        if (h < best) {
            best = h;
            planet = e;
            q = x;
        }
    }
    return best;
}

#endif
