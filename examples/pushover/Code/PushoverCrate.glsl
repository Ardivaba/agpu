//@ title "Pushover Crate"
//@ category "Pushover"
//@ icon "inventory_2"
//@ description "A crate worth a point to whoever pushed it last when it falls off the platform. It then drops back in."
#include "pushover_shared.glsl"

[Property, Title("Fall-off height (in)")] float KillHeight = -472.0;
[Property, Title("Drop height (in)")] float DropHeight = 315.0;

[State] vec3 Home;           // where the crate started
[State] vec4 HomeRotation;
[State] uint LastPusher;     // player slot + 1 of whoever pushed it last, 0 = nobody (set by PushoverPlayer)
[State] int SeenRound;

void OnStart()
{
    Home = Position;
    HomeRotation = Rotation;
    LastPusher = 0u;
    SeenRound = poRound();
}

void putBack(vec3 at)
{
    sgSetTransformSbox(Body, at, HomeRotation);
    sgSetVelocitySbox(Body, vec3(0.0), vec3(0.0));
    sgWakeBody(Body);
    LastPusher = 0u;
}

void OnFixedUpdate()
{
    if (Body == SG_NONE || poIsClient()) return;   // the host decides; clients see the replicated bodies

    // a new round puts every crate back where it started
    int round = poRound();
    if (round != SeenRound) { SeenRound = round; putBack(Home); return; }

    if (sgBodyPositionSbox(Body).z >= KillHeight) return;

    // it fell off: a point for whoever pushed it last (during play), then drop it back in from above home
    if (LastPusher != 0u && poPhase() == PO_PHASE_PLAY) {
        uint p = poFindPlayer(int(LastPusher) - 1);
        if (p != SG_NONE) PushoverPlayer_Set_Score(p, PushoverPlayer_Get_Score(p) + 1);
        if (poHasRound()) {
            PushoverRound_Set_LastScorer(0u, LastPusher);
            PushoverRound_Set_LastScoreTime(0u, iTime);
        }
        sgSound2D(PO_SND_SCORE, 0.6, 1.0);
    }
    uint seed = EntityId * 7919u + uint(iTick);
    putBack(Home + vec3((poRand(seed) - 0.5) * 40.0, (poRand(seed + 1u) - 0.5) * 40.0, DropHeight + 160.0 * poRand(seed + 2u)));
}
