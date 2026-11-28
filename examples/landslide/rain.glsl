// rain.glsl — the landslide: one GPU thread per body, every tick.
//   first tick   spawn the body (explicit physics slot) and its render instance (explicit scene slot); physics then
//                writes the body's transform into the instance every tick, so nothing else moves it
//   every tick   a body that fell below KILL_Y is put back above the top of the slope
//   thread 0     left click fires a wrecking ball from the fly camera
#include "landslide.glsl"
#include "sgpu_scene.glsl"
#include "sgpu_physics.glsl"

vec4 randomRotation(uint seed)
{
    vec4 q = vec4(lsRand(seed) - 0.5, lsRand(seed + 1u) - 0.5, lsRand(seed + 2u) - 0.5, lsRand(seed + 3u) - 0.5);
    return length(q) > 1e-4 ? normalize(q) : vec4(0.0, 0.0, 0.0, 1.0);
}

vec3 tint(uint i)
{
    float h = lsRand(i * 13u + 7u);
    vec3 c = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return mix(vec3(0.85), c, 0.75);
}

// A fresh spot above the top part of the slope.
vec3 dropPoint(uint seed)
{
    float x = mix(SPAWN_X0, SPAWN_X0 + 7.0, lsRand(seed));
    float z = (lsRand(seed + 1u) * 2.0 - 1.0) * SPAWN_Z;
    return vec3(x, SURFACE_C - x + 12.0 + 10.0 * lsRand(seed + 2u), z);
}

void spawnRenderable(uint body, uint slot, uint shape, vec3 pos, vec4 rot, float halfSize, float density, vec3 vel, vec3 color)
{
    sg_instances[slot].position = vec4(pos, 0.0);
    sg_instances[slot].rotation = rot;
    sg_instances[slot].scale = vec4(vec3(2.0 * halfSize), uintBitsToFloat(packUnorm4x8(vec4(color, 1.0))));
    sg_instances[slot].mesh = shape == SG_SHAPE_SPHERE ? MESH_BALL : MESH_CUBE;
    sg_instances[slot].material = MAT_BODY;
    sg_instances[slot].entityId = 0u;
    sg_instances[slot].flags = SG_INSTANCE_ALIVE | SG_INSTANCE_VISIBLE | SG_INSTANCE_SHADOW | SG_INSTANCE_DYNAMIC;
    vec3 dims = shape == SG_SHAPE_SPHERE ? vec3(halfSize) : vec3(halfSize);
    sgSpawnBodyEx(body, SG_BODY_DYNAMIC, shape, pos, rot, dims, density, 0.5, 0.1, vel, vec3(0.0), 1.0, 0u, 0u, slot);
    sgSetBodyFlags(body, SG_BODYF_EXPORT, 0u);
}

void mainCompute(uvec3 id)
{
    uint i = id.x;
    if (iTick < 2) return;   // let physics load the scene's static bodies first

    if (i < RAIN_COUNT) {
        uint body = BODY_BASE + i;
        uint slot = SLOT_BASE + i;
        if (sg_instances[slot].flags == 0u) {
            // first tick: a block of bodies above the upper half of the slope, 17 x 24 per layer
            uint cx = i % 17u, cz = (i / 17u) % 24u, layer = i / (17u * 24u);
            float x = mix(SPAWN_X0, SPAWN_X1, float(cx) / 16.0);
            float z = mix(-SPAWN_Z, SPAWN_Z, float(cz) / 23.0);
            vec3 pos = vec3(x, SURFACE_C - x + 1.5 + float(layer) * 0.95, z);
            bool ball = lsRand(i * 3u + 1u) < 0.35;
            float halfSize = mix(0.24, 0.4, lsRand(i * 3u + 2u));
            spawnRenderable(body, slot, ball ? SG_SHAPE_SPHERE : SG_SHAPE_BOX, pos, randomRotation(i * 7u), halfSize, 500.0, vec3(0.0), tint(i));
            return;
        }
        if (sgBodyAlive(body) && sgBodyPosition(body).y < KILL_Y) {
            uint seed = i * 7919u + uint(iTick) * 31u;
            sgSetTransform(body, dropPoint(seed), randomRotation(seed + 5u));
            sgSetVelocity(body, vec3(0.0), vec3(0.0));
            sgWakeBody(body);
        }
        return;
    }

    // thread RAIN_COUNT: wrecking balls from the fly camera
    if (i == RAIN_COUNT && sgKeyPressed(SG_MOUSE_LEFT) > 0.5 && FlyCamera_Count() > 0u) {
        uint k = sg_state[S_NEXT_BALL] % BALL_COUNT;
        sg_state[S_NEXT_BALL] = k + 1u;
        uint body = BODY_BASE + RAIN_COUNT + k;
        uint slot = SLOT_BASE + RAIN_COUNT + k;
        vec3 eye = sgFromSbox(FlyCamera_Get_Eye(0u));
        vec3 dir = sgDirFromSbox(FlyCamera_Get_Aim(0u));
        vec3 pos = eye + dir * 3.0;
        if (sg_instances[slot].flags == 0u)
            spawnRenderable(body, slot, SG_SHAPE_SPHERE, pos, vec4(0.0, 0.0, 0.0, 1.0), 1.2, 4000.0, dir * 45.0, vec3(0.15));
        else {
            sgSetTransform(body, pos, vec4(0.0, 0.0, 0.0, 1.0));
            sgSetVelocity(body, dir * 45.0, vec3(0.0));
            sgWakeBody(body);
        }
    }
}
