// Voice slots driven from the GPU (the GPU# wrappers of Sound.Loop2D / Loop / Stop, sgpu_gsharp.glsl): a flat loop
// refreshed every tick for 1 s and then left alone (it fades out), a positional loop 200 in. to the camera's left with
// a 1600 in. range (gain (1600 / 20) / 200 = 0.4) from 1.5 s, stopped by sgSoundStop at 2.2 s.
// tests/gsharp/sounds/Looper.gs is the same component in GPU#.
#include "sgpu_gsharp.glsl"
[State] float Age;
void OnStart() { Age = 0.0; }
void OnFixedUpdate()
{
    Age += iTickDelta;
    if (Age < 1.008) sgSoundLoop2D(0, 0, 0.5, 1.0);
    vec3 left = sgCameraPositionSbox() + sgRotate(sgCameraRotationSbox(), vec3(0.0, 200.0, 0.0));
    if (Age >= 1.508 && Age < 2.208) sgSoundLoopSbox(1, 0, left, 0.5, 1.0, 1600.0);
    else if (Age >= 2.208 && Age < 2.208 + iTickDelta) sgSoundStop(1, 0.05);   /* faster than the timeout's fade */
}
