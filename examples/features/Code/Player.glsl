//@ title "Player"
//@ category "Player"
//@ icon "person"
// The GLSL equivalent of the GPU# Player sketch: [Owner]/[Predicted] movement, [Local] per-machine effects, a
// [Message] (Damage, sent by Hazard), an [Rpc(Owner)] (Flashbang, F key), mesh [Draw] hooks on the skinned body, a
// [Draw] ray-traced shield rim and two [Draw(AfterLighting)] screen passes shown only to the owning player.
[Property, Owner] int Slot = 0;
[Property] SkinnedModelRenderer Body;                        // the GameObject with the character mesh
[Property] Texture SkinDetail = "../traced-sphere/checker.png";

[Property, Group("Movement")] float WalkSpeed = 110.0;
[Property, Group("Movement")] float TurnSpeed = 140.0;
[Property, Group("Movement")] float EyeHeight = 64.0;

[Property, Group("Shield"), Color] vec3 ShieldColor = vec3(0.3, 0.7, 1.0);
[Property, Group("Shield")] float ShieldRadius = 46.0;

[Property, Group("Screen"), Range(0, 1)] float VignetteStrength = 0.6;
[Property, Group("Flashbang")] float FlashRange = 600.0;

[State, Predicted] vec3 Velocity;
[State, Predicted] float Yaw = 0.0;
[State] float Health = 100.0;
[State] float Shield = 1.0;
[State] float HitFlash;
[State] vec3 HitDirection = vec3(1.0, 0.0, 0.0);

[Local] float FlashTime = -100.0;
[Local] vec3 FlashOrigin;
[Local] float FlashStrength;

bool IsLocal() { return Slot == iPlayer; }

void OnUpdate()
{
    if (!IsLocal()) return;
    /* third-person camera behind the player */
    vec4 view = sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw);
    vec3 target = Position + vec3(0.0, 0.0, EyeHeight * 0.8);
    vec3 eye = target - sgForward(view) * 230.0 + vec3(0.0, 0.0, 90.0);
    sgSetCameraSbox(eye, sgRotationLookAt(target - eye), 55.0, 4.0, 40000.0);
}

void ThrowFlashbang()
{
    vec3 at = Position + sgForward(Rotation) * 200.0 + vec3(0.0, 0.0, EyeHeight);
    for (uint i = 0u; i < Player_Count(); i++) {
        uint other = Player_Get_Entity(i);
        float distance = length(sgEntityPosition(other) - at);
        if (distance > FlashRange) continue;
        Player_Send_Flashbang(other, at, 1.0 - distance / FlashRange);
    }
}

void OnFixedUpdate()
{
    float forward = sgPlayerKey(Slot, 87) - sgPlayerKey(Slot, 83);   // W / S
    float turn = sgPlayerKey(Slot, 65) - sgPlayerKey(Slot, 68);      // A / D
    Yaw += turn * TurnSpeed * iTickDelta;
    Rotation = sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), Yaw);
    vec3 wish = sgForward(Rotation) * forward * WalkSpeed;
    Velocity = mix(Velocity, wish, min(10.0 * iTickDelta, 1.0));
    Position += Velocity * iTickDelta;
    if (Body != 0u) {
        sgSetEntityPosition(Body, Position);
        sgSetEntityRotation(Body, sgRotationMul(Rotation, sgRotationAxisAngle(vec3(0.0, 0.0, 1.0), 180.0)));   /* the glTF faces -X */
    }

    HitFlash = max(HitFlash - iTickDelta * 3.0, 0.0);
    Shield = min(Shield + iTickDelta * 0.1, 1.0);

    if (sgPlayerKeyPressed(Slot, 70) > 0.5) ThrowFlashbang();   // F
}

/* on the target's owner's machine only: what that player sees */
[Rpc(Owner)] void Flashbang(vec3 at, float strength)
{
    FlashTime = iTime;
    FlashOrigin = at;
    FlashStrength = strength;
}

/* same machine, applied before the next tick in a fixed order: two hazards never race on Health */
[Message] void Damage(float amount, vec3 from)
{
    float absorbed = min(amount, Shield * 50.0);
    Shield -= absorbed / 50.0;
    Health = max(Health - (amount - absorbed), 0.0);
    HitFlash = 1.0;
    HitDirection = normalize(from - Position + vec3(0.0, 0.0, 1e-3));
}

[Draw(Body)] SgVertexOut BodyVertex(SgSkinnedVertex v)
{
    float facing = max(dot(HitDirection, v.normal), 0.0);
    float dent = facing * HitFlash * 2.5;
    return sgProject(v.position - v.normal * dent);
}

[Draw(Body)] vec4 BodyPixel(SgSurface s)
{
    float detail = texture(SkinDetail, s.uv * 8.0).r;
    SgSurface d = s;
    d.albedo = s.albedo * (0.85 + 0.3 * detail);
    vec4 lit = sgLightingStandard(d);
    float rim = pow(1.0 - abs(dot(s.normal, s.viewDir)), 4.0);
    return lit + vec4(ShieldColor * rim * Shield * 0.5 + vec3(1.0, 0.0, 0.0) * HitFlash * 0.6, 0.0);
}

/* a glowing rim where the view ray grazes the shield sphere; the inside stays clear */
[Draw] bool ShieldBubble(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (Shield <= 0.01) return false;
    vec3 c = Position + vec3(0.0, 0.0, 36.0);
    vec3 oc = ro - c;
    float b = dot(oc, rd);
    float h = b * b - (dot(oc, oc) - ShieldRadius * ShieldRadius);
    if (h < 0.0) return false;
    float t = -b - sqrt(h);
    if (t < 0.0 || t >= hitT) return false;
    vec3 n = normalize(ro + rd * t - c);
    float fresnel = pow(1.0 - abs(dot(rd, n)), 3.0);
    if (fresnel < 0.45 || fresnel * Shield < 0.25) return false;
    float ripple = sin(dot(n, HitDirection) * 30.0 - iTime * 20.0) * HitFlash;
    hitT = t;
    color = ShieldColor * (fresnel * 1.5 + ripple * 0.5) * Shield;
    return true;
}

[Draw(AfterLighting)] vec4 DamageScreen(SgScreenPixel px)
{
    if (!IsLocal()) return px.color;
    float hurt = 1.0 - clamp(Health / 100.0, 0.0, 1.0);
    vec2 fromCenter = px.uv - 0.5;
    float edge = smoothstep(0.3, 1.0, length(fromCenter) * 1.6);
    float side = max(dot(normalize(fromCenter + 1e-6), sgWorldDirToScreen(HitDirection)), 0.0);
    float red = edge * (hurt * VignetteStrength + side * HitFlash);
    vec3 blurred = sgSceneColorBlur(px.uv, hurt * 4.0).rgb;
    vec3 color = mix(px.color.rgb, blurred, hurt * 0.5);
    return vec4(mix(color, vec3(1.0, 0.0, 0.0), clamp(red, 0.0, 1.0)), px.color.a);
}

[Draw(AfterLighting)] vec4 FlashScreen(SgScreenPixel px)
{
    if (!IsLocal()) return px.color;
    float age = iTime - FlashTime;
    if (age > 4.0 || age < 0.0) return px.color;
    vec3 toFlash = normalize(FlashOrigin - sgCameraPosSbox());
    float facing = max(dot(px.viewDir, toFlash), 0.0);
    float white = FlashStrength * (0.3 + 0.7 * facing) * exp(-age * 1.5);
    vec3 ghost = sgSceneColor(px.uv + (px.uv - 0.5) * 0.02 * white).rgb;
    vec3 color = mix(px.color.rgb, ghost, 0.5 * white);
    return vec4(mix(color, vec3(1.0), clamp(white, 0.0, 1.0)), px.color.a);
}
