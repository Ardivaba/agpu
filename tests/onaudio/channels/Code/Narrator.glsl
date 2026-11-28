// Sound channels (GPU# Sound.Play2D( id, volume, pitch, channel )): a loud line on channel 1, then a quiet one on the
// same channel at 0.3 s (it cuts the first with a 60 ms fade); a loud line on channel 2 at 1.2 s and a quiet one on
// channel 3 at 1.5 s (both keep playing). tests/gsharp/sounds/Narrator.gs is the same component in GPU#.
[State] float Age;
void OnStart() { Age = 0.0; }
void OnFixedUpdate()
{
    Age += iTickDelta;   /* each play fires on the first tick past its time (times between ticks) */
    if (Age < 1.5 * iTickDelta) sgSound2DChannel(0, 0.5, 1.0, 1);
    if (Age >= 0.308 && Age < 0.308 + iTickDelta) sgSound2DChannel(0, 0.1, 1.0, 1);
    if (Age >= 1.208 && Age < 1.208 + iTickDelta) sgSound2DChannel(0, 0.5, 1.0, 2);
    if (Age >= 1.508 && Age < 1.508 + iTickDelta) sgSound2DChannel(0, 0.1, 1.0, 3);
}
