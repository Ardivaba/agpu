/* synty_text.glsl — a text out of a data texture (SyntySubtitles.gsx): tools/make-voices.mjs writes every line's text
   into ragdoll/voice-text.bin, a row a line: texel 0 the lengths of its parts (a long line has up to three) and how
   many, then for each part 16 texels of 8 characters, two characters a float (the low one + 256 * the high one). So what is said is data, not six hundred strings compiled into a kernel. */
#ifndef SYNTY_TEXT_GLSL
#define SYNTY_TEXT_GLSL

uvec4 stTextFour_(vec4 a, vec4 b)
{
    return uvec4(uint(a.x) | (uint(a.y) << 16), uint(a.z) | (uint(a.w) << 16), uint(b.x) | (uint(b.y) << 16), uint(b.z) | (uint(b.w) << 16));
}
SgText stText(int len, vec4 a0, vec4 b0, vec4 a1, vec4 b1, vec4 a2, vec4 b2, vec4 a3, vec4 b3, vec4 a4, vec4 b4, vec4 a5, vec4 b5, vec4 a6, vec4 b6, vec4 a7, vec4 b7)
{
    return SgText(uint(clamp(len, 0, 128)), uvec4[8](stTextFour_(a0, b0), stTextFour_(a1, b1), stTextFour_(a2, b2), stTextFour_(a3, b3),
                                                     stTextFour_(a4, b4), stTextFour_(a5, b5), stTextFour_(a6, b6), stTextFour_(a7, b7)));
}

#endif
