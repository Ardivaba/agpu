using static Sandbox.Gpu.Glsl;

/// <summary>
/// The arcade's bots. Twenty times a second every rolling ball's next two seconds are reckoned ahead (the pull, the
/// walls, the rails, the bumpers, the flippers where they stand, the lane and its corner) and kept for most of a
/// second. A bot looks at the reckoning that is as old as its reactions are slow, blurs it by how badly it judges
/// (more the further ahead, more after every bounce), and weighs a ring of steps around itself: would a ball meet it
/// head on at speed on the way, is the place a bumper's, a slingshot's, a flipper's sweep, the drain's mouth or the
/// lane's exit, how far is it from where it means to be, who else stands there. It walks to the best of them, dashes
/// when walking will not do, runs for dark pads, shoves a neighbour into a ball's way or the drain, and fires its own
/// flipper under a ball or a body. One thread a seat; OnUpdate tells Party (Party.Will).
/// </summary>
[Title( "Arcade Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 27 )]
public sealed class ArcadeBots : GpuComponent
{
	public const int Max = Party.Max, Balls = Arcade.Balls, Steps = 20, Ring = 16, Ways = 8;
	public const int Hold = 0, Roam = 1, Dodge = 2, Pad = 3, Shove = 4, Bolt = 5;
	public const float StepSeconds = 0.1f, SnapEvery = 0.05f, DashReach = 3f, Weight = 30f;
	const float Body = ArcadeTable.Ball + Party.Reach + Arcade.Touch;

	/// <summary>Every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>Every bot lets a ball come this close before it moves (0 early, 1 late; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>Every bot is this keen on the pads (0..1; below 0: each seat its own).</summary>
	[Property] public float TestGreed { get; set; } = -1f;
	/// <summary>Every bot is this fond of shoving and of flipper shots at people (0..1; below 0: each seat its own).</summary>
	[Property] public float TestMischief { get; set; } = -1f;

	[Local] public int Live;
	[Local] public int Sim;
	[Local] public bool Set;
	[Local] public int Snap;            // the newest reckoning's place in the ring
	[Local] public float SnapClock;
	[Buffer( Ring )] public float[] SnapAt;                         // Clock each reckoning was made
	[Buffer( Ring * Balls * Steps )] public Vector4[] Path;         // a ball's reckoned way, a step each StepSeconds: x, z, speed (-1: no ball), things struck by then (+ 100 while it cannot put anyone out yet)
	[Buffer( Max * Balls * Steps )] public Vector4[] See;           // the same as a seat believes it: x, z, metres it may be out by after what it strikes (-1: it cannot put anyone out yet), Clock it is there (-1: nothing)
	[Buffer( Max * Balls * Steps )] public Vector2[] Run;           // and its velocity there
	[Buffer( Max )] public Vector4[] Mind;     // Clock of its next thought, what it is doing (Hold .. Bolt), the ball it fears most (-1: none), seconds until that ball meets it where it stands (99: never)
	[Buffer( Max )] public Vector4[] Spot;     // where it walks to now (x, z), where it means to end up (x, z)
	[Buffer( Max )] public Vector4[] Home;     // its own patch of the table (x, z), Clock it next looks for another, the pad it runs for (-1: none)
	[Buffer( Max )] public Vector4[] Hand;     // holds the action until, taunts until
	[Buffer( Max )] public Vector4[] Aim;      // a way it walks regardless (x, z) until, how bad a dash the way it is going looks
	[Buffer( Max )] public Vector4[] Feet;     // where it last got somewhere (x, z), Clock then, times it gave a step up
	[Buffer( Max )] public Vector4[] Snag;     // the last step it gave up: Clock, where (x, z), what it was doing
	[Buffer( Max )] public Vector4[] Deeds;    // dashes out of a ball's way, its flipper fired under a ball, shoves into a ball's way or the drain, its flipper fired under a body
	[Buffer( Max )] public Vector4[] Tally;    // times its flipper struck a ball, Clock of the last strike counted, pads it set out for, gives its pad up at
	[Buffer( Max )] public Vector4[] Fate;     // how a seat went out: Clock (0: still in), 1 a ball / 2 the drain, what it was doing, seconds since a bumper, slingshot or flipper had thrown it
	[Buffer( Max )] public Vector4[] Who;      // the seat's character: skill, nerve, mischief, greed
	[Buffer( Max )] public Vector4[] Fell;     // where it went out (x, z), the flipper that had last struck the ball + 1, how fast the seat itself was going
	[Buffer( Max )] public Vector4[] Last;   // the ball that put it out: seconds the seat thought it had (99: saw nothing coming), the ball's speed, seconds since that ball had struck anything, seconds since a flipper had struck it
	[Buffer( Balls )] public Vector4[] Truth;  // how the reckoning held, half a second ahead: metres it was out by summed, times measured, times it was out by more than two metres, the last
	[Buffer( Max )] public Vector4[] Spent;    // seconds it has stood still, walked, got out of a ball's way, run for a pad
	[Buffer( Max )] public Vector4[] Rough;  // times a bumper, slingshot or flipper threw it, Clock of the last one counted, times a slow ball shoved it, Clock of the last one counted
	[Buffer( Max )] public Vector4[] Wish;     // what it tells Party
	[Buffer( Max )] public int[] Thoughts;

	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }
	static Vector2 Near( Vector2 p, Vector2 a, Vector2 b )
	{
		var along = b - a;
		return a + along * clamp( dot( p - a, along ) / max( dot( along, along ), 1e-4f ), 0f, 1f );
	}
	/// <summary>The nearest place to `p` a bot would choose to stand on.</summary>
	static Vector2 Bounded( Vector2 p ) => new Vector2( clamp( p.x, -ArcadeTable.Half + 0.6f, ArcadeTable.Lane - 0.6f ), clamp( p.y, -ArcadeTable.Half + 0.6f, 10.4f ) );
	/// <summary>The eight patches the bots call home, one a seat: two rows across the open middle of the table.</summary>
	static Vector2 SlotAt( int slot ) => new Vector2( ArcadeTable.Middle + ((slot & 3) - 1.5f) * (slot < 4 ? 3.3f : 4.1f), slot < 4 ? 3.6f : 0.1f );
	/// <summary>Whether a bumper or a rail stands in the straight walk from a to b (one that a stands against counts only when walked into).</summary>
	[Rolled]
	static bool Blocked( Vector2 a, Vector2 b )
	{
		for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
		{
			var mid = new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
			float keep = ArcadeTable.BumperR[i] + Party.Reach + 0.25f;
			if ( length( mid - Near( mid, a, b ) ) < keep && (length( mid - a ) > keep || dot( b - a, mid - a ) > 0f) ) return true;
		}
		for ( int i = 0; i < ArcadeTable.Rails; i++ )
		{
			var c = new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ); var d = new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] );
			var rail = d - c; var walk = b - a;
			float s1 = rail.x * (a.y - c.y) - rail.y * (a.x - c.x), s2 = rail.x * (b.y - c.y) - rail.y * (b.x - c.x);
			float s3 = walk.x * (c.y - a.y) - walk.y * (c.x - a.x), s4 = walk.x * (d.y - a.y) - walk.y * (d.x - a.x);
			if ( s1 * s2 < 0f && s3 * s4 < 0f ) return true;
			if ( min( length( b - Near( b, c, d ) ), min( length( c - Near( c, a, b ) ), length( d - Near( d, a, b ) ) ) ) < Party.Reach + 0.1f ) return true;
		}
		return false;
	}

	static uint Seed( Party party, int k ) => Random.Hash( (uint)(k * 97 + 11), (uint)party.Luck );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );
	float MischiefOf( uint h ) => TestMischief >= 0f ? clamp( TestMischief, 0f, 1f ) : Random.Float( h + 2u );
	float GreedOf( uint h ) => TestGreed >= 0f ? clamp( TestGreed, 0f, 1f ) : Random.Float( h + 3u );
	/// <summary>The reckoning a seat with this reaction time looks at.</summary>
	int Seen( float delay ) => ((Snap - (int)(delay / SnapEvery + 0.5f)) % Ring + Ring) % Ring;

	/// <summary>A ball out on the table (x, z, velocity x, z) a moment later, as the bots reckon it: Arcade.Roll without the flippers' swing, the balls' knocks and the kickers' rests.</summary>
	[Rolled]
	Vector4 Roll( Arcade arcade, Vector4 s, float h, float pull, float kick )
	{
		var p = new Vector2( s.x, s.y ); var v = new Vector2( s.z, s.w );
		float size = ArcadeTable.Ball;
		v.y += pull * h;
		float speed = length( v );
		v *= exp( -Arcade.Drag * h );
		if ( speed > arcade.Top ) v *= 1f - (1f - arcade.Top / speed) * (1f - exp( -2.5f * h ));
		p += v * h;
		float left = -ArcadeTable.Half + size, right = ArcadeTable.Lane - size;
		if ( p.x < left ) { p.x = left; if ( v.x < 0f ) v.x *= -Arcade.Bounce; }
		if ( p.x > right ) { p.x = right; if ( v.x > 0f ) v.x *= -Arcade.Bounce; }
		if ( p.y < left ) { p.y = left; if ( v.y < 0f ) v.y *= -Arcade.Bounce; }
		for ( int i = 0; i < ArcadeTable.Rails; i++ )
		{
			if ( i == Arcade.LaneRail ) continue;
			var near = Near( p, new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ), new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] ) );
			var off = p - near;
			float far = length( off ), keep = size + Arcade.RailThick;
			if ( far >= keep || far < 1e-4f ) continue;
			var n = off / far;
			float into = -dot( v, n );
			p = near + n * keep;
			if ( into > 0f ) v += n * ((1f + Arcade.Bounce) * into);
			if ( ArcadeTable.RailKicks[i] > 0.5f && (into >= 0.6f || length( v ) <= 2f) ) v += n * Arcade.SlingKick;
		}
		for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
		{
			var mid = new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
			var off = p - mid;
			float far = length( off ), keep = size + ArcadeTable.BumperR[i];
			if ( far >= keep || far < 1e-4f ) continue;
			var n = off / far;
			float into = -dot( v, n );
			p = mid + n * keep;
			if ( into > 0f ) v += n * ((1f + Arcade.Bounce * 0.8f) * into);
			v += n * kick;
		}
		for ( int f = 0; f < ArcadeTable.Flippers; f++ )
		{
			var near = Near( p, Arcade.FlipperPivot( f ), Arcade.FlipperTip( f, arcade.Flip[f].x ) );
			var off = p - near;
			float far = length( off ), keep = size + Arcade.FlipThick;
			if ( far >= keep || far < 1e-4f ) continue;
			var n = off / far;
			float into = -dot( v, n );
			p = near + n * keep;
			if ( into > 0f ) v += n * (1.3f * into);
		}
		speed = length( v );
		if ( speed > Arcade.Fastest ) v *= Arcade.Fastest / speed;
		return new Vector4( p.x, p.y, v.x, v.y );
	}

	/// <summary>Every rolling ball's next two seconds, into the ring.</summary>
	[Kernel( Threads = Balls, Local = 8, Stage = KernelStage.Frame, Count = nameof( Sim ) )]
	void Foresee( uint id )
	{
		var arcade = Scene.First<Arcade>();
		int i = (int)id, b = (Snap * Balls + i) * Steps;
		if ( !arcade.IsValid() ) return;
		var ball = arcade.Ball[i]; var go = arcade.BallGo[i]; var its = arcade.BallIs[i];
		bool live = (int)ball.w == Arcade.Rolling;
		var s = new Vector4( ball.x, ball.y, go.x, go.y );
		int mode = (int)(its.x + 0.5f);
		float h = StepSeconds * 0.5f, t = SnapAt[Snap], free = mode == Arcade.Free ? its.y : 1e9f, struck = 0f, turn = Arcade.LaneTurn();
		float pull = arcade.Pull, kick = arcade.FrenzyUntil > t ? Arcade.FrenzyKick : Arcade.BumperKick;
		int before = ((Snap - 8) % Ring + Ring) % Ring;
		var said = Ahead( before, i, t );
		if ( live && mode == Arcade.Free && said.z >= 0f && abs( t - SnapAt[before] - 0.5f ) < 0.15f )
		{
			float out2 = length( new Vector2( said.x - s.x, said.y - s.y ) );
			Truth[i] = new Vector4( Truth[i].x + out2, Truth[i].y + 1f, Truth[i].z + (out2 > 2f ? 1f : 0f), out2 );
		}
		for ( int step = 0; step < Steps; step++ )
		{
			live = live && s.y <= ArcadeTable.DrainZ;
			Path[b + step] = live ? new Vector4( s.x, s.y, length( new Vector2( s.z, s.w ) ), struck + (t < free + Arcade.Grace - 0.25f ? 100f : 0f) ) : new Vector4( 0f, 0f, -1f, 0f );
			if ( !live ) continue;
			for ( int half = 0; half < 2; half++ )
			{
				t += h;
				if ( mode == Arcade.Riding )
				{
					s = new Vector4( ArcadeTable.PlungerX, s.y - ArcadeTable.PlungerSpeed * h, 0f, -ArcadeTable.PlungerSpeed );
					if ( s.y <= turn ) { s = new Vector4( s.x, turn, -cos( 0.33f ) * (Arcade.EntrySpeed + 1.5f), sin( 0.33f ) * (Arcade.EntrySpeed + 1.5f) ); mode = Arcade.Leaving; }
				}
				else if ( mode == Arcade.Leaving )
				{
					s = new Vector4( s.x + s.z * h, s.y + (s.w + pull * h) * h, s.z, s.w + pull * h );
					if ( s.x <= ArcadeTable.Lane - ArcadeTable.Ball ) { mode = Arcade.Free; free = t; }
				}
				else
				{
					var next = Roll( arcade, s, h, pull, kick );
					if ( length( new Vector2( next.z - s.z, next.w - s.w - pull * h ) ) > 3f ) struck += 1f;
					s = next;
				}
			}
		}
	}

	/// <summary>What seat k believes of the balls: the reckoning it has had time to take in, blurred by how badly it judges.</summary>
	[Rolled]
	void Perceive( Arcade arcade, int k, uint h, float able, float now )
	{
		int ring = Seen( mix( 0.45f, 0.12f, able ) );
		float t0 = SnapAt[ring];
		bool known = t0 > 0f && now - t0 < 1f;
		for ( int i = 0; i < Balls; i++ )
		{
			uint e = Random.Hash( h + 40u + (uint)i, (uint)(int)(arcade.BallGo[i].w * 16f) + (uint)(int)(arcade.Ball[i].z * 16f) );
			var blur = new Vector2( Random.Float( e ) - 0.5f, Random.Float( e + 1u ) - 0.5f ) * (2f * (1f - able));
			float fast = 1f + (Random.Float( e + 2u ) - 0.5f) * 0.5f * (1f - able);
			int from = (ring * Balls + i) * Steps, b = (k * Balls + i) * Steps;
			if ( !known || Path[from].z < 0f ) { See[b] = new Vector4( 0f, 0f, 0f, -1f ); continue; }
			for ( int step = 0; step < Steps; step++ )
			{
				var p = Path[from + step]; var next = Path[from + min( step + 1, Steps - 1 )]; var prev = Path[from + max( step - 1, 0 )];
				float t = t0 + step * StepSeconds;
				if ( p.z < 0f ) { See[b + step] = new Vector4( 0f, 0f, 0f, -1f ); continue; }
				bool tame = p.w >= 100f;
				float struck = min( tame ? p.w - 100f : p.w, 2f ), wide = 0.2f + 1.1f * max( t - now, 0f ) + 1.4f * struck;
				var toward = next.z >= 0f && step + 1 < Steps ? new Vector2( next.x - p.x, next.y - p.y ) : new Vector2( p.x - prev.x, p.y - prev.y );
				See[b + step] = new Vector4( p.x + blur.x * wide, p.y + blur.y * wide, tame ? -1f : 0.7f * struck, t );
				Run[b + step] = Unit( toward ) * (length( toward ) > 1e-3f ? p.z * fast : 0f);
			}
		}
	}

	/// <summary>
	/// How badly the balls seat k believes in would meet it if it went `far` metres along `way` from `at` and stood there
	/// (burst: at a dash). A ball puts out what it closes on faster than Arcade.KillSpeed, half the body's own pace into
	/// it counted: a graze does not, and neither does a slow ball unless it is run into.
	/// </summary>
	[Rolled]
	float Peril( int k, int close, Vector2 at, Vector2 way, float far, bool burst, float now, float heed, float room )
	{
		float sum = 0f;
		for ( int i = 0; i < Balls; i++ )
		{
			int b = (k * Balls + i) * Steps;
			if ( (close >> i & 1) == 0 ) continue;
			for ( int step = 0; step < Steps; step++ )
			{
				var e = See[b + step];
				float tau = e.w - now;
				if ( e.w < 0f || tau > heed ) break;
				if ( tau < -0.08f || e.z < 0f ) continue;
				float t = max( tau, 0f );
				float went = burst ? (t < Party.DashSeconds ? 13.6f * t : DashReach + Party.WalkSpeed * (t - Party.DashSeconds)) : Party.WalkSpeed * max( t - 0.04f, 0f );
				var off = at + way * min( went, far ) - new Vector2( e.x, e.y );
				float gap = length( off ), reach = Body + e.z;
				if ( gap > reach + room ) continue;
				var n = off / max( gap, 1e-3f );
				float pace = went >= far ? 0f : burst && t < Party.DashSeconds ? Party.DashSpeed : Party.WalkSpeed;
				float closing = dot( Run[b + step], n ) + 0.5f * pace * max( -dot( way, n ), 0f );
				sum += (smoothstep( Arcade.KillSpeed * 0.55f, Arcade.KillSpeed * 0.9f, closing ) + 0.04f) * (1f - smoothstep( reach, reach + room, gap )) / (0.3f + t);
			}
		}
		return sum;
	}

	/// <summary>How near the balls seat k believes in will be to `p` in a moment: any of them may be struck its way.</summary>
	[Rolled]
	float Wary( int k, Vector2 p, float now )
	{
		float sum = 0f;
		int b = k * Balls * Steps;
		for ( int i = 0; i < Balls; i++ )
		{
			float first = See[b + i * Steps].w;
			if ( first < 0f ) continue;
			var e = See[b + i * Steps + clamp( (int)((now + 0.3f - first) / StepSeconds + 0.5f), 0, Steps - 1 )];
			if ( e.w >= 0f ) sum += max( 5f - length( p - new Vector2( e.x, e.y ) ), 0f );
		}
		return sum;
	}

	/// <summary>The flippers a ball seat k believes in is about to lie on, a bit each: any of them may be fired, and throws the ball anywhere before it.</summary>
	[Rolled]
	int Armed( int k )
	{
		int armed = 0;
		for ( int i = 0; i < Balls; i++ )
		{
			int b = (k * Balls + i) * Steps;
			if ( See[b].w < 0f ) continue;
			for ( int step = 0; step < 10; step += 2 )
			{
				var e = See[b + step];
				var q = new Vector2( e.x, e.y );
				if ( e.w < 0f ) break;
				for ( int f = 0; f < ArcadeTable.Flippers; f++ )
				{
					var near = Near( q, Arcade.FlipperPivot( f ), Arcade.FlipperTip( f, 0f ) );
					if ( length( q - near ) < ArcadeTable.Ball + Arcade.FlipThick + 1f && dot( q - near, Arcade.FlipperThrow( f ) ) > 0f ) armed |= 1 << f;
				}
			}
		}
		return armed;
	}

	/// <summary>What the table itself makes of standing on `p`: bumpers, rails, walls, flippers' sweeps and the ground before those in `armed`, the drain, the lane's exit, the bumpers' end of the table.</summary>
	[Rolled]
	float Hazard( Party party, int k, Vector2 p, bool coming, int armed )
	{
		float cost = 0f;
		for ( int f = 0; f < ArcadeTable.Flippers && armed != 0; f++ )
		{
			if ( (armed >> f & 1) == 0 ) continue;
			var off = p - Arcade.FlipperTip( f, 0.5f );
			float far = length( off );
			if ( far < 8f && dot( off, Arcade.FlipperThrow( f ) ) > -1.5f ) cost += 16f * (1f - far / 8f);
		}
		for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
		{
			float gap = length( p - new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] ) ) - ArcadeTable.BumperR[i] - Party.Reach;
			if ( gap < 1.5f ) cost += (1.5f - gap) * 2.5f + (gap < 0.3f ? 40f : 0f);
		}
		for ( int i = 0; i < ArcadeTable.Rails; i++ )
		{
			bool kicks = ArcadeTable.RailKicks[i] > 0.5f;
			float gap = length( p - Near( p, new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ), new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] ) ) ) - Party.Reach - 0.25f, wide = kicks ? 1.6f : 0.8f;
			if ( gap < wide ) cost += (wide - gap) * (kicks ? 5f : 2f);
		}
		float edge = min( min( p.x + ArcadeTable.Half, ArcadeTable.Lane - p.x ), p.y + ArcadeTable.Half ) - Party.Reach;
		if ( edge < 1.3f ) cost += (1.3f - edge) * 1.5f;
		for ( int f = 0; f < ArcadeTable.Flippers; f++ )
			if ( Arcade.Swept( f, p, Party.Reach + 0.5f ) ) cost += f == k ? 5f : f < party.Players && party.State[f] == Party.Alive ? 9f : 6f;
		float low = p.y - 8.4f;
		if ( low > 0f ) cost += low * low * 3f + (abs( p.x - ArcadeTable.Middle ) < 6.2f ? low * 12f : 0f);
		if ( coming )
		{
			float gap = length( p - Near( p, new Vector2( ArcadeTable.Lane, Arcade.LaneTurn() ), new Vector2( 1f, -4f ) ) );
			if ( gap < 3.5f ) cost += (3.5f - gap) * 3f;
		}
		return cost + (1f - smoothstep( -6f, -1.5f, p.y )) * 2f;
	}

	/// <summary>A ball of the reckoning `ring` at Clock `when`: x, z, speed (-1: none), how fast it goes down the table.</summary>
	Vector4 Ahead( int ring, int i, float when )
	{
		float u = clamp( (when - SnapAt[ring]) / StepSeconds, 0f, Steps - 1.001f );
		int step = (int)u, b = (ring * Balls + i) * Steps;
		var a = Path[b + step]; var c = Path[b + step + 1];
		if ( a.z < 0f || c.z < 0f || SnapAt[ring] <= 0f ) return new Vector4( 0f, 0f, -1f, 0f );
		return new Vector4( mix( a.x, c.x, u - step ), mix( a.y, c.y, u - step ), mix( a.z, c.z, u - step ), (c.y - a.y) / StepSeconds );
	}

	[Rolled]
	void Decide( Party party, Arcade arcade, int k, float now )
	{
		var mind = Mind[k];
		if ( now < mind.x ) return;
		uint h = Seed( party, k ), r = Random.Hash( h + 9u, (uint)party.Frames );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, nerve = NerveOf( h ), mischief = MischiefOf( h ), greed = GreedOf( h );
		var at = new Vector2( party.At[k].x, party.At[k].z ); var go = new Vector2( party.Go[k].x, party.Go[k].z );
		var hand = Hand[k]; var aim = Aim[k]; var home = Home[k]; var deeds = Deeds[k]; var tally = Tally[k];
		bool frenzy = arcade.FrenzyUntil > now;
		bool ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f && now > hand.x + 0.2f;
		float heed = mix( 1.6f, 0.9f, nerve ) + (frenzy ? 0.3f : 0f), room = mix( 0.9f, 0.3f, nerve );
		int b = k * Balls * Steps;

		Perceive( arcade, k, h, able, now );
		float doom = 99f, dread = 1e9f;
		int fear = -1, close = 0;
		for ( int i = 0; i < Balls; i++ )
		{
			if ( See[b + i * Steps].w < 0f ) continue;
			for ( int step = 0; step < Steps; step++ )
			{
				int n = b + i * Steps + step;
				var e = See[n];
				float tau = e.w - now;
				if ( e.w < 0f || tau > heed + 0.3f ) break;
				if ( e.z < 0f || tau < -0.08f ) continue;
				var off = at - new Vector2( e.x, e.y );
				float gap = length( off ) - Body - e.z;
				if ( gap < 4.6f + room ) close |= 1 << i;
				if ( dot( Run[n], off ) < Arcade.KillSpeed * 0.9f * length( off ) ) continue;
				float worry = max( gap, 0f ) + 3f * max( tau, 0f );
				if ( worry < dread ) { dread = worry; fear = i; }
				if ( gap < 0.2f ) doom = min( doom, max( tau, 0f ) );
			}
		}

		bool coming = false;
		int dark = 0, armed = Armed( k );
		for ( int i = 0; i < Balls; i++ ) if ( (int)arcade.Ball[i].w == Arcade.Waiting || ((int)arcade.Ball[i].w == Arcade.Rolling && arcade.BallIs[i].x > 0.5f) ) coming = true;
		for ( int t = 0; t < ArcadeTable.Targets; t++ ) if ( arcade.Pad[t].x <= 0f ) dark++;

		if ( now >= home.z )
		{
			int mine = k;
			float best = -1e9f;
			for ( int slot = 0; slot < Max; slot++ )
			{
				var p = SlotAt( slot );
				float alone = 6f;
				for ( int j = 0; j < party.Players; j++ )
					if ( j != k && party.State[j] == Party.Alive ) alone = min( alone, length( p - new Vector2( party.At[j].x, party.At[j].z ) ) );
				float score = alone - (slot == k ? 0f : 1.5f) - length( p - at ) * 0.12f + Random.Float( r + 60u + (uint)slot );
				if ( score > best ) { best = score; mine = slot; }
			}
			var patch = SlotAt( mine ) + new Vector2( Random.Float( r + 70u ) - 0.5f, Random.Float( r + 71u ) - 0.5f ) * new Vector2( 3.2f, 2.6f );
			home = new Vector4( patch.x, patch.y, now + 2.5f + 4f * Random.Float( r + 72u ), home.w );
		}

		int pad = (int)floor( home.w + 0.5f );
		bool open = !frenzy && arcade.Launches > 0 && now + 1f >= arcade.PadsFrom;
		if ( pad >= 0 && (arcade.Pad[pad].x > 0f || !open || now > tally.w) ) pad = -1;
		if ( pad < 0 && open && dark > 0 && doom > 1.2f && Random.Float( r + 3u ) < (dark == 1 ? 0.05f + 0.3f * greed : 0.004f + 0.06f * greed * greed) )
		{
			float least = 1e9f;
			for ( int t = 0; t < ArcadeTable.Targets; t++ )
			{
				var p = new Vector2( ArcadeTable.TargetX[t], ArcadeTable.TargetZ[t] );
				bool taken = arcade.Pad[t].x > 0f;
				for ( int i = 0; i < Balls; i++ )
					if ( arcade.Loose( i ) && length( new Vector2( arcade.Ball[i].x, arcade.Ball[i].y ) - p ) < ArcadeTable.Ball + 2.5f ) taken = true;
				if ( taken ) continue;
				float cost = length( p - at ) + 2f * Random.Float( r + 80u + (uint)t );
				for ( int j = 0; j < party.Players; j++ )
					if ( j != k && party.State[j] == Party.Alive && length( p - new Vector2( party.At[j].x, party.At[j].z ) ) < length( p - at ) ) cost += dark == 1 ? 0.5f : 3f;
				if ( cost < least ) { least = cost; pad = t; }
			}
			if ( pad >= 0 ) tally = new Vector4( tally.x, tally.y, tally.z + 1f, now + 3f + least * 0.4f );
		}
		home.w = pad;
		var goal = pad >= 0 ? new Vector2( ArcadeTable.TargetX[max( pad, 0 )], ArcadeTable.TargetZ[max( pad, 0 )] ) : new Vector2( home.x, home.y );

		var beside = new Vector2( 99f, 99f ); var nearby = beside;
		for ( int j = 0; j < party.Players; j++ )
		{
			var them = new Vector2( party.At[j].x, party.At[j].z );
			if ( j == k || party.State[j] != Party.Alive ) continue;
			if ( length( them - at ) < length( beside - at ) ) { nearby = beside; beside = them; }
			else if ( length( them - at ) < length( nearby - at ) ) nearby = them;
		}
		var heading = length( go ) > 1f ? Unit( go ) : Vector2.Zero;
		var was = new Vector2( Spot[k].x, Spot[k].y );
		bool held = (int)mind.y == Hold;
		var end = at;
		float least2 = 1e9f, threat = 0f, sloppy = (1f - able) * 1.5f;
		for ( int c = 0; c < Ways * 2 + 2; c++ )
		{
			float turn = 6.2832f * (c % Ways + (c < Ways ? 0.5f : 0f)) / Ways;
			var way = c == Ways * 2 + 1 ? Unit( goal - at ) : new Vector2( sin( turn ), cos( turn ) );
			float far = c == Ways * 2 ? 0f : c == Ways * 2 + 1 ? min( length( goal - at ), 6f ) : c < Ways ? 1.6f : 3.6f;
			var to = Bounded( at + way * far );
			far = length( to - at );
			if ( c != Ways * 2 && far < 0.3f ) continue;
			way = far > 1e-3f ? (to - at) / far : Vector2.Zero;
			float peril = Peril( k, close, at, way, far, false, now, heed, room );
			float cost = peril * Weight + (Hazard( party, k, to, coming, armed ) + Wary( k, to, now ) * 0.8f) * (frenzy ? 1.5f : 1f) + max( length( to - goal ) - 0.6f, 0f );
			if ( far > 0.3f && Blocked( at, to ) ) cost += 40f;
			if ( c >= Ways && length( to - goal ) > 1f && Blocked( to, goal ) ) cost += 3f;
			cost += (max( 2.4f - length( to - beside ), 0f ) + max( 2.4f - length( to - nearby ), 0f )) * 1.2f;
			cost -= 0.4f * dot( way, heading ) + (length( to - was ) < 0.8f ? 0.5f : 0f) + (c == Ways * 2 && held ? 0.3f : 0f);
			cost += sloppy * Random.Float( Random.Hash( h + 100u + (uint)c, (uint)(int)(now * 0.8f) ) );
			if ( cost < least2 ) { least2 = cost; end = to; threat = peril; }
		}

		var bolt = length( end - at ) > 0.3f ? Unit( end - at ) : new Vector2( sin( party.At[k].w ), cos( party.At[k].w ) );
		var leap = Bounded( at + bolt * DashReach );
		float boltPeril = Peril( k, close, at, bolt, length( leap - at ), true, now, heed + 0.3f, room );
		float boltCost = boltPeril * Weight + Hazard( party, k, leap, coming, armed ) + (Blocked( at, leap ) ? 40f : 0f);
		bool blind = Random.Float( r + 6u ) < (1f - skill) * 0.5f;
		aim.w = boltCost;
		for ( int c = 0; c < Ways && ready && threat > 0.9f; c++ )
		{
			float turn = 6.2832f * c / Ways;
			var way = new Vector2( sin( turn ), cos( turn ) );
			var to = Bounded( at + way * DashReach );
			float far = length( to - at );
			if ( far < 1.5f ) continue;
			float peril = Peril( k, close, at, way, far, true, now, heed + 0.3f, room );
			float cost = peril * Weight + (blind ? 0f : Hazard( party, k, to, coming, armed ) + (Blocked( at, to ) ? 40f : 0f)) + sloppy * Random.Float( r + 130u + (uint)c );
			if ( cost < boltCost ) { boltCost = cost; bolt = way; boltPeril = peril; }
		}

		int intent = length( end - at ) < 0.05f ? Hold : doom < 90f || threat > 0.3f ? Dodge : pad >= 0 ? Pad : Roam;
		if ( ready && threat > 0.9f && boltPeril < threat * 0.4f )
		{
			hand.x = now + 0.1f; aim = new Vector4( bolt.x, bolt.y, now + 0.25f, aim.w );
			end = Bounded( at + bolt * DashReach ); intent = Bolt;
			deeds.x += 1f;
		}
		else if ( ready && doom > 1f && mischief > 0.25f && Random.Float( r + 11u ) < mischief * 0.7f )
		{
			int prey = -1;
			var push = Vector2.Zero;
			for ( int j = 0; j < party.Players; j++ )
			{
				var them = new Vector2( party.At[j].x, party.At[j].z );
				float far = length( them - at );
				if ( j == k || party.State[j] != Party.Alive || far < 1f || far > 3.2f || Blocked( at, them ) ) continue;
				var n = (them - at) / far;
				var lands = them + n * 2.6f;
				bool drains = lands.y > ArcadeTable.DrainZ + 0.2f && lands.x > ArcadeTable.FlipperX[0] + 0.8f && lands.x < ArcadeTable.FlipperX[1] - 0.8f && at.y + n.y * (far - 0.9f) < ArcadeTable.DrainZ - 1f;
				float theirs = Peril( k, 255, them, n, 2.6f, true, now, 1.2f, 0.2f ), mine = Peril( k, 255, at, n, max( far - 0.9f, 0f ), true, now, 1f, 0.5f );
				if ( (theirs > 1.2f || drains) && mine < 0.3f + (1f - skill) ) { prey = j; push = n; }
			}
			if ( prey >= 0 )
			{
				hand.x = now + 0.1f; aim = new Vector4( push.x, push.y, now + 0.25f, aim.w );
				intent = Shove; deeds.z += 1f;
				if ( Random.Float( r + 12u ) < mischief * 0.6f ) hand.y = now + 1.6f;
			}
		}

		float wait = mix( 0.3f, 0.14f, able ) * (0.75f + 0.5f * Random.Float( r + 7u )) * (doom < 1.5f ? 0.6f : close == 0 && intent == Hold ? 1.6f : 1f);
		Thoughts[k]++;
		Mind[k] = new Vector4( now + wait, intent, fear, doom );
		Spot[k] = new Vector4( end.x, end.y, goal.x, goal.y );
		Hand[k] = hand; Aim[k] = aim; Home[k] = home; Deeds[k] = deeds; Tally[k] = tally;
	}

	/// <summary>The flipper: fired under a ball coming down onto it, or under a body standing in its sweep, if the dash that goes with the press is one it can afford.</summary>
	[Rolled]
	void Reflex( Party party, Arcade arcade, int k, float now )
	{
		var flip = arcade.Flip[k]; var hand = Hand[k]; var tally = Tally[k]; var rough = Rough[k];
		if ( flip.w > tally.y + 0.3f ) { tally = new Vector4( tally.x + 1f, flip.w, tally.z, tally.w ); Tally[k] = tally; }
		float thrown = arcade.Hit[k].z, nudged = arcade.Nudged[k];
		if ( (thrown > 0f && thrown != rough.y) || (nudged > 0f && nudged != rough.w) )
			Rough[k] = new Vector4( rough.x + (thrown > 0f && thrown != rough.y ? 1f : 0f), thrown, rough.z + (nudged > 0f && nudged != rough.w ? 1f : 0f), nudged );
		uint h = Seed( party, k ), shot = Random.Hash( h + 20u, (uint)(int)(flip.y * 7f) );
		float skill = SkillOf( h ), able = (skill - 0.35f) / 0.65f, mischief = MischiefOf( h );
		var said = arcade.Said;
		if ( now - said.y < 0.1f && now > hand.y )
		{
			int news = (int)said.x, slot = clamp( (int)said.w, 0, Balls - 1 );
			bool mine = news == Arcade.SaidFrenzy ? (int)said.z == k : news == Arcade.SaidOut && (int)said.z != k && said.w >= 0f && (int)arcade.BallIs[slot].z - 1 == k && now - arcade.BallIs[slot].w < Arcade.CreditSeconds;
			if ( mine && Random.Float( Random.Hash( h + 22u, (uint)(int)(said.y * 10f) ) ) < 0.3f + 0.6f * mischief ) { hand.y = now + 1.5f; Hand[k] = hand; }
		}
		if ( now < hand.x + 0.15f || now - flip.y < Arcade.FlipCooldown ) return;
		var pivot = Arcade.FlipperPivot( k ); var tip = Arcade.FlipperTip( k, 0f ); var line = Arcade.FlipperThrow( k );
		var from = (pivot + Arcade.FlipperTip( k, 0.5f )) * 0.5f;
		bool looks = ((party.Frames + k) & 3) == 0;
		for ( int i = 0; i < Balls && !looks; i++ )
			if ( arcade.Loose( i ) && length( new Vector2( arcade.Ball[i].x, arcade.Ball[i].y ) - from ) < ArcadeTable.FlipperLong[k] + 6f ) looks = true;
		if ( !looks ) return;

		bool foe = false, self = false, under = false;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( party.State[j] != Party.Alive ) continue;
			var p = new Vector2( party.At[j].x, party.At[j].z );
			var off = p - from;
			float far = dot( off, line );
			bool inLine = far > 0f && far < 18f && abs( off.x * line.y - off.y * line.x ) < 2.2f + 0.12f * far;
			if ( j == k ) self = inLine || Arcade.Swept( k, p, Party.Reach + 0.3f );
			else { foe = foe || inLine; under = under || Arcade.Swept( k, p, Party.Reach - 0.1f ); }
		}

		bool ball = false;
		int ring = Seen( mix( 0.45f, 0.12f, able ) );
		for ( int i = 0; i < Balls; i++ )
		{
			if ( !arcade.Loose( i ) ) continue;
			float lead = 0.05f + (Random.Float( shot + (uint)i ) - 0.5f) * 0.32f * (1f - able);
			var p = Ahead( ring, i, now + lead );
			var q = new Vector2( p.x, p.y );
			var near = Near( q, pivot, tip );
			if ( p.z < 0f || p.w < -2f || length( q - near ) > ArcadeTable.Ball + Arcade.FlipThick + 0.45f || length( near - pivot ) < 0.3f * ArcadeTable.FlipperLong[k] || dot( q - near, line ) <= 0f ) continue;
			float keen = 0.45f + 0.3f * mischief + (foe ? 0.4f : 0f) - (self ? 0.7f * skill : 0f);
			if ( Random.Float( shot + 9u + (uint)i ) < keen ) ball = true;
		}
		bool body = under && !self && Random.Float( Random.Hash( h + 21u, (uint)(int)(now * 3f) ) ) < 0.15f + 0.85f * mischief;
		if ( !ball && !body ) return;

		bool dashes = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f;
		bool rash = Random.Float( shot + 30u ) < (1f - skill) * 0.4f;
		if ( dashes && Aim[k].w > 6f && !rash ) return;
		Hand[k] = new Vector4( now + 0.1f, hand.y, hand.z, hand.w );
		Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y + (ball ? 1f : 0f), Deeds[k].z, Deeds[k].w + (ball ? 0f : 1f) );
	}

	/// <summary>The wish this frame: toward its spot, dead still on it, looking up the table when it stands; a step it gets nowhere with is given up.</summary>
	void Steer( Party party, int k, float now )
	{
		var at = new Vector2( party.At[k].x, party.At[k].z ); var go = new Vector2( party.Go[k].x, party.Go[k].z );
		var spot = Spot[k]; var aim = Aim[k]; var feet = Feet[k]; var hand = Hand[k];
		int intent = (int)Mind[k].y;
		var to = new Vector2( spot.x, spot.y ) - at;
		float far = length( to ), stop = intent == Hold ? 0.7f : 0.15f;
		var want = far > stop ? to / far * min( far / 0.45f, 1f ) : Vector2.Zero;
		bool forced = now < aim.z;
		if ( forced ) want = new Vector2( aim.x, aim.y );
		float push = length( want );
		bool stunned = party.Stunned[k] > 0f;
		if ( push < 0.05f && !stunned && cos( party.At[k].w ) > -0.5f && length( go ) < 0.4f ) want = new Vector2( 0f, -0.13f );
		bool moved = length( at - new Vector2( feet.x, feet.y ) ) > 0.25f;
		if ( moved || push < 0.3f || stunned ) feet = new Vector4( moved ? at.x : feet.x, moved ? at.y : feet.y, now, feet.w );
		else if ( now - feet.z > 0.4f )
		{
			uint r = Random.Hash( (uint)(k + 3), (uint)party.Frames );
			var aside = Unit( new Vector2( want.y, -want.x ) * (Random.Float( r ) < 0.5f ? 1f : -1f) - want * 0.4f );
			feet = new Vector4( at.x, at.y, now, feet.w + 1f );
			Snag[k] = new Vector4( now, at.x, at.y, intent );
			Aim[k] = new Vector4( aside.x, aside.y, now + 0.3f, aim.w );
			Mind[k] = new Vector4( now + 0.3f, Mind[k].y, Mind[k].z, Mind[k].w );
			want = aside; forced = true;
		}
		Feet[k] = feet;
		float dt = Time.Delta;
		Spent[k] += push < 0.05f ? new Vector4( dt, 0f, 0f, 0f ) : intent == Dodge || intent == Bolt ? new Vector4( 0f, 0f, dt, 0f ) : intent == Pad ? new Vector4( 0f, 0f, 0f, dt ) : new Vector4( 0f, dt, 0f, 0f );
		float skill = SkillOf( Seed( party, k ) );
		var old = new Vector2( Wish[k].x, Wish[k].y );
		bool acts = now < hand.x;
		var eased = acts || forced || intent == Bolt ? want : mix( old, want, 1f - exp( -(12f + 14f * skill) * Time.Delta ) );
		Wish[k] = new Vector4( eased.x, eased.y, acts ? 1f : 0f, now < hand.y ? 1f : 0f );
	}

	[Kernel( Threads = Max, Local = 8, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Think( uint id )
	{
		var party = Scene.First<Party>(); var arcade = Scene.First<Arcade>();
		int k = (int)id;
		if ( !party.IsValid() || !arcade.IsValid() || k >= party.Players || party.State[k] != Party.Alive || party.Bot[k] == 0 ) return;
		float now = party.Clock;
		Decide( party, arcade, k, now );
		Reflex( party, arcade, k, now );
		Steer( party, k, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var arcade = Scene.First<Arcade>();
		bool here = party.IsValid() && arcade.IsValid() && party.Started && party.Floor == Party.Arcade && arcade.Set;
		bool playing = here && party.Phase == Party.Play && arcade.Tilt <= 0f;
		Live = playing ? Max : 0; Sim = 0;
		if ( !here || (party.Phase != Party.Play && party.Phase != Party.Intro) ) { Set = false; return; }
		float now = party.Clock;
		if ( !Set || party.Phase == Party.Intro )
		{
			Set = true; Snap = 0; SnapClock = 0f;
			for ( int i = 0; i < Ring; i++ ) SnapAt[i] = 0f;
			for ( int k = 0; k < Max; k++ )
			{
				uint h = Seed( party, k );
				var slot = SlotAt( k );
				Mind[k] = new Vector4( now + 0.2f + 0.05f * k + 0.4f * Random.Float( h + 5u ), Hold, -1f, 99f );
				Spot[k] = new Vector4( party.At[k].x, party.At[k].z, slot.x, slot.y );
				Home[k] = new Vector4( slot.x, slot.y, now + 3f + 3f * Random.Float( h + 6u ), -1f );
				Hand[k] = Vector4.Zero; Aim[k] = new Vector4( 0f, 0f, 0f, 99f ); Snag[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; Tally[k] = Vector4.Zero; Fate[k] = Vector4.Zero; Rough[k] = Vector4.Zero; Spent[k] = Vector4.Zero; Last[k] = Vector4.Zero; Fell[k] = Vector4.Zero; Truth[k] = Vector4.Zero;
				Feet[k] = new Vector4( party.At[k].x, party.At[k].z, now, 0f );
				Who[k] = new Vector4( SkillOf( h ), NerveOf( h ), MischiefOf( h ), GreedOf( h ) );
				Wish[k] = Vector4.Zero; Thoughts[k] = 0;
			}
		}
		if ( playing && now - SnapClock >= SnapEvery ) { Snap = (Snap + 1) % Ring; SnapAt[Snap] = now; SnapClock = now; Sim = Balls; }
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.State[k] != Party.Alive && party.Phase == Party.Play && Fate[k].x <= 0f )
			{
				int slot = clamp( (int)arcade.Hit[k].y, 0, Balls - 1 );
				Fate[k] = new Vector4( now, arcade.Hit[k].y < -0.5f ? 2f : 1f, Mind[k].y, now - arcade.Hit[k].z );
				Fell[k] = new Vector4( party.At[k].x, party.At[k].z, arcade.BallIs[slot].z, length( new Vector2( Wish[k].x, Wish[k].y ) ) );
				Last[k] = new Vector4( Mind[k].w, length( new Vector2( arcade.BallGo[slot].x, arcade.BallGo[slot].y ) ), now - arcade.BallGo[slot].w, arcade.BallIs[slot].z > 0.5f ? now - arcade.BallIs[slot].w : 99f );
			}
			if ( party.Bot[k] == 0 ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			party.Will( k, Wish[k] );
		}
	}
}
