// 5000 sends in one tick from one instance: 4096 fit the inbox, the rest are dropped
[Property] Entity Target;
[State] int Wait;
void OnFixedUpdate()
{
    Wait++;
    if (Wait == 10) for (int i = 0; i < 5000; i++) Sink_Send_Ping(Target, i);
}
