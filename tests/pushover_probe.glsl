// Test probe added to a copy of examples/pushover by tests/run.mjs (netphysics test): every frame, log the crates'
// summed physics position (m), their count, and the largest distance (m) of a crate from its Home (a PushoverCrate
// component field, s&box inches). The components' accessors come from the components module's GLSL for passes.
// Host and client logs are compared to check that physics bodies and component state are replicated.
#include "sgpu_physics.glsl"

void mainCompute( uvec3 id )
{
    vec3 sum = vec3( 0.0 );
    float maxd = 0.0;
    uint n = 0u;
    for ( uint i = 0u; i < PushoverCrate_Count(); i++ )
    {
        uint b = sgFindBody( PushoverCrate_Get_Entity( i ) );
        if ( b == SG_NONE || !sgBodyAlive( b ) ) continue;
        sum += sgBodyPosition( b );
        n++;
        maxd = max( maxd, length( sgBodyPositionSbox( b ) - PushoverCrate_Get_Home( i ) ) * 0.0254 );
    }
    sgLog( 7u, n, vec4( sum, maxd ) );
}
