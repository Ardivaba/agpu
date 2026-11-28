using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the pool table, read from Cue's ledgers and never written into its rules.
/// Each frame the seats, the table's balls and what has happened are copied into this component's own tables (or
/// staged by TestShow, for pictures), and one pass after the lighting draws them on the cloth and in the air over it.
/// Every seat's ball lies in a bold ring of its colour: bright when it may shoot, dull while it rolls too fast or
/// rests after a shot, with a ring that pops out of it the moment it may shoot again; doubled by a white ring while
/// nothing can pot it; beating red on its last life; its lives are pips in front of it, and one that it takes back (by potting a seat) pops white. A seat somebody plays wears a
/// wider broken ring that turns and beats round all of that, and a wedge of its colour hangs over its ball, in front
/// of everything, so it is found at a glance; while it waits to come back the wedge hangs over its spot.
/// From every seat that may shoot runs its line the way it faces, as far as the first thing its ball would meet: a
/// cushion (then the line it would come off along), another ball (then the line that ball would leave along, through
/// its middle, gold and all the way when that ends in a pocket, whose rim then beats in the seat's colour) or a
/// pocket (a red ring and a cross: it would pot itself). A circle lies where the ball would be at that meeting. The
/// line is of dashes that run forward; while the seat draws, it is solid and thicker as far as the ball would roll
/// with what is drawn so far, with a dot where it would stop short, and a ring round the ball fills; drawn to the
/// full the ring burns. A bot's line is thin and faint, and fades out a few metres from its ball.
/// A rolling ball leaves a tail in its colour, longer the faster it rolls. One of the table's balls wears a pale
/// ring, and the ring and tail of the seat that last struck it for as long as it is that seat's.
/// A pocket's potting line (a ball whose middle crosses it is gone) is a rim that reddens as a ball comes near and
/// flickers while one hangs within TeeterNear of it; inside it the cloth is dark; rings creep out of it all round
/// long, and when the pockets are told to have grown a ring runs out of each. A ball that hangs there is ringed red.
/// A shot: a ring and a wedge of dust behind the ball, bigger the harder. Two balls meeting: a star in the colour of
/// who struck, bigger the faster. A cushion: a flash along it. A seat potted: the cloth flashes, rays burst from the
/// pocket in the colour of the seat that is credited, and a line runs from that seat to the pocket; nobody's doing,
/// it is grey rings and a cross and no rays; the last life, all of it bigger and a red cross. Potted off a cushion
/// or through one of the table's balls, the shot's path is traced in gold. One of the table's balls potted: a small
/// ring into the pocket. A ball put back: a ring that closes on its spot (a seat's from the moment it is potted). A
/// shot knocked away: its ring flies apart. The break: a shock ring from the white to every cushion.
/// PARTY LIGHTS in the effects panel (F1) switches the glow along the cushions, which warms with the fastest ball,
/// and the winner's column of light; PARTICLES the dust of a shot, the sparks of a hard meeting and the winner's
/// stars. Everything else is a mark of the game and always draws.
/// </summary>
[Title( "Cue effects" ), Category( "Party" ), Icon( "sports_baseball" ), Order( 99 )]
public sealed class CueFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f;
	/// <summary>The rings round a seat's ball, from its middle: its own, the one that says nothing can pot it, the one its shot fills, the one of a seat somebody plays; the wedge hangs MarkHigh over the cloth.</summary>
	public const float FootAt = 0.92f, Shield = 1.09f, Power = 1.3f, Mine = 1.56f, MarkHigh = 3f;
	/// <summary>The cloth under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>A tail is at its whitest and a meeting at its biggest at Fastest metres a second; a ball within TeeterNear of a potting line hangs there.</summary>
	public const float Fastest = Cue.ShotMost, TeeterNear = 0.4f, GainSeconds = 0.7f;
	public const float HitSeconds = 0.4f, SunkSeconds = 1.3f, ShotSeconds = 0.45f, LostSeconds = 0.5f, BrokeSeconds = 0.9f, WiderSeconds = 1.1f, TraceSeconds = 1.7f, ReadySeconds = 0.3f, BankSeconds = 0.35f, SpotSeconds = 0.45f;
	public const int Hits = 16, Things = Party.Max + Cue.Balls;
	public const float ShowLap = 11f;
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
	/// <summary>For pictures: marks nobody plays for, eleven seconds long and then again, at spots of their own (the balls' models are not moved). 1: the break's ring at 0.3. Seat 0, played by somebody, aims at one of the table's balls so that it leaves for the far middle pocket, draws from 1 to the full at 1.9, shoots at 2.4, meets the ball at 2.72; the ball is potted at 3.2 and put back at 5. Seat 1 aims off the far cushion all lap, shoots at 8, comes off the cushion at 8.55, meets seat 3 at 9.1, which hung at the near right pocket all lap and is potted at 9.25: off the cushion. Seat 2 cannot be potted until 5, draws and is knocked out of its shot at 5.5. Seat 6, a life down, draws at 2.5, shoots at 3 and at 3.28 meets seat 4, on its last life, which is potted for good at 3.45, and takes its life back. Seat 5 aims into the far middle pocket, shoots at 6.4, pots itself at 6.65, is back at 7.75 and cannot be potted after. Seat 7 aims at a cushion. One of the table's balls rolls to and fro as seat 5's. The pockets grow at 6. 2: seat 2 wins at 1 second.</summary>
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
	[Local] public float Pocket;          // a pocket's radius now
	[Local] public float Warm;            // how fast the fastest ball rolls 0..1, followed softly
	[Local] public float WiderAt;         // Clock the pockets were last told to have grown
	[Local] public float BrokeAt;         // Clock of the break
	[Local] public Vector2 BrokeFrom;     // where the white stood
	[Local] public int Handled;           // events of the table already seen
	[Local] public int HitNext;           // meetings so far; meeting n is in slot n % Hits
	[Local] public int Lives;             // lives a seat began with
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the cloth
	[Buffer( Party.Max )] public Vector4[] Foot;     // a seat's ball: x, z, 0 = on the table (-1: not in the round, 1: waiting to be put back), 1 = somebody plays it
	[Buffer( Party.Max )] public Vector4[] Roll;     // the way it rolls (x, z), how fast, 1 = it hangs at a pocket
	[Buffer( Party.Max )] public Vector4[] Was;      // how it rolled a frame ago (x, z), Clock it last became able to shoot, 1 = it was able a frame ago
	[Buffer( Party.Max )] public Vector4[] Aim;      // the way its shot would leave (x, z: the way it faces and what it still rolls), how far its shot is drawn 0..1, 0: it cannot shoot, 1: it may, 2: it draws
	[Buffer( Party.Max )] public Vector4[] Ghost;    // where its ball would first meet something: x, z, how far that is, what (0: nothing, 1: a cushion, 2: a ball, 3: a pocket)
	[Buffer( Party.Max )] public Vector4[] Leave;    // the line after that meeting: from x, z to x, z
	[Buffer( Party.Max )] public Vector4[] LeaveIs;  // 3 = that line ends in a pocket, how far the ball would roll with what is drawn
	[Buffer( Party.Max )] public Vector4[] Heart;    // lives left, seconds it still cannot be potted, seconds until it is put back, Clock it last took a life back
	[Buffer( Party.Max )] public Vector4[] Spot;     // where it is put back: x, z
	[Buffer( Party.Max )] public Vector4[] Fired;    // its last shot: x, z, the Clock, how hard 0..1
	[Buffer( Party.Max )] public Vector4[] FiredIs;  // the way it was shot (x, z)
	[Buffer( Party.Max )] public Vector4[] Via;      // the cushion it last came off: x, z, the Clock
	[Buffer( Party.Max )] public Vector4[] Combo;    // where one of the table's balls sent by another seat last met it: x, z, the Clock, that seat
	[Buffer( Party.Max )] public Vector4[] Sink;     // the pocket it was last potted in: x, z, the Clock, the seat that is credited (-1: nobody)
	[Buffer( Party.Max )] public Vector4[] SinkIs;   // where the credited seat was then (x, z), 1 = it was its last life, how it was done (0: straight, 1: off a cushion, 2: through one of the table's balls)
	[Buffer( Party.Max )] public Vector4[] SinkVia;  // where that shot was made (x, z), the cushion or the ball it went by (x, z)
	[Buffer( Party.Max )] public Vector4[] Shed;     // where its drawn shot was knocked away: x, z, the Clock, how far it was drawn
	[Buffer( Cue.Balls )] public Vector4[] Orb;      // one of the table's balls: x, z, the way it rolls (x, z)
	[Buffer( Cue.Balls )] public Vector4[] OrbIs;    // 1 = on the table, the seat it is of (-1: nobody), how fast it rolls, 1 = it hangs at a pocket
	[Buffer( Hits )] public Vector4[] Hit;           // x, z, the Clock, what (Cue.Clack, Knock, Bank, Potted, Spotted)
	[Buffer( Hits )] public Vector4[] HitIs;         // the seat whose colour it wears (-1: nobody), how much (metres a second)
	[Buffer( Cue.Pockets )] public Vector4[] Hole;   // a pocket: x, z, how near the nearest ball is to its potting line 0..1, 1 = a ball hangs there
	[Buffer( Cue.Pockets )] public Vector4[] HoleIs; // the seat whose shot as aimed would pot a ball here + 1 (0: nobody)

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
	/// <summary>How far along a straight roll from a spot a ball comes within r of a point (0: it is within already and rolls deeper, -1: never).</summary>
	static float Meets( Vector2 at, Vector2 way, Vector2 centre, float r )
	{
		var oc = at - centre;
		float toward = dot( oc, way ), inside = dot( oc, oc ) - r * r;
		if ( inside <= 0f ) return toward < -1e-3f ? 0f : -1f;
		float root = toward * toward - inside;
		return root < 0f || toward > 0f ? -1f : -toward - sqrt( root );
	}

	/// <summary>How far a spot is from the stretch a to b, how far along it (0..1), and how long the stretch is.</summary>
	static Vector3 Along( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		float span = max( dot( ab, ab ), 1e-6f ), s = clamp( dot( p - a, ab ) / span, 0f, 1f );
		return new Vector3( length( p - a - ab * s ), s, sqrt( span ) );
	}

	/// <summary>How far a ball let go at this speed rolls before it stops.</summary>
	static float Rolls( float fast ) => fast / Cue.Drag - Cue.Rubs / (Cue.Drag * Cue.Drag) * log( 1f + fast * Cue.Drag / Cue.Rubs );
	static Vector2 Went( Vector2 a, Vector2 b, float since, float until, float t ) => a + (b - a) * clamp( (t - since) / (until - since), 0f, 1f );
	static Vector2 Unit( Vector2 v ) => v / max( length( v ), 1e-4f );

	void Noted( int what, Vector2 at, float when, float seat, float much )
	{
		int slot = HitNext % Hits;
		HitNext++;
		Hit[slot] = new Vector4( at.x, at.y, when, what );
		HitIs[slot] = new Vector4( seat, much, 0f, 0f );
	}

	void Staged( int slot, int what, Vector2 at, float when, float seat, float much )
	{
		Hit[slot] = new Vector4( at.x, at.y, when, what );
		HitIs[slot] = new Vector4( seat, much, 0f, 0f );
	}

	/// <summary>A ball rolling from a spot along a way: how far it goes before it meets something, what that is (0: nothing, 1: a cushion, 2: a ball, 3: a pocket) and which (the cushion: 0 a side one, 1 the far or the near; the ball: a seat, or Party.Max and up for the table's; the pocket). The balls `skip` and `also` are not there.</summary>
	Vector3 Cast( Vector2 at, Vector2 way, int skip, int also )
	{
		float wide = Cue.Wide - Cue.Ball, deep = Cue.Deep - Cue.Ball;
		float tx = way.x > 1e-4f ? (wide - at.x) / way.x : way.x < -1e-4f ? (-wide - at.x) / way.x : 1e9f;
		float tz = way.y > 1e-4f ? (deep - at.y) / way.y : way.y < -1e-4f ? (-deep - at.y) / way.y : 1e9f;
		float run = max( min( tx, tz ), 0f ), kind = 1f, which = tx < tz ? 0f : 1f;
		var wall = at + way * run;
		bool open = false;
		for ( int p = 0; p < Cue.Pockets; p++ ) if ( length( wall - Cue.PocketAt( p ) ) < Pocket + Cue.Mouth ) open = true;
		if ( open ) { kind = 0f; run += 2f; }
		for ( int p = 0; p < Cue.Pockets; p++ )
		{
			float reached = Meets( at, way, Cue.PocketAt( p ), Pocket - Cue.Lip );
			if ( reached >= 0f && reached < run ) { run = reached; kind = 3f; which = p; }
		}
		for ( int i = 0; i < Things; i++ )
		{
			bool seat = i < Party.Max;
			int b = seat ? 0 : i - Party.Max, k = seat ? i : 0;
			bool there = i != skip && i != also && (seat ? Foot[k].z > -0.5f && Foot[k].z < 0.5f : OrbIs[b].x > 0.5f);
			var centre = seat ? new Vector2( Foot[k].x, Foot[k].y ) : new Vector2( Orb[b].x, Orb[b].y );
			float reached = there ? Meets( at, way, centre, Cue.Ball * 2f ) : -1f;
			if ( reached >= 0f && reached < run ) { run = reached; kind = 2f; which = i; }
		}
		return new Vector3( run, kind, which );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var cue = Scene.First<Cue>();
		bool here = party.IsValid() && party.Floor == Party.Cue && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !cue.IsValid() || !cue.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		if ( !Live || cue.Round != Round )
		{
			Live = true; Round = cue.Round; Began = Now; before = Now; Handled = 0; HitNext = 0; WiderAt = -100f; BrokeAt = -100f; Winner = -1; WonAt = -100f; Warm = 0f;
			for ( int k = 0; k < Party.Max; k++ )
			{
				Was[k] = new Vector4( 0f, 0f, -100f, 0f ); Fired[k] = new Vector4( 0f, 0f, -100f, 0f ); FiredIs[k] = Vector4.Zero; Via[k] = new Vector4( 0f, 0f, -100f, 0f ); Combo[k] = new Vector4( 0f, 0f, -100f, -1f );
				Sink[k] = new Vector4( 0f, 0f, -100f, -1f ); SinkIs[k] = Vector4.Zero; SinkVia[k] = Vector4.Zero; Shed[k] = new Vector4( 0f, 0f, -100f, 0f ); Heart[k] = new Vector4( 9f, 0f, 0f, -100f );
			}
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; }
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Cue );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		Lives = Cue.LivesFor( party.Players );
		Pocket = cue.Pocket;
		float t = Now - Began;
		int show = TestShow;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		var s0 = Cue.SpawnAt( 0 ); var s1 = Cue.SpawnAt( 1 ); var s4 = Cue.SpawnAt( 4 ); var s5 = Cue.SpawnAt( 5 ); var s6 = Cue.SpawnAt( 6 );
		var s3 = new Vector2( 9.95f, 4.45f ); var object0 = new Vector2( -3f, 0.5f ); var bank = new Vector2( 6f, -4.8f );
		var far4 = Cue.PocketAt( 4 ); var near3 = Cue.PocketAt( 3 ); var far0 = Cue.PocketAt( 0 );
		var ghost0 = object0 - Unit( far4 - object0 ) * (Cue.Ball * 2f);
		var ghost3 = s3 - Unit( near3 - s3 ) * (Cue.Ball * 2f);
		var ghost4 = s4 - Unit( far0 - s4 ) * (Cue.Ball * 2f);
		if ( show > 0 )
		{
			Lives = 3;
			Pocket = show == 1 && t >= 6f ? 1.6f : Cue.PocketFirst;
			WiderAt = show == 1 && t >= 6f ? lapAt + 6f : -100f;
			BrokeAt = show == 1 && t >= 0.3f ? lapAt + 0.3f : -100f; BrokeFrom = new Vector2( -Cue.Wide + 2.2f, 0f );
			Winner = show == 2 && t >= 1f ? 2 : -1; WonAt = lapAt + 1f;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; }
			for ( int b = 0; b < Cue.Balls; b++ ) { Orb[b] = Vector4.Zero; OrbIs[b] = new Vector4( 0f, -1f, 0f, 0f ); }
			for ( int k = 0; k < Party.Max; k++ )
			{
				Fired[k] = new Vector4( 0f, 0f, -100f, 0f ); Via[k] = new Vector4( 0f, 0f, -100f, 0f ); Sink[k] = new Vector4( 0f, 0f, -100f, -1f ); Shed[k] = new Vector4( 0f, 0f, -100f, 0f );
			}
			if ( show == 1 )
			{
				Orb[0] = new Vector4( BrokeFrom.x, BrokeFrom.y, 1f, 0f ); OrbIs[0] = new Vector4( 1f, -1f, 0f, 0f );
				var drop = far4 - Unit( far4 - object0 ) * 1.1f;
				var rolled = t < 5f ? Went( object0, drop, 2.72f, 3.2f, t ) : Vector2.Zero; var to4 = Unit( far4 - object0 );
				Orb[1] = new Vector4( rolled.x, rolled.y, to4.x, to4.y ); OrbIs[1] = new Vector4( t < 3.2f || t >= 5f ? 1f : 0f, t >= 2.72f && t < 5f ? 0f : -1f, t >= 2.72f && t < 3.2f ? 13f : 0f, 0f );
				float swing = cos( 5f * t );
				Orb[2] = new Vector4( 0.9f + 1.5f * sin( 5f * t ), -2.2f, swing > 0f ? 1f : -1f, 0f ); OrbIs[2] = new Vector4( 1f, 5f, 7.5f * abs( swing ), 0f );
				if ( t >= 2.4f ) { Fired[0] = new Vector4( s0.x, s0.y, lapAt + 2.4f, 1f ); FiredIs[0] = new Vector4( Unit( ghost0 - s0 ).x, Unit( ghost0 - s0 ).y, 0f, 0f ); }
				if ( t >= 2.72f ) Staged( 0, Cue.Knock, (ghost0 + object0) * 0.5f, lapAt + 2.72f, 0f, 15f );
				if ( t >= 3.2f ) Staged( 1, Cue.Potted, far4, lapAt + 3.2f, 0f, 10f );
				if ( t >= 5f ) Staged( 2, Cue.Spotted, Vector2.Zero, lapAt + 5f, -1f, 0f );
				if ( t >= 3f ) { Fired[6] = new Vector4( s6.x, s6.y, lapAt + 3f, 0.55f ); FiredIs[6] = new Vector4( Unit( ghost4 - s6 ).x, Unit( ghost4 - s6 ).y, 0f, 0f ); }
				if ( t >= 3.28f ) Staged( 3, Cue.Clack, (ghost4 + s4) * 0.5f, lapAt + 3.28f, 6f, 14f );
				if ( t >= 3.45f ) { Sink[4] = new Vector4( far0.x, far0.y, lapAt + 3.45f, 6f ); SinkIs[4] = new Vector4( ghost4.x, ghost4.y, 1f, 0f ); }
				if ( t >= 5.5f ) Shed[2] = new Vector4( Cue.SpawnAt( 2 ).x, Cue.SpawnAt( 2 ).y, lapAt + 5.5f, 0.55f );
				if ( t >= 6.4f ) { Fired[5] = new Vector4( s5.x, s5.y, lapAt + 6.4f, 0.2f ); FiredIs[5] = new Vector4( Unit( far4 - s5 ).x, Unit( far4 - s5 ).y, 0f, 0f ); }
				if ( t >= 6.65f ) { Sink[5] = new Vector4( far4.x, far4.y, lapAt + 6.65f, -1f ); SinkIs[5] = Vector4.Zero; }
				if ( t >= 7.75f ) Staged( 4, Cue.Spotted, Cue.SpotAt( 2 ), lapAt + 7.75f, 5f, 0f );
				if ( t >= 8f ) { Fired[1] = new Vector4( s1.x, s1.y, lapAt + 8f, 0.8f ); FiredIs[1] = new Vector4( Unit( bank - s1 ).x, Unit( bank - s1 ).y, 0f, 0f ); }
				if ( t >= 8.55f ) Staged( 5, Cue.Bank, bank, lapAt + 8.55f, 1f, 15f );
				if ( t >= 9.1f ) Staged( 6, Cue.Clack, (ghost3 + s3) * 0.5f, lapAt + 9.1f, 1f, 13f );
				if ( t >= 9.25f ) { Sink[3] = new Vector4( near3.x, near3.y, lapAt + 9.25f, 1f ); SinkIs[3] = new Vector4( ghost3.x, ghost3.y, 0f, 1f ); SinkVia[3] = new Vector4( s1.x, s1.y, bank.x, bank.y ); }
			}
		}
		else
		{
			int next = cue.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Cue.Events );
			for ( int e = 0; e < Cue.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = cue.Event[n % Cue.Events]; var about = cue.EventIs[n % Cue.Events];
				var where = new Vector2( ev.x, ev.y );
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), orb = clamp( Whole( about.y ), 0, Cue.Balls - 1 ), other = Whole( about.z );
				bool seated = about.x > -0.5f;
				float owner = cue.OrbIs[orb].y > 0.5f && ev.z - cue.OrbIs[orb].z < Cue.Owns ? cue.OrbIs[orb].y - 1f : -1f;
				if ( what == Cue.Shot ) { Fired[seat] = new Vector4( ev.x, ev.y, ev.z, about.w ); FiredIs[seat] = new Vector4( sin( party.At[seat].w ), cos( party.At[seat].w ), 0f, 0f ); }
				else if ( what == Cue.Clack ) Noted( Cue.Clack, where, ev.z, seat, about.w );
				else if ( what == Cue.Knock )
				{
					Noted( Cue.Knock, where, ev.z, seated ? (other >= 0 ? other : seat) : owner, about.w );
					if ( seated && other >= 0 ) Combo[seat] = new Vector4( ev.x, ev.y, ev.z, other );
				}
				else if ( what == Cue.Bank ) Noted( Cue.Bank, where, ev.z, owner, about.w );
				else if ( what == Cue.Potted ) Noted( Cue.Potted, where, ev.z, about.x, about.w );
				else if ( what == Cue.Spotted ) Noted( Cue.Spotted, where, ev.z, about.x, 0f );
				else if ( what == Cue.Lost ) Shed[seat] = new Vector4( ev.x, ev.y, ev.z, about.w );
				else if ( what == Cue.Broke ) { BrokeAt = ev.z; BrokeFrom = where; }
				else if ( what == Cue.Wider ) WiderAt = ev.z;
				else if ( what == Cue.Won ) { Winner = seat; WonAt = ev.z; }
				else if ( what == Cue.Sunk )
				{
					int by = clamp( other, 0, Party.Max - 1 );
					bool credited = other >= 0;
					var met = cue.Met[seat]; var combo = Combo[seat];
					bool through = credited && Whole( combo.w ) == other && ev.z - combo.z < Cue.Credits && combo.z > (Whole( met.y ) - 1 == other ? met.x : -100f);
					bool cushioned = credited && !through && Via[by].z > Fired[by].z && ev.z - Fired[by].z < 6f;
					Sink[seat] = new Vector4( ev.x, ev.y, ev.z, credited ? other : -1f );
					SinkIs[seat] = new Vector4( credited ? party.At[by].x : 0f, credited ? party.At[by].z : 0f, about.w < 0.5f ? 1f : 0f, through ? 2f : cushioned ? 1f : 0f );
					SinkVia[seat] = new Vector4( Fired[by].x, Fired[by].y, through ? combo.x : Via[by].x, through ? combo.y : Via[by].y );
				}
			}
			Handled = next;
			for ( int b = 0; b < Cue.Balls; b++ )
			{
				var orb = cue.Orb[b]; var kind = cue.OrbIs[b];
				var go = new Vector2( orb.z, orb.w );
				float fast = length( go );
				Orb[b] = new Vector4( orb.x, orb.y, fast > 0.01f ? go.x / fast : 1f, fast > 0.01f ? go.y / fast : 0f );
				OrbIs[b] = new Vector4( kind.x, kind.y > 0.5f && Now - kind.z < Cue.Owns ? kind.y - 1f : -1f, fast, 0f );
			}
		}
		float fastest = 0f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && Intact, away = cue.Life[k].z > 0f;
			var at = new Vector2( party.At[k].x, party.At[k].z ); var go = new Vector2( party.Go[k].x, party.Go[k].z );
			var way = new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
			var hand = cue.Hand[k]; var life = cue.Life[k];
			float fast = length( go ), drawn = hand.y > 0f ? hand.x : 0f, left = life.x, back = max( life.z - Now, 0f );
			float spared = max( max( life.y - Now, party.Phase == Party.Play ? Cue.Opens - cue.Elapsed : 0f ), 0f );
			bool may = party.Stunned[k] <= 0f && Now >= hand.z && fast <= Cue.Still && cue.Winner < 0;
			bool human = party.Bot[k] == 0 || TestView == k + 1;
			var spot = Cue.SpotAt( Whole( life.w ) );
			if ( show == 0 && there && !away )
			{
				var was = new Vector2( Was[k].x, Was[k].y );
				bool side = was.x * go.x < 0f && abs( at.x ) > Cue.Wide - Cue.Ball - 0.4f, ends = was.y * go.y < 0f && abs( at.y ) > Cue.Deep - Cue.Ball - 0.4f;
				if ( (side || ends) && length( was ) > Cue.Clacks )
				{
					Via[k] = new Vector4( at.x, at.y, Now, 0f );
					Noted( Cue.Bank, at, Now, k, length( was ) );
				}
			}
			if ( show > 0 )
			{
				at = Cue.SpawnAt( k ); there = Intact; away = false; go = Vector2.Zero; left = 3f; spared = 0f; back = 0f; drawn = 0f; may = true; human = k == 0;
				way = Unit( -at ); hand = Vector4.Zero;
				if ( show == 1 )
				{
					if ( k == 0 )
					{
						way = Unit( ghost0 - s0 ); at = Went( s0, ghost0, 2.4f, 2.72f, t );
						if ( t >= 1f && t < 2.4f ) drawn = clamp( (t - 1f) / Cue.DrawSeconds, 0.001f, 1f );
						if ( t >= 2.4f && t < 2.72f ) go = way * 16f;
						may = t < 2.4f || t >= 3.4f;
					}
					if ( k == 1 )
					{
						var off = Unit( ghost3 - bank );
						way = t < 8.55f ? Unit( bank - s1 ) : off; at = t < 8.55f ? Went( s1, bank, 8f, 8.55f, t ) : Went( bank, ghost3, 8.55f, 9.1f, t );
						if ( t >= 8f && t < 9.1f ) go = way * 16f;
						may = t < 8f;
					}
					if ( k == 2 )
					{
						spared = max( 5f - t, 0f ); way = new Vector2( 0f, -1f );
						if ( t >= 5f && t < 5.5f ) drawn = clamp( (t - 5f) / Cue.DrawSeconds, 0.001f, 1f );
						may = t < 5.5f || t >= 6.5f;
					}
					if ( k == 3 )
					{
						at = Went( s3, near3 - Unit( near3 - s3 ) * 1.3f, 9.1f, 9.25f, t ); way = new Vector2( -1f, 0f );
						if ( t >= 9.1f && t < 9.25f ) go = Unit( near3 - s3 ) * 12f;
						if ( t >= 9.25f ) { away = true; left = 2f; back = max( 9.25f + Cue.Returns - t, 0f ); spot = Cue.SpotAt( 1 ); at = spot; }
					}
					if ( k == 4 )
					{
						left = 1f; at = Went( s4, far0 - Unit( far0 - s4 ) * 1.1f, 3.28f, 3.45f, t );
						if ( t >= 3.28f && t < 3.45f ) go = Unit( far0 - s4 ) * 12f;
						if ( t >= 3.45f ) there = false;
					}
					if ( k == 5 )
					{
						way = Unit( far4 - s5 ); at = Went( s5, far4 - way * 1.4f, 6.4f, 6.65f, t );
						if ( t >= 6.4f && t < 6.65f ) go = way * 9f;
						if ( t >= 6.65f ) { left = 2f; spot = Cue.SpotAt( 2 ); at = spot; way = new Vector2( 0f, 1f ); away = t < 7.75f; back = max( 7.75f - t, 0f ); spared = t >= 7.75f ? max( 7.75f + Cue.Spares - t, 0f ) : 0f; }
					}
					if ( k == 6 )
					{
						way = Unit( ghost4 - s6 ); at = Went( s6, ghost4, 3f, 3.28f, t ); left = t < 3.45f ? 2f : 3f;
						if ( t >= 2.5f && t < 3f ) drawn = clamp( (t - 2.5f) / Cue.DrawSeconds, 0.001f, 1f );
						if ( t >= 3f && t < 3.28f ) go = way * 16f;
						may = t < 3f || t >= 4.2f;
					}
					if ( k == 7 ) way = new Vector2( 0.8f, 0.6f );
				}
				if ( show == 2 && k != 2 && t >= 1f ) there = false;
				fast = length( go );
				may = may && fast <= Cue.Still;
			}
			bool on = there && !away;
			bool able = on && (may || drawn > 0f) && (party.Phase != Party.Break);
			Was[k] = new Vector4( go.x, go.y, able && Was[k].w < 0.5f ? Now : Was[k].z, able ? 1f : 0f );
			Foot[k] = new Vector4( at.x, at.y, !there ? -1f : away ? 1f : 0f, human ? 1f : 0f );
			Roll[k] = new Vector4( fast > 0.01f ? go.x / fast : way.x, fast > 0.01f ? go.y / fast : way.y, fast, 0f );
			Aim[k] = new Vector4( way.x, way.y, drawn, !on ? 0f : drawn > 0f ? 2f : may ? 1f : 0f );
			Heart[k] = new Vector4( left, spared, back, left > Heart[k].x + 0.5f ? Now : Heart[k].w );
			Spot[k] = new Vector4( spot.x, spot.y, 0f, 0f );
			if ( on ) fastest = max( fastest, fast );
		}
		for ( int b = 0; b < Cue.Balls; b++ ) if ( OrbIs[b].x > 0.5f ) fastest = max( fastest, OrbIs[b].z );
		Warm += (clamp( fastest / Fastest, 0f, 1f ) - Warm) * min( dt * 4f, 1f );
		float line = Pocket - Cue.Lip;
		for ( int p = 0; p < Cue.Pockets; p++ )
		{
			var hole = Cue.PocketAt( p );
			float least = 9f;
			bool hangs = false;
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( Foot[k].z < -0.5f || Foot[k].z > 0.5f || Heart[k].y > 0f ) continue;
				float margin = length( new Vector2( Foot[k].x, Foot[k].y ) - hole ) - line;
				least = min( least, margin );
				if ( margin < TeeterNear ) { hangs = true; Roll[k] = new Vector4( Roll[k].x, Roll[k].y, Roll[k].z, 1f ); }
			}
			for ( int b = 0; b < Cue.Balls; b++ )
			{
				if ( OrbIs[b].x < 0.5f ) continue;
				float margin = length( new Vector2( Orb[b].x, Orb[b].y ) - hole ) - line;
				least = min( least, margin );
				if ( margin < TeeterNear ) { hangs = true; OrbIs[b] = new Vector4( OrbIs[b].x, OrbIs[b].y, OrbIs[b].z, 1f ); }
			}
			Hole[p] = new Vector4( hole.x, hole.y, 1f - clamp( least / 2.6f, 0f, 1f ), hangs ? 1f : 0f );
			HoleIs[p] = Vector4.Zero;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var at = new Vector2( Foot[k].x, Foot[k].y );
			if ( Aim[k].w < 0.5f ) { Ghost[k] = Vector4.Zero; Leave[k] = Vector4.Zero; LeaveIs[k] = Vector4.Zero; continue; }
			var sent = new Vector2( Aim[k].x, Aim[k].y ) * Cue.Speeds( Aim[k].z ) + new Vector2( Roll[k].x, Roll[k].y ) * Roll[k].z;
			var way = Unit( sent );
			Aim[k] = new Vector4( way.x, way.y, Aim[k].z, Aim[k].w );
			var first = Cast( at, way, k, -1 );
			var meet = at + way * first.x;
			int which = Whole( first.z );
			float ends = 0f;
			var from = meet; var to = meet;
			if ( first.y > 0.5f && first.y < 1.5f )
			{
				var off = Unit( which == 0 ? new Vector2( -way.x * Cue.Cushion, way.y ) : new Vector2( way.x, -way.y * Cue.Cushion ) );
				var second = Cast( meet + off * 0.02f, off, k, -1 );
				bool pots = second.y > 2.5f && second.x < 10f;
				to = meet + off * (pots ? second.x : min( second.x, 4.5f ));
			}
			if ( first.y > 1.5f && first.y < 2.5f )
			{
				bool seat = which < Party.Max;
				var struck = seat ? new Vector2( Foot[min( which, Party.Max - 1 )].x, Foot[min( which, Party.Max - 1 )].y ) : new Vector2( Orb[clamp( which - Party.Max, 0, Cue.Balls - 1 )].x, Orb[clamp( which - Party.Max, 0, Cue.Balls - 1 )].y );
				var off = Unit( struck - meet );
				var second = Cast( struck, off, which, k );
				bool pots = second.y > 2.5f && second.x < 12f && !(seat && Heart[min( which, Party.Max - 1 )].y > 0f);
				from = struck; to = struck + off * (pots ? second.x : min( second.x, 3.4f ));
				if ( pots )
				{
					ends = 3f;
					int p = clamp( Whole( second.z ), 0, Cue.Pockets - 1 );
					if ( HoleIs[p].x < 0.5f || Foot[k].w > 0.5f ) HoleIs[p] = new Vector4( k + 1, 0f, 0f, 0f );
				}
			}
			Ghost[k] = new Vector4( meet.x, meet.y, first.x, first.y );
			Leave[k] = new Vector4( from.x, from.y, to.x, to.y );
			LeaveIs[k] = new Vector4( ends, Rolls( min( length( sent ), Fastest ) ), 0f, 0f );
		}
	}

	/// <summary>The cushions' glow, `back` in from the nearest, warming with the fastest ball, and the break's shock ring from where the white stood.</summary>
	Vector3 Tabled( Vector3 col, Vector2 xz, float back, float soft )
	{
		if ( Glowing && Warm > 0.02f && back < 1.6f )
		{
			float fall = 1f - back / 1.6f, beat = 0.5f + 0.5f * sin( Now * (3f + 10f * Warm) );
			col = mix( col, mix( Amber, White, 0.4f * smoothstep( 0.7f, 1f, Warm ) ), (0.32f * Warm * Warm + 0.14f * Warm * beat) * fall * fall );
		}
		float age = Now - BrokeAt;
		if ( age < 0f || age >= BrokeSeconds ) return col;
		float gap = length( xz - BrokeFrom ), gone = 1f - age / BrokeSeconds, front = 26f * Ease( age / BrokeSeconds ), second = 26f * Ease( (age - 0.14f) / BrokeSeconds );
		float thick = max( 0.12f + 0.26f * gone, 1.5f * soft );
		col = mix( col, White, 0.22f * exp( -age * 12f ) );
		col = mix( col, Cream, 0.2f * gone * gone * smoothstep( front - 3f, front, gap ) * step( gap, front ) );
		col = mix( col, Ink, 0.85f * gone * Line( gap - front, thick + 0.1f, soft ) );
		col = mix( col, White, min( 2f * gone, 1f ) * Line( gap - front, thick, soft ) );
		if ( age < 0.14f ) return col;
		return mix( col, Cream, min( 2f * gone, 1f ) * Line( gap - second, max( 0.4f * thick, soft ), soft ) );
	}

	/// <summary>Every pocket's potting line: dark cloth inside it, its rim, the rings that creep out of it, and the ring that runs out when the pockets are told to have grown.</summary>
	Vector3 Pocketed( Vector3 col, Vector2 xz, float soft )
	{
		var party = Scene.First<Party>();
		float line = Pocket - Cue.Lip, told = Now - WiderAt, pulse = told >= 0f && told < WiderSeconds ? 1f - told / WiderSeconds : 0f;
		float breath = 0.5f + 0.5f * sin( Now * 1.7f ), creep = fract( Now * 0.45f );
		for ( int p = 0; p < Loop.Rolled( Cue.Pockets ); p++ )
		{
			float gap = length( xz - new Vector2( Hole[p].x, Hole[p].y ) );
			if ( gap > line + 3.4f ) continue;
			float close = Hole[p].z, flicker = Hole[p].w > 0.5f ? step( 0.5f, fract( Now * 9f ) ) : 0f;
			int aimed = Whole( HoleIs[p].x );
			col = mix( col, Ink, (0.3f + 0.2f * close) * Disk( gap, line, soft ) );
			col = mix( col, Warn, (0.1f + 0.3f * close + 0.1f * breath) * smoothstep( line - 0.9f, line, gap ) * step( gap, line ) );
			col = mix( col, Cream, 0.25f * (1f - creep) * Line( gap - line - 1.1f * creep, max( 0.035f, 0.7f * soft ), soft ) );
			if ( pulse > 0f )
			{
				float front = line + 2.8f * Ease( told / WiderSeconds ), thick = max( 0.06f + 0.14f * pulse, 1.2f * soft );
				col = mix( col, Amber, 0.35f * pulse * step( line, gap ) * step( gap, front ) * smoothstep( front - 1.4f, front, gap ) );
				col = mix( col, Ink, 0.8f * pulse * Line( gap - front, thick + 0.07f, soft ) );
				col = mix( col, White, min( 2f * pulse, 1f ) * Line( gap - front, thick, soft ) );
			}
			var paint = mix( mix( Cream, Warn * 1.3f, smoothstep( 0.15f, 0.8f, close ) ), White, max( pulse, flicker ) );
			if ( aimed > 0 ) paint = mix( paint, Seat( party, aimed - 1 ) * 1.7f, 0.5f + 0.5f * sin( Now * 10f ) );
			float wide = max( 0.1f + 0.03f * breath + 0.06f * close + 0.1f * pulse + (aimed > 0 ? 0.05f : 0f), soft );
			col = mix( col, Ink, 0.8f * Line( gap - line, wide + 0.06f, soft ) );
			col = mix( col, paint, Line( gap - line, wide, soft ) );
		}
		return col;
	}

	/// <summary>A rolling ball's tail on the cloth where a spot is `g` from the ball: longer and whiter at its core the faster it rolls.</summary>
	Vector3 Tailed( Vector3 col, Vector3 paint, Vector2 g, Vector2 way, float fast, float soft )
	{
		float reach = min( 0.4f + 0.17f * fast, 3.4f ), heat = clamp( fast / Fastest, 0f, 1f );
		float along = -dot( g, way ), across = g.x * way.y - g.y * way.x;
		if ( along < 0f || along > reach || abs( across ) > 1f ) return col;
		float s = along / reach, taper = 1f - s, body = (0.34f + 0.2f * heat) * taper * sqrt( taper ) + 0.02f, core = max( body, 0.8f * soft ), shown = smoothstep( 1.2f, 2.4f, fast );
		col = mix( col, Ink, 0.7f * shown * taper * Line( across, core + 0.07f, soft ) );
		col = mix( col, paint * 1.6f, shown * (0.35f + 0.65f * taper) * Line( across, core, soft ) );
		return mix( col, White, shown * clamp( 0.15f + heat, 0f, 1f ) * taper * Line( across, max( body * (0.2f + 0.4f * heat), 0.5f * soft ), soft ) );
	}

	/// <summary>What one of the table's balls wears, `g` from it: its tail, its pale ring, the ring of the seat it is of, and a red ring while it hangs at a pocket.</summary>
	Vector3 Balled( Vector3 col, Vector3 paint, Vector2 g, int b, float soft )
	{
		bool owned = OrbIs[b].y > -0.5f;
		col = Tailed( col, paint, g, new Vector2( Orb[b].z, Orb[b].w ), OrbIs[b].z, soft );
		float away = length( g );
		if ( away > FootAt + 0.8f ) return col;
		float wide = max( owned ? 0.075f : 0.035f, (owned ? 1f : 0.7f) * soft );
		col = mix( col, Ink, (owned ? 0.75f : 0.5f) * Line( away - FootAt, wide + 0.05f, soft ) );
		col = mix( col, owned ? paint * 1.6f : Pale * 0.8f, (owned ? 1f : 0.7f) * Line( away - FootAt, wide, soft ) );
		if ( OrbIs[b].w < 0.5f ) return col;
		return mix( col, mix( Warn * 1.3f, White, step( 0.5f, fract( Now * 9f ) ) ), Line( away - FootAt - 0.3f, max( 0.06f, soft ), soft ) );
	}

	/// <summary>A seat's line the way it faces: to the first thing its ball would meet, the circle of where it would be then, and the line after.</summary>
	Vector3 Aimed( Vector3 col, Vector3 tint, Vector2 xz, int k, float soft )
	{
		var a = new Vector2( Foot[k].x, Foot[k].y ); var g = new Vector2( Ghost[k].x, Ghost[k].y );
		float kind = Ghost[k].w, drawn = Aim[k].z, reach = LeaveIs[k].y;
		bool draws = Aim[k].w > 1.5f, human = Foot[k].w > 0.5f, pots = LeaveIs[k].x > 2.5f;
		float seen = human ? 1e3f : draws ? 13f : 7.5f, show = (human ? 1f : draws ? 0.6f : 0.4f) * (1f - smoothstep( seen - 3f, seen, Ghost[k].z ));
		float thin = max( human ? 0.06f : 0.034f, (human ? 0.8f : 0.55f) * soft ), bold = thin * (1.3f + 1.3f * drawn);
		var lit = mix( tint * 1.6f, White, draws ? 0.2f + 0.8f * drawn * drawn : 0.15f );
		var on = Along( xz, a, g );
		if ( on.x < 0.6f )
		{
			float flown = on.y * on.z, start = smoothstep( FootAt + 0.2f, FootAt + 0.45f, flown ), dash = step( 0.45f, fract( flown / 0.7f - Now * 1.6f ) );
			float solid = draws ? step( flown, reach ) : 0f, wide = solid > 0.5f ? bold : thin, much = max( dash * (draws ? 0.55f : 0.85f), solid );
			float shown = (human ? 1f : draws ? 0.6f : 0.4f) * (1f - smoothstep( seen - 3f, seen, flown ));
			col = mix( col, Ink, 0.65f * shown * start * much * Line( on.x, wide + 0.05f, soft ) );
			col = mix( col, lit, shown * start * much * Line( on.x, wide, soft ) );
		}
		if ( draws && reach < Ghost[k].z )
		{
			float stop = length( xz - a - new Vector2( Aim[k].x, Aim[k].y ) * reach );
			col = mix( col, Ink, 0.7f * show * Disk( stop, 0.24f, soft ) );
			col = mix( col, lit, show * Disk( stop, 0.16f, soft ) );
		}
		if ( kind < 0.5f ) return col;
		float gap = length( xz - g );
		if ( gap < Cue.Ball + 0.5f )
		{
			bool self = kind > 2.5f;
			var paint = self ? mix( Warn * 1.3f, White, 0.4f * step( 0.5f, fract( Now * 6f ) ) ) : mix( White, tint * 1.6f, 0.35f );
			float wide = max( human ? 0.055f : 0.032f, 0.7f * soft );
			col = mix( col, paint, (self ? 0.2f : 0.1f) * show * Disk( gap, Cue.Ball, soft ) );
			col = mix( col, Ink, 0.7f * show * Line( gap - Cue.Ball, wide + 0.05f, soft ) );
			col = mix( col, paint, show * Line( gap - Cue.Ball, wide, soft ) );
			if ( self )
			{
				var q = xz - g;
				float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f;
				col = mix( col, paint, show * step( gap, Cue.Ball * 0.6f ) * Line( bar, max( 0.07f, soft ), soft ) );
			}
		}
		if ( kind > 2.5f ) return col;
		bool ball = kind > 1.5f;
		var away = Along( xz, new Vector2( Leave[k].x, Leave[k].y ), new Vector2( Leave[k].z, Leave[k].w ) );
		if ( away.x > 0.6f ) return col;
		float fade = pots ? 1f : 1f - 0.8f * away.y, clear = ball ? smoothstep( FootAt + 0.1f, FootAt + 0.3f, away.y * away.z ) : 1f;
		float girth = max( pots ? thin * 1.5f : thin, 0.6f * soft );
		var trace = ball ? (pots ? mix( Gold * 1.5f, White, 0.5f + 0.5f * sin( Now * 10f ) ) : Cream) : lit * 0.8f;
		col = mix( col, Ink, 0.65f * show * fade * clear * Line( away.x, girth + 0.05f, soft ) );
		return mix( col, trace, show * fade * clear * Line( away.x, girth, soft ) );
	}

	/// <summary>A shot, `g` from where it was made and `age` seconds after: a ring and a wedge of dust the other way, bigger the harder.</summary>
	Vector3 Puffed( Vector3 col, Vector3 tint, Vector2 g, Vector2 way, float age, float hard, float soft )
	{
		float gap = length( g ), gone = 1f - age / ShotSeconds;
		if ( gap > 8f ) return col;
		float at = FootAt + (0.8f + 2.2f * hard) * Ease( age / 0.3f ), thick = max( 0.05f + 0.08f * hard, soft );
		col = mix( col, White, (0.3f + 0.5f * hard) * exp( -age * 12f ) * Disk( gap, 1.2f + hard, 0.4f ) );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		col = mix( col, mix( tint * 1.6f, White, 0.5f ), gone * Line( gap - at, thick, soft ) );
		float along = -dot( g, way ), across = g.x * way.y - g.y * way.x, reach = 0.6f + (1.4f + 4f * hard) * Ease( age / 0.25f );
		if ( along < 0.5f || along > reach || abs( across ) > 0.5f * along ) return col;
		float s = along / reach, spread = abs( across ) / (0.5f * along);
		col = mix( col, mix( Cream, tint * 1.5f, 0.3f ), (0.25f + 0.35f * hard) * gone * (1f - s) * (1f - spread * spread) );
		if ( !Sparkle ) return col;
		float speck = Random.Float( Random.Hash( (uint)(int)(along * 9f), (uint)(int)(across * 9f + 64f) ) );
		return mix( col, White, gone * (1f - s) * step( 0.9f - 0.1f * hard, speck ) );
	}

	/// <summary>Two balls meeting, `g` from the spot and `age` seconds after: a flash, rays and a ring in the colour of who struck, bigger the faster.</summary>
	Vector3 Clacked( Vector3 col, Vector3 paint, Vector2 g, float age, float fast, int slot, float soft )
	{
		float gap = length( g ), much = clamp( fast / Fastest, 0.15f, 1f ), gone = 1f - age / HitSeconds;
		if ( gap > 6f ) return col;
		col = mix( col, White, 0.85f * exp( -age * 12f ) * Disk( gap, 0.5f + 0.9f * much, 0.35f ) );
		float turn = atan( g.x, g.y ), rays = smoothstep( 0.8f, 0.97f, abs( sin( 3f * turn + slot ) ) ) * step( 0.3f, gap ) * Disk( gap, 0.5f + (1f + 2.6f * much) * Ease( age / 0.2f ), soft ) * (1f - smoothstep( 0.1f, 0.35f, age ));
		col = mix( col, mix( paint * 1.7f, White, exp( -age * 8f ) ), rays );
		float at = 0.3f + (0.8f + 1.9f * much) * Ease( age / 0.25f ), thick = max( 0.05f + 0.06f * much, soft );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		col = mix( col, mix( paint * 1.6f, White, 0.5f ), gone * Line( gap - at, thick, soft ) );
		if ( !Sparkle || much < 0.45f || gap < 0.6f ) return col;
		float spoke = turn / Tau * 14f, luck = Random.Float( Random.Hash( (uint)((int)floor( spoke ) + 64), (uint)(slot + 5) ) );
		float from = 0.6f + (2f + 4f * luck * much) * Ease( age / HitSeconds ), s = (gap - from) / (0.6f + 1.4f * luck);
		float off = abs( fract( spoke ) - 0.5f ) * gap * Tau / 14f;
		if ( s > 0f && s < 1f ) col = mix( col, mix( paint * 1.6f, White, s ), gone * Line( off, max( 0.03f + 0.05f * s, 0.7f * soft ), soft ) );
		return col;
	}

	/// <summary>A ball off a cushion at a spot, `age` seconds after: a flash on the cushion there that runs both ways along it.</summary>
	Vector3 Cushioned( Vector3 col, Vector3 paint, Vector2 xz, Vector2 at, float age, float fast, float soft )
	{
		bool side = Cue.Wide - abs( at.x ) < Cue.Deep - abs( at.y );
		var wall = side ? new Vector2( sign( at.x ) * Cue.Wide, at.y ) : new Vector2( at.x, sign( at.y ) * Cue.Deep );
		var g = xz - wall;
		float gap = length( g ), much = clamp( fast / Fastest, 0.15f, 1f ), gone = 1f - age / BankSeconds;
		if ( gap > 6f ) return col;
		float back = side ? Cue.Wide - abs( xz.x ) : Cue.Deep - abs( xz.y ), run = abs( side ? g.y : g.x );
		col = mix( col, mix( paint * 1.6f, White, 0.6f ), (0.45f + 0.4f * much) * exp( -age * 9f ) * Disk( gap, 0.7f + 1.1f * much, 0.4f ) );
		float ring = 0.3f + (0.7f + 1.5f * much) * Ease( age / 0.25f ), thick = max( 0.04f + 0.05f * much, soft );
		col = mix( col, mix( paint * 1.6f, White, 0.5f ), gone * Line( gap - ring, thick, soft ) );
		return mix( col, White, gone * step( run, (1f + 4f * much) * Ease( age / BankSeconds ) ) * Line( back - 0.1f, 0.09f + 0.07f * much, soft ) );
	}

	/// <summary>One of the table's balls gone into a pocket, `gap` from the pocket's middle: a ring that falls into it.</summary>
	Vector3 Dropped( Vector3 col, Vector3 paint, float gap, float age, float soft )
	{
		float line = Pocket - Cue.Lip, gone = 1f - age / HitSeconds;
		if ( gap > line + 1.5f ) return col;
		col = mix( col, mix( paint * 1.6f, White, 0.5f ), 0.5f * exp( -age * 9f ) * Disk( gap, line, 0.3f ) );
		float at = line * (1f - Ease( age / HitSeconds )), thick = max( 0.08f, soft );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		return mix( col, mix( paint * 1.6f, White, 0.3f ), gone * Line( gap - at, thick, soft ) );
	}

	/// <summary>A ball put back on a spot, `gap` from it: the last of the ring that closed on it, and a flash.</summary>
	Vector3 Respotted( Vector3 col, Vector3 paint, float gap, float age, float soft )
	{
		if ( gap > 3.2f ) return col;
		float gone = 1f - age / SpotSeconds, at = Cue.Ball + 2.2f * (1f - Ease( age / (SpotSeconds * 0.6f) )), thick = max( 0.07f, soft );
		col = mix( col, White, 0.7f * exp( -age * 9f ) * Disk( gap, Cue.Ball + 0.5f, 0.3f ) );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		return mix( col, mix( paint * 1.6f, White, 0.5f ), gone * Line( gap - at, thick, soft ) );
	}

	/// <summary>A drawn shot knocked away, `g` from the seat: the ring it had filled flies apart.</summary>
	Vector3 Shattered( Vector3 col, Vector2 g, float age, int k, float soft )
	{
		float gap = length( g ), s = age / LostSeconds;
		if ( gap > Power + 3f ) return col;
		float turn = atan( g.x, g.y ) / Tau * 10f, luck = Random.Float( Random.Hash( (uint)((int)floor( turn ) + 32), (uint)(k + 3) ) );
		float at = Power + (0.5f + 1.9f * luck) * Ease( s ), shard = step( abs( fract( turn ) - 0.5f ), 0.2f + 0.2f * luck ), thick = max( 0.09f * (1f - 0.5f * s), soft );
		col = mix( col, White, 0.5f * exp( -age * 14f ) * Disk( gap, Power + 0.3f, 0.3f ) );
		col = mix( col, Ink, 0.7f * (1f - s) * shard * Line( gap - at, thick + 0.05f, soft ) );
		return mix( col, mix( White, Ash, s ), (1f - s) * shard * Line( gap - at, thick, soft ) );
	}

	/// <summary>A shot that potted a seat off a cushion or through one of the table's balls: its path in gold, from where it was made, by where it turned, to the pocket.</summary>
	Vector3 Traced( Vector3 col, Vector2 xz, int k, float age, float soft )
	{
		var from = new Vector2( SinkVia[k].x, SinkVia[k].y ); var by = new Vector2( SinkVia[k].z, SinkVia[k].w ); var to = new Vector2( Sink[k].x, Sink[k].y );
		var first = Along( xz, from, by ); var second = Along( xz, by, to );
		float shown = 1f - smoothstep( TraceSeconds - 0.5f, TraceSeconds, age ), head = (first.z + second.z) * Ease( age / 0.45f );
		float nearer = min( first.x, second.x ), flown = first.x < second.x ? first.y * first.z : first.z + second.y * second.z;
		var gold = mix( Gold * 1.6f, White, 0.5f + 0.5f * sin( flown * 2.5f - Now * 14f ) );
		if ( nearer < 0.6f && flown < head )
		{
			float wide = max( 0.09f + 0.07f * exp( -age * 4f ), soft );
			col = mix( col, Ink, 0.75f * shown * Line( nearer, wide + 0.06f, soft ) );
			col = mix( col, gold, shown * Line( nearer, wide, soft ) );
		}
		float gap = length( xz - by );
		if ( gap > 2.2f || head < first.z ) return col;
		float ring = 0.5f + 0.5f * Ease( (age - 0.2f) / 0.4f ), thick = max( 0.08f, soft );
		col = mix( col, Ink, 0.75f * shown * Line( gap - ring, thick + 0.06f, soft ) );
		return mix( col, mix( Gold * 1.6f, White, 0.4f ), shown * Line( gap - ring, thick, soft ) );
	}

	/// <summary>A seat potted, `age` seconds after: the cloth's flash, the line from the seat that is credited, the burst of rays and the rings at the pocket; nobody's doing, grey rings and a cross; the last life, bigger and a red cross.</summary>
	Vector3 Sunken( Vector3 col, Vector3 paint, Vector3 theirs, Vector2 xz, int k, float age, float soft )
	{
		var hole = new Vector2( Sink[k].x, Sink[k].y );
		var g = xz - hole;
		bool scratch = Sink[k].w < -0.5f, last = SinkIs[k].z > 0.5f;
		float gap = length( g ), big = last ? 1.7f : 1f, gone = 1f - age / SunkSeconds;
		col = mix( col, scratch ? Ash : paint * 1.5f, (last ? 0.22f : 0.13f) * exp( -age * 8f ) );
		if ( !scratch )
		{
			var shooter = new Vector2( SinkIs[k].x, SinkIs[k].y );
			var on = Along( xz, shooter, hole );
			float shown = (1f - smoothstep( 0.6f, 1.2f, age )) * step( on.y, Ease( age / 0.2f ) ), wide = max( 0.09f + 0.12f * exp( -age * 6f ), soft );
			if ( on.x < 0.8f )
			{
				col = mix( col, Ink, 0.75f * shown * Line( on.x, wide + 0.06f, soft ) );
				col = mix( col, mix( paint * 1.7f, White, exp( -age * 5f ) ), shown * Line( on.x, wide, soft ) );
			}
			float about = length( xz - shooter ), ring = Mine + 0.2f + 0.9f * Ease( age / 0.4f ), thick = max( 0.1f, soft );
			if ( about < 4f )
			{
				col = mix( col, Ink, 0.75f * gone * Line( about - ring, thick + 0.06f, soft ) );
				col = mix( col, mix( paint * 1.7f, White, 0.3f ), gone * Line( about - ring, thick, soft ) );
			}
		}
		if ( gap > 11f * big ) return col;
		col = mix( col, White, 0.9f * exp( -age * 8f ) * Disk( gap, (Pocket + 0.7f) * big, 0.4f ) );
		if ( !scratch )
		{
			float count = last ? 8f : 6f, rays = smoothstep( 0.8f, 0.97f, abs( sin( count * atan( g.x, g.y ) ) ) ) * step( Pocket * 0.5f, gap ) * Disk( gap, 1f + (last ? 8f : 5f) * Ease( age / 0.35f ), soft ) * (1f - smoothstep( 0.3f, 0.8f, age ));
			col = mix( col, mix( paint * 1.7f, White, exp( -age * 6f ) ), rays );
		}
		float at = Pocket + (scratch ? 1.4f : 3.4f * big) * Ease( age / 0.5f ), wider = max( (scratch ? 0.06f : 0.1f) * big, soft );
		col = mix( col, Ink, 0.75f * gone * Line( gap - at, wider + 0.06f, soft ) );
		col = mix( col, scratch ? Ash * 1.3f : mix( paint * 1.7f, White, 0.4f ), gone * Line( gap - at, wider, soft ) );
		if ( scratch ) col = mix( col, Ash, gone * Line( gap - Pocket - 0.6f * Ease( age / 0.5f ), max( 0.05f, soft ), soft ) );
		float falls = Cue.Ball * (1f - Ease( age / 0.4f ));
		col = mix( col, Ink, 0.8f * step( age, 0.4f ) * Disk( gap, falls + 0.08f, soft ) );
		col = mix( col, theirs * 1.5f, step( age, 0.4f ) * Disk( gap, falls, soft ) );
		if ( !last && !scratch ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f, inside = Disk( gap, (last ? 0.5f + 1.1f * Ease( age / 0.12f ) : 0.3f + 0.5f * Ease( age / 0.12f )), soft ), fade = 1f - smoothstep( SunkSeconds - 0.3f, SunkSeconds, age );
		col = mix( col, Ink, 0.9f * fade * inside * Line( bar, last ? 0.24f : 0.14f, soft ) );
		return mix( col, last ? mix( White, Warn * 1.3f, smoothstep( 0.1f, 0.4f, age ) ) : Ash * 1.5f, fade * inside * Line( bar, max( last ? 0.14f : 0.08f, soft ), soft ) );
	}

	/// <summary>Everything a seat's ball wears on the cloth, `f` from its middle: its ring, the ring that says nothing can pot it, the ring its shot fills, the ring of a seat somebody plays, the red ring while it hangs at a pocket, and its lives.</summary>
	Vector3 Seated( Vector3 col, Vector3 tint, Vector2 f, int k, float soft )
	{
		float away = length( f ), mode = Aim[k].w, drawn = Aim[k].z;
		bool human = Foot[k].w > 0.5f, spared = Heart[k].y > 0f, last = Whole( Heart[k].x ) == 1, ready = mode > 0.5f;
		var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
		float turn = fract( atan( q.x, q.y ) / Tau );
		if ( k == Winner )
		{
			col = mix( col, Ink, 0.8f * Line( away - FootAt, 0.17f, soft ) );
			return mix( col, mix( Gold * 1.4f, White, 0.5f + 0.5f * sin( Now * 8f ) ), Line( away - FootAt, 0.11f, soft ) );
		}
		if ( human && away < Mine + 0.5f )
		{
			float r = Mine + 0.07f * sin( Now * 5f ), arc = step( 0.14f, fract( turn * 4f + Now * 0.25f ) );
			col = mix( col, tint * 1.5f, 0.1f * Disk( away, r, soft ) );
			col = mix( col, Ink, 0.75f * arc * Line( away - r, 0.17f, soft ) );
			col = mix( col, tint * 1.7f, arc * Line( away - r, max( 0.115f, soft ), soft ) );
			col = mix( col, White, arc * (0.6f + 0.4f * sin( Now * 5f )) * Line( away - r, max( 0.04f, 0.5f * soft ), soft ) );
		}
		if ( mode > 1.5f && away < Power + 1f )
		{
			bool full = drawn > 0.995f;
			float filled = step( turn, drawn ), wide = max( 0.09f + 0.05f * drawn, soft ), burn = full ? 0.5f + 0.5f * sin( Now * 30f ) : 0f;
			if ( full ) col = mix( col, Amber, 0.3f * (1f - smoothstep( Power, Power + 0.9f, away )) * step( FootAt, away ) );
			col = mix( col, Ink, 0.7f * Line( away - Power, wide + 0.06f, soft ) );
			col = mix( col, tint * 0.35f, Line( away - Power, wide, soft ) );
			col = mix( col, full ? mix( Amber, White, burn ) : mix( tint * 1.7f, White, 0.2f + 0.6f * drawn ), filled * Line( away - Power, wide, soft ) );
		}
		float ripe = Now - Was[k].z;
		if ( ready && ripe >= 0f && ripe < ReadySeconds && ripe < Now - Began - 0.05f )
			col = mix( col, White, (1f - ripe / ReadySeconds) * Line( away - FootAt - 0.9f * Ease( ripe / ReadySeconds ), max( 0.06f, soft ), soft ) );
		if ( away > FootAt + 1.6f + (human ? 0.6f : 0f) ) return col;
		if ( Roll[k].w > 0.5f && !spared ) col = mix( col, mix( Warn * 1.3f, White, step( 0.5f, fract( Now * 9f ) ) ), Line( away - Mine - 0.3f, max( 0.08f, soft ), soft ) );
		float fading = spared && Heart[k].y < 0.6f ? step( 0.5f, fract( Now * 8f ) ) : 1f, wide0 = max( human ? 0.1f : 0.08f, soft );
		var own = last ? mix( tint * 1.5f, Warn * 1.4f, 0.5f + 0.5f * sin( Now * 9f ) ) : tint * 1.5f;
		col = mix( col, Ink, 0.8f * Line( away - FootAt, wide0 + 0.06f, soft ) );
		col = mix( col, ready ? own : mix( own * 0.3f, Ash * 0.5f, 0.5f ), Line( away - FootAt, wide0, soft ) );
		if ( spared )
		{
			col = mix( col, Ink, 0.6f * fading * Line( away - Shield, 0.09f, soft ) );
			col = mix( col, White, fading * Line( away - Shield, max( 0.04f, 0.8f * soft ), soft ) );
		}
		int left = Whole( Heart[k].x );
		float gained = Now - Heart[k].w;
		if ( gained >= 0f && gained < GainSeconds ) col = mix( col, White, (1f - gained / GainSeconds) * Line( away - Shield - 0.5f * Ease( gained / GainSeconds ), max( 0.05f, soft ), soft ) );
		float low = human ? Mine + 0.5f : FootAt + 0.55f;
		for ( int i = 0; i < Loop.Rolled( 3 ); i++ )
		{
			if ( i >= Lives ) continue;
			float d = length( q - new Vector2( (i - 0.5f * (Lives - 1)) * 0.5f, -low ) );
			if ( d > 0.6f ) continue;
			col = mix( col, Ink, 0.9f * Disk( d, 0.225f, soft ) );
			if ( i < left ) col = mix( col, left == 1 ? mix( Warn * 1.3f, White, 0.5f + 0.5f * sin( Now * 12f ) ) : mix( tint * 1.7f, White, 0.25f ), Disk( d, 0.165f, soft ) );
			else col = mix( col, tint * 0.25f, Line( d - 0.13f, 0.03f, soft ) );
			if ( i == left - 1 && gained >= 0f && gained < GainSeconds )
			{
				col = mix( col, White, (1f - gained / GainSeconds) * Disk( d, 0.165f + 0.14f * (1f - Ease( gained / 0.25f )), soft ) );
				col = mix( col, White, (1f - gained / GainSeconds) * Line( d - 0.2f - 0.4f * Ease( gained / GainSeconds ), max( 0.04f, soft ), soft ) );
			}
		}
		return col;
	}

	/// <summary>Everything the cloth wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		var party = Scene.First<Party>();
		col = Tabled( col, xz, min( Cue.Wide - abs( xz.x ), Cue.Deep - abs( xz.y ) ), soft );
		col = Pocketed( col, xz, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float sunk = Now - Sink[k].z;
			if ( sunk < 0f || sunk >= TraceSeconds ) continue;
			if ( sunk < SunkSeconds ) col = Sunken( col, Sink[k].w < -0.5f ? Ash : Seat( party, Whole( Sink[k].w ) ), Seat( party, k ), xz, k, sunk, soft );
			if ( SinkIs[k].w > 0.5f ) col = Traced( col, xz, k, sunk, soft );
		}
		for ( int b = 0; b < Loop.Rolled( Cue.Balls ); b++ )
		{
			var g = xz - new Vector2( Orb[b].x, Orb[b].y );
			if ( OrbIs[b].x < 0.5f || dot( g, g ) > 20f ) continue;
			col = Balled( col, Owned( party, OrbIs[b].y ), g, b, soft );
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var tint = Seat( party, k );
			float fired = Now - Fired[k].z, lost = Now - Shed[k].z;
			if ( fired >= 0f && fired < ShotSeconds ) col = Puffed( col, tint, xz - new Vector2( Fired[k].x, Fired[k].y ), new Vector2( FiredIs[k].x, FiredIs[k].y ), fired, Fired[k].w, soft );
			if ( lost >= 0f && lost < LostSeconds ) col = Shattered( col, xz - new Vector2( Shed[k].x, Shed[k].y ), lost, k, soft );
			if ( Foot[k].z < -0.5f ) continue;
			if ( Foot[k].z > 0.5f )
			{
				float gap = length( xz - new Vector2( Spot[k].x, Spot[k].y ) ), s = clamp( Heart[k].z / Cue.Returns, 0f, 1f ), r = Cue.Ball + 2.2f * s, thick = max( 0.06f + 0.05f * (1f - s), soft );
				if ( gap > 3.4f ) continue;
				col = mix( col, tint * 1.4f, 0.12f * Disk( gap, r, soft ) );
				col = mix( col, Ink, 0.7f * Line( gap - Cue.Ball, 0.1f, soft ) );
				col = mix( col, tint * 1.2f, Line( gap - Cue.Ball, max( 0.045f, soft ), soft ) );
				col = mix( col, Ink, 0.8f * Line( gap - r, thick + 0.07f, soft ) );
				col = mix( col, mix( tint * 1.6f, White, 1f - s ), Line( gap - r, thick, soft ) );
				continue;
			}
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			if ( Aim[k].w > 0.5f && Winner < 0 ) col = Aimed( col, tint, xz, k, soft );
			if ( dot( f, f ) > 25f ) continue;
			col = Tailed( col, tint, f, new Vector2( Roll[k].x, Roll[k].y ), Roll[k].z, soft );
			col = Seated( col, tint, f, k, soft );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			if ( age < 0f || age >= SpotSeconds ) continue;
			int what = Whole( Hit[i].w );
			var at = new Vector2( Hit[i].x, Hit[i].y );
			var paint = Owned( party, HitIs[i].x );
			if ( what == Cue.Bank && age < BankSeconds ) col = Cushioned( col, paint, xz, at, age, HitIs[i].y, soft );
			else if ( what == Cue.Potted && age < HitSeconds ) col = Dropped( col, paint, length( xz - at ), age, soft );
			else if ( what == Cue.Spotted ) col = Respotted( col, paint, length( xz - at ), age, soft );
			else if ( (what == Cue.Clack || what == Cue.Knock) && age < HitSeconds ) col = Clacked( col, paint, xz - at, age, HitIs[i].y, i, soft );
		}
		return col;
	}

	/// <summary>What stands in the air: the wedge over every seat somebody plays, in front of everything; the glow of a shot drawn to the full; the star of a hard meeting.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float grain )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Foot[k].z < -0.5f ) continue;
			bool waits = Foot[k].z > 0.5f;
			var under = waits ? new Vector3( Spot[k].x, Top, Spot[k].y ) : new Vector3( Foot[k].x, Top, Foot[k].y );
			var tint = Seat( party, k );
			if ( !waits && Aim[k].w > 1.5f && Aim[k].z > 0.995f && Passes( eye, rd, under + Up * Cue.Ball, 2.4f ) && dot( under - eye, rd ) < depth + 1.5f )
			{
				var q0 = Facing( eye, rd, under + Up * Cue.Ball );
				col = mix( col, mix( Amber, White, 0.5f + 0.5f * sin( Now * 30f ) ), 0.3f * exp( -dot( q0, q0 ) / 0.7f ) );
			}
			if ( Foot[k].w < 0.5f || k == Winner ) continue;
			var head = under + Up * (MarkHigh + 0.14f * sin( Now * 4f + k ));
			if ( !Passes( eye, rd, head, 1.5f ) ) continue;
			var q = Facing( eye, rd, head ) / 1.6f;
			float fine = grain * dot( head - eye, rd ) / 1.6f;
			float inside = min( 0.4f - q.y, (0.5f * (q.y + 0.45f) / 0.85f - abs( q.x )) * 0.862f );
			col = mix( col, Ink, 0.9f * smoothstep( -0.1f - fine, -0.1f, inside ) );
			col = mix( col, mix( tint * 1.7f, tint * 0.5f, waits ? 0.6f : 0f ), smoothstep( -fine, 0f, inside ) );
			col = mix( col, White, (waits ? 0.5f : 1f) * smoothstep( 0.11f, 0.11f + fine, inside ) );
		}
		if ( !Sparkle ) return col;
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			int what = Whole( Hit[i].w );
			float much = clamp( HitIs[i].y / Fastest, 0f, 1f );
			var hit = new Vector3( Hit[i].x, Top + Cue.Ball, Hit[i].y );
			if ( age < 0f || age >= HitSeconds * 0.7f || (what != Cue.Clack && what != Cue.Knock) || much < 0.35f || !Passes( eye, rd, hit, 3f ) || dot( hit - eye, rd ) > depth + 1.5f ) continue;
			float fading = 1f - age / (HitSeconds * 0.7f);
			col = mix( col, mix( White, Owned( party, HitIs[i].x ) * 1.6f, 0.3f ), clamp( 1.4f * Spiked( Facing( eye, rd, hit ) / ((0.4f + 1.5f * much) * (0.5f + 0.5f * fading)) ), 0f, 1f ) * fading );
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
		var crown = feet + Up * (2.7f + 1.3f * Ease( age / 0.4f ));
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
			if ( depth > reach - Above / -rd.y && abs( p.x ) < Cue.Wide && abs( p.z ) < Cue.Deep )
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
