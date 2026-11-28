/* particles.h — GPU particle systems (internal module API). See src/particles/README.md and
   shaders/particles/sgpu_particles.glsl (what gameplay uses). */
#ifndef SGPU_PARTICLES_H
#define SGPU_PARTICLES_H

#include "core/gpu.h"
#include <stdbool.h>

#define SG_PARTICLES_BINDING 26                    /* SgParticleQueue in every scene pass (module range of sgpu.glsl) */
#define SG_PARTICLES_EMITTER_TYPE "ParticleEmitter" /* the built-in component type the particle module consumes */

/* True for component types the particle module handles (the components module doesn't warn about them). */
bool sg_particles_is_builtin_type(const char* type);

/* Exported from sgpu.dll (include/sgpu.h): sg_particles_schema_json, sg_game_particle_stats. */

#endif
