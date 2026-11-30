// Net Arena: state sync (docs/multiplayer.md "State sync"). project.json "sgpu": { "net": { "mode": "sync" } }: the host
// simulates and sends snapshots; every client runs the same code between snapshots. Three attributes do the rest:
//   [Owner]                     whose pawn this is (input, RPC routing, prediction)
//   [Predicted( Tolerance )]    the owner's machine keeps its own value (no rubber-banding) unless the host's differs a lot
//   [Sync( Interpolate )]       everyone else sees it blended between snapshots (smooth at any snapshot rate)

/// <summary>What a player sends per tick: 17 bits.</summary>
[NetInput]
public struct ArenaInput
{
	[Quantize( -1, 1, 8 )] public Vector2 Move;
	public bool Dash;

	public static ArenaInput Capture()
	{
		var m = Input.AnalogMove;   // W/A/S/D (X forward, Y left)
		var stick = Input.Stick;    // the on-screen stick on phones (y up)
		if ( stick.Length > 0.1f ) m = new Vector3( stick.y, -stick.x, 0 );
		return new ArenaInput { Move = new Vector2( m.x, m.y ), Dash = Input.Down( "space" ) };
	}
}

// Interest management: a client gets a pawn only within 250 inches of its own (Network.SetViewer below); its own always.
[Network( NetMode.Sync, Radius = 250 )]
[Title( "Pawn" ), Category( "Net Arena" ), Icon( "person" )]
public sealed class Pawn : GpuComponent
{
	[Property, Owner] public int Slot { get; set; }
	[Property] public float Speed { get; set; } = 220;   // inches per second

	[Sync( SyncFlags.Interpolate ), Predicted( Tolerance = 40 )] public Vector3 Pos;
	[Sync] public Vector3 Home;
	[Sync( Rate = 10 )] public float DashTime;            // at most 10 updates a second per client
	[Sync( SyncFlags.FromOwner )] public Vector3 Facing;   // the owner's machine decides it
	[Sync( SyncFlags.Reliable )] public int Dashes;        // every change reaches everyone, in order

	const float Half = 290;   // the arena's half size in inches, inside the walls

	protected override void OnStart() { Home = WorldPosition; Pos = Home; }

	protected override void OnFixedUpdate()
	{
		if ( !Network.Player( Slot ).Connected && Slot != 0 )
		{
			Pos = Home.WithZ( -400 );   // an empty seat: parked under the floor
			Rigidbody.SetKinematicTarget( Pos, Rotation.Identity );
			return;
		}
		if ( Pos.z < 0 ) Pos = Home;   // the seat was just taken
		var input = Network.Input<ArenaInput>( Slot );
		float speed = Speed;
		DashTime = MathF.Max( 0, DashTime - Time.Delta );
		if ( input.Dash && DashTime <= 0 ) { DashTime = 0.6f; Dashes++; }
		if ( DashTime > 0.35f ) speed *= 3;
		var move = new Vector3( input.Move.x, input.Move.y, 0 );
		if ( move.Length > 1 ) move = move.Normal;
		Pos += move * speed * Time.Delta;
		Pos = new Vector3( MathX.Clamp( Pos.x, -Half, Half ), MathX.Clamp( Pos.y, -Half, Half ), Home.z );
		Rigidbody.SetKinematicTarget( Pos, Rotation.Identity );   // a kinematic body pushes the crates
		if ( Network.Controls( Slot ) && move.Length > 0.1f ) Facing = move.Normal;
		Network.SetViewer( Slot, Pos );   // the host: this client sees from its pawn
	}
}
