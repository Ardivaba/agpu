using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the court, read from Court's ledgers and never written into its rules. Each
/// frame the balls, the seats and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the floor and in the air over it.
/// Ahead of every flying ball lies its line on the floor, in the colour of whoever hit it last (pale when nobody
/// has): where it will be for the next Horizon seconds, round every wall it will bounce off (a ring marks each
/// bounce) and ending at a seat it would strike. A dot sits on it every tenth of a second of flight, so a fast ball's
/// line is long and its dots far apart. Under the ball is its shadow in a ring, and behind it, on the floor and in
/// the air, a tail that is longer, wider and whiter at its core the faster the ball flies, and never longer than the
/// ball has flown since it was hit.
/// A seat a ball is coming for stands in a ring that closes on its feet: it is as far out as the ball is seconds
/// away from the seat's body, so it closes at the same pace whatever the ball's speed and touches the feet as the
/// ball does. The ring wears the ball's colour while a press would be too early, white once a press connects (from
/// the thin dashed ring inward: the ball will be within reach before the swing is over), and beats gold through the
/// last Court.SmashSeconds, where a press is a smash. A ball that only passes within reach, the seat's own, or one
/// hit too lately to take a life, closes a thin ring. A line ends at the wall when the ball would leave it almost
/// square, where the court turns it by chance. Once somebody has won no ball is marked.
/// A live swing is the circle of its reach with an arc sweeping round it from the side toward where it steers, a
/// white blade at its front and a wedge pointing where the ball would be sent; white all round in the smash's
/// sliver. A swing that met nothing leaves a dull ring of dashes that drains while the seat cannot swing.
/// Every seat stands in a ring of its colour, blinking while it cannot be struck, with its lives as pips in front of
/// its feet: the last one beats red. Where a ball is hit: a flash, a ring and a wedge the way it was sent. A smash is
/// a flash of the whole floor, a shock ring that races to every wall, and a burst of streaks. Where a ball strikes a
/// seat: a burst of rays in the ball's colour; where it takes the last life, a bigger one and a cross.
/// A ball that hangs before its serve has its spot ringed, and the ring closes on it until it is let go. Where a
/// ball meets a wall the floor's edge flashes and the flash runs both ways along the wall, further the faster the
/// ball. Every time the balls are told to be faster a square ring runs from the middle to the walls.
/// PARTY LIGHTS in the effects panel (F1) switches the glow of the floor's edge, which warms from amber to white
/// with the fastest ball in play, and the winner's column of light; PARTICLES the sparks where a ball is hit or
/// meets a wall, a smash's streaks, the streaks beside a fast ball's tail and the winner's stars. Everything else is
/// a mark of the game and always draws, and none of it once the floor has broken.
/// </summary>
[Title( "Court effects" ), Category( "Party" ), Icon( "sports_tennis" ), Order( 99 )]
public sealed class CourtFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f, FootAt = 0.6f, RingFar = 2.8f, Edge = 0.14f;
	/// <summary>The floor under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>A ball's line shows where it will be for Horizon seconds, with a dot every Tick; a seat's ring closes over the same Horizon.</summary>
	public const float Horizon = 0.7f, Tick = 0.1f;
	public const float HitSeconds = 0.35f, BoomSeconds = 0.75f, WallSeconds = 0.4f, HurtSeconds = 0.6f, LostSeconds = 1f, BeatSeconds = 1.1f, LetSeconds = 0.35f;
	public const int Bends = 6, Paths = 18, Walls = 6;
	public const float ShowLap = 8f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Pale = new Vector3( 0.8f, 0.8f, 0.86f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: marks nobody plays for, eight seconds long and then again, with every seat at its first spot. 1: ball 0 flies all lap in seat 1's colour at 16 metres a second, and from 4 seconds, smashed by seat 4, at 40 in seat 4's; ball 1 flies at 8, nobody's, and is hit by seat 2 at 2.6; ball 2 hangs until 1.3 and is let go along the floor. Seat 0 swings at 1 second and meets nothing; seat 2 swings at 2.5; seat 4 at 3.95; seat 6 is struck at 3 and cannot be struck for a while; seat 7 has one life; seat 5 loses its last at 5; the balls are told to be faster at 6; walls are met at 7 and 7.4. 2: seat 2 wins at 1 second.</summary>
	[Property] public int TestShow { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public bool Airy;             // something stands in the air: a ball's tail, sparks
	[Local] public float Warm;            // how fast the fastest ball in play flies, from the slowest to the fastest 0..1, followed softly
	[Local] public float FasterAt;        // Clock the balls were last told to be faster
	[Local] public int Handled;           // events of the court already seen
	[Local] public int WallNext;          // walls met so far; meeting n is in slot n % Walls
	[Local] public int Lives;             // lives a seat began with
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Court.Balls )] public Vector4[] Fly;      // a ball: x, z, the way it flies (x, z)
	[Buffer( Court.Balls )] public Vector4[] FlyIs;    // its speed, the seat that hit it last (-1: nobody), 0: not come, 1: hanging, 2: in play, seconds until it is let go
	[Buffer( Court.Balls )] public Vector4[] FlyWas;   // seconds since it was hit or let go, seconds since it was smashed, its speed from the slowest to the fastest 0..1, seconds since it met a wall
	[Buffer( Paths )] public Vector4[] Bend;           // ball b's line is Bend[b * Bends ..]: x, z, how far the ball flies to here, what is here (0: the line ended before, 1: a wall, 2: a seat it strikes, 3: the line's end)
	[Buffer( Party.Max )] public Vector4[] Foot;       // a seat: x, z, 0 = it is on the floor (-1: it is not)
	[Buffer( Party.Max )] public Vector4[] Arm;        // seconds its swing has been live (-1: none), seconds it still cannot swing after one that met nothing, where it steers (x, z)
	[Buffer( Party.Max )] public Vector4[] Heart;      // lives left, seconds it still cannot be struck
	[Buffer( Party.Max )] public Vector4[] Dread;      // seconds until the soonest ball is at its body (Horizon or more: none), the seat that ball is of (-1: nobody), 1 = it would strike (0.5: it only passes, is its own, or was hit too lately to strike), seconds until that ball is within its reach
	[Buffer( Party.Max )] public Vector4[] Hurt;       // where it was last struck: x, z, the Clock, the seat whose ball it was (-1: nobody)
	[Buffer( Party.Max )] public Vector4[] Lost;       // where it lost its last life: x, z, the Clock, the seat whose ball it was (-1: nobody)
	[Buffer( Court.Balls )] public Vector4[] Knock;    // where the ball was last hit: x, z, the Clock, its speed after (negative: a smash)
	[Buffer( Court.Balls )] public Vector4[] KnockIs;  // the way it was sent (x, z), the seat that hit it
	[Buffer( Court.Balls )] public Vector4[] Boom;     // where the ball was last smashed: x, z, the Clock, its speed after
	[Buffer( Court.Balls )] public Vector4[] BoomIs;   // the way it was sent (x, z), the seat that smashed it
	[Buffer( Walls )] public Vector4[] Wall;           // where a ball met a wall: x, z, the Clock, its speed
	[Buffer( Walls )] public Vector4[] WallIs;         // the seat the ball was of (-1: nobody)

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	/// <summary>The colour a ball wears: its seat's, or pale when nobody has hit it.</summary>
	static Vector3 Owned( Party party, float owner ) => owner < -0.5f ? Pale : Seat( party, Whole( owner ) );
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
	/// <summary>How far along a straight flight from a spot a ball comes within r of a point (0: it is within already, -1: never).</summary>
	static float Meets( Vector2 at, Vector2 way, Vector2 centre, float r )
	{
		var oc = at - centre;
		float toward = dot( oc, way ), inside = dot( oc, oc ) - r * r;
		if ( inside <= 0f ) return 0f;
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
	/// <summary>For pictures: where a ball let go at a spot is after flying this far between the walls, and the way it flies then.</summary>
	static Vector4 Folded( Vector2 from, Vector2 dir, float flown )
	{
		float wide = Court.Wide - Court.Ball, deep = Court.Deep - Court.Ball;
		float u = from.x + dir.x * flown + wide, v = from.y + dir.y * flown + deep;
		u -= 4f * wide * floor( u / (4f * wide) ); v -= 4f * deep * floor( v / (4f * deep) );
		return new Vector4( u < 2f * wide ? u - wide : 3f * wide - u, v < 2f * deep ? v - deep : 3f * deep - v, u < 2f * wide ? dir.x : -dir.x, v < 2f * deep ? dir.y : -dir.y );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var court = Scene.First<Court>();
		bool here = party.IsValid() && party.Floor == Party.Court && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !court.IsValid() || !court.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		if ( !Live || court.Round != Round )
		{
			Live = true; Round = court.Round; Began = Now; before = Now; Handled = 0; WallNext = 0; FasterAt = -100f; Winner = -1; WonAt = -100f; Warm = 0f;
			for ( int k = 0; k < Party.Max; k++ ) { Hurt[k] = new Vector4( 0f, 0f, -100f, -1f ); Lost[k] = new Vector4( 0f, 0f, -100f, -1f ); }
			for ( int b = 0; b < Court.Balls; b++ ) { Knock[b] = new Vector4( 0f, 0f, -100f, 0f ); KnockIs[b] = Vector4.Zero; Boom[b] = new Vector4( 0f, 0f, -100f, 0f ); BoomIs[b] = Vector4.Zero; }
			for ( int i = 0; i < Walls; i++ ) { Wall[i] = new Vector4( 0f, 0f, -100f, 0f ); WallIs[i] = Vector4.Zero; }
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Court );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		Lives = Court.LivesFor( party.Players );

		float t = Now - Began;
		int show = TestShow;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		if ( show > 0 )
		{
			Lives = 3;
			FasterAt = show == 1 && t >= 6f ? lapAt + 6f : -100f;
			Winner = show == 2 && t >= 1f ? 2 : -1; WonAt = lapAt + 1f;
			for ( int b = 0; b < Court.Balls; b++ )
			{
				Fly[b] = Vector4.Zero; FlyIs[b] = new Vector4( 0f, -1f, 0f, 0f ); FlyWas[b] = new Vector4( 9f, 9f, 0f, 9f );
				Knock[b] = new Vector4( 0f, 0f, -100f, 0f ); Boom[b] = new Vector4( 0f, 0f, -100f, 0f );
			}
			for ( int i = 0; i < Walls; i++ ) Wall[i] = new Vector4( 0f, 0f, -100f, 0f );
			if ( show == 1 )
			{
				var first = new Vector2( 0.8f, 0.6f ); var from = new Vector2( -9f, -5f );
				bool smashed = t >= 4f;
				Fly[0] = Folded( from, first, smashed ? 64f + 40f * (t - 4f) : 16f * t );
				FlyIs[0] = new Vector4( smashed ? 40f : 16f, smashed ? 4f : 1f, 2f, 0f );
				FlyWas[0] = new Vector4( smashed ? t - 4f : 9f, smashed ? t - 4f : 9f, 0f, 9f );
				var struck = Folded( from, first, 64f );
				if ( smashed ) { Boom[0] = new Vector4( struck.x, struck.y, lapAt + 4f, 40f ); BoomIs[0] = new Vector4( struck.z, struck.w, 4f, 0f ); Knock[0] = new Vector4( struck.x, struck.y, lapAt + 4f, -40f ); KnockIs[0] = BoomIs[0]; }
				var second = new Vector2( -0.6f, 0.8f ); var start = new Vector2( 3f, 2f );
				Fly[1] = Folded( start, second, 8f * t );
				FlyIs[1] = new Vector4( t >= 2.6f ? 9.7f : 8f, t >= 2.6f ? 2f : -1f, 2f, 0f );
				FlyWas[1] = new Vector4( t >= 2.6f ? t - 2.6f : 9f, 9f, 0f, 9f );
				var met = Folded( start, second, 8f * 2.6f );
				if ( t >= 2.6f ) { Knock[1] = new Vector4( met.x, met.y, lapAt + 2.6f, 9.7f ); KnockIs[1] = new Vector4( met.z, met.w, 2f, 0f ); }
				Fly[2] = t < Court.ServeWarns ? new Vector4( 0f, -2.5f, 0f, 1f ) : Folded( new Vector2( 0f, -2.5f ), new Vector2( 1f, 0f ), 7f * (t - Court.ServeWarns) );
				FlyIs[2] = new Vector4( 7f, -1f, t < Court.ServeWarns ? 1f : 2f, max( Court.ServeWarns - t, 0f ) );
				FlyWas[2] = new Vector4( max( t - Court.ServeWarns, 0f ), 9f, 0f, 9f );
				if ( t >= 7f ) { Wall[0] = new Vector4( Court.Wide - Court.Ball, 1f, lapAt + 7f, 40f ); WallIs[0] = new Vector4( 4f, 0f, 0f, 0f ); }
				if ( t >= 7.4f ) { Wall[1] = new Vector4( -3f, -Court.Deep + Court.Ball, lapAt + 7.4f, 12f ); WallIs[1] = new Vector4( -1f, 0f, 0f, 0f ); }
			}
		}
		else
		{
			int next = court.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Court.Events );
			for ( int e = 0; e < Court.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = court.Event[n % Court.Events]; var about = court.EventIs[n % Court.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), orb = clamp( Whole( about.y ), 0, Court.Balls - 1 );
				if ( what == Court.Hit )
				{
					Knock[orb] = new Vector4( ev.x, ev.y, ev.z, about.w ); KnockIs[orb] = new Vector4( court.Orb[orb].z, court.Orb[orb].w, seat, 0f );
					if ( about.w < 0f ) { Boom[orb] = new Vector4( ev.x, ev.y, ev.z, -about.w ); BoomIs[orb] = KnockIs[orb]; }
				}
				else if ( what == Court.Bounced ) { Wall[WallNext % Walls] = new Vector4( ev.x, ev.y, ev.z, about.w ); WallIs[WallNext % Walls] = new Vector4( about.z, 0f, 0f, 0f ); WallNext++; }
				else if ( what == Court.Struck ) Hurt[seat] = new Vector4( ev.x, ev.y, ev.z, about.z );
				else if ( what == Court.Gone ) Lost[seat] = new Vector4( ev.x, ev.y, ev.z, about.z );
				else if ( what == Court.Faster ) FasterAt = ev.z;
				else if ( what == Court.Won ) { Winner = seat; WonAt = ev.z; }
			}
			Handled = next;
			for ( int b = 0; b < Court.Balls; b++ )
			{
				var kind = court.OrbIs[b]; var rally = court.Rally[b];
				Fly[b] = court.Orb[b];
				FlyIs[b] = new Vector4( kind.x, kind.y - 1f, court.Winner >= 0 ? 0f : kind.z, kind.z > 0.5f && kind.z < 1.5f ? max( rally.z - court.Elapsed, 0f ) : 0f );
				FlyWas[b] = new Vector4( Now - kind.w, Now - rally.y, 0f, Now - rally.w );
			}
		}

		float fastest = 0f;
		bool airy = false;
		for ( int b = 0; b < Court.Balls; b++ )
		{
			float heat = FlyIs[b].z > 1.5f ? clamp( (FlyIs[b].x - Court.Slowest) / (Court.Fastest - Court.Slowest), 0f, 1f ) : 0f;
			FlyWas[b] = new Vector4( FlyWas[b].x, FlyWas[b].y, heat, FlyWas[b].w );
			fastest = max( fastest, heat );
			airy = airy || FlyIs[b].z > 1.5f || Now - Knock[b].z < BoomSeconds;
		}
		for ( int i = 0; i < Walls; i++ ) airy = airy || Now - Wall[i].z < WallSeconds;
		Airy = airy;
		Warm += (fastest - Warm) * min( dt * 4f, 1f );

		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && Intact;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			var hand = court.Hand[k]; var life = court.Life[k];
			var wish = new Vector2( party.Wish[k].x, party.Wish[k].y );
			var aim = length( wish ) > 0.2f ? wish / length( wish ) : new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
			float swing = hand.x > -50f && Now - hand.x <= Court.SwingSeconds ? max( Now - hand.x, 0f ) : -1f;
			float rest = hand.x > -50f && swing < 0f ? clamp( hand.y - Now, 0f, Court.WhiffRest ) : 0f;
			float left = life.x, spared = max( life.y - Now, 0f );
			if ( show > 0 )
			{
				at = Court.SpawnAt( k ); there = Intact; swing = -1f; rest = 0f; left = 3f; spared = 0f;
				aim = -at / max( length( at ), 0.01f );
				Hurt[k] = new Vector4( 0f, 0f, -100f, -1f ); Lost[k] = new Vector4( 0f, 0f, -100f, -1f );
				if ( show == 1 )
				{
					if ( k == 0 ) { swing = t >= 1f && t < 1f + Court.SwingSeconds ? t - 1f : -1f; rest = clamp( 1f + Court.SwingSeconds + Court.WhiffRest - t, 0f, Court.WhiffRest ) * step( 1f + Court.SwingSeconds, t ); }
					if ( k == 2 && t >= 2.5f && t < 2.6f ) swing = t - 2.5f;
					if ( k == 4 && t >= 3.95f && t < 4f ) swing = t - 3.95f;
					if ( k == 6 && t >= 3f ) { left = 2f; spared = max( Court.Spares - (t - 3f), 0f ); Hurt[k] = new Vector4( at.x, at.y, lapAt + 3f, 1f ); }
					if ( k == 7 ) left = 1f;
					if ( k == 5 && t >= 5f ) { there = false; Lost[k] = new Vector4( at.x, at.y, lapAt + 5f, 4f ); }
				}
				if ( show == 2 && k != 2 && t >= 1f ) there = false;
			}
			Foot[k] = new Vector4( at.x, at.y, there ? 0f : -1f, 0f );
			Arm[k] = new Vector4( swing, rest, aim.x, aim.y );
			Heart[k] = new Vector4( left, spared, 0f, 0f );
			Dread[k] = new Vector4( 9f, -1f, 0f, 0f );
		}

		float wide = Court.Wide - Court.Ball, deep = Court.Deep - Court.Ball;
		for ( int b = 0; b < Court.Balls; b++ )
		{
			var at = new Vector2( Fly[b].x, Fly[b].y ); var way = new Vector2( Fly[b].z, Fly[b].w );
			float speed = max( FlyIs[b].x, 0.1f ), left = speed * Horizon, flown = 0f;
			int owner = Whole( FlyIs[b].y );
			bool done = FlyIs[b].z < 1.5f;
			Bend[b * Bends] = new Vector4( at.x, at.y, 0f, done ? 0f : 3f );
			for ( int i = 1; i < Bends; i++ )
			{
				if ( done ) { Bend[b * Bends + i] = Vector4.Zero; continue; }
				float tx = way.x > 1e-4f ? (wide - at.x) / way.x : way.x < -1e-4f ? (-wide - at.x) / way.x : 1e9f;
				float tz = way.y > 1e-4f ? (deep - at.y) / way.y : way.y < -1e-4f ? (-deep - at.y) / way.y : 1e9f;
				float run = max( min( min( tx, tz ), left ), 0f );
				int ends = min( tx, tz ) < left ? 1 : 3, struck = -1;
				for ( int k = 0; k < Party.Max; k++ )
				{
					if ( Foot[k].z < -0.5f || owner == k || Heart[k].y > 0f ) continue;
					float reached = Meets( at, way, new Vector2( Foot[k].x, Foot[k].y ), Court.Ball + Court.Body );
					if ( reached < 0f || reached >= run ) continue;
					bool fresh = FlyWas[b].x + (flown + reached) / speed < Court.Fresh;
					run = reached; ends = fresh ? 3 : 2; struck = fresh ? -1 : k;
				}
				for ( int k = 0; k < Party.Max; k++ )
				{
					if ( Foot[k].z < -0.5f ) continue;
					float reached = Meets( at, way, new Vector2( Foot[k].x, Foot[k].y ), Court.Reach + Court.Ball );
					if ( reached < 0f || reached > run ) continue;
					float within = (flown + reached) / speed, matters = k == struck ? 1f : 0.5f;
					float due = k == struck ? (flown + run) / speed : within + (Court.Reach - Court.Body) / speed;
					if ( matters > Dread[k].z || (matters == Dread[k].z && due < Dread[k].x) ) Dread[k] = new Vector4( due, owner, matters, within );
				}
				at += way * run; flown += run; left -= run;
				Bend[b * Bends + i] = new Vector4( at.x, at.y, flown, ends );
				if ( ends != 1 ) { done = true; continue; }
				if ( tx <= tz + 1e-3f ) way.x = -way.x;
				if ( tz <= tx + 1e-3f ) way.y = -way.y;
				if ( min( abs( way.x ), abs( way.y ) ) < Court.Square ) done = true;
			}
		}
	}

	/// <summary>The floor's edge, `back` in from the nearest wall: its line, the glow that warms with the fastest ball, and the square ring that runs out from the middle when the balls are told to be faster.</summary>
	Vector3 Edged( Vector3 col, Vector2 xz, float back, float soft )
	{
		float told = Now - FasterAt, pulse = told >= 0f && told < BeatSeconds ? 1f - told / BeatSeconds : 0f;
		var hot = mix( mix( Amber, Warn * 1.3f, smoothstep( 0.2f, 0.8f, Warm ) ), White, 0.5f * smoothstep( 0.88f, 1f, Warm ) );
		float beat = 0.5f + 0.5f * sin( Now * (3f + 14f * Warm) ), glow = Glowing ? Warm : 0f;
		if ( glow > 0.01f && back < 1.7f ) { float fall = 1f - back / 1.7f; col = mix( col, hot, (0.4f * glow * glow + 0.25f * glow * beat) * fall * fall ); }
		if ( pulse > 0f )
		{
			float sx = abs( xz.x ) / Court.Wide, sz = abs( xz.y ) / Court.Deep, m = max( sx, sz ), scale = sx > sz ? Court.Wide : Court.Deep;
			float front = Ease( told / 0.6f ), second = Ease( (told - 0.18f) / 0.6f ), thick = max( 0.07f + 0.2f * pulse, 1.4f * soft );
			col = mix( col, mix( White, Amber, 0.4f ), 0.22f * exp( -told * 8f ) );
			col = mix( col, Amber, 0.3f * pulse * smoothstep( front - 0.3f, front, m ) * step( m, front ) );
			col = mix( col, Ink, 0.8f * pulse * Line( (m - front) * scale, thick + 0.08f, soft ) );
			col = mix( col, White, min( 2f * pulse, 1f ) * Line( (m - front) * scale, thick, soft ) );
			if ( told > 0.18f ) col = mix( col, Amber, min( 2f * pulse, 1f ) * Line( (m - second) * scale, max( 0.5f * thick, soft ), soft ) );
		}
		if ( back > 0.6f ) return col;
		float wide = max( 0.05f, 0.9f * soft ) + 0.05f * pulse;
		col = mix( col, Ink, 0.7f * Line( back - Edge, wide + 0.05f, soft ) );
		return mix( col, mix( mix( Cream * 0.75f, hot, smoothstep( 0.05f, 0.45f, glow ) ), White, max( pulse, 0.4f * beat * glow ) ), Line( back - Edge, wide, soft ) );
	}

	/// <summary>Where a ball met a wall, `age` seconds ago: the flash on the floor there, the ring out of it and the flash that runs both ways along the wall, all bigger the faster the ball.</summary>
	Vector3 Walled( Vector3 col, Vector3 paint, Vector2 g, float back, float age, float fast, float soft )
	{
		float gap = length( g ), much = clamp( fast / Court.Fastest, 0.15f, 1f ), gone = 1f - age / WallSeconds;
		if ( gap > 3f + 9f * much ) return col;
		col = mix( col, mix( paint * 1.6f, White, 0.55f ), (0.45f + 0.45f * much) * exp( -age * 9f ) * Disk( gap, 0.6f + 1.6f * much, 0.5f ) );
		float at = 0.3f + (0.8f + 2.4f * much) * Ease( age / 0.3f ), thick = max( 0.04f + 0.07f * much, soft );
		col = mix( col, Ink, 0.6f * gone * Line( gap - at, thick + 0.06f, soft ) );
		col = mix( col, mix( paint * 1.6f, White, 0.6f ), gone * Line( gap - at, thick, soft ) );
		float run = (2f + 9f * much) * Ease( age / WallSeconds );
		return mix( col, White, gone * Line( gap - run, 0.25f + 0.5f * much, 0.2f ) * Line( back - Edge, 0.1f + 0.1f * much, soft ) );
	}

	/// <summary>Where a ball was hit, `g` from the contact and `age` seconds after: the flash, the ring and the wedge the way it was sent.</summary>
	Vector3 Knocked( Vector3 col, Vector3 paint, Vector2 g, Vector2 way, float age, float fast, float soft )
	{
		float gap = length( g ), much = clamp( fast / Court.Fastest, 0.15f, 1f ), gone = 1f - age / HitSeconds;
		if ( gap > 7f ) return col;
		float along = dot( g, way ), across = g.x * way.y - g.y * way.x, reach = (2.2f + 3.5f * much) * Ease( age / 0.12f );
		if ( along > 0.2f && along < reach && abs( across ) < 1f )
		{
			float s = along / (2.2f + 3.5f * much), core = max( (0.3f + 0.2f * much) * (1f - s) + 0.02f, 0.8f * soft );
			col = mix( col, Ink, 0.7f * gone * Line( across, core + 0.07f, soft ) );
			col = mix( col, mix( paint * 1.6f, White, 0.7f * (1f - s) ), gone * Line( across, core, soft ) );
		}
		if ( gap > 3.6f ) return col;
		col = mix( col, White, 0.85f * exp( -age * 12f ) * Disk( gap, 0.8f + 0.9f * much, 0.4f ) );
		float at = 0.4f + (1f + 1.8f * much) * Ease( age / 0.25f ), thick = max( 0.05f + 0.06f * much, soft );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		return mix( col, mix( paint * 1.6f, White, 0.5f ), gone * Line( gap - at, thick, soft ) );
	}

	/// <summary>A smash, `g` from the contact and `age` seconds after: the flash of the whole floor, the shock ring that races to every wall with a second behind it, and the burst of streaks.</summary>
	Vector3 Boomed( Vector3 col, Vector3 paint, Vector2 g, float age, int b, float soft )
	{
		float gap = length( g ), gone = 1f - age / BoomSeconds, front = 27f * Ease( age / 0.75f ), second = 27f * Ease( (age - 0.14f) / 0.8f );
		col = mix( col, White, 0.2f * exp( -age * 14f ) );
		col = mix( col, paint * 1.5f, 0.22f * gone * gone * smoothstep( front - 3f, front, gap ) * step( gap, front ) );
		col = mix( col, White, exp( -age * 6f ) * Disk( gap, 1.5f, 0.6f ) );
		if ( Sparkle && age < 0.4f && gap > 0.8f )
		{
			float turn = atan( g.x, g.y ) / Tau * 14f, luck = Random.Float( Random.Hash( (uint)((int)floor( turn ) + 64), (uint)(b + 5) ) );
			float from = 0.8f + (4f + 7f * luck) * Ease( age / 0.4f ), span = 1.2f + 2.5f * luck, s = (gap - from) / span;
			float off = abs( fract( turn ) - 0.5f ) * gap * Tau / 14f;
			if ( s > 0f && s < 1f ) col = mix( col, mix( paint * 1.6f, White, s ), (1f - age / 0.4f) * Line( off, max( 0.03f + 0.07f * s, 0.7f * soft ), soft ) );
		}
		float thick = max( 0.12f + 0.26f * gone, 1.5f * soft );
		col = mix( col, Ink, 0.85f * gone * Line( gap - front, thick + 0.1f, soft ) );
		col = mix( col, paint * 1.7f, min( 2f * gone, 1f ) * Line( gap - front, thick, soft ) );
		col = mix( col, White, min( 2f * gone, 1f ) * Line( gap - front, thick * 0.45f, soft ) );
		if ( age < 0.14f ) return col;
		return mix( col, mix( paint * 1.6f, White, 0.3f ), min( 2f * gone, 1f ) * Line( gap - second, max( 0.4f * thick, soft ), soft ) );
	}

	/// <summary>A ball's tail on the floor where a spot is `g` from the ball: longer, wider and whiter at its core the faster it flies.</summary>
	Vector3 Tailed( Vector3 col, Vector3 paint, Vector2 g, Vector2 way, float reach, float heat, float lit, float soft )
	{
		float along = -dot( g, way ), across = g.x * way.y - g.y * way.x;
		if ( along < 0f || along > reach || abs( across ) > 1.2f ) return col;
		float s = along / reach, taper = 1f - s, body = (0.3f + 0.22f * heat + 0.15f * lit) * taper * sqrt( taper ) + 0.02f, core = max( body, 0.8f * soft );
		col = mix( col, Ink, 0.7f * taper * Line( across, core + 0.07f, soft ) );
		col = mix( col, mix( paint * 1.6f, Amber, 0.5f * lit * s ), (0.35f + 0.65f * taper) * Line( across, core, soft ) );
		col = mix( col, White, clamp( 0.25f + 1.1f * heat + lit, 0f, 1f ) * taper * Line( across, max( body * (0.2f + 0.5f * heat + 0.3f * lit), 0.5f * soft ), soft ) );
		if ( !Sparkle || heat < 0.25f ) return col;
		float flick = Random.Float( Random.Hash( (uint)(int)(along * 3f + Now * 40f), 91u ) );
		return mix( col, mix( paint * 1.6f, White, 0.5f ), smoothstep( 0.25f, 0.6f, heat ) * taper * step( 0.45f, flick ) * Line( abs( across ) - core - 0.16f, max( 0.03f, 0.6f * soft ), soft ) );
	}

	/// <summary>Everything a flying ball wears on the floor: its line ahead, its tail behind (round the walls it came off) and its shadow in a ring.</summary>
	Vector3 Flown( Vector3 col, Vector3 paint, Vector2 xz, int b, float soft )
	{
		var at = new Vector2( Fly[b].x, Fly[b].y ); var way = new Vector2( Fly[b].z, Fly[b].w );
		float speed = FlyIs[b].x, heat = FlyWas[b].z, whole = max( speed * Horizon, 0.1f ), every = max( speed * Tick, 0.3f );
		for ( int i = 0; i < Loop.Rolled( Bends - 1 ); i++ )
		{
			var a = Bend[b * Bends + i]; var c = Bend[b * Bends + i + 1];
			if ( c.w < 0.5f ) continue;
			var on = Along( xz, new Vector2( a.x, a.y ), new Vector2( c.x, c.y ) );
			if ( on.x > 0.6f ) continue;
			float flown = a.z + on.y * (c.z - a.z), fade = clamp( 1.8f * (1f - flown / whole), 0f, 1f ) * smoothstep( Court.Ball, Court.Ball + 0.35f, flown );
			float thin = max( 0.045f + 0.05f * (1f - flown / whole), 0.8f * soft ), beside = flown - every * floor( flown / every + 0.5f );
			col = mix( col, Ink, 0.7f * fade * Line( on.x, thin + 0.06f, soft ) );
			col = mix( col, mix( paint * 1.6f, White, 0.2f ), fade * Line( on.x, thin, soft ) );
			col = mix( col, Ink, 0.7f * fade * step( 0.5f * every, flown ) * Disk( length( new Vector2( beside, on.x ) ), 0.2f, soft ) );
			col = mix( col, White, fade * step( 0.5f * every, flown ) * Disk( length( new Vector2( beside, on.x ) ), 0.13f, soft ) );
			if ( c.w > 1.5f ) continue;
			float gap = length( xz - new Vector2( c.x, c.y ) ), shown = clamp( 1.8f * (1f - c.z / whole), 0f, 1f );
			col = mix( col, Ink, 0.7f * shown * Line( gap - 0.36f, 0.12f, soft ) );
			col = mix( col, mix( paint * 1.6f, White, 0.5f ), shown * Line( gap - 0.36f, max( 0.06f, soft ), soft ) );
		}
		float smashed = FlyWas[b].y, lit = smashed >= 0f && smashed < 1.2f ? 1f - smashed / 1.2f : 0f;
		float reach = min( 0.5f + (0.13f + 0.05f * lit) * speed, max( FlyWas[b].x * speed, 0.01f ) ), wide = Court.Wide - Court.Ball, deep = Court.Deep - Court.Ball;
		var g = xz - at;
		if ( dot( g, g ) < (reach + 1.5f) * (reach + 1.5f) ) col = Tailed( col, paint, g, way, reach, heat, lit, soft );
		if ( wide - at.x < reach ) col = Tailed( col, paint, new Vector2( 2f * wide - xz.x, xz.y ) - at, way, reach, heat, lit, soft );
		if ( wide + at.x < reach ) col = Tailed( col, paint, new Vector2( -2f * wide - xz.x, xz.y ) - at, way, reach, heat, lit, soft );
		if ( deep - at.y < reach ) col = Tailed( col, paint, new Vector2( xz.x, 2f * deep - xz.y ) - at, way, reach, heat, lit, soft );
		if ( deep + at.y < reach ) col = Tailed( col, paint, new Vector2( xz.x, -2f * deep - xz.y ) - at, way, reach, heat, lit, soft );
		float away = length( g ), let = FlyWas[b].x;
		if ( FlyIs[b].y < -0.5f && let < LetSeconds )
		{
			float out0 = length( g + way * (speed * let) ), gone = 1f - let / LetSeconds;
			col = mix( col, White, gone * Line( out0 - Court.Ball - 1.8f * Ease( let / LetSeconds ), max( 0.07f, soft ), soft ) );
		}
		if ( away > 1.2f ) return col;
		float ring = max( 0.06f + 0.05f * heat, soft );
		col = mix( col, Ink, 0.8f * Disk( away, Court.Ball * 0.8f, 0.12f ) );
		col = mix( col, Ink, 0.8f * Line( away - Court.Ball, ring + 0.06f, soft ) );
		return mix( col, mix( paint * 1.6f, White, 0.25f + 0.75f * max( heat, lit ) ), Line( away - Court.Ball, ring, soft ) );
	}

	/// <summary>A ball that hangs before its serve, `away` from its spot: its shadow, the ring of where it will be let go, and the ring that closes on it until then.</summary>
	Vector3 Served( Vector3 col, float away, float left, float soft )
	{
		if ( away > 3.2f ) return col;
		float s = clamp( left / Court.ServeWarns, 0f, 1f ), r = Court.Ball + 2.4f * s, thick = max( 0.06f + 0.06f * (1f - s), soft );
		col = mix( col, Ink, (0.4f + 0.4f * (1f - s)) * Disk( away, Court.Ball * (0.5f + 0.35f * (1f - s)), 0.12f ) );
		col = mix( col, Cream, 0.1f * Disk( away, r, soft ) );
		col = mix( col, Ink, 0.7f * Line( away - Court.Ball, 0.1f, soft ) );
		col = mix( col, Cream, Line( away - Court.Ball, max( 0.045f, soft ), soft ) );
		col = mix( col, Ink, 0.8f * Line( away - r, thick + 0.07f, soft ) );
		return mix( col, mix( Cream, White, 1f - s ), Line( away - r, thick, soft ) );
	}

	/// <summary>Where a ball struck a seat, `g` from the spot: a flash, rays and a ring in the ball's colour; where it took the last life, all of it bigger, red, and a cross.</summary>
	Vector3 Burst( Vector3 col, Vector3 paint, Vector2 g, float age, bool last, float soft )
	{
		float gap = length( g ), lasts = last ? LostSeconds : HurtSeconds, big = last ? 1.9f : 1f;
		if ( gap > 3.2f * big ) return col;
		float gone = 1f - age / lasts;
		float rays = smoothstep( 0.8f, 0.97f, abs( sin( (last ? 6f : 4f) * atan( g.x, g.y ) ) ) ) * step( 0.35f, gap ) * Disk( gap, 0.5f + (last ? 2.3f : 1.7f) * Ease( age / 0.28f ), soft ) * (1f - smoothstep( 0.12f, 0.4f, age ));
		col = mix( col, White, 0.9f * exp( -age * 10f ) * Disk( gap, 1.1f * big, 0.3f ) );
		if ( last ) col = mix( col, Warn, 0.5f * gone * (1f - smoothstep( 0.6f, 2.4f, gap )) );
		col = mix( col, mix( last ? Warn * 1.3f : paint * 1.6f, White, exp( -age * 8f ) ), rays );
		float at = 0.4f + 1.9f * big * Ease( age / 0.35f ), thick = max( 0.07f * big, soft );
		col = mix( col, Ink, 0.7f * gone * Line( gap - at, thick + 0.06f, soft ) );
		col = mix( col, mix( paint * 1.6f, White, 0.5f ), gone * Line( gap - at, thick, soft ) );
		if ( !last ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f, inside = Disk( gap, 0.5f + 0.8f * Ease( age / 0.12f ), soft ), fade = 1f - smoothstep( lasts - 0.3f, lasts, age );
		col = mix( col, Ink, 0.9f * fade * inside * Line( bar, 0.22f, soft ) );
		return mix( col, mix( White, Warn, smoothstep( 0.1f, 0.4f, age ) ), fade * inside * Line( bar, max( 0.13f, soft ), soft ) );
	}

	/// <summary>Everything a seat that stands on the floor wears, `f` from its feet: the ring that closes on it as a ball comes, its swing or the rest after one that met nothing, its own ring and its lives.</summary>
	Vector3 Seated( Vector3 col, Vector3 tint, Vector3 theirs, Vector2 f, int k, float soft )
	{
		float away = length( f ), due = Dread[k].x, hard = step( 0.5f, fract( Now * 15f ) );
		var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
		if ( due < Horizon )
		{
			bool strikes = Dread[k].z > 0.75f, press = Dread[k].w <= Court.SwingSeconds, smash = due <= Court.SmashSeconds && Whole( Dread[k].y ) != k;
			float r = FootAt + (RingFar - FootAt) * due / Horizon, gate = FootAt + (RingFar - FootAt) * min( Court.SwingSeconds + due - Dread[k].w, Horizon ) / Horizon, closer = 1f - due / Horizon;
			float thick = max( strikes ? 0.07f + 0.1f * closer : 0.03f + 0.03f * closer, strikes ? soft : 0.7f * soft );
			if ( strikes )
			{
				col = mix( col, theirs * 1.5f, (0.1f + 0.14f * closer) * Disk( away, r, soft ) );
				float dash = step( 0.4f, fract( atan( f.x, f.y ) / Tau * 24f ) ), thin = max( 0.03f, 0.6f * soft );
				col = mix( col, Ink, 0.5f * Line( away - gate, thin + 0.04f, soft ) );
				col = mix( col, Cream, 0.9f * dash * Line( away - gate, thin, soft ) );
			}
			var paint = smash ? mix( Gold * 1.6f, White, hard ) : press ? White : theirs * 1.6f;
			col = mix( col, Ink, (strikes ? 0.85f : 0.5f) * Line( away - r, thick + 0.07f, soft ) );
			col = mix( col, paint, (strikes ? 1f : 0.65f) * Line( away - r, thick, soft ) );
		}
		float swing = Arm[k].x, rest = Arm[k].y;
		var aim = new Vector2( Arm[k].z, Arm[k].w );
		if ( swing >= 0f && away < Court.Reach + 1f )
		{
			float theta = atan( f.x * aim.y - f.y * aim.x, dot( f, aim ) ), lead = mix( -2.4f, 2.4f, Ease( swing / Court.SwingSeconds ) );
			bool smash = swing <= Court.SmashSeconds;
			float swept = step( -2.4f, theta ) * step( theta, lead ), thick = max( smash ? 0.2f : 0.14f, soft );
			col = mix( col, Ink, 0.6f * Line( away - Court.Reach, 0.09f, soft ) );
			col = mix( col, mix( tint * 1.5f, White, smash ? 1f : 0.3f ), 0.85f * Line( away - Court.Reach, max( 0.04f, 0.7f * soft ), soft ) );
			col = mix( col, Ink, 0.85f * swept * Line( away - Court.Reach, thick + 0.07f, soft ) );
			col = mix( col, mix( tint * 1.7f, White, smash ? 0.9f : smoothstep( lead - 0.6f, lead, theta ) ), swept * (0.4f + 0.6f * smoothstep( lead - 1.8f, lead, theta )) * Line( away - Court.Reach, thick, soft ) );
			col = mix( col, White, (1f - smoothstep( 0.04f, 0.1f, abs( theta - lead ) * away )) * step( FootAt + 0.1f, away ) * step( away, Court.Reach + 0.2f ) );
			float tip = (away - Court.Reach - 0.3f) / 0.5f;
			if ( tip > 0f && tip < 1f )
			{
				col = mix( col, Ink, 0.8f * step( abs( theta ) * away, 0.4f * (1f - tip) + 0.05f ) );
				col = mix( col, mix( tint * 1.7f, White, 0.4f ), step( abs( theta ) * away, 0.4f * (1f - tip) ) * step( 0.08f, tip ) );
			}
		}
		else if ( rest > 0f && away < Court.Reach + 0.3f )
		{
			float turn = fract( atan( q.x, q.y ) / Tau ), kept = step( turn, rest / Court.WhiffRest );
			col = mix( col, Ink, 0.8f * kept * Line( away - Court.Reach, 0.12f, soft ) );
			col = mix( col, Cream * 0.4f, kept * step( 0.45f, fract( turn * 16f ) ) * Line( away - Court.Reach, max( 0.065f, soft ), soft ) );
		}
		if ( away > FootAt + 1.2f ) return col;
		bool spared = Heart[k].y > 0f, blink = fract( Now * 8f ) > 0.5f;
		float shown = spared && !blink ? 0.2f : 1f, wide = max( 0.055f, soft );
		if ( k == Winner )
		{
			col = mix( col, Ink, 0.8f * Line( away - FootAt, 0.15f, soft ) );
			return mix( col, mix( Gold * 1.4f, White, 0.5f + 0.5f * sin( Now * 8f ) ), Line( away - FootAt, 0.095f, soft ) );
		}
		col = mix( col, Ink, 0.75f * shown * Line( away - FootAt, wide + 0.055f, soft ) );
		col = mix( col, mix( tint * (rest > 0f ? 0.5f : 1.5f), White, spared ? 0.6f : 0f ), shown * Line( away - FootAt, wide, soft ) );
		int left = Whole( Heart[k].x );
		float struck = Now - Hurt[k].z;
		for ( int i = 0; i < Loop.Rolled( 3 ); i++ )
		{
			if ( i >= Lives ) continue;
			float d = length( q - new Vector2( (i - 0.5f * (Lives - 1)) * 0.5f, -FootAt - 0.55f ) );
			if ( d > 0.6f ) continue;
			col = mix( col, Ink, 0.9f * Disk( d, 0.225f, soft ) );
			if ( i < left ) col = mix( col, left == 1 ? mix( Warn * 1.3f, White, 0.5f + 0.5f * sin( Now * 12f ) ) : mix( tint * 1.7f, White, 0.25f ), Disk( d, 0.165f, soft ) );
			else col = mix( col, tint * 0.25f, Line( d - 0.13f, 0.03f, soft ) );
			if ( i == left && struck >= 0f && struck < 0.5f ) col = mix( col, White, (1f - struck / 0.5f) * Line( d - 0.16f - 0.34f * Ease( struck / 0.5f ), max( 0.035f, soft ), soft ) );
		}
		return col;
	}

	/// <summary>Everything the floor wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		var party = Scene.First<Party>();
		float back = min( Court.Wide - abs( xz.x ), Court.Deep - abs( xz.y ) );
		col = Edged( col, xz, back, soft );
		for ( int i = 0; i < Loop.Rolled( Walls ); i++ )
		{
			float age = Now - Wall[i].z;
			if ( age >= 0f && age < WallSeconds ) col = Walled( col, Owned( party, WallIs[i].x ), xz - new Vector2( Wall[i].x, Wall[i].y ), back, age, Wall[i].w, soft );
		}
		for ( int b = 0; b < Loop.Rolled( Court.Balls ); b++ )
		{
			float boomed = Now - Boom[b].z;
			if ( boomed >= 0f && boomed < BoomSeconds ) col = Boomed( col, Seat( party, Whole( BoomIs[b].z ) ), xz - new Vector2( Boom[b].x, Boom[b].y ), boomed, b, soft );
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float hurt = Now - Hurt[k].z, lost = Now - Lost[k].z;
			if ( lost >= 0f && lost < LostSeconds ) col = Burst( col, Owned( party, Lost[k].w ), xz - new Vector2( Lost[k].x, Lost[k].y ), lost, true, soft );
			else if ( hurt >= 0f && hurt < HurtSeconds ) col = Burst( col, Owned( party, Hurt[k].w ), xz - new Vector2( Hurt[k].x, Hurt[k].y ), hurt, false, soft );
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			if ( Foot[k].z < -0.5f || dot( f, f ) > (RingFar + 0.4f) * (RingFar + 0.4f) ) continue;
			col = Seated( col, Seat( party, k ), Owned( party, Dread[k].y ), f, k, soft );
		}
		for ( int b = 0; b < Loop.Rolled( Court.Balls ); b++ )
		{
			float knocked = Now - Knock[b].z;
			if ( knocked >= 0f && knocked < HitSeconds ) col = Knocked( col, Seat( party, Whole( KnockIs[b].z ) ), xz - new Vector2( Knock[b].x, Knock[b].y ), new Vector2( KnockIs[b].x, KnockIs[b].y ), knocked, abs( Knock[b].w ), soft );
			if ( FlyIs[b].z > 1.5f ) col = Flown( col, Owned( party, FlyIs[b].y ), xz, b, soft );
			else if ( FlyIs[b].z > 0.5f ) col = Served( col, length( xz - new Vector2( Fly[b].x, Fly[b].y ) ), FlyIs[b].w, soft );
		}
		return col;
	}

	/// <summary>What stands in the air: every flying ball's tail and glow, the sparks where a ball is hit or meets a wall, the star of a smash.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int b = 0; b < Loop.Rolled( Court.Balls ); b++ )
		{
			float knocked = Now - Knock[b].z;
			var hit = new Vector3( Knock[b].x, Top + Court.BallHigh, Knock[b].y );
			if ( Sparkle && knocked >= 0f && knocked < HitSeconds && Passes( eye, rd, hit, 5f ) && dot( hit - eye, rd ) < depth + 1.5f )
			{
				bool smash = Knock[b].w < 0f;
				float much = clamp( abs( Knock[b].w ) / Court.Fastest, 0.15f, 1f ), fading = 1f - knocked / HitSeconds;
				var q = Facing( eye, rd, hit ) / ((smash ? 2.4f : 0.9f) + 1.2f * much);
				float rad = length( q ), spoke = abs( fract( atan( q.x, q.y ) / Tau * (smash ? 12f : 8f) ) - 0.5f ) * rad * 0.6f, front = 0.3f + 0.7f * Ease( knocked / 0.22f );
				var paint = Seat( party, Whole( KnockIs[b].z ) );
				col = mix( col, mix( White, paint * 1.6f, knocked / HitSeconds ), clamp( 1.4f * Spiked( q / (0.45f + 0.3f * fading) ), 0f, 1f ) * fading );
				col = mix( col, mix( paint * 1.7f, White, 0.4f ), fading * (1f - smoothstep( 0.02f, 0.045f, spoke )) * step( front * 0.5f, rad ) * step( rad, front ) );
			}
			if ( FlyIs[b].z < 1.5f ) continue;
			var way = new Vector3( Fly[b].z, 0f, Fly[b].w );
			var head = new Vector3( Fly[b].x, Top + Court.BallHigh, Fly[b].y );
			float speed = FlyIs[b].x, heat = FlyWas[b].z, smashed = FlyWas[b].y, lit = smashed >= 0f && smashed < 1.2f ? 1f - smashed / 1.2f : 0f;
			float reach = min( 0.5f + (0.13f + 0.05f * lit) * speed, max( min( FlyWas[b].x, FlyWas[b].w ) * speed, 0.01f ) );
			if ( !Passes( eye, rd, head - way * (0.5f * reach), 0.5f * reach + 1.6f ) ) continue;
			var tint = Owned( party, FlyIs[b].y );
			var beam = Near( eye, rd, head - way * (Court.Ball * 0.6f), head - way * max( reach, Court.Ball * 0.7f ) );
			float body = Court.Ball * (0.75f + 0.25f * heat + 0.2f * lit) * (1f - 0.85f * beam.z);
			if ( beam.x < body && beam.y < depth + 0.6f )
			{
				float inner = 1f - beam.x / body, fade = (1f - beam.z) * smoothstep( 0f, 0.06f, beam.z );
				col = mix( col, mix( tint * 1.7f, White, clamp( (0.2f + heat + lit) * inner * (1f - beam.z), 0f, 1f ) ), (0.3f + 0.65f * max( heat, lit )) * fade * inner * (2f - inner) );
			}
			float glow = max( heat, lit );
			if ( glow < 0.05f || dot( head - eye, rd ) > depth + 0.6f ) continue;
			var q0 = Facing( eye, rd, head );
			col = mix( col, mix( tint * 1.7f, White, 0.5f * glow ), 0.55f * glow * exp( -dot( q0, q0 ) / (0.5f + 0.9f * glow) ) );
		}
		if ( !Sparkle ) return col;
		for ( int i = 0; i < Loop.Rolled( Walls ); i++ )
		{
			float age = Now - Wall[i].z;
			var hit = new Vector3( Wall[i].x, Top + Court.BallHigh, Wall[i].y );
			if ( age < 0f || age >= WallSeconds * 0.6f || !Passes( eye, rd, hit, 3f ) || dot( hit - eye, rd ) > depth + 1.5f ) continue;
			float much = clamp( Wall[i].w / Court.Fastest, 0.15f, 1f ), fading = 1f - age / (WallSeconds * 0.6f);
			col = mix( col, mix( White, Owned( party, WallIs[i].x ) * 1.6f, 0.3f ), clamp( 1.4f * Spiked( Facing( eye, rd, hit ) / ((0.3f + 1.3f * much) * (0.5f + 0.5f * fading)) ), 0f, 1f ) * fading );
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
		if ( Intact && rd.y < -1e-3f && eye.y > Top )
		{
			float reach = (Top - eye.y) / rd.y;
			var p = eye + rd * reach;
			float glare = max( max( col.x, max( col.y, col.z ) ) / Matte, 1f );
			if ( depth > reach - Above / -rd.y && abs( p.x ) < Court.Wide && abs( p.z ) < Court.Deep )
			{
				var bare = col / glare;
				var done = Floored( bare, new Vector2( p.x, p.z ), max( 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y * reach, 0.012f ) );
				float most = max( done.x, max( done.y, done.z ) ), least = min( done.x, min( done.y, done.z ) ), vivid = most > 1e-3f ? 1f - least / most : 0f;
				col = done * mix( glare, min( glare, Lamp ), clamp( 3f * length( done - bare ), 0f, 1f ) * smoothstep( 0.3f, 0.7f, vivid ) );
			}
		}
		if ( Intact && Airy ) col = Aloft( col, eye, rd, depth );
		if ( Winner >= 0 && Foot[Winner].z > -0.5f && (Sparkle || Glowing) ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
