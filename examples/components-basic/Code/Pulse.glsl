//@ title "Pulse"
//@ category "Visual"
// Scales the GameObject every rendered frame (OnUpdate is for visuals).

[Property] float Rate = 2.0;
[Property] float Strength = 0.2;
[State] vec3 BaseScale;
[State] bool Init;

void OnUpdate()
{
    if (!Init) { BaseScale = Scale; Init = true; }
    Scale = BaseScale * (1.0 + Strength * sin(iTime * Rate * 6.2831853));
}
