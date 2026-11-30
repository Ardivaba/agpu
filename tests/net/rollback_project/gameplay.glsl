// One thread owns the state: every connected seat's arrow keys move its counter; word 0 folds everything into a running
// hash, so a single wrong input anywhere in the past shows up in every later tick.
void mainCompute( uvec3 id )
{
    uint h = sgStateU( 0 );
    for ( int p = 0; p < sgPlayerCount(); p++ )
    {
        uint f = sgNetSlotFlags( p );
        if ( ( f & SG_NET_CONNECTED ) == 0u ) continue;
        int x = sgStateI( 1 + p ) + int( sgPlayerKey( p, SG_KEY_RIGHT ) ) - int( sgPlayerKey( p, SG_KEY_LEFT ) );
        sgSetI( 1 + p, x );
        h = h * 31u + uint( x ) * 7u + uint( p ) + ( f & SG_NET_JOINED );
    }
    sgSetU( 0, h ^ uint( iTick ) );
    sgSetI( 10, iTick );
    sgSetI( 11, sgStateI( 11 ) + 1 );
}
