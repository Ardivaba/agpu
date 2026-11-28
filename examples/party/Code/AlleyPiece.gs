using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the alley's models that moves (tools/scene-alley.mjs places them), put where Alley's ledgers have it. A
/// ball is ball Which in one look: Wears is 0 for nobody's (the black one) and a seat's number + 1 for that seat's,
/// and only the look its ball wears now is in sight. Its mesh is one metre in radius about its middle and is made
/// as big as its ball; it turns by the way it has come, so its finger holes tumble. It comes out of the mouth at the
/// far end, runs up to its mark and settles there; over the last moment before it is bowled it is drawn back, and
/// goes from there. Past the deck it sinks into the pit and drops off the storey's edge. A seat's pin (its mesh
/// stands on its base, Tall high) stands where its seat does: it sways from side to side as it walks, crouches as it
/// leaves the ground, is drawn out while it rises and falls and pressed flat as it lands. Knocked down it goes over
/// the way it is thrown, end over end when a ball did it, lies and spins flat as it slides; before it is set back it
/// is lifted away, and it is set down on its spot from above. While nothing can knock it down the look that glows
/// (Wears 1) takes turns with the plain one. Out of the round it flies as Party throws it and lies where it lands.
/// One of the lane's own pins does the same from Alley.Pin. When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Alley piece" ), Category( "Party" ), Icon( "sports_cricket" ), Order( 43 )]
public sealed class AlleyPiece : GpuComponent
{
	public const int Ball = 0, OfSeat = 1, OfLane = 2;
	/// <summary>A pin is Tall high and its weight sits Middle up it; lying, its axis is Belly over the floor. The pit behind the deck is Sinks deep and ends at Edge.</summary>
	public const float Tall = 2.2f, Middle = 0.85f, Belly = 0.4f, Sinks = 0.35f, Edge = 13f;
	/// <summary>A ball comes from Emerges metres up the mouth; over the last Winds seconds of its wait it is drawn Draws metres back.</summary>
	public const float Emerges = 4.2f, Winds = 0.3f, Draws = 0.55f;
	/// <summary>A pin that walks sways Waddles (radians) either way, a stride every Strides radians a metre, and leans Leans into its way; it is Crouches shorter as it leaves the ground, up to Stretches longer in the air and Squashes shorter as it lands.</summary>
	public const float Waddles = 0.13f, Strides = 2.8f, Leans = 0.07f, Crouches = 0.3f, Stretches = 0.16f, Squashes = 0.26f;
	/// <summary>A pin that is knocked down is over in Tumbles seconds and Arcs metres off the floor on the way; it spins flat Spins radians for every metre it slides. It is lifted High metres over the last Lifts seconds it lies and set down from there in Sets; the look that glows shows Blinks times a second.</summary>
	public const float Tumbles = 0.5f, Arcs = 0.9f, Spins = 0.7f, High = 9f, Lifts = 0.3f, Sets = 0.3f, Blinks = 7f;
	[Property] public int Kind { get; set; }
	[Property] public int Seat { get; set; }
	[Property] public int Which { get; set; }
	[Property] public int Wears { get; set; }
	/// <summary>For pictures: every seat's pin jumps every this many seconds (0: as the round has it).</summary>
	[Property] public float TestHop { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector4 Spin;     // a ball: how it has turned so far, a quaternion in the world's axes
	[Local] public Vector3 Last;     // a ball: where it was drawn last
	[Local] public bool There;       // a ball: its slot was taken last frame
	[Local] public float Came;       // a ball: Clock it came
	[Local] public Vector2 Way;      // a pin: the way it last went (x, z)
	[Local] public float Turn;       // a pin: how far it has spun flat (radians)
	[Local] public float Pace;       // a pin: where in its stride it is (radians)
	[Local] public float Walk;       // a pin: how much it walks, 0..1
	[Local] public bool Aloft;       // a seat's pin: it was off the ground last frame
	[Local] public float Leapt;      // a seat's pin: Clock it left the ground
	[Local] public float Landed;     // a seat's pin: Clock it came down
	[Local] public int Was;          // one of the lane's pins: what it was last frame (Alley.PinIs.x)
	[Local] public float Stood;      // one of the lane's pins: Clock it was set back up
	[Local] public float Flips;      // one of the lane's pins: times it turns end over end as it falls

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
	static Vector4 About( Vector3 axis, float angle ) => new Vector4( axis * sin( angle * 0.5f ), cos( angle * 0.5f ) );
	/// <summary>How much shorter a landing presses a pin, this long after it.</summary>
	static float Pressed( float since ) => since < 0f || since > 0.45f ? 0f : Squashes * exp( -since * 12f ) * cos( since * 26f );

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Alley ) - 600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	/// <summary>Counts the time since the floor under a spot let go.</summary>
	void Falls( Party party, bool gone, Vector2 at, float dt )
	{
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || party.Phase != Party.Break || party.Since >= Party.Loosens( at ) ) Loose += dt;
	}

	/// <summary>The pin's model: the point `pivot` metres up its axis is at a spot, turned by q, `tall` times its height and as much thinner, `big` times its size.</summary>
	void Stands( Vector3 at, Vector4 q, float pivot, float tall, float big )
	{
		float wide = 1f / sqrt( max( tall, 0.3f ) );
		WorldPosition = Isl.ToSbox( at - Turned( q, new Vector3( 0f, pivot * tall * big, 0f ) ) );
		WorldRotation = ToSbox( q );
		WorldScale = new Vector3( Size.x * wide, Size.y * wide, Size.z * tall ) * big;
	}

	/// <summary>A pin that has gone over, `since` seconds ago, the way it went: `flips` times end over end and `arc` metres up on the way down, then flat and spun by Turn; `raised` (0..1) is how far it has been lifted back up. `at` is the floor under it.</summary>
	void Lies( Vector3 at, float since, float flips, float arc, float raised, float big )
	{
		float flown = clamp( since / Tumbles, 0f, 1f ), eased = 1f - (1f - flown) * (1f - flown);
		float over = raised > 0f ? 1.5708f * (1f - raised) : (1.5708f + 6.2832f * flips) * eased;
		var q = Mul( About( new Vector3( 0f, 1f, 0f ), Turn * (1f - raised) ), About( new Vector3( Way.y, 0f, -Way.x ), over ) );
		float up = mix( Middle, Belly, eased * (1f - raised) ) + arc * 4f * flown * (1f - flown) + High * raised * raised;
		float sunk = Sinks * smoothstep( Alley.Back, Alley.Back + 0.5f, at.z ) * (1f - raised);
		Stands( at + new Vector3( 0f, up - sunk, 0f ), q, Middle, 1f, big );
	}

	void Orbs( Party party, Alley alley, bool gone, float now, float dt, float ground )
	{
		int b = clamp( Which, 0, Alley.Balls - 1 );
		var orb = alley.Orb[b]; var its = alley.OrbIs[b];
		if ( its.x < 0.5f ) { There = false; Loose = 0f; Hide(); return; }
		float radius = max( its.y, 0.1f );
		var at = new Vector2( orb.x, orb.y );
		if ( !There )
		{
			There = true; Came = now;
			Spin = normalize( new Vector4( 0.42f, 0.2f + 0.17f * b, -0.3f, 0.8f ) );
			Last = new Vector3( at.x, 0f, Alley.Far - Emerges );
		}
		if ( its.x < 1.5f )
		{
			float since = now - Came, drawn = 1f - smoothstep( 0f, Winds, its.z - now );
			at.y = Alley.Far - Emerges * exp( -4.5f * since ) * cos( 5f * since ) - Draws * drawn * drawn;
		}
		else at.y -= Draws * exp( -(now - its.z) * 12f );
		var spot = new Vector3( at.x, 0f, at.y ); var moved = spot - Last;
		float run = length( moved );
		if ( run > 1e-4f && run < 4f ) Spin = normalize( Mul( About( new Vector3( moved.z, 0f, -moved.x ) / run, run / radius ), Spin ) );
		Last = spot;
		Falls( party, gone, at, dt );
		int owner = (int)floor( alley.OrbOf[b].x + 0.5f );
		if ( owner != Wears || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float past = max( at.y - Edge, 0f );
		float high = radius - Sinks * smoothstep( Alley.Back, Alley.Back + 0.7f, at.y ) - 1.2f * past * past - 0.5f * FloorPiece.Gravity * Loose * Loose;
		WorldPosition = Isl.ToSbox( new Vector3( at.x, ground + high, at.y ) );
		WorldRotation = ToSbox( Spin );
		WorldScale = Size * (radius * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose )));
	}

	void Seats( Party party, Alley alley, bool gone, float now, float dt )
	{
		int k = clamp( Seat, 0, Party.Max - 1 );
		int state = party.State[k];
		var seat = party.At[k]; var flies = party.Go[k];
		var go = new Vector2( flies.x, flies.z );
		float speed = length( go );
		Falls( party, gone, new Vector2( seat.x, seat.z ), dt );
		var life = alley.Life[k]; var fell = alley.Fell[k]; var hop = alley.Hop[k];
		bool down = state == Party.Down, away = alley.Away( k );
		float staged = TestHop > 0f ? now + k * 0.37f - TestHop * floor( (now + k * 0.37f) / TestHop ) : 9f;
		if ( staged < 2f * Alley.JumpSpeed / Alley.Gravity ) { hop = new Vector4( Alley.JumpSpeed * staged - 0.5f * Alley.Gravity * staged * staged, Alley.JumpSpeed - Alley.Gravity * staged, 0f, 0f ); seat.y += hop.x; }
		bool aloft = hop.x > 0f && !down && !away;
		if ( speed > 0.4f ) Way = go / speed;
		if ( aloft && !Aloft ) Leapt = now;
		if ( !aloft && Aloft ) Landed = now;
		Aloft = aloft;
		Pace += speed * dt * Strides;
		Pace -= 6.2832f * floor( Pace / 6.2832f );
		Walk = mix( Walk, down || away || aloft ? 0f : clamp( speed / 3f, 0f, 1f ), 1f - exp( -10f * dt ) );
		if ( down || away ) Turn += (speed + abs( flies.y ) * 0.5f) * dt * Spins * ((k & 1) == 0 ? 1f : -1f);
		else Turn = 0f;
		bool spared = state == Party.Alive && !away && !gone && now < life.y;
		bool lit = spared && fract( now * Blinks ) < 0.5f;
		if ( k >= party.Players || state == Party.Absent || state == Party.Falling || Loose >= FloorPiece.GoneAfter || (Wears == 1) != lit ) { Hide(); return; }
		float big = 1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose );
		var at = new Vector3( seat.x, seat.y - 0.5f * FloorPiece.Gravity * Loose * Loose, seat.z );
		if ( down || away )
		{
			float left = life.z - now;
			float raised = away && !down ? 1f - smoothstep( 0f, Lifts, left ) : 0f;
			Lies( at, now - fell.z, fell.w < 1.5f ? 1f : 0f, down ? 0f : Arcs, raised, big );
			return;
		}
		float set = life.y > 0f ? now - (life.y - Alley.Spares) : 9f, drop = set < Sets ? High * (1f - set / Sets) * (1f - set / Sets) : 0f;
		float tall = 1f - Pressed( now - Landed ) - Pressed( set - Sets );
		if ( aloft ) tall = 1f + Stretches * clamp( abs( hop.y ) / Alley.JumpSpeed, 0f, 1.2f ) - Crouches * exp( -(now - Leapt) * 22f );
		var q = Mul( About( new Vector3( Way.x, 0f, Way.y ), Waddles * Walk * sin( Pace ) ), About( new Vector3( Way.y, 0f, -Way.x ), Leans * Walk ) );
		Stands( at + new Vector3( 0f, drop + 0.05f * Walk * abs( sin( Pace ) ), 0f ), q, 0f, tall, big );
	}

	void Pins( Party party, Alley alley, bool gone, float now, float dt, float ground )
	{
		int p = clamp( Which, 0, Alley.Pins - 1 );
		var pin = alley.Pin[p]; var its = alley.PinIs[p];
		var go = new Vector2( pin.z, pin.w );
		float speed = length( go );
		int state = (int)floor( its.x + 0.5f );
		Falls( party, gone, new Vector2( pin.x, pin.y ), dt );
		if ( state == 1 && Was == 2 ) Stood = now;
		if ( state == 2 && Was != 2 ) { Flips = speed > 6f ? 1f : 0f; Turn = 0f; }
		if ( state == 0 ) Stood = -100f;
		Was = state;
		if ( speed > 0.4f ) Way = go / speed;
		if ( state == 2 ) Turn += speed * dt * Spins * ((p & 1) == 0 ? 1f : -1f);
		if ( state == 0 || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float big = 1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose );
		var at = new Vector3( pin.x, ground - 0.5f * FloorPiece.Gravity * Loose * Loose, pin.y );
		if ( state == 2 ) { Lies( at, now - its.y, Flips, Arcs, 0f, big ); return; }
		float set = now - Stood, drop = set < Sets ? High * (1f - set / Sets) * (1f - set / Sets) : 0f;
		Stands( at + new Vector3( 0f, drop, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 0f, 1f - Pressed( set - Sets ), big );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var alley = Scene.First<Alley>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Size = WorldScale; Way = new Vector2( 0f, 1f ); Stood = -100f; Landed = -100f; Leapt = -100f; Spin = new Vector4( 0f, 0f, 0f, 1f ); }
		bool here = party.Floor == Party.Alley;
		bool gone = here && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results);
		if ( !here || !alley.IsValid() || !alley.Set ) { Loose = 0f; There = false; Was = 0; Stood = -100f; Hide(); return; }
		float now = party.Clock, dt = min( Time.Delta, 0.05f ), ground = Party.Level( Party.Alley );
		if ( Kind == Ball ) { Orbs( party, alley, gone, now, dt, ground ); return; }
		if ( Kind == OfLane ) { Pins( party, alley, gone, now, dt, ground ); return; }
		Seats( party, alley, gone, now, dt );
	}
}
