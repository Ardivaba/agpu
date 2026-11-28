// One thread per player, at the fixed tick rate. On the host every connected player's keys arrive through the
// players texture (sgPlayerKey); a client only knows its own keys, predicts its own dot and gets everything else
// from the host's snapshots of sg_state.
void mainCompute( uvec3 id )
{
    int p = int( id.x );
    if ( p >= MAX_PLAYERS || p >= sgPlayerCount() ) return;
    int base = p * 4;
    if ( sgStateI( base + 2 ) == 0 )
    {
        if ( !sgInput( p ).connected ) return;
        sgSetV2( base, startPosition( p, iResolution.xy ) );
        sgSetI( base + 2, 1 );   // active (sticky; replicated)
    }
    vec2 dir = vec2( sgPlayerKey( p, KEY_D ) - sgPlayerKey( p, KEY_A ), sgPlayerKey( p, KEY_W ) - sgPlayerKey( p, KEY_S ) );
    vec2 pos = clamp( sgStateV2( base ) + dir * SPEED, vec2( 6.0 ), iResolution.xy - 6.0 );
    sgSetV2( base, pos );
}
