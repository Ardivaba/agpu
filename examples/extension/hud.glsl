// Project-relative include (examples/extension/hud.glsl), itself including an engine include. Both are expanded by
// sgpu before compiling, so the SPIR-V cache key covers their contents.
#include "sgpu_text.glsl"

// iTick and the number of Space presses, top left
float hudCoverage( vec2 fragCoord, int shots )
{
    float t = sgPrintInt( fragCoord, vec2( 8.0, iResolution.y - 20.0 ), 1.0, iTick, 5 );
    return max( t, sgPrintInt( fragCoord, vec2( 64.0, iResolution.y - 20.0 ), 1.0, shots, 2 ) );
}
