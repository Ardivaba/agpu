using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of eight ball's models that moves (tools/scene-cue.mjs places them), put where Cue's ledgers have it. A seat's
/// ball (its mesh is Cue.Ball in radius about its middle, its number on two sides) is in sight for every seat on the
/// table: it stands where its seat does and rolls over by its seat's speed, so the number tumbles. While its seat
/// draws a shot it is pressed flat along the way it aims and pulled back against it, further the further the shot is
/// drawn, and shakes at the full draw; when the shot leaves it is drawn out along it for a few frames; a hard meeting
/// presses it along the line to the other ball. Potted, it runs to the middle of its pocket and drops in; it comes
/// back out of the spot Cue has for it (not where Party holds its seat meanwhile), growing, over the last Rises seconds before its seat is on the table again. One of the
/// table's balls is ball Which in one look: Wears is 0 for nobody's and a seat's number + 1 for that seat's, and only
/// the look its ball wears now is in sight; it is potted and comes back as a seat's does. A hole is a quarter of pocket
/// Which: Grows says which of its two ways is Cue.Pocket wide (0: both, 1: its x, 2: its z, 3: neither); a way that
/// does not grow with the pocket is never more than Deepest, the rail's depth. The stick is the cue that breaks, from the side the white stands on that round: its
/// tip rests behind the white, it is drawn back over the last second before Cue.BreakAt, comes through the white's
/// place as the break is played, and is lifted away. When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Cue piece" ), Category( "Party" ), Icon( "sports_baseball" ), Order( 42 )]
public sealed class CuePiece : GpuComponent
{
	public const int OfSeat = 0, OfTable = 1, Hole = 2, Stick = 3;
	/// <summary>A potted ball is gone into its pocket in Drops seconds and comes out of its spot over Rises.</summary>
	public const float Drops = 0.45f, Rises = 0.35f, Deepest = 1.15f;
	/// <summary>A shot drawn to the full presses its ball Squashes flat and pulls it Pulls metres back.</summary>
	public const float Squashes = 0.2f, Pulls = 0.34f;
	/// <summary>The cue: its tip rests Addresses behind the white, is drawn DrawsBack further over Winds seconds less the Holds it waits and the Thrusts it takes to come back, goes Through metres past the white's place, stays Lingers seconds and is gone in Leaves; its butt is raised Tilt degrees.</summary>
	public const float Addresses = 0.4f, DrawsBack = 2.6f, Winds = 1f, Holds = 0.14f, Thrusts = 0.08f, Through = 1.7f, Lingers = 0.3f, Leaves = 0.9f, Tilt = 7f;
	[Property] public int Kind { get; set; }
	[Property] public int Seat { get; set; }
	[Property] public int Which { get; set; }
	[Property] public int Wears { get; set; }
	[Property] public int Grows { get; set; }
	/// <summary>For pictures: every seat's ball is as if its shot were drawn this far, 0..1 (0: as the round has it).</summary>
	[Property] public float TestDraw { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector4 Spin;     // a ball: how it has turned so far, a quaternion in the world's axes
	[Local] public Vector3 Last;     // a seat's ball: where it was last on the table
	[Local] public Vector2 Fled;     // a seat's ball: how fast it rolled then (x, z)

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
	/// <summary>A size that grows from nothing to 1 and a little past it on the way.</summary>
	static float Sprung( float t ) => 1f + 2.2f * (t - 1f) * (t - 1f) * (t - 1f) + 1.2f * (t - 1f) * (t - 1f);

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Cue ) - 600f, Home.z ) );
		WorldScale = Size * 0.004f;
	}

	/// <summary>The latest of Cue's events of kind `what` about seat `who` (ofTable: about the table's ball `who`): where (x, z), its Clock (-100: there is none), and the seat it names.</summary>
	Vector4 Latest( Cue cue, int what, int who, bool ofTable )
	{
		var found = new Vector4( 0f, 0f, -100f, -1f );
		for ( int e = 0; e < Cue.Events; e++ )
		{
			var told = cue.Event[e]; var its = cue.EventIs[e];
			int about = (int)floor( (ofTable ? its.y : its.x) + 0.5f );
			if ( (int)floor( told.w + 0.5f ) == what && about == who && told.z > found.z ) found = new Vector4( told.x, told.y, told.z, its.x );
		}
		return found;
	}

	/// <summary>The ball rolls on at this speed for this long.</summary>
	void Turns( Vector2 go, float dt )
	{
		float speed = length( go );
		if ( speed <= 0.05f ) return;
		float half0 = speed / Cue.Ball * dt * 0.5f;
		Spin = normalize( Mul( new Vector4( new Vector3( go.y, 0f, -go.x ) / speed * sin( half0 ), cos( half0 ) ), Spin ) );
	}

	/// <summary>The ball's model at a spot, turned as it has rolled, pressed flat by `press` along `line` (drawn out when it is below 0), `big` times its size.</summary>
	void Shown( Vector3 at, Vector3 line, float press, float big )
	{
		var mine = Turned( new Vector4( -Spin.x, -Spin.y, -Spin.z, Spin.w ), line );
		var shape = new Vector3( 1f + press * (0.5f - 1.5f * mine.x * mine.x), 1f + press * (0.5f - 1.5f * mine.y * mine.y), 1f + press * (0.5f - 1.5f * mine.z * mine.z) );
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = ToSbox( Spin );
		WorldScale = new Vector3( Size.x * shape.z, Size.y * shape.x, Size.z * shape.y ) * big;
	}

	/// <summary>Counts the time since the floor under a spot let go.</summary>
	void Falls( Party party, bool gone, Vector2 at, float dt )
	{
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || party.Phase != Party.Break || party.Since >= Party.Loosens( at ) ) Loose += dt;
	}

	void Seats( Party party, Cue cue, float now, float dt, float ground )
	{
		int k = clamp( Seat, 0, Party.Max - 1 );
		int state = party.State[k];
		var seat = party.At[k];
		var upward = new Vector3( 0f, 1f, 0f );
		var sunk = Latest( cue, Cue.Sunk, k, false );
		float fell = now - sunk.z;
		if ( fell < Drops )
		{
			float t = fell / Drops;
			var over = mix( new Vector2( Last.x, Last.z ), new Vector2( sunk.x, sunk.y ), smoothstep( 0f, 0.7f, t ) );
			Turns( Fled, dt );
			Shown( new Vector3( over.x, ground + Cue.Ball - 2.6f * t * t, over.y ), upward, 0f, 1f - 0.3f * t );
			return;
		}
		if ( state != Party.Alive && state != Party.Falling ) { Hide(); return; }
		if ( cue.Away( k ) )
		{
			float risen = 1f - clamp( (cue.Life[k].z - now) / Rises, 0f, 1f );
			if ( risen <= 0f ) { Hide(); return; }
			float big = Sprung( risen );
			var spot = Cue.SpotAt( (int)floor( cue.Life[k].w + 0.5f ) );
			Last = new Vector3( spot.x, ground + Cue.Ball, spot.y ); Fled = Vector2.Zero;
			Shown( new Vector3( spot.x, ground + Cue.Ball * big, spot.y ), upward, 0f, big );
			return;
		}
		var go = new Vector2( party.Go[k].x, party.Go[k].z );
		Turns( go, dt );
		var hand = cue.Hand[k]; var hurt = cue.Hurt[k]; var met = cue.Met[k];
		float drawn = TestDraw > 0f ? TestDraw : hand.y > 0f ? clamp( hand.x, 0f, 1f ) : 0f;
		var aim = new Vector3( sin( seat.w ), 0f, cos( seat.w ) );
		float shot = now - hurt.z, clack = now - met.x, press = 0f;
		var line = aim; var shift = Vector3.Zero;
		if ( drawn > 0f )
		{
			float full = smoothstep( 0.9f, 1f, drawn );
			press = Squashes * drawn + 0.03f * full * sin( now * 46f );
			shift = aim * (-Pulls * drawn) + new Vector3( sin( now * 61f ), 0f, cos( now * 53f ) ) * (0.045f * full);
		}
		else if ( shot < 0.3f ) press = -(0.12f + 0.2f * hurt.w) * exp( -shot * 12f ) * cos( shot * 18f );
		else if ( clack < 0.35f && met.y > 0.5f )
		{
			int other = clamp( (int)met.y - 1, 0, Party.Max - 1 );
			var toward = new Vector3( party.At[other].x - seat.x, 0f, party.At[other].z - seat.z );
			float gap = length( toward );
			if ( gap > 0.05f ) { line = toward / gap; press = clamp( met.z / 40f, 0.06f, 0.2f ) * exp( -clack * 9f ) * cos( clack * 24f ); }
		}
		Last = new Vector3( seat.x, seat.y + Cue.Ball, seat.z ); Fled = go;
		Shown( Last + shift, line, press, 1f );
	}

	void Orbs( Party party, Cue cue, bool gone, float now, float dt, float ground )
	{
		int b = clamp( Which, 0, Cue.Balls - 1 );
		var orb = cue.Orb[b]; var its = cue.OrbIs[b];
		var at = new Vector2( orb.x, orb.y );
		var upward = new Vector3( 0f, 1f, 0f );
		Falls( party, gone, at, dt );
		Turns( new Vector2( orb.z, orb.w ), dt );
		if ( Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( its.x < 0.5f )
		{
			var potted = Latest( cue, Cue.Potted, b, true );
			float fell = now - potted.z;
			if ( fell >= Drops || (int)floor( potted.w + 0.5f ) + 1 != Wears ) { Hide(); return; }
			float t = fell / Drops;
			var over = mix( at, new Vector2( potted.x, potted.y ), smoothstep( 0f, 0.7f, t ) );
			Shown( new Vector3( over.x, ground + Cue.Ball - 2.6f * t * t, over.y ), upward, 0f, 1f - 0.3f * t );
			return;
		}
		int owner = now - its.z < Cue.Owns ? (int)floor( its.y + 0.5f ) : 0;
		if ( owner != Wears ) { Hide(); return; }
		var spotted = Latest( cue, Cue.Spotted, b, true );
		float big = Sprung( clamp( (now - spotted.z) / Rises, 0f, 1f ) ) * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
		Shown( new Vector3( at.x, ground + Cue.Ball * big - 0.5f * FloorPiece.Gravity * Loose * Loose, at.y ), upward, 0f, big );
	}

	void Holes( Party party, Cue cue, bool gone, float dt )
	{
		Falls( party, gone, new Vector2( Home.x, Home.z ), dt );
		if ( Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float wide = cue.Pocket, deep = min( wide, Deepest );
		float alongX = Grows == 0 || Grows == 1 ? wide : deep, alongZ = Grows == 0 || Grows == 2 ? wide : deep;
		WorldPosition = Isl.ToSbox( Home - new Vector3( 0f, 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rest;
		WorldScale = new Vector3( Size.x * alongZ, Size.y * alongX, Size.z ) * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}

	void Breaks( Cue cue, bool gone, float now, float ground )
	{
		float since = cue.Elapsed - Cue.BreakAt;
		if ( cue.TestBare || gone || (cue.Broken && since > Lingers + Leaves) ) { Hide(); return; }
		float lean = radians( Tilt );
		float side = (cue.Round & 1) == 0 ? 1f : -1f;
		var along = new Vector3( cos( lean ) * side, -sin( lean ), 0f );
		float rests = -(Cue.Ball + Addresses), reach = rests, lift = 0f;
		if ( !cue.Broken )
		{
			float left = -since;
			float drawn = smoothstep( 0f, 1f, clamp( (Winds - left) / (Winds - Holds - Thrusts), 0f, 1f ) );
			reach = rests - DrawsBack * drawn + (1f - drawn) * 0.14f * sin( now * 5.5f );
			if ( left < Thrusts ) reach = mix( -Cue.Ball, rests - DrawsBack, clamp( left / Thrusts, 0f, 1f ) );
		}
		else
		{
			reach = -Cue.Ball + (Through + Cue.Ball) * (1f - exp( -since * 22f ));
			lift = clamp( (since - Lingers) / Leaves, 0f, 1f );
		}
		var tip = new Vector3( (-Cue.Wide + 2.2f) * side, ground + Cue.Ball, 0f ) + along * reach + new Vector3( -7f * side, 10f, 0f ) * (lift * lift);
		WorldPosition = Isl.ToSbox( tip );
		WorldRotation = side > 0f ? Rest : Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) ), 180f ) * Rest;
		WorldScale = Size * (1f - smoothstep( 0.75f, 1f, lift ));
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var cue = Scene.First<Cue>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale; Spin = new Vector4( -0.4226f, 0f, 0f, 0.9063f ); }
		bool here = party.Floor == Party.Cue;
		bool gone = here && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results);
		if ( !cue.IsValid() || !cue.Set || (Kind == OfSeat && !here) ) { Loose = 0f; Hide(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f ), ground = Party.Level( Party.Cue );
		if ( Kind == Hole ) { Holes( party, cue, gone, dt ); return; }
		if ( Kind == Stick ) { Breaks( cue, gone, now, ground ); return; }
		if ( Kind == OfTable ) { Orbs( party, cue, gone, now, dt, ground ); return; }
		Seats( party, cue, now, dt, ground );
	}
}
