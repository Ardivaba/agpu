#version 450
layout(location = 0) in vec4 vColor;
layout(location = 0) out vec4 outColor;
void main() {
    /* line colors are given in sRGB (like UI colors); the HDR target is linear */
    outColor = vec4(pow(vColor.rgb, vec3(2.2)), vColor.a);
}
