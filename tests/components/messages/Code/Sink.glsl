[State] int Count;
[State] int Last = -1;
[State] int Unordered;
[Message] void Ping(int i)
{
    if (i <= Last) Unordered++;
    Last = i;
    Count++;
}
// render programs compile the same file: sends are no-ops there
bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color)
{
    if (hitT < 0.0) Sink_Send_Ping(EntityId, 0);
    return false;
}
