//@ title "Cube Controller"
//@ category "Player"
//@ icon "directions_run"
//@ description "WASD / arrow keys to move, Space to jump. s&box units: inches, Z up, X forward."

[Property, Range(0, 1000), Title("Speed (in/s)")] float Speed = 300.0;
[Property, Range(0, 1000), Title("Jump Speed (in/s)")] float JumpSpeed = 380.0;
[Property, Range(0, 3000), Title("Gravity (in/s²)")] float Gravity = 800.0;
[Property, Range(0, 30), Description("How quickly the cube reaches its move speed")] float Acceleration = 10.0;
[Property, Group("Ground")] float GroundHeight = 0.0;
[Property, Group("Ground"), Description("Half the cube's height at scale 1 (models/dev/box is 50 in)")] float HalfHeight = 25.0;
[State] vec3 Velocity;
[State] bool Grounded;

void OnFixedUpdate()
{
    vec2 move = vec2(0.0);
    if (sgKeyDown(87) || sgKeyDown(SG_KEY_UP))    move.x += 1.0;   // W: forward (+X)
    if (sgKeyDown(83) || sgKeyDown(SG_KEY_DOWN))  move.x -= 1.0;   // S
    if (sgKeyDown(65) || sgKeyDown(SG_KEY_LEFT))  move.y += 1.0;   // A: left (+Y)
    if (sgKeyDown(68) || sgKeyDown(SG_KEY_RIGHT)) move.y -= 1.0;   // D
    if (dot(move, move) > 0.0) move = normalize(move);

    Velocity.xy = mix(Velocity.xy, move * Speed, clamp(Acceleration * iTickDelta, 0.0, 1.0));
    Velocity.z -= Gravity * iTickDelta;
    if (Grounded && sgKeyDown(SG_KEY_SPACE)) { Velocity.z = JumpSpeed; Grounded = false; }

    Position += Velocity * iTickDelta;
    float floorZ = GroundHeight + HalfHeight * Scale.z;
    Grounded = Position.z <= floorZ + 0.01;
    if (Position.z < floorZ) { Position.z = floorZ; Velocity.z = 0.0; }

    if (dot(move, move) > 0.0) Rotation = sgRotationLookAt(vec3(move, 0.0));
}
