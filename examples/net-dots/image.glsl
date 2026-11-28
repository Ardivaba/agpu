#include "sgpu_text.glsl"

// Every active player's dot in its colour, and the local player's slot / player count in the corner.
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec3 col = vec3( 0.07, 0.08, 0.1 ) + 0.03 * step( 0.5, fract( ( fragCoord.x + fragCoord.y ) / 32.0 ) );
    for ( int p = 0; p < MAX_PLAYERS; p++ )
    {
        if ( sgStateI( p * 4 + 2 ) == 0 ) continue;
        if ( length( fragCoord - sgStateV2( p * 4 ) ) < 6.0 ) col = playerColor( p );
    }
    float t = sgPrintInt( fragCoord, vec2( 6.0, iResolution.y - 14.0 ), 1.0, iPlayer, 1 );
    t = max( t, sgPrintInt( fragCoord, vec2( 22.0, iResolution.y - 14.0 ), 1.0, iPlayerCount, 1 ) );
    t = max( t, sgPrintInt( fragCoord, vec2( 38.0, iResolution.y - 14.0 ), 1.0, iNetRole, 1 ) );
    col = mix( col, vec3( 0.9 ), t );
    fragColor = vec4( col, 1.0 );
}
