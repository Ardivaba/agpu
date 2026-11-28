// [Message] target; [Local] fields
[Property] float Hp = 100.0;
[State] int Hits;
[State] uint Order;          // sender tags in application order (decimal digits)
[State] vec3 LastFrom;
[Local] float LocalTicks = 0.5;
[Local] int LocalArr[2];

[Message] void Damage(float amount, vec3 from, int tag)
{
    Hp -= amount;
    Hits++;
    Order = Order * 10u + uint(tag);
    LastFrom = from;
    Counter_Send_Bump(EntityId, 1);   // a send from a message body arrives a tick later
}

void OnFixedUpdate()
{
    LocalTicks += 1.0;
    LocalArr[1] = 3;
}
