// Shows Buffer A. The bottom-left 8x8 block shows the frame counter as grey (count / 255) and the block next to it is
// green when the counter equals iFrame + 1 (the buffer really saw every previous frame), red otherwise.
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec4 counter = texelFetch( iChannel0, ivec2( 0, 0 ), 0 );
    if ( fragCoord.y < 8.0 && fragCoord.x < 8.0 ) { fragColor = vec4( vec3( counter.x / 255.0 ), 1.0 ); return; }
    if ( fragCoord.y < 8.0 && fragCoord.x < 16.0 )
    {
        fragColor = counter.x == float( iFrame + 1 ) ? vec4( 0.0, 1.0, 0.0, 1.0 ) : vec4( 1.0, 0.0, 0.0, 1.0 );
        return;
    }
    fragColor = vec4( texture( iChannel0, fragCoord / iResolution.xy ).rgb, 1.0 );
}
