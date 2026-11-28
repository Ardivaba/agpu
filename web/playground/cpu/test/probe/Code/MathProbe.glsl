//@ cpu
// Every built-in and helper of sgpu_cpu.hpp, fed values that change each tick: the web's lib.js must give what the
// native C++ gives (web/playground/cpu/test/parity.test.mjs).
[Property] float Rate = 1.37;
[State] float T;
[State] int Ticks;
[State] float Time;
[State] int Tick;
[State] float Dt;
[State] vec4 Trig;
[State] vec4 Inv;
[State] vec4 Expo;
[State] vec4 Rounds;
[State] vec4 Misc;
[State] vec4 Misc2;
[State] vec3 Vecs;
[State] vec4 Dots;
[State] vec4 Quat;
[State] vec3 Angles;
[State] vec4 Slerp;
[State] vec4 Lerp;
[State] vec3 Rotated;
[State] vec3 Axes;
[State] vec4 FromAngles;
[State] vec4 AxisAngle;
[State] vec3 Perp;
[State] vec4 Fused;
[State] float Acc;
[State] vec3 VecAcc;
[State] vec2 V2;
[State] vec4 VecFns;
[State] vec3 VecFns3;
[State] float Bits;
[State] uint BitsU;
[State] vec3 Home;
[State] vec4 Keys;
[State] float Arr[8];
[State] ivec3 Loops;

const float TAU = 6.2831853;

float wave(float x, float k) { return sin(x * k) * 0.5 + 0.5; }

void OnStart()
{
    Home = Position;
    Quat = vec4(0.0, 0.0, 0.0, 1.0);
    Acc = 1.0;
    VecAcc = vec3(0.1, 0.2, 0.3);
}

void OnFixedUpdate()
{
    float dt = sgDeltaTime();
    T += dt * Rate;
    Ticks++;
    Time = iTime;
    Tick = iTick;
    Dt = iTickDelta;
    float t = T, u = wave(t, 3.1), w = t * 0.37 - 1.0;

    Trig = vec4(sin(t), cos(t), tan(t * 0.3), atan(t - 2.0));
    Inv = vec4(asin(u * 2.0 - 1.0), acos(u * 2.0 - 1.0), atan(w, u - 0.5), sqrt(t));
    Expo = vec4(exp(w), log(t + 0.5), pow(t + 0.1, u * 3.0), exp2(w) + log2(t + 1.0));
    Rounds += vec4(floor(w * 3.0), ceil(w * 3.0), round(w * 3.0), trunc(w * 3.0)) * 0.001;
    Misc = vec4(fract(t * 7.3), mod(t * 5.0, 1.7), mix(u, w, 0.3), smoothstep(0.2, 0.9, u));
    Misc2 = vec4(clamp(w, -0.5, 0.5), step(0.5, u) + sign(w) * 2.0, abs(w) + min(u, w) * 3.0 + max(u, w) * 7.0, radians(t * 50.0) + degrees(w) + inversesqrt(t + 0.1));

    vec3 a = vec3(sin(t), cos(t * 1.3), sin(t * 0.7) + 0.2), b = vec3(cos(t * 2.1), 0.3, sin(t * 1.7));
    Vecs = normalize(cross(a, b)) + reflect(a, normalize(b)) * 0.25;
    Dots = vec4(dot(a.xy, b.xy), dot(a, b), dot(vec4(a, u), vec4(b, w)), length(a) + distance(a, b) + length(a.xz) + distance(a.xy, b.yz));

    vec4 spin = sgRotationMul(sgRotationFromYaw(t * 3.0), sgRotationMul(sgRotationFromPitch(u * 20.0), sgRotationFromRoll(w * 5.0)));
    Quat = normalize(sgRotationMul(spin, Quat));
    Angles = sgRotationToAngles(Quat);
    Slerp = sgRotationSlerp(Quat, spin, u);
    Lerp = sgRotationLerp(Quat, sgRotationInverse(spin), u);
    Rotated = sgRotate(Quat, a);
    Axes = sgForward(Quat) + sgLeft(spin) * 2.0 + sgUp(Quat) * 3.0;
    FromAngles = sgAnglesToRotation(vec3(u * 80.0, t * 40.0, w * 20.0));
    AxisAngle = sgRotationAxisAngle(a, t * 33.0);
    Perp = sgPerpendicular(normalize(b));

    // products that feed adds: one fused operation natively
    float p = u * 1.7, q = w * 0.9;
    Fused = vec4(p * q + u, u - p * q, p * q - u * w, -(p * q) + w * w * u);
    Acc = Acc * 0.99 + sin(t) * 0.013;
    Acc += p * q;
    Acc -= u * 0.01;
    VecAcc = VecAcc * 0.98 + a * 0.02 + b * dt;
    VecAcc.z *= 0.999;
    VecAcc.xy += vec2(u, w) * 0.001;
    V2 = mix(V2, a.zx, 0.1) + mod(b.xy, 0.7) - clamp(a.yz, -0.2, 0.2) * step(0.1, b.xz);

    VecFns = pow(abs(vec4(a, u)) + 0.1, vec4(1.5, 0.5, 2.0, 3.0)) + max(vec4(b, w), 0.0) + min(vec4(a, w), vec4(b, u)) + fract(vec4(a, t) * 3.0);
    VecFns3 = sin(a) + cos(b) + floor(a * 4.0) + sqrt(abs(b)) + exp(a * 0.5) + sign(b) + smoothstep(0.0, 1.0, a) + mix(a, b, vec3(0.2, 0.5, 0.8));

    BitsU = floatBitsToUint(Acc);
    Bits = uintBitsToFloat(BitsU ^ 1u) + intBitsToFloat(floatBitsToInt(u) + 3);
    Keys = vec4(sgKey(87), sgKeyPressed(32), sgKeyDown(16) ? 1.0 : 0.0, iMouse.x + sgLookDelta(0).x + sgAnalogMove(0, 87, 83, 65, 68).y);
    Arr[Ticks & 7] = Acc + float(Ticks);
    // while, do and switch: GLSL written by hand has them (GPU# only has bounded for loops)
    int n = Ticks * 7 + 1, steps = 0;
    do { n = (n % 2 == 0) ? n / 2 : n * 3 + 1; steps++; } while (n != 1 && steps < 500);
    int k = 0;
    while (k * k < Ticks) k++;
    int m = 0;
    switch (Ticks % 5) { case 0: m = 1; break; case 1: case 2: m = 20; default: m += 300; }
    Loops = ivec3(steps, k, m);
    Position = Home + vec3(0.0, 0.0, 10.0) * u;
    Rotation = Quat;
    Scale = vec3(1.0 + u * 0.5);
}
