[Property] Entity Target;
[Property] int Tag = 1;
[State] int Shots;

void OnFixedUpdate()
{
    if (Shots < 3) {
        Health_Send_Damage(Target, 2.0, Position, Tag);
        Shots++;
        if (Shots == 1) Health_Send_Damage(999u, 1.0, Position, 9);   // no such entity: lost
    }
}
