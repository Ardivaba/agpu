using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the alley, read from Alley's ledgers and never written into its rules. Each
/// frame the seats, the balls and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the lane and in the air over it.
/// Every seat's pin stands in a ring of its colour over a dark shadow; in the air the ring and the shadow stay on the
/// lane under it and shrink with its height, and once it is high enough to be over a ball the ring opens into four
/// white arcs. A seat somebody plays wears a wider broken ring that turns, and a wedge of its colour hangs over its
/// pin, in front of everything, and rises with it. A pin that lies wears a thin dull ring; one that cannot be knocked
/// down a white ring outside its own and a white outline round its body, blinking as that ends.
/// A ball that waits at the far end lies in a ring that closes on it until the moment it is bowled. From a ball that
/// rolls runs the band it will sweep, as wide as the ball, round every rail it will come off, with chevrons running
/// the way it rolls: bright just ahead of it and faint further on, pale while it is nobody's and in the colour of the
/// seat that kicked it after. Under every ball is its shadow. A seat the band will reach stands in a red ring that
/// closes on its feet as the ball comes; the ring is white for as long as a jump begun now would carry it over.
/// The seat a ball is bowled at: a red and white reticle snaps shut on it. A kick: a ring and a star at the ball in
/// the kicker's colour and an arrow the way it was sent. A pin knocked down: a flash, rays and a ring where it stood,
/// in the colour of the seat that is credited with a line from that seat, pale when it is nobody's doing; the last
/// life, bigger and a red cross. One of the lane's pins: a small star. A ball that just missed: a quick thin ring of
/// dashes; a ball that passed under a jump: gold rings. A ball off a rail: a flash that runs along the rail. A pin
/// set back up: a ring that closes on its spot. The lane's pins racked again: a ring closes on each.
/// PARTY LIGHTS in the effects panel (F1) switches the glow of the rails, which warms with the fastest ball, the
/// lane's lights when three pins go down within a moment, and the winner's column of light; PARTICLES the dust behind
/// a rolling ball, the sparks off a rail, the splinters of a knock and the winner's stars. Everything else is a mark
/// of the game and always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Alley effects" ), Category( "Party" ), Icon( "sports_cricket" ), Order( 99 )]
public sealed class AlleyFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f;
	/// <summary>The rings round a seat's pin, from its middle: its own, the one that says nothing can knock it down, the one of a seat somebody plays; the wedge hangs MarkHigh over its feet; a jump is Leap metres high at its top.</summary>
	public const float FootAt = 0.72f, Shield = 0.93f, Mine = 1.14f, MarkHigh = 2.9f, Leap = 1.9f;
	/// <summary>The lane under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>A seat's ring of dread closes over the last Horizon seconds before a ball is at its body, from DreadFar metres out.</summary>
	public const float Horizon = 0.75f, DreadFar = 1.5f, StrikeWithin = 0.8f;
	public const float BowlSeconds = 0.7f, KickSeconds = 0.55f, KnockSeconds = 0.9f, ChipSeconds = 0.35f, CloseSeconds = 0.35f, ClearSeconds = 0.5f, BankSeconds = 0.4f, SpotSeconds = 0.45f, StrikeSeconds = 1.4f, Longest = 0.9f;
	public const int Hits = 24, Bends = 4, Paths = Alley.Balls * Bends;
	public const float ShowLap = 10f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Pale = new Vector3( 0.8f, 0.8f, 0.86f );
	static readonly Vector3 Ash = new Vector3( 0.42f, 0.42f, 0.47f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: marks nobody plays for, ten seconds long and then again, every seat on its first spot (the models are not moved). 1: a ball waits at the far end from 0.1 and is bowled at seat 1 at 1.2; seat 0, played by somebody, jumps at 2.72 and kicks it to the right at 2.96; it just misses seat 1 at 3.15, knocks down seat 5 at 3.3 (seat 0's doing) and comes off the right rail at 3.68; seat 5 is set back up at 5 and cannot be knocked down until 7. Seat 2 cannot be knocked down until 2. A bigger ball waits from 4.2, is bowled at seat 6 at 5.2 and curves; seat 3 jumps at 6.4 and it passes under at 6.75; it takes seat 6's last life at 6.8, fells one of the lane's pins at 6.86 and seat 7 is toppled at 6.92: a strike. The lane's pins are racked at 8.5. 2: seat 2 wins at 1 second.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one somebody plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public float Warm;            // how fast the fastest rolling ball is 0..1, followed softly
	[Local] public int Handled;           // events of the alley already seen
	[Local] public int HitNext;           // marks so far; mark n is in slot n % Hits
	[Local] public float DownAt;          // Clock a pin last went down
	[Local] public int DownRun;           // pins that went down within StrikeWithin of one another
	[Local] public float StrikeAt;        // Clock of the last strike
	[Local] public float RackedAt;        // Clock the lane's pins were last set back up
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the lane
	[Buffer( Party.Max )] public Vector4[] Foot;      // a seat's pin: x, z, 0 = it stands (-1: not in the round, 1: it lies), 1 = somebody plays it
	[Buffer( Party.Max )] public Vector4[] Air;       // how high it is, 1 = high enough to be over a ball, seconds it still cannot be knocked down
	[Buffer( Party.Max )] public Vector4[] Dread;     // seconds until the soonest ball that would reach it is at its body (9: none), seconds until that ball is past it, the seat the ball is of (-1: nobody), 1 = a jump begun now carries it over
	[Buffer( Alley.Balls )] public Vector4[] Ball;    // x, z, how fast it rolls across and down the lane
	[Buffer( Alley.Balls )] public Vector4[] BallIs;  // 0: none, 1: waiting, 2: rolling; its radius; the seat it is of (-1: nobody); seconds until it is bowled
	[Buffer( Alley.Balls )] public Vector4[] BallWas; // seconds it waits in all, unused, how hard it is pulled to a side now
	[Buffer( Paths )] public Vector4[] Bend;          // ball b's course is Bend[b * Bends ..]: from this many seconds from now (1e9: no such stretch) it is x across, going this fast across, pulled this hard
	[Buffer( Alley.Pins )] public Vector4[] Peg;      // one of the lane's pins: x, z, 1 = it stands
	[Buffer( Hits )] public Vector4[] Hit;            // x, z, the Clock, what (Alley.Bowled .. Close)
	[Buffer( Hits )] public Vector4[] HitIs;          // the seat it is about (-1: none), the seat whose doing it was or whose ball (-1: nobody), how much, 1 = it was the last life (a kick: the ball's radius)
	[Buffer( Hits )] public Vector4[] HitFrom;        // where the seat whose doing it was stood: x, z

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	/// <summary>The colour a mark wears: its seat's, or pale when it is nobody's.</summary>
	static Vector3 Owned( Party party, float owner ) => owner < -0.5f ? Pale : Seat( party, Whole( owner ) );
	static bool Passes( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		return along > 0f && dot( hub, hub ) - along * along < r * r;
	}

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
	/// <summary>How far a spot is from the stretch a to b, how far along it (0..1), and how long the stretch is.</summary>
	static Vector3 Along( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		float span = max( dot( ab, ab ), 1e-6f ), s = clamp( dot( p - a, ab ) / span, 0f, 1f );
		return new Vector3( length( p - a - ab * s ), s, sqrt( span ) );
	}

	static Vector2 Unit( Vector2 v ) => v / max( length( v ), 1e-4f );
	/// <summary>A ring painted over its dark outline.</summary>
	static Vector3 Ringed( Vector3 col, Vector3 paint, float off, float wide, float much, float soft )
	{
		col = mix( col, Ink, 0.75f * much * Line( off, wide + 0.06f, soft ) );
		return mix( col, paint, much * Line( off, wide, soft ) );
	}

	/// <summary>Seconds until a ball x across, going v across and pulled a, is at a rail `lim` from the lane's middle (1e9: never).</summary>
	static float Reach( float x, float v, float a, float lim )
	{
		float soonest = 1e9f;
		for ( int s = 0; s < 2; s++ )
		{
			float rail = s == 0 ? lim : -lim, c = x - rail, tau = -1f;
			if ( abs( a ) < 1e-4f ) { if ( abs( v ) > 1e-4f ) tau = -c / v; }
			else
			{
				float disc = v * v - 2f * a * c;
				if ( disc >= 0f )
				{
					float root = sqrt( disc ), one = (-v - root) / a, two = (-v + root) / a, lo = min( one, two ), hi = max( one, two );
					tau = lo > 1e-4f && (v + a * lo) * rail > 0f ? lo : hi;
				}
			}
			if ( tau > 1e-4f && (v + a * tau) * rail > 0f ) soonest = min( soonest, tau );
		}
		return soonest;
	}

	/// <summary>For pictures: a ball x across, going v across and pulled a, `tau` seconds on between the rails: where it is across, how fast it goes across, how hard it is still pulled.</summary>
	static Vector3 Carried( float x, float v, float a, float lim, float tau )
	{
		for ( int i = 0; i < 3; i++ )
		{
			float met = Reach( x, v, a, lim );
			if ( met < tau ) { float fast = v + a * met; x = clamp( x + v * met + 0.5f * a * met * met, -lim, lim ); v = -fast * Alley.Rail; a = 0f; tau -= met; }
			else { x += v * tau + 0.5f * a * tau * tau; v += a * tau; tau = 0f; }
		}
		return new Vector3( x, v, a );
	}

	void Marked( int slot, int what, Vector2 at, float when, float seat, float by, float much, float extra, Vector2 from )
	{
		Hit[slot] = new Vector4( at.x, at.y, when, what );
		HitIs[slot] = new Vector4( seat, by, much, extra );
		HitFrom[slot] = new Vector4( from.x, from.y, 0f, 0f );
	}

	void Noted( int what, Vector2 at, float when, float seat, float by, float much, float extra, Vector2 from )
	{
		int slot = HitNext % Hits;
		HitNext++;
		Marked( slot, what, at, when, seat, by, much, extra, from );
	}

	/// <summary>A pin went down: the third within StrikeWithin of one another is a strike.</summary>
	void Downed( float when )
	{
		DownRun = when - DownAt < StrikeWithin ? DownRun + 1 : 1;
		DownAt = when;
		if ( DownRun == 3 ) StrikeAt = when;
	}

	/// <summary>Where ball b is across the lane `ahead` seconds from now, and how fast it goes across then.</summary>
	Vector2 Course( int b, float ahead )
	{
		var seg = Bend[b * Bends];
		for ( int i = 1; i < Bends; i++ ) { var next = Bend[b * Bends + i]; if ( next.x <= ahead ) seg = next; }
		float tau = ahead - seg.x;
		return new Vector2( seg.y + seg.z * tau + 0.5f * seg.w * tau * tau, seg.z + seg.w * tau );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var alley = Scene.First<Alley>();
		bool here = party.IsValid() && party.Floor == Party.Alley && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !alley.IsValid() || !alley.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		if ( !Live || alley.Round != Round )
		{
			Live = true; Round = alley.Round; Began = Now; before = Now; Handled = 0; HitNext = 0; DownAt = -100f; DownRun = 0; StrikeAt = -100f; RackedAt = -100f; Winner = -1; WonAt = -100f; Warm = 0f;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitFrom[i] = Vector4.Zero; }
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Alley );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		float t = Now - Began;
		int show = TestShow;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		var s0 = Alley.SpawnAt( 0 ); var s1 = Alley.SpawnAt( 1 ); var s3 = Alley.SpawnAt( 3 ); var s5 = Alley.SpawnAt( 5 ); var s6 = Alley.SpawnAt( 6 ); var s7 = Alley.SpawnAt( 7 );
		float r0 = 1.4f, r1 = 1.9f, lim0 = Alley.Wide - 0.5f * r0, lim1 = Alley.Wide - 0.5f * r1, fast0 = 9f, fast1 = 13f, pull1 = -1.5f;
		float kickAt = 1.2f + (s0.y + 0.2f - Alley.Far) / fast0, side0 = (s1.x + 2f) / ((s1.y - Alley.Far) / fast0), kickX = -2f + side0 * (kickAt - 1.2f), kicked = fast0 * Alley.Quickens;
		float railAt = kickAt + (lim0 - kickX) / Alley.Kick, takes1 = (s6.y - Alley.Far) / fast1, side1 = (s6.x - 3f) / takes1 - 0.5f * pull1 * takes1;
		if ( show > 0 )
		{
			StrikeAt = show == 1 && t >= 6.92f ? lapAt + 6.92f : -100f;
			RackedAt = show == 1 && t >= 8.5f ? lapAt + 8.5f : -100f;
			Winner = show == 2 && t >= 1f ? 2 : -1; WonAt = lapAt + 1f;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitFrom[i] = Vector4.Zero; }
			for ( int b = 0; b < Alley.Balls; b++ ) { Ball[b] = Vector4.Zero; BallIs[b] = new Vector4( 0f, 0f, -1f, 0f ); BallWas[b] = Vector4.Zero; }
			for ( int p = 0; p < Alley.Pins; p++ ) { var stand = Alley.SpotAt( min( Party.Max + p, Alley.Spots - 1 ) ); Peg[p] = new Vector4( stand.x, stand.y, show == 1 && p < 2 ? 1f : 0f, 0f ); }
			if ( show == 1 )
			{
				if ( t >= 0.1f && t < 1.2f ) { Ball[0] = new Vector4( -2f, Alley.Far, 0f, 0f ); BallIs[0] = new Vector4( 1f, r0, -1f, 1.2f - t ); BallWas[0] = new Vector4( 1.1f, 0f, 0f, 0f ); }
				else if ( t >= 1.2f && t < kickAt ) { Ball[0] = new Vector4( -2f + side0 * (t - 1.2f), Alley.Far + fast0 * (t - 1.2f), side0, fast0 ); BallIs[0] = new Vector4( 2f, r0, -1f, 0f ); }
				else if ( t >= kickAt && t < kickAt + 1.04f )
				{
					var went = Carried( kickX, Alley.Kick, 0f, lim0, t - kickAt );
					Ball[0] = new Vector4( went.x, s0.y + 0.2f + kicked * (t - kickAt), went.y, kicked ); BallIs[0] = new Vector4( 2f, r0, 0f, 0f );
				}
				if ( t >= 4.2f && t < 5.2f ) { Ball[1] = new Vector4( 3f, Alley.Far, 0f, 0f ); BallIs[1] = new Vector4( 1f, r1, -1f, 5.2f - t ); BallWas[1] = new Vector4( 1f, 0f, 0f, 0f ); }
				else if ( t >= 5.2f && t < 7.23f )
				{
					var went = Carried( 3f, side1, pull1, lim1, t - 5.2f );
					Ball[1] = new Vector4( went.x, Alley.Far + fast1 * (t - 5.2f), went.y, fast1 ); BallIs[1] = new Vector4( 2f, r1, -1f, 0f ); BallWas[1] = new Vector4( 0f, 0f, went.z, 0f );
				}
				if ( t >= 1.2f ) Marked( 0, Alley.Bowled, s1, lapAt + 1.2f, 1f, -1f, fast0, 0f, s1 );
				if ( t >= kickAt ) Marked( 1, Alley.Kicked, new Vector2( kickX, s0.y + 0.2f ), lapAt + kickAt, 0f, 0f, 1f, r0, s0 );
				if ( t >= 3.15f ) Marked( 2, Alley.Close, s1, lapAt + 3.15f, 1f, 0f, 0.3f, 0f, s1 );
				if ( t >= 3.3f ) Marked( 3, Alley.Struck, s5, lapAt + 3.3f, 5f, 0f, 2f, 0f, s0 );
				if ( t >= railAt ) Marked( 4, Alley.Railed, new Vector2( lim0, s0.y + 0.2f + kicked * (railAt - kickAt) ), lapAt + railAt, -1f, 0f, 12f, 0f, s0 );
				if ( t >= 5f ) Marked( 5, Alley.Stood, s5, lapAt + 5f, 5f, -1f, 2f, 0f, s5 );
				if ( t >= 5.2f ) Marked( 6, Alley.Bowled, s6, lapAt + 5.2f, 6f, -1f, fast1, 0f, s6 );
				if ( t >= 6.75f ) Marked( 7, Alley.Cleared, s3, lapAt + 6.75f, 3f, -1f, 0.3f, 0f, s3 );
				if ( t >= 6.8f ) Marked( 8, Alley.Struck, s6, lapAt + 6.8f, 6f, -1f, 0f, 1f, s6 );
				if ( t >= 6.86f ) Marked( 9, Alley.Felled, new Vector2( -4.6f, 8.6f ), lapAt + 6.86f, -1f, -1f, 11f, 0f, s6 );
				if ( t >= 6.92f ) Marked( 10, Alley.Toppled, s7, lapAt + 6.92f, 7f, -1f, 2f, 0f, s7 );
			}
		}
		else
		{
			int next = alley.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Alley.Events );
			for ( int e = 0; e < Alley.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = alley.Event[n % Alley.Events]; var about = alley.EventIs[n % Alley.Events];
				var where = new Vector2( ev.x, ev.y );
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), orb = clamp( Whole( about.y ), 0, Alley.Balls - 1 ), other = Whole( about.z ), by = clamp( other, 0, Party.Max - 1 );
				var doer = other >= 0 ? new Vector2( party.At[by].x, party.At[by].z ) : where;
				if ( what == Alley.Bowled && about.x > -0.5f ) Noted( Alley.Bowled, new Vector2( party.At[seat].x, party.At[seat].z ), ev.z, seat, -1f, about.w, 0f, where );
				else if ( what == Alley.Struck || what == Alley.Toppled ) { Noted( what, where, ev.z, seat, other >= 0 ? other : -1f, about.w, 0f, doer ); Downed( ev.z ); }
				else if ( what == Alley.Felled ) { Noted( Alley.Felled, where, ev.z, -1f, other >= 0 ? other : -1f, about.w, 0f, doer ); Downed( ev.z ); }
				else if ( what == Alley.Gone ) { int last = (HitNext + Hits - 1) % Hits; HitIs[last] = new Vector4( HitIs[last].x, HitIs[last].y, HitIs[last].z, 1f ); }
				else if ( what == Alley.Close || what == Alley.Cleared ) Noted( what, where, ev.z, seat, other >= 0 ? other : -1f, about.w, 0f, where );
				else if ( what == Alley.Kicked ) Noted( Alley.Kicked, where, ev.z, seat, seat, about.w, alley.OrbIs[orb].y, where );
				else if ( what == Alley.Railed ) Noted( Alley.Railed, where, ev.z, -1f, about.x, about.w, 0f, where );
				else if ( what == Alley.Stood ) Noted( Alley.Stood, where, ev.z, seat, -1f, about.w, 0f, where );
				else if ( what == Alley.Racked ) RackedAt = ev.z;
				else if ( what == Alley.Won ) { Winner = seat; WonAt = ev.z; }
			}
			Handled = next;
			for ( int b = 0; b < Alley.Balls; b++ )
			{
				var its = alley.OrbIs[b]; var of = alley.OrbOf[b];
				Ball[b] = alley.Orb[b];
				BallIs[b] = new Vector4( its.x, its.y, of.x - 1f, max( its.z - Now, 0f ) );
				BallWas[b] = new Vector4( Alley.WaitOf( Whole( of.z ) ), 0f, its.x > 1.5f ? its.w : 0f, 0f );
			}
			for ( int p = 0; p < Alley.Pins; p++ ) Peg[p] = new Vector4( alley.Pin[p].x, alley.Pin[p].y, alley.PinIs[p].x > 0.5f && alley.PinIs[p].x < 1.5f ? 1f : 0f, 0f );
		}
		float fastest = 0f;
		for ( int b = 0; b < Alley.Balls; b++ )
		{
			bool rolls = BallIs[b].x > 1.5f;
			float lim = Alley.Wide - 0.5f * BallIs[b].y, x = Ball[b].x, v = Ball[b].z, a = BallWas[b].z, since = 0f;
			if ( rolls ) fastest = max( fastest, length( new Vector2( Ball[b].z, Ball[b].w ) ) );
			for ( int i = 0; i < Bends; i++ )
			{
				Bend[b * Bends + i] = new Vector4( rolls && since < 1e8f ? since : 1e9f, x, v, a );
				float met = rolls ? Reach( x, v, a, lim ) : 1e9f;
				if ( met > 1e8f ) { since = 1e9f; continue; }
				float into = v + a * met;
				x = clamp( x + v * met + 0.5f * a * met * met, -lim, lim ); v = -into * Alley.Rail; a = 0f; since += met;
			}
		}
		Warm += (clamp( fastest / Alley.SpeedMost, 0f, 1f ) - Warm) * min( dt * 4f, 1f );
		float spring = sqrt( Alley.JumpSpeed * Alley.JumpSpeed - 2f * Alley.Gravity * Alley.Clear ), riseAt = (Alley.JumpSpeed - spring) / Alley.Gravity, fallAt = (Alley.JumpSpeed + spring) / Alley.Gravity;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && alley.Life[k].x > 0f && Intact, lies = alley.Away( k );
			var at = new Vector2( party.At[k].x, party.At[k].z );
			float high = alley.Hop[k].x, spared = max( alley.Life[k].y - Now, 0f );
			bool human = party.Bot[k] == 0 || TestView == k + 1;
			if ( show > 0 )
			{
				at = Alley.SpawnAt( k ); there = Intact; lies = false; high = 0f; spared = 0f; human = k == 0 || TestView == k + 1;
				if ( show == 1 )
				{
					float hop = k == 0 ? t - 2.72f : k == 3 ? t - 6.4f : -1f;
					if ( hop > 0f ) high = max( Alley.JumpSpeed * hop - 0.5f * Alley.Gravity * hop * hop, 0f );
					if ( k == 2 ) spared = max( 2f - t, 0f );
					if ( k == 5 && t >= 3.3f && t < 5f ) { lies = true; at += new Vector2( 1.6f, 2.2f ) * Ease( (t - 3.3f) / 0.8f ); }
					if ( k == 5 && t >= 5f ) spared = max( 7f - t, 0f );
					if ( k == 6 && t >= 6.8f ) there = false;
					if ( k == 7 && t >= 6.92f ) { lies = true; at += new Vector2( 1.2f, 1.4f ) * Ease( (t - 6.92f) / 0.8f ); }
				}
				if ( show == 2 && k != 2 && t >= 1f ) there = false;
			}
			Foot[k] = new Vector4( at.x, at.y, !there ? -1f : lies ? 1f : 0f, human ? 1f : 0f );
			Air[k] = new Vector4( high, high > Alley.Clear ? 1f : 0f, spared, 0f );
			var dread = new Vector4( 9f, 9f, -1f, 0f );
			for ( int b = 0; b < Alley.Balls; b++ )
			{
				float reach = BallIs[b].y + Alley.Body, down = Ball[b].w;
				if ( !there || lies || spared > 0f || Winner >= 0 || BallIs[b].x < 1.5f || down < 0.5f ) continue;
				float mid = (at.y - Ball[b].y) / down;
				if ( mid < -reach / down || mid > Horizon + 1f ) continue;
				float across = at.x - Course( b, max( mid, 0f ) ).x;
				if ( abs( across ) >= reach ) continue;
				float chord = sqrt( reach * reach - across * across ) / down, into = mid - chord, past = mid + chord;
				if ( past < 0f || into >= dread.x ) continue;
				dread = new Vector4( into, past, BallIs[b].z, into > riseAt && past < fallAt ? 1f : 0f );
			}
			Dread[k] = dread;
		}
	}

	/// <summary>The lane's own lights: the rails' glow, which warms with the fastest ball, and a strike: the lane flashes, lights run down both rails and a bar of light down the lane.</summary>
	Vector3 Laned( Vector3 col, Vector2 xz, float soft )
	{
		if ( !Glowing ) return col;
		float back = Alley.Wide - abs( xz.x );
		if ( Warm > 0.02f && back < 1.4f )
		{
			float fall = 1f - back / 1.4f, beat = 0.5f + 0.5f * sin( Now * (3f + 10f * Warm) );
			col = mix( col, mix( Amber, White, 0.4f * smoothstep( 0.7f, 1f, Warm ) ), (0.18f * Warm * Warm + 0.07f * Warm * beat) * fall * fall );
		}
		float age = Now - StrikeAt;
		if ( age < 0f || age >= StrikeSeconds ) return col;
		float gone = 1f - age / StrikeSeconds, chase = step( 0.5f, fract( xz.y * 0.3f - age * 5f ) ), front = Alley.Far + (Alley.Back + Alley.Pit - Alley.Far) * Ease( age / 0.6f );
		col = mix( col, White, 0.2f * exp( -age * 7f ) );
		if ( back < 1.1f ) col = mix( col, mix( Gold * 1.6f, White, chase ), gone * (1f - back / 1.1f) * (0.35f + 0.65f * chase) );
		col = mix( col, Gold * 1.4f, 0.25f * gone * smoothstep( front - 5f, front, xz.y ) * step( xz.y, front ) );
		return mix( col, White, min( 2f * gone, 1f ) * Line( xz.y - front, max( 0.16f, soft ), soft ) );
	}

	/// <summary>A ball that waits at the far end, `g` from it: its shadow, and the ring that closes on it until it is bowled.</summary>
	Vector3 Waited( Vector3 col, Vector2 g, int b, float soft )
	{
		float gap = length( g ), r = BallIs[b].y, left = BallIs[b].w, s = clamp( left / max( BallWas[b].x, 0.1f ), 0f, 1f );
		if ( gap > r + 4f ) return col;
		float at = r + 0.3f + 2.4f * s, thick = max( 0.12f + 0.1f * (1f - s), 1.5f * soft ), blink = left < 0.3f ? step( 0.5f, fract( Now * 10f ) ) : 0f;
		col = mix( col, Ink, 0.65f * Disk( gap, r * 1.05f, r * 0.3f ) );
		col = mix( col, mix( Cream, Warn * 1.3f, 1f - s ), (0.08f + 0.2f * (1f - s)) * Disk( gap, at, soft ) * step( r, gap ) );
		col = Ringed( col, Pale * 0.7f, gap - r - 0.3f, max( 0.05f, soft ), 0.8f, soft );
		return Ringed( col, mix( mix( Cream, Warn * 1.4f, 1f - s ), White, blink ), gap - at, thick, 1f, soft );
	}

	/// <summary>A ball that rolls: the band it will sweep, round every rail, with chevrons running the way it rolls, bright just ahead of it and faint further on; its shadow; the dust behind it.</summary>
	Vector3 Coursed( Vector3 col, Vector3 paint, Vector2 xz, int b, float soft )
	{
		var at = new Vector2( Ball[b].x, Ball[b].y ); var go = new Vector2( Ball[b].z, Ball[b].w );
		var g = xz - at;
		float r = BallIs[b].y, down = max( go.y, 0.5f ), ahead = g.y / down, gap = length( g );
		if ( ahead > 0f )
		{
			var on = Course( b, ahead );
			float lean = on.y / down, wide = r * sqrt( 1f + lean * lean ), off = abs( xz.x - on.x );
			if ( off < wide + 0.4f )
			{
				float flown = ahead * down, fade = (0.3f + 0.7f * exp( -ahead / 0.45f )) * smoothstep( r * 0.5f, r, flown ), edge = max( 0.07f + 0.06f * exp( -ahead / 0.3f ), soft );
				float chevron = step( fract( (flown + off * 0.9f) / 1.7f - Now * 2.2f ), 0.2f );
				col = mix( col, paint * 1.5f, 0.17f * fade * Disk( off, wide, soft ) );
				col = mix( col, mix( paint * 1.6f, White, 0.3f ), 0.55f * fade * chevron * Disk( off, wide - 0.2f, soft ) );
				col = Ringed( col, mix( paint * 1.6f, White, 0.25f ), off - wide, edge, fade, soft );
			}
		}
		if ( gap > r + 4f ) return col;
		col = mix( col, Ink, 0.7f * Disk( gap, r * 1.05f, r * 0.3f ) );
		if ( !Sparkle ) return col;
		var way = Unit( go );
		float behind = -dot( g, way ), across = g.x * way.y - g.y * way.x;
		if ( behind < r * 0.5f || behind > r + 3f || abs( across ) > r ) return col;
		float s = (behind - r * 0.5f) / (3f + r * 0.5f), slim = 1f - across * across / (r * r);
		float speck = Random.Float( Random.Hash( (uint)(int)(xz.x * 7f + 300f), (uint)(int)(xz.y * 7f + 300f + floor( Now * 14f ) * 13f) ) );
		col = mix( col, Cream, 0.14f * (1f - s) * slim );
		return mix( col, White, 0.8f * (1f - s) * slim * step( 0.9f, speck ) );
	}

	/// <summary>Everything a seat's pin wears on the lane, `f` from under its middle: its shadow and its ring, which shrink as it rises and open once it is over a ball, the ring of dread, the ring that says nothing can knock it down and the ring of a seat somebody plays.</summary>
	Vector3 Seated( Vector3 col, Vector3 tint, Vector2 f, int k, float soft )
	{
		float away = length( f ), high = Air[k].x, lift = clamp( high / Leap, 0f, 1f ), r = FootAt * (1f - 0.42f * lift);
		bool human = Foot[k].w > 0.5f, over = Air[k].y > 0.5f, spared = Air[k].z > 0f, lies = Foot[k].z > 0.5f;
		var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
		float turn = fract( atan( q.x, q.y ) / Tau );
		if ( k == Winner ) return Ringed( col, mix( Gold * 1.4f, White, 0.5f + 0.5f * sin( Now * 8f ) ), away - FootAt, 0.11f, 1f, soft );
		col = mix( col, Ink, (lies ? 0.25f : 0.55f - 0.2f * lift) * Disk( away, 0.5f * (1f - 0.4f * lift), 0.16f ) );
		if ( human && away < Mine + 0.5f )
		{
			float wider = Mine + 0.06f * sin( Now * 5f ), arc = step( 0.14f, fract( turn * 4f + Now * 0.25f ) ), dim = lies ? 0.5f : 1f;
			col = mix( col, tint * 1.5f, 0.1f * dim * Disk( away, wider, soft ) );
			col = Ringed( col, tint * 1.7f, away - wider, max( 0.1f, soft ), arc * dim, soft );
			col = mix( col, White, arc * dim * (0.6f + 0.4f * sin( Now * 5f )) * Line( away - wider, max( 0.035f, 0.5f * soft ), soft ) );
		}
		if ( lies ) return Ringed( col, mix( tint * 0.5f, Ash * 0.6f, 0.5f ), away - FootAt, max( 0.05f, soft ), 0.8f, soft );
		float until = Dread[k].x;
		if ( until < Horizon && high < 0.01f && away < FootAt + DreadFar + 0.6f )
		{
			bool jump = Dread[k].w > 0.5f;
			float at = FootAt + 0.12f + DreadFar * clamp( until / Horizon, 0f, 1f ), thick = max( jump ? 0.14f : 0.07f, soft );
			var paint = jump ? White : mix( Warn * 1.4f, White, until < 0.05f ? step( 0.5f, fract( Now * 12f ) ) : 0f );
			if ( jump ) col = mix( col, White, 0.18f * Disk( away, at, soft ) );
			col = Ringed( col, paint, away - at, thick, 1f, soft );
		}
		float gaps = over ? step( 0.3f, fract( turn * 4f + 0.15f ) ) : 1f, wide = max( (human ? 0.1f : 0.085f) + (over ? 0.04f : 0f), soft );
		col = Ringed( col, over ? mix( tint * 1.7f, White, 0.75f ) : tint * 1.5f, away - r, wide, gaps, soft );
		if ( !spared ) return col;
		float fading = Air[k].z < 0.6f ? step( 0.5f, fract( Now * 8f ) ) : 1f;
		col = mix( col, Ink, 0.6f * fading * Line( away - Shield, 0.09f, soft ) );
		return mix( col, White, fading * Line( away - Shield, max( 0.045f, 0.8f * soft ), soft ) );
	}

	/// <summary>The seat a ball was just bowled at, `g` from it: a red and white reticle that snaps shut on it.</summary>
	Vector3 Targeted( Vector3 col, Vector2 g, float age, float soft )
	{
		float gap = length( g ), gone = 1f - age / BowlSeconds;
		if ( gap > 5f ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float at = Mine + 0.3f + 2.6f * (1f - Ease( age / 0.2f )), thick = max( 0.12f, soft ), bar = min( abs( q.x ), abs( q.y ) );
		var paint = mix( Warn * 1.5f, White, step( 0.5f, fract( age * 9f ) ) );
		col = mix( col, Warn, 0.25f * gone * Disk( gap, at, soft ) );
		col = Ringed( col, paint, gap - at, thick, min( 2f * gone, 1f ), soft );
		float tick = step( at + 0.1f, gap ) * step( gap, at + 0.9f );
		return Ringed( col, paint, bar, max( 0.09f, soft ), min( 2f * gone, 1f ) * tick, soft );
	}

	/// <summary>A kick, `g` from where the ball was: a flash and a ring round the ball in the kicker's colour, and an arrow the way it was sent.</summary>
	Vector3 Booted( Vector3 col, Vector3 tint, Vector2 g, float age, float way, float r, float soft )
	{
		float gap = length( g ), gone = 1f - age / KickSeconds, side = way < 0f ? -1f : 1f;
		if ( gap > r + 8f ) return col;
		float at = r + 0.2f + 2.6f * Ease( age / 0.3f ), thick = max( 0.1f + 0.1f * gone, soft );
		col = mix( col, mix( tint * 1.6f, White, 0.5f ), 0.55f * exp( -age * 10f ) * Disk( gap, r + 1.4f, 0.5f ) );
		col = Ringed( col, mix( tint * 1.7f, White, 0.4f ), gap - at, thick, gone, soft );
		float along = g.x * side, reach = r + 1.2f + 4.6f * Ease( age / 0.22f ), tip = reach - along, shown = min( 2f * gone, 1f );
		if ( along < r * 0.7f || tip < 0f || abs( g.y ) > 1.3f ) return col;
		float shaft = tip > 1.1f ? Line( g.y, 0.2f, soft ) : 0f, barb = tip <= 1.1f ? Line( g.y, 0.75f * tip, soft ) : 0f, rails = tip > 1.6f && along > r ? Line( abs( g.y ) - 0.75f, 0.07f, soft ) * (1f - along / reach) : 0f;
		float outline = tip > 1.1f ? Line( g.y, 0.27f, soft ) : Line( g.y, 0.75f * tip + 0.08f, soft );
		col = mix( col, Ink, 0.75f * shown * outline );
		col = mix( col, mix( tint * 1.7f, White, 0.35f + 0.4f * exp( -age * 8f ) ), shown * max( shaft, barb ) );
		return mix( col, tint * 1.6f, shown * rails );
	}

	/// <summary>A seat knocked down, `age` seconds after: the lane's flash, the line from the seat that is credited and the ring round that seat, the burst of rays and the ring where the pin stood; nobody's doing, pale; the last life, bigger and a red cross.</summary>
	Vector3 Burst( Vector3 col, Vector3 paint, Vector2 xz, int i, float age, float soft )
	{
		var at = new Vector2( Hit[i].x, Hit[i].y );
		var g = xz - at;
		bool credited = HitIs[i].y > -0.5f, last = HitIs[i].w > 0.5f;
		float gap = length( g ), big = last ? 1.6f : 1f, gone = 1f - age / KnockSeconds;
		col = mix( col, paint * 1.5f, (last ? 0.12f : 0.07f) * exp( -age * 9f ) );
		if ( credited )
		{
			var doer = new Vector2( HitFrom[i].x, HitFrom[i].y );
			var on = Along( xz, doer, at );
			float shown = (1f - smoothstep( 0.45f, 0.85f, age )) * step( on.y, Ease( age / 0.18f ) ), wide = max( 0.1f + 0.12f * exp( -age * 6f ), soft );
			if ( on.x < 0.8f ) col = Ringed( col, mix( paint * 1.7f, White, exp( -age * 5f ) ), on.x, wide, shown, soft );
			float about = length( xz - doer ), pop = Mine + 0.25f + 0.9f * Ease( age / 0.4f );
			if ( about < 3.5f ) col = Ringed( col, mix( paint * 1.7f, White, 0.3f ), about - pop, max( 0.1f, soft ), gone, soft );
		}
		if ( gap > 10f * big ) return col;
		col = mix( col, White, 0.9f * exp( -age * 8f ) * Disk( gap, 1.3f * big, 0.4f ) );
		float count = last ? 8f : 6f, rays = smoothstep( 0.8f, 0.97f, abs( sin( count * atan( g.x, g.y ) + i ) ) ) * step( 0.5f, gap ) * Disk( gap, 1f + (last ? 7.5f : 4.5f) * Ease( age / 0.3f ), soft ) * (1f - smoothstep( 0.25f, 0.7f, age ));
		col = mix( col, mix( paint * 1.7f, White, exp( -age * 6f ) ), rays );
		col = Ringed( col, mix( paint * 1.7f, White, 0.4f ), gap - 0.6f - 3f * big * Ease( age / 0.45f ), max( 0.1f * big, soft ), gone, soft );
		if ( !last ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f, inside = Disk( gap, 0.5f + 1.2f * Ease( age / 0.12f ), soft ), fade = 1f - smoothstep( KnockSeconds - 0.3f, KnockSeconds, age );
		col = mix( col, Ink, 0.9f * fade * inside * Line( bar, 0.25f, soft ) );
		return mix( col, mix( White, Warn * 1.3f, smoothstep( 0.1f, 0.4f, age ) ), fade * inside * Line( bar, max( 0.15f, soft ), soft ) );
	}

	/// <summary>One of the lane's pins knocked down, `g` from where it stood: a flash, short rays and a ring, bigger the faster it flew.</summary>
	Vector3 Chipped( Vector3 col, Vector3 paint, Vector2 g, float age, float fast, int slot, float soft )
	{
		float gap = length( g ), much = clamp( fast / Alley.SpeedMost, 0.25f, 1f ), gone = 1f - age / ChipSeconds;
		if ( gap > 5f ) return col;
		col = mix( col, White, 0.8f * exp( -age * 12f ) * Disk( gap, 0.5f + 0.7f * much, 0.3f ) );
		float rays = smoothstep( 0.8f, 0.97f, abs( sin( 3f * atan( g.x, g.y ) + slot ) ) ) * step( 0.3f, gap ) * Disk( gap, 0.5f + (1f + 2.2f * much) * Ease( age / 0.2f ), soft ) * (1f - smoothstep( 0.1f, 0.3f, age ));
		col = mix( col, mix( paint * 1.7f, White, exp( -age * 8f ) ), rays );
		return Ringed( col, mix( paint * 1.6f, White, 0.5f ), gap - 0.4f - (0.7f + 1.5f * much) * Ease( age / 0.25f ), max( 0.05f + 0.05f * much, soft ), gone, soft );
	}

	/// <summary>A ball that just missed a pin, `g` from the pin: a quick thin ring of dashes that flies out.</summary>
	Vector3 Shaved( Vector3 col, Vector2 g, float age, float soft )
	{
		float gap = length( g ), s = age / CloseSeconds;
		if ( gap > 3f ) return col;
		float dash = step( abs( fract( atan( g.x, g.y ) / Tau * 10f ) - 0.5f ), 0.3f ), at = FootAt + 0.25f + 1.1f * Ease( s );
		col = mix( col, White, 0.35f * exp( -age * 16f ) * Disk( gap, FootAt + 0.5f, 0.3f ) );
		return Ringed( col, White, gap - at, max( 0.07f * (1f - 0.5f * s), soft ), (1f - s) * dash, soft );
	}

	/// <summary>A ball that passed under a jump, `g` from under the seat: two gold rings and a crown of dashes in the seat's colour.</summary>
	Vector3 Leapt( Vector3 col, Vector3 tint, Vector2 g, float age, float soft )
	{
		float gap = length( g ), s = age / ClearSeconds, gone = 1f - s;
		if ( gap > 4.5f ) return col;
		var gold = mix( Gold * 1.6f, White, 0.5f + 0.5f * sin( age * 40f ) );
		float dash = step( abs( fract( atan( g.x, g.y ) / Tau * 12f ) - 0.5f ), 0.22f ), spoke = step( FootAt + 0.3f + 1.2f * Ease( s ), gap ) * step( gap, FootAt + 0.9f + 2.2f * Ease( s ) );
		col = mix( col, Gold * 1.4f, 0.3f * exp( -age * 9f ) * Disk( gap, FootAt + 1.2f, 0.4f ) );
		col = mix( col, mix( tint * 1.7f, White, 0.3f ), gone * dash * spoke );
		col = Ringed( col, gold, gap - FootAt - 0.2f - 1.9f * Ease( s ), max( 0.11f * (1f - 0.4f * s), soft ), gone, soft );
		if ( age < 0.1f ) return col;
		return Ringed( col, gold, gap - FootAt - 0.2f - 1.9f * Ease( (age - 0.1f) / ClearSeconds ), max( 0.06f, soft ), gone, soft );
	}

	/// <summary>A ball off a rail at a spot, `age` seconds after: a flash on the rail there that runs both ways along it, and sparks into the lane.</summary>
	Vector3 Banked( Vector3 col, Vector3 paint, Vector2 xz, Vector2 at, float age, float fast, int slot, float soft )
	{
		float side = at.x < 0f ? -1f : 1f;
		var g = xz - new Vector2( side * Alley.Wide, at.y );
		float gap = length( g ), much = clamp( fast / Alley.SpeedMost, 0.25f, 1f ), gone = 1f - age / BankSeconds, back = Alley.Wide - abs( xz.x ), run = abs( g.y );
		if ( gap > 8f ) return col;
		col = mix( col, mix( paint * 1.6f, White, 0.6f ), (0.5f + 0.4f * much) * exp( -age * 9f ) * Disk( gap, 1f + 1.6f * much, 0.5f ) );
		col = Ringed( col, mix( paint * 1.6f, White, 0.5f ), gap - 0.4f - (1f + 2.2f * much) * Ease( age / 0.25f ), max( 0.06f + 0.06f * much, soft ), gone, soft );
		col = mix( col, White, gone * step( run, (1.5f + 5f * much) * Ease( age / BankSeconds ) ) * Line( back - 0.14f, 0.12f + 0.08f * much, soft ) );
		if ( !Sparkle || gap < 0.5f ) return col;
		float spoke = atan( g.y, -g.x * side ) / Tau * 18f, luck = Random.Float( Random.Hash( (uint)((int)floor( spoke ) + 64), (uint)(slot + 7) ) );
		float from = 0.5f + (1.5f + 4.5f * luck * much) * Ease( age / BankSeconds ), s = (gap - from) / (0.5f + 1.3f * luck), off = abs( fract( spoke ) - 0.5f ) * gap * Tau / 18f;
		if ( s > 0f && s < 1f ) col = mix( col, mix( Amber, White, s ), gone * Line( off, max( 0.03f + 0.04f * s, 0.7f * soft ), soft ) );
		return col;
	}

	/// <summary>A pin set back up on a spot, `gap` from it: the last of the ring that closed on it, and a flash.</summary>
	Vector3 Respotted( Vector3 col, Vector3 paint, float gap, float age, float soft )
	{
		if ( gap > 3.4f ) return col;
		float gone = 1f - age / SpotSeconds, at = FootAt + 2.4f * (1f - Ease( age / (SpotSeconds * 0.6f) ));
		col = mix( col, White, 0.6f * exp( -age * 9f ) * Disk( gap, FootAt + 0.4f, 0.3f ) );
		return Ringed( col, mix( paint * 1.6f, White, 0.5f ), gap - at, max( 0.08f, soft ), gone, soft );
	}

	/// <summary>Everything the lane wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		var party = Scene.First<Party>();
		col = Laned( col, xz, soft );
		for ( int b = 0; b < Loop.Rolled( Alley.Balls ); b++ )
		{
			if ( BallIs[b].x < 0.5f ) continue;
			if ( BallIs[b].x < 1.5f ) col = Waited( col, xz - new Vector2( Ball[b].x, Ball[b].y ), b, soft );
			else col = Coursed( col, Owned( party, BallIs[b].z ), xz, b, soft );
		}
		float racked = Now - RackedAt;
		if ( racked >= 0f && racked < SpotSeconds )
		{
			for ( int p = 0; p < Loop.Rolled( Alley.Pins ); p++ )
			{
				if ( Peg[p].z < 0.5f ) continue;
				col = Respotted( col, Pale, length( xz - new Vector2( Peg[p].x, Peg[p].y ) ), racked, soft );
			}
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			if ( Foot[k].z < -0.5f || dot( f, f ) > 14f ) continue;
			col = Seated( col, Seat( party, k ), f, k, soft );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			if ( age < 0f || age >= Longest ) continue;
			int what = Whole( Hit[i].w ), seat = Whole( HitIs[i].x );
			var at = new Vector2( Hit[i].x, Hit[i].y );
			var paint = Owned( party, HitIs[i].y );
			if ( what == Alley.Bowled && age < BowlSeconds ) col = Targeted( col, xz - at, age, soft );
			else if ( what == Alley.Kicked && age < KickSeconds ) col = Booted( col, Seat( party, seat ), xz - at, age, HitIs[i].z, HitIs[i].w, soft );
			else if ( what == Alley.Struck || what == Alley.Toppled ) col = Burst( col, paint, xz, i, age, soft );
			else if ( what == Alley.Felled && age < ChipSeconds ) col = Chipped( col, paint, xz - at, age, HitIs[i].z, i, soft );
			else if ( what == Alley.Close && age < CloseSeconds ) col = Shaved( col, xz - at, age, soft );
			else if ( what == Alley.Cleared && age < ClearSeconds ) col = Leapt( col, Seat( party, seat ), xz - at, age, soft );
			else if ( what == Alley.Railed && age < BankSeconds ) col = Banked( col, paint, xz, at, age, HitIs[i].z, i, soft );
			else if ( what == Alley.Stood && age < SpotSeconds ) col = Respotted( col, Seat( party, seat ), length( xz - at ), age, soft );
		}
		return col;
	}

	/// <summary>What stands in the air: the wedge over every seat somebody plays, in front of everything; the white outline round a pin nothing can knock down; the star of a kick; the star and the splinters of a knock.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float grain )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Foot[k].z < -0.5f || k == Winner ) continue;
			bool lies = Foot[k].z > 0.5f;
			var under = new Vector3( Foot[k].x, Top + Air[k].x, Foot[k].y );
			var body = under + Up * 1.05f;
			if ( !lies && Air[k].z > 0f && Passes( eye, rd, body, 1.8f ) && dot( body - eye, rd ) < depth + 1.5f )
			{
				var q0 = Facing( eye, rd, body );
				float fine0 = grain * dot( body - eye, rd ), oval = (length( new Vector2( q0.x / 0.8f, q0.y / 1.45f ) ) - 1f) * 0.8f, fading = Air[k].z < 0.6f ? step( 0.5f, fract( Now * 8f ) ) : 1f;
				col = mix( col, White, 0.07f * fading * step( oval, 0f ) );
				col = mix( col, White, 0.85f * fading * Line( oval, max( 0.045f, fine0 ), fine0 ) );
			}
			if ( Foot[k].w < 0.5f ) continue;
			var head = under + Up * (MarkHigh + 0.14f * sin( Now * 4f + k ));
			if ( !Passes( eye, rd, head, 1.5f ) ) continue;
			var q = Facing( eye, rd, head ) / 1.6f;
			float fine = grain * dot( head - eye, rd ) / 1.6f;
			float inside = min( 0.4f - q.y, (0.5f * (q.y + 0.45f) / 0.85f - abs( q.x )) * 0.862f );
			var tint = Seat( party, k );
			col = mix( col, Ink, 0.9f * smoothstep( -0.1f - fine, -0.1f, inside ) );
			col = mix( col, mix( tint * 1.7f, tint * 0.5f, lies ? 0.6f : 0f ), smoothstep( -fine, 0f, inside ) );
			col = mix( col, White, (lies ? 0.5f : 1f) * smoothstep( 0.11f, 0.11f + fine, inside ) );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			int what = Whole( Hit[i].w );
			bool kick = what == Alley.Kicked, knock = what == Alley.Struck || what == Alley.Toppled || what == Alley.Felled;
			if ( age < 0f || age >= 0.5f || (!kick && !knock) ) continue;
			var paint = kick ? Seat( party, Whole( HitIs[i].x ) ) : Owned( party, HitIs[i].y );
			var hit = new Vector3( Hit[i].x, Top + (kick ? 2f * HitIs[i].w : 1f), Hit[i].y );
			if ( !Passes( eye, rd, hit, 6f ) ) continue;
			float flash = kick ? 0.3f : 0.22f, big = kick ? 1.8f : what == Alley.Felled ? 1.3f : 2.2f;
			if ( age < flash && (kick || Sparkle) && dot( hit - eye, rd ) < depth + 3f )
			{
				float fading = 1f - age / flash;
				col = mix( col, mix( White, paint * 1.6f, kick ? 0.45f : 0.3f ), clamp( 1.4f * Spiked( Facing( eye, rd, hit ) / (big * (0.5f + 0.5f * fading)) ), 0f, 1f ) * fading );
			}
			if ( !Sparkle || kick ) continue;
			for ( int j = 0; j < Loop.Rolled( 5 ); j++ )
			{
				float luck = Random.Float( Random.Hash( (uint)(j + 3), (uint)(i * 7 + 11) ) ), turn = Tau * (j + luck) / 5f, flung = 2.5f + 3.5f * luck;
				var at = hit + new Vector3( cos( turn ) * flung * age, (4.5f + 3f * luck) * age - 11f * age * age, sin( turn ) * flung * age );
				if ( at.y < Top || dot( at - eye, rd ) > depth + 1f ) continue;
				col = mix( col, mix( Cream, paint * 1.5f, 0.3f ), clamp( 2f * Star( Facing( eye, rd, at ) / (0.3f * (1f - age)) ), 0f, 1f ) * (1f - age / 0.5f) );
			}
		}
		return col;
	}

	/// <summary>Over the winner: a column of light, a star that rises out of it, and stars that climb round it.</summary>
	Vector3 Crowned( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		var feet = new Vector3( Foot[Winner].x, Top + 0.1f, Foot[Winner].y );
		if ( !Passes( eye, rd, feet + Up * 6f, 8f ) ) return col;
		float age = Now - WonAt;
		var tint = Seat( party, Winner ) * 1.25f;
		if ( Glowing )
		{
			var beam = Near( eye, rd, feet, feet + Up * 12f );
			if ( beam.x < 0.85f && beam.y < depth ) col = mix( col, mix( tint, White, 0.4f ), 0.6f * (1f - beam.x * beam.x / 0.7225f) * (1f - 0.8f * beam.z) * Ease( age / 0.3f ) );
		}
		if ( !Sparkle ) return col;
		var crown = feet + Up * (2.9f + 1.3f * Ease( age / 0.4f ));
		if ( dot( crown - eye, rd ) < depth + 1.5f ) col = mix( col, mix( Gold * 1.3f, White, 0.45f ), clamp( 1.3f * Spiked( Facing( eye, rd, crown ) / (1.4f * (0.3f + 0.7f * Ease( age / 0.12f ))) ), 0f, 1f ) );
		for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
		{
			float climb = fract( age * 0.45f + j / 6f ), turn = Tau * j / 6f + age * 3f;
			var at = feet + new Vector3( cos( turn ) * 1.2f, 0.4f + 4.6f * climb, sin( turn ) * 1.2f );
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
		float grain = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		var col = px.Color.Rgb;
		if ( Intact && rd.y < -1e-3f && eye.y > Top )
		{
			float reach = (Top - eye.y) / rd.y;
			var p = eye + rd * reach;
			float glare = max( max( col.x, max( col.y, col.z ) ) / Matte, 1f );
			if ( depth > reach - Above / -rd.y && abs( p.x ) < Alley.Wide && p.z > -Party.Half && p.z < Alley.Back + Alley.Pit )
			{
				var bare = col / glare;
				var done = Floored( bare, new Vector2( p.x, p.z ), max( grain * reach, 0.012f ) );
				float most = max( done.x, max( done.y, done.z ) ), least = min( done.x, min( done.y, done.z ) ), vivid = most > 1e-3f ? 1f - least / most : 0f;
				col = done * mix( glare, min( glare, Lamp ), clamp( 3f * length( done - bare ), 0f, 1f ) * smoothstep( 0.3f, 0.7f, vivid ) );
			}
		}
		if ( Intact ) col = Aloft( col, eye, rd, depth, grain );
		if ( Winner >= 0 && Foot[Winner].z > -0.5f && (Sparkle || Glowing) ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
