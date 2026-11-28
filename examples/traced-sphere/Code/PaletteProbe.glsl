//@ title "Palette Probe"
//@ category "Rendering"
//@ description "Reads another component's DataTexture in OnUpdate (cross-type texture access with sgTexture)"
[Property] Entity Sphere;
[State] vec4 Sample;

void OnUpdate()
{
    uint i = TracedSphere_Find(Sphere);
    if (i == SG_NONE) return;
    Sample = texelFetch(sgTexture(TracedSphere_Get_Palette(i)), ivec2(0, 0), 0);
}
