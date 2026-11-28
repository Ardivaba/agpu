using static Sandbox.Gpu.Glsl;

/// <summary>
/// The arcade storey: a pinball table the players stand on. Steel balls as big as cars are shot up the plunger lane,
/// roll down the table toward the drain, and are thrown about by bumpers, slingshots and eight flippers, one a seat,
/// fired by its owner's action from anywhere on the table. A ball that meets a body at speed puts it out of the
/// round; a slow one only shoves. Bumpers and flippers throw bodies too. Running over all the rollover pads sets the
/// table into a frenzy. More balls come as the round goes on. The layout is ArcadeTable (tools/arcade-table.mjs).
/// Party walks the players and asks Kept() where the table lets them be.
/// </summary>
[Title( "Arcade" ), Category( "Party" ), Icon( "sports_esports" ), Order( 26 )]
public sealed class Arcade : GpuComponent
{
	public const int Balls = 8, Paces = 16;
	public const float Slope = 4.2f, KillSpeed = 6.5f, FlipSeconds = 0.09f, FlipHold = 0.22f, FlipCooldown = 0.6f;
	public const int Rolling = 1, Waiting = 2, Draining = 3;
	public const int Free = 0, Riding = 1, Leaving = 2;
	public const float Bounce = 0.75f, Knocks = 0.9f, Drag = 0.12f, Cruise = 10f, Fastest = 18f, RailThick = 0.2f, FlipThick = 0.25f, FlipFall = 0.16f, FlipPower = 0.5f, FlipThrow = 14f;
	public const float SlingKick = 7f, BumperKick = 6.5f, FrenzyKick = 10f, BodyPop = 8f, LaneWait = 1.2f, EntrySpeed = 9.5f, Grace = 0.8f, KickGrace = 0.35f, KnockGrace = 0.25f, Keeps = 0.6f, DrainSeconds = 0.7f, DrainDeep = 3f;
	public const float FrenzySeconds = 7f, PadReach = 1f, PadRest = 6f, TiltSeconds = 1.2f, LastSeconds = 12f, CreditSeconds = 3f, Touch = 0.12f;
	public const int LaneRail = 2, LaneCorner = 1, RollVoice = 6, RumbleVoice = 7;

	/// <summary>Start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: this many balls are already rolling on the upper table when play starts.</summary>
	[Property] public int TestBalls { get; set; }
	/// <summary>For pictures: every flipper fires this many seconds in, and every 1.2 s after (0: never).</summary>
	[Property] public float TestFlip { get; set; }
	/// <summary>For pictures: the frenzy starts this many seconds in, seat 0 having lit the pads (0: only when earned).</summary>
	[Property] public float TestFrenzy { get; set; }
	/// <summary>For pictures: a ball starts six metres up the table from this seat + 1, rolling at it (0: none).</summary>
	[Property] public int TestHit { get; set; }
	/// <summary>For pictures: a ball lies still at this spot of the table (x, z) when play starts and rolls from there (both 0: none).</summary>
	[Property] public float TestRollX { get; set; }
	[Property] public float TestRollZ { get; set; }
	/// <summary>For pictures: this many seconds in (0: never), and once more TestSendAgain seconds in (0: not), a ball is set rolling straight down the table from this spot (x, z), at nine metres a second.</summary>
	[Property] public float TestSend { get; set; }
	[Property] public float TestSendAgain { get; set; }
	[Property] public float TestSendX { get; set; }
	[Property] public float TestSendZ { get; set; }
	[Property] public float FirstBall { get; set; } = 2.2f;
	[Property] public float BallEvery { get; set; } = 9f;
	[Property, Range( 1, Balls )] public int MostBalls { get; set; } = 6;
	/// <summary>The table warms up: for this many seconds the slope and the speed a ball settles to climb from Calm of their full strength.</summary>
	[Property] public float WarmSeconds { get; set; } = 20f;
	[Property, Range( 0.3f, 1f )] public float Calm { get; set; } = 0.6f;

	[Local] public bool Set;
	[Local] public float Top;             // the speed a rolling ball settles to now (Cruise once the table is warm)
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public int Live;              // balls on the table or in the lane
	[Local] public int Lit;               // the rollover pads that are lit, a bit each
	[Local] public float FrenzyUntil;     // Clock until which the table is in a frenzy
	[Local] public float Tilt;            // 0..1: how far the table has tipped, at the storey's end
	[Local] public Vector4 Said;          // the display's last news: what (the constants below), Clock, the seat it is about, a number
	[Local] public float Pull;            // the pull down the table on a ball now (metres a second squared), the last seconds and the tilt counted
	[Local] public int Most;              // the balls the table keeps in play now
	[Local] public int Extra;             // 1 while the frenzy's extra ball is owed
	[Local] public int Outs;              // seats a ball or the drain has put out this round
	[Local] public int Drains;            // balls that have gone down the drain this round
	[Local] public int Launches;          // balls shot up the lane this round
	[Local] public bool Opened;           // play has begun this round
	[Local] public bool Tilted;           // the tilt has been called
	[Local] public bool Dazzled;          // TestFrenzy has been played
	[Local] public int Sent;              // TestSend's balls set rolling so far
	[Local] public float PadsFrom;         // Clock from which the pads can be lit: PadRest after a frenzy ends, and not before the first ball is shot
	[Local] public float ClankAt;         // Clock of the last clank heard
	[Local] public Vector4 Rumble;        // the two rolling voices: volume, pitch, volume, pitch
	[Buffer( Balls )] public Vector4[] Ball;      // x, z, Clock it was launched (0: none; while Waiting, the Clock it will be), its state (Rolling, Waiting in the lane, Draining)
	[Buffer( Balls )] public Vector4[] BallGo;    // velocity x, z, how far it has rolled (metres, for its spin), Clock it last struck something hard
	[Buffer( Balls )] public Vector4[] BallIs;    // where it rolls (Free on the table, Riding up the lane, Leaving it), Clock from which its Grace runs, in which it shoves but puts nobody out (it came onto the table then; a bumper, a slingshot or another ball that knocks it leaves it KickGrace or KnockGrace of it), the flipper that last struck it + 1, Clock of that strike
	[Buffer( Balls )] public Vector4[] BallHas;   // checks in a row that found it where it was, where that was (x, z), Clock of the last check (while Draining: Clock it drained)
	[Buffer( ArcadeTable.Flippers )] public Vector4[] Flip;   // how far it is raised (0..1), Clock it was last fired, 1 = a seat owns it (else the table fires it), Clock it last struck a ball
	[Buffer( ArcadeTable.Flippers )] public Vector4[] FlipIs; // Clock at which the table will fire it (0: not), 1 while its owner's action was held, Clock from which the table looks at it again
	[Buffer( ArcadeTable.Bumpers )] public float[] Popped;    // Clock each bumper last fired
	[Buffer( ArcadeTable.Rails )] public float[] Kicked;      // Clock each slingshot last fired
	[Buffer( ArcadeTable.Targets )] public Vector4[] Pad;     // Clock it was lit (0: dark), the seat that lit it + 1
	[Buffer( Party.Max )] public Vector4[] Hit;   // each seat: Clock a ball put it out (0: not), that ball's slot (-1: the drain), Clock a bumper or flipper last threw it, Clock it last lit a pad
	[Buffer( Party.Max )] public float[] Nudged;  // Clock a slow ball last shoved each seat
	[Buffer( Paces )] public Vector4[] Pace;      // the round every four seconds: balls in play, seats still in, seats put out so far, balls drained so far

	public const int SaidBall = 1, SaidOut = 2, SaidPad = 3, SaidFrenzy = 4, SaidDrain = 5, SaidTilt = 6;

	public static Vector2 FlipperPivot( int k ) => new Vector2( ArcadeTable.FlipperX[k], ArcadeTable.FlipperZ[k] );
	/// <summary>The angle flipper k points at when raised by `up` (0 at rest, 1 fired).</summary>
	public static float FlipperAngle( int k, float up ) => ArcadeTable.FlipperRest[k] + ArcadeTable.FlipperSwing[k] * up;
	public static Vector2 FlipperTip( int k, float up ) { float a = FlipperAngle( k, up ); return FlipperPivot( k ) + new Vector2( sin( a ), cos( a ) ) * ArcadeTable.FlipperLong[k]; }
	/// <summary>Seat k's own place at the start: spread over the upper table, clear of the bumpers.</summary>
	public static Vector2 SpawnAt( int k )
	{
		float x = ArcadeTable.Middle + (k % 4 - 1.5f) * 4.4f;
		return new Vector2( x, k < 4 ? 2.2f : -1.6f );
	}
	/// <summary>How far a flipper is raised this long after it was fired.</summary>
	public static float Raised( float since ) => since < 0f ? 0f : since < FlipSeconds ? since / FlipSeconds : since < FlipSeconds + FlipHold ? 1f : max( 1f - (since - FlipSeconds - FlipHold) / FlipFall, 0f );
	/// <summary>How fast it is rising then (a second, negative while it falls back).</summary>
	public static float Swung( float since ) => since < 0f ? 0f : since < FlipSeconds ? 1f / FlipSeconds : since < FlipSeconds + FlipHold ? 0f : since < FlipSeconds + FlipHold + FlipFall ? -1f / FlipFall : 0f;
	/// <summary>The way flipper k's face moves as it fires, at its middle of the swing.</summary>
	public static Vector2 FlipperThrow( int k ) { float a = FlipperAngle( k, 0.5f ); return new Vector2( cos( a ), -sin( a ) ) * sign( ArcadeTable.FlipperSwing[k] ); }
	/// <summary>Whether a spot lies in the ground flipper k sweeps over when it fires, `margin` metres about it.</summary>
	public static bool Swept( int k, Vector2 at, float margin )
	{
		var off = at - FlipperPivot( k );
		float far = length( off ), swing = ArcadeTable.FlipperSwing[k];
		if ( far > ArcadeTable.FlipperLong[k] + margin ) return false;
		if ( far < margin ) return true;
		float turned = atan( off.x, off.y ) - ArcadeTable.FlipperRest[k];
		turned -= 6.2832f * floor( (turned + 3.1416f) / 6.2832f );
		float lee = margin / far;
		return turned * sign( swing ) > -lee && turned * sign( swing ) < abs( swing ) + lee;
	}
	/// <summary>The z at which a ball riding up the lane meets the corner rail and is turned onto the table.</summary>
	public static float LaneTurn()
	{
		int c = LaneCorner;
		float rise = (ArcadeTable.RailZ1[c] - ArcadeTable.RailZ0[c]) / (ArcadeTable.RailX1[c] - ArcadeTable.RailX0[c]);
		return ArcadeTable.RailZ0[c] + (ArcadeTable.PlungerX - ArcadeTable.RailX0[c]) * rise + ArcadeTable.Ball * sqrt( 1f + rise * rise );
	}
	static Vector2 Nearest( Vector2 p, Vector2 a, Vector2 b )
	{
		var along = b - a;
		return a + along * clamp( dot( p - a, along ) / max( dot( along, along ), 1e-4f ), 0f, 1f );
	}

	public bool Frenzied { get { var party = Scene.First<Party>(); return party.IsValid() && FrenzyUntil > party.Clock; } }
	/// <summary>A ball that is out on the table, where bodies meet it.</summary>
	public bool Loose( int i ) => (int)Ball[i].w == Rolling && BallIs[i].x < 0.5f;

	/// <summary>Where the table lets a body be that wants to be at `to`: off the balls, inside the walls and the lane's wall, off the bumpers and the rails.</summary>
	[Rolled]
	public Vector2 Kept( Vector2 to, int who )
	{
		float reach = Party.Reach;
		var p = to;
		for ( int i = 0; i < Balls; i++ )
		{
			if ( !Loose( i ) ) continue;
			var mid = new Vector2( Ball[i].x, Ball[i].y );
			var off = p - mid;
			float far = length( off ), keep = ArcadeTable.Ball + reach;
			if ( far < keep && far > 1e-4f ) p = mid + off * (keep / far);
		}
		p = new Vector2( clamp( p.x, -ArcadeTable.Half + reach, ArcadeTable.Lane - reach ), clamp( p.y, -ArcadeTable.Half + reach, ArcadeTable.Half + 3f ) );
		for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
		{
			var mid = new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
			var off = p - mid;
			float far = length( off ), keep = ArcadeTable.BumperR[i] + reach;
			if ( far < keep && far > 1e-4f ) p = mid + off * (keep / far);
		}
		for ( int i = 0; i < ArcadeTable.Rails; i++ )
		{
			var a = new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ); var b = new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] );
			var near = Nearest( p, a, b );
			var off = p - near;
			float far = length( off ), keep = reach + 0.25f;
			if ( far < keep && far > 1e-4f ) p = near + off * (keep / far);
		}
		return p;
	}

	[Rolled]
	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; Live = 0; Lit = 0; FrenzyUntil = 0f; Tilt = 0f; Said = Vector4.Zero;
		Pull = Slope; Top = Cruise; Most = 0; Extra = 0; Outs = 0; Drains = 0; Launches = 0; Opened = false; Tilted = false; Dazzled = false; Sent = 0; PadsFrom = 0f; ClankAt = -10f; Rumble = new Vector4( 0f, 1f, 0f, 1f );
		for ( int i = 0; i < Balls; i++ ) { Ball[i] = Vector4.Zero; BallGo[i] = Vector4.Zero; BallIs[i] = Vector4.Zero; BallHas[i] = Vector4.Zero; }
		for ( int k = 0; k < ArcadeTable.Flippers; k++ ) { Flip[k] = new Vector4( 0f, -10f, k < party.Players ? 1f : 0f, -10f ); FlipIs[k] = Vector4.Zero; }
		for ( int i = 0; i < ArcadeTable.Bumpers; i++ ) Popped[i] = -10f;
		for ( int i = 0; i < ArcadeTable.Rails; i++ ) Kicked[i] = -10f;
		for ( int i = 0; i < ArcadeTable.Targets; i++ ) Pad[i] = Vector4.Zero;
		for ( int k = 0; k < Party.Max; k++ ) { Hit[k] = Vector4.Zero; Nudged[k] = -10f; }
		for ( int i = 0; i < Paces; i++ ) Pace[i] = Vector4.Zero;
	}

	void Loosed( int i, Vector2 at, Vector2 go, float now )
	{
		Ball[i] = new Vector4( at.x, at.y, now, Rolling );
		BallGo[i] = new Vector4( go.x, go.y, 0f, -10f );
		BallIs[i] = new Vector4( Free, now - 10f, 0f, -10f );
		BallHas[i] = new Vector4( 0f, at.x, at.y, now );
	}

	void Dulled( int i, float now ) { BallIs[i] = new Vector4( BallIs[i].x, max( BallIs[i].y, now - Grace + KnockGrace ), BallIs[i].z, BallIs[i].w ); }

	[Rolled]
	void Staged( Party party, float now )
	{
		for ( int j = 0; j < min( TestBalls, Balls ); j++ )
		{
			uint h = Random.Hash( (uint)(j * 7 + 1), (uint)(party.Luck + Round) );
			float turn = 6.2832f * Random.Float( h );
			Loosed( j, new Vector2( ArcadeTable.Middle + (j % 4 - 1.5f) * 4.6f + (j / 4) * 2.3f, -11.5f + 6.6f * (j / 4) ), new Vector2( sin( turn ), cos( turn ) ) * 7f, now );
		}
		if ( TestRollX != 0f || TestRollZ != 0f ) Loosed( Balls - 2, new Vector2( TestRollX, TestRollZ ), Vector2.Zero, now );
		int aimed = TestHit - 1;
		if ( aimed < 0 || aimed >= party.Players ) return;
		Loosed( Balls - 1, new Vector2( party.At[aimed].x, party.At[aimed].z - 6f ), new Vector2( 0f, 9f ), now );
	}

	void Clank( Party party, Vector2 at, float hard, float now )
	{
		if ( now - ClankAt < 0.08f ) return;
		ClankAt = now;
		Sfx.At( Sounds.BallClank, new Vector3( at.x, party.Ground + 1f, at.y ), clamp( hard / 14f, 0.2f, 0.9f ), 0.85f + 0.3f * Random.Float( Random.Hash( (uint)party.Frames, 3u ) ) );
	}

	/// <summary>The lane: a waiting ball is shot when its time comes, and one more is set to wait while the table is owed one.</summary>
	[Rolled]
	void Fed( Party party, float now )
	{
		int most = clamp( (int)floor( MostBalls * (0.34f + 0.11f * party.Players) + 0.5f ), 2, Balls - 2 );
		int want = Elapsed < FirstBall ? 0 : 1 + (int)((Elapsed - FirstBall) / max( BallEvery, 0.5f ));
		want = min( want + (int)(max( LastSeconds - party.Left, 0f ) / 4f), most + (party.Left < LastSeconds ? 1 : 0) ) + Extra;
		Most = min( want, Balls );
		int live = 0, slot = -1;
		bool busy = false;
		for ( int i = 0; i < Balls; i++ )
		{
			int state = (int)Ball[i].w;
			if ( state == Waiting && now >= Ball[i].z )
			{
				Ball[i] = new Vector4( ArcadeTable.PlungerX, ArcadeTable.PlungerZ, now, Rolling );
				BallGo[i] = new Vector4( 0f, -ArcadeTable.PlungerSpeed, 0f, -10f );
				BallIs[i] = new Vector4( Riding, 0f, 0f, -10f );
				Launches++;
				state = Rolling;
				Sfx.At( Sounds.PlungerLaunch, new Vector3( ArcadeTable.PlungerX, party.Ground + 1f, ArcadeTable.PlungerZ ), 0.85f, 0.94f + 0.03f * i );
			}
			if ( state == Rolling || state == Waiting ) live++;
			if ( state == 0 && slot < 0 ) slot = i;
			if ( state == Waiting || (state == Rolling && BallIs[i].x > 0.5f) ) busy = true;
		}
		if ( live >= Most || busy || slot < 0 ) return;
		Ball[slot] = new Vector4( ArcadeTable.PlungerX, ArcadeTable.PlungerZ, now + LaneWait, Waiting );
		BallGo[slot] = Vector4.Zero; BallIs[slot] = new Vector4( Riding, 0f, 0f, -10f ); BallHas[slot] = Vector4.Zero;
		Said = new Vector4( SaidBall, now, -1f, slot );
	}

	/// <summary>A flipper fires: its clack, and whoever stands in its sweep is thrown.</summary>
	[Rolled]
	void Fire( Party party, int k, float now, bool owned )
	{
		Flip[k] = new Vector4( Flip[k].x, now, Flip[k].z, Flip[k].w );
		var mid = (FlipperPivot( k ) + FlipperTip( k, 0.5f )) * 0.5f;
		var way = FlipperThrow( k );
		Sfx.At( Sounds.FlipperClack, new Vector3( mid.x, party.Ground + 0.6f, mid.y ), !owned ? 0.3f : party.Bot[k] == 0 ? 0.95f : 0.6f, 0.92f + 0.03f * k );
		if ( party.Phase != Party.Play ) return;
		for ( int j = 0; j < party.Players; j++ )
		{
			if ( party.State[j] != Party.Alive || Hit[j].x > 0f || !Swept( k, new Vector2( party.At[j].x, party.At[j].z ), Party.Reach ) ) continue;
			party.Shove( j, new Vector3( way.x * FlipThrow, 0f, way.y * FlipThrow ) );
			party.Stun( j, 0.55f );
			Hit[j] = new Vector4( Hit[j].x, Hit[j].y, now, Hit[j].w );
			Sfx.At( Sounds.Hit, new Vector3( party.At[j].x, party.Ground + 1f, party.At[j].z ), 0.8f, 1.1f );
		}
	}

	/// <summary>Who fires which flipper: its owner by the action, the table when a ball lies on one nobody holds.</summary>
	[Rolled]
	void Flipped( Party party, float now, bool playing )
	{
		bool forced = playing && TestFlip > 0f && Elapsed >= TestFlip;
		for ( int k = 0; k < ArcadeTable.Flippers; k++ )
		{
			var its = FlipIs[k];
			bool owned = k < party.Players && party.State[k] == Party.Alive && Hit[k].x <= 0f;
			bool held = owned && party.Wish[k].z > 0.5f, pressed = held && its.y < 0.5f, rested = now - Flip[k].y >= FlipCooldown;
			its.y = held ? 1f : 0f;
			Flip[k] = new Vector4( Flip[k].x, Flip[k].y, owned || (!playing && k < party.Players) ? 1f : 0f, Flip[k].w );
			bool fire = false;
			if ( forced ) fire = now - Flip[k].y >= 1.2f;
			else if ( !playing ) its.x = 0f;
			else if ( owned ) { fire = pressed && rested; its.x = 0f; }
			else if ( its.x > 0f ) { fire = now >= its.x && rested; if ( now >= its.x ) its.x = 0f; }
			else if ( rested && now >= its.z )
			{
				var pivot = FlipperPivot( k ); var tip = FlipperTip( k, 0f ); var way = FlipperThrow( k );
				bool lies = false;
				for ( int i = 0; i < Balls; i++ )
				{
					if ( !Loose( i ) || BallGo[i].y < -2f ) continue;
					var p = new Vector2( Ball[i].x, Ball[i].y );
					var near = Nearest( p, pivot, tip );
					if ( length( p - near ) < ArcadeTable.Ball + FlipThick + 0.45f && length( near - pivot ) > 0.3f * ArcadeTable.FlipperLong[k] && dot( p - near, way ) > 0f ) lies = true;
				}
				if ( lies )
				{
					uint h = Random.Hash( (uint)(party.Frames + k * 13), (uint)(party.Luck + Round) );
					if ( Random.Float( h ) < 0.14f ) its.z = now + 0.9f;
					else its.x = now + 0.02f + 0.16f * Random.Float( h + 1u );
				}
			}
			FlipIs[k] = its;
			if ( fire ) Fire( party, k, now, owned );
		}
	}

	/// <summary>One ball, one step of time: the pull down the table, then everything it can strike.</summary>
	[Rolled]
	void Roll( Party party, int i, float h, float now )
	{
		var b = Ball[i]; var g = BallGo[i]; var its = BallIs[i];
		int state = (int)b.w;
		if ( state != Rolling && state != Draining ) return;
		var p = new Vector2( b.x, b.y ); var v = new Vector2( g.x, g.y );
		float struck = g.w, r = ArcadeTable.Ball, hard = 0f;
		if ( state == Draining )
		{
			v = new Vector2( (ArcadeTable.DrainX - p.x) * 3f, clamp( v.y, 2f, 7f ) );
			p = new Vector2( p.x + v.x * h, min( p.y + v.y * h, ArcadeTable.DrainZ + DrainDeep ) );
		}
		else if ( its.x > 1.5f )
		{
			v.y += Pull * h; p += v * h;
			if ( p.x <= ArcadeTable.Lane - r ) its = new Vector4( Free, now, its.z, its.w );
		}
		else if ( its.x > 0.5f )
		{
			float turn = LaneTurn();
			v = new Vector2( 0f, -ArcadeTable.PlungerSpeed ); p = new Vector2( ArcadeTable.PlungerX, p.y + v.y * h );
			if ( p.y <= turn )
			{
				uint roll = Random.Hash( (uint)(party.Frames + i * 17), (uint)(party.Luck + Round) );
				float down = 0.06f + 0.55f * Random.Float( roll );
				p.y = turn; v = new Vector2( -cos( down ), sin( down ) ) * (EntrySpeed + 3f * Random.Float( roll + 1u ));
				its.x = Leaving; struck = now; hard = 12f;
			}
		}
		else
		{
			v.y += Pull * h;
			float speed = length( v );
			v *= exp( -Drag * h );
			if ( speed > Top ) v *= 1f - (1f - Top / speed) * (1f - exp( -2.5f * h ));
			speed = length( v );
			if ( speed > Fastest ) v *= Fastest / speed;
			p += v * h;
			float left = -ArcadeTable.Half + r, right = ArcadeTable.Lane - r, top = -ArcadeTable.Half + r;
			if ( p.x < left ) { p.x = left; if ( v.x < 0f ) { hard = max( hard, -v.x ); v.x *= -Bounce; } }
			if ( p.x > right ) { p.x = right; if ( v.x > 0f ) { hard = max( hard, v.x ); v.x *= -Bounce; } }
			if ( p.y < top ) { p.y = top; if ( v.y < 0f ) { hard = max( hard, -v.y ); v.y *= -Bounce; } }
			for ( int j = 0; j < ArcadeTable.Rails; j++ )
			{
				if ( j == LaneRail ) continue;
				var near = Nearest( p, new Vector2( ArcadeTable.RailX0[j], ArcadeTable.RailZ0[j] ), new Vector2( ArcadeTable.RailX1[j], ArcadeTable.RailZ1[j] ) );
				var off = p - near;
				float far = length( off ), keep = r + RailThick;
				if ( far >= keep || far < 1e-4f ) continue;
				var n = off / far;
				float into = -dot( v, n );
				p = near + n * keep;
				if ( into > 0f ) { v += n * ((1f + Bounce) * into); hard = max( hard, into ); }
				if ( Tilted || ArcadeTable.RailKicks[j] < 0.5f || now - Kicked[j] < 0.25f || (into < 0.6f && length( v ) > 2f) ) continue;
				v += n * SlingKick; hard = max( hard, 6f ); its.y = max( its.y, now - Grace + KickGrace );
				Kicked[j] = now;
				Sfx.At( Sounds.BumperPop, new Vector3( near.x, party.Ground + 1f, near.y ), 0.6f, 1.25f + 0.05f * j );
			}
			for ( int j = 0; j < ArcadeTable.Bumpers; j++ )
			{
				var mid = new Vector2( ArcadeTable.BumperX[j], ArcadeTable.BumperZ[j] );
				var off = p - mid;
				float far = length( off ), keep = r + ArcadeTable.BumperR[j];
				if ( far >= keep || far < 1e-4f ) continue;
				var n = off / far;
				float into = -dot( v, n );
				p = mid + n * keep;
				if ( into > 0f ) v += n * ((1f + Bounce * 0.8f) * into);
				if ( Tilted || now - Popped[j] < 0.12f ) continue;
				bool frenzy = FrenzyUntil > now;
				v += n * (frenzy ? FrenzyKick : BumperKick); hard = max( hard, 5f ); its.y = max( its.y, now - Grace + KickGrace );
				Popped[j] = now;
				Sfx.At( Sounds.BumperPop, new Vector3( mid.x, party.Ground + 1f, mid.y ), frenzy ? 0.95f : 0.8f, 0.9f + 0.05f * j + (frenzy ? 0.15f : 0f) );
				party.Jolt( frenzy ? 0.14f : 0.07f );
			}
			for ( int k = 0; k < ArcadeTable.Flippers; k++ )
			{
				float since = now - Flip[k].y, a = FlipperAngle( k, Tilted ? Flip[k].x : Raised( since ) ), rate = Tilted ? 0f : Swung( since );
				var pivot = FlipperPivot( k );
				var near = Nearest( p, pivot, pivot + new Vector2( sin( a ), cos( a ) ) * ArcadeTable.FlipperLong[k] );
				var off = p - near;
				float far = length( off ), keep = r + FlipThick;
				if ( far >= keep || far < 1e-4f ) continue;
				var n = off / far;
				var face = new Vector2( cos( a ), -sin( a ) ) * (ArcadeTable.FlipperSwing[k] * rate * length( near - pivot ) * FlipPower);
				float into = -dot( v - face, n );
				p = near + n * keep;
				if ( into <= 0f ) continue;
				v += n * ((1f + (rate > 0f ? 0.4f : 0.3f)) * into);
				if ( rate <= 0f ) { hard = max( hard, into * 0.6f ); continue; }
				hard = max( hard, 8f );
				its = new Vector4( its.x, its.y, k + 1, now );
				Flip[k] = new Vector4( Flip[k].x, Flip[k].y, Flip[k].z, now );
			}
			speed = length( v );
			if ( speed > Fastest ) v *= Fastest / speed;
			if ( p.y > ArcadeTable.DrainZ )
			{
				state = Draining; Drains++;
				BallHas[i] = new Vector4( 0f, p.x, p.y, now );
				Said = new Vector4( SaidDrain, now, -1f, i );
				Sfx.At( Sounds.BallDrain, new Vector3( p.x, party.Ground + 0.5f, p.y ), 0.75f, 0.92f + 0.04f * i );
			}
		}
		if ( hard > 3.5f ) { struck = now; Clank( party, p, hard, now ); }
		Ball[i] = new Vector4( p.x, p.y, b.z, state );
		BallGo[i] = new Vector4( v.x, v.y, g.z + length( v ) * h, struck );
		BallIs[i] = its;
	}

	/// <summary>Balls against balls.</summary>
	[Rolled]
	void Knock( Party party, float now )
	{
		for ( int i = 0; i < Balls; i++ )
			for ( int j = i + 1; j < Balls; j++ )
			{
				if ( !Loose( i ) || !Loose( j ) ) continue;
				var a = new Vector2( Ball[i].x, Ball[i].y ); var b = new Vector2( Ball[j].x, Ball[j].y );
				var off = b - a;
				float far = length( off ), keep = ArcadeTable.Ball * 2f;
				if ( far >= keep ) continue;
				var n = far > 1e-4f ? off / far : new Vector2( 1f, 0f );
				float lap = (keep - far) * 0.5f;
				a -= n * lap; b += n * lap;
				var va = new Vector2( BallGo[i].x, BallGo[i].y ); var vb = new Vector2( BallGo[j].x, BallGo[j].y );
				float closing = dot( va - vb, n ), wa = BallGo[i].w, wb = BallGo[j].w;
				if ( closing > 0f )
				{
					float kick = (1f + Knocks) * closing * 0.5f;
					va -= n * kick; vb += n * kick;
					if ( closing > 2f ) { wa = now; wb = now; Dulled( i, now ); Dulled( j, now ); Clank( party, (a + b) * 0.5f, closing + 4f, now ); }
				}
				Ball[i] = new Vector4( a.x, a.y, Ball[i].z, Ball[i].w ); Ball[j] = new Vector4( b.x, b.y, Ball[j].z, Ball[j].w );
				BallGo[i] = new Vector4( va.x, va.y, BallGo[i].z, wa ); BallGo[j] = new Vector4( vb.x, vb.y, BallGo[j].z, wb );
			}
	}

	/// <summary>A drained ball leaves; one that has come to rest or is going nowhere is sent on its way.</summary>
	[Rolled]
	void Tidied( Party party, float now, float dt, bool ending )
	{
		int live = 0;
		for ( int i = 0; i < Balls; i++ )
		{
			int state = (int)Ball[i].w;
			var has = BallHas[i];
			if ( state == Draining && !ending && now - has.w > DrainSeconds ) { Ball[i] = Vector4.Zero; BallGo[i] = Vector4.Zero; BallIs[i] = Vector4.Zero; BallHas[i] = Vector4.Zero; continue; }
			if ( state == Rolling || state == Waiting ) live++;
			if ( !Loose( i ) ) continue;
			var p = new Vector2( Ball[i].x, Ball[i].y ); var v = new Vector2( BallGo[i].x, BallGo[i].y );
			if ( now - has.w > 1f ) has = length( p - new Vector2( has.y, has.z ) ) < 1f ? new Vector4( has.x + 1f, has.y, has.z, now ) : new Vector4( 0f, p.x, p.y, now );
			if ( has.x > 1.5f )
			{
				uint h = Random.Hash( (uint)(party.Frames + i * 29), (uint)(party.Luck + Round) );
				var way = new Vector2( ArcadeTable.Middle, ending ? 30f : -3f ) - p;
				float turn = atan( way.x, way.y ) + (Random.Float( h ) - 0.5f) * 1.6f;
				v = new Vector2( sin( turn ), cos( turn ) ) * 8f;
				BallGo[i] = new Vector4( v.x, v.y, BallGo[i].z, now );
				has = new Vector4( 0f, p.x, p.y, now );
				Clank( party, p, 6f, now );
			}
			BallHas[i] = has;
		}
		Live = live;
	}

	void Lost( Party party, int k, int slot, Vector3 push, float now )
	{
		party.Blow( k, push );
		Hit[k] = new Vector4( now, slot, Hit[k].z, Hit[k].w );
		Said = new Vector4( SaidOut, now, k, slot );
		Outs++;
	}

	/// <summary>Balls against bodies: a fast one puts a seat out, a slow one shoves it; and the drain takes who walks into it.</summary>
	[Rolled]
	void Met( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Hit[k].x > 0f ) continue;
			var at = new Vector2( party.At[k].x, party.At[k].z ); var go = new Vector2( party.Go[k].x, party.Go[k].z );
			var where = new Vector3( at.x, party.Ground + 1f, at.y );
			if ( at.y > ArcadeTable.DrainZ )
			{
				Lost( party, k, -1, new Vector3( 0f, 4f, 5f ), now );
				Sfx.At( Sounds.BallDrain, where, 0.8f, 0.78f );
				continue;
			}
			for ( int i = 0; i < Balls; i++ )
			{
				if ( !Loose( i ) || Hit[k].x > 0f ) continue;
				var p = new Vector2( Ball[i].x, Ball[i].y ); var v = new Vector2( BallGo[i].x, BallGo[i].y );
				var off = at - p;
				float far = length( off );
				if ( far >= ArcadeTable.Ball + Party.Reach + Touch ) continue;
				float speed = length( v );
				var n = far > 1e-3f ? off / far : speed > 0.1f ? v / speed : new Vector2( 0f, 1f );
				float closing = dot( v, n ) - 0.5f * min( dot( go, n ), 0f );
				bool settled = now - BallIs[i].y > Grace;
				if ( settled && (closing > KillSpeed || (far < 0.6f && speed > 3f)) )
				{
					Lost( party, k, i, new Vector3( v.x * 0.5f + n.x * 2f, 7.5f + 0.25f * speed, v.y * 0.5f + n.y * 2f ), now );
					int by = (int)BallIs[i].z - 1;
					if ( by >= 0 && by != k && now - BallIs[i].w < CreditSeconds && Flip[by].z > 0.5f ) party.Give( by, 1 );
					BallGo[i] = new Vector4( v.x * Keeps, v.y * Keeps, BallGo[i].z, BallGo[i].w );
					Sfx.At( Sounds.Squash, where, 1f, 0.95f + 0.03f * k );
					continue;
				}
				if ( now - Nudged[k] < 0.25f ) continue;
				Nudged[k] = now;
				float push = 3f + clamp( closing, 0f, 8f );
				party.Shove( k, new Vector3( n.x * push, 0f, n.y * push ) );
				if ( closing > 4f ) { party.Stun( k, 0.25f ); Sfx.At( Sounds.Hit, where, 0.7f, 0.9f ); }
				float lost = max( dot( v, n ), 0f ) * (settled ? 0.3f : 1f);
				BallGo[i] = new Vector4( v.x - n.x * lost, v.y - n.y * lost, BallGo[i].z, BallGo[i].w );
			}
		}
	}

	/// <summary>Bumpers and slingshots against the bodies that push into them.</summary>
	[Rolled]
	void Bumped( Party party, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Hit[k].x > 0f || now - Hit[k].z < 0.4f ) continue;
			var at = new Vector2( party.At[k].x, party.At[k].z ); var wish = new Vector2( party.Wish[k].x, party.Wish[k].y );
			bool flung = party.Stunned[k] > 0f || party.Dash[k] > 0f;
			var away = Vector2.Zero;
			var from = Vector2.Zero;
			for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
			{
				var mid = new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
				var off = at - mid;
				float far = length( off );
				if ( far > ArcadeTable.BumperR[i] + Party.Reach + 0.1f || far < 1e-3f || dot( away, away ) > 0f ) continue;
				if ( !flung && dot( wish, off ) > -0.25f * far ) continue;
				away = off / far; from = mid;
				Popped[i] = now;
			}
			for ( int i = 0; i < ArcadeTable.Rails; i++ )
			{
				if ( ArcadeTable.RailKicks[i] < 0.5f || dot( away, away ) > 0f ) continue;
				var near = Nearest( at, new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ), new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] ) );
				var off = at - near;
				float far = length( off );
				if ( far > Party.Reach + 0.35f || far < 1e-3f ) continue;
				if ( !flung && dot( wish, off ) > -0.25f * far ) continue;
				away = off / far; from = near;
				Kicked[i] = now;
			}
			if ( dot( away, away ) <= 0f ) continue;
			party.Shove( k, new Vector3( away.x * BodyPop, 0f, away.y * BodyPop ) );
			party.Stun( k, 0.28f );
			Hit[k] = new Vector4( Hit[k].x, Hit[k].y, now, Hit[k].w );
			Sfx.At( Sounds.BumperPop, new Vector3( from.x, party.Ground + 1f, from.y ), party.Bot[k] == 0 ? 0.85f : 0.55f, 1.05f + 0.03f * k );
		}
	}

	void Frenzy( Party party, int who, float now )
	{
		FrenzyUntil = now + FrenzySeconds; Extra = 1;
		Said = new Vector4( SaidFrenzy, now, who, 0f );
		party.Give( who, 2 );
		party.Jolt( 0.45f );
		Sfx.Flat( Sounds.Jackpot, 0.9f, 1f );
	}

	/// <summary>The rollover pads: a body lights a dark one, a ball darkens a lit one, all of them lit is the frenzy.</summary>
	[Rolled]
	void Padded( Party party, float now )
	{
		int all = (1 << ArcadeTable.Targets) - 1;
		bool frenzy = FrenzyUntil > now;
		if ( !frenzy && Extra != 0 )
		{
			Extra = 0; Lit = 0; PadsFrom = now + PadRest;
			for ( int i = 0; i < ArcadeTable.Targets; i++ ) Pad[i] = Vector4.Zero;
		}
		if ( frenzy ) return;
		for ( int i = 0; i < ArcadeTable.Targets; i++ )
		{
			var mid = new Vector2( ArcadeTable.TargetX[i], ArcadeTable.TargetZ[i] );
			float ball = 1e9f;
			for ( int j = 0; j < Balls; j++ ) if ( Loose( j ) ) ball = min( ball, length( new Vector2( Ball[j].x, Ball[j].y ) - mid ) );
			if ( (Lit >> i & 1) != 0 )
			{
				if ( ball > ArcadeTable.Ball * 0.85f ) continue;
				Lit &= ~(1 << i); Pad[i] = Vector4.Zero;
				Sfx.At( Sounds.TargetDrop, new Vector3( mid.x, party.Ground + 0.3f, mid.y ), 0.55f, 0.95f + 0.04f * i );
				continue;
			}
			if ( ball < ArcadeTable.Ball + 0.5f || now < PadsFrom || Launches == 0 ) continue;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( (Lit >> i & 1) != 0 || party.State[k] != Party.Alive || Hit[k].x > 0f || length( new Vector2( party.At[k].x, party.At[k].z ) - mid ) > PadReach ) continue;
				Lit |= 1 << i;
				int count = 0;
				for ( int j = 0; j < ArcadeTable.Targets; j++ ) count += Lit >> j & 1;
				Pad[i] = new Vector4( now, k + 1, 0f, 0f );
				Hit[k] = new Vector4( Hit[k].x, Hit[k].y, Hit[k].z, now );
				Said = new Vector4( SaidPad, now, k, count );
				Sfx.At( Sounds.ScoreChime, new Vector3( mid.x, party.Ground + 0.5f, mid.y ), party.Bot[k] == 0 ? 0.9f : 0.6f, 0.78f + 0.09f * count );
				if ( Lit == all ) Frenzy( party, k, now );
			}
		}
	}

	/// <summary>The table tips: whoever still stands slides down it with the balls.</summary>
	[Rolled]
	void Tipped( Party party, float dt )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			party.Stun( k, 0.2f );
			party.Shove( k, new Vector3( 0f, 0f, 34f * Tilt * dt ) );
		}
	}

	[Rolled]
	void Heard( Party party, float dt )
	{
		var ear = new Vector2( ArcadeTable.Middle, 4f );
		bool found = false;
		for ( int k = 0; k < party.Players; k++ )
			if ( party.Bot[k] == 0 && !found ) { found = true; ear = new Vector2( party.At[k].x, party.At[k].z ); }
		float first = 0f, second = 0f, fast = 0f, slow = 0f;
		for ( int i = 0; i < Balls; i++ )
		{
			int state = (int)Ball[i].w;
			if ( state != Rolling && state != Draining ) continue;
			float speed = length( new Vector2( BallGo[i].x, BallGo[i].y ) ), far = length( new Vector2( Ball[i].x, Ball[i].y ) - ear );
			float loud = clamp( speed / Cruise, 0f, 1.5f ) / (1f + far * far / 150f);
			if ( loud > first ) { second = first; slow = fast; first = loud; fast = speed; }
			else if ( loud > second ) { second = loud; slow = speed; }
		}
		float ease = 1f - exp( -9f * dt ), gain = Profile.Gain( Profile.Effects );
		Rumble = new Vector4( mix( Rumble.x, min( first * 0.55f, 0.6f ), ease ), mix( Rumble.y, 0.7f + 0.5f * min( fast / Cruise, 2f ), ease ), mix( Rumble.z, min( second * 0.45f, 0.45f ), ease ), mix( Rumble.w, 0.6f + 0.45f * min( slow / Cruise, 2f ), ease ) );
		Vol.Loop2D( RollVoice, Sounds.BallRoll, max( Rumble.x * gain, 0.002f ), Rumble.y );
		Vol.Loop2D( RumbleVoice, Sounds.BallRoll, max( Rumble.z * gain, 0.002f ), Rumble.w );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Arcade;
		bool coming = party.Floor == Party.Arcade - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set || (here && Opened && party.Phase == Party.Intro) ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play, ending = party.Phase == Party.Break || party.Phase == Party.Fall;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		float tipped = clamp( party.Fallen / TiltSeconds, 0f, 1f );
		Tilt = ending ? tipped * tipped * (3f - 2f * tipped) : 0f;
		float warm = playing ? mix( Calm, 1f, clamp( Elapsed / max( WarmSeconds, 0.1f ), 0f, 1f ) ) : 1f;
		Top = Cruise * warm;
		Pull = Slope * warm * (1f + (playing ? 0.4f * clamp( (LastSeconds - party.Left) / 3f, 0f, 1f ) : 0f)) * (1f + 2f * Tilt);
		if ( ending && !Tilted )
		{
			Tilted = true;
			Said = new Vector4( SaidTilt, now, -1f, 0f );
			Sfx.Flat( Sounds.TiltBuzzer, 0.35f, 1f );
		}
		if ( playing && !Opened ) { Opened = true; Staged( party, now ); }
		if ( playing && TestSend > 0f && ((Sent == 0 && Elapsed >= TestSend) || (Sent == 1 && TestSendAgain > 0f && Elapsed >= TestSendAgain)) ) { Loosed( Balls - 3 - Sent, new Vector2( TestSendX, TestSendZ ), new Vector2( 0f, 9f ), now ); Sent++; }
		if ( playing && !Dazzled && TestFrenzy > 0f && Elapsed >= TestFrenzy )
		{
			Dazzled = true; Lit = (1 << ArcadeTable.Targets) - 1;
			for ( int i = 0; i < ArcadeTable.Targets; i++ ) Pad[i] = new Vector4( now, 1f, 0f, 0f );
			Frenzy( party, 0, now );
		}
		if ( playing ) Fed( party, now );
		Flipped( party, now, playing );

		float fastest = 0f;
		bool swinging = false;
		for ( int i = 0; i < Balls; i++ ) if ( (int)Ball[i].w == Rolling ) fastest = max( fastest, length( new Vector2( BallGo[i].x, BallGo[i].y ) ) );
		for ( int k = 0; k < ArcadeTable.Flippers; k++ ) if ( now - Flip[k].y < FlipSeconds + FlipHold + FlipFall + 0.05f ) swinging = true;
		int steps = clamp( (int)ceil( (fastest + Pull * dt) * dt / (0.4f * ArcadeTable.Ball) ), swinging ? 2 : 1, 5 );
		float h = dt / steps;
		for ( int s = 0; s < steps; s++ )
		{
			float at = now - dt + h * (s + 1);
			for ( int i = 0; i < Balls; i++ ) Roll( party, i, h, at );
			Knock( party, at );
		}
		for ( int k = 0; k < ArcadeTable.Flippers; k++ ) Flip[k] = new Vector4( Tilted ? max( Flip[k].x - dt / FlipFall, 0f ) : Raised( now - Flip[k].y ), Flip[k].y, Flip[k].z, Flip[k].w );
		Tidied( party, now, dt, ending );
		if ( playing ) { Met( party, now ); Bumped( party, now ); Padded( party, now ); }
		if ( playing )
		{
			int still = 0;
			for ( int k = 0; k < party.Players; k++ ) if ( party.State[k] == Party.Alive && Hit[k].x <= 0f ) still++;
			Pace[clamp( (int)(Elapsed / 4f), 0, Paces - 1 )] = new Vector4( Live, still, Outs, Drains );
		}
		if ( ending ) Tipped( party, dt );
		Heard( party, dt );
		if ( playing ) party.Bounds( new Vector4( ArcadeTable.Middle, -1f, 10.5f, 0f ), Vector4.Zero );
	}
}
