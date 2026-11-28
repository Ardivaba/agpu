//@ title "Bobber"
//@ category "Motion"
//@ icon "waves"

[Property, Range(0, 200), Title("Amplitude (in)")] float Amplitude = 16.0;
[Property, Range(0, 5)] float Frequency = 0.5;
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
