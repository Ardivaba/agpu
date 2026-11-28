using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the lift, read from Lift's ledgers and never written into its rules. Each
/// frame the lifts, the seats and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the lobby's floor and the platforms.
/// Every platform always wears its outline and, in a row inside it, as many body-sized places as it takes: its size
/// is read as a number of people. One that is not called is dim.
/// A called lift that has not come is amber: the ring of each of its places runs down clockwise to its arrival, and
/// before it on the lobby's floor lies a fuse of pips, a pip half a second, that burns toward the platform; the
/// shorter the fuse the sooner it comes, and the one that comes next is bright and pulses while the others are dull.
/// An open platform is washed green and its free places are bright rings. Whoever stands on it fills a place in
/// their colour with their badge shape, as the HUD has them, the one nearest the middle first: the order the count
/// takes them in. Along its front edge a bar runs down to the shut, green, then amber, then red, and the front
/// flashes red while the gate slides shut. A platform with more on it than it takes flashes red and white.
/// A lift that has shut is a cage: a thick frame of dark amber and bars over the platform, its riders' places steady
/// and glowing in their colours. A seat put off at the shut throws a burst, and a short arrow points back into the
/// lobby. After a lap chevrons run out of the lifts that were ridden.
/// During a lap every seat still in stands in a ring: steady in its colour when it rides; dashed in its colour while
/// it has a place on an open platform that the count would give it; red, broken and beating faster the nearer the
/// lap's last lift is to its shut when it has none; and big, red and white, when it stands on a platform that is over
/// full and is one the count would put off. Whoever plays without a place is led by a line of dashes with an
/// arrowhead to the nearest called lift that has not shut and is not full, or, when there is none, red and white to
/// the nearest open one: shove someone off.
/// When a lap ends the floor opens under every seat put out: a dark hole with a red rim that grows and shuts again.
/// A lap nobody rode blinks every platform white. The winner stands in a gold ring, wherever they stand.
/// The lobby runs out: where its floor ends lies a bright line with a glow up from the drop, and through a lap the
/// strip that drops next wears hazard hatching that creeps toward the drop, amber and faint at first, redder and
/// faster the nearer the lap's last lift is to its shut, flashing through the last second. When the strip drops a
/// shock runs out along the new edge. A seat within a stride and a half of the edge wears a red arc on that side of
/// its ring; one that goes over leaves a bite in the edge, a burst and the skid of the way it went.
/// PARTICLES in the effects panel (F1) switches the winner's stars, PARTY LIGHTS the winner's column of light;
/// everything else is a mark of the game and always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Lift effects" ), Category( "Party" ), Icon( "elevator" ), Order( 99 )]
public sealed class LiftFx : GpuComponent
{
	public const int Cars = Lift.Cars, Most = 3, Places = Cars * Most;
	public const int Idle = 0, Counting = 1, Open = 2, Caged = 3, Leave = 4;
	public const int Gone = -1, Bare = 0, Standing = 1, Over = 2, Riding = 3, Crowned = 4;
	public const float Tau = 6.2831853f, Skin = 0.06f, Rise = 0.17f;
	public const float PlaceGap = 0.9f, PlaceR = 0.36f, PopSeconds = 0.25f, RingSeconds = 0.45f, FootAt = 0.5f;
	/// <summary>A fuse is FuseRate metres a second of waiting long and a pip of it PipLong metres.</summary>
	public const float FuseRate = 0.8f, PipLong = 0.4f, FuseFrom = 0.34f, FuseMost = 5.6f;
	public const float EdgeNear = 1.5f, SkidLong = 2f, FallSeconds = 0.9f;
	public const float HoleSeconds = 1.9f, HoleWide = 0.95f, OffSeconds = 0.9f, ShowLap = 6f, ShowMeets = 1.5f, ShowEnds = 3f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Rust = new Vector3( 0.42f, 0.17f, 0.01f );
	static readonly Vector3 Green = new Vector3( 0.05f, 1.15f, 0.2f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: a lap nobody plays, six seconds long and then again. 1: every state side by side: lift 0 shut on two riders, lift 1 open and over full, lift 2 open with two of its three places taken and its bar running down, lifts 3 and 4 counting down, 3 the next; a seat without a place and seat 7 as one who plays. 2: the countdowns in order: lifts 0, 4 and 2 called, opening at 1.8, 2.9 and 4 seconds; seat 0 steps onto lift 0. 3: the lap's end: two lifts shut on their riders, lift 3 over full and shutting at 1.5 seconds, one seat put off; at 3 seconds the lap ends, two seats are put out and the riders are shown out. 4: the win: lift 1 shuts on seat 2 at 1.5 seconds, seat 5 is put out. 5: a lap nobody rides: two lifts shut empty at 1.5 seconds. 6: the edge: the floor ends eight metres out, seat 6 stands by it, seat 5 goes over it at 1.5 seconds, the lap's one lift shuts at 4 and the strip drops.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one who plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public int Phase;             // the round's stage, as Lift.Stage
	[Local] public float Hot;             // how near the lap's last lift is to its shut, 0..1
	[Local] public float LastIn;          // seconds until the lap's last lift shuts (99: no lap)
	[Local] public float Edge;            // where the lobby's floor ends, as Lift.Edge
	[Local] public float EdgeAt;          // Clock the last strip dropped
	[Local] public float Pulse;           // the phase the rings of the seats without a place beat in
	[Local] public int Handled;           // events of the ring already seen
	[Local] public float EmptyAt;         // Clock a lap last ended that nobody rode
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Cars )] public Vector4[] Car;         // a lift: Idle .. Leave, and: counting, seconds until it comes, how far its countdown has run 0..1, how many come before it; open, how much of its time is left 0..1, 1 = it is over full, seconds until it shuts; caged, Clock it shut
	[Buffer( Cars )] public int[] Count;           // seats standing on a lift's platform that do not ride yet
	[Buffer( Places )] public Vector4[] Place;     // a place, Most to a lift: the seat that fills it + 1 (0: free), Clock that last changed, the seat that had it before + 1
	[Buffer( Places )] public int[] Fill;          // this frame's seat + 1 in each place
	[Buffer( Party.Max )] public Vector4[] Foot;   // a seat: x, z, Gone .. Crowned, 1 = it is one who plays
	[Buffer( Party.Max )] public Vector4[] Stand;  // a seat: the lift whose platform it stands on + 1 (0: none), 1 = it rides
	[Buffer( Party.Max )] public Vector4[] Aim;    // where one who plays is led: x, z, 1 = a lift with room, 2 = a full one (0: nowhere)
	[Buffer( Party.Max )] public Vector4[] Hole;   // where the floor opened under a seat: x, z, the Clock
	[Buffer( Party.Max )] public Vector4[] Fall;   // where a seat went over the edge: x, how far aside it went a metre toward the edge, the Clock
	[Buffer( Party.Max )] public Vector4[] Off;    // where a seat was put off a platform at its shut: x, z, the Clock

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	/// <summary>How much of a line `wide` to either side a spot `off` from its middle is on, when a pixel is `soft` across.</summary>
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	/// <summary>How much of a disc of radius `r` a spot `far` from its middle is on.</summary>
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	/// <summary>A seat's colour as paint under the storey's lamps: deepened, so that the picture's tone curve gives the badge's colour back and not a pastel of it.</summary>
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	/// <summary>How far inside a seat's badge shape a spot is (below 0: outside): x to the picture's right, y up it. As the HUD's marks: 0 a triangle point down, 1 a circle, 2 a diamond, 3 a square.</summary>
	static float Shape( int kind, Vector2 q )
	{
		if ( kind == 1 ) return 0.62f - length( q );
		if ( kind == 2 ) return (0.72f - abs( q.x ) - abs( q.y )) * 0.7071f;
		if ( kind == 3 ) return 0.6f - max( abs( q.x ), abs( q.y ) );
		return min( 0.56f - q.y, ((0.66f - abs( q.x )) * 1.12f - (0.56f - q.y) * 0.66f) * 0.7692f );
	}
	/// <summary>How big a place is, `age` seconds after it changed hands: it grows, overshoots and settles.</summary>
	static float Stamped( float age )
	{
		if ( age < 0f || age >= PopSeconds ) return 1f;
		float u = age / PopSeconds;
		return (0.55f + 0.45f * Ease( u * 2.2f )) * (1f + 0.24f * sin( 3.1415927f * u ));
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
	static float Glint( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Star( Vector2 q ) => max( Glint( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Glint( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static float Spiked( Vector2 q ) => max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) );

	/// <summary>The middle of place n of lift i: a row along its platform.</summary>
	public static Vector2 PlaceAt( int i, int n ) => Lift.CarAt( i ) + new Vector2( (n - (Lift.Takes( i ) - 1) * 0.5f) * PlaceGap, 0f );
	/// <summary>The place of a lift that takes `takes` which the seat the count takes `rank`-th fills: the middle one first.</summary>
	static int Order( int takes, int rank ) => takes == 3 ? (rank == 0 ? 1 : rank == 1 ? 0 : 2) : rank;
	/// <summary>The lift a spot of the floor is before or on: the one whose middle is nearest across the lobby.</summary>
	static int Before( float x ) => x < -5.775f ? 0 : x < -2f ? 1 : x < 2f ? 2 : x < 5.775f ? 3 : 4;

	/// <summary>For pictures: lift i in the staged lap, in seconds into it: when it opens, when it shuts, 1 = it is called, when it was called.</summary>
	static Vector4 GateOf( int show, int i, float t )
	{
		if ( show == 1 )
		{
			float comes = 2f + t * 0.7333f;
			return i == 0 ? new Vector4( -5f, -1f, 1f, -7f ) : i == 1 ? new Vector4( -1f, 99f, 1f, -3f ) : i == 2 ? new Vector4( 0f, ShowLap, 1f, -2f ) : i == 3 ? new Vector4( comes, 99f, 1f, comes - 1.8f ) : new Vector4( comes + 1.1f, 99f, 1f, comes - 1.8f );
		}
		if ( show == 2 ) return i == 0 ? new Vector4( 1.8f, 5.2f, 1f, 0f ) : i == 4 ? new Vector4( 2.9f, 6.3f, 1f, 0f ) : i == 2 ? new Vector4( 4f, 7.4f, 1f, 0f ) : Vector4.Zero;
		if ( show == 3 ) return i == 0 ? new Vector4( -6f, -3f, 1f, -8f ) : i == 2 ? new Vector4( -5f, -2f, 1f, -8f ) : i == 3 ? new Vector4( -1.9f, ShowMeets, 1f, -8f ) : Vector4.Zero;
		if ( show == 4 ) return i == 1 ? new Vector4( -1.9f, ShowMeets, 1f, -4f ) : Vector4.Zero;
		if ( show == 6 ) return i == 2 ? new Vector4( -0.5f, 4f, 1f, -3f ) : Vector4.Zero;
		return i == 0 ? new Vector4( -2.9f, 1f, 1f, -5f ) : i == 3 ? new Vector4( -1.9f, ShowMeets, 1f, -5f ) : Vector4.Zero;
	}
	/// <summary>For pictures: where seat k stands in the staged lap (x, z) and the lift whose platform that is + 1 (0: none, -1: it is not there).</summary>
	static Vector3 SeatOf( int show, int k, float t )
	{
		var at = new Vector2( -6f + 1.7f * k, -4.5f );
		int on = 0;
		if ( show == 1 )
		{
			if ( k < 2 ) { at = PlaceAt( 0, k ); on = 1; }
			else if ( k < 4 ) { at = Lift.CarAt( 1 ) + (k == 3 ? new Vector2( 0.5f, 0.5f ) : Vector2.Zero); on = 2; }
			else if ( k < 6 ) { at = Lift.CarAt( 2 ) + (k == 5 ? new Vector2( -0.95f, 0.25f ) : new Vector2( 0.1f, 0f )); on = 3; }
			else at = k == 6 ? new Vector2( 2.5f, -5f ) : new Vector2( 5.6f, -4.5f );
		}
		else if ( show == 2 ) { if ( k == 0 && t >= 2.2f ) { at = Lift.CarAt( 0 ); on = 1; } }
		else if ( show == 3 )
		{
			if ( k < 2 ) { at = PlaceAt( 0, k ); on = 1; }
			else if ( k < 5 ) { at = PlaceAt( 2, k - 2 ); on = 3; }
			else if ( k == 5 ) { at = Lift.CarAt( 3 ); on = 4; }
			else if ( k == 6 ) { if ( t < ShowMeets ) { at = Lift.CarAt( 3 ) + new Vector2( 0.45f, 0.5f ); on = 4; } else at = new Vector2( 4.45f, -7.3f ); }
			else at = new Vector2( -3f, -5f );
		}
		else if ( show == 4 )
		{
			if ( k == 2 ) { at = Lift.CarAt( 1 ); on = 2; }
			else if ( k == 5 ) at = new Vector2( 1f, -5f );
			else on = -1;
		}
		else if ( show == 6 )
		{
			if ( k < 3 ) { at = PlaceAt( 2, k ); on = 3; }
			else if ( k == 5 ) at = new Vector2( -3f, 7.7f );
			else if ( k == 6 ) at = new Vector2( 2f, 7.1f );
		}
		return new Vector3( at.x, at.y, on );
	}
	/// <summary>For pictures: the second of the staged lap at which seat k is put out (99: never).</summary>
	static float OutAt( int show, int k ) => show == 3 && k >= 6 ? ShowEnds : (show == 4 || show == 6) && k == 5 ? ShowMeets : show == 6 && k > 2 ? 4f : 99f;

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var lift = Scene.First<Lift>();
		bool here = party.IsValid() && party.Floor == Party.Lift && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !lift.IsValid() || !lift.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		bool entered = !Live || lift.Round != Round;
		if ( entered )
		{
			Live = true; Round = lift.Round; Began = Now; before = Now; Handled = 0; Pulse = 0f; EmptyAt = -100f; Winner = -1; WonAt = -100f;
			for ( int s = 0; s < Places; s++ ) { Place[s] = new Vector4( 0f, -100f, 0f, 0f ); Fill[s] = 0; }
			for ( int k = 0; k < Party.Max; k++ ) { Hole[k] = new Vector4( 0f, 0f, -100f, 0f ); Off[k] = new Vector4( 0f, 0f, -100f, 0f ); Fall[k] = new Vector4( 0f, 0f, -100f, 0f ); Aim[k] = Vector4.Zero; }
		}
		Top = Party.Level( Party.Lift );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );

		int show = TestShow, stage = lift.Stage;
		float t = Now - Began;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		Edge = lift.Edge; EdgeAt = lift.EdgeAt;
		if ( show > 0 )
		{
			if ( show == 6 ) { Edge = t >= 4f ? 4f : 8f; EdgeAt = t >= 4f ? lapAt + 4f : -100f; }
			stage = show == 3 && t >= ShowEnds ? Lift.Shut : show == 4 && t >= ShowMeets ? Lift.Over : show == 5 && t >= ShowMeets ? Lift.Shut : Lift.Lap;
			Winner = show == 4 && t >= ShowMeets ? 2 : -1; WonAt = lapAt + ShowMeets;
			EmptyAt = show == 5 && t >= ShowMeets ? lapAt + ShowMeets : -100f;
		}
		else
		{
			int next = lift.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Lift.Events );
			for ( int e = 0; e < Lift.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = lift.Event[n % Lift.Events]; var about = lift.EventIs[n % Lift.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 );
				if ( what == Lift.Left ) Hole[seat] = new Vector4( ev.x, ev.y, ev.z, 0f );
				else if ( what == Lift.Fell )
				{
					var go = party.Go[seat];
					Hole[seat] = new Vector4( ev.x, Edge, ev.z, 1f );
					Fall[seat] = new Vector4( ev.x, clamp( go.x / max( go.z, 1f ), -1.5f, 1.5f ), ev.z, 0f );
				}
				else if ( what == Lift.PutOff ) Off[seat] = new Vector4( ev.x, ev.y, ev.z, 0f );
				else if ( what == Lift.Won ) { Winner = seat; WonAt = ev.z; }
				else if ( what == Lift.Empty ) EmptyAt = ev.z;
			}
			Handled = next;
		}
		Phase = stage;
		bool lap = stage == Lift.Lap;

		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && lift.In( k ) && Intact, rides = lift.Seat[k].y > 0.5f;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int on = Whole( lift.Seat[k].x );
			bool plays = party.Bot[k] == 0 || TestView == k + 1;
			if ( show > 0 )
			{
				var pose = SeatOf( show, k, t );
				bool put = t >= OutAt( show, k ), thrown = show == 3 && k == 6 && t >= ShowMeets;
				at = new Vector2( pose.x, pose.y ); on = max( Whole( pose.z ), 0 );
				there = pose.z > -0.5f && !put && Intact;
				rides = on > 0 && t >= GateOf( show, on - 1, t ).y;
				plays = plays || k == 7;
				bool over = show == 6 && k == 5;
				Hole[k] = new Vector4( at.x, over ? Edge : at.y, put ? lapAt + OutAt( show, k ) : -100f, 1f );
				Fall[k] = new Vector4( at.x, 0.5f, put && over ? lapAt + ShowMeets : -100f, 0f );
				var from = Lift.CarAt( 3 ) + new Vector2( 0.45f, 0.5f );
				Off[k] = new Vector4( from.x, from.y, thrown ? lapAt + ShowMeets : -100f, 0f );
			}
			else if ( Now - Hole[k].z < 0.5f && Hole[k].w < 0.5f ) Hole[k] = new Vector4( at.x, at.y, Hole[k].z, 0f );
			Stand[k] = new Vector4( there ? on : 0, rides ? 1f : 0f, 0f, 0f );
			Foot[k] = new Vector4( at.x, at.y, there ? Bare : Gone, plays ? 1f : 0f );
		}

		float last = -100f;
		for ( int i = 0; i < Cars; i++ )
		{
			var door = lift.Doors[i];
			bool called = door.y > 0.5f && stage != Lift.Wait, shut = lift.Load[i].y > 0.5f;
			float opens = door.z, shuts = door.w, callAt = lift.StageAt;
			if ( show > 0 )
			{
				var gate = GateOf( show, i, t );
				called = gate.z > 0.5f; shut = called && t >= gate.y;
				opens = lapAt + gate.x; shuts = lapAt + gate.y; callAt = lapAt + gate.w;
			}
			int on = 0, rode = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( Foot[k].z < -0.5f || Whole( Stand[k].x ) != i + 1 ) continue;
				if ( Stand[k].y > 0.5f ) rode++; else on++;
			}
			Count[i] = on;
			float span = max( shuts - opens, 0.1f ), left = show == 0 && lift.TestOpen ? span : shuts - Now;
			if ( !called || (stage == Lift.Shut && rode == 0) ) Car[i] = Vector4.Zero;
			else if ( stage == Lift.Shut ) Car[i] = new Vector4( Leave, shuts, 0f, 0f );
			else if ( shut ) Car[i] = new Vector4( Caged, shuts, 0f, 0f );
			else if ( Now < opens ) Car[i] = new Vector4( Counting, opens - Now, 1f - clamp( (opens - Now) / max( opens - callAt, 0.1f ), 0f, 1f ), 0f );
			else Car[i] = new Vector4( Open, clamp( left / span, 0f, 1f ), on > Lift.Takes( i ) ? 1f : 0f, left );
			if ( called && !shut && lap ) last = max( last, shuts );
		}
		for ( int i = 0; i < Cars; i++ )
		{
			if ( Whole( Car[i].x ) != Counting ) continue;
			int sooner = 0;
			for ( int j = 0; j < Cars; j++ ) if ( j != i && Whole( Car[j].x ) == Counting && Car[j].y < Car[i].y ) sooner++;
			Car[i] = new Vector4( Counting, Car[i].y, Car[i].z, sooner );
		}
		Hot = !lap || last < 0f ? 0f : show == 0 && lift.TestOpen ? 0.3f : 1f - smoothstep( 0f, 3.5f, last - Now );
		LastIn = !lap || last < 0f ? 99f : show == 0 && lift.TestOpen ? 99f : last - Now;
		Pulse += (Now - before) * mix( 5f, 22f, Hot );
		if ( Pulse > 1000f ) Pulse -= 160f * Tau;

		for ( int s = 0; s < Places; s++ ) Fill[s] = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int on = Whole( Stand[k].x ) - 1;
			if ( Foot[k].z < -0.5f ) continue;
			if ( k == Winner ) Foot[k] = new Vector4( Foot[k].x, Foot[k].y, Crowned, Foot[k].w );
			if ( on < 0 ) continue;
			var mine = new Vector2( Foot[k].x, Foot[k].y ); var middle = Lift.CarAt( on );
			float far = length( mine - middle );
			int rank = 0;
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Foot[j].z < -0.5f || Whole( Stand[j].x ) != on + 1 ) continue;
				float theirs = length( new Vector2( Foot[j].x, Foot[j].y ) - middle );
				if ( theirs < far || (theirs == far && j < k) ) rank++;
			}
			bool placed = rank < Lift.Takes( on );
			if ( placed ) Fill[on * Most + Order( Lift.Takes( on ), rank )] = k + 1;
			if ( k != Winner ) Foot[k] = new Vector4( Foot[k].x, Foot[k].y, Stand[k].y > 0.5f ? Riding : placed ? Standing : Over, Foot[k].w );
		}
		for ( int s = 0; s < Places; s++ )
		{
			int had = Whole( Place[s].x );
			if ( Fill[s] != had ) Place[s] = new Vector4( Fill[s], entered ? -100f : Now, had, 0f );
		}

		for ( int k = 0; k < Party.Max; k++ )
		{
			Aim[k] = Vector4.Zero;
			int status = Whole( Foot[k].z );
			if ( !lap || Foot[k].w < 0.5f || (status != Bare && status != Over) ) continue;
			var at = new Vector2( Foot[k].x, Foot[k].y );
			int roomy = -1, full = -1;
			float least = 1e9f, nearest = 1e9f;
			for ( int i = 0; i < Cars; i++ )
			{
				int kind = Whole( Car[i].x );
				if ( kind != Counting && kind != Open ) continue;
				float far = length( at - Lift.CarAt( i ) );
				if ( Count[i] < Lift.Takes( i ) ) { if ( far < least ) { least = far; roomy = i; } }
				else if ( kind == Open && far < nearest ) { nearest = far; full = i; }
			}
			int to = roomy >= 0 ? roomy : full;
			if ( to >= 0 ) Aim[k] = new Vector4( Lift.CarAt( to ).x, -Lift.Front + 0.1f, roomy >= 0 ? 1f : 2f, 0f );
		}
	}

	/// <summary>A place of a platform, `d` from its middle: dim on a lift that is not called; a ring that runs down on one that is counting; a bright ring on an open one; and, when a seat fills it, that seat's colour with its badge shape.</summary>
	Vector3 Placed( Vector3 col, Party party, Vector2 d, int slot, int kind, float done, bool next, float soft )
	{
		float far = length( d ), age = Now - Place[slot].y, grown = Stamped( age ), r = far / grown, fresh = clamp( age / RingSeconds, 0f, 1f );
		if ( far > PlaceR + 0.55f ) return col;
		int holder = Whole( Place[slot].x ), had = Whole( Place[slot].z );
		var q = new Vector2( dot( d, new Vector2( View.x, View.y ) ), dot( d, new Vector2( View.z, View.w ) ) );
		if ( holder > 0 && kind >= Open )
		{
			var paint = Seat( party, holder - 1 ) * 1.25f;
			if ( age >= 0f && age < 0.15f ) paint = mix( White, paint, age / 0.15f );
			if ( kind != Open ) col = mix( col, paint, 0.45f * (1f - smoothstep( PlaceR, PlaceR + 0.32f, far )) );
			col = mix( col, Ink, 0.92f * Disk( r, PlaceR + 0.07f, soft ) );
			col = mix( col, paint, Disk( r, PlaceR, soft ) );
			float e = Shape( (holder - 1) % 4, q / (0.34f * grown) ) * 0.34f * grown;
			col = mix( col, Ink, 0.9f * smoothstep( -0.045f - soft, -0.045f + soft, e ) );
			col = mix( col, Cream, smoothstep( -soft, soft, e ) );
			if ( fresh < 1f ) col = mix( col, mix( White, paint, fresh ), 0.9f * (1f - fresh) * Line( far - PlaceR - 0.08f - 0.35f * Ease( fresh ), 0.05f, soft ) );
			return col;
		}
		col = mix( col, Ink, (kind == Idle ? 0.6f : 0.9f) * Disk( r, PlaceR + 0.05f, soft ) );
		if ( kind == Counting )
		{
			var amber = Amber * (next ? 1.05f + 0.3f * sin( Now * 6f ) : 0.55f);
			float spent = step( fract( atan( q.x, q.y ) / Tau ), done );
			return mix( col, mix( amber, amber * 0.16f, spent ), Line( r - 0.25f, 0.085f, soft ) );
		}
		if ( kind != Open ) return mix( col, Cream * (kind == Idle ? 0.3f : 0.2f), Line( r - 0.27f, 0.05f, soft ) );
		float pulse = 0.5f + 0.5f * sin( Now * 6f ), closing = fract( Now * 1.1f );
		col = mix( col, mix( Green, White, 0.45f + 0.55f * pulse ), Line( r - 0.26f, 0.08f + 0.012f * pulse, soft ) );
		col = mix( col, White, 0.8f * closing * Line( r - 0.17f * (1f - closing), 0.03f, soft ) );
		if ( had > 0 && fresh < 1f ) col = mix( col, Seat( party, had - 1 ) * 1.3f, (1f - fresh) * Line( far - PlaceR - 0.08f - 0.35f * Ease( fresh ), 0.05f, soft ) );
		return col;
	}

	/// <summary>What lift i's platform and the lobby's floor before it wear, `ax` metres right of its middle and `fore` metres before its front edge: the outline, the places, the wash of an open one, the cage of a shut one; and before it the fuse of its countdown, the bar that runs down to its shut, or the chevrons out.</summary>
	Vector3 Platform( Vector3 col, Party party, int i, float ax, float fore, float soft )
	{
		int takes = Lift.Takes( i ), kind = Whole( Car[i].x );
		float half = Lift.Width( i ) * 0.5f, wide = abs( ax ), e = min( half - wide, min( -fore, fore + Lift.Deep ) );
		float hard = step( 0.5f, fract( Now * 7f ) ), pulse = 0.5f + 0.5f * sin( Now * 6f ), blank = Now - EmptyAt;
		bool next = kind == Counting && Car[i].w < 0.5f, crammed = kind == Open && Car[i].z > 0.5f, sliding = kind == Open && Car[i].w <= Lift.CloseSeconds;
		float across = Disk( wide, half, soft );
		if ( sliding && fore > -0.35f && fore < 0.95f ) col = mix( col, Warn, (0.14f + 0.44f * hard) * across );
		if ( e > -0.3f )
		{
			float within = smoothstep( -soft, soft, e ), since = Now - Car[i].y;
			var paint = kind == Idle ? Cream * 0.3f : kind == Counting ? Amber * (next ? 0.95f + 0.35f * pulse : 0.62f - 0.16f * min( Car[i].w - 1f, 2f )) : kind == Open ? (crammed ? mix( Warn, White, hard ) : Green) : kind == Caged ? mix( White, Rust, clamp( since / 0.3f, 0f, 1f ) ) : Cream;
			float frame = kind == Caged ? 0.1f : kind == Idle ? 0.04f : 0.065f;
			if ( kind == Open ) col = mix( col, crammed ? mix( Warn, White, hard ) : Green, (crammed ? 0.55f : 0.2f) * within );
			if ( next ) col = mix( col, Amber, 0.1f * within );
			if ( kind == Caged ) col = mix( col, Rust, 0.6f * within * Line( (fract( ax / 0.42f + 0.5f ) - 0.5f) * 0.42f, 0.032f, soft ) );
			if ( blank >= 0f && blank < 0.5f ) col = mix( col, White, 0.85f * (1f - blank / 0.5f) * within );
			col = mix( col, Ink, 0.8f * Line( e - frame, frame + 0.045f, soft ) );
			col = mix( col, paint, Line( e - frame, frame, soft ) );
			if ( e > 0f )
			{
				int n = (int)clamp( floor( ax / PlaceGap + takes * 0.5f ), 0f, takes - 1f );
				col = Placed( col, party, new Vector2( ax - (n - (takes - 1) * 0.5f) * PlaceGap, fore + Lift.Deep * 0.5f ), i * Most + n, kind, Car[i].z, next, soft );
			}
		}
		if ( fore < 0.12f || kind == Idle || kind == Caged ) return col;
		if ( kind == Open )
		{
			float strip = Line( fore - 0.3f, 0.16f, soft ) * across, hot = 1f - smoothstep( Lift.CloseSeconds, Lift.CloseSeconds + 1.6f, Car[i].w );
			var clock = hot < 0.5f ? mix( Green, Amber, hot * 2f ) : mix( Amber, Warn, hot * 2f - 1f );
			if ( sliding ) clock = mix( clock, White, 0.5f * hard );
			col = mix( col, Ink, 0.9f * strip );
			return mix( col, clock, Line( fore - 0.3f, 0.105f, soft ) * Disk( wide, max( half * Car[i].y - 0.05f, 0f ), soft ) * step( 0.01f, Car[i].y ) );
		}
		float along = fore - FuseFrom, lane = Disk( wide, min( half - 0.2f, 0.95f ), soft );
		if ( along < -0.1f ) return col;
		if ( kind == Counting )
		{
			float burnt = Car[i].y * FuseRate, pip = Line( (fract( along / PipLong ) - 0.5f) * PipLong, 0.135f, soft ) * step( 0f, along ) * (1f - smoothstep( burnt - soft, burnt + soft, along )) * lane;
			col = mix( col, Ink, 0.7f * pip );
			return mix( col, next ? mix( Amber, White, 0.25f + 0.45f * pulse ) : Amber * (0.62f - 0.16f * min( Car[i].w - 1f, 2f )), pip * pip );
		}
		float run = fract( (along + wide * 0.75f) / 1.1f - Now * 1.4f ), band = Line( (run - 0.5f) * 1.1f, 0.25f, soft ) * lane * smoothstep( 0f, 0.15f, along ) * (1f - smoothstep( 1.9f, 2.6f, along ));
		col = mix( col, Ink, 0.6f * band );
		return mix( col, White, band * band );
	}

	/// <summary>The line of dashes that leads one who plays to a lift, and its arrowhead at the platform's front; red and white when the lift is full.</summary>
	Vector3 Guided( Vector3 col, Vector2 xz, Vector2 foot, int k, float soft )
	{
		var to = new Vector2( Aim[k].x, Aim[k].y );
		float span = max( length( to - foot ), 0.01f ), from = FootAt + 0.25f, till = span - 0.5f, shaft = 9f, dashed = 0f;
		var dir = (to - foot) / span; var rel = xz - foot;
		float along = dot( rel, dir ), across = dot( rel, new Vector2( dir.y, -dir.x ) );
		if ( till > from ) { dashed = clamp( along, from, till ); shaft = length( rel - dir * dashed ); }
		float head = min( ((span - along) * 0.85f - abs( across )) * 0.76f, 0.62f - (span - along) );
		if ( (shaft > 0.3f && head < -0.15f) || span < 1.2f ) return col;
		float hard = step( 0.5f, fract( Now * 7f ) ), dash = step( 0.42f, fract( dashed / 0.7f - Now * 3f ) );
		var paint = Aim[k].z > 1.5f ? mix( Warn, White, hard ) : mix( White, Cream, 0.5f + 0.5f * sin( Now * 9f ) );
		col = mix( col, Ink, 0.8f * Line( shaft, 0.17f, soft ) );
		col = mix( col, paint, dash * Line( shaft, 0.095f, soft ) );
		col = mix( col, Ink, 0.9f * smoothstep( -0.08f - soft, -0.08f + soft, head ) );
		return mix( col, paint, smoothstep( -soft, soft, head ) );
	}

	/// <summary>Where a seat was put off a platform at its shut: a burst, and a short arrow back into the lobby.</summary>
	Vector3 Thrown( Vector3 col, Vector2 rel, float age, float soft )
	{
		float far = length( rel ), fade = 1f - smoothstep( OffSeconds - 0.3f, OffSeconds, age ), out0 = Ease( age / 0.3f ), hard = step( 0.5f, fract( Now * 7f ) );
		var paint = mix( Warn, White, hard );
		float rays = smoothstep( 0.55f, 0.9f, abs( sin( 4f * atan( rel.x, rel.y ) ) ) ) * step( 0.3f, far ) * Disk( far, 0.35f + 0.75f * out0, soft ) * (1f - age / OffSeconds);
		col = mix( col, paint, rays );
		col = mix( col, White, (1f - age / OffSeconds) * Line( far - 0.3f - 0.9f * out0, 0.06f, soft ) );
		float u = rel.y - 0.75f, tip = 1.25f * out0 + 0.3f;
		float stem = min( 0.11f - abs( rel.x ), min( u, tip - 0.4f - u ) ), head = min( ((tip - u) * 0.85f - abs( rel.x )) * 0.76f, 0.55f - (tip - u) ), arrow = max( stem, head );
		col = mix( col, Ink, 0.9f * fade * smoothstep( -0.07f - soft, -0.07f + soft, arrow ) );
		return mix( col, paint, fade * smoothstep( -soft, soft, arrow ) );
	}

	/// <summary>Where the lobby's floor ends: the hatching on the strip that drops next, the bright line along the edge with its glow, and the shock that runs out along a new edge.</summary>
	Vector3 Edged( Vector3 col, Vector2 xz, float soft )
	{
		float back = Edge - xz.y, hard = step( 0.5f, fract( Now * 7f ) ), fresh = Now - EdgeAt;
		if ( back > Lift.Strip + 0.2f ) return col;
		if ( Phase == Lift.Lap && Edge > Lift.EdgeLeast + 0.01f )
		{
			float hatch = Line( (fract( (xz.x + back) / 1.3f + Now * (0.15f + 0.9f * Hot) ) - 0.5f) * 1.3f, 0.3f, soft ) * Disk( back, Lift.Strip, soft );
			var paint = mix( Amber, Warn, smoothstep( 0.25f, 0.8f, Hot ) );
			if ( LastIn < 1f ) paint = mix( paint, White, 0.6f * hard );
			col = mix( col, paint, (0.1f + 0.22f * Hot + (LastIn < 1f ? 0.2f : 0f)) * Disk( back, Lift.Strip, soft ) );
			col = mix( col, paint, (0.22f + 0.3f * Hot) * hatch );
			col = mix( col, mix( Amber, Warn, Hot ) * 0.7f, 0.5f * Line( back - Lift.Strip, 0.06f, soft ) );
		}
		float shock = fresh >= 0f && fresh < 0.8f ? (1f - fresh / 0.8f) * (0.35f + Glint( abs( xz.x ) - (Lift.Wide + 1f) * Ease( fresh / 0.6f ), 1.4f )) : 0f;
		col = mix( col, mix( Amber, White, 0.5f ), 0.4f * (1f - smoothstep( 0f, 0.9f + 1.2f * shock, back )) );
		col = mix( col, Ink, 0.8f * Line( back - 0.14f, 0.16f + 0.1f * shock, soft ) );
		return mix( col, mix( mix( Amber, White, 0.6f ), White, min( shock, 1f ) ), Line( back - 0.14f, 0.1f + 0.1f * shock, soft ) );
	}

	/// <summary>Everything the lobby's floor and the platforms wear where a ray meets them.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		var party = Scene.First<Party>();
		int i = Before( xz.x );
		float ax = xz.x - Lift.CarAt( i ).x, fore = xz.y + Lift.Front, hard = step( 0.5f, fract( Now * 7f ) );
		col = Edged( col, xz, soft );
		if ( fore > -Lift.Deep - 0.35f && fore < FuseMost && abs( ax ) < Lift.Width( i ) * 0.5f + 0.35f ) col = Platform( col, party, i, ax, fore, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float sunk = Now - Hole[k].z, flung = Now - Off[k].z;
			if ( sunk >= 0f && sunk < HoleSeconds )
			{
				float r = HoleWide * Ease( sunk / 0.3f ) * (1f - smoothstep( HoleSeconds - 0.45f, HoleSeconds, sunk )), g = length( xz - new Vector2( Hole[k].x, Hole[k].y ) );
				if ( g < r + 0.4f )
				{
					col = mix( col, Warn, 0.4f * (1f - smoothstep( r, r + 0.38f, g )) );
					col = mix( col, Ink, Disk( g, r, soft ) );
					col = mix( col, Warn * 0.55f, 0.85f * smoothstep( r - 0.32f, r, g ) * Disk( g, r, soft ) );
					col = mix( col, mix( Warn, White, 0.4f * hard ), Line( g - r, 0.075f, soft ) );
				}
			}
			float fell = Now - Fall[k].z, back = Edge - xz.y;
			if ( fell >= 0f && fell < FallSeconds && back < SkidLong )
			{
				float off = abs( abs( xz.x - Fall[k].x + Fall[k].y * back ) - 0.17f ), gone = (1f - fell / FallSeconds) * (1f - back / SkidLong);
				col = mix( col, Ink, 0.7f * gone * Line( off, 0.11f, soft ) );
				col = mix( col, mix( White, Warn, back / SkidLong ), gone * Line( off, 0.055f, soft ) );
				col = mix( col, White, (1f - fell / FallSeconds) * Line( length( new Vector2( xz.x - Fall[k].x, back ) ) - 0.3f - 1.3f * Ease( fell / 0.35f ), 0.06f, soft ) );
			}
			if ( flung >= 0f && flung < OffSeconds )
			{
				var rel = xz - new Vector2( Off[k].x, Off[k].y );
				if ( abs( rel.x ) < 1.5f && rel.y > -1.5f && rel.y < 2.6f ) col = Thrown( col, rel, flung, soft );
			}
			int status = Whole( Foot[k].z );
			if ( status < 0 ) continue;
			var foot = new Vector2( Foot[k].x, Foot[k].y ); var f = xz - foot;
			float away = length( f );
			if ( Aim[k].z > 0.5f ) col = Guided( col, xz, foot, k, soft );
			if ( away > FootAt + 0.5f || (status != Crowned && Phase != Lift.Lap && !(status == Riding && Phase == Lift.Shut)) ) continue;
			float turn = atan( f.x, f.y ) / Tau, brink = status == Riding ? 0f : (1f - smoothstep( EdgeNear * 0.5f, EdgeNear, Edge - foot.y )) * smoothstep( 0.25f, 0.6f, f.y / max( away, 0.01f ) );
			if ( brink > 0f )
			{
				col = mix( col, Ink, 0.85f * brink * Line( away - FootAt - 0.24f, 0.15f, soft ) );
				col = mix( col, mix( Warn, White, 0.5f * hard ), brink * Line( away - FootAt - 0.24f, 0.095f, soft ) );
			}
			if ( status == Bare )
			{
				float beat = 0.5f + 0.5f * sin( Pulse ), at = FootAt + 0.08f * beat, dash = step( 0.3f, fract( turn * 6f + Now * 0.5f ) );
				col = mix( col, Ink, 0.8f * Line( away - at, 0.135f, soft ) );
				col = mix( col, mix( Warn, White, 0.22f * beat ), dash * Line( away - at, 0.08f, soft ) );
			}
			else if ( status == Standing )
			{
				col = mix( col, Ink, 0.8f * Line( away - FootAt, 0.1f, soft ) );
				col = mix( col, mix( Seat( party, k ) * 1.35f, White, 0.25f ), step( 0.35f, fract( turn * 8f - Now * 0.6f ) ) * Line( away - FootAt, 0.055f, soft ) );
			}
			else if ( status == Over )
			{
				float at = FootAt + 0.2f + 0.06f * hard;
				col = mix( col, Ink, 0.85f * Line( away - at, 0.17f, soft ) );
				col = mix( col, mix( Warn, White, hard ), step( 0.3f, fract( turn * 6f + Now * 2.5f ) ) * Line( away - at, 0.11f, soft ) );
			}
			else if ( status == Riding )
			{
				col = mix( col, Ink, 0.8f * Line( away - FootAt, 0.1f, soft ) );
				col = mix( col, Seat( party, k ) * 1.35f, Line( away - FootAt, 0.055f, soft ) );
			}
			else
			{
				float pulse = 0.5f + 0.5f * sin( Now * 8f );
				col = mix( col, Ink, 0.8f * Line( away - FootAt - 0.14f, 0.15f, soft ) );
				col = mix( col, mix( Gold * 1.4f, White, pulse ), Line( away - FootAt - 0.14f, 0.095f, soft ) );
			}
		}
		return col;
	}

	/// <summary>Over the winner: a column of light, a star that rises out of it, and stars that climb round it.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		var feet = new Vector3( Foot[Winner].x, Top + 0.1f, Foot[Winner].y );
		if ( !Passes( eye, rd, feet + Up * 6f, 8f ) ) return col;
		float age = Now - WonAt;
		var tint = Seat( party, Winner ) * 1.25f;
		if ( Glowing )
		{
			var beam = Near( eye, rd, feet, feet + Up * 12f );
			if ( beam.x < 0.75f && beam.y < depth ) col = mix( col, mix( tint, White, 0.4f ), 0.6f * (1f - beam.x * beam.x / 0.5625f) * (1f - 0.8f * beam.z) * Ease( age / 0.3f ) );
		}
		if ( !Sparkle ) return col;
		var crown = feet + Up * (2.7f + 1.3f * Ease( age / 0.4f ));
		if ( dot( crown - eye, rd ) < depth + 1.5f ) col = mix( col, mix( Gold * 1.3f, White, 0.45f ), clamp( 1.3f * Spiked( Facing( eye, rd, crown ) / (1.4f * (0.3f + 0.7f * Ease( age / 0.12f ))) ), 0f, 1f ) );
		for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
		{
			float climb = fract( age * 0.45f + j / 6f ), turn = Tau * j / 6f + age * 3f;
			var at = feet + new Vector3( cos( turn ) * 1.05f, 0.4f + 4.6f * climb, sin( turn ) * 1.05f );
			if ( dot( at - eye, rd ) > depth + 1.5f ) continue;
			col = mix( col, j % 2 == 0 ? Gold * 1.25f : White, clamp( 2f * Star( Facing( eye, rd, at ) / (0.5f * (1f - 0.6f * climb)) ), 0f, 1f ) * smoothstep( 0f, 0.1f, climb ) );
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
		var col = px.Color.Rgb;
		var p = eye + rd * depth;
		float high = p.y - Top;
		if ( Intact && depth < 1e5f && high > -Skin && high < Rise && abs( p.x ) < Lift.Wide + 0.5f && p.z > -Lift.Front - Lift.Deep - 0.5f && p.z < Edge + 0.02f )
			col = Floored( col, new Vector2( p.x, p.z ), max( 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y * depth, 0.012f ) );
		if ( Winner >= 0 && (Sparkle || Glowing) ) col = Aloft( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
