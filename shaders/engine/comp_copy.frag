#version 450
// The components' gated screen chain (comp_module.c "draw gate"): copies the second HDR image back into the view's,
// pixel for pixel, when an odd number of screen passes ran this frame.
layout(set = 0, binding = 0) uniform sampler2D sg_src;
layout(location = 0) out vec4 color;
void main()
{
    color = texelFetch(sg_src, ivec2(gl_FragCoord.xy), 0);
}
