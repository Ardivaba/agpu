// Gameplay as a compute pass at the fixed tick rate: one thread owns the game state.
void mainCompute( uvec3 id )
{
    if ( sgStateI( S_INIT ) == 0 )
    {
        sgSetV2( S_POS, iResolution.xy * 0.5 );
        sgSetI( S_INIT, 1 );
    }
    vec2 dir = vec2( sgKey( SG_KEY_RIGHT ) - sgKey( SG_KEY_LEFT ), sgKey( SG_KEY_UP ) - sgKey( SG_KEY_DOWN ) );
    vec2 pos = clamp( sgStateV2( S_POS ) + dir * SPEED, vec2( 0.0 ), iResolution.xy );
    sgSetV2( S_POS, pos );
    sgSetI( S_TICKS, sgStateI( S_TICKS ) + 1 );

    // iChannel1 is the keyboard too (the classic way); pressed is "since the previous tick" in tick passes
    if ( texelFetch( iChannel1, ivec2( SG_KEY_SPACE, 1 ), 0 ).x > 0.5 )
    {
        sgSetI( S_SHOTS, sgStateI( S_SHOTS ) + 1 );
        sgEmit( SG_EVENT_USER, uint( sgStateI( S_SHOTS ) ), uint( iTick ), vec4( pos, 0.0, 0.0 ) );
        sgSound( 1, vec3( 0.0 ), 1.0, 1.0 );
    }
}
