// Buffer A reads itself (iChannel0 = last frame): the old picture fades and the dot is drawn on top.
// Texel (0, 0) counts frames instead: last frame's count + 1, so after N frames it holds N (tests check it).
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec2 uv = fragCoord / iResolution.xy;
    vec4 previous = texture( iChannel0, uv );
    if ( ivec2( fragCoord ) == ivec2( 0, 0 ) )
    {
        fragColor = vec4( previous.x + 1.0, float( iFrame + 1 ), 0.0, 1.0 );
        return;
    }
    float d = length( fragCoord - dotPosition( iTime, iResolution.xy ) );
    vec3 dotColor = 0.5 + 0.5 * cos( iTime + vec3( 0.0, 2.0, 4.0 ) );
    vec3 col = previous.rgb * 0.97 + dotColor * smoothstep( 8.0, 6.0, d );
    fragColor = vec4( col, 1.0 );
}
