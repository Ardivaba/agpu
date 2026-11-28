// A little arpeggio, shared by the Sound tab (what you hear) and the Image (what you see)
vec2 tone( float time )
{
    float notes[4] = float[4]( 220.0, 277.18, 329.63, 440.0 );
    float f = notes[ int( time * 4.0 ) & 3 ];
    float env = exp( -6.0 * fract( time * 4.0 ) );
    float v = sin( 6.2831853 * f * time ) * env * 0.3;
    return vec2( v, v );
}
