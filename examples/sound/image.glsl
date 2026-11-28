// The waveform of the next 20 ms
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec2 uv = fragCoord / iResolution.xy;
    float v = tone( iTime + uv.x * 0.02 ).x;
    float d = abs( uv.y - 0.5 - v ) * iResolution.y;
    fragColor = vec4( vec3( 0.1, 0.12, 0.15 ) + vec3( 0.3, 1.0, 0.6 ) * smoothstep( 2.0, 0.0, d ), 1.0 );
}
