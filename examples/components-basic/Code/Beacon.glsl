//@ title "Beacon"
//@ category "Gameplay"
// Counts ticks and reports when it is removed (OnDestroy → a user event the host can see).

#include "BeaconShared.glsl"

[Property] uint Code = 7;
[State] uint Ticks;

void OnFixedUpdate() { Ticks += 1u; }

void OnDestroy()
{
    sgEmit(BEACON_EVENT, Code, Ticks);
}
