//@ title "Follower"
//@ category "Motion"
//@ icon "near_me"
// Chases another GameObject. Uses the target's Bobber (if it has one) to hover above its amplitude.

[Property, Title("Target")] Entity Target = 0;
[Property] vec3 Offset = vec3(0.0, 0.0, 30.0);
[Property, Range(0, 20)] float Speed = 4.0;
[State] float Distance;

void OnFixedUpdate()
{
    if (Target == 0u || !sgEntityExists(Target)) return;
    vec3 goal = sgEntityPosition(Target) + Offset;
    if (Bobber_Has(Target)) goal.z += Bobber_Get_Amplitude(Bobber_Find(Target)) * 0.5;
    Position = mix(Position, goal, clamp(Speed * iTickDelta, 0.0, 1.0));
    vec3 d = goal - Position;
    Distance = length(d);
    if (dot(d.xy, d.xy) > 1e-4) Rotation = sgRotationLookAt(vec3(d.xy, 0.0));
}
