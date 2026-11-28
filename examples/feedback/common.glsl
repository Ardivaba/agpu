// Shared by every pass: where the orbiting dot is at time t.
vec2 dotPosition( float t, vec2 res )
{
    return res * 0.5 + vec2( cos( t * 2.0 ), sin( t * 3.0 ) ) * res.y * 0.35;
}
