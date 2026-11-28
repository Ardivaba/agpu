//@ title "Pushover Round"
//@ category "Pushover"
//@ icon "timer"
//@ order -10
//@ description "Round flow: warm-up, play, round over, repeat. Put one in the scene (on a Game object)."
#include "pushover_shared.glsl"

[Property, Range(10, 900), Title("Round length (s)")] float RoundSeconds = 180.0;
[Property, Range(0, 30), Title("Warm-up (s)")] float WarmupSeconds = 3.0;
[Property, Range(0, 30), Title("Round over (s)")] float OverSeconds = 8.0;

[State] int Phase;            // PO_PHASE_*
[State] float TimeLeft;       // seconds left in the phase
[State] int Round;            // increments when a new round starts; players and crates reset when it changes
[State] uint LastScorer;      // player slot + 1 of the last point, 0 = none
[State] float LastScoreTime;  // iTime of the last point
[State] float Fps;            // smoothed frame rate for the HUD (this machine)

void OnStart()
{
    Phase = PO_PHASE_WARMUP;
    TimeLeft = WarmupSeconds;
    Round = 1;
    LastScorer = 0u;
}

void OnFixedUpdate()
{
    if (poIsClient()) return;   // the host runs the clock; clients get it replicated
    TimeLeft -= iTickDelta;
    if (TimeLeft > 0.0) return;

    if (Phase == PO_PHASE_WARMUP) { Phase = PO_PHASE_PLAY; TimeLeft = RoundSeconds; sgSound2D(PO_SND_ROUND, 0.7, 1.2); }
    else if (Phase == PO_PHASE_PLAY) { Phase = PO_PHASE_OVER; TimeLeft = OverSeconds; sgSound2D(PO_SND_ROUND, 0.7, 0.8); }
    else { Phase = PO_PHASE_WARMUP; TimeLeft = WarmupSeconds; Round += 1; LastScorer = 0u; }
}

void OnUpdate()
{
    // this machine's frame rate: kept in non-replicated state so a client shows its own, not the host's
    float k = clamp(iTimeDelta * 3.0, 0.0, 1.0);
    float fps = uintBitsToFloat(sg_state[PO_LOCAL_FPS]);
    sg_state[PO_LOCAL_FPS] = floatBitsToUint(fps <= 0.0 ? iFrameRate : mix(fps, iFrameRate, k));
}
