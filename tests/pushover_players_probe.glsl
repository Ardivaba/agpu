// Test probe added to a copy of examples/pushover by tests/run.mjs (predict test): every frame, log each of the first
// two players' Feet (s&box inches) so the client's own trajectory can be checked for snap-backs and the host's player
// compared across machines.
void mainCompute( uvec3 id )
{
    for ( uint i = 0u; i < PushoverPlayer_Count(); i++ )
    {
        int slot = PushoverPlayer_Get_Slot( i );
        if ( slot < 0 || slot > 1 ) continue;
        sgLog( 8u, uint( slot ), vec4( PushoverPlayer_Get_Feet( i ), float( iFrame ) ) );
    }
}
