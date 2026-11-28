// [Draw] hooks on the component's own mesh: the vertex hook scales the ball about its centre (shadows follow), the
// pixel hook paints it with an unlit tint read from a [Property] and a [Local] field.
[Property, Color] vec3 Tint = vec3(0.0, 1.0, 0.0);
[Property] float Grow = 1.0;
[Local] float Boost = 1.0;

[Draw] SgVertexOut Inflate(SgVertex v)
{
    return sgProject(Position + (v.position - Position) * Grow);
}

[Draw] vec4 Shade(SgSurface s)
{
    return vec4(Tint * Boost, 1.0);
}
