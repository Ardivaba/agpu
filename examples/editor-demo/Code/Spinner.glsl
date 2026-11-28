//@ title "Spinner"
//@ category "Motion"
//@ icon "rotate_right"

[Property, Range(-720, 720), Title("Speed (deg/s)")] float Speed = 90.0;
[Property] vec3 Axis = vec3(0.0, 0.0, 1.0);

void OnFixedUpdate()
{
    Rotation = sgRotationMul(sgRotationAxisAngle(Axis, Speed * iTickDelta), Rotation);
}
