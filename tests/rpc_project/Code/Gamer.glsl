// tests/run.mjs rpc: the owner of a Gamer presses F; its machine (the one controlling the sender) calls every RPC kind.
// The receivers count in [Local] fields, which differ per machine and are never overwritten by snapshots.
[Property, Owner] int Slot = 0;
[State] int Presses;           // replicated
[Local] int Flashes;
[Local] int FromSum;
[Local] int Pings;
[Local] int HostPings;
[Local] int Shouts;

[Rpc(Owner)] void Flash(float strength, int from) { Flashes++; FromSum += from; }
[Rpc(All)] void Ping(int from) { Pings++; }
[Rpc(Host)] void Report(int from) { HostPings++; }
[Rpc(Others)] void Shout(int from) { Shouts++; }

void OnFixedUpdate()
{
    if (sgPlayerKeyPressed(Slot, 70) > 0.5) {
        Presses++;
        for (uint i = 0u; i < Gamer_Count(); i++) Gamer_Send_Flash(Gamer_Get_Entity(i), 1.0, Slot);
        Gamer_Send_Ping(EntityId, Slot);
        Gamer_Send_Report(EntityId, Slot);
        Gamer_Send_Shout(EntityId, Slot);
    }
}

void OnUpdate()
{
    if (iFrame % 20 == 0) {
        sgLog(9u, uint(Slot), vec4(float(Flashes), float(Pings), float(HostPings), float(Shouts)));
        sgLog(10u, uint(Slot), vec4(float(FromSum), float(Presses), float(iNetRole), float(iPlayer)));
    }
}
