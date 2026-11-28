/// <summary>A crate worth a point to whoever pushed it last when it falls off the platform. It then drops back in.</summary>
[Title( "Pushover Crate" ), Category( "Pushover" ), Icon( "inventory_2" )]
public sealed class PushoverCrate : GpuComponent
{
	[Property, Title( "Fall-off height (in)" )] public float KillHeight { get; set; } = -472;
	[Property, Title( "Drop height (in)" )] public float DropHeight { get; set; } = 315;

	[State] public Vector3 Home;
	[State] public Rotation HomeRotation;
	[State] public uint LastPusher;
	[State] public int SeenRound;

	static PushoverRound TheRound => Scene.First<PushoverRound>();
	static int CurrentRound => TheRound.IsValid() ? TheRound.Round : 1;
	static int CurrentPhase => TheRound.IsValid() ? TheRound.Phase : PushoverRound.Play;

	static uint Hash( uint x ) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
	static float Random( uint seed ) => (Hash( seed ) & 0xFFFFFFu) / 16777216f;

	protected override void OnStart()
	{
		Home = WorldPosition;
		HomeRotation = WorldRotation;
		LastPusher = 0;
		SeenRound = CurrentRound;
	}

	void PutBack( Vector3 at )
	{
		Rigidbody.SetTransform( at, HomeRotation );
		Rigidbody.SetVelocity( Vector3.Zero, Vector3.Zero );
		Rigidbody.Wake();
		LastPusher = 0;
	}

	protected override void OnFixedUpdate()
	{
		if ( !Rigidbody.IsValid() || Networking.IsClient ) return;

		int round = CurrentRound;
		if ( round != SeenRound ) { SeenRound = round; PutBack( Home ); return; }

		if ( Rigidbody.Position.z >= KillHeight ) return;

		if ( LastPusher != 0 && CurrentPhase == PushoverRound.Play )
		{
			foreach ( var player in Scene.All<PushoverPlayer>() )
				if ( player.Slot == (int)LastPusher - 1 ) { player.AddScore( 1 ); break; }
			if ( TheRound.IsValid() ) TheRound.Scored( LastPusher, Time.Now );
			Sound.Play2D( "sounds/score.wav", 0.6f, 1 );
		}
		uint seed = GameObject.Id * 7919u + (uint)Time.Tick;
		PutBack( Home + new Vector3( (Random( seed ) - 0.5f) * 40, (Random( seed + 1 ) - 0.5f) * 40, DropHeight + 160 * Random( seed + 2 ) ) );
	}
}
