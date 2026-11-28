//@ title "Rotator"
//@ category "Motion"
//@ icon "rotate_right"
// Spins the GameObject around an axis (s&box space: Z is up).

[Property, Range(0, 720), Title("Speed (deg/s)")] float Speed = 90.0;
[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);
[State] float Spun;                       // total degrees turned, persistent per instance

void OnStart()
{
    Spun = 0.0;
}

void OnFixedUpdate()
{
    float degrees = Speed * iTickDelta;
    Rotation = sgRotationMul(sgRotationAxisAngle(Axis, degrees), Rotation);
    Spun += degrees;
}
