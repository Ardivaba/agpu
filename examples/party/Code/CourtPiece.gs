using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the court's models that moves (tools/scene-court.mjs places them), put where Court's ledgers have it. A
/// rubber is ball Which's model in one colour: Wears is 0 for nobody's and a seat's number + 1 for that seat's, and
/// only the one its ball wears now is in sight. Its mesh is Court.Ball in radius, built along +z, which is turned
/// the way the ball flies: it rolls about that line, draws out along it the faster it flies, and is pressed flat for
/// a few frames against the wall it has just met and by the swing that has just hit it, then springs back. Before
/// its serve the ball hangs over its spot in a claw on a line from over the storey and comes down to the height it
/// flies at as the serve nears; when it is let go the claw and the line are whipped back up. A ball is never drawn
/// out through a wall: its nose stops at the wall's face. When the storey breaks
/// the balls drop with the floor.
/// </summary>
[Title( "Court piece" ), Category( "Party" ), Icon( "sports_tennis" ), Order( 41 )]
public sealed class CourtPiece : GpuComponent
{
	public const int Rubber = 0, Line = 1, Claw = 2;
	/// <summary>A ball hangs HangHigh up when it comes; its line comes from Top; the claw's head is Grip over the ball's middle.</summary>
	public const float HangHigh = 4.6f, Top = 13.3f, Grip = 0.6f;
	/// <summary>A meeting presses a ball Presses flat along its line for Settles seconds; the fastest ball is drawn out by Stretches.</summary>
	public const float Presses = 0.42f, Settles = 0.14f, Stretches = 0.5f, Rolls = 0.25f;
	[Property] public int Kind { get; set; }
	[Property] public int Which { get; set; }
	[Property] public int Wears { get; set; }
	/// <summary>For pictures: for one second about this second of the round (a quarter before it, three after) the balls stand touching the walls, one at each side, the first changing sides halfway (below 0: off).</summary>
	[Property] public float TestWalls { get; set; } = -1f;
	[Local] public bool Started;
	[Local] public Vector3 Size;
	[Local] public float Roll;       // how far the ball has rolled about its line (radians)
	[Local] public float Met;        // Court.Rally's wall Clock it has answered
	[Local] public Vector2 Wall;     // the line through the wall it last met (x, z)
	[Local] public float Freed;      // seconds since the ball was let go
	[Local] public float Loose;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 Mul( Vector4 a, Vector4 b )
	{
		var u = new Vector3( a.x, a.y, a.z ); var v = new Vector3( b.x, b.y, b.z );
		return new Vector4( v * a.w + u * b.w + cross( u, v ), a.w * b.w - dot( u, v ) );
	}

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Court ) - 600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var court = Scene.First<Court>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Size = WorldScale; Met = -100f; Wall = new Vector2( 1f, 0f ); }
		bool here = party.Floor == Party.Court;
		bool gone = here && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results);
		if ( !here || !court.IsValid() || !court.Set ) { Loose = 0f; Freed = 0f; Hide(); return; }
		int b = clamp( Which, 0, Court.Balls - 1 );
		var orb = court.Orb[b]; var its = court.OrbIs[b]; var rally = court.Rally[b];
		float now = party.Clock, dt = min( Time.Delta, 0.05f ), ground = Party.Level( Party.Court );
		int state = (int)(its.z + 0.5f), owner = (int)(its.y + 0.5f);
		var at = new Vector2( orb.x, orb.y ); var way = new Vector2( orb.z, orb.w );
		var spot = new Vector2( 0f, b == 1 ? 2.5f : b == 2 ? -2.5f : 0f );
		float pace = state == 2 ? its.x : 0f, high = Court.BallHigh;
		if ( state == 1 )
		{
			float left = clamp( (rally.z - court.Elapsed) / Court.ServeWarns, 0f, 1f );
			high = mix( Court.BallHigh, HangHigh, left * left * (3f - 2f * left) );
		}
		bool staged = TestWalls >= 0f && party.Phase == Party.Play && party.Since >= TestWalls - 0.25f && party.Since < TestWalls + 0.75f;
		if ( staged )
		{
			bool late = party.Since >= TestWalls + 0.25f;
			float far = Court.Wide - Court.Ball, deep = Court.Deep - Court.Ball;
			at = b == 0 ? new Vector2( late ? -far : far, 3f ) : b == 1 ? new Vector2( -4f, -deep ) : new Vector2( 4f, deep );
			state = 2; owner = b == 0 ? 1 : b == 1 ? 3 : 0; pace = 0f; high = Court.BallHigh;
		}
		Freed = state == 2 ? Freed + dt : 0f;
		Loose = gone ? Loose + dt : 0f;

		if ( Kind != Rubber )
		{
			float held = state == 1 ? high : Court.BallHigh + Freed * Freed * 70f;
			if ( state == 0 || gone || staged || held + Grip >= Top ) { Hide(); return; }
			if ( Kind == Claw ) { WorldPosition = Isl.ToSbox( new Vector3( spot.x, ground + held, spot.y ) ); WorldScale = Size; return; }
			float foot = held + Grip, run = Top - foot;
			WorldPosition = Isl.ToSbox( new Vector3( spot.x, ground + foot + run * 0.5f, spot.y ) );
			WorldScale = new Vector3( Size.x, Size.y, run );
			return;
		}

		if ( rally.w != Met )
		{
			Met = rally.w;
			Wall = Court.Wide - abs( at.x ) < Court.Deep - abs( at.y ) ? new Vector2( 1f, 0f ) : new Vector2( 0f, 1f );
		}
		Roll += pace / Court.Ball * Rolls * dt;
		Roll -= 6.2831855f * floor( Roll / 6.2831855f );
		if ( state == 0 || owner != Wears || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float hitFor = now - its.w, wallFor = now - rally.w;
		float since = staged || state != 2 ? 10f : min( hitFor, wallFor );
		bool pressed = since < Settles;
		var flies = dot( way, way ) > 0.25f ? normalize( way ) : new Vector2( 0f, 1f );
		var axis = pressed && wallFor < hitFor ? Wall : flies;
		float press = since < 0.3f ? Presses * exp( -since * 16f ) * cos( since * 40f ) : 0f;
		float fast = clamp( (pace - Court.Slowest) / (Court.Fastest - Court.Slowest), 0f, 1f );
		float drawn = pressed ? 0f : smoothstep( Settles, Settles + 0.16f, since );
		float room = min( (Court.Wide - abs( at.x )) / max( abs( axis.x ), 0.001f ), (Court.Deep - abs( at.y )) / max( abs( axis.y ), 0.001f ) );
		float along = min( (1f + Stretches * fast * drawn) * (1f - press), max( room / Court.Ball, 0.5f ) ), across = 1f / sqrt( along );
		float turn = atan( axis.x, axis.y );
		var q = Mul( new Vector4( 0f, sin( turn * 0.5f ), 0f, cos( turn * 0.5f ) ), new Vector4( 0f, 0f, sin( Roll * 0.5f ), cos( Roll * 0.5f ) ) );
		WorldPosition = Isl.ToSbox( new Vector3( at.x, ground + high - 0.5f * FloorPiece.Gravity * Loose * Loose, at.y ) );
		WorldRotation = ToSbox( q );
		WorldScale = new Vector3( Size.x * along, Size.y * across, Size.z * across ) * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
