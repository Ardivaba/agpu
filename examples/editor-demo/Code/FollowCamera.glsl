//@ title "Follow Camera"
//@ category "Camera"
//@ icon "videocam"
//@ order 100
// Put it on the Main Camera: it follows the target and drives the game view (GPU camera) while playing.

[Property] Entity Target = 0;
[Property, Title("Offset (in)")] vec3 Offset = vec3(-300.0, 0.0, 180.0);
[Property, Range(10, 120)] float FieldOfView = 70.0;
[Property, Range(0, 20)] float Smoothing = 5.0;
[State] vec3 Eye;
[State] bool Init;

void OnUpdate()
{
    if (Target == 0u || !sgEntityExists(Target)) {
        sgSetCameraSbox(Position, Rotation, FieldOfView, 4.0, 40000.0);
        return;
    }
    vec3 target = sgEntityPosition(Target);
    vec3 goal = target + Offset;
    if (!Init) { Eye = goal; Init = true; }
    Eye = mix(Eye, goal, clamp(Smoothing * iTimeDelta, 0.0, 1.0));
    vec4 look = sgRotationLookAt(target + vec3(0.0, 0.0, 30.0) - Eye);
    Position = Eye;
    Rotation = look;
    sgSetCameraSbox(Eye, look, FieldOfView, 4.0, 40000.0);
}
