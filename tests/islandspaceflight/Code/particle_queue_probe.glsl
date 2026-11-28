// Fixture-only visibility into the native particle queue; never included in the game.
vec4 particleQueueHeader() { return vec4(sg_pq[3], sg_pq[4], sg_pq[8], sg_pq[6]); }
vec4 particleQueueMap() { return vec4(sgParticleEmittersOf(30u), sgParticleEmittersOf(50u), sgParticlesCount(50u), sg_pq[0]); }
