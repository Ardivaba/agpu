//@ title "Thruster Hum"
//@ category "Audio"
//@ description "A humming thruster: its pitch and loudness follow how fast the GameObject moves (OnAudio)"
// Procedural audio on the GPU: OnAudio returns this instance's stereo sample at audio time t. The engine renders a
// few frames of samples ahead every frame for all instances, blending the fields from one block to the next, so the
// hum glides with Speed instead of stepping every tick. sgAudioAt pans and attenuates it from the listener (the camera).
[Property, Range(20, 400)] float BaseHz = 70.0;       // idle pitch
[Property, Range(0, 2)] float HzPerSpeed = 0.5;        // extra Hz per inch/s
[Property, Range(0, 1)] float Volume = 0.2;
[Property] float Range = 2000.0;                       // inches until silent
[State] vec3 LastPos;
[State] float Speed;                                   // inches/s, smoothed
void OnStart() { LastPos = Position; Speed = 0.0; }
void OnFixedUpdate()
{
    float v = length(Position - LastPos) / max(iTickDelta, 1e-4);
    LastPos = Position;
    Speed = mix(Speed, min(v, 1000.0), 0.15);
}
vec2 OnAudio(float t)
{
    float drive = clamp(Speed / 200.0, 0.0, 1.0);
    float hz = BaseHz + HzPerSpeed * Speed;
    float p = sgOsc(0, hz);
    /* a buzzy hum: fundamental, two harmonics (the second slightly detuned: beating), breath noise when moving fast */
    float s = sin(6.2831853 * p) + 0.45 * sin(12.566371 * p) + 0.2 * sin(18.849556 * sgOsc(1, hz * 1.003)) + 0.25 * drive * sgAudioNoise();
    return sgAudioAt(Position, Volume * (0.35 + 0.65 * drive) * 0.6 * s, Range);
}
