using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of tic tac toe, read from Tictac's ledgers and never written into its rules.
/// Each frame the board is copied into this component's own table (or staged by TestShow, for pictures), every seat's
/// best row is found on it, and the cells a row of four still needs are marked.
/// On every cell that has one lies its seat's own badge shape in its colour, as the HUD has them: a triangle point
/// down, a circle, a diamond, a square, turned to face the camera, flat on the tile, with a dark rim. A shape pops
/// when it is stamped and throws a ring; one that was taken from a rival slams in from twice its size and throws two.
/// Under whoever plays, an open and empty cell wears a ghost of their shape: bright and pulsing when the stamp is
/// ready, an outline that fills clockwise like a dial while it recharges; a rival's shape under them, with the stamp
/// ready, wears their own shape as a hollow outline: hold to take it. Every seat stands in an arc of its colour that
/// fills clockwise as its stamp recharges and flashes once when it is full.
/// A swap: the swapper's shape grows clockwise over the rival's like a dial, a bright hand at its edge, inside a
/// thick ring of the swapper's colour that beats faster the nearer it is to done. A swap that would make a row of
/// five is a danger for the whole floor: the cell and the rest of that row blink red and white, red rings run out
/// from the cell over the whole board, a red column stands over the swapper and a big arrow bobs over them. For
/// whoever plays, a swapper within reach of their press is tied to them by a line of dashes and its ring turns white
/// hot; when they are the one swapping, the reach of a press that would break it lies round them as a ring of dashes,
/// red while a rival stands in it. A swap that is broken cracks its cell, and stars circle the swapper's head for as
/// long as they are stunned.
/// Every seat's best row of three or more is tied together by a pale line in its colour. A row of four with an empty
/// cell at an end is a threat: its line and that cell blink in the seat's colour and white. The row that wins is swept
/// by a thick white line, its shapes burst one after another and every other shape and line dims. A cell that has
/// just opened is washed white while its tile rises.
/// PARTICLES in the effects panel (F1) switches the stars, the confetti and the rings that run over the floor from
/// the row that won and the shards of a shape that was taken, PARTY LIGHTS the columns of light over the row that
/// won; everything else is a mark of the game and always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Tictac effects" ), Category( "Party" ), Icon( "grid_3x3" ), Order( 99 )]
public sealed class TictacFx : GpuComponent
{
	public const int N = Tictac.N, Cells = Tictac.Cells, Threat = Tictac.Line - 1, Rowed = 16, Danger = 48;
	public const float Tau = 6.2831853f, Half = Tictac.Size * 0.5f, Span = Tictac.Span, Lift = 0.06f, Skin = 0.04f, Room = 14f;
	public const float Rim = 0.12f, PopSeconds = 0.25f, SlamSeconds = 0.32f, RingSeconds = 0.45f, WashSeconds = 0.5f, ArcAt = 0.72f, Beat = 0.07f, Sweep = 0.35f, HoldAt = 0.86f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Pale = new Vector3( 1.3f, 1.24f, 1.12f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 1.5f, 0.07f, 0.04f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: a board nobody plays. 1: every seat's shape side by side on the middle row, stamped one after another from one second in, the board's next ring opening at two seconds, and every seat's stamp at another charge. 2: seat 2 has four on a diagonal with both ends empty (a threat), seat 0 four in a row that seat 1 has shut at both ends, seat 3 three in a row. 3: as 2, and seat 2 puts down its fifth at 1.5 seconds and wins. 4: seat 0, where it stands, takes a shape of seat 1's from one second to four, which makes its row of five: the danger, the shape slamming in, the win. 5: seat 0 takes a shape of seat 1's that makes no row, and is broken at 2.8 seconds and stunned. In 4 and 5 every other seat that plays (TestView) is shown as within reach of breaking it.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: the board is drawn as plain slabs, where the scenery has none.</summary>
	[Property] public bool TestSlabs { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one who plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Slabs;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public bool Airy;             // something stands in the air: a danger's column, a stunned seat's stars, a taken shape's shards
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Cells )] public Vector4[] Cell;        // the seat whose shape is on it + 1, Clock it was put down, Clock the cell opened (0: closed, below 0: from the start), 1 + the seat whose row of four it would finish, Rowed + its place in the row that won, or Danger: a swap would make a row of five through it (0: none)
	[Buffer( Cells )] public int[] Was;             // the seat its shape was taken from + 1 (0: it was stamped)
	[Buffer( Party.Max )] public Vector4[] Row;     // a seat's best row: its first shape's middle (x, z) and its last's
	[Buffer( Party.Max )] public Vector4[] RowIs;   // how long it is (0: none of three), Clock of its newest shape, the empty cell before it and the one after it (-1: none)
	[Buffer( Party.Max )] public Vector4[] Foot;    // a seat: x, z, how ready its stamp is 0..1 (-1: it is not on the board), seconds since it was ready
	[Buffer( Party.Max )] public Vector4[] Take;    // a seat's swap, as Tictac.Swap: the cell + 1, how far along, 1 = it would win, Clock it was last broken
	[Buffer( Party.Max )] public Vector4[] TakeIs;  // 1 = one who plays could break its swap now, 1 = a rival stands within reach of breaking it, seconds it is still stunned, 1 = it is one who plays
	[Buffer( Party.Max )] public Vector4[] Hurt;    // the cell of its swap that was last broken, Clock of that
	[Buffer( Party.Max )] public Vector4[] Slam;    // the cell of the shape it last took, Clock of that, the seat it was taken from
	[Buffer( Party.Max )] public int[] Under;       // the cell that wears the ghost of one who plays (-1: none)
	[Buffer( Party.Max )] public int[] Can;         // the seat whose swap a press of one who plays would break (-1: none)

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	/// <summary>How much of a line `wide` to either side a spot `off` from its middle is on, when a pixel is `soft` across.</summary>
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	/// <summary>A seat's colour as paint under the storey's lamps: deepened, so that the picture's tone curve gives the badge's colour back and not a pastel of it.</summary>
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	/// <summary>How far inside a seat's badge shape a spot is, in metres (below 0: outside): x to the picture's right, y up it. As the HUD's marks: 0 a triangle point down, 1 a circle, 2 a diamond, 3 a square.</summary>
	static float Shape( int kind, Vector2 q )
	{
		if ( kind == 1 ) return 0.62f - length( q );
		if ( kind == 2 ) return (0.72f - abs( q.x ) - abs( q.y )) * 0.7071f;
		if ( kind == 3 ) return 0.6f - max( abs( q.x ), abs( q.y ) );
		return min( 0.56f - q.y, ((0.66f - abs( q.x )) * 1.12f - (0.56f - q.y) * 0.66f) * 0.7692f );
	}
	/// <summary>How big a shape is, `age` seconds after it was stamped: it grows, overshoots and settles.</summary>
	static float Stamped( float age )
	{
		if ( age < 0f || age >= PopSeconds ) return 1f;
		float u = age / PopSeconds;
		return (0.35f + 0.65f * Ease( u * 2.2f )) * (1f + 0.26f * sin( 3.1415927f * u ));
	}
	/// <summary>How big a shape is, `age` seconds after it was taken from a rival: it comes down from twice its size, sinks in and springs back.</summary>
	static float Slammed( float age )
	{
		if ( age < 0f || age >= SlamSeconds ) return 1f;
		return age < 0.12f ? 2f - Ease( age / 0.12f ) : 1f - 0.14f * sin( 3.1415927f * (age - 0.12f) / (SlamSeconds - 0.12f) );
	}
	static Vector3 Flung( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
	}
	/// <summary>Where a ray passes a stretch from a to b: how far off, how far along the ray, how far along the stretch (0..1).</summary>
	static Vector3 Near( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector3( length( eye + rd * t - on ), t, s );
	}
	static bool Passes( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		return along > 0f && dot( hub, hub ) - along * along < r * r;
	}
	/// <summary>Where a ray passes an anchor, on the plane through it that faces the eye: x to the picture's right, y up.</summary>
	static Vector2 Facing( Vector3 eye, Vector3 rd, Vector3 anchor )
	{
		var to = anchor - eye;
		var off = rd * dot( to, rd ) - to;
		var fwd = to.Normal;
		var right = normalize( cross( fwd, Up ) );
		return new Vector2( dot( off, right ), dot( off, cross( right, fwd ) ) );
	}
	static float Speck( Vector3 eye, Vector3 rd, Vector3 at, float r, float depth )
	{
		var hub = at - eye;
		float along = dot( hub, rd );
		if ( along < 0f || along > depth + 0.05f ) return 0f;
		return 1f - smoothstep( r * r * 0.35f, r * r, dot( hub, hub ) - along * along );
	}
	static float Glint( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Star( Vector2 q ) => max( Glint( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Glint( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static float Spiked( Vector2 q ) => max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) );
	/// <summary>How far inside an arrow that points down a spot is (below 0: outside); the arrow is 1.6 tall.</summary>
	static float Arrow( Vector2 q )
	{
		float head = min( ((q.y + 0.75f) * 0.94f - abs( q.x )) * 0.73f, 0.05f - q.y ), stem = min( 0.3f - abs( q.x ), min( q.y + 0.1f, 0.85f - q.y ) );
		return max( head, stem );
	}

	/// <summary>For pictures: the seat + 1 whose shape lies on a cell of the board nobody plays, `t` seconds in.</summary>
	static int Posed( int show, int x, int z, float t )
	{
		if ( show == 1 ) return z == Tictac.Middle && x >= 2 && x < 10 && t >= 1f + 0.25f * (x - 2) ? x - 1 : 0;
		if ( show >= 4 )
		{
			if ( x == 7 && z == 8 ) return show == 4 && t >= 4f ? 1 : 2;
			if ( x == 7 && z >= (show == 4 ? 4 : 6) && z < 8 ) return 1;
			return z == 8 && (x == 6 || x == 8) ? 2 : 0;
		}
		if ( x == z && x >= 4 && x < 8 ) return 3;
		if ( show == 3 && x == 8 && z == 8 && t >= 1.5f ) return 3;
		if ( x == 9 && z >= 3 && z < 6 ) return 4;
		if ( z == 9 && x >= 4 && x < 8 ) return 1;
		if ( z == 9 && (x == 3 || x == 8) ) return 2;
		return 0;
	}

	int Owned( int x, int z ) => x < 0 || z < 0 || x >= N || z >= N ? 0 : Whole( Cell[x + z * N].x );
	/// <summary>The cell at a place of the board if it is open and empty (-1: it is not).</summary>
	int Vacant( int x, int z ) => x < 0 || z < 0 || x >= N || z >= N || Cell[x + z * N].z == 0f || Whole( Cell[x + z * N].x ) != 0 ? -1 : x + z * N;
	float Worth( Vector4 row ) => row.x * 4f + (row.z >= 0f ? 1f : 0f) + (row.w >= 0f ? 1f : 0f);
	void Tell( int c, float what ) { Cell[c] = new Vector4( Cell[c].x, Cell[c].y, Cell[c].z, what ); }

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var tictac = Scene.First<Tictac>();
		bool here = party.IsValid() && party.Floor == Party.Tictac && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !tictac.IsValid() || !tictac.Set ) { Live = false; return; }
		Now = party.Clock;
		bool entered = !Live || tictac.Round != Round;
		if ( entered )
		{
			Live = true; Round = tictac.Round; Began = Now;
			for ( int c = 0; c < Cells; c++ ) { Cell[c] = Vector4.Zero; Was[c] = 0; }
			for ( int k = 0; k < Party.Max; k++ ) { Take[k] = new Vector4( 0f, 0f, 0f, -100f ); Hurt[k] = new Vector4( -1f, -100f, 0f, 0f ); Slam[k] = new Vector4( -1f, -100f, 0f, 0f ); }
		}
		Top = Party.Level( Party.Tictac );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Slabs = TestSlabs; Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 45f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		int show = TestShow;
		float t = Now - Began;
		Winner = show == 0 ? tictac.Winner : show == 3 && t >= 1.5f ? 2 : show == 4 && t >= 4f ? 0 : -1;
		WonAt = show == 0 ? tictac.WonAt : Began + (show == 4 ? 4f : 1.5f);

		for ( int c = 0; c < Cells; c++ )
		{
			int x = c % N, z = c / N, had = Whole( Cell[c].x );
			if ( show == 0 ) Cell[c] = new Vector4( tictac.Owner[c], tictac.PutAt[c], tictac.OpenAt[c], 0f );
			else
			{
				int ring = max( abs( x - Tictac.Middle ), abs( z - Tictac.Middle ) );
				float put = show == 1 ? Began + 1f + 0.25f * (x - 2) : show == 4 && x == 7 && z == 8 && t >= 4f ? Began + 4f : show == 3 && x == 8 && z == 8 ? Began + 1.5f : -50f;
				float open = ring <= 4 ? -1f : ring == 5 && (show != 1 || t >= 2f) ? (show == 1 ? Began + 2f + 0.05f * (abs( x - Tictac.Middle ) + abs( z - Tictac.Middle ) - 5) : -1f) : 0f;
				Cell[c] = new Vector4( Posed( show, x, z, t ), put, open, 0f );
			}
			int owner = Whole( Cell[c].x );
			if ( owner == had || entered ) continue;
			Was[c] = owner == 0 ? 0 : had;
			if ( owner != 0 && had != 0 ) Slam[owner - 1] = new Vector4( c, Cell[c].y, had - 1, 0f );
		}

		for ( int k = 0; k < Party.Max; k++ ) { Row[k] = Vector4.Zero; RowIs[k] = new Vector4( 0f, -100f, -1f, -1f ); }
		for ( int c = 0; c < Cells; c++ )
		{
			int owner = Whole( Cell[c].x ), x = c % N, z = c / N;
			if ( owner == 0 ) continue;
			for ( int way = 0; way < 4; way++ )
			{
				var go = Tictac.Step( way );
				if ( Owned( x - go.x, z - go.y ) == owner ) continue;
				int run = 1;
				float newest = Cell[c].y;
				for ( int i = 1; i < N; i++ )
				{
					if ( Owned( x + go.x * i, z + go.y * i ) != owner ) break;
					run++; newest = max( newest, Cell[x + go.x * i + (z + go.y * i) * N].y );
				}
				if ( run < 3 ) continue;
				var found = new Vector4( run, newest, Vacant( x - go.x, z - go.y ), Vacant( x + go.x * run, z + go.y * run ) );
				if ( Worth( found ) <= Worth( RowIs[owner - 1] ) ) continue;
				var first = Tictac.Centre( c ); var last = Tictac.Centre( x + go.x * (run - 1) + (z + go.y * (run - 1)) * N );
				Row[owner - 1] = new Vector4( first.x, first.y, last.x, last.y ); RowIs[owner - 1] = found;
			}
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var row = RowIs[k];
			int run = Whole( row.x );
			if ( Winner < 0 && run == Threat )
			{
				if ( row.z >= 0f ) Tell( Whole( row.z ), 1f + k );
				if ( row.w >= 0f ) Tell( Whole( row.w ), 1f + k );
			}
			if ( k != Winner || run < Tictac.Line ) continue;
			for ( int i = 0; i < N; i++ )
			{
				if ( i >= run ) continue;
				int c = Tictac.CellAt( mix( new Vector2( Row[k].x, Row[k].y ), new Vector2( Row[k].z, Row[k].w ), i / (run - 1f) ) );
				if ( c >= 0 ) Tell( c, Rowed + i );
			}
		}

		bool playing = party.Phase == Party.Play || show > 0, airy = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && Intact;
			var swap = show == 0 ? tictac.Swap[k] : k != 0 || t < 1f ? new Vector4( 0f, 0f, 0f, -100f ) : show == 4 && t < 4f ? new Vector4( 7 + 8 * N + 1, (t - 1f) / 3f, 1f, -100f ) : show == 5 && t < 2.8f ? new Vector4( 7 + 8 * N + 1, (t - 1f) / 3f, 0f, -100f ) : new Vector4( 0f, 0f, 0f, show == 5 ? Began + 2.8f : -100f );
			if ( !there || Winner >= 0 ) swap = new Vector4( 0f, 0f, 0f, swap.w );
			if ( Take[k].x > 0.5f && swap.w > Take[k].w ) Hurt[k] = new Vector4( Take[k].x - 1f, swap.w, 0f, 0f );
			Take[k] = swap;
			float lap = fract( t * 0.3f + k * 0.125f );
			float ready = show == 1 ? min( lap * 1.4f, 1f ) : tictac.Ready( k, Now ), since = show == 1 ? (lap - 0.7143f) / 0.3f : Now - tictac.Hand[k].x - Tictac.Recharge;
			Foot[k] = new Vector4( party.At[k].x, party.At[k].z, there ? ready : -1f, since );
			int c = Tictac.CellAt( new Vector2( party.At[k].x, party.At[k].z ) );
			bool plays = party.Bot[k] == 0 || TestView == k + 1, able = there && plays && playing && Winner < 0 && c >= 0;
			int owner = c >= 0 ? Whole( Cell[c].x ) : 0;
			bool empty = owner == 0 && Cell[max( c, 0 )].z != 0f, theirs = owner != 0 && owner != k + 1 && ready >= 1f && swap.x < 0.5f;
			Under[k] = able && (empty || theirs) ? c : -1;
			Can[k] = !able ? -1 : show == 0 ? tictac.Breaks( k ) : show >= 4 && k != 0 && t >= 1f && t < (show == 4 ? 4f : 2.8f) ? 0 : -1;
			float stunned = show == 0 ? party.Stunned[k] : show == 5 && k == 0 && t >= 2.8f ? max( 5.3f - t, 0f ) : 0f;
			TakeIs[k] = new Vector4( 0f, 0f, there ? stunned : 0f, plays ? 1f : 0f );
			if ( swap.x > 0.5f && swap.z > 0.5f )
			{
				int x = (Whole( swap.x ) - 1) % N, z = (Whole( swap.x ) - 1) / N;
				for ( int way = 0; way < 4; way++ )
				{
					var go = Tictac.Step( way );
					int back = 0, fore = 0;
					for ( int i = 1; i < N; i++ ) { if ( Owned( x - go.x * i, z - go.y * i ) != k + 1 ) break; back++; }
					for ( int i = 1; i < N; i++ ) { if ( Owned( x + go.x * i, z + go.y * i ) != k + 1 ) break; fore++; }
					if ( back + fore + 1 < Tictac.Line ) continue;
					for ( int i = -back; i <= fore; i++ ) Tell( x + go.x * i + (z + go.y * i) * N, Danger );
				}
			}
			airy = airy || (there && stunned > 0f) || (swap.x > 0.5f && swap.z > 0.5f) || Now - Slam[k].y < 0.9f;
		}
		Airy = airy;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool hot = false, near = false;
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Foot[j].z < 0f ) continue;
				hot = hot || Can[j] == k;
				near = near || length( new Vector2( Foot[j].x - Foot[k].x, Foot[j].y - Foot[k].y ) ) < Tictac.BreakReach;
			}
			TakeIs[k] = new Vector4( hot ? 1f : 0f, near ? 1f : 0f, TakeIs[k].z, TakeIs[k].w );
		}
	}

	/// <summary>For pictures: the board as plain slabs, pale where a cell is open and dark where it is not; the colour, and how far along the ray it lies.</summary>
	Vector4 Slabbed( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -1e-3f ) return new Vector4( col, depth );
		float t = (Top - eye.y) / rd.y;
		var xz = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		int c = Tictac.CellAt( xz );
		if ( t <= 0f || t > depth || c < 0 ) return new Vector4( col, depth );
		bool open = Cell[c].z != 0f && Now - Cell[c].z >= WashSeconds;
		if ( open )
		{
			t = (Top + Lift - eye.y) / rd.y;
			xz = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		}
		var d = xz - Tictac.Centre( Tictac.CellAt( xz ) );
		float inside = Half - max( abs( d.x ), abs( d.y ) );
		var slab = open ? ((c % N + c / N) % 2 == 0 ? new Vector3( 0.36f, 0.38f, 0.44f ) : new Vector3( 0.29f, 0.31f, 0.37f )) : new Vector3( 0.07f, 0.075f, 0.09f );
		return new Vector4( slab * (0.55f + 0.45f * smoothstep( 0.02f, 0.07f, inside )), t );
	}

	/// <summary>A seat's badge shape on the floor about a cell's middle: its paint, a darker band of it at the edge, and the dark rim.</summary>
	static Vector3 Badge( Vector3 col, float e, Vector3 paint, float soft, float much )
	{
		col = mix( col, Ink, 0.9f * much * smoothstep( -Rim - soft, -Rim + soft, e ) );
		col = mix( col, paint * 0.62f, much * smoothstep( -soft, soft, e ) );
		return mix( col, paint, much * smoothstep( 0.1f - soft, 0.1f + soft, e ) );
	}

	/// <summary>What a seat's swap puts on the cell it is on: its shape growing clockwise over the rival's behind a bright hand, in a ring that beats faster the nearer it is to done; white hot while one who plays could break it, red and white while it would win.</summary>
	Vector3 Taken( Vector3 col, Vector2 d, Vector2 q, int k, Vector3 tint, float soft )
	{
		float u = Take[k].y, pulse = 0.5f + 0.5f * sin( u * u * 70f + Now * 6f ), far = length( d ), turn = fract( atan( q.x, q.y ) / Tau );
		bool danger = Take[k].z > 0.5f, hot = TakeIs[k].x > 0.5f;
		float hard = step( 0.5f, fract( Now * 8f ) );
		col = mix( col, Ink, 0.35f * (1f - step( turn, u )) * (0.4f + 0.6f * pulse) );
		col = Badge( col, Shape( k % 4, q ), mix( tint * 1.2f, White, 0.3f * pulse ), soft, step( turn, u ) );
		float hand = abs( turn - u ) * Tau * far;
		col = mix( col, White, Line( hand, 0.05f, soft ) * step( far, 0.8f ) );
		var paint = danger ? mix( Warn, White, hard ) : hot ? mix( White, Cream, 0.3f * pulse ) : mix( tint * 1.35f, White, 0.45f * pulse );
		float wide = (hot || danger ? 0.11f : 0.085f) + 0.025f * pulse, at = HoldAt - 0.05f * pulse * u;
		col = mix( col, Ink, 0.85f * Line( far - at, wide + 0.06f, soft ) );
		return mix( col, turn < u || hot || danger ? paint : paint * 0.3f, Line( far - at, wide, soft ) );
	}

	/// <summary>Everything the board wears where a ray meets it, `high` over the storey's level.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float high, float soft )
	{
		var party = Scene.First<Party>();
		var side = new Vector2( View.x, View.y ); var ahead = new Vector2( View.z, View.w );
		int c = Tictac.CellAt( xz ), owner = 0;
		bool won = Winner >= 0;
		float sweep = Now - WonAt, dimmed = won ? 0.66f * smoothstep( 0f, 0.4f, sweep ) : 0f, blink = step( 0.5f, fract( Now * 5f ) ), hard = step( 0.5f, fract( Now * 8f ) );
		var q = Vector2.Zero; var d = Vector2.Zero;
		if ( c >= 0 )
		{
			var cell = Cell[c];
			d = xz - Tictac.Centre( c );
			q = new Vector2( dot( d, side ), dot( d, ahead ) );
			owner = Whole( cell.x );
			int tell = Whole( cell.w );
			float opened = cell.z == 0f ? -1f : cell.z < 0f ? 100f : Now - cell.z, inside = Half - max( abs( d.x ), abs( d.y ) );
			if ( opened >= 0f && opened < WashSeconds ) col = mix( col, Pale, 0.6f * (1f - opened / WashSeconds) * smoothstep( 0f, 0.08f, inside ) );
			if ( tell > 0 && tell < Rowed )
			{
				var tint = Seat( party, tell - 1 ) * 1.3f;
				col = mix( col, mix( tint, White, blink ), (0.3f + 0.25f * blink) * smoothstep( 0f, 0.05f, inside ) );
				col = mix( col, Ink, 0.7f * Line( inside - 0.15f, 0.13f, soft ) );
				col = mix( col, mix( White, tint, blink ), Line( inside - 0.15f, 0.075f, soft ) );
			}
			if ( tell == Danger ) col = mix( col, mix( Warn, White, hard ), 0.8f * smoothstep( 0f, 0.05f, inside ) );
			if ( owner > 0 )
			{
				var paint = Seat( party, owner - 1 ) * 1.2f;
				bool taken = Was[c] != 0;
				float age = Now - cell.y, grown = taken ? Slammed( age ) : Stamped( age );
				if ( age >= 0f && age < 0.15f ) paint = mix( White, paint, age / 0.15f );
				if ( tell >= Rowed && tell < Danger )
				{
					float burst = sweep - Beat * (tell - Rowed);
					if ( burst >= 0f ) { grown *= 1f + 0.3f * exp( -burst * 6f ) * cos( burst * 17f ); paint = mix( paint, White, min( 0.75f * exp( -burst * 3f ) + 0.22f * (0.5f + 0.5f * sin( Now * 9f )), 1f ) ); }
				}
				else paint = mix( paint, Ink, dimmed );
				if ( taken && age >= 0.1f && age < 0.3f ) col = mix( col, White, 0.7f * (1f - (age - 0.1f) / 0.2f) * smoothstep( 0f, 0.05f, inside ) );
				col = Badge( col, Shape( (owner - 1) % 4, q / grown ) * grown, paint, soft, 1f );
				float rung = taken ? age - 0.1f : age;
				if ( rung >= 0f && rung < RingSeconds )
				{
					col = mix( col, mix( White, paint, rung / RingSeconds ), 0.9f * (1f - rung / RingSeconds) * Line( length( d ) - 0.55f - 0.4f * Ease( rung / RingSeconds ), taken ? 0.09f : 0.05f, soft ) );
					if ( taken ) col = mix( col, White, 0.9f * (1f - rung / RingSeconds) * Line( length( d ) - 0.2f - 0.5f * Ease( rung / RingSeconds ), 0.05f, soft ) );
				}
				if ( tell == Danger )
				{
					col = mix( col, Ink, 0.7f * Line( inside - 0.13f, 0.13f, soft ) );
					col = mix( col, mix( White, Warn, hard ), Line( inside - 0.13f, 0.085f, soft ) );
				}
			}
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var tint = Seat( party, k );
			var foot = new Vector2( Foot[k].x, Foot[k].y );
			if ( c >= 0 && Whole( Take[k].x ) - 1 == c ) col = Taken( col, d, q, k, tint, soft );
			if ( c >= 0 && Whole( Hurt[k].x ) == c && Now - Hurt[k].y < 0.7f && Now >= Hurt[k].y )
			{
				float age = Now - Hurt[k].y, far = length( d ), bolt = abs( sin( 2.5f * atan( q.x, q.y ) + 0.7f * sin( far * 7f ) ) ) * far;
				col = mix( col, White, 0.85f * exp( -age * 9f ) );
				col = mix( col, Ink, 0.9f * (1f - age / 0.7f) * Line( bolt, 0.035f + 0.05f * far, soft ) * step( far, 0.35f + 0.6f * Ease( age / 0.12f ) ) );
				col = mix( col, White, 0.9f * (1f - age / 0.7f) * Line( far - 0.3f - 0.65f * Ease( age / 0.3f ), 0.05f, soft ) );
			}
			if ( Under[k] == c && c >= 0 )
			{
				float ready = Foot[k].z, pulse = 0.5f + 0.5f * sin( Now * 7f ), swell = ready >= 1f ? 1f + 0.05f * pulse : 1f;
				float e = Shape( k % 4, q / swell ) * swell, within = smoothstep( -soft, soft, e );
				if ( owner > 0 )
				{
					col = mix( col, Ink, 0.75f * Line( e - 0.02f, 0.14f, soft ) );
					col = mix( col, mix( tint * 1.35f, White, 0.3f + 0.7f * pulse ), Line( e - 0.02f, 0.075f, soft ) );
				}
				else if ( ready >= 1f )
				{
					col = mix( col, Ink, 0.6f * Line( e - 0.02f, 0.12f, soft ) );
					col = mix( col, tint * 1.25f, (0.4f + 0.3f * pulse) * within );
					col = mix( col, mix( tint * 1.3f, White, 0.4f + 0.6f * pulse ), Line( e - 0.05f, 0.05f, soft ) );
				}
				else
				{
					col = mix( col, tint, 0.55f * within * step( fract( atan( q.x, q.y ) / Tau ), ready ) );
					col = mix( col, Ink, 0.4f * Line( e - 0.03f, 0.08f, soft ) );
					col = mix( col, mix( tint, Cream, 0.35f ), 0.85f * Line( e - 0.04f, 0.045f, soft ) );
				}
			}
			float run = RowIs[k].x;
			if ( run >= 3f )
			{
				var a = new Vector2( Row[k].x, Row[k].y ); var ab = new Vector2( Row[k].z, Row[k].w ) - a;
				float span = length( ab );
				var dir = ab / span;
				bool wins = won && k == Winner && run >= Tictac.Line, threat = !won && Whole( run ) == Threat && (RowIs[k].z >= 0f || RowIs[k].w >= 0f);
				float reach = (span + 1.1f) * (wins ? Ease( sweep / Sweep ) : 1f);
				var from = xz - a + dir * 0.55f;
				float off = length( from - dir * clamp( dot( from, dir ), 0f, reach ) );
				if ( off < 0.6f && reach > 0f )
				{
					float fresh = Now - RowIs[k].y, jump = fresh >= 0f && fresh < 0.4f ? 1f - fresh / 0.4f : 0f;
					float wide = wins ? 0.2f : threat ? 0.13f + 0.03f * blink : 0.1f + 0.06f * jump;
					var paint = wins ? mix( White, tint * 1.4f, 0.3f + 0.3f * sin( Now * 9f ) ) : threat ? mix( tint * 1.4f, White, blink ) : mix( mix( tint * 1.3f, Cream, 0.45f ), White, jump );
					if ( !wins ) paint = mix( paint, Ink, dimmed );
					col = mix( col, Ink, 0.85f * Line( off, wide + 0.075f, soft ) );
					col = mix( col, paint, Line( off, wide, soft ) );
				}
			}
			if ( Take[k].x > 0.5f && Take[k].z > 0.5f )
			{
				float far = length( xz - Tictac.Centre( Whole( Take[k].x ) - 1 ) ), wave = abs( fract( far / 3.2f - Now * 1.6f ) - 0.5f ) * 3.2f;
				float shown = smoothstep( 1.1f, 1.6f, far ) * (1f - smoothstep( 14f, 24f, far ));
				col = mix( col, Ink, 0.45f * shown * Line( wave, 0.26f, soft ) );
				col = mix( col, mix( Warn, White, hard ), 0.85f * shown * Line( wave, 0.16f, soft ) );
			}
			if ( Foot[k].z < 0f ) continue;
			if ( Can[k] >= 0 )
			{
				var to = new Vector2( Foot[Can[k]].x, Foot[Can[k]].y ) - foot;
				float span = max( length( to ), 0.01f ), on = clamp( dot( xz - foot, to ) / span, ArcAt + 0.25f, max( span - HoldAt - 0.15f, ArcAt + 0.25f ) );
				float off = length( xz - foot - to / span * on ), dash = step( 0.45f, fract( on / 0.7f - Now * 3f ) );
				col = mix( col, Ink, 0.8f * Line( off, 0.19f, soft ) );
				col = mix( col, mix( White, Cream, 0.5f + 0.5f * sin( Now * 12f ) ), dash * Line( off, 0.11f, soft ) );
			}
			var f = xz - foot;
			float away = length( f );
			if ( Take[k].x > 0.5f && TakeIs[k].w > 0.5f && abs( away - Tictac.BreakReach ) < 0.4f )
			{
				bool near = TakeIs[k].y > 0.5f;
				float dash = step( 0.4f, fract( atan( f.x, f.y ) / Tau * 20f + Now * 0.6f ) );
				col = mix( col, Ink, 0.7f * Line( away - Tictac.BreakReach, 0.14f, soft ) );
				col = mix( col, near ? mix( Warn, White, hard ) : Cream, dash * Line( away - Tictac.BreakReach, near ? 0.09f : 0.07f, soft ) );
			}
			if ( away > ArcAt + 0.75f || away < ArcAt - 0.3f ) continue;
			float charge = Foot[k].z, since = Foot[k].w, flash = since >= 0f && since < 0.35f ? 1f - since / 0.35f : 0f;
			bool lit = fract( atan( dot( f, side ), dot( f, ahead ) ) / Tau ) < charge;
			col = mix( col, Ink, 0.75f * Line( away - ArcAt, 0.15f, soft ) );
			col = mix( col, lit ? mix( tint * (charge >= 1f ? 1.35f : 1f), White, flash ) : tint * 0.05f, (lit ? 1f : 0.8f) * Line( away - ArcAt, 0.095f, soft ) );
			if ( flash > 0f ) col = mix( col, White, 0.9f * flash * Line( away - ArcAt - 0.5f * Ease( since / 0.35f ), 0.06f, soft ) );
		}
		if ( !won || !Sparkle || sweep < 0f || sweep > 1.6f ) return col;
		var hub = new Vector2( Row[Winner].x + Row[Winner].z, Row[Winner].y + Row[Winner].w ) * 0.5f;
		for ( int n = 0; n < 3; n++ ) col = mix( col, n == 1 ? White : Seat( party, Winner ) * 1.3f, 0.8f * Glint( length( xz - hub ) - 16f * Ease( (sweep - 0.18f * n) / 1.1f ), 0.25f ) * step( 0.18f * n, sweep ) * (1f - sweep / 1.6f) );
		return col;
	}

	/// <summary>What stands in the air over a seat: over one whose swap would win, a red column and a big arrow that bobs; round the head of one who is stunned, stars; and from a shape that was taken, shards of the colour it had.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		float hard = step( 0.5f, fract( Now * 8f ) );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var feet = new Vector3( Foot[k].x, Top + Lift, Foot[k].y );
			if ( Take[k].x > 0.5f && Take[k].z > 0.5f && Passes( eye, rd, feet + Up * 6f, 7.5f ) )
			{
				var beam = Near( eye, rd, feet + Up * 2.2f, feet + Up * 12f );
				if ( beam.x < 0.6f && beam.y < depth ) col = mix( col, mix( Warn, White, hard ), 0.8f * (1f - beam.x * beam.x / 0.36f) * (1f - 0.7f * beam.z) );
				var over = feet + Up * (4.3f + 0.35f * sin( Now * 7f ));
				if ( dot( over - eye, rd ) < depth + 1f )
				{
					float arrow = Arrow( Facing( eye, rd, over ) / 1.5f );
					col = mix( col, Ink, 0.9f * smoothstep( -0.1f, -0.05f, arrow ) );
					col = mix( col, Cream, smoothstep( 0f, 0.03f, arrow ) );
					col = mix( col, mix( Warn, White, hard ), smoothstep( 0.07f, 0.1f, arrow ) );
				}
			}
			var head = feet + Up * 2.35f;
			if ( TakeIs[k].z > 0f && Passes( eye, rd, head, 2f ) && dot( head - eye, rd ) < depth + 1.5f )
				for ( int j = 0; j < 5; j++ )
				{
					float turn = Tau * j / 5f + Now * 5f;
					var q = Facing( eye, rd, head + new Vector3( cos( turn ) * 0.95f, 0.12f * sin( turn * 2f ), sin( turn ) * 0.95f ) ) / (0.55f + 0.12f * sin( turn ));
					col = mix( col, j % 2 == 0 ? Gold * 1.25f : White, clamp( 2f * Star( q ), 0f, 1f ) * smoothstep( 0f, 0.3f, TakeIs[k].z ) );
				}
			float age = Now - Slam[k].y;
			if ( !Sparkle || age < 0.1f || age > 0.9f || Slam[k].x < 0f ) continue;
			var lies = Tictac.Centre( Whole( Slam[k].x ) );
			var from = new Vector3( lies.x, Top + Lift + 0.1f, lies.y );
			if ( !Passes( eye, rd, from + Up, 5f ) ) continue;
			var shard = Seat( party, Whole( Slam[k].z ) ) * 1.2f;
			uint id = (uint)(k * 16 + Whole( Slam[k].x ) * 131);
			for ( int j = 0; j < Loop.Rolled( 10 ); j++ )
			{
				float luck = Random.Float( Random.Hash( id + (uint)j, 5u ) ), turn = Tau * (j + luck) / 10f;
				var at = Flung( from, new Vector3( sin( turn ), 0.7f + 0.8f * luck, cos( turn ) ).Normal, 7f + 5f * Random.Float( Random.Hash( id + (uint)j, 13u ) ), 1.6f, 14f, age - 0.1f );
				if ( at.y < Top ) continue;
				col = mix( col, j % 4 == 3 ? White : shard, Speck( eye, rd, at, 0.24f * (0.55f + 0.45f * abs( sin( age * 13f + j ) )), depth ) );
			}
		}
		return col;
	}

	/// <summary>Over the row that won: a column of light on each of its shapes, a star that rises out of it, and confetti thrown up from it.</summary>
	Vector3 Crowned( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		var row = Row[Winner];
		var middle = new Vector3( (row.x + row.z) * 0.5f, Top + 4f, (row.y + row.w) * 0.5f );
		if ( !Passes( eye, rd, middle, 13f ) ) return col;
		var tint = Seat( party, Winner ) * 1.25f;
		for ( int i = 0; i < Loop.Rolled( Tictac.Line ); i++ )
		{
			float age = Now - WonAt - Beat * i, along = i / (Tictac.Line - 1f);
			if ( age < 0f ) continue;
			var foot = new Vector3( mix( row.x, row.z, along ), Top + Lift, mix( row.y, row.w, along ) );
			if ( Glowing )
			{
				var beam = Near( eye, rd, foot, foot + Up * 11f );
				if ( beam.x < 0.6f && beam.y < depth ) col = mix( col, mix( tint, White, 0.25f ), 0.5f * (1f - beam.x * beam.x / 0.36f) * smoothstep( 0.04f, 0.3f, beam.z ) * (1f - 0.8f * beam.z) * exp( -age * 1.5f ) );
			}
			if ( !Sparkle ) continue;
			var crown = foot + Up * (1.6f + 1.8f * Ease( age / 0.4f ));
			if ( age < 1.1f && dot( crown - eye, rd ) < depth + 1.5f )
				col = mix( col, mix( Gold * 1.3f, White, 0.45f ), clamp( 1.3f * Spiked( Facing( eye, rd, crown ) / (1.5f * (0.3f + 0.7f * Ease( age / 0.12f ))) ), 0f, 1f ) * (1f - smoothstep( 0.7f, 1.1f, age )) );
			uint id = (uint)(i * 16 + Round * 131);
			for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
			{
				float luck = Random.Float( Random.Hash( id + (uint)j, 5u ) ), turn = Tau * (j + luck) / 8f;
				var at = Flung( foot + Up * 0.3f, new Vector3( sin( turn ) * 0.55f, 1f + 0.6f * luck, cos( turn ) * 0.55f ).Normal, 9f + 6f * Random.Float( Random.Hash( id + (uint)j, 13u ) ), 1.6f, 9f, age );
				if ( at.y < Top ) continue;
				col = mix( col, j % 4 == 3 ? White : j % 4 == 1 ? Gold : tint, Speck( eye, rd, at, 0.3f * (0.55f + 0.45f * abs( sin( age * 13f + j ) )), depth ) );
			}
		}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Marks( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var inv = new Vector3( 1f / (abs( rd.x ) < 1e-5f ? 1e-5f : rd.x), 1f / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), 1f / (abs( rd.z ) < 1e-5f ? 1e-5f : rd.z) );
		var one = (new Vector3( -Span - 1f, Top - 0.5f, -Span - 1f ) - eye) * inv; var two = (new Vector3( Span + 1f, Top + Room, Span + 1f ) - eye) * inv;
		var lo = min( one, two ); var hi = max( one, two );
		float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
		if ( leave <= max( enter, 0f ) || enter >= depth ) return px.Color;
		var col = px.Color.Rgb;
		if ( Slabs )
		{
			var slab = Slabbed( col, eye, rd, depth );
			col = new Vector3( slab.x, slab.y, slab.z ); depth = slab.w;
		}
		var p = eye + rd * depth;
		float high = p.y - Top, soft = max( 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y * depth, 0.012f );
		if ( Intact && depth < 1e5f && high > -Skin && high < Lift + Skin && abs( p.x ) < Span && abs( p.z ) < Span ) col = Floored( col, new Vector2( p.x, p.z ), high, soft );
		if ( Intact && Airy ) col = Aloft( col, eye, rd, depth );
		if ( Winner >= 0 && (Sparkle || Glowing) && Now - WonAt < 2.6f ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
