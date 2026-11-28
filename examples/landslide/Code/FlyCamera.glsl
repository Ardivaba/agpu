//@ title "Fly Camera"
//@ category "Camera"
//@ icon "flight"
//@ description "Free camera while playing: mouse looks, WASD flies, Space/C up/down, Shift faster. Put it on the Main Camera."

[Property, Range(0, 5000), Title("Speed (in/s)")] float Speed = 800.0;
[Property, Range(1, 10), Title("Shift multiplier")] float FastMultiplier = 3.0;
[Property, Range(0.01, 1), Title("Sensitivity (deg per count)")] float Sensitivity = 0.15;
[Property, Range(30, 120), Title("Field of view (deg)")] float FieldOfView = 75.0;

[State] vec3 Eye;      // where the camera is (read by the rain pass to fire wrecking balls)
[State] vec3 Aim;      // unit look direction
[State] float Yaw;     // degrees around Z
[State] float Pitch;   // degrees, positive = up
[State] float Fps;     // smoothed frames per second, for the HUD

void OnStart()
{
    Eye = Position;
    vec3 f = sgForward(Rotation);
    Yaw = degrees(atan(f.y, f.x));
    Pitch = degrees(asin(clamp(f.z, -1.0, 1.0)));
}

void OnUpdate()
{
    float dt = iTimeDelta;
    Fps = Fps <= 0.0 ? iFrameRate : mix(Fps, iFrameRate, clamp(dt * 3.0, 0.0, 1.0));

    Yaw -= iMouseDelta.x * Sensitivity;
    Pitch = clamp(Pitch + iMouseDelta.y * Sensitivity, -89.0, 89.0);
    float y = radians(Yaw), p = radians(Pitch);
    Aim = vec3(cos(p) * cos(y), cos(p) * sin(y), sin(p));
    vec3 left = vec3(-sin(y), cos(y), 0.0);

    vec3 move = vec3(0.0);
    if (sgKeyDown(87)) move += Aim;     // W
    if (sgKeyDown(83)) move -= Aim;     // S
    if (sgKeyDown(65)) move += left;    // A
    if (sgKeyDown(68)) move -= left;    // D
    if (sgKeyDown(SG_KEY_SPACE)) move.z += 1.0;
    if (sgKeyDown(67)) move.z -= 1.0;   // C
    float speed = Speed * (sgKeyDown(SG_KEY_SHIFT) ? FastMultiplier : 1.0);
    if (dot(move, move) > 0.0) Eye += normalize(move) * speed * dt;

    Position = Eye;
    Rotation = sgRotationLookAt(Aim);
    sgSetCameraSbox(Eye, Rotation, FieldOfView, 4.0, 60000.0);
}
