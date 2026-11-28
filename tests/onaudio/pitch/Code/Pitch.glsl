// Pitch follows a [State] field that changes every tick: 300 Hz +- 200 Hz, 0.5 Hz sweep. sgOsc keeps the phase
// continuous through the frequency changes and across blocks.
[State] float Hz;
[State] float Age;
void OnStart() { Hz = 300.0; Age = 0.0; }
void OnFixedUpdate()
{
    Age += iTickDelta;
    Hz = 300.0 + 200.0 * sin(6.2831853 * 0.5 * Age);
}
vec2 OnAudio(float t)
{
    float s = 0.4 * sin(6.2831853 * sgOsc(0, Hz));
    return vec2(s, s);
}
