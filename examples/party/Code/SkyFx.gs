using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything that links, burns, warns and glows over the skyline's model city, drawn from the Sky's ledgers and never
/// changing them. Each frame the seats, the cargo and the crashes are copied into this component's own tables (or
/// staged by the Test fields, for pictures), and what changed since the last frame becomes an event. Under every
/// helicopter lies its shadow in a ring of its seat's colour, on whatever roof or street is below it, with a streak
/// ahead of it where its momentum is taking it; a carried piece hangs on a cable and throws its own shadow; a piece
/// in the street stands in a column of light the colour of its worth, and the place the next one will turn up closes
/// a ring before it does. A seat's pad glows in its colour and calls its carrier home. Two helicopters about to touch
/// are joined in red, their rings flash, and a cross-hair tightens where they will meet; when they do the air goes
/// white, a fireball rolls into black smoke, blades and panels spin away and bounce, and each wreck spirals down on
/// fire, bursts where it lands and leaves its scorch for the round. PARTICLES and PARTY LIGHTS in the effects panel
/// (F1) switch the show; every shadow, ring, cable, marker and warning always draws.
/// </summary>
[Title( "Sky effects" ), Category( "Party" ), Icon( "flare" ), Order( 99 )]
public sealed class SkyFx : GpuComponent
{
	public const int Events = 16, Glows = 6, Pts = 14, Bits = 10;
	public const int Side = 256, Texels = Side * Side;
	public const int Crashed = 1, Downed = 2, Delivered = 3, Bursted = 4, Bumped = 5, Landed = 6, Hooked = 7;
	public const float Tau = 6.2831853f, Span = 14.5f, Every = 0.07f, Ring = Sky.Girth, Ahead = 0.6f, Lead = Sky.CallSeconds, Falls = Sky.SpinSeconds, Gravity = 12f, Hangs = 2.6f, Under = 0.45f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Red = new Vector3( 2.7f, 0.06f, 0.05f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Pink = new Vector3( 1f, 0.2f, 0.62f );
	static readonly Vector3 Dusty = new Vector3( 0.62f, 0.58f, 0.5f );
	static readonly Vector3 Soot = new Vector3( 0.05f, 0.047f, 0.045f );
	static readonly int[] Font = {
		14, 17, 19, 21, 25, 17, 14, 4, 12, 4, 4, 4, 4, 14, 14, 17, 1, 2, 4, 8, 31, 31, 2, 4, 2, 1, 17, 14, 2, 6, 10, 18, 31, 2, 2, 31, 16, 30, 1, 1, 17, 14,
		6, 8, 16, 30, 17, 17, 14, 31, 1, 2, 4, 8, 8, 8, 14, 17, 17, 14, 17, 17, 14, 14, 17, 17, 15, 1, 2, 12, 0, 4, 4, 31, 4, 4, 0 };

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: the seats fly rings round the city without the rules (0: as the Sky says).</summary>
	[Property] public int TestCraft { get; set; }
	/// <summary>For pictures: seats 0 and 1 fly at each other and pass a rotor's width apart, over and over.</summary>
	[Property] public bool TestPeril { get; set; }
	/// <summary>For pictures: the Clock at which seats 0 and 1 meet head on and go down (0: never).</summary>
	[Property] public float TestCrash { get; set; }
	/// <summary>For pictures, with TestCrash or TestPeril: this many pairs, each 0.7 s after the one before.</summary>
	[Property, Range( 1, 3 )] public int TestPairs { get; set; } = 1;
	/// <summary>For pictures: seats 0 and 4 carry a piece each.</summary>
	[Property] public bool TestCarry { get; set; }
	/// <summary>For pictures: pieces wait in the streets, and one turns up over and over.</summary>
	[Property] public bool TestCargo { get; set; }
	/// <summary>For pictures, with TestCargo: seat 5 hangs over a waiting piece, its hook going down over and over.</summary>
	[Property] public bool TestHook { get; set; }
	/// <summary>For pictures: every this many seconds the next seat brings a piece home (0: never).</summary>
	[Property] public float TestDeliver { get; set; }
	/// <summary>For pictures: every this many seconds the next seat bursts ahead (0: never).</summary>
	[Property] public float TestBurst { get; set; }
	/// <summary>For pictures: the Clock at which the table goes (0: as the match says).</summary>
	[Property] public float TestEnd { get; set; }
	/// <summary>How high the first four spires' warning lights stand over the storey's floor, and the fifth's.</summary>
	[Property] public Vector4 SpireTops { get; set; } = new Vector4( 12f, 12f, 12f, 12f );
	[Property] public float SpireTop { get; set; } = 12f;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 1f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Clearing;
	[Local] public bool Staged;
	[Local] public int CharCount;
	[Local] public float CharUntil;
	[Local] public int ViewSeat;
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public float BangAt;
	[Local] public int GlowCount;
	[Local] public float PathAt;
	[Local] public float EndAt;
	[Local] public int Downs;
	[Local] public int Threads;
	[Local] public bool Perilous;
	[Local] public bool Freighted;
	[Local, Size( Party.Max )] public Vector4[] Hel;          // x, height above the floor, z, heading
	[Local, Size( Party.Max )] public Vector4[] HelGo;        // velocity, Clock its last burst began
	[Local, Size( Party.Max )] public Vector4[] HelIs;        // the piece it carries + 1, Clock it went down (0: flying), 1 = in the round, Clock its wreck landed (0: still falling)
	[Local, Size( Party.Max )] public Vector4[] HelRisk;      // how near a crash is (0..1), the seat it would be with, where x, z
	[Local, Size( Party.Max )] public Vector4[] HelAux;       // how far its hook has got (0..1), the piece it hangs over + 1, Clock it has hung there since, Clock its grace ends
	[Local, Size( Party.Max )] public Vector4[] Seen;         // Clock of the fall seen, of the burst seen, of the delivery seen
	[Local, Size( Sky.Cargos )] public Vector4[] Cg;          // x, height, z, state
	[Local, Size( Sky.Cargos )] public Vector4[] CgIs;        // kind, carrier + 1, Clock it turns up, worth
	[Local, Size( Sky.Cargos )] public Vector4[] CgMore;      // where it will land x, z, how far the best hook over it has got, that hook's seat
	[Local, Size( Sky.Crashes )] public float[] CrashSeen;
	[Local, Size( Events )] public Vector4[] Ev;              // x, z, Clock, what
	[Local, Size( Events )] public Vector4[] EvIs;            // the seat, two numbers of its own, the height it happened at
	[Local, Size( Events )] public Vector4[] EvGo;            // a burst: the way it went
	[Local, Size( Glows )] public Vector4[] Glow;             // a flash's light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;
	[Local, Size( Party.Max )] public int[] TrN;
	[Local, Size( Party.Max )] public Vector4[] TrBound;
	[Local, Size( Party.Max * Pts )] public Vector4[] TrPt;   // a wreck's smoke, newest first: x, y, z, Clock laid
	[Buffer( Texels )] public float[] Scar;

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
	static float Strike( Vector3 o, Vector3 d, Vector3 radii )
	{
		var q = new Vector3( o.x / radii.x, o.y / radii.y, o.z / radii.z ); var w = new Vector3( d.x / radii.x, d.y / radii.y, d.z / radii.z );
		float a = dot( w, w ), b = dot( q, w ), c = dot( q, q ) - 1f, disc = b * b - a * c;
		return disc < 0f ? -1f : (-b - sqrt( disc )) / a;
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
	/// <summary>A plus and a number, chunky and inked, about q (in digit heights): how much is its fill, how much its fill and rim.</summary>
	static Vector2 Plus( int value, Vector2 q )
	{
		int count = value >= 10 ? 3 : 2;
		var g = new Vector2( (q.x + (count * 6f - 1f) / 14f) * 7f, (0.5f - q.y) * 7f );
		float fill = 0f, rim = 0f;
		for ( int s = 0; s < 5; s++ )
		{
			var o = s == 0 ? Vector2.Zero : s == 1 ? new Vector2( 0.55f, 0.55f ) : s == 2 ? new Vector2( -0.55f, 0.55f ) : s == 3 ? new Vector2( 0.55f, -0.55f ) : new Vector2( -0.55f, -0.55f );
			var at = g + o;
			if ( at.x < 0f || at.y < 0f ) continue;
			int ch = (int)at.x / 6;
			if ( ch >= count ) continue;
			int glyph = ch == 0 ? 10 : count == 3 && ch == 1 ? value / 10 % 10 : value % 10;
			float dot5 = Cell( glyph, (int)at.x - ch * 6, (int)at.y );
			if ( s == 0 ) fill = dot5; else rim = max( rim, dot5 );
		}
		return new Vector2( fill, max( fill, rim ) );
	}
	bool Crossed( float t ) => Was < t && Now >= t;
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return new Vector3( tint.x, tint.y, tint.z ); }
	static Vector3 Worth( float worth ) => worth < 1.5f ? Cream : worth < 2.5f ? Yellow * 1.15f : Pink * 1.3f;
	Vector3 Where( int k ) => new Vector3( Hel[k].x, Ground + Hel[k].y, Hel[k].z );
	static Vector2 Meet( int pair ) => pair == 0 ? new Vector2( 2.6f, 2.2f ) : pair == 1 ? new Vector2( -6.4f, -2.4f ) : new Vector2( 2f, -8f );
	static Vector2 Way( int pair ) => pair == 0 ? new Vector2( 0.8f, -0.6f ) : pair == 1 ? new Vector2( 0f, 1f ) : new Vector2( 1f, 0f );

	void Emit( int what, Vector2 at, float high, float seat, float a, float b, Vector4 go )
	{
		Ev[EvNext] = new Vector4( at.x, at.y, Now, what );
		EvIs[EvNext] = new Vector4( seat, a, b, high );
		EvGo[EvNext] = go;
		EvNext = (EvNext + 1) % Events; EvAt = Now;
		if ( what == Crashed || what == Downed || what == Bumped ) BangAt = Now;
	}

	/// <summary>For pictures: seat k as the Test fields pose it.</summary>
	void Posed( int k, out Vector4 craft, out Vector4 go, out Vector4 load, out Vector4 fell, out Vector4 burst )
	{
		var home = Sky.TowerAt( k );
		float high = SkyTable.Altitude;
		craft = new Vector4( home.x, high, home.y, atan( -home.x, -home.y ) ); go = Vector4.Zero; load = Vector4.Zero; fell = Vector4.Zero; burst = new Vector4( -10f, 0f, -10f, 0f );
		if ( TestCraft > 0 )
		{
			float wide = 3.4f + 0.95f * k, turn = (k & 1) == 0 ? 1f : -1f, a = turn * 5.5f / wide * Now + k * 0.8f;
			craft = new Vector4( sin( a ) * wide, high, cos( a ) * wide, a + turn * 1.5708f ); go = new Vector4( cos( a ), 0f, -sin( a ), 0f ) * (5.5f * turn);
		}
		int pair = k / 2;
		bool crashing = TestCrash > 0f;
		if ( (TestPeril || crashing) && pair < max( TestPairs, 1 ) )
		{
			float side = (k & 1) == 0 ? -1f : 1f, at = TestCrash + 0.7f * pair;
			var meet = Meet( pair ); var way = Way( pair );
			float t = crashing ? Now - at : fract( (Now + 0.7f * pair) / 2.6f ) * 2.6f - 1.5f;
			if ( t < 0f || !crashing )
			{
				float back = max( t, -1.6f );
				var spot = meet - way * (side * 7f * back) + new Vector2( way.y, -way.x ) * (crashing ? 0f : side * 0.8f);
				craft = new Vector4( spot.x, high, spot.y, atan( -side * way.x, -side * way.y ) );
				go = t > -1.6f ? new Vector4( -side * way.x * 7f, 0f, -side * way.y * 7f, 0f ) : Vector4.Zero;
			}
			else if ( t < Sky.DownSeconds )
			{
				float f = clamp( t / Falls, 0f, 1f ), turn = side * (1.4f + 6.5f * f) + pair, far = 0.5f + 2.6f * f;
				craft = new Vector4( meet.x + sin( turn ) * far, high * (1f - f * f), meet.y + cos( turn ) * far, turn * 2.5f );
				go = new Vector4( 0f, f < 1f ? -2f * high * f / Falls : 0f, 0f, 0f );
				fell = new Vector4( at, meet.x, meet.y, at + Sky.DownSeconds );
			}
		}
		if ( TestHook && k == 5 ) { craft = new Vector4( SkyTable.DropX[4], high, SkyTable.DropZ[4], 0.6f ); go = Vector4.Zero; }
		if ( TestCarry && (k == 0 || k == 4) && fell.x <= 0f && !(k == 0 && crashing && Now >= TestCrash) ) load = new Vector4( k == 0 ? 1f : 2f, 0.01f, 0f, 0f );
		if ( TestDeliver > 0f )
		{
			int beat = (int)floor( Now / TestDeliver ), last = beat - (beat - k + 8 * Party.Max) % Party.Max;
			if ( last >= 0 ) burst = new Vector4( burst.x, 0f, max( last * TestDeliver, 0.01f ), 1f + last % 3 );
		}
		if ( TestBurst > 0f )
		{
			int beat = (int)floor( Now / TestBurst ), last = beat - (beat - k + 8 * Party.Max) % Party.Max;
			if ( last >= 0 ) burst = new Vector4( max( last * TestBurst, 0.01f ), last * TestBurst + Sky.BurstCooldown, burst.z, burst.w );
		}
	}

	/// <summary>For pictures: piece i as the Test fields stage it, if they do.</summary>
	bool Laden( int i, out Vector4 cargo, out Vector4 about )
	{
		cargo = Vector4.Zero; about = Vector4.Zero;
		if ( TestCarry && i < 2 )
		{
			int seat = i == 0 ? 0 : 4;
			var h = Hel[seat]; var go = HelGo[seat];
			float since = i == 0 && TestCrash > 0f ? Now - TestCrash : -1f, hung = SkyTable.Altitude - Sky.RopeDrop - Sky.RopeLong;
			about = new Vector4( i == 0 ? 1f : 4f, seat + 1f, 0.01f, i == 0 ? 3f : 1f );
			if ( since < 0f ) cargo = new Vector4( h.x - go.x * 0.1f + 0.15f * sin( Now * 2.2f ), h.y - Sky.RopeDrop - Sky.RopeLong * 0.97f, h.z - go.z * 0.1f + 0.15f * cos( Now * 1.7f ), Sky.Slung );
			else
			{
				float f = clamp( since / 0.6f, 0f, 1f );
				cargo = new Vector4( Meet( 0 ).x - 0.7f, hung * (1f - f * f), Meet( 0 ).y, f < 1f ? Sky.Falling : Sky.Waiting );
				about = new Vector4( 1f, 0f, 0.01f, 3f );
			}
			return true;
		}
		if ( !TestCargo ) return false;
		if ( i == 2 )
		{
			float turn = floor( Now / 5f ) * 5f, since = Now - turn - 1.5f, u = clamp( since / Sky.CallSeconds, 0f, 1f );
			if ( since < 0f ) return true;
			cargo = new Vector4( SkyTable.DropX[9], Sky.CallHigh * (1f - u * u), SkyTable.DropZ[9], Sky.Waiting ); about = new Vector4( 5f, 0f, turn + 1.5f + Sky.CallSeconds, 2f );
		}
		else if ( i == 0 ) { cargo = new Vector4( SkyTable.DropX[1], 0f, SkyTable.DropZ[1], Sky.Waiting ); about = new Vector4( 2f, 0f, 0.01f, 3f ); }
		else { cargo = new Vector4( SkyTable.DropX[4], 0f, SkyTable.DropZ[4], Sky.Waiting ); about = new Vector4( 0f, 0f, 0.01f, 1f ); }
		return true;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var sky = Scene.First<Sky>();
		bool coming = party.IsValid() && party.Floor == Party.Sky - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && sky.IsValid() && sky.Set && (party.Floor == Party.Sky || coming);
		if ( !on ) { Live = false; CharCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || sky.Round != Round;
		if ( entered )
		{
			Live = true; Round = sky.Round; Was = Now - dt; EvNext = 0; EvAt = -100f; BangAt = -100f; CharUntil = 0f; EndAt = 0f; PathAt = Now;
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; EvGo[e] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) { TrN[k] = 0; HelAux[k] = Vector4.Zero; HelIs[k] = Vector4.Zero; }
			for ( int i = 0; i < Sky.Cargos; i++ ) { Cg[i] = Vector4.Zero; CgIs[i] = Vector4.Zero; CgMore[i] = Vector4.Zero; }
		}
		Clearing = entered;
		Ground = Party.Level( Party.Sky );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Staged = TestCraft > 0 || TestPeril || TestCrash > 0f || TestCarry || TestCargo || TestHook || TestDeliver > 0f || TestBurst > 0f;
		bool shift = Now - PathAt >= Every;
		if ( shift ) PathAt = Now;

		Downs = 0; Threads = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var craft = sky.Craft[k]; var go = sky.CraftGo[k]; var load = sky.Load[k]; var fell = sky.Fell[k]; var burst = sky.Burst[k]; var hook = sky.Hook[k];
			if ( Staged ) Posed( k, out craft, out go, out load, out fell, out burst );
			bool there = k < party.Players && party.State[k] != Party.Absent;
			var seen = Seen[k];
			float landed = HelIs[k].w, grace = Staged ? HelAux[k].w : hook.z;
			var here = new Vector2( craft.x, craft.z );
			if ( entered ) { landed = 0f; grace = Staged ? 0f : hook.z; }
			else if ( there )
			{
				if ( fell.x <= 0f || fell.x != seen.x ) landed = 0f;
				if ( Staged && fell.x <= 0f && seen.x > 0f ) grace = Now + Sky.GraceSeconds;
				if ( burst.x > seen.y + 0.001f && Now - burst.x < 0.25f ) Emit( Bursted, here, craft.y, k, 0f, 0f, new Vector4( go.x, 0f, go.z, craft.w ) );
				if ( burst.z > seen.z + 0.001f && Now - burst.z < 0.5f ) { var pad = Sky.TowerAt( k ); Emit( Delivered, pad, SkyTable.Altitude, k, max( burst.w, 1f ), 0f, Vector4.Zero ); }
				if ( fell.x > 0f && landed <= 0f )
				{
					float age = Now - fell.x;
					if ( age >= Falls )
					{
						landed = fell.x + Falls;
						if ( age < Falls + 0.3f ) { CharUntil = Now + 0.3f; Emit( Downed, here, craft.y, k, 0f, 0f, Vector4.Zero ); }
					}
					else if ( Sparkle )
					{
						var point = new Vector4( craft.x, Ground + craft.y + 0.3f, craft.z, Now );
						if ( TrN[k] == 0 || seen.x != fell.x ) { TrN[k] = 2; TrPt[k * Pts] = point; TrPt[k * Pts + 1] = point; }
						else
						{
							int n = TrN[k];
							if ( shift ) { for ( int j = Pts - 1; j > 0; j-- ) TrPt[k * Pts + j] = TrPt[k * Pts + j - 1]; n = min( n + 1, Pts ); }
							TrPt[k * Pts] = point; TrN[k] = n;
						}
					}
				}
			}
			if ( TrN[k] > 0 )
			{
				if ( Now - TrPt[k * Pts].w > Hangs ) TrN[k] = 0;
				else
				{
					var lo = TrPt[k * Pts]; var hi = lo;
					for ( int j = 1; j < Pts; j++ )
					{
						if ( j >= TrN[k] ) break;
						var p = TrPt[k * Pts + j];
						lo = min( lo, p ); hi = max( hi, p );
					}
					var mid = (lo + hi) * 0.5f;
					TrBound[k] = new Vector4( mid.x, mid.y, mid.z, length( new Vector3( hi.x - lo.x, hi.y - lo.y, hi.z - lo.z ) ) * 0.5f + 2.6f );
					Threads++;
				}
			}
			if ( there && fell.x > 0f ) Downs++;
			Seen[k] = new Vector4( fell.x, burst.x, burst.z, 0f );
			Hel[k] = craft; HelGo[k] = new Vector4( go.x, go.y, go.z, burst.x );
			HelIs[k] = new Vector4( load.x, fell.x, there ? 1f : 0f, landed );
			HelAux[k] = Staged ? new Vector4( HelAux[k].x, HelAux[k].y, HelAux[k].z, grace ) : new Vector4( hook.x > 0.5f ? clamp( (Now - hook.y) / Sky.HookSeconds, 0f, 1f ) : 0f, hook.x, hook.y, grace );
			HelRisk[k] = Staged ? Vector4.Zero : sky.Peril[k];
		}
		ViewSeat = party.Bot[0] == 0 && HelIs[0].z > 0.5f ? 0 : -1;

		Perilous = false;
		for ( int a = 0; a < Party.Max; a++ )
		{
			if ( HelIs[a].z < 0.5f || HelIs[a].y > 0f ) { HelRisk[a] = Vector4.Zero; continue; }
			var risk = HelRisk[a];
			if ( Staged )
			{
				risk = Vector4.Zero;
				for ( int b = 0; b < Party.Max; b++ )
				{
					if ( b == a || HelIs[b].z < 0.5f || HelIs[b].y > 0f || HelAux[a].w > Now || HelAux[b].w > Now ) continue;
					var p = new Vector2( Hel[b].x - Hel[a].x, Hel[b].z - Hel[a].z ); var v = new Vector2( HelGo[b].x - HelGo[a].x, HelGo[b].z - HelGo[a].z );
					float closing = -dot( p, v ), vv = dot( v, v );
					if ( closing <= 0f || vv < 0.25f ) continue;
					float nearest = min( closing / vv, Sky.PerilSeconds * 2f ), miss = length( p + v * nearest ), touch = 2f * Sky.Girth;
					float when = max( nearest - sqrt( max( touch * touch - miss * miss, 0f ) / vv ), 0f );
					float danger = (1f - smoothstep( touch, touch * Sky.PerilWide, miss )) * clamp( 1.15f - when / Sky.PerilSeconds, 0f, 1f );
					if ( danger > risk.x ) risk = new Vector4( danger, b + 1f, when, miss );
				}
			}
			int other = (int)floor( risk.y + 0.5f ) - 1;
			if ( risk.x < 0.04f || other < 0 || other >= Party.Max ) { HelRisk[a] = Vector4.Zero; continue; }
			var meet = (new Vector2( Hel[a].x + HelGo[a].x * risk.z, Hel[a].z + HelGo[a].z * risk.z ) + new Vector2( Hel[other].x + HelGo[other].x * risk.z, Hel[other].z + HelGo[other].z * risk.z )) * 0.5f;
			HelRisk[a] = new Vector4( risk.x, other, meet.x, meet.y );
			Perilous = true;
		}

		Freighted = false;
		for ( int i = 0; i < Sky.Cargos; i++ )
		{
			var cargo = sky.Cargo[i]; var about = sky.CargoIs[i];
			Vector4 staged, stagedIs;
			if ( Staged && Laden( i, out staged, out stagedIs ) ) { cargo = staged; about = stagedIs; }
			int state = (int)floor( cargo.w + 0.5f ), before = (int)floor( Cg[i].w + 0.5f );
			var here = new Vector2( cargo.x, cargo.z );
			var land = state == Sky.Falling ? Sky.Legal( here ) : here;
			if ( !entered )
			{
				bool came = state == Sky.Waiting && cargo.y <= 0f && before == Sky.Waiting && Cg[i].y > 0f;
				if ( (before == Sky.Falling && state == Sky.Waiting) || came ) Emit( Landed, here, 0f, -1f, about.w, 0f, Vector4.Zero );
				if ( state == Sky.Slung && before == Sky.Waiting ) Emit( Hooked, here, cargo.y, about.y - 1f, about.w, 0f, Vector4.Zero );
			}
			if ( state != Sky.NoCargo ) Freighted = true;
			Cg[i] = cargo; CgIs[i] = about; CgMore[i] = new Vector4( land.x, land.y, 0f, 0f );
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			if ( Staged )
			{
				int found = 0;
				if ( HelIs[k].z > 0.5f && HelIs[k].y <= 0f && HelIs[k].x < 0.5f )
					for ( int i = 0; i < Sky.Cargos; i++ )
						if ( (int)floor( Cg[i].w + 0.5f ) == Sky.Waiting && CgIs[i].z <= Now && length( new Vector2( Cg[i].x - Hel[k].x, Cg[i].z - Hel[k].z ) ) < Sky.HookReach ) found = i + 1;
				float since = found == 0 ? 0f : (int)HelAux[k].y == found ? HelAux[k].z : Now;
				HelAux[k] = new Vector4( found == 0 ? 0f : TestHook ? fract( Now / 1.1f ) : clamp( (Now - since) / Sky.HookSeconds, 0f, 1f ), found, since, HelAux[k].w );
			}
			int over = (int)floor( HelAux[k].y + 0.5f );
			if ( over < 1 || over > Sky.Cargos || HelIs[k].z < 0.5f ) continue;
			if ( HelAux[k].x >= CgMore[over - 1].z ) CgMore[over - 1] = new Vector4( CgMore[over - 1].x, CgMore[over - 1].y, HelAux[k].x, k );
		}

		for ( int i = 0; i < Sky.Crashes; i++ )
		{
			var crash = sky.Crash[i];
			if ( Staged ) crash = TestCrash > 0f && i < TestPairs && Now >= TestCrash + 0.7f * i ? new Vector4( Meet( i ).x, Meet( i ).y, TestCrash + 0.7f * i, 2 * i + 8 * (2 * i + 1) ) : Vector4.Zero;
			if ( crash.z > 0f && crash.z != CrashSeen[i] )
			{
				CrashSeen[i] = crash.z;
				if ( !entered && Now - crash.z < 0.6f )
				{
					int code = (int)floor( crash.w + 0.5f ), one = code % 8, two = code / 8;
					bool went = two < Party.Max || abs( HelIs[one].y - crash.z ) < 0.06f;
					Emit( went ? Crashed : Bumped, new Vector2( crash.x, crash.y ), SkyTable.Altitude, one, two, 0f, Vector4.Zero );
				}
			}
			if ( crash.z <= 0f ) CrashSeen[i] = 0f;
		}

		GlowCount = 0;
		if ( Glowing )
		{
			for ( int e = 0; e < Events; e++ )
			{
				var ev = Ev[e];
				int what = (int)ev.w;
				float age = Now - ev.z;
				if ( what == 0 || age < 0f || age > 0.7f || GlowCount >= Glows ) continue;
				if ( what == Crashed || what == Downed )
				{
					float power = what == Crashed ? 15f : 8f;
					Glow[GlowCount] = new Vector4( ev.x, Ground + EvIs[e].w + (what == Crashed ? 0f : 1.3f), ev.y, what == Crashed ? 19f : 11f );
					GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.6f, 0.24f ) * (BlastLight * power * smoothstep( 0f, 0.03f, age ) * exp( -5.5f * age )), 0f );
					GlowCount++;
				}
				else if ( what == Delivered && age < 0.5f )
				{
					Glow[GlowCount] = new Vector4( ev.x, Ground + EvIs[e].w + 1.6f, ev.y, 9f );
					GlowTint[GlowCount] = new Vector4( mix( Seat( party, EvIs[e].x ), Cream, 0.4f ) * (BlastLight * 5f * exp( -6f * age )), 0f );
					GlowCount++;
				}
			}
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( HelIs[k].z < 0.5f || HelIs[k].y <= 0f || GlowCount >= Glows ) continue;
				float burns = HelIs[k].w > 0f ? 1.6f : 3f;
				Glow[GlowCount] = new Vector4( Hel[k].x, Ground + Hel[k].y + 0.9f, Hel[k].z, 6.5f );
				GlowTint[GlowCount] = new Vector4( new Vector3( 1f, 0.5f, 0.16f ) * (BlastLight * burns * (0.75f + 0.25f * sin( Now * 23f + k * 2f ))), 0f );
				GlowCount++;
			}
		}

		bool ending = party.Floor == Party.Sky && (party.Phase == Party.Break || party.Phase == Party.Fall);
		float began = ending ? Now - (party.Phase == Party.Break ? party.Since : Party.BreakSeconds + party.Since) : 0f;
		if ( TestEnd > 0f && Now >= TestEnd ) { ending = true; began = TestEnd; }
		EndAt = ending ? (EndAt > 0f ? EndAt : max( began, 0.001f )) : 0f;
		CharCount = Clearing || CharUntil > Now ? Texels : 0;
		Was = Now;
	}

	/// <summary>The city's lasting marks: where a wreck came down it burns its scorch in.</summary>
	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( CharCount ) )]
	void Char( uint id )
	{
		if ( Clearing ) { Scar[id] = 0f; return; }
		int tx = (int)id % Side, tz = (int)id / Side;
		var xz = new Vector2( tx + 0.5f, tz + 0.5f ) * (2f * Span / Side) - new Vector2( Span, Span );
		float scar = Scar[id];
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Downed || age < 0f || age > 0.3f ) continue;
			var d = xz - new Vector2( ev.x, ev.y );
			float far = length( d ), r = 2.1f;
			if ( far > r * 1.5f ) continue;
			float rough = Noise( xz * 1.9f + new Vector2( ev.z, 0f ) ), ray = Noise( new Vector2( atan( d.x, d.y ) * 4f, ev.z * 3f ) );
			scar = max( scar, clamp( 1f - far / (r * (0.45f + 0.2f * rough + 0.45f * ray * ray)), 0f, 1f ) );
		}
		Scar[id] = scar;
	}

	float ScarAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) * (Side / (2f * Span)) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Scar[x0 + z0 * Side], Scar[x1 + z0 * Side], f.x ), mix( Scar[x0 + z1 * Side], Scar[x1 + z1 * Side], f.x ), f.y );
	}

	/// <summary>What the round has left on the city: a wreck's scorch, black at its heart with soot thrown out in rays.</summary>
	Vector3 Scorch( Vector3 col, Vector2 xz )
	{
		float s = ScarAt( xz );
		if ( s < 0.004f ) return col;
		float grit = Noise( xz * 7f ), streak = Noise( xz * 2.4f );
		col *= 1f - 0.55f * smoothstep( 0f, 0.25f, s ) * (0.55f + 0.45f * streak);
		return mix( col, Soot * (0.5f + 0.6f * grit), 0.92f * smoothstep( 0.3f, 0.55f, s ) );
	}

	/// <summary>Where a helicopter's momentum takes it in the next moment: a tapering streak from its ring to a dot where it will be, about d (from the helicopter).</summary>
	static Vector3 Streak( Vector3 col, Vector2 d, Vector2 vel, Vector3 tint, bool own )
	{
		float fast = length( vel ), run = fast * Ahead + Ring * 0.5f;
		if ( fast < 0.8f || run < Ring + 0.3f || dot( d, d ) > (run + 0.5f) * (run + 0.5f) ) return col;
		var way = vel / fast;
		float along = dot( d, way ), across = d.x * way.y - d.y * way.x;
		if ( along < Ring + 0.12f || abs( across ) > 0.45f ) return col;
		float u = clamp( (along - Ring) / (run - Ring), 0f, 1f ), wide = (own ? 0.15f : 0.1f) * (1f - 0.55f * u);
		float lane = (1f - smoothstep( wide, wide + 0.04f, abs( across ) )) * step( along, run );
		float tip = 1f - smoothstep( own ? 0.17f : 0.12f, own ? 0.22f : 0.16f, length( d - way * run ) );
		var tone = own ? mix( Cream, tint, 0.35f ) * 1.7f : tint * 1.4f;
		col = mix( col, Ink, (own ? 0.45f : 0.25f) * (1f - smoothstep( wide + 0.02f, wide + 0.1f, abs( across ) )) * step( along, run ) );
		return mix( col, tone, max( lane * (own ? 0.9f : 0.55f) * (0.45f + 0.55f * u), tip * (own ? 0.95f : 0.7f) ) );
	}

	/// <summary>What lies in the air at the height everyone flies at: each helicopter's streak ahead of it, and for whoever plays a dashed line from them to where they should go: the nearest piece in the streets, or, carrying, their pad.</summary>
	Vector3 Courses( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f || HelIs[k].y > 0f ) continue;
			var from = new Vector2( Hel[k].x, Hel[k].z );
			var tint = Seat( party, k );
			bool own = k == ViewSeat;
			col = Streak( col, xz - from, new Vector2( HelGo[k].x, HelGo[k].z ), tint, own );
			bool carrying = HelIs[k].x > 0.5f;
			if ( !carrying && (!own || !Glowing) ) continue;
			var to = Sky.TowerAt( k ) - from;
			float stop = SkyTable.Pad;
			var tone = mix( Cream, tint, 0.45f );
			if ( carrying )
			{
				float home = length( xz - from - to ), part = fract( Now * 1.25f );
				if ( home > SkyTable.Pad && home < SkyTable.Pad * 2.1f )
					col = mix( col, mix( tint, Cream, 0.3f ) * 2.4f, (own ? 0.95f : 0.75f) * Band( home - SkyTable.Pad * (2f - 0.95f * part), 0.07f ) * smoothstep( 0f, 0.2f, part ) );
				if ( !own ) continue;
			}
			else
			{
				float nearest = 1e9f;
				for ( int i = 0; i < Loop.Rolled( Sky.Cargos ); i++ )
				{
					var piece = new Vector2( Cg[i].x, Cg[i].z ) - from;
					if ( (int)floor( Cg[i].w + 0.5f ) != Sky.Waiting || length( piece ) >= nearest ) continue;
					nearest = length( piece ); to = piece; tone = Worth( CgIs[i].w );
				}
				if ( nearest > 1e8f ) continue;
				stop = Sky.HookReach;
			}
			float reach = length( to );
			if ( reach < stop + Ring + 0.6f ) continue;
			var way = to / reach;
			float along = dot( xz - from, way ), across = (xz.x - from.x) * way.y - (xz.y - from.y) * way.x;
			if ( along < Ring + 0.5f || along > reach - stop - 0.15f || abs( across ) > 0.3f ) continue;
			float dash = step( 0.45f, fract( along * 0.8f - Now * 2.4f ) );
			col = mix( col, Ink, 0.4f * dash * Band( across, 0.14f ) );
			col = mix( col, tone * 1.9f, 0.92f * dash * (1f - smoothstep( 0.05f, 0.09f, abs( across ) )) );
		}
		return col;
	}

	/// <summary>A piece brought home: two rings running out from the pad at its own height, in the seat's colour.</summary>
	Vector3 Waves( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Delivered || age < 0f || age > 1f ) continue;
			float far = length( xz - new Vector2( ev.x, ev.y ) );
			if ( far > SkyTable.Pad + 6f ) continue;
			float rings = Band( far - SkyTable.Pad - 5f * Ease( age / 0.7f ), 0.16f ) + Band( far - SkyTable.Pad - 3f * Ease( (age - 0.15f) / 0.6f ), 0.1f ) * step( 0.15f, age );
			col = mix( col, mix( Seat( party, EvIs[e].x ), Cream, 0.35f ) * 3f, clamp( rings * (1f - age), 0f, 0.96f ) );
		}
		return col;
	}

	/// <summary>Under every helicopter: its shadow in a ring of its seat's colour, for whoever plays the streak where their momentum takes them, the dust its rotor stirs; a ring gone red and flashing when a crash is near.</summary>
	Vector3 Shadows( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f ) continue;
			var h = Hel[k];
			if ( y > h.y - Under ) continue;
			var d = xz - new Vector2( h.x, h.z );
			float far = length( d );
			if ( far > 10f ) continue;
			bool down = HelIs[k].y > 0f, own = k == ViewSeat;
			var tint = Seat( party, k );
			float risk = down ? 0f : HelRisk[k].x;
			if ( own && !down ) col = Streak( col, d, new Vector2( HelGo[k].x, HelGo[k].z ), tint, true );
			if ( far > Ring + 1.6f ) continue;
			float thin = 1f - clamp( (h.y - y) / 14f, 0f, 0.5f );
			if ( Sparkle && !down && far > 0.5f )
			{
				float spin = Now * 2.6f + far * 1.3f + k, c = cos( spin ), s = sin( spin );
				float swirl = Noise( new Vector2( d.x * c - d.y * s, d.x * s + d.y * c ) * 2.3f + new Vector2( k * 7f, 0f ) );
				col = mix( col, Dusty + col * 0.4f, 0.3f * thin * smoothstep( 0.5f, 0.8f, swirl ) * smoothstep( Ring, Ring + 0.4f, far ) * (1f - smoothstep( Ring + 0.6f, Ring + 1.6f, far )) );
			}
			col = mix( col, Ink, (down ? 0.3f : 0.2f) * thin * (1f - smoothstep( Ring - 0.12f, Ring, far )) );
			col = mix( col, Ink, (down ? 0.3f : 0.62f) * thin * (1f - smoothstep( 0.42f, 0.62f, far )) );
			if ( !down ) col = mix( col, tint * 1.3f, (own ? 0.34f : 0.24f) * thin * smoothstep( 0.5f, 0.75f, far ) * (1f - smoothstep( Ring - 0.1f, Ring, far )) );
			float line = own ? 0.11f : 0.08f, flash = 0.6f + 0.4f * sin( Now * (10f + 16f * risk) );
			var ring = mix( tint * (own ? 1.9f : 1.5f), Red * flash, smoothstep( 0.05f, 0.4f, risk ) );
			col = mix( col, Ink, 0.55f * Band( far - Ring, line * 2.4f ) );
			col = mix( col, ring, (down ? 0.5f : 0.96f) * Band( far - Ring, line * (1f + risk) ) );
			if ( own && !down ) col = mix( col, Cream * 1.6f, 0.9f * Band( far - Ring - 0.28f, 0.045f ) * step( 0.72f, fract( atan( d.x, d.y ) * 4f / Tau + 0.125f + Now * 0.2f ) ) );
		}
		return col;
	}

	/// <summary>Home, on the pad itself: whoever plays has theirs ringed in turning dashes, and a carrier's own pad beats bright.</summary>
	Vector3 Pads( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f ) continue;
			var d = xz - Sky.TowerAt( k );
			float far = length( d ), r = SkyTable.Pad;
			if ( far > r + 0.2f ) continue;
			bool own = k == ViewSeat, carrying = HelIs[k].x > 0.5f && HelIs[k].y <= 0f;
			var tint = Seat( party, k );
			if ( own ) col = mix( col, Cream * 1.8f, 0.9f * Band( far - r + 0.17f, 0.07f ) * step( 0.5f, fract( atan( d.x, d.y ) * 10f / Tau + Now * 0.25f ) ) );
			if ( !carrying ) continue;
			float beat = 0.5f + 0.5f * sin( Now * 7f );
			col = mix( col, mix( tint, Cream, 0.4f ) * 1.9f, (0.2f + 0.3f * beat) * (1f - smoothstep( r - 0.1f, r, far )) );
			col = mix( col, mix( tint, Cream, 0.3f ) * 2.6f, 0.9f * Band( far - r + 0.17f, 0.1f ) * beat );
		}
		return col;
	}

	/// <summary>The cargo's marks on the street: the ring a waiting piece can be hooked from, a hook's ring filling, the ring closing on where the next piece turns up, a carried piece's shadow, where a falling one will land.</summary>
	Vector3 Freight( Vector3 col, Vector2 xz, float y )
	{
		var party = Scene.First<Party>();
		for ( int i = 0; i < Loop.Rolled( Sky.Cargos ); i++ )
		{
			var c = Cg[i]; var about = CgIs[i];
			int state = (int)floor( c.w + 0.5f );
			float left = about.z - Now;
			if ( state == Sky.NoCargo ) continue;
			var d = xz - new Vector2( c.x, c.z );
			float far = length( d ), turn = atan( d.x, d.y );
			var tone = Worth( about.w );
			if ( left > 0f && state == Sky.Waiting )
			{
				if ( far > Sky.HookReach * 3.6f ) continue;
				float part = 1f - clamp( left / Lead, 0f, 1f ), close = Sky.HookReach * (3.2f - 2.2f * part);
				col = mix( col, Ink, 0.4f * Band( far - close, 0.15f ) );
				col = mix( col, tone * 1.7f, 0.95f * Band( far - close, 0.07f ) * step( 0.3f, fract( turn * 10f / Tau - Now * 0.8f ) ) );
				col = mix( col, tone * 1.3f, 0.7f * Band( far - Sky.HookReach, 0.045f ) * step( 0.5f, fract( turn * 16f / Tau + Now * 0.4f ) ) );
				col = mix( col, tone * 1.6f, (0.1f + 0.25f * part) * (1f - smoothstep( Sky.HookReach - 0.1f, Sky.HookReach, far )) * (0.6f + 0.4f * sin( Now * (6f + 14f * part) )) );
				col = mix( col, tone * 2f, (1f - smoothstep( 0.1f, 0.16f, min( abs( d.x ), abs( d.y ) ) )) * step( far, 0.45f ) );
				continue;
			}
			if ( state == Sky.Waiting )
			{
				if ( far > Sky.HookReach + 1.2f ) continue;
				float beat = 0.5f + 0.5f * sin( Now * 4.2f + i * 2f );
				col = mix( col, tone * 1.5f, (0.12f + 0.14f * beat) * (1f - smoothstep( Sky.HookReach - 0.15f, Sky.HookReach, far )) );
				col = mix( col, Ink, 0.45f * Band( far - Sky.HookReach, 0.13f ) );
				col = mix( col, tone * (1.6f + 0.6f * beat), 0.96f * Band( far - Sky.HookReach, 0.06f ) );
				col = mix( col, tone * 1.8f, 0.7f * Band( far - Sky.HookReach - 0.35f - 0.5f * fract( Now * 0.9f + i * 0.3f ), 0.04f ) * (1f - fract( Now * 0.9f + i * 0.3f )) );
				float got = CgMore[i].z;
				if ( got > 0.01f )
				{
					var hook = Seat( party, CgMore[i].w );
					float arc = step( fract( turn / Tau + 0.5f ), got );
					col = mix( col, Ink, 0.5f * Band( far - 0.95f, 0.16f ) );
					col = mix( col, mix( hook, Cream, 0.3f ) * 2.3f, 0.96f * Band( far - 0.95f, 0.09f ) * arc );
				}
				continue;
			}
			if ( y > c.y - 0.2f ) continue;
			var land = xz - new Vector2( CgMore[i].x, CgMore[i].y );
			float size = 0.42f + 0.07f * about.w, off = length( land );
			if ( state == Sky.Falling && off < 1.4f )
			{
				col = mix( col, Ink, 0.45f * Band( off - 0.8f, 0.12f ) );
				col = mix( col, tone * 1.7f, 0.9f * Band( off - 0.8f, 0.055f ) * step( 0.35f, fract( atan( land.x, land.y ) * 8f / Tau + Now ) ) );
				col = mix( col, tone * 1.7f, 0.9f * (1f - smoothstep( 0.035f, 0.07f, min( abs( land.x ), abs( land.y ) ) )) * step( off, 0.4f ) );
			}
			if ( far < size + 0.3f ) col = mix( col, Ink, 0.6f * (1f - smoothstep( size * 0.7f, size + 0.12f, far )) * (1f - clamp( (c.y - y) / 12f, 0f, 0.5f )) );
		}
		return col;
	}

	/// <summary>Who is about to hit whom, in the air at the height they fly: chevrons running in from both, a cross-hair that tightens where they will meet, and for whoever plays a red arc round their own rotor on the side the other is coming from.</summary>
	Vector3 Perils( Vector3 col, Vector2 xz )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var risk = HelRisk[k];
			if ( risk.x < 0.04f ) continue;
			int other = clamp( (int)risk.y, 0, Party.Max - 1 );
			var a = new Vector2( Hel[k].x, Hel[k].z ); var b = new Vector2( Hel[other].x, Hel[other].z ); var meet = new Vector2( risk.z, risk.w );
			float flash = 0.65f + 0.35f * sin( Now * (10f + 16f * risk.x) ), show = smoothstep( 0.04f, 0.3f, risk.x );
			if ( k == ViewSeat )
			{
				var d = xz - a;
				float far = length( d ), reach = max( length( b - a ), 1e-3f );
				if ( far < Ring + 1.6f && far > Ring + 0.2f )
				{
					float facing = dot( d, b - a ) / (far * reach);
					float arc = smoothstep( 0.72f, 0.8f, facing ) * (Band( far - Ring - 0.6f, 0.08f + 0.07f * risk.x ) + 0.7f * Band( far - Ring - 0.95f, 0.05f ) * smoothstep( 0.4f, 0.7f, risk.x ));
					col = mix( col, Ink, 0.4f * show * smoothstep( 0.68f, 0.8f, facing ) * Band( far - Ring - 0.6f, 0.22f ) );
					col = mix( col, Red * flash, clamp( show * arc, 0f, 0.97f ) );
				}
			}
			bool mine = other > k || (int)HelRisk[other].y != k || HelRisk[other].x < 0.04f;
			if ( !mine ) continue;
			var spot = xz - meet;
			float off = length( spot ), size = mix( 1.5f, 0.5f, risk.x );
			if ( off < size * 1.5f )
			{
				float cross = (1f - smoothstep( 0.035f, 0.075f, min( abs( spot.x ), abs( spot.y ) ) )) * step( size * 0.45f, off ) * step( off, size * 1.4f );
				float mark = max( Band( off - size, 0.055f ), cross );
				col = mix( col, Ink, 0.45f * show * Band( off - size, 0.14f ) );
				col = mix( col, Red * flash, 0.95f * show * mark );
			}
			if ( Apart( xz, a, b ) > 0.5f ) continue;
			for ( int end = 0; end < 2; end++ )
			{
				var from = end == 0 ? a : b; var to = meet - from;
				float reach = length( to );
				if ( reach < Ring + 0.4f ) continue;
				var way = to / reach;
				float along = dot( xz - from, way ), across = (xz.x - from.x) * way.y - (xz.y - from.y) * way.x;
				if ( along < Ring + 0.25f || along > reach - size * 0.4f || abs( across ) > 0.42f ) continue;
				float rib = fract( (along + abs( across ) * 1.1f) / 0.7f - Now * (4f + 5f * risk.x) ), chevron = smoothstep( 0.35f, 0.5f, rib ) * (1f - smoothstep( 0.85f, 1f, rib ));
				float lane = 1f - smoothstep( 0.26f, 0.34f, abs( across ) );
				col = mix( col, Ink, 0.3f * show * lane );
				col = mix( col, Red * flash, clamp( show * lane * (0.2f + 0.8f * chevron), 0f, 0.95f ) );
			}
		}
		return col;
	}

	/// <summary>The light an event leaves on the city: a crash's shock running out under it, a wreck's burst, the wave from a pad that took a piece, the dust a burst of speed or a dropped load throws out, a hook's ring.</summary>
	Vector3 Flashes( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		if ( Now - EvAt > 1.3f ) return col;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( what == 0 || what == Bumped || age < 0f || age > 1.2f ) continue;
			var d = xz - new Vector2( ev.x, ev.y );
			float far = length( d );
			if ( far > 9f ) continue;
			if ( what == Crashed || what == Downed )
			{
				float r = what == Crashed ? 7f : 3.2f, lasts = what == Crashed ? 0.9f : 0.7f, fade = max( 1f - age / lasts, 0f );
				col = mix( col, new Vector3( 4.2f, 3.6f, 2.6f ), (what == Crashed ? 0.55f : 0.85f) * (1f - smoothstep( r * 0.3f, r * 0.75f, far )) * max( 1f - age / 0.12f, 0f ) );
				col += Hot * (2.6f * Band( far - r * Ease( age / (what == Crashed ? 0.55f : 0.3f) ), 0.14f + 0.3f * age ) * fade * fade);
				if ( what == Crashed ) col += Hot * (1.2f * Band( far - r * 0.6f * Ease( (age - 0.1f) / 0.5f ), 0.1f + 0.2f * age ) * fade * fade * step( 0.1f, age ));
			}
			else if ( what == Delivered && age < 0.3f )
				col = mix( col, mix( Seat( party, EvIs[e].x ), Cream, 0.35f ) * 3.4f, 0.8f * (1f - smoothstep( SkyTable.Pad - 0.2f, SkyTable.Pad, far )) * (1f - age / 0.3f) );
			else if ( what == Bursted && Sparkle && age < 0.7f )
			{
				float grain = Noise( xz * 3.1f + new Vector2( ev.z * 5f, 0f ) );
				col = mix( col, Dusty + col * 0.35f, clamp( 0.75f * Band( far - 0.7f - 2.6f * Ease( age / 0.5f ), 0.22f + 0.3f * age ) * smoothstep( 0.25f, 0.6f, grain ) * (1f - age / 0.7f), 0f, 0.8f ) );
			}
			else if ( what == Landed && age < 0.6f )
			{
				float fade = 1f - age / 0.6f;
				col = mix( col, Worth( EvIs[e].y ) * 2.2f, 0.9f * Band( far - 0.5f - 1.6f * Ease( age / 0.35f ), 0.08f ) * fade );
				if ( Sparkle ) col = mix( col, Dusty + col * 0.35f, 0.6f * Band( far - 0.3f - 1.1f * Ease( age / 0.5f ), 0.4f ) * fade * Noise( xz * 3.4f ) );
			}
			else if ( what == Hooked && age < 0.4f )
				col = mix( col, mix( Seat( party, EvIs[e].x ), Cream, 0.4f ) * 2.8f, 0.92f * Band( far - Sky.HookReach * (1f - Ease( age / 0.3f )), 0.09f ) * (1f - age / 0.4f) );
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

	static Vector3 Shaded( Vector3 n, Vector3 view, Vector3 skin, float gloss )
	{
		var key = new Vector3( 0.35f, 0.84f, 0.42f );
		float rim = pow( 1f - max( dot( n, view ), 0f ), 3f );
		var light = new Vector3( 0.22f, 0.23f, 0.27f ) * (0.5f + 0.5f * n.y) + new Vector3( 0.95f, 0.9f, 0.82f ) * max( dot( n, key ), 0f );
		return skin * light + new Vector3( 1f, 0.97f, 0.9f ) * (gloss * pow( max( dot( n, (key + view).Normal ), 0f ), 40f )) + new Vector3( 0.1f, 0.12f, 0.17f ) * (rim * 0.4f);
	}

	/// <summary>How a ball of smoke is lit, as a cartoon draws it: a bright side and a dark one with a clean line between, darker at its rim.</summary>
	static float Billow( Vector3 n, Vector3 rd )
	{
		float lit = dot( n, new Vector3( -0.5f, 0.62f, 0.6f ) );
		return (0.42f + 0.4f * smoothstep( -0.05f, 0.1f, lit ) + 0.3f * smoothstep( 0.6f, 0.72f, lit )) * (0.72f + 0.28f * max( -dot( n, rd ), 0f ));
	}

	Vector3 Shower( Vector3 col, Vector3 eye, Vector3 rd, float depth, Vector3 seed, uint id, int count, float fast, float age, float lives, Vector3 tone )
	{
		var hub = seed - eye;
		float pass = dot( hub, rd ), room = 2f + fast * lives * 0.5f;
		if ( dot( hub, hub ) - pass * pass > room * room ) return col;
		for ( int j = 0; j < Loop.Rolled( 20 ); j++ )
		{
			if ( j >= count ) break;
			uint h = Random.Hash( id * 32u + (uint)j, 7u );
			float life = lives * (0.45f + 0.55f * Random.Float( h ));
			if ( age > life ) continue;
			var way = (Random.Direction( h + 1u ) + Up * 0.5f).Normal;
			float speed = fast * (0.4f + 0.9f * Random.Float( h + 2u ));
			var cord = Near( eye, rd, Flung( seed, way, speed, 2.2f, 9f, age ), Flung( seed, way, speed, 2.2f, 9f, max( age - 0.045f, 0f ) ) );
			if ( cord.y > depth ) continue;
			col += mix( new Vector3( 1f, 0.3f, 0.05f ), tone, 1f - age / life ) * (7f * (1f - smoothstep( 0.02f, 0.085f, cord.x )) * (1f - age / life));
		}
		return col;
	}

	/// <summary>A fireball: balls of fire thrown out from a point that swell, cool to black smoke, roll upward and thin away.</summary>
	Vector3 Fireball( Vector3 col, Vector3 eye, Vector3 rd, float depth, Vector3 from, float r, float age, float lasts, int balls, uint id, bool aloft )
	{
		float heat = exp( -age * (aloft ? 2.3f : 4.2f) ), seenAt = depth, seenCover = 0f;
		var seen = Vector3.Zero;
		for ( int j = 0; j < Loop.Rolled( 11 ); j++ )
		{
			if ( j >= balls ) break;
			uint h = Random.Hash( id * 16u + (uint)j, 53u );
			float f1 = Random.Float( h ), f2 = Random.Float( h + 1u ), turn = Tau * (j / (float)balls + 0.3f * f1);
			var way = aloft ? Random.Direction( h + 3u ) : new Vector3( sin( turn ), 0.4f + 0.9f * f2, cos( turn ) ).Normal;
			if ( aloft ) way = new Vector3( way.x, way.y * 0.6f, way.z );
			float away = j == 0 ? 0f : r * (0.25f + 0.5f * f1) * Ease( age / 0.45f ), rise = (0.5f + 1.1f * f2) * age * (1f + 0.25f * age);
			float size = r * (j == 0 ? 0.6f : 0.34f + 0.2f * f1) * Swell( age / 0.16f ) * (1f + 0.22f * age) * (1f - smoothstep( lasts * 0.45f, lasts, age + 0.3f * lasts * f2 ));
			if ( size < 0.03f ) continue;
			var centre = from + way * away + Up * rise + new Vector3( 0.3f, 0f, -0.2f ) * (age * age * 0.4f);
			var to = centre - eye;
			float run = dot( to, rd ), off2 = dot( to, to ) - run * run;
			if ( off2 >= size * size ) continue;
			float t = run - sqrt( size * size - off2 );
			if ( t <= 0f || t >= depth ) continue;
			seenCover = max( seenCover, smoothstep( 0f, 0.14f, 1f - off2 / (size * size) ) );
			if ( t >= seenAt ) continue;
			var n = (rd * t - to) / size;
			float lick = Noise( new Vector2( n.x * 2.2f + n.z * 1.7f + j, n.y * 2.2f - age * 2.5f ) );
			float warm = heat * (j == 0 ? 1.3f : 0.6f + 0.8f * f1) * (0.7f + 0.6f * lick), shade = Billow( n, rd );
			seen = mix( Soot * (0.8f + 0.6f * f2) * shade, Blaze( warm * 1.3f ) * (1f + 5f * warm), clamp( warm * 1.9f, 0f, 1f ) ) + Blaze( 0.5f ) * (0.7f * heat * max( -n.y, 0f ));
			seenAt = t;
		}
		return mix( col, seen, seenCover );
	}

	/// <summary>What a crash throws out: rotor blades spinning flat, panels in the two seats' colours tumbling, each on fire at first, arcing down into the city, bouncing once and lying there.</summary>
	Vector3 Wreckage( Vector3 col, Vector3 eye, Vector3 rd, float depth, Vector3 from, float age, uint id, Vector3 one, Vector3 two )
	{
		var view = rd * -1f;
		float high = from.y - Ground, fade = 1f - smoothstep( 2.6f, 3.1f, age ), nearest = depth;
		for ( int j = 0; j < Loop.Rolled( Bits ); j++ )
		{
			uint h = Random.Hash( id * 16u + (uint)j, 97u );
			float turn = Tau * (j / (float)Bits + 0.4f * Random.Float( h )), up = 2f + 6.5f * Random.Float( h + 1u ), out2 = 2.6f + 5f * Random.Float( h + 2u );
			float lands = (up + sqrt( up * up + 2f * Gravity * (high - 0.12f) )) / Gravity, hits = Gravity * lands - up, up2 = 0.38f * hits, rests = lands + 2f * up2 / Gravity;
			var flat = new Vector3( sin( turn ), 0f, cos( turn ) ) * out2;
			float t = min( age, lands ), t2 = clamp( age - lands, 0f, rests - lands );
			var at = from + flat * (t + 0.45f * t2) + Up * (up * t - 0.5f * Gravity * t * t + up2 * t2 - 0.5f * Gravity * t2 * t2);
			var hub = at - eye;
			float deep = dot( hub, rd ), gap2 = dot( hub, hub ) - deep * deep;
			if ( deep < 0f || gap2 > 2.4f ) continue;
			float spin = min( age, rests ) * (9f + 9f * Random.Float( h + 3u )) + j;
			bool blade = j < 4;
			float burning = Sparkle ? max( 1f - age / (lands + 0.3f), 0f ) : 0f;
			if ( blade )
			{
				var along = new Vector3( sin( spin ), 0.3f * sin( spin * 0.37f + j ), cos( spin ) ).Normal * (0.95f * fade);
				var cord = Near( eye, rd, at - along, at + along );
				if ( cord.y < nearest )
				{
					float wide = 0.075f, edge = 1f - smoothstep( wide * 0.7f, wide, cord.x );
					var skin = mix( new Vector3( 0.07f, 0.07f, 0.08f ), Yellow, step( 0.84f, abs( cord.z * 2f - 1f ) ) ) * (0.6f + 0.6f * (1f - cord.x / wide));
					col = mix( col, skin + Blaze( 0.6f ) * (2.4f * burning), edge );
					if ( edge > 0.5f ) nearest = cord.y;
				}
			}
			else
			{
				var w = new Vector3( sin( spin ) * cos( turn ), cos( spin ), sin( spin ) * sin( turn ) );
				var u = normalize( cross( abs( w.y ) > 0.95f ? new Vector3( 1f, 0f, 0f ) : Up, w ) ); var v = cross( w, u );
				var o = new Vector3( dot( hub, u ), dot( hub, v ), dot( hub, w ) ) * -1f; var d = new Vector3( dot( rd, u ), dot( rd, v ), dot( rd, w ) );
				var radii = new Vector3( 0.4f, 0.28f, 0.07f ) * ((0.7f + 0.6f * Random.Float( h + 4u )) * fade);
				float hit = radii.x > 0.01f ? Strike( o, d, radii ) : -1f;
				if ( hit > 0f && hit < nearest )
				{
					var on = o + d * hit;
					var nl = new Vector3( on.x / (radii.x * radii.x), on.y / (radii.y * radii.y), on.z / (radii.z * radii.z) ).Normal;
					var tint = (j & 1) == 0 ? one : two;
					var skin = mix( tint, new Vector3( 0.05f, 0.05f, 0.05f ), step( on.z, 0f ) * 0.85f + 0.5f * smoothstep( 0.5f, 2f, age ) * step( 0f, on.z ) );
					col = Shaded( u * nl.x + v * nl.y + w * nl.z, view, skin, 0.5f ) + tint * 0.15f + Blaze( 0.6f ) * (1.6f * burning);
					nearest = hit;
				}
			}
			if ( burning > 0f )
			{
				float before = max( t - 0.11f, 0f );
				var tail = Near( eye, rd, at, from + flat * before + Up * (up * before - 0.5f * Gravity * before * before) );
				if ( tail.y < depth ) col += Blaze( 0.75f - 0.5f * tail.z ) * (3.2f * burning * (1f - tail.z) * (1f - smoothstep( 0.03f, 0.13f, tail.x )));
			}
		}
		return col;
	}

	/// <summary>The crash and what comes of it: the white flash, the shock ring in the air, the fireball that rolls into black smoke, the wreckage and the sparks; and where each wreck lands, its smaller burst.</summary>
	Vector3 Crashes( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w;
			float age = Now - ev.z;
			if ( (what != Crashed && what != Downed && what != Bumped) || age < 0f || age > 3.4f ) continue;
			bool big = what == Crashed;
			var from = new Vector3( ev.x, Ground + EvIs[e].w + (what == Downed ? 0.5f : 0f), ev.y );
			if ( what == Bumped )
			{
				if ( age > 0.5f ) continue;
				var knock = Soft( eye, rd, from, 0.5f + 0.9f * Ease( age / 0.08f ), 1f );
				col += new Vector3( 5f, 4.6f, 3.6f ) * (knock.x * knock.x * max( 1f - age / 0.14f, 0f ));
				if ( Sparkle ) col = Shower( col, eye, rd, depth, from, (uint)e + (uint)(ev.z * 31f), 12, 8f, age, 0.5f, Hot );
				continue;
			}
			var hub = from + Up * 1.5f - eye;
			float pass = dot( hub, rd ), room = big ? 5f + 7f * min( age, 1.5f ) : 6f;
			if ( pass < 0f || dot( hub, hub ) - pass * pass > room * room ) continue;
			uint id = (uint)e + (uint)(ev.z * 31f);
			float r = big ? 2.5f : 1.5f;
			if ( age < 0.26f )
			{
				var flash = Soft( eye, rd, from, r * (0.5f + 1.1f * Ease( age / 0.1f )), 1f );
				col += new Vector3( 7f, 5.6f, 3.4f ) * (flash.x * flash.x * (1f - age / 0.26f) * (flash.y < depth + r ? 1f : 0.3f));
				var q = Facing( eye, rd, from ) / (r * (1.2f + 2.4f * Ease( age / 0.12f )));
				float lx = max( 1f - abs( q.x ), 0f ), ly = max( 1f - abs( q.y ), 0f ), star = max( Band( q.x, 0.004f + 0.022f * ly * ly ) * ly * ly, Band( q.y, 0.004f + 0.022f * lx * lx ) * lx * lx );
				col += new Vector3( 6f, 5.4f, 4.4f ) * (star * max( 1f - age / 0.16f, 0f ) * (big ? 1f : 0.5f));
			}
			if ( big && age < 0.7f && abs( rd.y ) > 1e-3f )
			{
				float t = (from.y - eye.y) / rd.y;
				if ( t > 0f && t < depth )
				{
					float far = length( new Vector2( eye.x + rd.x * t - from.x, eye.z + rd.z * t - from.z ) ), fade = 1f - age / 0.7f;
					col += new Vector3( 3f, 2.6f, 2f ) * (Band( far - 0.8f - 6.5f * Ease( age / 0.5f ), 0.1f + 0.25f * age ) * fade * fade);
				}
			}
			if ( !Sparkle ) continue;
			if ( age < (big ? 3.3f : 1.7f) ) col = Fireball( col, eye, rd, depth, from, r, age, big ? 3.3f : 1.7f, big ? 11 : 6, id, big );
			if ( big )
			{
				int one = clamp( (int)EvIs[e].x, 0, Party.Max - 1 ), two = (int)EvIs[e].y;
				if ( age < 3.1f ) col = Wreckage( col, eye, rd, depth, from, age, id, Seat( party, one ), two >= 0 && two < Party.Max ? Seat( party, two ) : new Vector3( 0.5f, 0.5f, 0.52f ) );
				if ( age < 1.1f ) col = Shower( col, eye, rd, depth, from, id, 20, 13f, age, 1.1f, Hot );
			}
			else if ( age < 0.7f ) col = Shower( col, eye, rd, depth, from, id, 14, 9f, age, 0.7f, Hot );
		}
		return col;
	}

	/// <summary>A point of a wreck's smoke where its age has carried it: it rises a little and drifts its own way.</summary>
	Vector4 Curled( Vector4 point )
	{
		float age = Now - point.w;
		var drift = new Vector3( Noise( new Vector2( point.x * 0.4f + point.w, point.z * 0.4f ) ) - 0.5f, 0.45f, Noise( new Vector2( point.z * 0.4f - point.w, point.x * 0.4f + 7f ) ) - 0.5f );
		return new Vector4( new Vector3( point.x, point.y, point.z ) + drift * (1.1f * age), age );
	}

	/// <summary>The thick black smoke a falling wreck leaves down its spiral, on fire where it is newest.</summary>
	Vector3 Thread( Vector3 col, int k, Vector3 eye, Vector3 rd, float depth )
	{
		int n = TrN[k];
		if ( n < 2 ) return col;
		var bound = TrBound[k];
		var hub = new Vector3( bound.x, bound.y, bound.z ) - eye;
		float pass = dot( hub, rd );
		if ( dot( hub, hub ) - pass * pass > bound.w * bound.w ) return col;
		float best = 1f, old = 0f, deep = 0f, lift = 0f;
		var a = Curled( TrPt[k * Pts] );
		for ( int j = 1; j < Loop.Rolled( Pts ); j++ )
		{
			if ( j >= n ) break;
			var b = Curled( TrPt[k * Pts + j] );
			var cord = Near( eye, rd, new Vector3( a.x, a.y, a.z ), new Vector3( b.x, b.y, b.z ) );
			float age = mix( a.w, b.w, cord.z ), wide = 0.34f + 0.42f * age, q = cord.x / wide;
			if ( q < best && age < Hangs ) { best = q; old = age; deep = cord.y; lift = (eye.y + rd.y * cord.y - mix( a.y, b.y, cord.z )) / wide; }
			a = b;
		}
		if ( best >= 1f || deep > depth + 0.3f ) return col;
		var on = eye + rd * deep;
		float puff = Noise( new Vector2( on.x * 2.3f + on.z * 1.8f, on.y * 2.3f + old * 0.7f ) );
		float fade = 1f - smoothstep( Hangs * 0.3f, Hangs, old );
		float cover = clamp( (1f - best * best) * (0.55f + 0.8f * puff) * fade * 1.6f * clamp( (depth - deep) / 0.4f + 1f, 0f, 1f ), 0f, 0.95f );
		var tone = Soot * 1.2f * (0.72f + 0.34f * clamp( lift, -1f, 1f )) * (0.8f + 0.35f * puff);
		tone += Blaze( 0.95f - old * 2f ) * (3f * max( 1f - old * 2.4f, 0f ) * (0.5f + puff));
		return mix( col, tone, cover );
	}

	/// <summary>A wreck: on fire all the way down, and where it lies it burns under a column of black smoke until its seat flies again.</summary>
	Vector3 Wrecks( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f || HelIs[k].y <= 0f ) continue;
			var from = Where( k );
			var hub = from + Up * 2f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 40f ) continue;
			float landed = HelIs[k].w, lain = Now - landed;
			var fire = Soft( eye, rd, from + Up * (landed > 0f ? 0.5f : 0.3f), (landed > 0f ? 0.75f : 1.15f) + 0.25f * sin( Now * 31f + k ), landed > 0f ? 1.3f : 1f );
			if ( fire.x > 0f && fire.y < depth + 0.7f )
			{
				var on = eye + rd * fire.y;
				float lick = Noise( new Vector2( on.x * 3f + on.z * 2f, on.y * 3f - Now * 9f ) );
				col = mix( col, Blaze( fire.x * (0.6f + 0.7f * lick) ) * (1.5f + 4f * fire.x), clamp( fire.x * (0.6f + lick) * 1.4f, 0f, 0.95f ) * (Sparkle ? 1f : 0.6f) );
			}
			if ( !Sparkle || landed <= 0f ) continue;
			float seenAt = depth, seenCover = 0f;
			var seen = Vector3.Zero;
			for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
			{
				float life = fract( lain * 0.45f + j / 6f ), size = 0.3f + 0.8f * sin( life * 3.1416f );
				if ( lain < life / 0.45f ) continue;
				var to = from + new Vector3( 0.45f * sin( life * 5f + j ) + 0.9f * life * life, 0.7f + 4.6f * life, 0.45f * cos( life * 4f + j * 2f ) ) - eye;
				float run = dot( to, rd ), off2 = dot( to, to ) - run * run;
				if ( off2 >= size * size ) continue;
				float t = run - sqrt( size * size - off2 );
				if ( t <= 0f || t >= depth ) continue;
				seenCover = max( seenCover, smoothstep( 0f, 0.14f, 1f - off2 / (size * size) ) );
				if ( t >= seenAt ) continue;
				var n = (rd * t - to) / size;
				seen = mix( Blaze( 0.7f ) * 3f, Soot * 1.2f * Billow( n, rd ), smoothstep( 0.02f, 0.2f, life ) ) + Blaze( 0.5f ) * (0.5f * max( -n.y, 0f ) * (1f - life));
				seenAt = t;
			}
			col = mix( col, seen, seenCover * 0.94f );
		}
		return col;
	}

	/// <summary>What hangs between things: the thin line from a helicopter to its shadow, a carried piece's cable and hook, a hook going down to a waiting piece, the streaks behind a burst of speed, the red thread between two about to touch.</summary>
	Vector3 Lines( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f || HelIs[k].y > 0f ) continue;
			var c = Where( k );
			var hub = c - Up * 3f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 90f ) continue;
			var tint = Seat( party, k );
			bool own = k == ViewSeat;
			int piece = (int)floor( HelIs[k].x + 0.5f ) - 1;
			if ( own || piece >= 0 )
			{
				var cord = Near( eye, rd, c - Up * 0.4f, new Vector3( c.x, Ground, c.z ) );
				if ( cord.y < depth ) col = mix( col, tint * 1.5f, (own ? 0.6f : 0.4f) * (1f - smoothstep( 0.015f, 0.055f, cord.x )) * step( 0.35f, fract( cord.z * 14f - Now * 0.8f ) ) );
			}
			if ( piece >= 0 && piece < Sky.Cargos )
			{
				var load = new Vector3( Cg[piece].x, Ground + Cg[piece].y + SkyCargo.Slings, Cg[piece].z ); var top = c - Up * Sky.RopeDrop;
				var cord = Near( eye, rd, top, load );
				if ( cord.y < depth + 0.1f && cord.x < 0.2f )
				{
					float wide = 0.075f, long2 = length( load - top ), strand = step( 0.5f, fract( cord.z * long2 * 7f + cord.x / wide * 0.5f ) );
					col = mix( col, Ink, 0.5f * (1f - smoothstep( wide, wide + 0.06f, cord.x )) );
					col = mix( col, mix( new Vector3( 0.2f, 0.19f, 0.17f ), new Vector3( 0.78f, 0.74f, 0.62f ), strand ) * (1.15f - 0.6f * cord.x / wide), 1f - smoothstep( wide * 0.75f, wide, cord.x ) );
				}
				var hook = Soft( eye, rd, load + (top - load).Normal * 0.12f, 0.19f, 1f );
				if ( hook.x > 0f && hook.y < depth + 0.1f )
				{
					col = mix( col, Ink, smoothstep( 0f, 0.25f, hook.x ) );
					col = mix( col, Yellow * (0.7f + 0.9f * hook.x), smoothstep( 0.25f, 0.4f, hook.x ) );
				}
			}
			float got = HelAux[k].x;
			int over = (int)HelAux[k].y - 1;
			if ( over >= 0 && over < Sky.Cargos && got > 0.01f )
			{
				var load = new Vector3( Cg[over].x, Ground + Cg[over].y + SkyCargo.Slings, Cg[over].z ); var top = c - Up * Sky.RopeDrop; var tip = mix( top, load, Ease( got ) );
				var cord = Near( eye, rd, top, tip );
				if ( cord.y < depth + 0.1f ) col = mix( col, mix( Cream, tint, 0.3f ) * 1.5f, 0.95f * (1f - smoothstep( 0.03f, 0.065f, cord.x )) );
				var hook = Soft( eye, rd, tip, 0.17f, 1f );
				if ( hook.x > 0f && hook.y < depth + 0.1f ) col = mix( col, Yellow * (0.8f + hook.x), smoothstep( 0.1f, 0.35f, hook.x ) );
			}
			float burst = Now - HelGo[k].w;
			if ( burst >= 0f && burst < Sky.BurstSeconds + 0.3f )
			{
				var vel = new Vector3( HelGo[k].x, 0f, HelGo[k].z );
				var way = dot( vel, vel ) > 0.5f ? vel.Normal : new Vector3( sin( Hel[k].w ), 0f, cos( Hel[k].w ) );
				var side = new Vector3( way.z, 0f, -way.x );
				float live = 1f - smoothstep( Sky.BurstSeconds, Sky.BurstSeconds + 0.3f, burst ), reach = 4.2f * Ease( burst / 0.12f );
				for ( int j = 0; j < 4; j++ )
				{
					var start = c + side * ((j - 1.5f) * 0.36f) + Up * (0.25f + 0.2f * (j & 1)) - way * 0.5f;
					var cord = Near( eye, rd, start, start - way * (reach * (0.6f + 0.13f * j)) );
					if ( cord.y > depth ) continue;
					col += mix( Cream, tint, 0.25f ) * (2.2f * live * (1f - cord.z) * (1f - cord.z) * (1f - smoothstep( 0.02f, 0.07f + 0.05f * cord.z, cord.x )));
				}
				if ( Sparkle )
				{
					var wash = Soft( eye, rd, c - way * (0.8f + 3f * burst), 0.7f + 2.4f * burst, 0.6f );
					if ( wash.y < depth ) col = mix( col, Dusty + col * 0.5f, clamp( 0.35f * wash.x * live, 0f, 0.5f ) );
				}
			}
			float grace = HelAux[k].w - Now;
			if ( grace > 0f )
			{
				float r = 1.25f + 0.08f * sin( Now * 9f ), fade = smoothstep( 0f, 0.4f, grace );
				var to = c + Up * 0.4f - eye;
				float run = dot( to, rd ), miss2 = dot( to, to ) - run * run;
				if ( miss2 < r * r )
				{
					float t = run - sqrt( r * r - miss2 );
					var n = (rd * t - to) / r;
					float edge = pow( 1f - max( -dot( n, rd ), 0f ), 2.4f ), net = Band( fract( n.y * 3f - Now * 1.4f ) - 0.5f, 0.09f );
					col += mix( tint, Cream, 0.4f ) * ((2.3f * edge + 0.8f * net + 0.08f) * fade * (0.75f + 0.25f * sin( Now * 14f )) * (t < depth + 1.5f ? 1f : 0.3f));
				}
			}
		}
		return col;
	}

	/// <summary>A column of light: how bright a ray finds it, a hard core in a soft halo, dimmer behind what stands in front.</summary>
	static float Column( Vector3 eye, Vector3 rd, float depth, Vector3 foot, float tall, float wide, out float along )
	{
		var cord = Near( eye, rd, foot, foot + Up * tall );
		along = cord.z;
		float q = cord.x / wide, seen = cord.y < depth ? 1f : 0.3f;
		return ((1f - smoothstep( 0.5f, 1f, q )) * 0.75f + 0.5f * exp( -q * q * 0.22f )) * seen * (1f - cord.z * cord.z);
	}

	/// <summary>The lights that stand in the air: a waiting piece's column in the colour of its worth, sparkling for the best; the thin one over where the next will turn up; a falling piece's streak; each pad's glow, strong for a carrier's own; the spires' red lamps.</summary>
	Vector3 Beacons( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		float along;
		for ( int i = 0; i < Loop.Rolled( Sky.Cargos ); i++ )
		{
			var c = Cg[i]; var about = CgIs[i];
			int state = (int)floor( c.w + 0.5f );
			float left = about.z - Now;
			if ( state == Sky.Slung || state == Sky.NoCargo ) continue;
			var foot = new Vector3( c.x, Ground, c.z );
			var hub = foot + Up * 4.5f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 36f ) continue;
			var tone = Worth( about.w );
			if ( c.y > 0.2f )
			{
				var cord = Near( eye, rd, foot + Up * (c.y + 0.5f), foot + Up * (c.y + 3.2f) );
				if ( cord.y < depth ) col += tone * (1.6f * (1f - cord.z) * (1f - smoothstep( 0.05f, 0.22f + 0.1f * cord.z, cord.x )));
			}
			if ( state == Sky.Falling || !Glowing ) continue;
			if ( left > 0f )
			{
				float part = 1f - clamp( left / Lead, 0f, 1f );
				col += tone * (0.55f * (0.3f + 0.7f * part) * Column( eye, rd, depth, foot, 9f, 0.14f, out along ) * (0.7f + 0.3f * sin( Now * (6f + 14f * part) )));
				continue;
			}
			float beat = 0.8f + 0.2f * sin( Now * 4.2f + i * 2f ), beam = Column( eye, rd, depth, foot + Up * 0.3f, 8.5f, 0.2f + 0.05f * about.w, out along );
			col += tone * (beam * beat * (0.7f + 0.22f * about.w) * (0.85f + 0.15f * sin( along * 26f - Now * 7f )));
			if ( about.w < 2.5f || !Sparkle ) continue;
			for ( int j = 0; j < Loop.Rolled( 9 ); j++ )
			{
				uint h = Random.Hash( (uint)(i * 16 + j), 11u );
				float life = fract( Now * (0.35f + 0.3f * Random.Float( h )) + Random.Float( h + 1u ) ), turn = Tau * Random.Float( h + 2u ) + Now * 1.3f, wide = 0.35f + 0.5f * Random.Float( h + 3u );
				var q = Facing( eye, rd, foot + new Vector3( sin( turn ) * wide, 0.4f + 6.5f * life, cos( turn ) * wide ) ) / (0.26f * sin( life * 3.1416f ) + 0.02f);
				float star = max( Band( q.x, 0.09f ) * max( 1f - abs( q.y ), 0f ), Band( q.y, 0.09f ) * max( 1f - abs( q.x ), 0f ) );
				col += mix( Yellow, Cream, 0.5f ) * (3.2f * star * sin( life * 3.1416f ));
			}
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( HelIs[k].z < 0.5f || !Glowing ) continue;
			var pad = Sky.TowerAt( k );
			var foot = new Vector3( pad.x, Ground + SkyTable.Altitude, pad.y );
			var hub = foot + Up * 2f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 16f ) continue;
			bool carrying = HelIs[k].x > 0.5f && HelIs[k].y <= 0f;
			float beam = Column( eye, rd, depth, foot, carrying ? 5f : 2.4f, carrying ? 0.5f : 0.3f, out along );
			col += Seat( party, k ) * (beam * (carrying ? 0.75f + 0.3f * sin( Now * 7f ) : 0.2f));
		}
		if ( !Glowing ) return col;
		for ( int s = 0; s < Loop.Rolled( SkyTable.Spires ); s++ )
		{
			var lamp = new Vector3( SkyTable.SpireX[s], Ground + (s == 0 ? SpireTops.x : s == 1 ? SpireTops.y : s == 2 ? SpireTops.z : s == 3 ? SpireTops.w : SpireTop) + 0.12f, SkyTable.SpireZ[s] );
			float blink = smoothstep( 0.5f, 0.56f, fract( Now * 0.7f + s * 0.31f ) ) * (1f - smoothstep( 0.86f, 0.98f, fract( Now * 0.7f + s * 0.31f ) ));
			var core = Soft( eye, rd, lamp, 0.5f, 1f );
			if ( core.x <= 0f || core.y > depth + 0.6f ) continue;
			col += new Vector3( 3.2f, 0.12f, 0.08f ) * ((0.25f + 0.75f * blink) * (pow( core.x, 8f ) * 2.6f + 0.22f * core.x * core.x * blink));
		}
		return col;
	}

	/// <summary>A piece brought home: a burst of light off the pad, confetti in the seat's colours thrown up and fluttering down, and what it was worth rising over it.</summary>
	Vector3 Cheers( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Delivered || age < 0f || age > 1.9f ) continue;
			var from = new Vector3( ev.x, Ground + EvIs[e].w + 0.3f, ev.y );
			var hub = from + Up * 2.5f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 50f ) continue;
			var tint = Seat( party, EvIs[e].x ); var bright = mix( tint, Cream, 0.35f );
			if ( age < 0.4f )
			{
				var flash = Soft( eye, rd, from + Up * 0.6f, 1.2f + 1.6f * Ease( age / 0.15f ), 1f );
				col += bright * ((Glowing ? 3.4f : 1.4f) * flash.x * flash.x * exp( -age * 10f ));
			}
			if ( Sparkle && age < 1.6f )
			{
				uint id = (uint)e + (uint)(ev.z * 31f);
				for ( int j = 0; j < Loop.Rolled( 18 ); j++ )
				{
					uint h = Random.Hash( id * 32u + (uint)j, 19u );
					float life = 0.9f + 0.7f * Random.Float( h );
					if ( age > life ) continue;
					var way = (Random.Direction( h + 1u ) * 0.7f + Up).Normal;
					var at = Flung( from, way, 6f + 7f * Random.Float( h + 2u ), 2.6f, 4.5f, age ) + new Vector3( sin( age * 7f + j ), 0f, cos( age * 6f + j * 2f ) ) * (0.12f * age);
					var q = Facing( eye, rd, at );
					float flip = abs( sin( age * (9f + 6f * Random.Float( h + 3u )) + j ) ), size = 0.11f;
					if ( abs( q.x ) > size || abs( q.y ) > size * (0.25f + 0.75f * flip) || dot( at - eye, rd ) > depth ) continue;
					int hue = (int)(Random.Float( h + 4u ) * 4f);
					col = (hue == 0 ? Cream : hue == 1 ? Yellow : hue == 2 ? tint * 1.3f : mix( tint, Pink, 0.5f )) * (1.3f + 1.2f * flip) * (1f - 0.5f * smoothstep( life - 0.3f, life, age ));
				}
			}
			if ( age > 0.08f && age < 1.8f )
			{
				float up = (age - 0.08f) / 1.72f;
				var q = Facing( eye, rd, from + Up * (1.9f + 2.6f * Ease( up )) ) / (1.9f * Swell( (age - 0.08f) / 0.18f ));
				if ( abs( q.x ) < 1.6f && abs( q.y ) < 0.75f )
				{
					var mark = Plus( (int)floor( EvIs[e].y + 0.5f ), q );
					float fade = 1f - smoothstep( 0.72f, 1f, up );
					col = mix( col, Ink, mark.y * fade );
					col = mix( col, mix( tint, Cream, 0.2f ) * 2.3f, mark.x * fade );
				}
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
		bool sky = px.Depth > 1e29f;
		float depth = sky ? 1e6f : px.Depth * Isl.Inch;
		var col = px.Color.Rgb;
		if ( !sky )
		{
			var p = eye + rd * depth;
			float y = p.y - Ground;
			if ( y > -0.8f && y < 13.5f && abs( p.x ) < Span + 8f && abs( p.z ) < Span + 8f )
			{
				var surface = Scene.Albedo.Sample( px.Uv );
				var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( surface.a >= 0.5f && normal.Length > 0.5f )
				{
					var n = normal.Normal;
					if ( GlowCount > 0 ) col += Lit( p, n, surface.Rgb );
					if ( n.y > 0.5f && y < SkyTable.Altitude + 0.4f && abs( p.x ) < Span && abs( p.z ) < Span )
					{
						var xz = new Vector2( p.x, p.z );
						bool low = y < SkyTable.Altitude - 0.6f;
						if ( low ) col = Scorch( col, xz );
						if ( low && Freighted ) col = Freight( col, xz, y );
						col = Pads( col, xz );
						col = Shadows( col, xz, y );
						col = Flashes( col, xz );
					}
				}
			}
		}
		col = Beacons( col, eye, rd, depth );
		float level = abs( rd.y ) > 1e-3f ? (Ground + SkyTable.Altitude + 0.25f - eye.y) / rd.y : -1f;
		if ( level > 0f )
		{
			var over = new Vector2( eye.x + rd.x * level, eye.z + rd.z * level );
			if ( abs( over.x ) < Span && abs( over.y ) < Span )
			{
				var marked = Courses( col, over );
				if ( Perilous ) marked = Perils( marked, over );
				if ( Now - EvAt < 1.1f ) marked = Waves( marked, over );
				col = mix( col, marked, level < depth ? 1f : 0.3f );
			}
		}
		if ( Now - BangAt < 3.5f ) col = Crashes( col, eye, rd, depth );
		if ( Sparkle && Threads > 0 )
			for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ ) col = Thread( col, k, eye, rd, depth );
		if ( Downs > 0 ) col = Wrecks( col, eye, rd, depth );
		col = Lines( col, eye, rd, depth );
		if ( Now - EvAt < 2f ) col = Cheers( col, eye, rd, depth );
		if ( EndAt > 0f && Glowing )
		{
			float gone = Now - EndAt;
			col = mix( col, new Vector3( 3.2f, 3f, 2.7f ), 0.92f * smoothstep( 0.5f, 1.05f, gone ) * exp( -max( gone - 1.05f, 0f ) * 2.4f ) );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
