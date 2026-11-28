//@ title "Bobber"
//@ category "Motion"
//@ order -10
// Bobs up and down around where it started. Distances are inches, like the s&box inspector.

[Property, Range(0, 200), Step(1)] float Amplitude = 12.0;
[Property, Range(0, 5)] float Frequency = 0.5;
[Property, Color] vec3 Tint = vec3(1.0, 0.8, 0.2);
[State] vec3 Origin;

void OnStart()
{
    Origin = Position;
}

void OnFixedUpdate()
{
    float t = float(iTick) * iTickDelta;
    Position = Origin + vec3(0.0, 0.0, Amplitude * sin(t * Frequency * 6.2831853));
}
