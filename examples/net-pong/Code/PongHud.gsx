// The score and the lobby: this machine's screen only ([Network( NetMode.Local )]: never rewound or hashed).

[Network( NetMode.Local )]
[Title( "Pong HUD" ), Category( "Net Pong" ), Icon( "scoreboard" )]
public sealed class PongHud : GpuComponent
{
	// the join code being typed, packed for Network.Join (5 bits a character)
	[Local] public int CodeLo, CodeHi, CodeLength;

	void Typed( string text )
	{
		CodeLo = 0; CodeHi = 0; CodeLength = 0;
		for ( int i = 0; i < text.Length && CodeLength < 10; i++ )
		{
			int k = Network.CodeChar( text, i );
			if ( k < 0 ) continue;
			if ( CodeLength < 6 ) CodeLo |= k << (CodeLength * 5); else CodeHi |= k << ((CodeLength - 6) * 5);
			CodeLength++;
		}
	}

	static Element PlayerRow( int slot ) =>
		<row class="player">
			<span class={slot == 0 ? "dot left" : "dot right"}>•</span>
			<span>{Network.Player( slot ).Name}</span>
			{Network.Player( slot ).IsLocal && <span class="you">you</span>}
			{slot > 0 && <span class="rtt">{Network.Player( slot ).Rtt} ms</span>}
		</row>;

	// the GSX tree, and the room's join link as a QR code under the panel (a phone's camera joins with it)
	protected override void OnUpdate()
	{
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( Render() );
		if ( Network.IsHost && Network.IsActive ) Network.DrawQr( new Rect( 28, 430, 220, 220 ) );
		Ui.End();
	}

	Element Render()
	{
		UseEffect( () => Network.RefreshLan(), [] );   // start listening for games on the LAN
		var pong = Scene.First<Pong>();
		bool online = Network.IsActive;
		return
			<div class="hud">
				<row class="score">
					<span class="left">{pong.ScoreLeft}</span>
					<span class="sep">:</span>
					<span class="right">{pong.ScoreRight}</span>
				</row>
				<div class="panel">
					{!online && Network.State != NetState.Connecting &&
						<>
							<button onClick={() => Network.Host()}>Host</button>
							<row class="join">
								<input type="text" placeholder="Room code" onChange={text => Typed( text )} />
								<button disabled={CodeLength < 4} onClick={() => Network.Join( CodeLo, CodeHi, CodeLength )}>Join</button>
							</row>
							{Network.LanCount > 0 && <button onClick={() => Network.JoinLan( 0 )}>Join {Network.Lan( 0 ).Name}</button>}
							{Network.State == NetState.Failed && <p class="hint">Couldn't connect (reason {(int)Network.FailReason})</p>}
						</>}
					{Network.State == NetState.Connecting && <p class="hint">Connecting…</p>}
					{online &&
						<>
							{Network.IsHost && <p class="code">Room {Network.RoomCode}</p>}
							{Network.IsHost && Network.IsLanOnly && <p class="hint">Same Wi-Fi only</p>}
							<PlayerRow slot={0} />
							{Network.Player( 1 ).Connected ? <PlayerRow slot={1} /> : <p class="hint">Waiting for a player (a bot plays)…</p>}
							<p class="hint">predicted {Network.PredictedTicks} · delay {Network.InputDelay} · desyncs {Network.DesyncCount}</p>
							<button onClick={() => Network.Leave()}>Leave</button>
						</>}
				</div>
			</div>;
	}
}
