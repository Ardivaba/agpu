// [Draw(AfterLighting)] screen hooks, gated per machine: only the instance whose Slot is this machine's player runs.
// GroundTint reconstructs the world position (s&box Z = 0 is the ground) and tints it blue; Vignette darkens the
// corners and adds Add (the other player's instance would turn everything red).
[Property] int Slot = 0;
[Property] float Vignette = 0.8;
[Property] vec3 Add = vec3(0.0);

[Draw(AfterLighting)] vec4 GroundTint(SgScreenPixel px)
{
    if (Slot != iPlayer) return px.color;
    if (px.depth < 1e20 && abs(px.worldPos.z) < 2.0) return vec4(px.color.rgb * vec3(0.5, 0.5, 1.5), px.color.a);
    return px.color;
}

[Draw(AfterLighting)] vec3 Vignetting(SgScreenPixel px)
{
    if (Slot != iPlayer) return px.color.rgb;
    float e = smoothstep(0.3, 0.7, length(px.uv - 0.5));
    /* sgSceneColor* sample the image as it was before this type's pass: blend, keep px.color (the tint) */
    vec3 c = mix(px.color.rgb, sgSceneColorBlur(px.uv, 6.0 * e).rgb, 0.3 * e);
    return mix(c, vec3(0.0), e * Vignette) + Add;
}
