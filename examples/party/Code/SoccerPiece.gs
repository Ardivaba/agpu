using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the pitch's models, put where the Soccer's ledgers have it. A ball (Index is its row in Soccer.Ball; its
/// mesh, from tools/scene-soccer.mjs, is a metre across about its origin) is out of sight while Away. Falling, it
/// drops from Soccer.FallFrom to the turf over Soccer.FallSeconds, timed from BallIs.z; Live, it is where the ledger
/// has it and rolls over by its own velocity (BallGo.w radians a second if the rules say, its speed over its radius
/// if not), squashing against the turf and springing back when it lands or bounces; Caught, it lies where the ledger
/// has it, in the net. A side of the pitch has two models, the goal and boards right across (Index is the seat):
/// the goal shows when its seat plays, the boards when it does not. When the storey breaks everything goes with the
/// floor.
/// </summary>
[Title( "Soccer piece" ), Category( "Party" ), Icon( "sports_soccer" ), Order( 30 )]
public sealed class SoccerPiece : GpuComponent
{
	public const int Ball = 0, Goal = 1, Boards = 2;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	/// <summary>For pictures: the balls without the rules. 1: one rolls and bounces round the pitch, the other falls into the middle again and again and lies there; 2: one lies caught in seat 0's net, the other flies across the pitch.</summary>
	[Property] public int Test { get; set; }
	/// <summary>For pictures: only this many seats play (0: the match's own); the other sides show boards.</summary>
	[Property] public int TestSeats { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector4 Spin;     // how the ball has turned so far: a quaternion in the world's axes
	[Local] public int Was;          // the ball's state a frame ago
	[Local] public float Sank;       // how fast it was coming down a frame ago (metres a second)
	[Local] public float HitAt;      // Clock it last hit the turf
	[Local] public float Hit;        // how hard, 0..1

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 Mul( Vector4 a, Vector4 b )
	{
		var u = new Vector3( a.x, a.y, a.z ); var v = new Vector3( b.x, b.y, b.z );
		return new Vector4( v * a.w + u * b.w + cross( u, v ), a.w * b.w - dot( u, v ) );
	}
	static Vector3 Turned( Vector4 q, Vector3 v )
	{
		var u = new Vector3( q.x, q.y, q.z );
		return v + cross( u, cross( u, v ) + v * q.w ) * 2f;
	}

	/// <summary>The made-up ledgers' row for this ball: 0 Soccer.Ball's, 1 BallGo's, 2 BallIs's.</summary>
	Vector4 Staged( int row, float now )
	{
		float low = Soccer.BallRadius;
		if ( Test == 1 && Index == 0 )
		{
			float turn = now * 0.9f, hop = fract( now / 1.1f );
			if ( row == 0 ) return new Vector4( sin( turn ) * 6f, cos( turn ) * 6f, low + 6.4f * hop * (1f - hop), Soccer.Live );
			if ( row == 1 ) return new Vector4( cos( turn ) * 5.4f, -sin( turn ) * 5.4f, 5.8f * (1f - 2f * hop), 0f );
			return new Vector4( 0f, 0f, 0f, -1f );
		}
		if ( Test == 1 )
		{
			float into = mod( now, 3.5f ), lands = now - into + Soccer.FallSeconds;
			if ( row == 0 ) return new Vector4( 1.5f, -1f, low, into < Soccer.FallSeconds ? Soccer.Falling : Soccer.Live );
			if ( row == 1 ) return Vector4.Zero;
			return new Vector4( -1f, into < Soccer.FallSeconds ? now - into : lands, lands, -1f );
		}
		if ( Index == 0 )
		{
			var net = Soccer.GoalAt( 0 ) + Soccer.Out( 0 ) * 1.2f;
			if ( row == 0 ) return new Vector4( net.x, net.y, low, Soccer.Caught );
			if ( row == 1 ) return Vector4.Zero;
			return new Vector4( 1f, 0f, 0f, 0f );
		}
		if ( row == 0 ) return new Vector4( -6f + mod( now * 8f, 12f ), 2f, 2.2f, Soccer.Live );
		if ( row == 1 ) return new Vector4( 8f, 0f, 0f, 0f );
		return new Vector4( 2f, 0f, 0f, -1f );
	}

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Soccer ) - 600f, Home.z ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var soccer = Scene.First<Soccer>();
		bool live = party.IsValid() && party.Started;
		bool breaking = live && party.Floor == Party.Soccer && party.Phase == Party.Break;
		bool gone = live && (party.Floor > Party.Soccer || (party.Floor == Party.Soccer && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results)));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
			Spin = new Vector4( 0f, 0f, 0f, 1f ); HitAt = -10f;
		}
		if ( !live ) { if ( Kind == Ball ) Hide(); return; }

		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)Index, 517u + (uint)Kind );
		bool shown = true;
		var at = Home; var turn = Rest; var size = Size;
		if ( Kind != Ball )
		{
			bool plays = Index < (TestSeats > 0 ? TestSeats : party.Players);
			shown = Kind == Goal ? plays : !plays;
		}
		else
		{
			int i = clamp( Index, 0, Soccer.Balls - 1 );
			bool staged = Test > 0 && party.Floor == Party.Soccer, told = staged || (soccer.IsValid() && soccer.Set);
			var ball = staged ? Staged( 0, now ) : told ? soccer.Ball[i] : Vector4.Zero;
			var go = staged ? Staged( 1, now ) : told ? soccer.BallGo[i] : Vector4.Zero;
			var its = staged ? Staged( 2, now ) : told ? soccer.BallIs[i] : Vector4.Zero;
			int state = (int)ball.w;
			float high = max( ball.z, Soccer.BallRadius * 0.6f ), rate = 0f;
			var axis = new Vector3( 1f, 0f, 0f );
			if ( state == Soccer.Away ) shown = false;
			else if ( state == Soccer.Falling )
			{
				float u = clamp( 1f - (its.z - now) / Soccer.FallSeconds, 0f, 1f );
				high = Soccer.BallRadius + Soccer.FallFrom * (1f - u * u);
				rate = 5f;
			}
			else if ( state == Soccer.Live )
			{
				var along = new Vector2( go.x, go.y );
				float speed = length( along );
				if ( speed > 0.05f ) { axis = new Vector3( along.y, 0f, -along.x ) / speed; rate = abs( go.w ) > 0.001f ? abs( go.w ) : speed / Soccer.BallRadius; }
				if ( Was == Soccer.Falling ) { HitAt = now; Hit = 0.42f; }
				else if ( Sank < -1.5f && go.z > 0f ) { HitAt = now; Hit = clamp( -Sank / 14f, 0.12f, 0.42f ); }
			}
			Sank = state == Soccer.Live ? go.z : 0f; Was = state;
			if ( rate > 0f )
			{
				float half0 = rate * dt * 0.5f;
				Spin = normalize( Mul( new Vector4( axis * sin( half0 ), cos( half0 ) ), Spin ) );
			}
			float since = now - HitAt, press = Hit * exp( -since * 9f ) * cos( since * 24f );
			var up = Turned( new Vector4( -Spin.x, -Spin.y, -Spin.z, Spin.w ), new Vector3( 0f, 1f, 0f ) );
			var shape = new Vector3( 1f + press * (0.5f - 1.5f * up.x * up.x), 1f + press * (0.5f - 1.5f * up.y * up.y), 1f + press * (0.5f - 1.5f * up.z * up.z) );
			size = new Vector3( Size.x * shape.z, Size.y * shape.x, Size.z * shape.y );
			at = new Vector3( ball.x, Party.Level( Party.Soccer ) + high - max( press, 0f ) * Soccer.BallRadius, ball.y );
			turn = ToSbox( Spin );
		}

		float starts = Party.Loosens( new Vector2( at.x, at.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float out0 = length( new Vector2( at.x, at.z ) );
		var away = out0 > 0.3f ? new Vector3( at.x, 0f, at.z ) / out0 : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * turn;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
