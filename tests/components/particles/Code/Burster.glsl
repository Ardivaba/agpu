//@ title "Burster"
// Test: a GPU component bursts another GameObject's particle emitter once, at tick 30 (sgpu_particles.glsl).
[Property] Entity Target;
[Property] int Count = 100;
[State] int Done;
void OnFixedUpdate()
{
    if (Done == 0 && iTick >= 30) { sgParticlesBurst(Target, uint(Count)); Done = 1; }
}
