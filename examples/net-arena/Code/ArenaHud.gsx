// The lobby and the player list: this machine's screen only.

[Network( NetMode.Local )]
[Title( "Arena HUD" ), Category( "Net Arena" ), Icon( "groups" )]
public sealed class ArenaHud : GpuComponent
{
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

	static Element Row( int slot ) =>
		<row class="player">
			<span class={slot == 0 ? "s0" : slot == 1 ? "s1" : slot == 2 ? "s2" : "s3"}>•</span>
			<span>{Network.Player( slot ).Name}</span>
			{Network.Player( slot ).IsLocal && <span class="dim">you</span>}
			{slot > 0 && <span class="dim">{Network.Player( slot ).Rtt} ms</span>}
		</row>;

	Element Render()
	{
		UseEffect( () => Network.RefreshLan(), [] );   // start listening for games on the LAN
		bool online = Network.IsActive;
		return
			<div class="panel">
				<h3>Net Arena</h3>
				{!online &&
					<>
						<button onClick={() => Network.Host()}>Host</button>
						<row class="join">
							<input type="text" placeholder="Room code" onChange={text => Typed( text )} />
							<button disabled={CodeLength < 4} onClick={() => Network.Join( CodeLo, CodeHi, CodeLength )}>Join</button>
						</row>
						{Network.LanCount > 0 && <button onClick={() => Network.JoinLan( 0 )}>Join {Network.Lan( 0 ).Name}</button>}
						<p class="dim">WASD to move, Space to dash</p>
					</>}
				{online &&
					<>
						{Network.IsHost && <p class="code">Room {Network.RoomCode}</p>}
						{for ( int s = 0; s < Network.MaxPlayers; s++ ) if ( Network.Player( s ).Connected ) <Row slot={s} />}
						<button onClick={() => Network.Leave()}>Leave</button>
					</>}
			</div>;
	}
}
