// A fixed-size (64x8) buffer at the tick rate, reading itself: texel (0,0).x counts ticks, row 1 records the dot's
// x position of the last 64 ticks (a ring indexed by iTick).
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    ivec2 p = ivec2( fragCoord );
    vec4 previous = texelFetch( iChannel0, p, 0 );
    if ( p == ivec2( 0, 0 ) ) { fragColor = vec4( previous.x + 1.0, 0.0, 0.0, 1.0 ); return; }
    if ( p.y == 1 && p.x == iTick % 64 ) { fragColor = vec4( sgStateF( S_POS ), 0.0, 0.0, 1.0 ); return; }
    fragColor = previous;
}
