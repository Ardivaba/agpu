// Ringworld harness - Buffer A (every tick): the fly camera. iChannel0 = Buffer A (last tick), iChannel1 = keyboard.
//
//   texel 0: eye (inches, s&box space), 1 once started
//   texel 1: orientation (quaternion xyzw: forward = X, left = Y, up = Z)
//   texel 2: the preset last chosen, the speed (inches per second)
//
// Mouse looks (turning about the camera's own axes, so it works upside down in space), W A S D fly, Space / Ctrl up
// and down, Q / E roll, Shift is five times faster. The speed follows the distance to the nearest ring, so you can walk
// over the land and still cross the 36 km between the rings in seconds. Inside a ring the camera levels itself to the
// ring's up (towards its axis) and turns with the ring. Keys 1-4 jump to the preset views.

#include "view.glsl"
#include "scene.glsl"

float key(int code) {
    return texelFetch(iChannel1, ivec2(code, 0), 0).x;
}

float keyPressed(int code) {
    return texelFetch(iChannel1, ivec2(code, 1), 0).x;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    ivec2 px = ivec2(fragCoord);
    vec4 s0 = texelFetch(iChannel0, ivec2(0, 0), 0);
    vec4 s1 = texelFetch(iChannel0, ivec2(1, 0), 0);
    vec4 s2 = texelFetch(iChannel0, ivec2(2, 0), 0);
    vec3 eye = s0.xyz;
    vec4 rot = s1;
    float preset = s2.x;
    float dt = iTickDelta > 0.0 ? iTickDelta : iTimeDelta;

    int jump = s0.w < 0.5 ? VIEW : 0;
    for (int k = 1; k <= 4; k++) if (keyPressed(48 + k) > 0.5) jump = k;
    if (key(8) > 0.5) jump = int(max(preset, 1.0));     // Backspace: back to the last preset
    if (jump > 0) {
        presetView(jump, eye, rot);
        preset = float(jump);
    } else {
        rot = normalize(rot);
        // look: yaw about the camera's up, pitch about its left; Q / E roll about its forward
        float sens = radians(0.12);
        float roll = (key(69) - key(81)) * radians(70.0) * dt;
        rot = quatMul(rot, quatAxisAngle(vec3(0.0, 0.0, 1.0), -iMouseDelta.x * sens));
        rot = quatMul(rot, quatAxisAngle(vec3(0.0, 1.0, 0.0), -iMouseDelta.y * sens));
        rot = quatMul(rot, quatAxisAngle(vec3(1.0, 0.0, 0.0), roll));
        vec3 f = quatRotate(rot, vec3(1.0, 0.0, 0.0));
        vec3 l = quatRotate(rot, vec3(0.0, 1.0, 0.0));
        vec3 u = quatRotate(rot, vec3(0.0, 0.0, 1.0));

        // the nearest ring: how fast to go, which way is up, and whether to turn with it
        vec3 upA, upB;
        bool inA, inB;
        float dA = ringDistance(eye, RING_A_POS, RING_A_ROT, upA, inA);
        float dB = ringDistance(eye, RING_B_POS, RING_B_ROT, upB, inB);
        float dist = min(dA, dB);
        float speed = clamp(dist * 0.25, 400.0, 4.0e5) * (key(16) > 0.5 ? 5.0 : 1.0);

        vec3 move = f * (key(87) - key(83)) + l * (key(65) - key(68)) + u * (key(32) - key(17));
        if (dot(move, move) > 0.0) eye += normalize(move) * speed * dt;
        // (stay within 250 km, where floats still place things to the inch)
        if (length(eye) > 1.0e7) eye *= 1.0e7 / length(eye);

        // level to the ring you are in (unless rolling by hand), and turn with it
        if ((inA || inB) && abs(key(69) - key(81)) < 0.5) {
            vec3 want = dA < dB ? upA : upB;
            vec3 w = want - f * dot(want, f);
            if (dot(w, w) > 1e-6) {
                w = normalize(w);
                float ang = atan(dot(cross(u, w), f), dot(u, w));
                rot = quatMul(rot, quatAxisAngle(vec3(1.0, 0.0, 0.0), ang * min(dt * 3.0, 1.0)));
            }
        }
        if (inB && dB < dA && RING_B_DAY > 0.0) {
            vec3 axis = quatRotate(RING_B_ROT, vec3(0.0, -1.0, 0.0));
            vec4 turn = quatAxisAngle(axis, 6.28318531 / RING_B_DAY * dt);
            eye = RING_B_POS + quatRotate(turn, eye - RING_B_POS);
            rot = quatMul(turn, rot);
        }
        s2.y = speed;
    }

    if (px.x == 0) fragColor = vec4(eye, 1.0);
    else if (px.x == 1) fragColor = normalize(rot);
    else if (px.x == 2) fragColor = vec4(preset, s2.y, 0.0, 0.0);
    else fragColor = vec4(0.0);
}
