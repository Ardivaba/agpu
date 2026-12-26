// Counts its own ticks and every connected seat's arrow keys. A machine on which it doesn't run yet stands still: every
// tick there differs from the host's.
[State] int Ticks;
[State] int Moved[4];

void OnFixedUpdate()
{
    Ticks++;
    for (int p = 0; p < 4; p++)
        if ((sgNetSlotFlags(p) & SG_NET_CONNECTED) != 0u)
            Moved[p] += int(sgPlayerKey(p, SG_KEY_RIGHT)) - int(sgPlayerKey(p, SG_KEY_LEFT));
}
