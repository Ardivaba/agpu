using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything that skids, sparks, burns and flashes in the kart hall, drawn from the Race's ledgers and never changing
/// them. Each frame the karts, the things on the road and what has happened are copied into this component's own
/// tables (or staged by the Test fields, for pictures). A kart that slides lays rubber on the road for the round,
/// darker the harder it slides, and smokes at its rear wheels; on the shoulder it throws dust and grit. A drift
/// throws sparks from the rear wheels, pale, then blue, then orange as it charges; letting it go bursts at the
/// exhaust, and a turbo or a boost pad burns a long flame there with streaks of speed beside the kart. The pads run
/// with light and flash under a kart; oil lies in a film of colours. Under every kart is its shadow in a ring of its
/// seat's colour, the shadow shrinking as the kart leaves the ground; whoever plays has the brighter ring, and
/// chevrons on the road ahead when they face the wrong way. A bump throws stars, a wall a puff and its tyres, a
/// landing a ring of dust; a box bursts into confetti; a rocket fizzes up the road and goes off in a fireball, and the
/// kart it is after wears a red warning over it, with red chevrons on the road behind it in the lane the rocket is in,
/// slow while the rocket still follows and quick once it has taken its lane; a kart
/// spinning out wears stars, and one being set back stands in a beam. The gantry's lamps come on from its ends to its
/// middle and go out green, the line flashes under the leader, and the first kart home sets off fireworks and
/// confetti over it. PARTICLES, PARTY LIGHTS and LAMPS in the effects panel (F1) switch the show; every shadow, ring
/// and chevron always draws.
/// </summary>
[Title( "Race effects" ), Category( "Party" ), Icon( "flare" ), Order( 99 )]
public sealed class RaceFx : GpuComponent
{
	public const int Events = Race.Events, Glows = 6, Pts = 10, Slicks = 8, Rockets = 4, Marks = 3, Pads = 4, Lamps = 5, Guides = 4, Shells = 5, Rain = 20;
	public const int Side = 512, Texels = Side * Side;
	public const float Tau = 6.2831853f, Span = 13.5f, Every = 0.05f, Ring = 0.82f, Hangs = 0.75f, Blue = Race.FirstStage, Orange = 0.999f, PadLong = 3f, Volley = 2.3f, Cheers = 5.5f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Pink = new Vector3( 1f, 0.2f, 0.62f );
	static readonly Vector3 Azure = new Vector3( 0.1f, 0.48f, 1f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly Vector3 Warn = new Vector3( 1f, 0.16f, 0.1f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.58f, 0.5f );
	static readonly Vector3 Fume = new Vector3( 0.74f, 0.74f, 0.78f );
	static readonly Vector3 Soot = new Vector3( 0.05f, 0.047f, 0.045f );
	static readonly Vector3 Rubber = new Vector3( 0.016f, 0.016f, 0.02f );
	static readonly Vector3 Stop = new Vector3( 1.3f, 0.05f, 0.03f );
	static readonly Vector3 Go = new Vector3( 0.08f, 1.3f, 0.2f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: the seats drive round the circuit at this many metres a second without the rules (0: as the Race says).</summary>
	[Property] public float TestKarts { get; set; }
	/// <summary>For pictures, with TestKarts: every seat drifts, charging and letting go, over and over.</summary>
	[Property] public bool TestDrift { get; set; }
	/// <summary>For pictures: every this many seconds the next seat gets a turbo (0: never).</summary>
	[Property] public float TestBoost { get; set; }
	/// <summary>For pictures: seats 2 and 5 spin out, over and over.</summary>
	[Property] public bool TestSpin { get; set; }
	/// <summary>For pictures: seat 3 is set back on the road, over and over.</summary>
	[Property] public bool TestRescue { get; set; }
	/// <summary>For pictures: seat 0 stands past the line, facing back down the road.</summary>
	[Property] public bool TestWrong { get; set; }
	/// <summary>For pictures: every this many seconds one of the things that happen happens to the next seat, each kind in turn (0: as the Race says).</summary>
	[Property] public float TestEvents { get; set; }
	/// <summary>For pictures, with TestEvents: only this kind of thing happens (Race.Bumped ..; 0: each in turn).</summary>
	[Property] public int TestEvent { get; set; }
	/// <summary>For pictures: oil lies on the road and a rocket flies round it.</summary>
	[Property] public bool TestThings { get; set; }
	/// <summary>For pictures: the start's lights come on and go out, over and over.</summary>
	[Property] public bool TestLights { get; set; }
	/// <summary>For pictures: the Clock at which the first kart seems to come home (0: as the Race says).</summary>
	[Property] public float TestFinish { get; set; }
	/// <summary>The gantry's middle lamp: x, its height above the storey's floor, z, and how far apart the lamps are (0: over the start line).</summary>
	[Property] public Vector4 LampAt { get; set; }
	/// <summary>The way the gantry's row of lamps runs (radians, 0 = +z).</summary>
	[Property] public float LampRow { get; set; }
	/// <summary>A kart's back end: how far behind its middle the rear wheels are, half the width between them, how far behind its middle the exhaust is, and how high.</summary>
	[Property] public Vector4 Rear { get; set; } = new Vector4( 0.42f, 0.36f, 0.62f, 0.32f );
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 0.35f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Lamped;
	[Local] public bool Clearing;
	[Local] public bool Staged;
	[Local] public int SkidCount;
	[Local] public int ViewSeat;
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public int GlowCount;
	[Local] public float PathAt;
	[Local] public float Count;           // seconds into the start's lights (below 0: they are not counting)
	[Local] public float GoAt;            // Clock the lights went out
	[Local] public float HomeAt;          // Clock the first kart came home (0: none has)
	[Local] public float Led;             // the laps of whoever leads
	[Local] public float LineAt;          // Clock the leader last crossed the line
	[Local] public float WrongFor;
	[Local] public bool Wrong;
	[Local] public bool Guiding;
	[Local] public Vector2 Stick;
	[Local] public int Busy;
	[Local] public int Smokes;
	[Local] public int SlickCount;
	[Local] public int RocketCount;
	[Local] public int PadCount;
	[Local] public Vector4 Stripe;        // the start line's middle x, z and the way the road runs over it
	[Local] public Vector4 Bulb;          // the gantry's middle lamp: x, height, z, the lamps' spacing
	[Local] public Vector2 BulbRow;
	[Local, Size( Party.Max )] public Vector4[] K;            // x, height above the floor, z, heading
	[Local, Size( Party.Max )] public Vector4[] KGo;          // velocity, how fast it turns
	[Local, Size( Party.Max )] public Vector4[] KDrive;       // speed, steering, drift charge, drift side
	[Local, Size( Party.Max )] public Vector4[] KPush;        // Clock its boost ends, how strong, Clock it spins out until, Clock it is being set back until
	[Local, Size( Party.Max )] public Vector4[] KIs;          // 1 = in the round, 1 = off the ground, metres round the lap, metres right of the centre line
	[Local, Size( Party.Max )] public Vector4[] KAux;         // Clock its boost began, how hard it slides (0..1), how much dust it throws (0..1)
	[Local, Size( Party.Max )] public Vector4[] KAxle;        // the middle of its rear axle x, z, its heading, its speed
	[Local, Size( Party.Max )] public Vector4[] KWas;         // the same a frame ago
	[Local, Size( Events )] public Vector4[] Ev;              // x, z, Clock, what
	[Local, Size( Events )] public Vector4[] EvIs;            // the seat, the other seat or the item, the height it happened at, how hard
	[Local, Size( Slicks )] public Vector4[] Oil;             // x, height, z, Clock it was let down
	[Local, Size( Rockets )] public Vector4[] Rk;             // x, height, z, the seat that sent it
	[Local, Size( Rockets )] public Vector4[] RkWay;          // the way it flies x, z, Clock it was sent
	[Local, Size( Rockets )] public Vector4[] RkAim;          // the seat it is after (-1: none), 1 = it has taken its lane
	[Local, Size( Rockets * Marks )] public Vector4[] RkMark; // a chevron in its lane behind its target: x, z, the way it points
	[Local, Size( Rockets * Marks )] public float[] RkMarkHigh;
	[Local, Size( Pads )] public Vector4[] Pad;               // its middle x, z, the way the road runs over it
	[Local, Size( Pads )] public float[] PadAt;               // Clock a kart was last on it
	[Local, Size( Guides )] public Vector4[] Guide;           // a chevron's point x, z, the way it points
	[Local, Size( Guides )] public float[] GuideHigh;
	[Local, Size( Glows )] public Vector4[] Glow;             // a light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;
	[Local, Size( Party.Max )] public int[] TrN;
	[Local, Size( Party.Max )] public Vector4[] TrBound;
	[Local, Size( Party.Max * Pts )] public Vector4[] TrPt;   // where a kart's rear axle has been, newest first: x, y, z, Clock
	[Local, Size( Party.Max * Pts )] public Vector4[] TrIs;   // what it threw up there: smoke, dust (0..1)
	[Buffer( Texels )] public float[] Skid;

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Hash( Vector2 p )
	{
		var q = fract( new Vector3( p.x, p.y, p.x ) * 0.1031f );
		q += dot( q, new Vector3( q.y, q.z, q.x ) + 33.33f );
		return fract( (q.x + q.y) * q.z );
	}
	static float Noise( Vector2 p )
	{
		var i = floor( p );
		var f = fract( p );
		f = f * f * (new Vector2( 3f, 3f ) - 2f * f);
		float a = Hash( i ), b = Hash( i + new Vector2( 1f, 0f ) ), c = Hash( i + new Vector2( 0f, 1f ) ), d = Hash( i + new Vector2( 1f, 1f ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	static Vector3 Blaze( float t )
	{
		var c = mix( new Vector3( 0.5f, 0.04f, 0f ), new Vector3( 1f, 0.33f, 0.03f ), smoothstep( 0f, 0.4f, t ) );
		c = mix( c, new Vector3( 1f, 0.72f, 0.2f ), smoothstep( 0.35f, 0.75f, t ) );
		return mix( c, new Vector3( 1f, 0.95f, 0.8f ), smoothstep( 0.7f, 1.1f, t ) );
	}
	static float Apart( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		return length( p - a - ab * clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ) );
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
	/// <summary>How much of a soft ball a ray passes through (0..1) and where along the ray; squash flattens it.</summary>
	static Vector2 Soft( Vector3 eye, Vector3 rd, Vector3 centre, float r, float squash )
	{
		var hub = centre - eye;
		var h = new Vector3( hub.x, hub.y / squash, hub.z ); var d = new Vector3( rd.x, rd.y / squash, rd.z );
		float along = dot( h, d ) / dot( d, d );
		var off = h - d * along;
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
	/// <summary>A four-pointed star about q (in its own sizes).</summary>
	static float Star( Vector2 q ) => max( Band( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	/// <summary>A column of light: how bright a ray finds it, a hard core in a soft halo, dimmer behind what stands in front.</summary>
	static float Column( Vector3 eye, Vector3 rd, float depth, Vector3 foot, float tall, float wide, out float along )
	{
		var cord = Near( eye, rd, foot, foot + Up * tall );
		along = cord.z;
		float q = cord.x / wide, seen = cord.y < depth ? 1f : 0.3f;
		return ((1f - smoothstep( 0.5f, 1f, q )) * 0.75f + 0.5f * exp( -q * q * 0.22f )) * seen * (1f - cord.z * cord.z);
	}
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	static Vector3 Gaudy( int n ) { int k = n % 5; return k == 0 ? Yellow : k == 1 ? Pink : k == 2 ? Azure : k == 3 ? new Vector3( 0.7f, 0.94f, 0.23f ) : Cream; }
	/// <summary>Whether a kart at s metres round the lap faces back down the road.</summary>
	public static bool Backward( float heading, float s ) { var way = Race.Way( s ); return sin( heading ) * way.x + cos( heading ) * way.y < -0.35f; }
	/// <summary>Where a firework goes off over the line.</summary>
	Vector3 Shell( int i )
	{
		float side = (i & 1) == 0 ? -1f : 1f, out2 = side * (1.2f + 0.9f * i), on = 0.9f * i - 1.8f;
		return new Vector3( Stripe.x + Stripe.w * out2 + Stripe.z * on, Ground + 4.4f + 0.8f * (i % 3), Stripe.y - Stripe.z * out2 + Stripe.w * on );
	}

	void Emit( int what, Vector2 at, float high, float seat, float other, float hard )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( seat, other, high, hard );
		EvNext = (EvNext + 1) % Events;
	}

	/// <summary>For pictures: seat k as the Test fields pose it.</summary>
	void Posed( int k, out Vector4 kart, out Vector4 go, out Vector4 run, out Vector4 drive, out Vector4 push )
	{
		bool stood = TestWrong && k == 0;
		float fast = stood ? 0f : TestKarts * (1f + 0.05f * k), s = stood ? RaceTable.StartAt + 6f : RaceTable.GridAt[k] + Now * fast, across = k % 2 == 0 ? -0.85f : 0.85f;
		var at = Race.Beside( s, across ); var way = Race.Way( s );
		float past = Race.Gap( RaceTable.JumpAt, Race.Lap( s ) ), high = at.y, off = 0f, turn = atan( way.x, way.y ) + (stood ? 3.1416f : 0f);
		if ( abs( past ) < RaceTable.GapHalf )
		{
			float t = (past + RaceTable.GapHalf) / (2f * RaceTable.GapHalf);
			high = mix( RaceTable.Lip, RaceTable.Landing, t ) + 2.4f * t * (1f - t); off = 1f;
		}
		drive = new Vector4( fast, 0f, 0f, 0f ); push = Vector4.Zero;
		if ( TestDrift && off < 0.5f && !stood )
		{
			float beat = (Now + 0.37f * k) / 2.4f, part = fract( beat ), side = (k & 1) == 0 ? -1f : 1f;
			if ( part < 0.85f ) { drive = new Vector4( fast, side, clamp( part * (k % 3 == 0 ? 0.75f : 1.3f), 0f, 1f ), side ); turn += side * 0.4f; }
			else push = new Vector4( (floor( beat ) + 1f) * 2.4f - 0.37f * k, k % 3 == 0 ? 0.4f : 0.7f, 0f, 0f );
		}
		if ( TestBoost > 0f )
		{
			int beat = (int)floor( Now / TestBoost ), last = beat - (beat - k + 8 * Party.Max) % Party.Max;
			if ( last >= 0 && Now < last * TestBoost + 1.2f ) push = new Vector4( last * TestBoost + 1.2f, 1f, 0f, 0f );
		}
		if ( TestSpin && (k == 2 || k == 5) )
		{
			float since = fract( Now / 3f ) * 3f;
			if ( since < 1.2f ) { push = new Vector4( push.x, push.y, Now - since + 1.2f, 0f ); turn += since * 13f; }
		}
		if ( TestRescue && k == 3 )
		{
			float since = fract( Now / 3.5f ) * 3.5f;
			if ( since < 1.4f ) { push = new Vector4( push.x, push.y, push.z, Now - since + 1.4f ); high += 2.2f * (1f - since / 1.4f); off = 1f; }
		}
		kart = new Vector4( at.x, high, at.z, turn ); go = new Vector4( way.x * fast, 0f, way.y * fast, 0f );
		run = new Vector4( Race.Lap( s ), floor( (s - RaceTable.StartAt) / RaceTable.Length ), across, off );
	}

	/// <summary>The circuit's fixed places: its boost pads, its line, the gantry's lamps.</summary>
	[Rolled]
	void Mapped()
	{
		PadCount = 0;
		for ( int i = 0; i < RaceTable.Count; i++ )
		{
			int before = (i + RaceTable.Count - 1) % RaceTable.Count;
			if ( RaceTable.Kind[i] != RaceTable.Boost || RaceTable.Kind[before] == RaceTable.Boost || PadCount >= Pads ) continue;
			float s = i * RaceTable.Spacing + PadLong * 0.5f - 0.25f;
			var c = Race.Line( s ); var way = Race.Way( s );
			Pad[PadCount] = new Vector4( c.x, c.z, way.x, way.y ); PadAt[PadCount] = -10f; PadCount++;
		}
		var mid = Race.Line( RaceTable.StartAt ); var run = Race.Way( RaceTable.StartAt );
		Stripe = new Vector4( mid.x, mid.z, run.x, run.y );
		Bulb = LampAt.w > 0f ? LampAt : new Vector4( mid.x, 3.3f, mid.z, 0.55f );
		BulbRow = LampAt.w > 0f ? new Vector2( sin( LampRow ), cos( LampRow ) ) : new Vector2( run.y, -run.x );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var race = Scene.First<Race>();
		bool coming = party.IsValid() && party.Floor == Party.Race - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && race.IsValid() && race.Set && (party.Floor == Party.Race || coming);
		if ( !on ) { Live = false; SkidCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || race.Round != Round;
		if ( entered )
		{
			Live = true; Round = race.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; PathAt = Now; Count = -1f; GoAt = -100f; HomeAt = 0f; Led = -1f; LineAt = -100f; WrongFor = 0f; Wrong = false;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) { TrN[k] = 0; TrBound[k] = Vector4.Zero; KAux[k] = new Vector4( -100f, 0f, 0f, 0f ); KPush[k] = Vector4.Zero; }
			Mapped();
		}
		Clearing = entered;
		Ground = Party.Level( Party.Race );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); Lamped = !(fx.IsValid() && fx.LampsOff);
		Staged = TestKarts > 0f || TestDrift || TestBoost > 0f || TestSpin || TestRescue || TestWrong;
		bool shift = Now - PathAt >= Every;
		if ( shift ) PathAt = Now;

		float count = party.Floor == Party.Race && party.Phase == Party.Play && !race.Opened ? clamp( race.Elapsed, 0f, Race.Lights ) : -1f;
		if ( TestLights ) { float beat = fract( Now / 5f ) * 5f; count = beat < Race.Lights ? beat : -1f; }
		if ( Count >= 0f && count < 0f && !entered && (TestLights || race.Opened) ) GoAt = Now;
		Count = count;
		HomeAt = TestFinish > 0f ? (Now >= TestFinish ? TestFinish : 0f) : race.FirstHome;

		Busy = 0; Smokes = 0;
		float led = -1f;
		bool sliding = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var kart = race.Kart[k]; var go = race.KartGo[k]; var run = race.Run[k]; var drive = race.Drive[k]; var push = race.Push[k];
			if ( Staged ) Posed( k, out kart, out go, out run, out drive, out push );
			bool there = k < party.Players && party.State[k] != Party.Absent;
			var fwd = new Vector2( sin( kart.w ), cos( kart.w ) ); var right = new Vector2( fwd.y, -fwd.x );
			var axle = new Vector2( kart.x, kart.z ) - fwd * Rear.x;
			float began = KAux[k].x, sped = KAxle[k].w;
			if ( !entered && push.x > Now && push.x > KPush[k].x + 0.05f ) began = Now;
			bool grounded = there && run.w < 0.5f && push.w <= Now;
			float sideways = abs( go.x * right.x + go.z * right.y ), braking = (sped - drive.x) / dt;
			float slide = !grounded || entered ? 0f : max( max( drive.w != 0f ? 0.4f + 0.6f * drive.z : 0f, smoothstep( 2f, 6f, sideways ) ), max( push.z > Now ? 0.9f : 0f, 0.7f * smoothstep( 9f, 22f, braking ) * step( 2f, drive.x ) ) );
			float dust = grounded && abs( run.z ) > RaceTable.Wide && !Race.Decked( run.x ) ? clamp( abs( drive.x ) / 7f, 0f, 1f ) : 0f;
			if ( slide > 0.2f && kart.y < 0.3f ) sliding = true;
			if ( there )
			{
				led = max( led, run.y );
				if ( grounded )
					for ( int p = 0; p < Pads; p++ )
					{
						if ( p >= PadCount ) break;
						var d = new Vector2( kart.x - Pad[p].x, kart.z - Pad[p].y );
						if ( abs( d.x * Pad[p].z + d.y * Pad[p].w ) < PadLong * 0.5f + 0.2f && abs( d.x * Pad[p].w - d.y * Pad[p].z ) < RaceTable.Wide ) PadAt[p] = Now;
					}
				if ( push.x > Now || drive.w != 0f || push.z > Now || push.w > Now || Now - began < 0.4f || dust > 0.3f ) Busy++;
			}
			if ( Sparkle && there )
			{
				var point = new Vector4( axle.x, Ground + kart.y + 0.14f, axle.y, Now ); var thrown = new Vector4( max( slide - 0.25f, 0f ) * 1.33f, dust * 0.8f, 0f, 0f );
				int n = TrN[k];
				if ( n == 0 || entered ) { n = 1; }
				else if ( shift ) { for ( int j = Pts - 1; j > 0; j-- ) { TrPt[k * Pts + j] = TrPt[k * Pts + j - 1]; TrIs[k * Pts + j] = TrIs[k * Pts + j - 1]; } n = min( n + 1, Pts ); }
				TrPt[k * Pts] = point; TrIs[k * Pts] = thrown; TrN[k] = n;
				var lo = new Vector4( 1e6f, 1e6f, 1e6f, 0f ); var hi = -lo;
				bool any = false;
				for ( int j = 0; j < Pts; j++ )
				{
					if ( j >= n ) break;
					var p = TrPt[k * Pts + j];
					if ( TrIs[k * Pts + j].x + TrIs[k * Pts + j].y < 0.03f || Now - p.w > Hangs ) continue;
					lo = min( lo, p ); hi = max( hi, p ); any = true;
				}
				var mid = (lo + hi) * 0.5f;
				TrBound[k] = any ? new Vector4( mid.x, mid.y + 0.3f, mid.z, length( new Vector3( hi.x - lo.x, hi.y - lo.y, hi.z - lo.z ) ) * 0.5f + 1.1f ) : Vector4.Zero;
				if ( any ) Smokes++;
			}
			else { TrN[k] = 0; TrBound[k] = Vector4.Zero; }
			K[k] = kart; KGo[k] = go; KDrive[k] = drive; KPush[k] = push;
			KIs[k] = new Vector4( there ? 1f : 0f, run.w, run.x, run.z );
			KAux[k] = new Vector4( began, slide, dust, 0f );
			KWas[k] = entered ? new Vector4( axle.x, axle.y, kart.w, drive.x ) : KAxle[k];
			KAxle[k] = new Vector4( axle.x, axle.y, kart.w, drive.x );
		}
		if ( !entered && led > Led + 0.5f ) LineAt = Now;
		Led = led;
		ViewSeat = party.Bot[0] == 0 && KIs[0].x > 0.5f ? 0 : -1;

		bool back = ViewSeat == 0 && KIs[0].y < 0.5f && KPush[0].z <= Now && KPush[0].w <= Now && (Staged || (race.Opened && !race.Over( 0 ))) && Backward( K[0].w, KIs[0].z );
		WrongFor = back ? WrongFor + dt : 0f;
		Wrong = WrongFor > 0.6f || (back && TestWrong);
		Guiding = ViewSeat == 0 && KPush[0].w <= Now && (Staged || !race.Over( 0 ));
		Stick = ViewSeat == 0 ? new Vector2( party.Wish[0].x, party.Wish[0].y ) : Vector2.Zero;
		if ( Guiding )
			for ( int i = 0; i < Guides; i++ )
			{
				float s = KIs[0].z + (Wrong ? 1.7f : 3f) + 1.5f * i;
				var c = Race.Line( s ); var way = Race.Way( s );
				Guide[i] = new Vector4( c.x, c.z, way.x, way.y ); GuideHigh[i] = (int)c.w == RaceTable.Gap ? -100f : c.y;
			}

		SlickCount = 0; RocketCount = 0;
		for ( int i = 0; i < Race.Things; i++ )
		{
			var thing = race.Thing[i]; var about = race.ThingIs[i]; var aims = race.ThingAims[i];
			if ( TestThings )
			{
				thing = Vector4.Zero;
				if ( i < 3 ) { var lies = Race.Beside( 8f + 21f * i, 0.5f * i - 0.5f ); thing = new Vector4( lies.x, lies.y, lies.z, Race.Slick ); about = new Vector4( i, 0.01f, 8f + 21f * i, 0f ); }
				if ( i == 3 ) { var flies = Race.Line( Now * 15f ); bool over = (int)flies.w == RaceTable.Gap; thing = new Vector4( flies.x, (over ? RaceTable.Lip : flies.y) + 0.45f, flies.z, Race.Flying ); about = new Vector4( 1f, 0.01f, Race.Lap( Now * 15f ), 0f ); float gap = Race.Gap( about.z, KIs[0].z ); aims = gap > 0f && gap < Race.RocketSees ? new Vector4( 1f, gap < Race.RocketCommits ? 1f : 0f, 0f, 0f ) : Vector4.Zero; }
			}
			int kind = (int)floor( thing.w + 0.5f );
			if ( kind == Race.Slick && SlickCount < Slicks ) { Oil[SlickCount] = new Vector4( thing.x, thing.y, thing.z, about.y ); SlickCount++; }
			if ( kind == Race.Flying && RocketCount < Rockets )
			{
				var way = Race.Way( about.z );
				int prey = (int)aims.x - 1;
				RkAim[RocketCount] = new Vector4( prey, aims.y, 0f, 0f );
				for ( int m = 0; m < Marks; m++ )
				{
					float s = prey >= 0 ? KIs[prey].z - 1.5f - 1.3f * m : 0f;
					bool shown = prey >= 0 && Race.Gap( about.z, s ) > 0.8f;
					var c = Race.Beside( s, about.w ); var run = Race.Way( s );
					RkMark[RocketCount * Marks + m] = new Vector4( c.x, c.z, run.x, run.y ); RkMarkHigh[RocketCount * Marks + m] = shown && (int)c.w != RaceTable.Gap ? c.y : -100f;
				}
				Rk[RocketCount] = new Vector4( thing.x, thing.y, thing.z, about.x ); RkWay[RocketCount] = new Vector4( way.x, way.y, about.y, 0f ); RocketCount++;
			}
		}

		if ( TestEvents > 0f )
		{
			int beat = (int)floor( Now / TestEvents );
			if ( !entered && beat != (int)floor( Was / TestEvents ) )
			{
				int seat = beat % max( party.Players, 1 ), what = TestEvent > 0 ? TestEvent : 1 + beat % Race.Jumped;
				var at = what == Race.Picked ? new Vector2( RaceTable.BoxX[beat % RaceTable.Boxes], RaceTable.BoxZ[beat % RaceTable.Boxes] ) : new Vector2( K[seat].x, K[seat].z );
				Emit( what, at, K[seat].y, seat, what == Race.Picked ? 1 + beat % 3 : -1f, 0.4f + 0.2f * (beat % 4) );
			}
		}
		else
			for ( int e = 0; e < Events; e++ ) { Ev[e] = race.Event[e]; EvIs[e] = race.EventIs[e]; }
		float newest = -100f;
		for ( int e = 0; e < Events; e++ ) if ( (int)Ev[e].w != 0 ) newest = max( newest, Ev[e].z );
		EvAt = newest;

		GlowCount = 0;
		if ( Glowing )
		{
			float gone = Now - GoAt;
			if ( Lamped && (Count >= 0f || gone < 0.6f) )
			{
				float lit = Count >= 0f ? (1f + floor( Count * 3f / Race.Lights )) / 3f : exp( -gone * 5f );
				Glow[GlowCount] = new Vector4( Bulb.x, Ground + Bulb.y - 0.4f, Bulb.z, 9f );
				GlowTint[GlowCount] = new Vector4( (Count >= 0f ? Stop : Go) * (BlastLight * 1.5f * lit), 0f );
				GlowCount++;
			}
			if ( HomeAt > 0f && Now - HomeAt < Cheers )
				for ( int i = 0; i < Shells; i++ )
				{
					float since = Now - HomeAt - 0.25f - 0.5f * i, age = since > Volley ? since - Volley : since;
					if ( age < 0f || age > 0.5f || GlowCount >= Glows - 2 ) continue;
					var from = Shell( i );
					Glow[GlowCount] = new Vector4( from.x, from.y, from.z, 15f );
					GlowTint[GlowCount] = new Vector4( mix( Gaudy( i ), Cream, 0.4f ) * (BlastLight * 9f * exp( -6f * age )), 0f );
					GlowCount++;
				}
			for ( int e = 0; e < Events; e++ )
			{
				float age = Now - Ev[e].z;
				if ( (int)Ev[e].w != Race.Struck || age < 0f || age > 0.6f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + EvIs[e].z + 0.8f, Ev[e].y, 8f );
				GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.6f, 0.24f ) * (BlastLight * 9f * smoothstep( 0f, 0.03f, age ) * exp( -6f * age )), 0f );
				GlowCount++;
			}
			for ( int i = 0; i < Rockets; i++ )
			{
				if ( i >= RocketCount || GlowCount >= Glows ) break;
				Glow[GlowCount] = new Vector4( Rk[i].x - RkWay[i].x * 0.5f, Ground + Rk[i].y + 0.2f, Rk[i].z - RkWay[i].y * 0.5f, 4.5f );
				GlowTint[GlowCount] = new Vector4( Amber * (BlastLight * 2.4f * (0.75f + 0.25f * sin( Now * 37f ))), 0f );
				GlowCount++;
			}
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( KIs[k].x < 0.5f || KPush[k].x <= Now || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( KAxle[k].x - sin( K[k].w ) * 0.5f, Ground + K[k].y + 0.35f, KAxle[k].y - cos( K[k].w ) * 0.5f, 3.6f );
				GlowTint[GlowCount] = new Vector4( mix( Azure, Amber, smoothstep( 0.3f, 0.8f, KPush[k].y ) ) * (BlastLight * 2.2f * (0.8f + 0.2f * sin( Now * 41f + k ))), 0f );
				GlowCount++;
			}
		}

		SkidCount = Clearing || (sliding && Sparkle) ? Texels : 0;
		Was = Now;
	}

	/// <summary>The road's lasting marks: the rubber each sliding kart's rear wheels lay, darker the harder it slides.</summary>
	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( SkidCount ) )]
	void Laid( uint id )
	{
		if ( Clearing ) { Skid[id] = 0f; return; }
		int tx = (int)id % Side, tz = (int)id / Side;
		var xz = new Vector2( tx + 0.5f, tz + 0.5f ) * (2f * Span / Side) - new Vector2( Span, Span );
		float mark = Skid[id];
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float much = KAux[k].y;
			if ( much < 0.2f || K[k].y > 0.3f || KIs[k].x < 0.5f ) continue;
			var now = KAxle[k]; var was = KWas[k];
			var here = new Vector2( now.x, now.y ); var from = new Vector2( was.x, was.y );
			if ( length( xz - here ) > 2f ) continue;
			var right = new Vector2( cos( now.z ), -sin( now.z ) ); var rightWas = new Vector2( cos( was.z ), -sin( was.z ) );
			if ( length( here - from ) > 1.2f ) { from = here; rightWas = right; }
			float far = min( Apart( xz, from + rightWas * Rear.y, here + right * Rear.y ), Apart( xz, from - rightWas * Rear.y, here - right * Rear.y ) );
			mark = max( mark, much * (1f - smoothstep( 0.05f, 0.11f, far )) );
		}
		Skid[id] = mark;
	}

	float SkidAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) * (Side / (2f * Span)) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Skid[x0 + z0 * Side], Skid[x1 + z0 * Side], f.x ), mix( Skid[x0 + z1 * Side], Skid[x1 + z1 * Side], f.x ), f.y );
	}

	/// <summary>What the round has left on the road: rubber, grainy and worn thin at its edges.</summary>
	Vector3 Skidded( Vector3 col, Vector2 xz )
	{
		float s = SkidAt( xz );
		if ( s < 0.01f ) return col;
		return mix( col, Rubber, min( s * (0.62f + 0.3f * Noise( xz * 11f )), 0.9f ) );
	}

	/// <summary>Oil on the road: a dark pool with a ragged edge and a film of colours that drifts over it.</summary>
	Vector3 Slicked( Vector3 col, Vector2 xz, float y )
	{
		for ( int i = 0; i < Loop.Rolled( Slicks ); i++ )
		{
			if ( i >= SlickCount ) break;
			var oil = Oil[i];
			var d = xz - new Vector2( oil.x, oil.z );
			float far = length( d );
			if ( far > 1.1f || abs( y - oil.y ) > 0.4f ) continue;
			float turn = atan( d.x, d.y ), spread = Ease( (Now - oil.w) / 0.3f );
			float r = (0.74f + 0.2f * Noise( new Vector2( turn * 1.6f + i * 9f, i * 3f ) ) + 0.06f * sin( turn * 5f + i )) * spread;
			float pool = 1f - smoothstep( r - 0.1f, r, far );
			if ( pool <= 0f ) continue;
			col = mix( col, Ink * 1.4f, 0.92f * pool );
			if ( !Glowing ) continue;
			float film = 1.2f * far + 1.3f * Noise( xz * 3.1f + new Vector2( Now * 0.2f, i * 5f ) ) + Now * 0.05f;
			var hue = new Vector3( 0.5f + 0.5f * cos( Tau * film ), 0.5f + 0.5f * cos( Tau * (film + 0.33f) ), 0.5f + 0.5f * cos( Tau * (film + 0.67f) ) );
			col += hue * (0.03f * pool * smoothstep( r * 0.1f, r * 0.8f, far ));
			col += Cream * (0.1f * pool * Band( far - r * 0.55f - 0.05f * sin( turn * 3f + Now ), 0.035f ) * smoothstep( 0.2f, 0.7f, sin( turn + 0.8f + i ) ));
		}
		return col;
	}

	/// <summary>The boost pads: a bar of light runs up each, and a pad a kart is on flashes.</summary>
	Vector3 Padded( Vector3 col, Vector2 xz )
	{
		for ( int i = 0; i < Pads; i++ )
		{
			if ( i >= PadCount ) break;
			var d = xz - new Vector2( Pad[i].x, Pad[i].y );
			float along = d.x * Pad[i].z + d.y * Pad[i].w, across = abs( d.x * Pad[i].w - d.y * Pad[i].z );
			if ( abs( along ) > PadLong * 0.5f || across > RaceTable.Wide ) continue;
			float flash = exp( -max( Now - PadAt[i], 0f ) * 4.5f ), edge = (1f - smoothstep( RaceTable.Wide - 0.7f, RaceTable.Wide, across )) * (1f - smoothstep( PadLong * 0.5f - 0.6f, PadLong * 0.5f, abs( along ) ));
			float wave = Band( fract( along * 0.45f - Now * (1.1f + 2.4f * flash) ) - 0.5f, 0.17f );
			col *= 1f + edge * (0.3f * wave * (0.7f + 0.3f * sin( Now * 5f + i * 2f )) + 0.55f * flash);
			col += mix( Yellow, Cream, 0.5f ) * (0.03f * edge * flash);
		}
		return col;
	}

	/// <summary>The leader crosses the line: it goes white, and two bars of light run off it up and down the road.</summary>
	Vector3 Lined( Vector3 col, Vector2 xz )
	{
		var d = xz - new Vector2( Stripe.x, Stripe.y );
		float along = d.x * Stripe.z + d.y * Stripe.w, across = abs( d.x * Stripe.w - d.y * Stripe.z ), age = Now - LineAt;
		if ( across > RaceTable.Wide + 0.2f || abs( along ) > 7f ) return col;
		float edge = 1f - smoothstep( RaceTable.Wide - 0.1f, RaceTable.Wide + 0.2f, across );
		col += Cream * (0.7f * edge * exp( -age * 4f ) * Band( along, 0.3f ));
		return col + Cream * (0.3f * edge * (1f - age / 1.2f) * Band( abs( along ) - 6.5f * Ease( age / 0.9f ), 0.14f ));
	}

	/// <summary>What has just happened, on the ground: a landing's ring of dust, a rocket's shock, a slick spreading, a kart set down.</summary>
	Vector3 Ringed( Vector3 col, Vector2 xz, float y )
	{
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( (what != Race.Landed && what != Race.Struck && what != Race.Dropped && what != Race.Rescued) || age < 0f || age > 0.5f || abs( y - EvIs[e].z ) > 0.6f ) continue;
			float far = length( xz - new Vector2( ev.x, ev.y ) ), reach = what == Race.Struck ? 3.4f : what == Race.Landed ? 1.5f + 1.2f * clamp( EvIs[e].w, 0f, 1f ) : 1.3f, u = age / 0.5f;
			if ( far > reach + 0.5f ) continue;
			var tone = what == Race.Struck ? Hot * 0.9f : what == Race.Dropped ? Ink : what == Race.Landed ? Dusty * 0.55f : Cream * 0.7f;
			col = mix( col, tone, clamp( Band( far - 0.3f - (reach - 0.3f) * Ease( u ), 0.07f + 0.12f * u ) * (1f - u) * 1.2f, 0f, 0.9f ) );
		}
		return col;
	}

	/// <summary>Under every kart: its shadow, smaller and fainter the higher it flies, in a ring of its seat's colour; whoever plays has the brighter ring, with dashes turning round it.</summary>
	Vector3 Under( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( KIs[k].x < 0.5f ) continue;
			var h = K[k];
			if ( y > h.y + 0.12f || (KIs[k].y < 0.5f && y < h.y - 0.6f) ) continue;
			var d = xz - new Vector2( h.x, h.z );
			float far = length( d );
			bool own = k == ViewSeat;
			if ( far > Ring + (own ? 2f : 0.5f) ) continue;
			var tint = Seat( party, k );
			float high = max( h.y - y, 0f ), small = 1f / (1f + 0.55f * high);
			float fore = d.x * sin( h.w ) + d.y * cos( h.w ), side = d.x * cos( h.w ) - d.y * sin( h.w );
			float blob = length( new Vector2( fore / (0.78f * small), side / (0.52f * small) ) );
			col = mix( col, Ink, (0.3f + 0.42f * small) * (1f - smoothstep( 0.55f, 1f, blob )) );
			float line = own ? 0.055f : 0.036f;
			col = mix( col, Ink, 0.5f * Band( far - Ring, line * 2.3f ) );
			col = mix( col, tint * (own ? 1.1f : 0.8f), (own ? 0.96f : 0.85f) * Band( far - Ring, line ) );
			if ( own ) col = mix( col, Cream * 0.9f, 0.9f * Band( far - Ring - 0.2f, 0.04f ) * step( 0.7f, fract( atan( d.x, d.y ) * 4f / Tau + 0.125f + Now * 0.2f ) ) );
			float pushed = length( Stick );
			if ( !own || pushed < 0.15f ) continue;
			var way = Stick / pushed;
			var q = d - way * (Ring + 0.85f);
			float along = dot( q, way ), across = abs( q.x * way.y - q.y * way.x ), wide = 0.46f * clamp( (0.45f - along) / 0.8f, 0f, 1f );
			float head = step( -0.35f, along ) * step( along, 0.45f );
			col = mix( col, Ink, 0.7f * head * (1f - smoothstep( wide + 0.03f, wide + 0.12f, across )) );
			col = mix( col, mix( Cream, tint, 0.35f ) * 1.15f, 0.97f * head * step( -0.3f, along ) * (1f - smoothstep( wide - 0.04f, wide, across )) );
		}
		return col;
	}

	/// <summary>The way round, for whoever plays: chevrons on the road ahead of them, faint; red and lit one after the other while they face back down it.</summary>
	Vector3 Guided( Vector3 col, Vector2 xz, float y )
	{
		for ( int i = 0; i < Guides; i++ )
		{
			var g = Guide[i];
			if ( abs( y - GuideHigh[i] ) > 0.5f ) continue;
			var d = xz - new Vector2( g.x, g.y );
			float across = abs( d.x * g.w - d.y * g.z ), arm = abs( d.x * g.z + d.y * g.w + across * 0.75f );
			if ( across > 1.15f || arm > 0.4f ) continue;
			float lit = 0.4f + 0.6f * step( 0.5f, fract( Now * 2.2f - i * 0.25f ) ), edge = 1f - smoothstep( 0.95f, 1.15f, across ), show = Wrong ? 1f : 0.5f - 0.1f * i;
			col = mix( col, Ink, 0.55f * show * edge * (1f - smoothstep( 0.24f, 0.36f, arm )) );
			col = mix( col, Wrong ? Warn * (0.45f + 0.65f * lit) : Cream * (0.75f + 0.25f * lit), 0.95f * show * edge * (1f - smoothstep( 0.15f, 0.21f, arm )) );
		}
		return col;
	}

	/// <summary>A rocket's lane, for the kart it is after: red chevrons on the road behind that kart, pointing at it; they beat slowly while the rocket still follows its target across the road and quickly once it keeps its lane.</summary>
	Vector3 Hunted( Vector3 col, Vector2 xz, float y )
	{
		for ( int i = 0; i < Rockets; i++ )
		{
			if ( i >= RocketCount ) break;
			if ( RkAim[i].x < 0f ) continue;
			bool taken = RkAim[i].y > 0.5f;
			for ( int m = 0; m < Marks; m++ )
			{
				var g = RkMark[i * Marks + m];
				if ( abs( y - RkMarkHigh[i * Marks + m] ) > 0.5f ) continue;
				var d = xz - new Vector2( g.x, g.y );
				float across = abs( d.x * g.w - d.y * g.z ), arm = abs( d.x * g.z + d.y * g.w + across * 0.75f );
				if ( across > 0.75f || arm > 0.36f ) continue;
				float lit = taken ? 0.55f + 0.45f * step( 0.5f, fract( Now * 7f + m * 0.33f ) ) : 0.35f + 0.3f * step( 0.5f, fract( Now * 2.5f + m * 0.33f ) ), edge = 1f - smoothstep( 0.6f, 0.75f, across );
				col = mix( col, Ink, 0.6f * edge * (1f - smoothstep( 0.22f, 0.34f, arm )) );
				col = mix( col, Warn * (0.5f + 0.9f * lit), 0.95f * edge * (1f - smoothstep( 0.13f, 0.19f, arm )) );
			}
		}
		return col;
	}

	/// <summary>Over the kart a rocket is after: a red warning triangle, seen through whatever stands in front; it blinks faster once the rocket keeps its lane.</summary>
	Vector3 Warned( Vector3 col, Vector3 eye, Vector3 rd )
	{
		for ( int i = 0; i < Rockets; i++ )
		{
			if ( i >= RocketCount ) break;
			int prey = (int)RkAim[i].x;
			if ( RkAim[i].x < 0f || KIs[prey].x < 0.5f ) continue;
			bool taken = RkAim[i].y > 0.5f;
			var q = Facing( eye, rd, new Vector3( K[prey].x, Ground + K[prey].y + 1.95f + 0.06f * sin( Now * 9f ), K[prey].z ) ) / 1.4f;
			if ( abs( q.x ) > 0.45f || abs( q.y ) > 0.42f ) continue;
			float up = (q.y + 0.3f) / 0.6f, lit = taken ? 0.6f + 0.4f * step( 0.5f, fract( Now * 7f ) ) : 0.75f + 0.25f * step( 0.5f, fract( Now * 2.5f ) );
			float body = step( 0f, up ) * step( up, 1f ) * (1f - smoothstep( 0.34f * up - 0.02f, 0.34f * up + 0.01f, abs( q.x ) ));
			float rim = step( -0.1f, up ) * step( up, 1.1f ) * (1f - smoothstep( 0.34f * up + 0.04f, 0.34f * up + 0.07f, abs( q.x ) ));
			float bang = max( step( abs( q.x ), 0.035f ) * step( -0.06f, q.y ) * step( q.y, 0.2f ), step( length( q - new Vector2( 0f, -0.15f ) ), 0.045f ) );
			col = mix( col, Ink, 0.85f * rim );
			col = mix( col, Warn * (0.6f + 0.9f * lit), body );
			col = mix( col, Cream, body * bang );
		}
		return col;
	}

	Vector3 Lit( Vector3 p, Vector3 n, Vector3 albedo )
	{
		var col = Vector3.Zero;
		for ( int k = 0; k < Loop.Rolled( Glows ); k++ )
		{
			if ( k >= GlowCount ) break;
			var delta = new Vector3( Glow[k].x, Glow[k].y, Glow[k].z ) - p;
			float d2 = dot( delta, delta ), reach = Glow[k].w;
			if ( d2 >= reach * reach ) continue;
			float window = 1f - d2 / (reach * reach);
			col += albedo * new Vector3( GlowTint[k].x, GlowTint[k].y, GlowTint[k].z ) * (window * window * (0.2f + 0.8f * max( dot( n, delta ) / sqrt( max( d2, 1e-4f ) ), 0f )) / (1f + d2 * 0.05f));
		}
		return col;
	}

	/// <summary>What a kart itself throws: sparks off its rear wheels in the colour of its drift's charge, grit off the shoulder, the flame at its exhaust and the burst as a boost begins, streaks of speed, the stars of a spin, the beam that sets it back.</summary>
	Vector3 Karts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( KIs[k].x < 0.5f ) continue;
			var h = K[k]; var drive = KDrive[k]; var push = KPush[k];
			float boost = push.x > Now ? max( push.y, 0.25f ) : 0f, spin = push.z - Now, lift = push.w - Now, fresh = Now - KAux[k].x;
			bool drifting = drive.w != 0f && KIs[k].y < 0.5f, grit = !drifting && KAux[k].z > 0.3f;
			var c = new Vector3( h.x, Ground + h.y, h.z );
			var tint = Seat( party, k );
			if ( lift > 0f && Glowing )
			{
				float along, beam = Column( eye, rd, depth, new Vector3( h.x, Ground, h.z ), 9f, 0.5f, out along );
				col += mix( tint, Cream, 0.45f ) * (0.3f * beam * smoothstep( 0f, 0.2f, lift ) * (0.8f + 0.2f * sin( along * 30f - Now * 10f )));
			}
			if ( boost <= 0f && !drifting && !grit && spin <= 0f && fresh > 0.4f ) continue;
			var hub = c + Up * 0.4f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 9f ) continue;
			var fwd = new Vector3( sin( h.w ), 0f, cos( h.w ) ); var right = new Vector3( fwd.z, 0f, -fwd.x );
			if ( (drifting || grit) && Sparkle )
			{
				int stage = grit ? 0 : drive.z >= Orange ? 2 : drive.z >= Blue ? 1 : 0;
				var tone = stage == 2 ? Amber : stage == 1 ? Azure : Cream * 0.6f;
				for ( int w = 0; w < 2; w++ )
				{
					float sideways = w == 0 ? -1f : 1f;
					var wheel = c - fwd * Rear.x + right * (sideways * Rear.y) + Up * 0.07f;
					if ( stage > 0 && Glowing )
					{
						var core = Soft( eye, rd, wheel, 0.13f + 0.05f * stage, 1f );
						if ( core.y < depth + 0.15f ) col += tone * (0.55f * core.x * core.x * (0.7f + 0.3f * sin( Now * 31f + k )));
					}
					for ( int j = 0; j < Loop.Rolled( 5 ); j++ )
					{
						uint seed = Random.Hash( (uint)(k * 32 + w * 8 + j), 23u );
						float beat = Now * (2.2f + 1.6f * Random.Float( seed )) + Random.Float( seed + 1u ), life = fract( beat );
						uint id = Random.Hash( seed, (uint)beat );
						var way = (right * (sideways * 0.25f - drive.w * 0.5f + Random.Float( id ) - 0.5f) - fwd * (0.5f + Random.Float( id + 1u )) + Up * (0.5f + 0.8f * Random.Float( id + 2u ))).Normal;
						var flown = wheel + way * ((1.7f + 1.4f * Random.Float( id + 3u )) * (1f + 0.35f * stage) * life) - Up * (3.4f * life * life);
						var at = new Vector3( flown.x, max( flown.y, c.y + 0.03f ), flown.z );
						if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
						float speck = Band( length( Facing( eye, rd, at ) ) / ((0.075f + 0.03f * stage) * (1f - 0.5f * life)), 0.6f );
						if ( grit ) col = mix( col, Dusty * 0.3f, clamp( 1.5f * speck * (1f - life), 0f, 0.9f ) );
						else col += tone * ((stage == 0 ? 0.35f : 1.3f) * speck * (1f - life * life));
					}
				}
			}
			if ( (boost > 0f || fresh < 0.35f) && (Sparkle || Glowing) )
			{
				var pipe = c - fwd * Rear.z + Up * Rear.w;
				float strong = max( boost, fresh < 0.35f ? 0.5f : 0f ), reach = (0.45f + 1.25f * strong) * (0.8f + 0.2f * sin( Now * 47f + k * 3f ));
				var cord = Near( eye, rd, pipe, pipe - fwd * reach );
				if ( cord.y < depth + 0.1f )
				{
					float wide = 0.05f + 0.16f * (1f - cord.z) * (0.6f + 0.4f * strong);
					var fire = mix( mix( Cream, Azure, smoothstep( 0f, 0.5f, cord.z ) ), Blaze( 1.1f - cord.z ), smoothstep( 0.3f, 0.8f, strong ) );
					col += fire * ((Glowing ? 1.3f : 0.7f) * (1f - smoothstep( wide * 0.35f, wide, cord.x )) * (1f - 0.7f * cord.z));
				}
				if ( fresh < 0.35f )
				{
					bool start = KAux[k].x >= GoAt && KAux[k].x - GoAt < 0.8f;
					var pop = Soft( eye, rd, pipe - fwd * 0.2f, (0.25f + 0.65f * Ease( fresh / 0.14f )) * (start ? 1.6f : 1f), 0.8f );
					if ( pop.y < depth + 0.3f ) col += mix( Amber, Cream, 0.45f ) * ((Glowing ? 0.9f : 0.4f) * pop.x * pop.x * exp( -fresh * 11f ));
				}
				if ( strong > 0.6f && Sparkle )
					for ( int j = 0; j < 4; j++ )
					{
						var from = c + right * ((j - 1.5f) * 0.3f) + Up * (0.2f + 0.22f * (j & 1)) - fwd * 0.4f;
						var line = Near( eye, rd, from, from - fwd * ((1.4f + 0.5f * j) * (0.7f + 0.3f * sin( Now * 19f + j * 2.1f + k ))) );
						if ( line.y > depth ) continue;
						col += mix( Cream, tint, 0.3f ) * (0.5f * (1f - line.z) * (1f - line.z) * (1f - smoothstep( 0.015f, 0.05f + 0.03f * line.z, line.x )));
					}
			}
			if ( spin > 0f && Sparkle )
				for ( int j = 0; j < 3; j++ )
				{
					float turn = Now * 8f + j * 2.0944f;
					var at = c + Up * 1.05f + new Vector3( sin( turn ), 0f, cos( turn ) ) * 0.48f;
					if ( dot( at - eye, rd ) > depth + 0.3f ) continue;
					col = mix( col, Yellow * 0.95f, clamp( 1.5f * Star( Facing( eye, rd, at ) / 0.2f ) * smoothstep( 0f, 0.25f, spin ), 0f, 1f ) );
				}
		}
		return col;
	}

	/// <summary>What a kart's rear wheels have thrown up behind it: tyre smoke where it slid, dust where it left the road, widening and rising as it thins.</summary>
	Vector3 Smoke( Vector3 col, int k, Vector3 eye, Vector3 rd, float depth )
	{
		var bound = TrBound[k];
		if ( bound.w <= 0f ) return col;
		var hub = new Vector3( bound.x, bound.y, bound.z ) - eye;
		float pass = dot( hub, rd );
		if ( dot( hub, hub ) - pass * pass > bound.w * bound.w ) return col;
		float cover = 0f, dusty = 0f, deep = 0f;
		var a = TrPt[k * Pts]; var thrownA = TrIs[k * Pts];
		for ( int j = 1; j < Loop.Rolled( Pts ); j++ )
		{
			if ( j >= TrN[k] ) break;
			var b = TrPt[k * Pts + j]; var thrownB = TrIs[k * Pts + j];
			float ageA = Now - a.w, ageB = Now - b.w;
			var cord = Near( eye, rd, new Vector3( a.x, a.y + 0.55f * ageA, a.z ), new Vector3( b.x, b.y + 0.55f * ageB, b.z ) );
			float age = mix( ageA, ageB, cord.z ), much = mix( thrownA.x + thrownA.y, thrownB.x + thrownB.y, cord.z ), q = cord.x / (0.16f + 0.62f * age);
			float here = (1f - q * q) * much * (1f - smoothstep( Hangs * 0.35f, Hangs, age ));
			if ( q < 1f && here > cover && cord.y < depth + 0.2f ) { cover = here; dusty = mix( thrownA.y, thrownB.y, cord.z ) / max( much, 1e-3f ); deep = cord.y; }
			a = b; thrownA = thrownB;
		}
		if ( cover <= 0.01f ) return col;
		var on = eye + rd * deep;
		float puff = Noise( new Vector2( on.x * 2.2f + on.z * 1.7f, on.y * 2.2f - Now * 0.9f ) );
		return mix( col, mix( Fume, Dusty, dusty ) * (0.4f + 0.2f * puff) + col * 0.3f, clamp( 0.8f * cover * smoothstep( 0.2f, 0.75f, puff ), 0f, 0.55f ) );
	}

	/// <summary>A rocket on its way: a hot head, a fizzing tail of fire and the sparks it sheds.</summary>
	Vector3 Rocketry( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int i = 0; i < Rockets; i++ )
		{
			if ( i >= RocketCount ) break;
			var head = new Vector3( Rk[i].x, Ground + Rk[i].y, Rk[i].z ); var way = new Vector3( RkWay[i].x, 0f, RkWay[i].y );
			var hub = head - way - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 7f ) continue;
			var cord = Near( eye, rd, head - way * 0.3f, head - way * 2.3f );
			if ( cord.y < depth + 0.1f )
			{
				float fizz = Noise( new Vector2( cord.z * 9f - Now * 14f, i * 7f + cord.x * 12f ) ), wide = 0.07f + 0.2f * cord.z;
				col += Blaze( 1.1f - cord.z * 1.2f ) * ((Glowing ? 1.2f : 0.6f) * (1f - smoothstep( wide * 0.3f, wide, cord.x )) * (1f - cord.z) * (0.55f + 0.9f * fizz));
			}
			if ( Glowing )
			{
				var core = Soft( eye, rd, head - way * 0.3f, 0.34f, 1f );
				if ( core.y < depth + 0.2f ) col += Hot * (0.9f * core.x * core.x * (0.8f + 0.2f * sin( Now * 53f )));
			}
			if ( !Sparkle ) continue;
			for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
			{
				uint seed = Random.Hash( (uint)(i * 16 + j), 37u );
				float beat = Now * (2.6f + 1.4f * Random.Float( seed )) + Random.Float( seed + 1u ), life = fract( beat );
				uint id = Random.Hash( seed, (uint)beat );
				var at = head - way * (0.4f + 2.4f * life) + new Vector3( Random.Float( id ) - 0.5f, Random.Float( id + 1u ) - 0.3f - 1.2f * life * life, Random.Float( id + 2u ) - 0.5f ) * (0.7f * life + 0.1f);
				if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
				col += mix( Hot, Amber, life ) * (1.2f * Star( Facing( eye, rd, at ) / (0.15f * (1f - 0.6f * life)) ) * (1f - life));
			}
		}
		return col;
	}

	/// <summary>What has just happened, in the air: a bump's stars, a wall's puff and its tyres hopping away, a landing's dust, a box in confetti, a rocket's fireball, oil spattered, a finish in the seat's colours.</summary>
	Vector3 Bursts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( what == 0 || what == Race.Boosted || what == Race.Lapped || what == Race.Rescued || what == Race.Jumped || what == Race.Aimed || age < 0f || age > 1.5f ) continue;
			var about = EvIs[e];
			var from = new Vector3( ev.x, Ground + about.z + 0.35f, ev.y );
			var hub = from + Up * 0.7f - eye;
			float pass = dot( hub, rd ), hard = 0.5f + 0.5f * clamp( about.w, 0f, 1f );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 14f ) continue;
			uint id = ((uint)e + (uint)(ev.z * 31f)) * 32u;
			if ( what == Race.Bumped || what == Race.Launched )
			{
				if ( age > 0.55f ) continue;
				if ( Glowing )
				{
					var flash = Soft( eye, rd, from, 0.25f + 0.55f * Ease( age / 0.1f ), 1f );
					if ( flash.y < depth + 0.4f ) col += (what == Race.Bumped ? Cream : Hot) * (0.8f * hard * flash.x * flash.x * exp( -age * 14f ));
				}
				if ( !Sparkle || what == Race.Launched ) continue;
				for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 29u );
					var at = Flung( from, (Random.Direction( h ) * 0.8f + Up * 0.6f).Normal, (3.5f + 2.5f * Random.Float( h + 1u )) * hard, 3.2f, 5f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, Yellow * 0.95f, clamp( 1.6f * Star( Facing( eye, rd, at ) / (0.2f * (1f - age / 0.55f) + 0.03f) ), 0f, 1f ) );
				}
			}
			else if ( what == Race.Walled )
			{
				if ( age > 0.8f || !Sparkle ) continue;
				var puff = Soft( eye, rd, from - Up * 0.1f, 0.35f + 0.9f * Ease( age / 0.35f ), 0.7f );
				if ( puff.y < depth + 0.3f ) col = mix( col, Dusty + col * 0.4f, clamp( 0.6f * puff.x * hard * (1f - age / 0.8f), 0f, 0.6f ) );
				for ( int j = 0; j < 3; j++ )
				{
					uint h = Random.Hash( id + (uint)j, 31u );
					var way = Random.Direction( h );
					var at = from + new Vector3( way.x, 0f, way.z ) * (1.8f * age * hard) + Up * (0.85f * abs( sin( age * 8f + j ) ) * (1f - age / 0.8f) - 0.2f);
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, Rubber * 2f, Band( length( Facing( eye, rd, at ) ) - 0.15f, 0.055f ) * (1f - smoothstep( 0.6f, 0.8f, age )) );
				}
			}
			else if ( what == Race.Landed )
			{
				if ( age > 0.6f || !Sparkle ) continue;
				for ( int j = 0; j < 4; j++ )
				{
					float turn = j * 1.5708f + ev.z;
					var puff = Soft( eye, rd, from - Up * 0.25f + new Vector3( sin( turn ), 0f, cos( turn ) ) * (0.3f + 1.2f * Ease( age / 0.4f )), 0.25f + 0.55f * age, 0.6f );
					if ( puff.y < depth + 0.2f ) col = mix( col, Dusty + col * 0.4f, clamp( 0.55f * puff.x * hard * (1f - age / 0.6f), 0f, 0.5f ) );
				}
			}
			else if ( what == Race.Struck )
			{
				if ( age > 1f ) continue;
				float heat = 1f - age;
				var ball = Soft( eye, rd, from + Up * (0.2f + 0.8f * age), 0.45f + 1.3f * Ease( age / 0.25f ), 0.85f );
				if ( ball.y < depth + 0.5f && (Sparkle || Glowing) )
				{
					float roll = Noise( new Vector2( ball.x * 5f + ev.z, age * 4f + ball.y ) );
					col = mix( col, mix( Soot * 1.4f, Blaze( heat * 1.2f - 0.25f * roll ) * (0.55f + 0.8f * heat * heat), smoothstep( 0.25f, 0.6f, heat ) ), clamp( ball.x * (1.9f - 0.9f * roll) * smoothstep( 0f, 0.35f, heat ), 0f, 0.93f ) );
				}
				if ( !Sparkle ) continue;
				for ( int j = 0; j < Loop.Rolled( 8 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 43u );
					var at = Flung( from, (Random.Direction( h ) + Up * 0.7f).Normal, 6f + 5f * Random.Float( h + 1u ), 3f, 7f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f || age > 0.7f ) continue;
					col += mix( Hot, Amber, age / 0.7f ) * (1.3f * Star( Facing( eye, rd, at ) / (0.19f * (1f - age / 0.7f) + 0.03f) ));
				}
			}
			else if ( what == Race.Slipped || what == Race.Dropped )
			{
				if ( age > 0.5f || !Sparkle ) continue;
				for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 47u );
					var at = Flung( from - Up * 0.2f, (Random.Direction( h ) * 0.9f + Up * 0.8f).Normal, 2.2f + 2.4f * Random.Float( h + 1u ), 2.5f, 8f, age );
					if ( dot( at - eye, rd ) > depth + 0.05f ) continue;
					col = mix( col, Ink * 1.5f, clamp( 1.6f * Band( length( Facing( eye, rd, at ) ), 0.075f * (1f - age) ), 0f, 0.95f ) );
				}
			}
			else if ( what == Race.Picked || what == Race.Finished )
			{
				bool home = what == Race.Finished;
				var tint = Seat( party, about.x );
				if ( Glowing && age < 0.3f )
				{
					var flash = Soft( eye, rd, from + Up * 0.2f, 0.4f + 0.9f * Ease( age / 0.12f ), 1f );
					if ( flash.y < depth + 0.4f ) col += mix( tint, Cream, 0.6f ) * (0.8f * flash.x * flash.x * exp( -age * 11f ));
				}
				if ( !Sparkle ) continue;
				for ( int j = 0; j < Loop.Rolled( 14 ); j++ )
				{
					uint h = Random.Hash( id + (uint)j, 19u );
					float life = (home ? 1f : 0.6f) + 0.5f * Random.Float( h );
					if ( age > life ) continue;
					var at = Flung( from + Up * 0.2f, (Random.Direction( h + 1u ) * 0.8f + Up * (home ? 1.4f : 0.9f)).Normal, (home ? 7f : 4f) + 4f * Random.Float( h + 2u ), 3f, 6f, age ) + new Vector3( sin( age * 7f + j ), 0f, cos( age * 6f + j * 2f ) ) * (0.12f * age);
					var q = Facing( eye, rd, at );
					float flip = abs( sin( age * (10f + 6f * Random.Float( h + 3u )) + j ) ), size = 0.1f;
					if ( abs( q.x ) > size || abs( q.y ) > size * (0.25f + 0.75f * flip) || dot( at - eye, rd ) > depth ) continue;
					int hue = (int)(Random.Float( h + 4u ) * 4f);
					col = (home ? (hue == 0 ? Cream : hue == 1 ? Yellow : tint * 1.3f) : Gaudy( hue + j )) * (0.45f + 0.4f * flip) * (1f - 0.5f * smoothstep( life - 0.25f, life, age ));
				}
			}
		}
		return col;
	}

	/// <summary>The first kart is home: two volleys of fireworks go off over the line, and confetti comes down on it.</summary>
	Vector3 Cheered( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		float gone = Now - HomeAt;
		for ( int i = 0; i < Loop.Rolled( Shells ); i++ )
		{
			float since = gone - 0.25f - 0.5f * i, age = since > Volley ? since - Volley : since;
			if ( age < 0f || age > 1.7f ) continue;
			var from = Shell( i );
			var hub = from - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 18f ) continue;
			var tone = Gaudy( i + (since > Volley ? 2 : 0) );
			if ( Glowing && age < 0.3f )
			{
				var flash = Soft( eye, rd, from, 0.5f + 2f * Ease( age / 0.12f ), 1f );
				col += mix( tone, Cream, 0.5f ) * (0.9f * flash.x * flash.x * exp( -age * 12f ));
			}
			if ( !Sparkle ) continue;
			for ( int j = 0; j < Loop.Rolled( 16 ); j++ )
			{
				uint h = Random.Hash( (uint)(i * 32 + j), since > Volley ? 53u : 41u );
				var at = Flung( from, Random.Direction( h ), 7.5f + 2.5f * Random.Float( h + 1u ), 2.8f, 2.2f, age );
				float twinkle = age > 0.9f ? step( 0.4f, fract( age * 9f + j * 0.37f ) ) : 1f;
				col += (j % 4 == 0 ? Cream : tone) * (1.3f * Star( Facing( eye, rd, at ) / (0.24f * (1f - 0.3f * age)) ) * twinkle * (1f - smoothstep( 1.1f, 1.7f, age )));
			}
		}
		if ( !Sparkle ) return col;
		var over = new Vector3( Stripe.x, Ground + 2.8f, Stripe.y ) - eye;
		float by = dot( over, rd );
		if ( by < 0f || dot( over, over ) - by * by > 30f ) return col;
		for ( int j = 0; j < Loop.Rolled( Rain ); j++ )
		{
			uint h = Random.Hash( (uint)j, 59u );
			float fall = gone * (0.28f + 0.14f * Random.Float( h )) + Random.Float( h + 1u ), life = fract( fall );
			uint id = Random.Hash( h, (uint)fall );
			float out2 = (Random.Float( id ) - 0.5f) * 7f, on = (Random.Float( id + 1u ) - 0.5f) * 5f;
			var at = new Vector3( Stripe.x + Stripe.w * out2 + Stripe.z * on + 0.25f * sin( gone * 3f + j ), Ground + 5.6f - 5.5f * life, Stripe.y - Stripe.z * out2 + Stripe.w * on + 0.25f * cos( gone * 2.6f + j ) );
			var q = Facing( eye, rd, at );
			float flip = abs( sin( gone * (7f + 5f * Random.Float( id + 2u )) + j ) ), size = 0.1f;
			if ( abs( q.x ) > size || abs( q.y ) > size * (0.25f + 0.75f * flip) || dot( at - eye, rd ) > depth ) continue;
			col = mix( col, Gaudy( j ) * (0.45f + 0.4f * flip), smoothstep( 0f, 0.5f, Cheers - gone ) );
		}
		return col;
	}

	/// <summary>The gantry's lamps: red from its ends to its middle, a beat apart, each with its flare; when they go out, a flash of green.</summary>
	Vector3 Lights( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		float gone = Now - GoAt, beats = Count >= 0f ? 1f + floor( Count * 3f / Race.Lights ) : 0f, out2 = gone >= 0f && gone < 1f ? exp( -gone * 4.5f ) : 0f;
		for ( int i = 0; i < Lamps; i++ )
		{
			float rank = 2f - abs( i - 2f ), since = Count - rank * Race.Lights / 3f;
			float lit = beats > rank ? 0.8f + 1.2f * exp( -since * 7f ) : out2;
			if ( lit <= 0.01f ) continue;
			var lamp = new Vector3( Bulb.x + BulbRow.x * (i - 2f) * Bulb.w, Ground + Bulb.y, Bulb.z + BulbRow.y * (i - 2f) * Bulb.w );
			if ( dot( lamp - eye, rd ) > depth + 0.25f ) continue;
			var q = Facing( eye, rd, lamp );
			if ( abs( q.x ) > 1.5f || abs( q.y ) > 0.8f ) continue;
			float core = max( 1f - dot( q, q ) / 0.3f, 0f );
			float flare = Glowing ? Band( q.y, 0.035f ) * max( 1f - abs( q.x ) / 1.4f, 0f ) + 0.5f * Band( q.x, 0.035f ) * max( 1f - abs( q.y ) / 0.7f, 0f ) : 0f;
			col += (beats > rank ? Stop : Go) * (lit * (pow( core, 7f ) * 1.6f + (Glowing ? 0.22f : 0.08f) * core * core + 0.6f * flare));
		}
		return col;
	}

	[Draw( After = Stage.Lighting )]
	Color Show( in ScreenPixel px )
	{
		if ( !Live ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		if ( !sky )
		{
			var p = eye + rd * depth;
			float y = p.y - Ground;
			if ( y > -0.6f && y < 9f && abs( p.x ) < Span + 3f && abs( p.z ) < Span + 3f )
			{
				var surface = Scene.Albedo.Sample( px.Uv );
				var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( surface.a >= 0.5f && normal.Length > 0.5f )
				{
					var n = normal.Normal;
					if ( GlowCount > 0 ) col += Lit( p, n, surface.Rgb );
					if ( n.y > 0.5f && y < RaceTable.Lip + 0.6f && abs( p.x ) < Span && abs( p.z ) < Span )
					{
						var xz = new Vector2( p.x, p.z );
						bool low = y < 0.15f;
						if ( low && Sparkle ) col = Skidded( col, xz );
						if ( SlickCount > 0 ) col = Slicked( col, xz, y );
						if ( low && Glowing ) col = Padded( col, xz );
						if ( low && Glowing && Now - LineAt < 1.2f ) col = Lined( col, xz );
						if ( Sparkle && Now - EvAt < 0.55f ) col = Ringed( col, xz, y );
						col = Under( col, xz, y );
						if ( Guiding && (Wrong || Glowing) ) col = Guided( col, xz, y );
						if ( RocketCount > 0 ) col = Hunted( col, xz, y );
					}
				}
			}
		}
		if ( Busy > 0 ) col = Karts( col, eye, rd, depth );
		if ( Sparkle && Smokes > 0 )
			for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ ) col = Smoke( col, k, eye, rd, depth );
		if ( RocketCount > 0 ) col = Rocketry( col, eye, rd, depth );
		if ( Now - EvAt < 1.6f ) col = Bursts( col, eye, rd, depth );
		if ( HomeAt > 0f && Now - HomeAt < Cheers ) col = Cheered( col, eye, rd, depth );
		if ( Lamped && (Count >= 0f || Now - GoAt < 1f) ) col = Lights( col, eye, rd, depth );
		if ( RocketCount > 0 ) col = Warned( col, eye, rd );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
