#include "hud.glsl"

// Draws the dot (pure green) from sg_state, and two check blocks at the bottom left (white = ok, red = wrong):
//   block 1: the gameplay pass ran exactly iTick times (sg_state survived every tick)
//   block 2: Buffer A (tick rate, reading itself) counted the same number of ticks
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec3 col = vec3( 0.08, 0.09, 0.12 ) + 0.04 * sin( fragCoord.x * 0.05 );
    vec2 pos = sgStateV2( S_POS );
    if ( length( fragCoord - pos ) < 6.0 ) col = vec3( 0.0, 1.0, 0.0 );

    float ticks = texelFetch( iChannel0, ivec2( 0, 0 ), 0 ).x;
    bool okState = sgStateI( S_TICKS ) == iTick;
    bool okBuffer = ticks == float( iTick );
    if ( fragCoord.y < 8.0 && fragCoord.x < 8.0 ) col = okState ? vec3( 1.0 ) : vec3( 1.0, 0.0, 0.0 );
    else if ( fragCoord.y < 8.0 && fragCoord.x >= 10.0 && fragCoord.x < 18.0 ) col = okBuffer ? vec3( 1.0 ) : vec3( 1.0, 0.0, 0.0 );

    float t = hudCoverage( fragCoord, sgStateI( S_SHOTS ) );
    col = mix( col, vec3( 1.0, 0.9, 0.3 ), t );
    fragColor = vec4( col, 1.0 );
}
