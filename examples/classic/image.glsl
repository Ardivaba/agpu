// Shadertoy's "new shader" template, unchanged except for test markers:
// a pure red square in the bottom-left corner and a pure blue one in the top-right (checks orientation).
void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec2 uv = fragCoord / iResolution.xy;
    vec3 col = 0.5 + 0.5 * cos( iTime + uv.xyx + vec3( 0, 2, 4 ) );
    if ( fragCoord.x < 16.0 && fragCoord.y < 16.0 ) col = vec3( 1.0, 0.0, 0.0 );
    if ( fragCoord.x > iResolution.x - 16.0 && fragCoord.y > iResolution.y - 16.0 ) col = vec3( 0.0, 0.0, 1.0 );
    fragColor = vec4( col, 1.0 );
}
