// A 440 Hz sine whose amplitude follows a [State] field that changes every tick (a staircase at 60 Hz):
// the audio must ramp it smoothly (no clicks) and keep the phase continuous across blocks and frame rates.
[Property] float Freq = 440.0;
[State] float Amp;
[State] float Age;
void OnStart() { Amp = 0.0; Age = 0.0; }
void OnFixedUpdate()
{
    Age += iTickDelta;
    Amp = 0.25 + 0.2 * sin(6.2831853 * 0.7 * Age);
}
vec2 OnAudio(float t)
{
    float s = Amp * sin(6.2831853 * sgOsc(0, Freq));
    return vec2(s, s);
}
