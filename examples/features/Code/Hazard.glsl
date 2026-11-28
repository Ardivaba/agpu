//@ title "Hazard"
//@ category "Player"
//@ icon "local_fire_department"
// Burns every Player within Radius: a [Message] Damage twice a second. The messages are applied by the receiving
// Player before the next tick, so several hazards (or a hazard and a weapon) never race on its Health.
[Property] float Radius = 140.0;
[Property] float Dps = 14.0;
[State] float Timer;

void OnFixedUpdate()
{
    Timer += iTickDelta;
    if (Timer < 0.5) return;
    Timer -= 0.5;
    for (uint i = 0u; i < Player_Count(); i++) {
        uint player = Player_Get_Entity(i);
        if (length(sgEntityPosition(player).xy - Position.xy) < Radius) Player_Send_Damage(player, Dps * 0.5, Position);
    }
}
