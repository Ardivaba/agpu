//@ title "Test Haze"
//@ order 10
// Non-blocking: dims what is behind it (the pixel colour and a pending continuation) without claiming depth.
[Property] float Radius = 18.0;
[Property] float Strength = 0.0;

bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (sgRayLevel != 0 || Strength <= 0.0) return false;
    vec3 oc = ro - Position;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - Radius * Radius);
    if (h < 0.0 || -b - sqrt(h) <= 0.0) return false;
    color *= 1.0 - Strength;
    sgAttenuateBehind(vec3(1.0 - Strength));
    return true;
}
