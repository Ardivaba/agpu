// A positioned voice crossing in front of the camera (the listener) from its left (+Y) to its right (-Y) in 2 s:
// sgAudioAt pans it with equal power and attenuates it with distance.
[Property] float Speed = 400.0;   // inches per second
[State] float Age;
void OnStart() { Age = 0.0; }
void OnFixedUpdate()
{
    Age += iTickDelta;
    Position = vec3(0.0, 400.0 - Speed * clamp(Age, 0.0, 2.0), 40.0);
}
vec2 OnAudio(float t)
{
    return sgAudioAt(Position, 0.3 * sin(6.2831853 * sgOsc(0, 330.0)), 5000.0);
}
