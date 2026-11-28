// A GLSL include that GPU# code calls through a [GlslBuiltins] helper class (Interop.gs's ExtMath): a macro, a
// function returning a value, one with inout and out parameters.

#ifndef EXT_MATH_GLSL
#define EXT_MATH_GLSL 1

#define EXT_SCALE 2.5

float extTwice(float x) { return 2.0 * x; }

void extSwapScale(inout float a, inout float b, float k, out float sum)
{
    float t = a;
    a = b * k;
    b = t * k;
    sum = a + b;
}

#endif
