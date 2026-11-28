// landslide.glsl — constants shared by the rain pass and the HUD. Runtime space: meters, +Y up.
#ifndef LANDSLIDE_GLSL
#define LANDSLIDE_GLSL

#define RAIN_COUNT      10000u   // physics bodies in the landslide
#define BALL_COUNT      32u      // wrecking balls (left click), recycled round robin
#define BODY_BASE       64u      // first physics body slot used here (the scene's static bodies sit below it)
#define SLOT_BASE       64u      // first scene instance slot used here (the scene's own entities sit below it)

#define MESH_CUBE       0u       // indices into scene.json "meshes"
#define MESH_BALL       1u
#define MAT_BODY        0u       // index into scene.json "materials"

// The slope: 45 degrees, falling towards +X. Its top surface is the line y = SURFACE_C - x.
#define SURFACE_C       20.7
#define SPAWN_X0        -19.0    // spawn block, along the upper half of the slope
#define SPAWN_X1        -3.0
#define SPAWN_Z         11.0
#define KILL_Y          -40.0    // bodies below this go back to the top

// sg_state words
#define S_NEXT_BALL     0

#define SG_BODYF_EXPORT 1024u    // body drives a scene instance (its user id is the slot)

uint lsHash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float lsRand(uint seed) { return float(lsHash(seed) & 0xFFFFFFu) / 16777216.0; }

#endif
