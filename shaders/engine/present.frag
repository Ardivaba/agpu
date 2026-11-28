#version 450
// Presents a Shadertoy Image pass: its row 0 is the bottom (GL convention), the view's row 0 is the top, so flip.
// Colours are clamped and written as they are into a UNORM (non-sRGB) target, exactly like shadertoy.com's canvas.
layout(set = 0, binding = 0) uniform sampler2D sg_image;
layout(push_constant) uniform Push { vec2 size; vec2 pad; } pc;
layout(location = 0) out vec4 color;
void main()
{
    vec2 uv = vec2(gl_FragCoord.x / pc.size.x, 1.0 - gl_FragCoord.y / pc.size.y);
    color = vec4(clamp(textureLod(sg_image, uv, 0.0).rgb, 0.0, 1.0), 1.0);
}
