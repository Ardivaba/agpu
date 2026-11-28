using static Sandbox.Gpu.Glsl;

/// <summary>
/// For pictures: a round nobody plays, the same for the effects and the HUD, twelve seconds long and then again. The
/// plates start at different heights. A layer falls into the middle every second and a half and lies there. Seat 0
/// drags the cheese its burger needs to its plate and puts it on at four seconds. Seat 1 walks to seat 2's plate, which
/// is one layer from whole, pries from two seconds to five, takes the lettuce and puts it on its own at eight, which
/// leaves its own one from whole. Seat 5 drags the top bun home from seven and finishes its burger at ten.
/// </summary>
public static class DinerFxDrill
{
	public const int Drops = 7;
	public const float Lap = 12f, Every = 1.5f, First = 0.3f;
	static readonly int[] Built = { 2, 3, 4, 1, 0, 4, 2, 3 };
	public static float Into( float now ) => now - Lap * floor( now / Lap );
	/// <summary>Layers on seat k's plate.</summary>
	public static int Height( int k, float now )
	{
		float t = Into( now );
		return Built[k] + (k == 0 && t >= 4f ? 1 : 0) + (k == 1 && t >= 8f ? 1 : 0) - (k == 2 && t >= 5f ? 1 : 0) + (k == 5 && t >= 10f ? 1 : 0);
	}
	/// <summary>The kind of layer seat k drags + 1 (0: none).</summary>
	public static int Holds( int k, float now )
	{
		float t = Into( now );
		return k == 0 && t < 4f ? Diner.Cheese + 1 : k == 1 && t >= 5f && t < 8f ? Diner.Lettuce + 1 : k == 5 && t >= 7f && t < 10f ? Diner.BunTop + 1 : 0;
	}
	/// <summary>The seat whose plate seat k pries (-1: none) and how far that has come.</summary>
	public static Vector2 Pries( int k, float now )
	{
		float t = Into( now );
		return k == 1 && t >= 2f && t < 5f ? new Vector2( 2f, (t - 2f) / Diner.PrySeconds ) : new Vector2( -1f, 0f );
	}
	static Vector2 Beside() => Diner.Plate( 2 ) + normalize( Diner.Plate( 1 ) - Diner.Plate( 2 ) ) * 2.3f;
	/// <summary>Where seat k stands.</summary>
	public static Vector2 Stands( int k, float now )
	{
		float t = Into( now );
		var home = Diner.SpawnAt( k ); var mid = Diner.Plate( k ) * 0.25f; var by = Diner.Plate( k ) * 0.74f;
		if ( k == 0 ) return t < 4f ? mix( mid, by, smoothstep( 0f, 4f, t ) ) : by;
		if ( k == 5 ) return t < 5f ? home : t < 7f ? mix( home, mid, smoothstep( 5f, 7f, t ) ) : mix( mid, by, smoothstep( 7f, 10f, t ) );
		if ( k == 1 ) return t < 2f ? mix( home, Beside(), smoothstep( 0.5f, 2f, t ) ) : t < 5f ? Beside() : mix( Beside(), by, smoothstep( 5f, 8f, t ) );
		return home;
	}
	/// <summary>The way seat k drags what it holds.</summary>
	public static Vector2 Heads( int k ) => k == 1 ? normalize( Diner.Plate( 1 ) * 0.74f - Beside() ) : normalize( Diner.Plate( k ) );
	/// <summary>Seconds into the lap at which layer j is let fall; it lands Diner.FallSeconds later.</summary>
	public static float Falls( int j ) => First + j * Every;
	public static Vector2 Lands( int j )
	{
		uint h = Random.Hash( (uint)j, 97u );
		float turn = 6.2831853f * Random.Float( h );
		return new Vector2( sin( turn ), cos( turn ) ) * (Diner.DropRadius * sqrt( Random.Float( h + 1u ) ));
	}
}

/// <summary>
/// Everything that tells the diner's players what is going on, drawn from the Diner's ledgers and never changing them.
/// Each frame the plates, the layers in the air, the ones dragged, the ones that lie loose and what has happened are
/// copied into this component's own tables (or staged by the Test fields, for pictures).
/// A falling layer wears its shadow on the floor, darker and harder as it nears, a dashed outline of where it will
/// lie and a ring in its colour that closes on it and turns white hot in the last third of a second; a thin dashed
/// line hangs from it. Every plate has a ring in its seat's colour and, round the side that faces the camera, the five
/// layers of its burger from left to right, bottom bun first: a layer that is on is solid in its colour, the one the
/// burger needs next blinks in its colour, the rest are dark. Over every plate stands the ghost of the burger it
/// still lacks: each missing layer where it will sit, in its own shape and colour, see-through, so that a plate shows
/// a whole burger that fills in solid from the bottom; the layer it needs next is the strongest and pulses, the ones
/// over it are faint, and whoever plays sees their own stronger than the others'. While whoever plays drags a layer
/// their plate will not take yet, that layer's ghost blinks red up where it would go over the ghosts still missing
/// under it, under a red cross; let go by the plate, it, the cross and the plate's ring flash the refusal. Before the first layer falls the recipe
/// stands in the middle of the floor: a great burger that builds itself as the storey's name leaves the screen, bottom
/// bun first, a layer at a time, and as play begins comes apart upward in the same order, each layer flashing as it
/// goes. A plate one
/// layer from whole cannot be missed: rings run out from it over the floor, a
/// column of its seat's colour stands over it and an arrow bobs over the burger. A pry is a broad ring round the
/// victim's plate that fills from where the thief stands, round both sides, in the thief's colour, flashing faster as
/// it closes; a dial over the burger, facing the camera, fills with it round the colour of the layer that is going;
/// the thief's own feet stand in a ring that fills too. A dragged layer lies in a ring of its holder's colour, thick
/// on the holder's side, with a line from the holder to it; whoever plays is shown the way to their plate by chevrons
/// when the layer is the one it needs, and every loose layer it needs next lies in a thick beating ring of its colour
/// inside turning dashes under a bobbing arrow. The plate's ring
/// flashes when its top layer is taken.
/// A layer that lands throws a ring, dust and crumbs; one that goes on a plate a star, a ring and crumbs in its
/// colour; one pried off a spiked star in the thief's colour and crumbs; a dragged layer leaves streaks and crumbs
/// behind it; the top bun that makes a burger whole sets off a gold star, three volleys of confetti in the layers'
/// colours, rings over the whole floor, a flash and a column of light. PARTICLES in the effects panel (F1) switches
/// the crumbs, dust, stars, streaks, rings and confetti, PARTY LIGHTS the winner's flash and column; every ring,
/// shadow, ghost, dial, arrow and column of the marks and the recipe always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Diner effects" ), Category( "Party" ), Icon( "lunch_dining" ), Order( 99 )]
public sealed class DinerFx : GpuComponent
{
	public const int Events = Diner.Events, Airs = 8, Lies = 16, Layers = Diner.Layers;
	public const float Tau = 6.2831853f, Pi = 3.1415927f, Wide = Diner.Wide, Edge = Diner.Half + 3f, Room = 18f;
	public const float SeatAt = 2.05f, SliceAt = 2.55f, SliceHalf = 0.24f, Span = 1.745f, PryAt = 3.15f, PryHalf = 0.2f, Hails = 4.7f;
	public const float Great = 1.6f, Hidden = 1.15f, Lays = 0.2f, Parts = 2.8f, Refusal = 0.7f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.12f, 0.06f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.54f, 0.44f );
	static readonly Vector3 Bun = new Vector3( 0.694f, 0.254f, 0.042f );
	static readonly Vector3 Patty = new Vector3( 0.102f, 0.027f, 0.01f );
	static readonly Vector3 Cheese = new Vector3( 1f, 0.565f, 0.01f );
	static readonly Vector3 Lettuce = new Vector3( 0.095f, 0.553f, 0.056f );
	static readonly Vector3 Crown = new Vector3( 0.745f, 0.323f, 0.06f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: DinerFxDrill's made-up round without the rules: plates at every height, layers falling, a layer dragged home and put on, a pry that runs its three seconds and takes a layer, a plate one from whole and a burger finished.</summary>
	[Property] public bool TestRound { get; set; }
	/// <summary>For pictures, with TestRound: the round begins this many seconds into its twelve.</summary>
	[Property] public float TestFrom { get; set; }
	/// <summary>For pictures: the layers and whoever stands in the made-up round are drawn as plain discs and pegs, where the scenery has no models for them.</summary>
	[Property] public bool TestPieces { get; set; }
	/// <summary>For pictures: every plate has this many layers on it (below 0: as the Diner or the made-up round says).</summary>
	[Property] public int TestBuilt { get; set; } = -1;
	/// <summary>For pictures: seat 2 has pried seat 1's plate this far, 0..1 (0: as the Diner says).</summary>
	[Property] public float TestPry { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens at the next seat's plate, each kind in turn (0: as the Diner says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Diner.Landed ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as whoever plays, though a bot plays it (0: the human).</summary>
	[Property] public int TestView { get; set; }
	/// <summary>For pictures, with TestView: whoever plays seems to drag this kind of layer + 1 by its plate (0: as the Diner says).</summary>
	[Property] public int TestHeld { get; set; }
	/// <summary>For pictures: the recipe plays from this many seconds after the Intro began, whatever the round is at: it builds once the storey's name has gone, and after Party.IntroSeconds comes apart (0: as the round says).</summary>
	[Property] public float TestRecipe { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public int Lapped;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Staged;          // seconds into the made-up round
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Plain;            // the layers are drawn as plain discs
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public float Served;          // seconds since the recipe began to build (below 0: it is not shown)
	[Local] public int ViewSeat;
	[Local] public int FallCount;
	[Local] public int LieCount;
	[Local] public int EvNext;
	[Local] public float EvAt;            // Clock of the newest thing that happened
	[Buffer( Party.Max )] public Vector4[] Dish;       // a plate: x, z, the layers on it, 1 = its seat is in the round
	[Buffer( Party.Max )] public Vector4[] DishIs;     // the seat that pries it (-1: none), how far that has come 0..1, Clock a layer last went on, Clock its top was last taken
	[Buffer( Party.Max )] public Vector4[] Mark;       // Clock a layer last went on a seat's plate, Clock its top was last taken, Clock it last would not take a layer let go by it, that layer's kind
	[Buffer( Party.Max )] public Vector4[] Body;       // a seat: x, z, the kind of layer it drags + 1 (0: none), the seat whose plate it pries (-1: none)
	[Buffer( Party.Max )] public Vector4[] Drag;       // the layer it drags: x, z, its underside's height, how fast it moves
	[Buffer( Party.Max )] public Vector4[] DragWay;    // the way it moves (x, z), 1 = it is the layer its holder's plate needs
	[Buffer( Airs )] public Vector4[] Fall;            // a falling layer: x, z, its underside's height, its kind
	[Buffer( Airs )] public Vector4[] FallIs;          // Clock it lands, Clock it was let fall
	[Buffer( Lies )] public Vector4[] Lie;             // a loose layer: x, z, its kind, 1 = whoever plays needs it next
	[Buffer( Events )] public Vector4[] Ev;            // as Diner.Event
	[Buffer( Events )] public Vector4[] EvIs;          // as Diner.EventIs

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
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
	/// <summary>How much of a soft ball a ray passes through (0..1) and where along the ray.</summary>
	static Vector2 Soft( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		var off = hub - rd * along;
		return new Vector2( along > 0f ? max( 1f - dot( off, off ) / (r * r), 0f ) : 0f, along );
	}
	static Vector3 Flung( Vector3 from, Vector3 way, float fast, float drag, float fall, float t )
	{
		float gone = (1f - exp( -drag * t )) / drag;
		return from + way * (fast * gone) - Up * (fall / drag * (t - gone));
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
	/// <summary>How much of a small ball at a place a ray passes through (0..1), if nothing nearer hides it.</summary>
	static float Speck( Vector3 eye, Vector3 rd, Vector3 at, float r, float depth )
	{
		var hub = at - eye;
		float along = dot( hub, rd );
		if ( along < 0f || along > depth + 0.05f ) return 0f;
		return 1f - smoothstep( r * r * 0.35f, r * r, dot( hub, hub ) - along * along );
	}
	/// <summary>A four-pointed star about q (in its own sizes).</summary>
	static float Star( Vector2 q ) => max( Band( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	/// <summary>How far inside an arrow that points down a spot is (below 0: outside); the arrow is 1.6 tall.</summary>
	static float Arrow( Vector2 q )
	{
		float head = min( ((q.y + 0.75f) * 0.94f - abs( q.x )) * 0.73f, 0.05f - q.y ), stem = min( 0.3f - abs( q.x ), min( q.y + 0.1f, 0.85f - q.y ) );
		return max( head, stem );
	}
	/// <summary>A line of the marks: its paint over a dark edge, `off` from its middle.</summary>
	static Vector3 Stroke( Vector3 col, float off, float half, Vector3 paint, float much )
	{
		col = mix( col, Ink, 0.75f * much * (1f - smoothstep( half, half * 1.8f, abs( off ) )) );
		return mix( col, paint, 0.96f * much * (1f - smoothstep( half * 0.55f, half, abs( off ) )) );
	}
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)floor( owner + 0.5f ), 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	/// <summary>A kind of layer's own colour (as the models teammate's: #d98a3a, #5a2e1a, #ffc61a, #57c443, #e09a45), as light.</summary>
	public static Vector3 Tone( int kind ) => kind <= Diner.BunBottom ? Bun : kind == Diner.Patty ? Patty : kind == Diner.Cheese ? Cheese : kind == Diner.Lettuce ? Lettuce : Crown;
	/// <summary>A kind of layer's colour as the marks wear it: lifted, so that the patty's brown shows on a dark floor.</summary>
	static Vector3 Worn( int kind ) => mix( Tone( kind ), Cream, 0.15f ) * 1.2f;
	static int Whole( float v ) => (int)floor( v + 0.5f );

	void Emit( int what, Vector2 at, float seat, float other, float kind )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( seat, -1f, other, kind );
		EvNext = (EvNext + 1) % Events;
		int who = clamp( Whole( seat ), 0, Party.Max - 1 ), whom = clamp( Whole( other ), 0, Party.Max - 1 );
		if ( what == Diner.Placed ) Mark[who] = new Vector4( Now, Mark[who].y, Mark[who].z, Mark[who].w );
		if ( what == Diner.Pried ) Mark[whom] = new Vector4( Mark[whom].x, Now, Mark[whom].z, Mark[whom].w );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var diner = Scene.First<Diner>();
		bool coming = party.IsValid() && party.Floor == Party.Diner - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool here = party.IsValid() && party.Floor == Party.Diner && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		bool on = Active && party.IsValid() && party.Started && diner.IsValid() && diner.Set && (here || coming);
		if ( !on ) { Live = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool staged = TestRound, entered = !Live || diner.Round != Round;
		if ( entered )
		{
			Live = true; Round = diner.Round; Began = Now; Was = Now - dt; EvNext = 0; EvAt = -100f;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
		}
		Staged = Now - Began + TestFrom;
		int lap = staged ? (int)floor( Staged / DinerFxDrill.Lap ) : 0;
		bool reset = entered || lap != Lapped;
		Lapped = lap;
		if ( reset ) for ( int k = 0; k < Party.Max; k++ ) Mark[k] = new Vector4( -100f, -100f, -100f, 0f );
		Ground = Party.Level( Party.Diner );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Plain = TestPieces; Intact = coming || party.Phase != Party.Break;
		int view = clamp( TestView - 1, 0, Party.Max - 1 );
		ViewSeat = (TestView > 0 || party.Bot[0] == 0) && view < party.Players ? view : -1;
		bool begins = party.Floor == Party.Diner && party.Phase == Party.Intro, begun = party.Floor == Party.Diner && party.Phase == Party.Play && party.Since < Parts;
		Served = TestRecipe > 0f ? TestRecipe + Now - Began : begins ? min( party.Since, Party.IntroSeconds ) : begun ? Party.IntroSeconds + party.Since : -1f;
		if ( Served >= Party.IntroSeconds + Parts ) Served = -1f;
		float t = DinerFxDrill.Into( Staged ), w = reset ? -1f : t - (Now - Was);
		bool tells = staged && !reset;

		if ( tells )
		{
			if ( w < 2f && t >= 2f ) Emit( Diner.Prying, Diner.Plate( 2 ), 1f, 2f, Diner.Lettuce );
			if ( w < 4f && t >= 4f ) Emit( Diner.Placed, Diner.Plate( 0 ), 0f, -1f, Diner.Cheese );
			if ( w < 5f && t >= 5f ) Emit( Diner.Pried, Diner.Plate( 2 ), 1f, 2f, Diner.Lettuce );
			if ( w < 7f && t >= 7f ) Emit( Diner.Grabbed, DinerFxDrill.Stands( 5, Staged ) - DinerFxDrill.Heads( 5 ) * Diner.Trails, 5f, -1f, Diner.BunTop );
			if ( w < 8f && t >= 8f ) Emit( Diner.Placed, Diner.Plate( 1 ), 1f, -1f, Diner.Lettuce );
			if ( w < 10f && t >= 10f ) { Emit( Diner.Placed, Diner.Plate( 5 ), 5f, -1f, Diner.BunTop ); Emit( Diner.Finished, Diner.Plate( 5 ), 5f, -1f, Diner.BunTop ); }
		}
		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int seat = TestView > 0 ? view : beat % max( party.Players, 1 ), what = TestEvent > 0 ? TestEvent : 1 + beat % Diner.Finished;
				Emit( what, what == Diner.Landed ? DinerFxDrill.Lands( beat ) : what == Diner.Dropped ? Diner.Plate( seat ) * 0.82f : Diner.Plate( seat ), seat, what == Diner.Pried || what == Diner.Prying ? (seat + 1) % max( party.Players, 1 ) : -1f, what == Diner.Finished ? Diner.BunTop : beat % Layers );
			}
		}
		if ( !staged && TestEvents <= 0f )
			for ( int e = 0; e < Events; e++ ) { Ev[e] = diner.Event[e]; EvIs[e] = diner.EventIs[e]; }
		float newest = -100f;
		for ( int e = 0; e < Events; e++ ) if ( Whole( Ev[e].w ) != 0 && Ev[e].z > 0f ) newest = max( newest, Ev[e].z );
		EvAt = newest;

		for ( int k = 0; k < Party.Max; k++ )
		{
			var plate = Diner.Plate( k );
			int built = staged ? DinerFxDrill.Height( k, Staged ) : diner.Height[k];
			if ( TestBuilt >= 0 ) built = TestBuilt;
			built = clamp( built, 0, Layers );
			bool there = k < party.Players && party.State[k] != Party.Absent;
			float pryer = -1f, come = 0f;
			for ( int j = 0; j < Party.Max; j++ )
			{
				var pry = staged ? DinerFxDrill.Pries( j, Staged ) : new Vector2( diner.Pry[j].x - 1f, diner.Pry[j].y );
				if ( Whole( pry.x ) == k && j < party.Players && pry.y >= come ) { pryer = j; come = pry.y; }
			}
			if ( TestPry > 0f && k == 0 ) { pryer = 1f; come = TestPry; }
			if ( !staged && TestEvents <= 0f ) Mark[k] = new Vector4( diner.Pry[k].z > 0f ? diner.Pry[k].z : -100f, diner.Pry[k].w > 0f ? diner.Pry[k].w : -100f, -100f, 0f );
			Dish[k] = new Vector4( plate.x, plate.y, built, there ? 1f : 0f );
			DishIs[k] = new Vector4( pryer, clamp( come, 0f, 1f ), Mark[k].x, Mark[k].y );

			var at = staged ? DinerFxDrill.Stands( k, Staged ) : new Vector2( party.At[k].x, party.At[k].z );
			int held = staged ? DinerFxDrill.Holds( k, Staged ) : diner.Holds[k] != 0 ? Diner.KindOf( diner.Holds[k] - 1 ) + 1 : 0;
			bool posed = TestHeld > 0 && TestView > 0 && k == view;
			if ( posed ) { held = TestHeld; at = plate * 0.72f; }
			float pries = staged ? DinerFxDrill.Pries( k, Staged ).x : diner.Pry[k].x - 1f;
			if ( TestPry > 0f ) pries = k == 1 ? 0f : -1f;
			if ( TestPry > 0f && k == 1 && !staged ) at = Diner.Plate( 0 ) + normalize( Diner.Plate( 1 ) - Diner.Plate( 0 ) ) * 2.3f;
			Body[k] = new Vector4( at.x, at.y, there ? held : 0f, there ? pries : -1f );
			var lies = at; var go = Vector2.Zero;
			float high = 0.35f;
			if ( posed ) lies = plate * 0.6f;
			else if ( held != 0 && staged )
			{
				lies = at - DinerFxDrill.Heads( k ) * Diner.Trails;
				go = (at - DinerFxDrill.Stands( k, Staged - 0.1f )) / 0.1f;
			}
			if ( held != 0 && !staged && !posed )
			{
				var piece = diner.Piece[clamp( diner.Holds[k] - 1, 0, Diner.Pieces - 1 )];
				lies = new Vector2( piece.x, piece.y ); high = piece.z;
				go = new Vector2( party.Go[k].x, party.Go[k].z );
			}
			float fast = length( go );
			Drag[k] = new Vector4( lies.x, lies.y, high, fast );
			DragWay[k] = new Vector4( fast > 0.05f ? go.x / fast : 0f, fast > 0.05f ? go.y / fast : 0f, held - 1 == built ? 1f : 0f, 0f );
		}
		for ( int e = 0; e < Events; e++ )
		{
			int seat = Whole( EvIs[e].x ), kind = Whole( EvIs[e].w );
			float age = Now - Ev[e].z;
			if ( Whole( Ev[e].w ) != Diner.Dropped || age < 0f || age > Refusal || seat < 0 || seat >= Party.Max || kind == Whole( Dish[seat].z ) ) continue;
			if ( length( new Vector2( Ev[e].x - Dish[seat].x, Ev[e].y - Dish[seat].y ) ) < Diner.PlateRadius + Wide + 0.8f ) Mark[seat] = new Vector4( Mark[seat].x, Mark[seat].y, Ev[e].z, kind );
		}

		int need = ViewSeat >= 0 && Body[view].z < 0.5f ? Whole( Dish[view].z ) : -1;
		FallCount = 0; LieCount = 0;
		if ( staged )
			for ( int j = 0; j < DinerFxDrill.Drops; j++ )
			{
				float falls = DinerFxDrill.Falls( j ), lands = falls + Diner.FallSeconds;
				var spot = DinerFxDrill.Lands( j );
				int kind = j % Layers;
				if ( tells && w < lands && t >= lands ) Emit( Diner.Landed, spot, -1f, -1f, kind );
				if ( t >= falls && t < lands && FallCount < Airs )
				{
					float u = (t - falls) / Diner.FallSeconds;
					Fall[FallCount] = new Vector4( spot.x, spot.y, Diner.FallFrom * (1f - u * u), kind );
					FallIs[FallCount] = new Vector4( Now + lands - t, Now + falls - t, 0f, 0f );
					FallCount++;
				}
				if ( t >= lands && LieCount < Lies ) { Lie[LieCount] = new Vector4( spot.x, spot.y, kind, kind == need ? 1f : 0f ); LieCount++; }
			}
		if ( !staged )
			for ( int i = 0; i < Diner.Pieces; i++ )
			{
				var piece = diner.Piece[i];
				int state = Whole( piece.w ), kind = Diner.KindOf( i );
				if ( state == Diner.Falling && FallCount < Airs )
				{
					Fall[FallCount] = new Vector4( piece.x, piece.y, piece.z, kind );
					FallIs[FallCount] = new Vector4( diner.PieceIs[i].z, diner.PieceIs[i].y, 0f, 0f );
					FallCount++;
				}
				if ( state == Diner.Loose && (kind == need || Plain) && LieCount < Lies ) { Lie[LieCount] = new Vector4( piece.x, piece.y, kind, kind == need ? 1f : 0f ); LieCount++; }
			}
		Was = Now;
	}

	/// <summary>For pictures: where a ray first meets a plain disc that stands on `foot`, and how brightly that face is lit.</summary>
	static bool Puck( Vector3 eye, Vector3 rd, Vector3 foot, float r, float tall, float reach, out float t, out float lit )
	{
		t = 0f; lit = 1f;
		var oc = eye - foot;
		if ( rd.y < -1e-4f )
		{
			float cap = (tall - oc.y) / rd.y;
			var p = new Vector2( oc.x + rd.x * cap, oc.z + rd.z * cap );
			if ( cap > 0f && cap < reach && dot( p, p ) < r * r ) { t = cap; lit = 1f - 0.25f * smoothstep( r * 0.8f, r, length( p ) ); return true; }
		}
		float a = rd.x * rd.x + rd.z * rd.z, b = oc.x * rd.x + oc.z * rd.z, c = oc.x * oc.x + oc.z * oc.z - r * r, root = b * b - a * c;
		if ( a < 1e-6f || root < 0f ) return false;
		float wall = (-b - sqrt( root )) / a, y = oc.y + rd.y * wall;
		if ( wall <= 0f || wall >= reach || y < 0f || y > tall ) return false;
		t = wall; lit = 0.6f;
		return true;
	}

	/// <summary>Where a ray first meets a layer of the burger that stands on `foot`, `big` times its size: the buns' and the patty's discs, the cheese's square, the lettuce's frill, the top bun's dome; how brightly that face is lit, and how near its outline the spot is (0..1).</summary>
	static bool Shape( Vector3 eye, Vector3 rd, Vector3 foot, int kind, float big, float reach, out float t, out float lit, out float brim )
	{
		t = 0f; lit = 1f; brim = 0f;
		var oc = (eye - foot) / big;
		float tall = Diner.Tall[kind], r = kind == Diner.Patty ? 1.5f : 1.42f, most = reach / big;
		if ( kind == Diner.BunTop )
		{
			float squash = r / tall;
			var o = new Vector3( oc.x, oc.y * squash, oc.z ); var d = new Vector3( rd.x, rd.y * squash, rd.z );
			float qa = dot( d, d ), qb = dot( o, d ), root = qb * qb - qa * (dot( o, o ) - r * r);
			if ( root < 0f ) return false;
			float s = (-qb - sqrt( root )) / qa;
			var p = o + d * s;
			if ( s <= 0f || s >= most || p.y < 0f ) return false;
			var n = new Vector3( p.x, p.y * squash, p.z ).Normal;
			var cell = new Vector2( p.x, p.z ) * 2.3f;
			bool seed = p.y > 0.55f * r && Hash( floor( cell ) ) > 0.55f && length( fract( cell ) - 0.5f ) < 0.17f;
			t = s * big; lit = seed ? 1.7f : 0.62f + 0.38f * n.y;
			brim = max( 1f - smoothstep( 0f, 0.4f, abs( dot( n, rd ) ) ), 1f - smoothstep( 0f, 0.14f, p.y / r ) );
			return true;
		}
		if ( kind == Diner.Cheese )
		{
			float half = 1.3f;
			var o = oc; var d = rd;
			var inv = new Vector3( 1f / (abs( d.x ) < 1e-5f ? 1e-5f : d.x), 1f / (abs( d.y ) < 1e-5f ? 1e-5f : d.y), 1f / (abs( d.z ) < 1e-5f ? 1e-5f : d.z) );
			var a = (new Vector3( -half, 0f, -half ) - o) * inv; var b = (new Vector3( half, tall, half ) - o) * inv;
			var lo = min( a, b ); var hi = max( a, b );
			float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
			if ( leave <= enter || enter <= 0f || enter >= most ) return false;
			var p = o + d * enter;
			bool over = enter == lo.y;
			t = enter * big; lit = over ? 1f : 0.62f;
			brim = over ? 1f - smoothstep( 0.03f, 0.16f, half - max( abs( p.x ), abs( p.z ) ) ) : 1f;
			return true;
		}
		if ( rd.y < -1e-4f )
		{
			float cap = (tall - oc.y) / rd.y;
			var p = new Vector2( oc.x + rd.x * cap, oc.z + rd.z * cap );
			float far = length( p ), wide = kind == Diner.Lettuce ? 1.52f + 0.1f * sin( 9f * atan( p.x, p.y ) ) : r;
			if ( cap > 0f && cap < most && far < wide ) { t = cap * big; lit = 1f - 0.2f * smoothstep( wide * 0.8f, wide, far ); brim = smoothstep( wide - 0.17f, wide - 0.04f, far ); return true; }
		}
		float ca = rd.x * rd.x + rd.z * rd.z, cb = oc.x * rd.x + oc.z * rd.z, disc = cb * cb - ca * (oc.x * oc.x + oc.z * oc.z - r * r);
		if ( ca < 1e-6f || disc < 0f ) return false;
		float wall = (-cb - sqrt( disc )) / ca, y = oc.y + rd.y * wall;
		if ( wall <= 0f || wall >= most || y < 0f || y > tall ) return false;
		t = wall * big; lit = 0.6f; brim = 1f;
		return true;
	}

	/// <summary>The recipe in the middle of the floor: a great burger that builds itself bottom bun first from Hidden seconds into the Intro (the storey's name covers it until then), a layer every Lays seconds, and after Party.IntroSeconds comes apart upward in the same order, each layer flashing as it goes; the colour, and how far along the ray it lies.</summary>
	Vector4 Recipe( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var axis = Near( eye, rd, new Vector3( 0f, Ground, 0f ), new Vector3( 0f, Ground + 16f, 0f ) );
		if ( axis.x > Great * 1.75f ) return new Vector4( col, depth );
		float parted = Served - Party.IntroSeconds, gap = 0.9f * Ease( parted / 0.45f ), nearest = depth, shown = 0f;
		var paint = col;
		for ( int c = 0; c < Layers; c++ )
		{
			float come = (Served - Hidden - Lays * c) / 0.25f, gone = (parted - 0.7f - 0.4f * c) / 0.45f;
			if ( come < 0f || gone >= 1f ) continue;
			float lift = 3.5f * (1f - Ease( come )) + c * gap + (gone > 0f ? 8f * gone * gone : 0f), met, shade, brim;
			if ( !Shape( eye, rd, new Vector3( 0f, Ground + 0.05f + Great * Diner.Stood( c ) + lift, 0f ), c, Great, nearest, out met, out shade, out brim ) ) continue;
			float flash = max( 1f - smoothstep( 0f, 1.2f, abs( come - 1f ) ), parted > 0f ? 1f - smoothstep( 0f, 0.3f, abs( gone + 0.25f ) ) : 0f );
			nearest = met; shown = 1f - max( gone, 0f );
			paint = mix( Tone( c ) * shade * (1f - 0.35f * brim * step( 0.9f, shade )), White, 0.55f * flash );
		}
		return new Vector4( mix( col, paint, shown ), shown > 0.5f ? nearest : depth );
	}

	/// <summary>For pictures: the layers in their plain shapes and colours and whoever stands in the made-up round as a peg in its seat's colour; the colour, and how far along the ray it lies.</summary>
	Vector4 Staging( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		float t, lit, brim;
		for ( int i = 0; i < Loop.Rolled( Airs ); i++ )
		{
			if ( i >= FallCount ) continue;
			int kind = Whole( Fall[i].w );
			if ( Shape( eye, rd, new Vector3( Fall[i].x, Ground + Fall[i].z, Fall[i].y ), kind, 1f, depth, out t, out lit, out brim ) ) { depth = t; col = Tone( kind ) * lit; }
		}
		for ( int i = 0; i < Loop.Rolled( Lies ); i++ )
		{
			if ( i >= LieCount ) continue;
			int kind = Whole( Lie[i].z );
			if ( Shape( eye, rd, new Vector3( Lie[i].x, Ground, Lie[i].y ), kind, 1f, depth, out t, out lit, out brim ) ) { depth = t; col = Tone( kind ) * lit; }
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Dish[k].w < 0.5f ) continue;
			int built = Whole( Dish[k].z ), held = Whole( Body[k].z ) - 1;
			for ( int c = 0; c < Layers; c++ )
			{
				if ( c >= built ) continue;
				if ( Shape( eye, rd, new Vector3( Dish[k].x, Ground + DinerPiece.PlateTop + Diner.Stood( c ), Dish[k].y ), c, 1f, depth, out t, out lit, out brim ) ) { depth = t; col = Tone( c ) * lit; }
			}
			if ( held >= 0 && Shape( eye, rd, new Vector3( Drag[k].x, Ground + Drag[k].z, Drag[k].y ), held, 1f, depth, out t, out lit, out brim ) ) { depth = t; col = Tone( held ) * lit; }
			if ( TestRound && Puck( eye, rd, new Vector3( Body[k].x, Ground, Body[k].y ), 0.4f, 1.7f, depth, out t, out lit ) ) { depth = t; col = Seat( party, k ) * lit; }
		}
		return new Vector4( col, depth );
	}

	/// <summary>A plate's marks on the floor: its seat's ring, the five layers round the side that faces the camera, the rings that run out from one a layer from whole, and the pry's ring.</summary>
	Vector3 Plated( Vector3 col, Vector2 xz, Vector2 eyeAt, int k, Vector3 tint, Vector3 thief )
	{
		var plate = new Vector2( Dish[k].x, Dish[k].y );
		var d = xz - plate;
		float far = length( d );
		int built = Whole( Dish[k].z );
		bool last = built == Layers - 1, own = k == ViewSeat, pried = DishIs[k].x > -0.5f;
		if ( far > (last ? Hails : PryAt + 0.5f) ) return col;
		float placed = Now - DishIs[k].z, robbed = Now - DishIs[k].w, beat = 0.5f + 0.5f * sin( Now * 9f );
		col = mix( col, tint, (last ? 0.2f + 0.2f * beat : 0.14f) * (1f - smoothstep( Diner.PlateRadius - 0.06f, Diner.PlateRadius, far )) );
		var paint = tint * (own ? 1.3f : 1.05f);
		if ( last ) paint = mix( paint, White, 0.7f * beat );
		if ( robbed >= 0f && robbed < 0.7f ) paint = mix( White, Warn * 1.3f, step( 0.5f, fract( robbed * 11f ) ) );
		float refused = Now - Mark[k].z;
		if ( refused >= 0f && refused < Refusal ) paint = mix( Warn * 1.3f, Ink, step( 0.5f, fract( refused * 9f ) ) );
		col = Stroke( col, far - SeatAt, last || (refused >= 0f && refused < Refusal) ? 0.13f : own ? 0.1f : 0.075f, paint, 1f );
		if ( own ) col = mix( col, Cream, 0.92f * Band( far - SeatAt + 0.24f, 0.04f ) * step( 0.6f, fract( atan( d.x, d.y ) / Tau * 8f + Now * 0.2f ) ) );

		float inset = SliceHalf - abs( far - SliceAt );
		if ( inset > -0.08f )
		{
			var front = normalize( eyeAt - plate );
			float turn = atan( d.x * front.y - d.y * front.x, dot( d, front ) ), along = (turn + Span) / (2f * Span) * Layers;
			if ( along > -0.05f && along < Layers + 0.05f )
			{
				int slice = clamp( (int)floor( along ), 0, Layers - 1 );
				float part = along - slice, e = min( inset, min( part, 1f - part ) * (2f * Span / Layers) * far - 0.07f );
				var tone = Tone( slice );
				bool laid = slice < built, next = slice == built;
				var fill = laid ? tone : next ? mix( Ink, tone, 0.1f + 0.9f * step( 0.5f, fract( Now * 2.5f ) ) ) : mix( Ink, tone, 0.03f );
				if ( laid && slice == built - 1 && placed >= 0f && placed < 0.5f ) fill = mix( White, tone, placed / 0.5f );
				if ( laid && slice == built - 1 && pried ) fill = mix( tone, thief * 1.3f, step( 0.5f, fract( Now * 5f ) ) );
				if ( next && robbed >= 0f && robbed < 0.7f ) fill = mix( Warn, Ink, robbed / 0.7f );
				if ( laid && slice == Diner.BunTop )
				{
					var seed = new Vector2( part * 6f, (far - SliceAt) / SliceHalf * 1.5f );
					fill = mix( fill, Cream, 1f - smoothstep( 0.12f, 0.2f, length( fract( seed ) - 0.5f ) ) );
				}
				col = mix( col, Ink, 0.85f * smoothstep( -0.07f, -0.03f, e ) );
				col = mix( col, fill, smoothstep( 0f, 0.03f, e ) );
				col = mix( col, next ? Cream : laid ? mix( tone, Cream, 0.5f ) : mix( tone, Cream, 0.2f ) * 0.3f, (next ? 0.95f : 0.7f) * smoothstep( 0f, 0.02f, e ) * (1f - smoothstep( 0.035f, 0.055f, e )) );
			}
		}

		if ( last )
		{
			float wave = fract( far / 1.2f - Now * 1.3f ) - 0.15f;
			float shown = smoothstep( SliceAt + SliceHalf + 0.1f, SliceAt + SliceHalf + 0.35f, far ) * (1f - smoothstep( Hails - 1.2f, Hails, far ));
			col = mix( col, Ink, 0.5f * shown * (1f - smoothstep( 0.13f, 0.2f, abs( wave ) )) );
			col = mix( col, tint * 1.3f, 0.92f * shown * (1f - smoothstep( 0.08f, 0.13f, abs( wave ) )) );
		}
		if ( !pried || abs( far - PryAt ) > PryHalf + 0.12f ) return col;
		float come = DishIs[k].y, edge = PryHalf - abs( far - PryAt );
		int who = clamp( Whole( DishIs[k].x ), 0, Party.Max - 1 );
		var from = new Vector2( Body[who].x, Body[who].y ) - plate;
		float round = abs( atan( from.x * d.y - from.y * d.x, dot( from, d ) ) ) / Pi;
		float flash = step( 0.5f, fract( Now * (4f + 6f * come) ) );
		var ring = round < come ? mix( thief * 1.35f, White, 0.35f * flash ) : thief * 0.12f;
		if ( round < come && round > come - 0.03f ) ring = White;
		col = mix( col, Ink, 0.9f * smoothstep( -0.08f, -0.03f, edge ) );
		return mix( col, ring, smoothstep( 0f, 0.03f, edge ) );
	}

	/// <summary>Everything the floor wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, Vector2 eyeAt )
	{
		var party = Scene.First<Party>();
		for ( int i = 0; i < Loop.Rolled( Airs ); i++ )
		{
			if ( i >= FallCount ) continue;
			var d = xz - new Vector2( Fall[i].x, Fall[i].y );
			float far = length( d ), high = clamp( Fall[i].z / Diner.FallFrom, 0f, 1f ), left = FallIs[i].x - Now;
			if ( far > Wide * 2.8f ) continue;
			bool hot = left < 0.3f;
			var tone = Worn( Whole( Fall[i].w ) );
			col = mix( col, Ink, (0.4f + 0.5f * (1f - high)) * (1f - smoothstep( Wide * (0.5f + 0.45f * (1f - high)), Wide, far )) );
			col = Stroke( col, far - Wide, 0.05f, mix( tone, Cream, 0.5f ), step( 0.4f, fract( atan( d.x, d.y ) / Tau * 14f + Now * 0.5f ) ) );
			col = Stroke( col, far - Wide * (1f + 1.6f * high), hot ? 0.13f : 0.09f, hot ? White : tone * 1.25f, 1f );
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Dish[k].w < 0.5f ) continue;
			var tint = Seat( party, k );
			col = Plated( col, xz, eyeAt, k, tint, Seat( party, DishIs[k].x ) );
			var feet = new Vector2( Body[k].x, Body[k].y );
			int pries = Whole( Body[k].w );
			if ( pries >= 0 && pries < Party.Max && length( xz - feet ) < 1.3f )
			{
				var d = xz - feet;
				float come = DishIs[pries].y, round = fract( atan( d.x, d.y ) / Tau + 1f );
				col = Stroke( col, length( d ) - 0.95f, 0.11f, round < come ? mix( tint * 1.35f, White, 0.35f * step( 0.5f, fract( Now * (4f + 6f * come) ) ) ) : tint * 0.12f, 1f );
			}
			int held = Whole( Body[k].z ) - 1;
			if ( held < 0 ) continue;
			var piece = new Vector2( Drag[k].x, Drag[k].y );
			var q = xz - piece;
			float span = length( q ), fast = Drag[k].w;
			var way = new Vector2( DragWay[k].x, DragWay[k].y );
			if ( span < Wide + 0.6f )
			{
				float toward = dot( q, feet - piece ) / max( span * length( feet - piece ), 1e-3f );
				col = Stroke( col, span - Wide - 0.22f, 0.07f + 0.07f * smoothstep( 0.6f, 0.9f, toward ), tint * (k == ViewSeat ? 1.3f : 1.1f), 1f );
			}
			if ( Sparkle && fast > 0.3f && span < Wide + 3.6f )
			{
				float back = -dot( q, way ), across = q.x * way.y - q.y * way.x, reach = Wide + 0.7f * min( fast, 4f );
				float fade = (1f - smoothstep( Wide * 0.9f, reach, back )) * step( 0f, back ) * (1f - smoothstep( Wide * 0.55f, Wide * 0.95f, abs( across ) )) * smoothstep( Wide + 0.3f, Wide + 0.5f, span );
				float streak = Band( fract( across * 3f ) - 0.5f, 0.16f ) * (0.35f + 0.65f * Hash( new Vector2( floor( across * 3f ), held ) ));
				float crumb = step( 0.8f, Hash( floor( xz * 3.5f ) ) ) * (1f - smoothstep( 0.12f, 0.22f, length( fract( xz * 3.5f ) - 0.5f ) ));
				col = mix( col, Worn( held ), fade * max( 0.5f * streak, 0.9f * crumb ) );
			}
			if ( k != ViewSeat || DragWay[k].z < 0.5f ) continue;
			var home = new Vector2( Dish[k].x, Dish[k].y ) - piece;
			float trip = length( home );
			var aim = home / max( trip, 1e-3f );
			float on = dot( q, aim ), off = abs( q.x * aim.y - q.y * aim.x );
			if ( on < Wide + 0.6f || on > trip - SliceAt - 0.5f || off > 0.5f ) continue;
			col = mix( col, mix( tint * 1.3f, Cream, 0.4f ), 0.9f * step( fract( (on + off) / 1.1f - Now * 1.6f ), 0.32f ) * (1f - smoothstep( 0.38f, 0.5f, off )) );
		}
		if ( ViewSeat >= 0 )
			for ( int i = 0; i < Loop.Rolled( Lies ); i++ )
			{
				if ( i >= LieCount || Lie[i].w < 0.5f ) continue;
				var d = xz - new Vector2( Lie[i].x, Lie[i].y );
				float far = length( d );
				if ( far > Wide + 1.1f ) continue;
				var mine = Seat( party, ViewSeat );
				col = Stroke( col, far - Wide - 0.3f, 0.13f, mix( mine * 1.35f, White, 0.5f + 0.5f * sin( Now * 6f ) ), 1f );
				col = Stroke( col, far - Wide - 0.72f, 0.07f, mix( mine * 1.3f, Cream, 0.3f ), step( 0.45f, fract( atan( d.x, d.y ) / Tau * 12f + Now * 0.35f ) ) );
			}
		if ( Served >= 0f )
		{
			float out2 = length( xz ), there = 1f - smoothstep( Parts - 0.5f, Parts, Served - Party.IntroSeconds );
			col = mix( col, Ink, 0.3f * there * (1f - smoothstep( Great * 1.2f, Great * 1.6f, out2 )) );
			if ( out2 < Great * 1.5f + 1f ) col = Stroke( col, out2 - Great * 1.5f - 0.5f, 0.08f, Cream, there * step( 0.45f, fract( atan( xz.x, xz.y ) / Tau * 20f + Now * 0.2f ) ) );
		}
		if ( !Sparkle || Now - EvAt > 1.6f ) return col;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			int what = Whole( Ev[e].w );
			float age = Now - Ev[e].z, far = length( xz - new Vector2( Ev[e].x, Ev[e].y ) );
			if ( what == 0 || what == Diner.Prying || age < 0f || age > 1.5f ) continue;
			var tone = Worn( clamp( Whole( EvIs[e].w ), 0, Layers - 1 ) );
			var tint = Seat( party, EvIs[e].x );
			if ( what == Diner.Finished )
			{
				for ( int n = 0; n < 3; n++ ) col = mix( col, mix( tint * 1.3f, Gold, 0.5f * n ), 0.9f * Band( far - 13f * Ease( (age - 0.2f * n) / 1.2f ), 0.3f ) * step( 0.2f * n, age ) * (1f - age / 1.5f) );
				continue;
			}
			float life = what == Diner.Pried ? 0.6f : what == Diner.Grabbed ? 0.3f : 0.45f;
			if ( age > life ) continue;
			float u = Ease( age / life ), r = what == Diner.Grabbed ? Wide + 0.22f + 1.2f * (1f - u) : what == Diner.Pried ? 1f + 3.4f * u : what == Diner.Placed ? Wide + 2f * u : Wide + (what == Diner.Dropped ? 0.9f : 1.7f) * u;
			var paint = what == Diner.Grabbed || what == Diner.Pried ? tint * 1.3f : what == Diner.Dropped ? Dusty : mix( tone, Cream, 0.5f );
			col = mix( col, paint, 0.85f * Band( far - r, 0.09f ) * (1f - age / life) );
		}
		return col;
	}

	/// <summary>What stands in the air: the line a falling layer hangs on, the arrow over a loose layer whoever plays needs, the ghost of the burger a plate still lacks, the column and the arrow over a plate one layer from whole, the pry's dial, and the line from a holder to its layer.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var party = Scene.First<Party>();
		for ( int i = 0; i < Loop.Rolled( Airs ); i++ )
		{
			if ( i >= FallCount ) continue;
			var foot = new Vector3( Fall[i].x, Ground, Fall[i].y );
			var cord = Near( eye, rd, foot, foot + Up * max( Fall[i].z, 0.05f ) );
			float thin = 0.03f + 1.2f * pixel * cord.y;
			if ( cord.y > depth || cord.x > thin ) continue;
			col = mix( col, Worn( Whole( Fall[i].w ) ), 0.85f * (1f - smoothstep( thin * 0.5f, thin, cord.x )) * step( 0.5f, fract( cord.z * Fall[i].z * 1.2f - Now * 2f ) ) );
		}
		if ( ViewSeat >= 0 )
			for ( int i = 0; i < Loop.Rolled( Lies ); i++ )
			{
				if ( i >= LieCount || Lie[i].w < 0.5f ) continue;
				var hung = new Vector3( Lie[i].x, Ground + Diner.Tall[Whole( Lie[i].z )] + 1.7f + 0.2f * sin( Now * 5f ), Lie[i].y );
				if ( dot( hung - eye, rd ) > depth + 1f ) continue;
				float inside = Arrow( Facing( eye, rd, hung ) / 0.8f );
				if ( inside < -0.12f ) continue;
				col = mix( col, Ink, 0.9f * smoothstep( -0.1f, -0.05f, inside ) );
				col = mix( col, Cream, smoothstep( 0f, 0.03f, inside ) );
				col = mix( col, Seat( party, ViewSeat ) * 1.3f, smoothstep( 0.07f, 0.1f, inside ) );
			}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Dish[k].w < 0.5f ) continue;
			var tint = Seat( party, k );
			int held = Whole( Body[k].z ) - 1;
			if ( held >= 0 )
			{
				var cord = Near( eye, rd, new Vector3( Body[k].x, Ground + 1.1f, Body[k].y ), new Vector3( Drag[k].x, Ground + Drag[k].z + Diner.Tall[held] + 0.08f, Drag[k].y ) );
				if ( cord.y < depth + 0.05f && cord.x < 0.12f ) col = Stroke( col, cord.x, 0.05f, tint * 1.2f, 1f );
			}
			var plate = new Vector3( Dish[k].x, Ground, Dish[k].y );
			if ( Near( eye, rd, plate, plate + Up * 13f ).x > 3.2f ) continue;
			int built = Whole( Dish[k].z );
			bool last = built == Layers - 1, own = k == ViewSeat, pried = DishIs[k].x > -0.5f;
			float top = Ground + Diner.Stood( built ), beat = 0.5f + 0.5f * sin( Now * 9f );
			int carried = own ? held : -1, spurned = Whole( Mark[k].w );
			float refused = Now - Mark[k].z, pulse = 0.5f + 0.5f * sin( Now * 6f );
			for ( int c = 0; c < Layers; c++ )
			{
				float met, shade, brim;
				if ( c < built || !Shape( eye, rd, new Vector3( plate.x, Ground + DinerPiece.PlateTop + Diner.Stood( c ), plate.z ), c, 1f, depth, out met, out shade, out brim ) ) continue;
				bool next = c == built, wrong = c == carried && !next, no = refused >= 0f && refused < Refusal && c == spurned;
				float much = next ? (own ? 0.62f : 0.46f) + 0.2f * pulse : own ? 0.36f : 0.24f;
				var ghost = mix( Tone( c ), Worn( c ), 0.5f ) * shade;
				if ( next && carried == c ) { much = 0.75f + 0.2f * pulse; ghost = mix( ghost, White, 0.3f * pulse ); }
				if ( wrong ) { much = 0.6f; ghost = mix( ghost, Warn, 0.6f * step( 0.5f, fract( Now * 3f ) ) ); }
				if ( no ) { much = 0.8f; ghost = mix( Warn * 1.2f, White, step( 0.5f, fract( refused * 9f ) ) ); }
				col = mix( col, ghost, min( much + (next || wrong || no ? 0.3f : 0.22f) * brim, 0.95f ) );
			}
			if ( last )
			{
				var beam = Near( eye, rd, plate + Up * (top - Ground), plate + Up * 12f );
				if ( beam.x < 1.2f && beam.y < depth ) col = mix( col, tint * 1.25f, 0.5f * (0.55f + 0.45f * beat) * (1f - beam.x * beam.x / 1.44f) * (1f - 0.85f * beam.z) );
			}
			var over = new Vector3( plate.x, top + 2.7f, plate.z );
			if ( dot( over - eye, rd ) > depth + 1f ) continue;
			var q = Facing( eye, rd, over );
			bool spurns = refused >= 0f && refused < Refusal, barred = !pried && ((carried >= 0 && carried != built) || spurns);
			if ( barred )
			{
				float cross = min( 0.17f - min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f, 0.85f - length( q ) );
				col = mix( col, Ink, 0.9f * smoothstep( -0.09f, -0.04f, cross ) );
				col = mix( col, mix( Warn * 1.3f, White, spurns ? 0.6f * step( 0.5f, fract( refused * 9f ) ) : 0f ), smoothstep( 0f, 0.03f, cross ) );
			}
			if ( last && !pried && !barred )
			{
				float e = Arrow( new Vector2( q.x, q.y - 0.22f * sin( Now * 5f ) ) );
				col = mix( col, Ink, 0.9f * smoothstep( -0.1f, -0.05f, e ) );
				col = mix( col, Cream, smoothstep( 0f, 0.03f, e ) );
				col = mix( col, tint * (1.3f - 0.5f * step( 0.5f, fract( Now * 3f ) )), smoothstep( 0.07f, 0.1f, e ) );
			}
			if ( !pried ) continue;
			float r = length( q ) / 1.2f, come = DishIs[k].y, flash = step( 0.5f, fract( Now * (4f + 6f * come) ) );
			if ( r > 1.2f ) continue;
			var thief = Seat( party, DishIs[k].x );
			float rim = 0.2f - abs( r - 0.84f ), core = 0.52f - r;
			bool full = fract( atan( q.x, q.y ) / Tau + 1f ) < come;
			col = mix( col, Ink, 0.92f * smoothstep( -0.09f, -0.04f, max( rim, core ) ) );
			col = mix( col, full ? mix( thief * 1.35f, White, 0.35f * flash ) : thief * 0.12f, smoothstep( 0f, 0.03f, rim ) );
			col = mix( col, mix( Tone( max( built - 1, 0 ) ), White, 0.35f * flash ), smoothstep( 0f, 0.03f, core ) );
		}
		return col;
	}

	/// <summary>What bursts where something has just happened: crumbs and dust where a layer lands, a star and crumbs where one goes on a plate, a spiked star in the thief's colour where one is pried off, and the winner's confetti, flash and column of light.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = Whole( ev.w ), kind = clamp( Whole( EvIs[e].w ), 0, Layers - 1 );
			float age = Now - ev.z;
			bool won = what == Diner.Finished, low = what == Diner.Landed || what == Diner.Dropped;
			if ( what == 0 || what == Diner.Prying || what == Diner.Grabbed || age < 0f || age > (won ? 2.6f : 0.8f) ) continue;
			var from = new Vector3( ev.x, Ground + (low ? 0.2f : Diner.Stood( kind ) + 0.2f), ev.y );
			var hub = from + Up * 1.5f - eye;
			float pass = dot( hub, rd ), room = won ? 12f : 4.5f;
			if ( pass < 0f || dot( hub, hub ) - pass * pass > room * room ) continue;
			var tone = Worn( kind );
			var tint = Seat( party, EvIs[e].x );
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 64u;
			if ( won )
			{
				if ( Glowing )
				{
					var flash = Soft( eye, rd, from + Up, 1f + 4f * Ease( age / 0.15f ) );
					if ( flash.y < depth + 1f ) col = mix( col, mix( tint, White, 0.6f ), clamp( 1.2f * flash.x * flash.x * exp( -age * 5f ), 0f, 0.9f ) );
					var beam = Near( eye, rd, from, from + Up * 14f );
					if ( beam.x < 1.6f && beam.y < depth ) col = mix( col, mix( tint, Gold, 0.4f ) * 1.4f, 0.75f * (1f - beam.x * beam.x / 2.56f) * (1f - 0.6f * beam.z) * exp( -age * 1.2f ) );
				}
				if ( !Sparkle ) continue;
				if ( age < 0.6f && dot( from - eye, rd ) < depth + 2f )
				{
					var q = Facing( eye, rd, from + Up * 1.2f ) / (4.5f * (0.3f + 0.7f * Ease( age / 0.15f )));
					col = mix( col, mix( Gold * 1.3f, White, 0.4f ), clamp( 1.4f * max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) ), 0f, 1f ) * (1f - age / 0.6f) );
				}
				for ( int j = 0; j < Loop.Rolled( 54 ); j++ )
				{
					float a = age - 0.35f * (j % 3), luck = Random.Float( Random.Hash( id + (uint)j, 5u ) ), turn = Tau * Random.Float( Random.Hash( id + (uint)j, 9u ) ), spread = 0.2f + 0.6f * luck;
					if ( a < 0f ) continue;
					var at = Flung( from + Up * 0.8f, new Vector3( sin( turn ) * spread, 1f, cos( turn ) * spread ).Normal, 9f + 6f * Random.Float( Random.Hash( id + (uint)j, 13u ) ), 1.6f, 9f, a );
					if ( at.y < Ground ) continue;
					col = mix( col, j % 6 == 5 ? tint * 1.3f : Worn( j % Layers ), Speck( eye, rd, at, 0.32f * (0.55f + 0.45f * abs( sin( a * 13f + j ) )), depth ) );
				}
				continue;
			}
			if ( !Sparkle ) continue;
			if ( !low && age < 0.35f && dot( from - eye, rd ) < depth + 1.5f )
			{
				float size = (what == Diner.Pried ? 2.4f : 1.6f) * (0.3f + 0.7f * Ease( age / 0.12f ));
				var q = Facing( eye, rd, from + Up * 0.7f ) / size;
				float spikes = what == Diner.Pried ? max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) ) : Star( q );
				col = mix( col, what == Diner.Pried ? mix( tint * 1.4f, White, 0.3f ) : Cream, clamp( 1.3f * spikes, 0f, 1f ) * (1f - age / 0.35f) );
			}
			for ( int j = 0; j < Loop.Rolled( 12 ); j++ )
			{
				float luck = Random.Float( Random.Hash( id + (uint)j, 3u ) ), turn = Tau * (j + luck) / 12f;
				var away = new Vector3( sin( turn ), 0f, cos( turn ) );
				var at = Flung( from + away * (Wide * 0.85f), (away * 0.8f + Up * (0.6f + 0.8f * luck)).Normal, 3.5f + 3f * Random.Float( Random.Hash( id + (uint)j, 7u ) ), 1.2f, 14f, age );
				if ( at.y < Ground ) continue;
				col = mix( col, j % 3 == 0 ? Cream : tone, Speck( eye, rd, at, 0.18f * (1f - 0.5f * age / 0.8f), depth ) );
			}
			if ( !low || age > 0.6f ) continue;
			for ( int j = 0; j < 4; j++ )
			{
				float turn = Tau * j / 4f + ev.z;
				var puff = Soft( eye, rd, from + new Vector3( sin( turn ), 0f, cos( turn ) ) * (Wide + 1.2f * age) + Up * (0.1f + 0.5f * age), 0.5f + 0.9f * age );
				if ( puff.y < depth + 0.3f ) col = mix( col, Dusty, clamp( 0.5f * puff.x * (1f - age / 0.6f), 0f, 0.5f ) );
			}
		}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		var inv = new Vector3( 1f / (abs( rd.x ) < 1e-5f ? 1e-5f : rd.x), 1f / (abs( rd.y ) < 1e-5f ? 1e-5f : rd.y), 1f / (abs( rd.z ) < 1e-5f ? 1e-5f : rd.z) );
		var a = (new Vector3( -Edge, Ground - 0.5f, -Edge ) - eye) * inv; var b = (new Vector3( Edge, Ground + Room, Edge ) - eye) * inv;
		var lo = min( a, b ); var hi = max( a, b );
		float enter = max( max( lo.x, lo.y ), lo.z ), leave = min( min( hi.x, hi.y ), hi.z );
		if ( leave <= max( enter, 0f ) || enter >= depth ) return px.Color;
		if ( Plain )
		{
			var staged = Staging( col, eye, rd, depth );
			col = new Vector3( staged.x, staged.y, staged.z ); depth = staged.w;
		}
		if ( Intact && Served >= 0f )
		{
			var recipe = Recipe( col, eye, rd, depth );
			col = new Vector3( recipe.x, recipe.y, recipe.z ); depth = recipe.w;
		}
		float t = rd.y < -1e-3f ? (Ground - eye.y) / rd.y : -1f;
		var on = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
		if ( Intact && t > 0f && depth > t - 0.2f && depth < t + 0.3f && abs( on.x ) < Edge && abs( on.y ) < Edge ) col = Floored( col, on, new Vector2( eye.x, eye.z ) );
		if ( Intact ) col = Aloft( col, eye, rd, depth, pixel );
		if ( Now - EvAt < 2.7f ) col = Bursts( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
