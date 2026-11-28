// GLSL the weapons (Weapons*.gs) call through GPU#'s [GlslBuiltins] (class Rg in Weapons.gs): the missile's mesh
// (ships.bin's mesh 3, rg_ship.glsl) traced and shaded given the meshes' texture slot, and the light at a point; and
// whether a player is shot down (the Starfighter and the Wormhole Mouth hide its ship).

#ifndef RG_WEAPONS_GLSL
#define RG_WEAPONS_GLSL 1

#include "rg_ship.glsl"

// The missile mesh (its own space: Ringgate units, x right, y up, z forward) along o + d t: t or -1, and its triangle
float rgwMissileHit(uint slot, vec3 o, vec3 d, out int tri)
{
    gMeshSlot = slot;
    return meshHitAt(meshBase(3), o, d, tri);
}

vec3 rgwMissileShade(uint slot, int tri, vec3 d, vec3 L, vec3 sun)
{
    gMeshSlot = slot;
    return shadeMesh(tri, d, L, sun, vec3(0.075, 0.08, 0.1));
}

// Is the player of this Starfighter (entity) shot down, waiting to come back (its Weapons says so)? Its ship isn't
// drawn then, and it has no controls.
bool rgShipDown(uint starfighterEntity)
{
    uint w = Weapons_Find(starfighterEntity);
    return w != SG_NONE && Weapons_Get_Life(w).y >= 0.0;
}

// Towards the light at p (s&box space), and its colour: the nearest star, or Gargantua's disk (as rg_scene.glsl's
// rgLightAt, without the rest of the scene's code)
vec3 rgwLightAt(vec3 p, out vec3 colour)
{
    float best = 1e30;
    vec3 L = vec3(0.0, 0.0, 1.0);
    colour = vec3(1.0, 0.96, 0.9) * 1.7;
    for (uint i = 0u; i < Star_Count(); i++) {
        vec3 to = sgEntityPosition(Star_Get_Entity(i)) - p;
        float d = length(to);
        if (d < best) { best = d; L = to / max(d, 1e-6); colour = Star_Get_Tint(i) * 1.7; }
    }
    for (uint i = 0u; i < BlackHole_Count(); i++) {
        vec3 to = sgEntityPosition(BlackHole_Get_Entity(i)) - p;
        float d = length(to);
        if (d < best) { best = d; L = to / max(d, 1e-6); colour = vec3(1.0, 0.8, 0.58) * 1.5; }
    }
    return L;
}

#endif
