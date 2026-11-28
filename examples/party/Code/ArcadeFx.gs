using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything that shines on the arcade's table, drawn from the Arcade's ledgers and never changing them. Each frame
/// the balls, the flippers, the bumpers, the pads and the news are copied into this component's own tables (or staged
/// by the Test fields, for pictures), and what changed since the last frame becomes an event. The balls are ray-traced
/// chrome: they mirror the frame around them and a studio of lamps where the frame ends, roll, press a shadow into
/// the table, and say what they will do: a slow ball wears a cream ring, a ball fast enough to put a body out is
/// rimmed red, drags a red wake and lays red chevrons over the ground it is about to cross. The lane's lamps count a
/// launch down, the drain warns whoever stands at its mouth, a flipper's sweep flashes in its owner's colour. Around
/// that the table plays: bumpers and slingshots flash and light what is near, the lamp windows chase, score numbers
/// pop over every hit, and the backbox's dot-matrix display tells the round. PARTICLES and PARTY LIGHTS in the effects
/// panel (F1) switch the show; the balls and their marks always draw.
/// </summary>
[Title( "Arcade effects" ), Category( "Party" ), Icon( "blur_circular" ), Order( 97 )]
public sealed class ArcadeFx : GpuComponent
{
	public const int Events = 16, Glows = 6, Tail = 8, Sparks = 12, Dots = 128, Rows = 32;
	public const int Bump = 1, Sling = 2, PadLit = 3, Strike = 4, Put = 5, Toss = 6, Flick = 7, Jackpot = 8;
	public const int WordBall = 0, WordJackpot = 4, WordTilt = 11, WordDrain = 15;
	public const float Tau = 6.2831853f, R = ArcadeTable.Ball, Ahead = 0.7f, Every = 0.035f, NewsSeconds = 2.4f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Pink = new Vector3( 0.91f, 0.25f, 0.76f );
	static readonly Vector3 Teal = new Vector3( 0.2f, 0.9f, 0.86f );
	static readonly Vector3 Red = new Vector3( 1f, 0.07f, 0.04f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Amber = new Vector3( 1f, 0.42f, 0.04f );
	static readonly int[] Font =
	{
		0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
		0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
		0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111,
		0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110,
		0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
		0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
		0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
		0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
		0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
		0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
		0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001,
		0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110,
		0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110,
		0b11100, 0b10010, 0b10001, 0b10001, 0b10001, 0b10010, 0b11100,
		0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
		0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b01100,
		0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001,
		0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111,
		0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001,
		0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110,
		0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000,
		0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001,
		0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100,
	};
	static readonly int[] Words = { 11, 10, 17, 17, 15, 10, 12, 16, 20, 19, 22, 22, 14, 17, 22, 13, 21, 10, 14, 18 };
	static readonly int[] Tens = { 1, 10, 100, 1000, 10000, 100000, 1000000, 10000000 };

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: this many balls are staged without the rules, slow and fast ones bouncing about the table; the fifth waits in the lane and is shot, the eighth drains.</summary>
	[Property] public int TestBalls { get; set; }
	/// <summary>For pictures: every this many seconds one more thing happens, in turn: a bumper, a slingshot, a pad, a flipper, a hard knock, a body put out or thrown (0: never).</summary>
	[Property] public float TestPop { get; set; }
	/// <summary>For pictures: the table is in a frenzy.</summary>
	[Property] public bool TestFrenzy { get; set; }
	/// <summary>For pictures: the display plays this news over and over (Arcade.SaidBall .. SaidTilt, 7: each in turn; 0: as the Arcade says).</summary>
	[Property] public int TestSaid { get; set; }
	/// <summary>For pictures: the Clock at which seat 1 is put out where it stands by ball 1 (0: never).</summary>
	[Property] public float TestOut { get; set; }
	/// <summary>For pictures: the Clock at which the table tilts and the storey ends (0: as the match says).</summary>
	[Property] public float TestTilt { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Dt;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool LampsOn;
	[Local] public bool Wild;
	[Local] public float Frenzy;
	[Local] public float FrenzyAt;
	[Local] public float Attract;
	[Local] public float Tilt;
	[Local] public float Dead;
	[Local] public float EndAt;
	[Local] public float Lamped;
	[Local] public float Pull;
	[Local] public float DrainNear;
	[Local] public float LanePhase;
	[Local] public float LaneHot;
	[Local] public float ShotAt;
	[Local] public float PathAt;
	[Local] public float Score;
	[Local] public float ScoreTo;
	[Local] public float SaidSeen;
	[Local] public int BallsLive;
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public int GlowCount;
	[Local] public Vector4 News;                          // the display's news: what, Clock, seat, number
	[Local, Size( Arcade.Balls )] public Vector4[] Ball;         // x, z, its state (0: none), its speed
	[Local, Size( Arcade.Balls )] public Vector4[] Go;           // velocity x, z, Clock it is launched, Clock its state began
	[Local, Size( Arcade.Balls )] public Vector4[] Spin;         // how it has turned, a quaternion
	[Local, Size( Arcade.Balls )] public Vector4[] Mark;         // how lethal it shows (0..1), Clock it flashed white, 1 while it rides the lane
	[Local, Size( Arcade.Balls )] public float[] StruckSeen;
	[Local, Size( Arcade.Balls * Tail )] public Vector4[] Path;  // where each ball was, newest first: x, z
	[Local, Size( ArcadeTable.Bumpers )] public float[] Pop;
	[Local, Size( ArcadeTable.Bumpers )] public float[] PopSeen;
	[Local, Size( ArcadeTable.Rails )] public float[] Kick;
	[Local, Size( ArcadeTable.Rails )] public float[] KickSeen;
	[Local, Size( ArcadeTable.Targets )] public Vector4[] Pads;  // Clock it was lit (0: dark), the seat that lit it + 1
	[Local, Size( ArcadeTable.Targets )] public float[] PadSeen;
	[Local, Size( ArcadeTable.Flippers )] public Vector4[] Flips; // raised 0..1, Clock it fired, 1 = a seat's, Clock it struck a ball
	[Local, Size( ArcadeTable.Flippers )] public float[] FlipSeen;
	[Local, Size( ArcadeTable.Flippers )] public float[] FlipDemo;
	[Local, Size( Party.Max )] public Vector4[] HitSeen;
	[Local, Size( Events )] public Vector4[] Ev;          // an event: x, z, the Clock, its kind
	[Local, Size( Events )] public Vector4[] EvIs;        // its score, the seat it is about (-1: none), how hard
	[Local, Size( Glows )] public Vector4[] Glow;         // a flash's light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;

	protected override bool ShouldDraw() => Live;

	static float Band( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Swell( float x ) { float back = clamp( x, 0f, 1f ) - 1f; return 1f + 3.2f * back * back * back + 2.2f * back * back; }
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
	static Vector3 Rainbow( float h ) => new Vector3( 0.5f + 0.5f * cos( Tau * h ), 0.5f + 0.5f * cos( Tau * (h + 0.67f) ), 0.5f + 0.5f * cos( Tau * (h + 0.33f) ) );
	static Vector3 Palette( int k ) { int m = k % 3; return m == 0 ? Teal : m == 1 ? Pink : Yellow; }
	static float Most( Vector3 c ) => max( c.x, max( c.y, c.z ) );
	static float Fold( float u, float lo, float hi, out float way )
	{
		float wide = hi - lo, m = u - lo - 2f * wide * floor( (u - lo) / (2f * wide) );
		way = m < wide ? 1f : -1f;
		return lo + (m < wide ? m : 2f * wide - m);
	}
	static Vector4 Twist( Vector4 a, Vector4 b )
	{
		var u = new Vector3( a.x, a.y, a.z ); var v = new Vector3( b.x, b.y, b.z );
		return new Vector4( v * a.w + u * b.w + cross( u, v ), a.w * b.w - dot( u, v ) );
	}
	static Vector3 Unspun( Vector4 q, Vector3 v )
	{
		var u = new Vector3( -q.x, -q.y, -q.z );
		return v + cross( u, cross( u, v ) + v * q.w ) * 2f;
	}
	static float Badge( int kind, Vector2 p )
	{
		if ( kind == 0 ) return max( abs( p.x ) * 0.866f - p.y * 0.5f, p.y ) - 0.5f;
		if ( kind == 1 ) return p.Length - 0.78f;
		if ( kind == 2 ) return (abs( p.x ) + abs( p.y )) * 0.7071f - 0.62f;
		return max( abs( p.x ), abs( p.y ) ) - 0.66f;
	}
	static float Apart( Vector2 p, Vector2 a, Vector2 b )
	{
		var ab = b - a;
		return length( p - a - ab * clamp( dot( p - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ) );
	}
	static Vector2 Closest( Vector3 eye, Vector3 rd, Vector3 a, Vector3 b )
	{
		var ab = b - a; var ao = a - eye;
		float e = dot( ab, ab ), f = dot( ab, rd ), g = dot( ao, rd ), h = dot( ao, ab );
		float span = e - f * f;
		float s = span > 1e-6f ? clamp( (f * g - h) / span, 0f, 1f ) : 0f;
		var on = a + ab * s;
		float t = max( dot( on - eye, rd ), 0f );
		return new Vector2( length( eye + rd * t - on ), t );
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
	static float Cell( int glyph, int x, int y ) => x < 0 || x > 4 || y < 0 || y > 6 ? 0f : (float)((Font[glyph * 7 + y] >> (4 - x)) & 1);
	static float Text( int from, int count, int x, int y, int scale )
	{
		if ( x < 0 || y < 0 ) return 0f;
		int ch = x / (6 * scale);
		return ch >= count ? 0f : Cell( Words[from + ch], (x - ch * 6 * scale) / scale, y / scale );
	}
	static float Digits( int value, int count, int x, int y, int scale )
	{
		if ( x < 0 || y < 0 ) return 0f;
		int ch = x / (6 * scale);
		if ( ch >= count ) return 0f;
		int ten = Tens[count - 1 - ch];
		return value < ten && ten > 1 ? 0f : Cell( value / ten % 10, (x - ch * 6 * scale) / scale, y / scale );
	}
	static float Disc( int x, int y, float cx, float cy, float r ) => length( new Vector2( x - cx, y - cy ) ) <= r ? 1f : 0f;
	bool Crossed( float t ) => Was < t && Now >= t;
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return owner < -0.5f ? Cream : new Vector3( tint.x, tint.y, tint.z ); }

	void Emit( int kind, Vector2 at, float score, float seat, float hard )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, kind );
		EvIs[EvNext] = new Vector4( score, seat, hard, 0f );
		EvNext = (EvNext + 1) % Events; EvAt = Now; ScoreTo += score;
	}

	void Staged( int i, out Vector2 at, out Vector2 go, out int state, out float launched )
	{
		state = Arcade.Rolling; launched = 0f;
		if ( i == 4 )
		{
			float turn = Now - 4f * floor( Now / 4f );
			at = new Vector2( ArcadeTable.PlungerX, turn < 3f ? ArcadeTable.PlungerZ : max( ArcadeTable.PlungerZ - ArcadeTable.PlungerSpeed * (turn - 3f), -9.5f ) );
			go = turn < 3f ? Vector2.Zero : new Vector2( 0f, -ArcadeTable.PlungerSpeed );
			state = turn < 3f ? Arcade.Waiting : Arcade.Rolling; launched = Now - turn + 3f;
			return;
		}
		if ( i == 7 )
		{
			float turn = Now - 2.5f * floor( Now / 2.5f );
			at = new Vector2( ArcadeTable.DrainX + 0.4f, ArcadeTable.DrainZ + 0.3f ); go = new Vector2( 0f, 2f );
			state = turn < 0.6f ? Arcade.Rolling : Arcade.Draining;
			return;
		}
		float speed = i % 3 == 0 ? 3.4f : 8f + 2.5f * i, aim = 0.6f + 1.9f * i, sx, sz;
		var from = new Vector2( -0.9f + 7f * cos( 2.4f * i ), -2f + 6f * sin( 1.7f * i + 1f ) );
		var way = new Vector2( sin( aim ), cos( aim ) ) * speed;
		at = new Vector2( Fold( from.x + way.x * Now, -11.6f, 9.8f, out sx ), Fold( from.y + way.y * Now, -11.6f, 9.6f, out sz ) );
		go = new Vector2( way.x * sx, way.y * sz );
	}

	Vector2 Middle( int rail ) => new Vector2( ArcadeTable.RailX0[rail] + ArcadeTable.RailX1[rail], ArcadeTable.RailZ0[rail] + ArcadeTable.RailZ1[rail] ) * 0.5f;

	void Demo( Party party )
	{
		int beat = (int)floor( Now / TestPop ), last = (int)floor( Was / TestPop );
		if ( beat == last ) return;
		int which = beat % 6, n = beat / 6, seats = max( party.Players, 1 );
		if ( which == 0 ) { int i = n % ArcadeTable.Bumpers; Pop[i] = Now; Emit( Bump, new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] ), 500f, -1f, 1f ); }
		else if ( which == 1 ) { int i = 5 + n % 2; Kick[i] = Now; Emit( Sling, Middle( i ), 1000f, -1f, 1f ); }
		else if ( which == 2 )
		{
			int i = n % ArcadeTable.Targets;
			Pads[i] = new Vector4( Now, n % seats + 1, 0f, 0f );
			Emit( PadLit, new Vector2( ArcadeTable.TargetX[i], ArcadeTable.TargetZ[i] ), 5000f, n % seats, 1f );
		}
		else if ( which == 3 ) { int k = n % ArcadeTable.Flippers; FlipDemo[k] = Now; Emit( Flick, Arcade.FlipperTip( k, 1f ), 250f, k, 1f ); }
		else if ( which == 4 ) { int i = n % max( min( TestBalls, 4 ), 1 ); Emit( Strike, new Vector2( Ball[i].x, Ball[i].y ), 0f, -1f, 12f ); }
		else
		{
			int k = n % seats;
			Emit( n % 2 == 0 ? Put : Toss, new Vector2( party.At[k].x, party.At[k].z ), 0f, k, 1f );
			if ( n % 2 == 0 ) Mark[1] = new Vector4( Mark[1].x, Now, Mark[1].z, 0f );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var arcade = Scene.First<Arcade>();
		bool coming = party.IsValid() && party.Floor == Party.Arcade - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && arcade.IsValid() && arcade.Set && (party.Floor == Party.Arcade || coming);
		if ( !on ) { Live = false; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || arcade.Round != Round;
		if ( entered )
		{
			Live = true; Round = arcade.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; Score = 0f; ScoreTo = 0f;
			Wild = false; Frenzy = 0f; FrenzyAt = -100f; Attract = 1f; Dead = 0f; EndAt = 0f; Lamped = 1f; DrainNear = 0f;
			LanePhase = 0f; LaneHot = 0f; ShotAt = -100f; PathAt = Now; News = Vector4.Zero; SaidSeen = arcade.Said.y;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; }
			for ( int i = 0; i < Arcade.Balls; i++ ) { Ball[i] = Vector4.Zero; Go[i] = Vector4.Zero; Spin[i] = new Vector4( 0f, 0f, 0f, 1f ); Mark[i] = Vector4.Zero; StruckSeen[i] = arcade.BallGo[i].w; }
		}
		Dt = dt; Ground = Party.Level( Party.Arcade ); Pull = arcade.Pull > 0f ? arcade.Pull : Arcade.Slope;
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff); LampsOn = !(fx.IsValid() && fx.LampsOff);

		for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
		{
			float at = arcade.Popped[i];
			if ( entered ) { Pop[i] = -10f; PopSeen[i] = at; }
			else if ( at != PopSeen[i] )
			{
				PopSeen[i] = at;
				if ( at > 0f && Now - at < 0.5f ) { Pop[i] = at; Emit( Bump, new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] ), 500f, -1f, 1f ); }
			}
		}
		for ( int i = 0; i < ArcadeTable.Rails; i++ )
		{
			float at = arcade.Kicked[i];
			if ( entered ) { Kick[i] = -10f; KickSeen[i] = at; }
			else if ( at != KickSeen[i] )
			{
				KickSeen[i] = at;
				if ( at > 0f && Now - at < 0.5f ) { Kick[i] = at; Emit( Sling, Middle( i ), 1000f, -1f, 1f ); }
			}
		}
		for ( int i = 0; i < ArcadeTable.Targets; i++ )
		{
			var pad = arcade.Pad[i];
			if ( entered ) { Pads[i] = pad; PadSeen[i] = pad.x; }
			else if ( pad.x != PadSeen[i] )
			{
				PadSeen[i] = pad.x; Pads[i] = pad;
				if ( pad.x > 0f && Now - pad.x < 0.5f ) Emit( PadLit, new Vector2( ArcadeTable.TargetX[i], ArcadeTable.TargetZ[i] ), 5000f, pad.y - 1f, 1f );
			}
		}
		for ( int k = 0; k < ArcadeTable.Flippers; k++ )
		{
			var flip = arcade.Flip[k];
			if ( entered ) { FlipSeen[k] = flip.w; FlipDemo[k] = -10f; }
			else if ( flip.w != FlipSeen[k] )
			{
				FlipSeen[k] = flip.w;
				if ( flip.w > 0f && Now - flip.w < 0.5f ) Emit( Flick, Arcade.FlipperTip( k, 1f ), 250f, flip.z > 0.5f ? k : -1f, 1f );
			}
			float demo = Now - FlipDemo[k];
			if ( demo >= 0f && demo < 1f ) flip = new Vector4( Arcade.Raised( demo ), FlipDemo[k], k < party.Players ? 1f : 0f, FlipDemo[k] + 0.05f );
			Flips[k] = flip;
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var hit = arcade.Hit[k]; var seen = HitSeen[k];
			HitSeen[k] = hit;
			if ( entered ) continue;
			var stood = new Vector2( party.At[k].x, party.At[k].z );
			if ( hit.x != seen.x && hit.x > 0f && Now - hit.x < 0.5f )
			{
				Emit( Put, stood, 0f, k, 1f );
				int slot = (int)hit.y;
				if ( slot >= 0 && slot < Arcade.Balls ) Mark[slot] = new Vector4( Mark[slot].x, Now, Mark[slot].z, 0f );
			}
			if ( hit.z != seen.z && hit.z > 0f && Now - hit.z < 0.5f ) Emit( Toss, stood, 0f, k, 1f );
		}

		var said = arcade.Said;
		if ( !entered && said.y != SaidSeen )
		{
			News = (int)said.x == Arcade.SaidBall ? new Vector4( said.x, said.y, said.z, arcade.Launches + 1 ) : said;
			if ( (int)said.x == Arcade.SaidFrenzy ) Emit( Jackpot, new Vector2( ArcadeTable.Middle, -2f ), 50000f, said.z, 1f );
		}
		SaidSeen = said.y;
		if ( TestSaid > 0 ) { float turn = floor( Now / 2.5f ); News = new Vector4( TestSaid > Arcade.SaidTilt ? 1 + (int)turn % Arcade.SaidTilt : TestSaid, turn * 2.5f, (int)turn % max( party.Players, 1 ), 1 + (int)turn % 6 ); }
		bool wild = arcade.FrenzyUntil > Now || TestFrenzy || (TestSaid > 0 && (int)News.x == Arcade.SaidFrenzy);
		if ( wild && !Wild ) FrenzyAt = Now;
		Wild = wild;
		Frenzy = mix( Frenzy, wild ? 1f : 0f, 1f - exp( -8f * dt ) );

		if ( TestPop > 0f ) Demo( party );
		if ( TestOut > 0f && Crossed( TestOut ) ) { Emit( Put, new Vector2( party.At[1].x, party.At[1].z ), 0f, 1f, 1f ); Mark[1] = new Vector4( Mark[1].x, Now, Mark[1].z, 0f ); }

		float tilt = arcade.Tilt;
		bool ending = party.Floor == Party.Arcade && (party.Phase == Party.Break || party.Phase == Party.Fall);
		float began = ending ? Now - (party.Phase == Party.Break ? party.Since : Party.BreakSeconds + party.Since) : 0f;
		if ( TestTilt > 0f && Now >= TestTilt ) { tilt = max( tilt, smoothstep( 0f, Arcade.TiltSeconds, Now - TestTilt ) ); ending = true; began = TestTilt; }
		Tilt = tilt;
		EndAt = ending ? (EndAt > 0f ? EndAt : began) : 0f;
		Dead = ending || tilt > 0.01f ? (Dead > 0f ? Dead : Now) : 0f;
		Lamped = Dead > 0f ? 1f - smoothstep( 0.1f, 0.65f, Now - Dead ) : 1f;

		float near = 0f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			near = max( near, 1f - smoothstep( 2.6f, 6f, length( new Vector2( party.At[k].x - ArcadeTable.DrainX, party.At[k].z - ArcadeTable.DrainZ ) ) ) );
		}
		DrainNear = mix( DrainNear, near, 1f - exp( -10f * dt ) );

		bool shift = Now - PathAt >= Every;
		if ( shift ) PathAt = Now;
		int live = 0;
		float waiting = -1f;
		for ( int i = 0; i < Arcade.Balls; i++ )
		{
			var b = arcade.Ball[i]; var g = arcade.BallGo[i];
			var at = new Vector2( b.x, b.y ); var go = new Vector2( g.x, g.y );
			int state = (int)b.w, had = (int)Ball[i].z;
			float launched = b.z, struck = g.w, riding = arcade.BallIs[i].x > 0.5f ? 1f : 0f;
			if ( i < TestBalls ) { Staged( i, out at, out go, out state, out launched ); struck = StruckSeen[i]; riding = i == 4 ? 1f : 0f; }
			if ( state == 0 ) { Ball[i] = Vector4.Zero; Mark[i] = new Vector4( 0f, Mark[i].y, 0f, 0f ); StruckSeen[i] = struck; continue; }
			var was = new Vector2( Ball[i].x, Ball[i].y );
			float moved = length( at - was ), speed = length( go ), since = Go[i].w;
			bool fresh = had == 0 || entered || moved > 5f;
			if ( fresh )
			{
				Spin[i] = new Vector4( 0f, 0f, 0f, 1f ); since = Now;
				for ( int j = 0; j < Tail; j++ ) Path[i * Tail + j] = new Vector4( at.x, at.y, 0f, 0f );
			}
			else
			{
				if ( moved > 1e-4f && state != Arcade.Waiting )
				{
					var way = (at - was) / moved;
					float half = moved / R * 0.5f;
					var turned = Twist( new Vector4( way.y * sin( half ), 0f, -way.x * sin( half ), cos( half ) ), Spin[i] );
					Spin[i] = turned / max( length( turned ), 1e-4f );
				}
				if ( state != had ) since = Now;
				if ( had == Arcade.Waiting && state == Arcade.Rolling ) ShotAt = Now;
				if ( shift )
				{
					for ( int j = Tail - 1; j > 0; j-- ) Path[i * Tail + j] = Path[i * Tail + j - 1];
					Path[i * Tail] = new Vector4( at.x, at.y, 0f, 0f );
				}
			}
			if ( struck != StruckSeen[i] )
			{
				StruckSeen[i] = struck;
				if ( !fresh && struck > 0f && Now - struck < 0.5f ) Emit( Strike, at, 0f, -1f, speed );
			}
			bool deadly = state == Arcade.Rolling && speed > Arcade.KillSpeed;
			Mark[i] = new Vector4( fresh ? (deadly ? 1f : 0f) : mix( Mark[i].x, deadly ? 1f : 0f, 1f - exp( -25f * dt ) ), Mark[i].y, riding, 0f );
			Ball[i] = new Vector4( at.x, at.y, state, speed );
			Go[i] = new Vector4( go.x, go.y, launched, since );
			if ( state != Arcade.Draining ) live++;
			if ( state == Arcade.Waiting ) waiting = max( waiting, launched > Now ? 1f - clamp( (launched - Now) / Arcade.LaneWait, 0f, 1f ) : clamp( (Now - since) / Arcade.LaneWait, 0f, 1f ) );
		}
		BallsLive = live;
		LaneHot = mix( LaneHot, waiting >= 0f ? 1f : 0f, 1f - exp( -(waiting >= 0f ? 14f : 3f) * dt ) );
		LanePhase += (waiting >= 0f ? 4f + 22f * waiting * waiting : 2f) * dt;
		Attract = mix( Attract, party.Phase != Party.Play || live == 0 ? 1f : 0f, 1f - exp( -2.5f * dt ) );
		Score = ScoreTo - Score < 15f ? ScoreTo : ScoreTo - (ScoreTo - Score) * exp( -5f * dt );

		GlowCount = 0;
		if ( Glowing )
		{
			for ( int i = 0; i < ArcadeTable.Bumpers; i++ )
			{
				float age = Now - Pop[i];
				if ( age < 0f || age > 0.35f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( ArcadeTable.BumperX[i], Ground + 1.9f, ArcadeTable.BumperZ[i], 10f );
				GlowTint[GlowCount] = new Vector4( Hot * (4.5f * exp( -9f * age )), 0f );
				GlowCount++;
			}
			for ( int i = 0; i < ArcadeTable.Rails; i++ )
			{
				float age = Now - Kick[i];
				if ( age < 0f || age > 0.3f || GlowCount >= Glows ) continue;
				var mid = Middle( i );
				Glow[GlowCount] = new Vector4( mid.x, Ground + 1.2f, mid.y, 8f );
				GlowTint[GlowCount] = new Vector4( mix( Pink, Cream, 0.5f ) * (3.5f * exp( -10f * age )), 0f );
				GlowCount++;
			}
			for ( int e = 0; e < Events; e++ )
			{
				float age = Now - Ev[e].z;
				if ( (int)Ev[e].w != Put || age < 0f || age > 0.25f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + 1.4f, Ev[e].y, 9f );
				GlowTint[GlowCount] = new Vector4( Cream * (6f * exp( -12f * age )), 0f );
				GlowCount++;
			}
		}
		Was = Now;
	}

	Vector3 CentreOf( int i )
	{
		var b = Ball[i];
		int state = (int)b.z;
		float since = Now - Go[i].w, x = b.x, y = Ground - ArcadePiece.Sunk( b.y, Tilt ) + R, z = b.y;
		if ( state == Arcade.Waiting )
		{
			float wound = clamp( since / Arcade.LaneWait, 0f, 1f );
			x += (0.012f + 0.05f * wound) * sin( Now * 73f + i );
			z += 0.3f * wound * wound + (0.01f + 0.035f * wound) * sin( Now * 59f + i * 2f );
		}
		if ( state == Arcade.Draining ) { float sunk = clamp( since / Arcade.DrainSeconds, 0f, 1f ); y -= 2.5f * R * sunk * sunk; }
		return new Vector3( x, y, z );
	}

	/// <summary>How dark the lamps' death has left a spot: the cascade runs down the table from the backbox, each lamp stuttering before it goes.</summary>
	float Alive( Vector2 at )
	{
		if ( Dead <= 0f ) return 1f;
		float gone = Now - Dead, dies = 0.06f + 0.48f * clamp( (at.y + ArcadeTable.Half) / (2f * ArcadeTable.Half), 0f, 1f ) + 0.1f * Hash( floor( at ) );
		return gone > dies ? 0f : gone > dies - 0.1f ? step( 0.5f, fract( gone * 31f ) ) : 1f;
	}

	/// <summary>The show a lamp window plays over its own state: the attract wave while nothing rolls, the frenzy's rainbow strobe.</summary>
	Vector3 Showy( int id, Vector2 at )
	{
		var show = Vector3.Zero;
		if ( Sparkle && Attract > 0.01f ) show = Palette( id ) * (1.1f * Attract * pow( 0.5f + 0.5f * sin( Now * 2.6f - at.y * 0.45f - at.x * 0.2f ), 6f ));
		if ( Frenzy > 0.01f ) show = mix( show, Rainbow( Now * 1.2f + at.x * 0.04f - at.y * 0.06f ) * (0.5f + 1.5f * step( 0.5f, fract( Now * 6f + id * 0.37f ) )), Frenzy );
		return show;
	}

	/// <summary>A lamp window of the playfield, which the table's own material lights from the same ledgers: this plays the show over it, throws its glow on the table round it, and puts it out when the lamps die.</summary>
	Vector3 Window( Vector3 col, float mask, float halo, Vector3 glow, Vector3 show, Vector2 at )
	{
		float alive = Alive( at );
		col *= 1f - 0.92f * mask * (1f - alive);
		col = mix( col, show * 2.4f, mask * clamp( Most( show ), 0f, 1f ) * alive );
		return Glowing ? col + (glow + show) * (halo * 0.4f * alive) : col;
	}

	/// <summary>The lamp windows in the playfield: each pad's ring and star, the bumpers' bullseyes, the lift's button and the seats' wedges round it, the arc that counts the pads, the arrows up the shot lines, the lane's countdown.</summary>
	Vector3 Lamps( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int i = 0; i < Loop.Rolled( ArcadeTable.Targets ); i++ )
		{
			var at = new Vector2( ArcadeTable.TargetX[i], ArcadeTable.TargetZ[i] );
			var d = xz - at;
			float far = length( d );
			if ( far > ArcadeLamps.PadPlate + 1.6f ) continue;
			var pad = Pads[i];
			float turn = atan( d.x, -d.y );
			turn -= Tau * floor( turn / Tau );
			int k = min( (int)(turn / Tau * ArcadeLamps.PadLamps), ArcadeLamps.PadLamps - 1 );
			float a = (k + 0.5f) * Tau / ArcadeLamps.PadLamps;
			float lamp = 1f - smoothstep( ArcadeLamps.PadLamp - 0.06f, ArcadeLamps.PadLamp + 0.02f, length( d - new Vector2( sin( a ), -cos( a ) ) * ArcadeLamps.PadRing ) );
			float star = 1f - smoothstep( ArcadeLamps.PadButton - 0.08f, ArcadeLamps.PadButton, far );
			var glow = pad.x > 0f ? Seat( party, pad.y - 1f ) * (1f + 2.5f * exp( -5f * (Now - pad.x) )) : Vector3.Zero;
			col = Window( col, max( lamp, star ), exp( -far * far / 2.4f ), glow, Showy( i + k, at ), at );
		}
		for ( int i = 0; i < Loop.Rolled( ArcadeTable.Bumpers ); i++ )
		{
			var at = new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] );
			float far = length( xz - at ), size = ArcadeTable.BumperR[i];
			if ( far > size * 3.2f ) continue;
			float age = Now - Pop[i], hit = age >= 0f && age < 0.4f ? 1f - age / 0.4f : 0f;
			float ring = smoothstep( size * ArcadeLamps.BullseyeInner - 0.05f, size * ArcadeLamps.BullseyeInner, far ) * (1f - smoothstep( size * ArcadeLamps.BullseyeOuter, size * ArcadeLamps.BullseyeOuter + 0.05f, far ));
			col = Window( col, ring, exp( -(far - size) * (far - size) / 1.5f ), Hot * (1.6f * hit), Showy( i + 3, at ), at );
		}
		var hub = new Vector2( ArcadeLamps.ClusterX, ArcadeLamps.ClusterZ );
		var off = xz - hub;
		float out2 = length( off );
		if ( out2 < ArcadeLamps.Arc + 0.8f )
		{
			float press = Dead > 0f ? exp( -3f * (Now - Dead) ) : 0f;
			float button = 1f - smoothstep( ArcadeLamps.Button - 0.07f, ArcadeLamps.Button, out2 );
			col = Window( col, button, exp( -out2 * out2 / 3f ), Yellow * (0.25f + 2.5f * press), Showy( 2, hub ) + Yellow * press, hub );
			float turn = atan( off.x, -off.y );
			turn -= Tau * floor( turn / Tau );
			int k = min( (int)(turn / Tau * ArcadeLamps.Seats), ArcadeLamps.Seats - 1 );
			float across = abs( fract( turn / Tau * ArcadeLamps.Seats ) - 0.5f ) * (Tau / ArcadeLamps.Seats) * out2;
			float wedge = smoothstep( ArcadeLamps.WedgeInner - 0.04f, ArcadeLamps.WedgeInner + 0.02f, out2 ) * (1f - smoothstep( ArcadeLamps.WedgeOuter - 0.02f, ArcadeLamps.WedgeOuter + 0.04f, out2 ))
				* (1f - smoothstep( (Tau / ArcadeLamps.Seats) * out2 * 0.5f - 0.1f, (Tau / ArcadeLamps.Seats) * out2 * 0.5f - 0.04f, across ));
			float fired = Now - Flips[k].y, flash = k < party.Players && fired >= 0f && fired < 0.3f ? 1f - fired / 0.3f : 0f;
			col = Window( col, wedge, 0f, Vector3.Zero, Showy( k, hub ) + mix( Seat( party, k ), Cream, 0.5f ) * flash, hub );
			for ( int i = 0; i < Loop.Rolled( ArcadeTable.Targets ); i++ )
			{
				float a = (i - (ArcadeTable.Targets - 1) * 0.5f) * ArcadeLamps.ArcSweep;
				var spot = hub + new Vector2( sin( a ), -cos( a ) ) * ArcadeLamps.Arc;
				float gap = length( xz - spot );
				if ( gap > 0.9f ) continue;
				var pad = Pads[i];
				var glow = pad.x > 0f ? Seat( party, pad.y - 1f ) * (1f + 2f * exp( -5f * (Now - pad.x) )) : Vector3.Zero;
				col = Window( col, 1f - smoothstep( ArcadeLamps.ArcLamp - 0.06f, ArcadeLamps.ArcLamp, gap ), exp( -gap * gap / 0.25f ), glow, Showy( i, spot ), spot );
			}
		}
		for ( int i = 0; i < Loop.Rolled( ArcadeLamps.Arrows ); i++ )
		{
			var at = new Vector2( ArcadeLamps.ArrowX[i], ArcadeLamps.ArrowZ[i] );
			var d = xz - at;
			if ( abs( d.x ) > 0.9f || abs( d.y ) > 0.9f ) continue;
			float turn = ArcadeLamps.ArrowTurn[i];
			var way = new Vector2( sin( turn ), -cos( turn ) );
			var q = new Vector2( d.x * way.y - d.y * way.x, dot( d, way ) ) / ArcadeLamps.ArrowSize;
			float shape = max( abs( q.x ) * 0.866f + q.y * 0.5f, -q.y ) - 0.5f;
			int chain = ArcadeLamps.ArrowChain[i];
			float wave = smoothstep( 0.7f, 1f, fract( length( at - hub ) * 0.2f - Now * 0.8f ) );
			col = Window( col, 1f - smoothstep( -0.08f, 0.04f, shape ), exp( -dot( d, d ) / 0.3f ), Palette( chain + 2 ) * (0.8f * wave), Showy( chain, at ), at );
		}
		if ( xz.x > ArcadeTable.Lane )
		{
			float across = xz.x - ArcadeTable.PlungerX, s = (ArcadeTable.PlungerZ - 1.2f - xz.y) / 1.7f + abs( across ) * 0.4f;
			float k = floor( s ), bar = smoothstep( 0.2f, 0.32f, s - k ) * (1f - smoothstep( 0.62f, 0.74f, s - k ));
			if ( LaneHot > 0.01f && k >= 0f && k < 10f && abs( across ) < 0.85f )
			{
				float run = fract( LanePhase / 10f ) * 10f - k;
				run += run < 0f ? 10f : 0f;
				float chase = exp( -1.6f * run );
				col = mix( col, mix( Yellow, Cream, chase ) * (0.5f + 2.6f * chase), bar * LaneHot * (0.25f + 0.75f * chase) * (1f - smoothstep( 0.6f, 0.85f, abs( across ) )) * Alive( xz ) );
			}
			float shot = Now - ShotAt;
			if ( shot >= 0f && shot < 1.1f )
			{
				float head = ArcadeTable.PlungerZ - ArcadeTable.PlungerSpeed * shot, behind = xz.y - head;
				if ( behind > 0f && xz.y < ArcadeTable.PlungerZ + 1f )
					col += new Vector3( 3f, 2.3f, 1.1f ) * (exp( -behind * 0.2f ) * exp( -shot * 3f ) * (1f - smoothstep( 0.35f, 0.85f, abs( across ) )) * (Glowing ? 1f : 0.5f));
			}
		}
		return col;
	}

	/// <summary>What the table says for fairness' sake: the drain's mouth, a flipper's sweep, and each ball's ring, wake and the ground it is about to cross.</summary>
	Vector3 Warnings( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		var mouth = new Vector2( xz.x - ArcadeTable.DrainX, xz.y - ArcadeTable.DrainZ );
		if ( abs( mouth.x ) < ArcadeTable.DrainHalf + 0.3f && mouth.y > -2.2f && mouth.y < 1.2f )
		{
			float box = (1f - smoothstep( ArcadeTable.DrainHalf - 0.25f, ArcadeTable.DrainHalf, abs( mouth.x ) )) * smoothstep( -2.2f, -1.6f, mouth.y );
			float stripe = step( 0.5f, fract( (mouth.y - abs( mouth.x ) * 0.55f) * 0.9f - Now * (0.5f + 2.2f * DrainNear) ) );
			float beat = 0.5f + 0.5f * sin( Now * 11f );
			var alarm = mix( Amber, Red, DrainNear ) * (0.9f + 1.9f * DrainNear * (0.5f + 0.5f * beat));
			col = mix( col, alarm, box * stripe * (0.16f + 0.62f * DrainNear) * Alive( xz ) );
			col = mix( col, alarm * 1.3f, box * Band( mouth.y, 0.1f ) * (0.3f + 0.7f * DrainNear) );
		}
		for ( int k = 0; k < Loop.Rolled( ArcadeTable.Flippers ); k++ )
		{
			var flip = Flips[k];
			float fired = Now - flip.y, hit = Now - flip.w, reach = ArcadeTable.FlipperLong[k];
			if ( (fired < 0f || fired > 0.4f) && (hit < 0f || hit > 0.25f) ) continue;
			var pivot = new Vector2( ArcadeTable.FlipperX[k], ArcadeTable.FlipperZ[k] );
			var d = xz - pivot;
			float far = length( d );
			if ( far > reach + 0.5f ) continue;
			var tint = flip.z > 0.5f ? Seat( party, k ) : Cream;
			float swing = ArcadeTable.FlipperSwing[k], turned = atan( d.x, d.y ) - ArcadeTable.FlipperRest[k];
			turned -= Tau * floor( (turned + 3.1416f) / Tau );
			float part = turned * sign( swing ) / abs( swing ), lee = 0.12f / max( far, 0.2f ) / abs( swing );
			float inside = smoothstep( -lee, 0f, part ) * (1f - smoothstep( 1f, 1f + lee, part )) * (1f - smoothstep( reach - 0.1f, reach + 0.1f, far ));
			float edge = inside * Band( far - reach + 0.15f, 0.12f ) + (Band( part * abs( swing ) * far, 0.1f ) + Band( (part - 1f) * abs( swing ) * far, 0.1f )) * (1f - smoothstep( reach - 0.1f, reach + 0.1f, far ));
			if ( fired >= 0f && fired < 0.4f )
			{
				float flash = fired < 0.15f ? 1f : 0.3f * (1f - (fired - 0.15f) / 0.25f);
				col = mix( col, tint * 2.3f, clamp( (inside * 0.5f + edge * 0.9f) * flash, 0f, 0.92f ) );
			}
			if ( hit >= 0f && hit < 0.25f )
			{
				float gap = Apart( xz, pivot, Arcade.FlipperTip( k, 1f ) );
				col += mix( tint, Cream, 0.6f ) * (2.4f * Band( gap, 0.17f ) * (1f - hit / 0.25f));
			}
		}
		for ( int i = 0; i < Loop.Rolled( Arcade.Balls ); i++ )
		{
			var ball = Ball[i];
			int state = (int)ball.z;
			if ( state == 0 ) continue;
			var c = new Vector2( ball.x, ball.y );
			var d = xz - c;
			float far = length( d ), speed = ball.w, lethal = Mark[i].x;
			if ( far > 15f ) continue;
			if ( state != Arcade.Rolling )
			{
				if ( state == Arcade.Waiting ) col = mix( col, Cream * 1.2f, 0.7f * Band( far - 1.28f * R, 0.08f ) );
				continue;
			}
			var go = new Vector2( Go[i].x, Go[i].y );
			float heat = clamp( (speed - Arcade.KillSpeed) / 10f, 0f, 1f ), throb = 0.75f + 0.25f * sin( Now * 14f + i );
			var danger = mix( new Vector3( 2.7f, 0.06f, 0.05f ), new Vector3( 4f, 0.3f, 0.22f ), heat );
			col = mix( col, Ink, 0.6f * Band( far - 1.28f * R, 0.2f ) );
			col = mix( col, Cream * 1.25f, 0.9f * (1f - lethal) * Band( far - 1.28f * R, 0.085f ) );
			col = mix( col, danger * throb, 0.95f * lethal * Band( far - 1.3f * R, 0.15f ) );
			col += danger * (0.2f * lethal * exp( -max( far - R, 0f ) * 1.1f ));

			if ( lethal > 0.02f && far < 8f )
			{
				float best = 1e9f, where = 0f;
				var a = c;
				for ( int j = 0; j < Loop.Rolled( Tail ); j++ )
				{
					var b = new Vector2( Path[i * Tail + j].x, Path[i * Tail + j].y );
					var ab = b - a; var ap = xz - a;
					float h = clamp( dot( ap, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ), gap = length( ap - ab * h );
					if ( gap < best ) { best = gap; where = (j + h) / Tail; }
					a = b;
				}
				float wide = R * (1f - 0.8f * where), wake = (1f - smoothstep( wide * 0.45f, wide, best )) * (1f - where) * (1f - where) * smoothstep( R * 0.8f, R * 1.2f, far );
				col = mix( col, mix( danger, Hot * 2f, 0.3f * (1f - where) ), 0.6f * wake * lethal );
				if ( Sparkle ) col += Hot * (3f * wake * lethal * step( 0.94f, Hash( floor( xz * 7f ) + new Vector2( floor( Now * 24f ), 0f ) ) ));
			}

			if ( speed < 1f ) continue;
			float seconds = Ahead * (lethal > 0.5f ? 1f : 0.5f);
			var reach = go * seconds + new Vector2( 0f, Mark[i].z > 0.5f ? 0f : 0.5f * Pull * seconds * seconds );
			float run = min( length( reach ), 13f );
			if ( run < 0.5f || far > run + 1.5f ) continue;
			var way = reach / max( length( reach ), 1e-4f );
			float along = dot( d, way ), across = d.x * way.y - d.y * way.x;
			if ( along < 0f || along > run + 0.4f || abs( across ) > R + 0.2f ) continue;
			float u = along / run, width = R * (1f - 0.7f * u);
			float body = (1f - smoothstep( width - 0.22f, width, abs( across ) )) * (1f - smoothstep( 0.82f, 1f, u )) * smoothstep( R * 1.05f, R * 1.45f, far );
			float rib = fract( (along + abs( across ) * 0.85f) / 1.3f - Now * (1.6f + 0.12f * speed) );
			float chevron = smoothstep( 0.45f, 0.55f, rib ) * (1f - smoothstep( 0.9f, 1f, rib ));
			float bounds = (1f - smoothstep( ArcadeTable.Half - 0.3f, ArcadeTable.Half, abs( xz.x ) )) * (1f - smoothstep( ArcadeTable.Half - 0.3f, ArcadeTable.Half, -xz.y ));
			col = mix( col, Ink, 0.6f * body * bounds * lethal * (1f - 0.5f * u) );
			col = mix( col, danger * (1f + 0.4f * heat), clamp( body * bounds * lethal * (0.3f + 0.7f * chevron) * (1f - 0.45f * u), 0f, 0.97f ) );
			col = mix( col, Cream, body * bounds * (1f - lethal) * chevron * 0.3f * (1f - u) * clamp( speed / Arcade.KillSpeed, 0f, 1f ) );
		}
		return col;
	}

	/// <summary>The light an event leaves on the table: a bumper's ring, a slingshot's flash, a pad's burst, the pancake where a body was put out, the jackpot's wave, the frenzy's wheel.</summary>
	Vector3 Flashes( Vector3 col, Vector2 xz, Vector3 albedo )
	{
		var party = Scene.First<Party>();
		float shine = Glowing ? 1f : 0.35f;
		for ( int i = 0; i < Loop.Rolled( ArcadeTable.Bumpers ); i++ )
		{
			float age = Now - Pop[i];
			if ( age < 0f || age > 0.5f ) continue;
			float far = length( xz - new Vector2( ArcadeTable.BumperX[i], ArcadeTable.BumperZ[i] ) ), size = ArcadeTable.BumperR[i];
			if ( far > size + 5f ) continue;
			col += Hot * (shine * (1.2f * Band( far - size - 0.5f - 1.7f * Ease( age / 0.4f ), 0.15f ) * (1f - age / 0.5f) + 0.7f * exp( -(far - size) * 1.2f ) * exp( -age * 9f )));
		}
		for ( int i = 0; i < Loop.Rolled( ArcadeTable.Rails ); i++ )
		{
			float age = Now - Kick[i];
			if ( age < 0f || age > 0.35f ) continue;
			float gap = Apart( xz, new Vector2( ArcadeTable.RailX0[i], ArcadeTable.RailZ0[i] ), new Vector2( ArcadeTable.RailX1[i], ArcadeTable.RailZ1[i] ) );
			if ( gap > 3f ) continue;
			col += mix( Pink, Cream, 0.45f ) * (shine * (1.8f * Band( gap - 0.3f - 1.2f * Ease( age / 0.3f ), 0.15f ) + 0.8f * exp( -gap * 1.4f )) * (1f - age / 0.35f));
		}
		if ( Now - EvAt < 1.3f )
			for ( int e = 0; e < Loop.Rolled( Events ); e++ )
			{
				var ev = Ev[e];
				int kind = (int)ev.w;
				float age = Now - ev.z;
				if ( kind == 0 || kind == Bump || kind == Sling || age < 0f || age > 1.2f ) continue;
				float far = length( xz - new Vector2( ev.x, ev.y ) );
				var tint = Seat( party, EvIs[e].y );
				if ( kind == Put && age < 0.6f )
				{
					float ring = Band( far - 0.5f - 3.4f * Ease( age / 0.35f ), 0.28f ) * (1f - age / 0.6f);
					col = mix( col, mix( tint, Cream, 0.4f ) * 3.2f, clamp( ring + (1f - smoothstep( 1.2f, 1.7f, far )) * max( 1f - age / 0.1f, 0f ), 0f, 0.95f ) );
				}
				else if ( kind == Toss && age < 0.3f ) col += tint * (2.2f * Band( far - 0.4f - 1.5f * Ease( age / 0.25f ), 0.14f ) * (1f - age / 0.3f));
				else if ( kind == PadLit && age < 0.5f ) col += tint * (shine * 2.4f * Band( far - 1.2f - 2.2f * Ease( age / 0.4f ), 0.18f ) * (1f - age / 0.5f));
				else if ( kind == Strike && age < 0.2f ) col += Hot * (2f * Band( far - R - 1.2f * (age / 0.2f), 0.15f ) * (1f - age / 0.2f));
				else if ( kind == Jackpot ) col += Rainbow( far * 0.06f - age ) * (shine * 2.2f * Band( far - 22f * Ease( age / 1.1f ), 0.9f ) * (1f - age / 1.2f));
			}
		if ( Frenzy > 0.01f && Glowing )
		{
			var d = xz - new Vector2( ArcadeTable.Middle, -2f );
			float turn = atan( d.x, d.y ), far = length( d );
			float rays = 0.5f + 0.5f * sin( turn * 8f + Now * 3.2f ), beat = pow( 0.5f + 0.5f * sin( Now * 12.6f ), 4f );
			col += albedo * Rainbow( turn / Tau + Now * 0.35f + far * 0.03f ) * (Frenzy * Lamped * (0.3f + 1.1f * rays * rays));
			col += albedo * Cream * (0.35f * Frenzy * Lamped * beat);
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

	/// <summary>How much of a surface's light the balls stand in the way of.</summary>
	float Shade( Vector3 p, Vector3 n )
	{
		float open = 1f;
		for ( int i = 0; i < Loop.Rolled( Arcade.Balls ); i++ )
		{
			if ( Ball[i].z < 0.5f || abs( p.x - Ball[i].x ) > 4f * R || abs( p.z - Ball[i].y ) > 4f * R ) continue;
			var to = CentreOf( i ) - p;
			float d2 = max( dot( to, to ), R * R * 0.6f );
			open *= 1f - 0.82f * clamp( max( dot( n, to ), 0f ) / sqrt( d2 ) * R * R / d2, 0f, 1f );
		}
		return open;
	}

	/// <summary>The room a chrome ball mirrors where the frame cannot say: a bright lamp-lit ceiling, a soft box and a hard lamp in it, a dark line where the walls meet the table, a band of neon over that.</summary>
	Vector3 Studio( Vector3 r )
	{
		float up = max( r.y, 0f );
		var dome = mix( new Vector3( 0.2f, 0.18f, 0.36f ), new Vector3( 1.3f, 1.25f, 1.4f ), smoothstep( 0.35f, 1f, up ) );
		var sky = mix( new Vector3( 0.02f, 0.015f, 0.04f ), dome, smoothstep( 0.08f, 0.36f, up ) ) * (0.2f + 0.8f * Lamped);
		sky += new Vector3( 4.6f, 4.4f, 4f ) * (pow( max( dot( r, new Vector3( 0.199f, 0.845f, 0.497f ) ), 0f ), 26f ) * Lamped);
		sky += new Vector3( 9f, 8.6f, 8f ) * (pow( max( dot( r, new Vector3( -0.449f, 0.798f, -0.399f ) ), 0f ), 220f ) * Lamped);
		var neon = Pink * (max( -r.x, 0f ) * max( -r.x, 0f )) + Teal * (max( r.x, 0f ) * max( r.x, 0f )) + Amber * (1.4f * max( -r.z, 0f ) * max( -r.z, 0f ));
		if ( Frenzy > 0.01f ) neon = mix( neon, Rainbow( atan( r.x, r.z ) / Tau * 2f + Now * 1.4f ) * 1.6f, Frenzy );
		return sky + neon * (1.5f * Band( up - 0.12f, 0.08f ) * Lamped);
	}

	/// <summary>A lamp's tight glint off chrome, from the storey's lamp grid.</summary>
	Vector3 Glint( Vector3 p, Vector3 n, Vector3 view )
	{
		var glint = Vector3.Zero;
		var lights = Scene.First<SyntyLights>();
		if ( !LampsOn || !lights.IsValid() || !lights.GridReady ) return glint;
		var c = floor( (new Vector2( p.x, p.z ) - lights.GridOrigin) / SyntyLights.Cell );
		if ( c.x < 0f || c.y < 0f || c.x >= SyntyLights.Cells || c.y >= SyntyLights.Cells ) return glint;
		int cell = (int)c.y * SyntyLights.Cells + (int)c.x;
		int count = min( lights.CellCount[cell], 12 ), first = cell * SyntyLights.Slots;
		for ( int k = 0; k < Loop.Rolled( 12 ); k++ )
		{
			if ( k >= count ) break;
			var lamp = lights.CellLamp[first + k];
			var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
			float d2 = dot( delta, delta ), radius = max( lamp.w, 0.1f );
			if ( d2 >= radius * radius ) continue;
			var l = delta / sqrt( max( d2, 1e-6f ) );
			float window = 1f - d2 / (radius * radius);
			var tint = lights.CellTint[first + k];
			glint += new Vector3( tint.x, tint.y, tint.z ) * (tint.w * window * window * pow( max( dot( n, (l + view).Normal ), 0f ), 260f ));
		}
		return glint;
	}

	/// <summary>What a point on ball i mirrors along r: the table under it as the frame shows it, the other balls, a bumper's flash, the studio elsewhere.</summary>
	Vector3 Mirrored( int i, Vector3 p, Vector3 r, Vector3 centre )
	{
		Vector3 seen;
		float reach = 1e9f;
		if ( r.y < 0f )
		{
			reach = min( (Ground - ArcadePiece.Sunk( centre.z, Tilt ) - p.y) / min( r.y, -1e-3f ), 40f );
			var f = p + r * reach;
			seen = mix( new Vector3( 0.2f, 0.12f, 0.34f ), new Vector3( 0.05f, 0.035f, 0.1f ), smoothstep( 4f, 30f, reach ) ) * (0.3f + 0.7f * Lamped);
			var s = Render.WorldToScreen( Isl.ToSbox( f ) );
			float edge = min( min( s.x, 1f - s.x ), min( s.y, 1f - s.y ) ), keep = smoothstep( 0f, 0.05f, edge ) * (1f - smoothstep( 7f, 18f, reach ));
			if ( keep > 0f ) seen = mix( seen, Scene.Color.Sample( s ).Rgb, keep );
			var under = new Vector2( f.x - centre.x, f.z - centre.z );
			float far2 = dot( under, under ) + R * R;
			seen *= 1f - 0.85f * clamp( R * R * R / (far2 * sqrt( far2 )), 0f, 1f );
			seen += new Vector3( 2.3f, 0.1f, 0.05f ) * (0.8f * Mark[i].x * Band( sqrt( dot( under, under ) ) - 1.3f * R, 0.3f * R ));
		}
		else seen = Studio( r );
		for ( int j = 0; j < Loop.Rolled( Arcade.Balls ); j++ )
		{
			if ( j == i || Ball[j].z < 0.5f ) continue;
			var to = CentreOf( j ) - p;
			float along = dot( to, r );
			if ( along <= 0f ) continue;
			float miss2 = dot( to, to ) - along * along;
			if ( miss2 > R * R ) continue;
			float t = along - sqrt( R * R - miss2 );
			if ( t <= 0f || t > reach ) continue;
			reach = t;
			var n2 = (r * t - to) / R;
			var r2 = reflect( r, n2 );
			float rim = pow( 1f - max( -dot( n2, r ), 0f ), 3f );
			seen = (r2.y < 0f ? new Vector3( 0.05f, 0.042f, 0.085f ) : Studio( r2 )) * 0.85f + new Vector3( 2.3f, 0.1f, 0.05f ) * (Mark[j].x * rim);
		}
		for ( int b = 0; b < Loop.Rolled( ArcadeTable.Bumpers ); b++ )
		{
			float age = Now - Pop[b];
			if ( age < 0f || age > 0.3f || !Glowing ) continue;
			var to = (new Vector3( ArcadeTable.BumperX[b], Ground + 1.5f, ArcadeTable.BumperZ[b] ) - p).Normal;
			seen += Hot * (7f * exp( -12f * age ) * pow( max( dot( r, to ), 0f ), 50f ));
		}
		return seen;
	}

	/// <summary>A ball: solid chrome, scuffed and pitted so that its rolling shows, rimmed red while it is fast enough to put a body out.</summary>
	Vector3 Chrome( int i, Vector3 rd, Vector3 p )
	{
		var centre = CentreOf( i );
		var n = (p - centre) / R;
		var view = rd * -1f;
		var r = reflect( rd, n );
		float facing = max( dot( n, view ), 0f ), fresnel = pow( 1f - facing, 5f ), lethal = Mark[i].x;
		var m = Unspun( Spin[i], n );
		float scuff = Noise( new Vector2( atan( m.x, m.z ) * 7f, m.y * 26f ) ) - 0.5f;
		float pit = max( smoothstep( 0.975f, 0.988f, dot( m, new Vector3( 0.36f, 0.48f, 0.8f ) ) ), max( smoothstep( 0.98f, 0.991f, dot( m, new Vector3( -0.7f, -0.14f, 0.7f ) ) ), max( smoothstep( 0.978f, 0.99f, dot( m, new Vector3( 0.2f, -0.8f, -0.566f ) ) ), smoothstep( 0.982f, 0.992f, dot( m, new Vector3( -0.4f, 0.7f, -0.592f ) ) ) ) ) );
		float graze = 0.12f * (1f - smoothstep( 0.01f, 0.03f, abs( dot( m, new Vector3( 0.6f, 0.64f, 0.48f ) ) ) ));
		var col = Mirrored( i, p, r, centre ) * new Vector3( 0.94f, 0.96f, 1f ) * (0.86f + 0.14f * fresnel);
		col *= (1f + 0.14f * scuff) * (1f - 0.72f * pit) * (1f - graze);
		col += Glint( p, n, view ) * 1.4f;
		float beat = 0.75f + 0.25f * sin( Now * 14f + i );
		col += new Vector3( 2.6f, 0.12f, 0.06f ) * (lethal * beat * (1.5f * pow( 1f - facing, 2.2f ) + 0.08f));
		float flash = Now - Mark[i].y;
		if ( flash >= 0f && flash < 0.09f ) col = mix( col, new Vector3( 5f, 4.8f, 4.4f ), 1f - flash / 0.09f );
		if ( (int)Ball[i].z == Arcade.Draining ) col *= 1f - 0.85f * clamp( (Now - Go[i].w) / Arcade.DrainSeconds, 0f, 1f );
		return col;
	}

	Vector3 Balls( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		int struck = -1;
		float best = depth, edge = 1f, pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		for ( int i = 0; i < Loop.Rolled( Arcade.Balls ); i++ )
		{
			if ( Ball[i].z < 0.5f ) continue;
			var hub = CentreOf( i ) - eye;
			float along = dot( hub, rd );
			if ( along < 0f ) continue;
			float miss2 = dot( hub, hub ) - along * along, lethal = Mark[i].x;
			if ( miss2 > R * R )
			{
				if ( lethal > 0.01f && miss2 < 3.4f * R * R && along - R < depth )
				{
					float g = 1f - (sqrt( miss2 ) - R) / (0.85f * R);
					col += new Vector3( 2.3f, 0.1f, 0.05f ) * (0.5f * lethal * g * g * g * (0.75f + 0.25f * sin( Now * 14f + i )));
				}
				continue;
			}
			float t = along - sqrt( R * R - miss2 );
			if ( t > 0f && t < best ) { best = t; struck = i; edge = clamp( (R - sqrt( miss2 )) / (along * pixel * 1.5f), 0f, 1f ); }
		}
		return struck >= 0 ? mix( col, Chrome( struck, rd, eye + rd * best ), edge ) : col;
	}

	/// <summary>A number in the table's own digits, chunky and inked, about q (in digit heights).</summary>
	static Vector2 Numeral( int value, Vector2 q )
	{
		int count = value >= 10000 ? 5 : value >= 1000 ? 4 : value >= 100 ? 3 : value >= 10 ? 2 : 1;
		var g = new Vector2( (q.x + (count * 6f - 1f) / 14f) * 7f, (0.5f - q.y) * 7f );
		float fill = 0f, rim = 0f;
		for ( int s = 0; s < 5; s++ )
		{
			var o = s == 0 ? Vector2.Zero : s == 1 ? new Vector2( 0.55f, 0.55f ) : s == 2 ? new Vector2( -0.55f, 0.55f ) : s == 3 ? new Vector2( 0.55f, -0.55f ) : new Vector2( -0.55f, -0.55f );
			var at = g + o;
			if ( at.x < 0f || at.y < 0f ) continue;
			int ch = (int)at.x / 6;
			if ( ch >= count ) continue;
			float dot5 = Cell( value / Tens[count - 1 - ch] % 10, (int)at.x - ch * 6, (int)at.y );
			if ( s == 0 ) fill = dot5; else rim = max( rim, dot5 );
		}
		return new Vector2( fill, max( fill, rim ) );
	}

	/// <summary>What hangs in the air over an event: a bumper's burst, the score that pops up and floats away, the star where a body was put out, sparks off a hard knock.</summary>
	Vector3 Air( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		if ( Glowing )
			for ( int i = 0; i < Loop.Rolled( ArcadeTable.Bumpers ); i++ )
			{
				float age = Now - Pop[i];
				if ( age < 0f || age > 0.3f ) continue;
				var to = new Vector3( ArcadeTable.BumperX[i], Ground + 1.6f, ArcadeTable.BumperZ[i] ) - eye;
				float along = dot( to, rd ), miss2 = dot( to, to ) - along * along;
				if ( along > depth + 1.8f || miss2 > 20f ) continue;
				col += Hot * ((3.4f * exp( -miss2 / 0.4f ) + 0.5f * exp( -miss2 / 3.5f )) * exp( -age * 11f ));
			}
		if ( Now - EvAt > 1.4f ) return col;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int kind = (int)ev.w;
			float age = Now - ev.z;
			if ( kind == 0 || age < 0f || age > 1.3f ) continue;
			var from = new Vector3( ev.x, Ground, ev.y );
			var hub = from + Up * 2.5f - eye;
			float deep = dot( hub, rd );
			if ( deep < 0f || dot( hub, hub ) - deep * deep > (kind == Jackpot ? 150f : 40f) ) continue;
			var about = EvIs[e];
			var tint = Seat( party, about.y );

			if ( kind == Put && age < 0.45f )
			{
				var q = Facing( eye, rd, from + Up * 1.2f ) / (2.4f * Swell( age / 0.12f ));
				float far = length( q ), spoke = abs( fract( atan( q.y, q.x ) * 9f / Tau + 0.13f ) * 2f - 1f ), tip = mix( 0.42f, 1f, spoke * spoke ), fade = 1f - smoothstep( 0.3f, 0.45f, age );
				col = mix( col, Ink, (1f - smoothstep( tip + 0.06f, tip + 0.1f, far )) * fade );
				col = mix( col, mix( Yellow, tint, 0.35f ) * 2.2f, (1f - smoothstep( tip - 0.03f, tip, far )) * fade );
				col = mix( col, new Vector3( 3.2f, 3.1f, 2.8f ), (1f - smoothstep( tip * 0.5f - 0.03f, tip * 0.5f, far )) * fade );
			}
			if ( kind == Toss && age < 0.25f )
			{
				var q = Facing( eye, rd, from + Up * 1.1f ) / (1f * Swell( age / 0.1f ));
				float far = length( q ), tip = mix( 0.5f, 1f, abs( fract( atan( q.y, q.x ) * 6f / Tau ) * 2f - 1f ) ), fade = 1f - age / 0.25f;
				col = mix( col, Ink, (1f - smoothstep( tip + 0.08f, tip + 0.14f, far )) * fade );
				col = mix( col, Cream * 2f, (1f - smoothstep( tip - 0.04f, tip, far )) * fade );
			}
			if ( Sparkle && about.x > 0f && age < 1.15f )
			{
				bool grand = kind == Jackpot;
				float tall = (grand ? 2.6f : kind == PadLit ? 1.25f : 0.95f) * Swell( age / 0.16f ), fade = 1f - smoothstep( 0.85f, 1.15f, age );
				var q = Facing( eye, rd, from + Up * ((grand ? 4f : 2.6f) + 2.6f * Ease( age / 1.15f )) ) / tall;
				if ( abs( q.y ) < 0.75f && abs( q.x ) < 2.6f )
				{
					var mark = Numeral( (int)about.x, q );
					var ink = grand ? Rainbow( Now * 1.5f + q.x * 0.2f ) * 2.6f : kind == Bump ? Yellow * 2.3f : kind == Sling ? Pink * 2.4f : kind == PadLit ? mix( tint, Cream, 0.25f ) * 2.4f : Cream * 2f;
					col = mix( col, Ink, mark.y * fade );
					col = mix( col, ink * (1f + 0.5f * max( 1f - age / 0.2f, 0f )), mark.x * fade );
				}
			}
			if ( Sparkle && (kind == Strike || kind == Flick || kind == Put) && age < 0.5f )
			{
				int count = kind == Strike ? Sparks : 8;
				float hard = kind == Strike ? clamp( about.z / 12f, 0.4f, 1.4f ) : 0.8f;
				var seed = from + Up * (kind == Put ? 1f : 0.5f);
				var near = seed - eye;
				float pass = dot( near, rd );
				if ( dot( near, near ) - pass * pass > 20f ) continue;
				for ( int j = 0; j < Loop.Rolled( Sparks ); j++ )
				{
					if ( j >= count ) break;
					uint h = Random.Hash( (uint)(e * 16 + j), (uint)(ev.z * 97f) );
					float life = 0.25f + 0.25f * Random.Float( h );
					if ( age > life ) continue;
					var way = (Random.Direction( h + 1u ) + Up * 0.9f).Normal;
					float fast = (4f + 9f * Random.Float( h + 2u )) * hard;
					var cord = Closest( eye, rd, Flung( seed, way, fast, 2.4f, 9f, age ), Flung( seed, way, fast, 2.4f, 9f, max( age - 0.035f, 0f ) ) );
					if ( cord.y > depth ) continue;
					col += mix( new Vector3( 1f, 0.3f, 0.05f ), new Vector3( 1f, 0.9f, 0.6f ), 1f - age / life ) * (7f * (1f - smoothstep( 0.015f, 0.075f, cord.x )) * (1f - age / life));
				}
			}
		}
		return col;
	}

	/// <summary>One dot of the display: the table's news while it is fresh, the jackpot through a frenzy, TILT at the end, the score while the balls roll, the bouncing ball and the lift going down while nothing does.</summary>
	float Dmd( int x, int y )
	{
		int kind = (int)News.x;
		float age = Now - News.y;
		if ( Dead > 0f || (kind == Arcade.SaidTilt && age >= 0f && age < NewsSeconds) )
		{
			float gone = Dead > 0f ? Now - Dead : age;
			float word = Text( WordTilt, 4, x - 28, y - 5 - (int)floor( 1.5f * sin( gone * 40f ) + 0.5f ), 3 );
			float bars = y < 2 || y > 29 ? step( 0.5f, fract( (x + gone * 40f) / 8f ) ) : 0f;
			float lit = fract( gone * 5f ) < 0.5f ? max( word, bars ) : 0.22f * word;
			return lit * step( smoothstep( 0.9f, 1.7f, gone ), Hash( new Vector2( x, y ) ) + 0.001f );
		}
		if ( Wild )
		{
			float t = Now - FrenzyAt;
			float word = Text( WordJackpot, 7, x - 22, y - 9 - (int)floor( 2f * sin( t * 9f + x * 0.12f ) + 0.5f ), 2 );
			var d = new Vector2( x - 63.5f, (y - 15.5f) * 2f );
			float rays = step( 0.5f, fract( atan( d.y, d.x ) * 8f / Tau + t * 1.2f ) ) * 0.65f;
			float lit = x > 17 && x < 109 && y > 4 && y < 27 ? word : rays;
			return t < 1.5f && fract( t * 4f ) < 0.3f ? 1f - lit : lit;
		}
		if ( kind != 0 && age >= 0f && age < NewsSeconds )
		{
			if ( kind == Arcade.SaidBall )
			{
				int slide = (int)(Dots * (1f - Ease( age / 0.25f )));
				float word = Text( WordBall, 4, x - 14 - slide, y - 5, 3 ), digit = Digits( (int)News.w % 10, 1, x - 96 - slide, y - 5, 3 );
				return max( max( word, digit * (age < 0.4f || fract( age * 4f ) < 0.6f ? 1f : 0.25f) ), Disc( x, y, -6f + age * 70f, 28.5f, 2.6f ) );
			}
			if ( kind == Arcade.SaidOut )
			{
				var d = new Vector2( x - 63.5f, 15.5f - y );
				float far = length( d ), shape = Badge( (int)News.z % 4, d / (12f * Swell( age / 0.18f )) );
				float spoke = abs( fract( atan( d.y, d.x ) * 9f / Tau + News.z * 0.37f ) - 0.5f ) < 0.1f ? 1f : 0f;
				float splat = spoke * step( 17f, far ) * step( far, 17f + 46f * Ease( (age - 0.1f) / 0.35f ) ) * step( far, 30f + 34f * Hash( new Vector2( floor( atan( d.y, d.x ) * 9f / Tau + News.z * 0.37f ), News.z ) ) );
				return max( shape < 0f ? 1f : 0f, 0.8f * splat ) * step( smoothstep( 1f, 2.3f, age ), Hash( new Vector2( x, y ) ) + 0.001f );
			}
			if ( kind == Arcade.SaidPad )
			{
				float lit = 0f, count = 0f;
				for ( int i = 0; i < Loop.Rolled( ArcadeTable.Targets ); i++ )
				{
					float far = length( new Vector2( x - (13.5f + 20f * i), y - 12.5f ) ), fresh = Now - Pads[i].x;
					bool on = Pads[i].x > 0f;
					if ( on ) count += 1f;
					lit = max( lit, abs( far - 7.5f ) < 0.9f ? 1f : 0f );
					if ( on && far < 5.6f ) lit = fresh < 0.9f && fract( fresh * 7f ) < 0.5f ? 0.25f : 1f;
				}
				return max( lit, y >= 26 && y <= 29 && x >= 4 && x < 4 + (int)(120f * count / ArcadeTable.Targets) ? 1f : 0f );
			}
			if ( kind == Arcade.SaidDrain )
			{
				float word = Text( WordDrain, 5, x - 6, y - 9, 2 );
				float falls = age * 1.1f - floor( age * 1.1f );
				float ball = Disc( x, y, 100.5f, -5f + 46f * falls * falls, 4.2f );
				float left = Apart( new Vector2( x, y ), new Vector2( 82f, 17f ), new Vector2( 94f, 26f ) ) < 1.3f ? 1f : 0f, right = Apart( new Vector2( x, y ), new Vector2( 119f, 17f ), new Vector2( 107f, 26f ) ) < 1.3f ? 1f : 0f;
				return max( max( word, ball ), max( left, right ) );
			}
		}
		int score = (int)(Score / 10f) * 10;
		if ( Attract > 0.5f )
		{
			float way, bx = Fold( Now * 31f, 6f, 90f, out way ), by = 25.5f - 13f * abs( sin( Now * 3.1f ) );
			float ball = Disc( x, y, bx, by, 4.6f ) * (1f - Disc( x, y, bx - 1.5f, by - 1.5f, 1.1f ));
			float ground = y == 31 && x < 98 && (x & 1) == 0 ? 0.5f : 0f;
			int car = (int)(fract( Now * 0.33f ) * 46f) - 11;
			bool shaft = x == 103 || x == 123, cable = x == 113 && y < car;
			bool box = x >= 106 && x <= 120 && y >= car && y <= car + 9 && (x == 106 || x == 120 || y == car || y == car + 9 || x == 113);
			float storey = x > 123 && x < 127 && (y + 32 - (int)(fract( Now * 0.33f ) * 16f)) % 16 == 0 ? 1f : 0f;
			return max( max( ball, ground ), max( max( shaft || cable || box ? 1f : 0f, storey ), Digits( score, 8, x - 2, y - 1, 1 ) ) );
		}
		float tally = Digits( score, 8, x - 16, y - 3, 2 );
		float pips = 0f;
		for ( int b = 0; b < Loop.Rolled( Arcade.Balls ); b++ ) if ( b < BallsLive ) pips = max( pips, Disc( x, y, 19f + 8f * b, 25.5f, 2.6f ) );
		for ( int i = 0; i < Loop.Rolled( ArcadeTable.Targets ); i++ )
		{
			int left = 78 + 8 * i;
			bool inside = x >= left && x < left + 6 && y >= 23 && y < 29;
			if ( inside && (Pads[i].x > 0f || x == left || x == left + 5 || y == 23 || y == 28) ) pips = 1f;
		}
		return max( tally, pips );
	}

	/// <summary>The backbox's display: a plasma dot-matrix, each dot round and glowing, seen as dots from near and as their sum from far.</summary>
	Vector3 Board( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.z > -1e-3f ) return col;
		var mid = new Vector3( ArcadeLamps.DisplayX, Ground + ArcadeLamps.DisplayY, ArcadeLamps.DisplayZ );
		float t = (mid.z - eye.z) / rd.z;
		if ( t <= 0f || t > depth + 0.1f ) return col;
		var hit = eye + rd * t;
		var q = new Vector2( (hit.x - mid.x) / ArcadeLamps.DisplayWide + 0.5f, 0.5f - (hit.y - mid.y) / ArcadeLamps.DisplayHigh );
		if ( q.x < 0f || q.x > 1f || q.y < 0f || q.y > 1f ) return col;
		var party = Scene.First<Party>();
		var g = new Vector2( q.x * Dots, q.y * Rows );
		int x = min( (int)g.x, Dots - 1 ), y = min( (int)g.y, Rows - 1 );
		float lit = Dmd( x, y );
		float pitch = ArcadeLamps.DisplayWide / Dots, pixel = t * 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		float round = 1f - smoothstep( 0.3f, 0.47f, length( fract( g ) - new Vector2( 0.5f, 0.5f ) ) );
		float cover = mix( round, 0.62f, smoothstep( 0.3f, 0.75f, pixel / pitch ) );
		bool badge = Dead <= 0f && !Wild && (int)News.x == Arcade.SaidOut && Now - News.y < NewsSeconds;
		var tone = badge ? mix( Seat( party, News.z ), Cream, 0.15f ) : new Vector3( 1f, 0.36f, 0.03f );
		var face = new Vector3( 0.016f, 0.007f, 0.004f ) + tone * (0.045f * cover);
		face += tone * (lit * cover * 3.4f);
		if ( Glowing ) face += tone * (lit * 0.5f) + tone * (0.05f * (0.5f + 0.5f * sin( Now * 2f + q.x * 6f )));
		return face;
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
			float y = p.y - Ground + ArcadePiece.Sunk( p.z, Tilt );
			if ( y > -0.6f && y < 9f && abs( p.x ) < ArcadeTable.Half + 4f && abs( p.z ) < ArcadeTable.Half + 5f )
			{
				var surface = Scene.Albedo.Sample( px.Uv );
				var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( surface.a >= 0.5f && normal.Length > 0.5f )
				{
					var albedo = surface.Rgb; var n = normal.Normal;
					col *= Shade( p, n );
					if ( GlowCount > 0 ) col += Lit( p, n, albedo );
					var xz = new Vector2( p.x, p.z );
					if ( n.y > 0.6f && abs( y ) < 0.25f && abs( p.x ) < ArcadeTable.Half + 0.5f && abs( p.z ) < ArcadeTable.Half + 1.5f )
					{
						col *= 0.4f + 0.6f * Alive( xz );
						col = Lamps( col, xz );
						col = Flashes( col, xz, albedo );
						col = Warnings( col, xz );
					}
				}
			}
		}
		col = Board( col, eye, rd, depth );
		col = Air( col, eye, rd, depth );
		col = Balls( col, eye, rd, depth );
		if ( EndAt > 0f && Glowing )
		{
			float gone = Now - EndAt;
			col = mix( col, new Vector3( 3.2f, 3f, 2.7f ), 0.92f * smoothstep( 0.5f, 1.05f, gone ) * exp( -max( gone - 1.05f, 0f ) * 2.4f ) );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
