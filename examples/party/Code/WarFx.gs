using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything that flies or burns over the war room's table, drawn from the War's ledgers and never changing them.
/// Each frame the seats, the shots and the blasts are copied into this component's own tables (or staged by the Test
/// fields, for pictures), and what changed since the last frame becomes an event. The shots are ray-traced bodies with
/// a shadow under them: the finned bomb in its firer's band, the shell's tracer, the missile on its flame and the
/// rocket's streak, a smoke thread behind each that hangs and curls. The table says where each will land: a bomb's
/// hard shadow and the ring of its true blast, a shell's ring from the moment it is fired, hatched for the barrage,
/// each filling as its time runs out; red if it can kill the kind the player is now, calm if it cannot, dashed in
/// both when a change would turn that round. A lock closes a bracket round its plane, a tank's range walks out along
/// its gun, a plane throws its shadow and its bomb sight. Blasts throw a fireball, earth and clods, light the room
/// and leave their craters in a map of the table that lasts the round, with the tanks' tracks. A seat put out goes by
/// its kind, a change flashes, and a change that turns a blast harmless raises a shield. PARTICLES and PARTY LIGHTS
/// in the effects panel (F1) switch the show; every ring, shadow, bracket and marker always draws.
/// </summary>
[Title( "War effects" ), Category( "Party" ), Icon( "flare" ), Order( 98 )]
public sealed class WarFx : GpuComponent
{
	public const int Flying = 20, Bangs = 16, Events = 12, Glows = 6, Trails = 14, Pts = 18, Wake = 8, Staging = 5;
	public const int Side = 256, Texels = Side * Side;
	public const int Changed = 1, Shielded = 2, Wrecked = 3;
	public const int Crash = 5, Smoulder = 6;
	public const float Tau = 6.2831853f, Span = 14.5f, Every = 0.11f, WakeEvery = 0.12f, Cycle = 3.2f, JetFalls = 1.15f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.035f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Calm = new Vector3( 0.42f, 0.95f, 0.86f );
	static readonly Vector3 Red = new Vector3( 2.7f, 0.06f, 0.05f );
	static readonly Vector3 Hot = new Vector3( 1f, 0.82f, 0.42f );
	static readonly Vector3 Yellow = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Sand = new Vector3( 0.42f, 0.35f, 0.25f );
	static readonly Vector3 Earth = new Vector3( 0.2f, 0.145f, 0.09f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: one of each shot is staged in a loop without the rules, a bomb, a shell, a missile, a rocket and a barrage shell, each ending in its blast.</summary>
	[Property] public int TestShots { get; set; }
	/// <summary>For pictures: every this many seconds a blast goes off, each weapon in turn, round the table (0: never).</summary>
	[Property] public float TestBlast { get; set; }
	/// <summary>For pictures: the seats are posed without the rules, soldiers running, tanks rolling and winding up, planes circling.</summary>
	[Property] public bool TestUnits { get; set; }
	/// <summary>For pictures, with TestUnits: seat 3 builds a lock on seat 2's plane, over and over.</summary>
	[Property] public bool TestLock { get; set; }
	/// <summary>For pictures, with TestUnits: every this many seconds the next seat changes kind, every other one under a blast its new kind shrugs off (0: never).</summary>
	[Property] public float TestChange { get; set; }
	/// <summary>For pictures: the barrage has closed to this radius (0: as the War says).</summary>
	[Property] public float TestFront { get; set; }
	/// <summary>For pictures, with TestUnits: every this many seconds the next seat is put out as the kind it is (0: never).</summary>
	[Property] public float TestOut { get; set; }
	/// <summary>For pictures: the Clock at which the table goes (0: as the match says).</summary>
	[Property] public float TestEnd { get; set; }
	/// <summary>For pictures: the kind the rings are coloured for, and seat 0's kind with TestUnits (-1: as the War says).</summary>
	[Property] public int TestKind { get; set; } = -1;
	[Property, Range( 0f, 4f )] public float BlastLight { get; set; } = 1f;

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Was;
	[Local] public float Ground;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Clearing;
	[Local] public bool Tracking;
	[Local] public int CharCount;
	[Local] public float CharUntil;
	[Local] public int ViewSeat;
	[Local] public int ViewKind;
	[Local] public float ViewFree;
	[Local] public float FrontAt;
	[Local] public bool FrontOn;
	[Local] public int ShCount;
	[Local] public bool Aloft;
	[Local] public int BangNext;
	[Local] public float BangAt;
	[Local] public int EvNext;
	[Local] public float EvAt;
	[Local] public int GlowCount;
	[Local] public int Threads;
	[Local] public float PathAt;
	[Local] public float WakeAt;
	[Local] public float EndAt;
	[Local, Size( Party.Max )] public Vector4[] Units;        // x, height above the floor, z, heading
	[Local, Size( Party.Max )] public Vector4[] UnitsGo;      // velocity, 1 while it holds its fire key
	[Local, Size( Party.Max )] public Vector4[] Forms;        // kind, Clock it changed, the kind before, 1 = in the round
	[Local, Size( Party.Max )] public Vector4[] Aims;
	[Local, Size( Party.Max )] public Vector4[] Seen;         // Clock of the change seen, Clock of the fate seen, the kind seen
	[Local, Size( Party.Max )] public Vector4[] Hunted;       // how far a lock on it has got, the seat locking, 1 = a missile is after it
	[Local, Size( Party.Max )] public Vector4[] Chase;        // where the missile after it last was, 1 = one was after it a frame ago
	[Local, Size( Party.Max )] public Vector4[] Track;       // a tank's tracks this frame: from x, z, to x, z
	[Local, Size( Party.Max )] public Vector4[] TrackWay;     // its heading x, z, 1 = rolling
	[Local, Size( Party.Max * Wake )] public Vector4[] Wk;    // where each seat was, newest first: x, height, z, Clock
	[Local, Size( Flying )] public Vector4[] Sh;              // a shot in the air: x, height, z, weapon
	[Local, Size( Flying )] public Vector4[] ShGo;            // velocity, Clock fired
	[Local, Size( Flying )] public Vector4[] ShIs;            // firer, target + 1, Clock it lands, the height it bursts at
	[Local, Size( Flying )] public Vector4[] ShAxis;          // the way its nose points, its roll
	[Local, Size( Flying )] public Vector4[] ShLand;          // where it lands x, z, the blast's radius, 1 a bomb, 2 a shell, 3 the barrage's (0: no landing)
	[Local, Size( War.Blasts )] public float[] BangSeen;
	[Local, Size( Bangs )] public Vector4[] Bang;             // x, z, Clock, weapon (Crash: a wreck coming down, Smoulder: a wreck's scorch)
	[Local, Size( Bangs )] public Vector4[] BangIs;           // firer, radius, height above the floor
	[Local, Size( Events )] public Vector4[] Ev;              // x, z, Clock, what
	[Local, Size( Events )] public Vector4[] EvIs;            // the seat, two numbers of its own, the height it happened at
	[Local, Size( Events )] public Vector4[] EvGo;            // a wreck: its velocity and heading; a shield: the way to the blast
	[Local, Size( Glows )] public Vector4[] Glow;             // a flash's light: x, y, z, reach
	[Local, Size( Glows )] public Vector4[] GlowTint;
	[Local, Size( Trails )] public Vector4[] Tr;              // whose (a shot's slot + 1, minus an event's), the Clock that names it, its style, Clock it was last fed
	[Local, Size( Trails )] public Vector4[] TrBound;
	[Local, Size( Trails )] public int[] TrN;
	[Local, Size( Trails * Pts )] public Vector4[] TrPt;      // newest first: x, y, z, Clock laid
	[Buffer( Texels )] public float[] Scar;
	[Buffer( Texels )] public float[] Rut;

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
	static float Slab( Vector3 o, Vector3 d, Vector3 mid, Vector3 size, out Vector3 n )
	{
		float ix = 1f / (abs( d.x ) > 1e-5f ? d.x : 1e-5f), iy = 1f / (abs( d.y ) > 1e-5f ? d.y : 1e-5f), iz = 1f / (abs( d.z ) > 1e-5f ? d.z : 1e-5f);
		float ax = (mid.x - size.x - o.x) * ix, bx = (mid.x + size.x - o.x) * ix, ay = (mid.y - size.y - o.y) * iy, by = (mid.y + size.y - o.y) * iy, az = (mid.z - size.z - o.z) * iz, bz = (mid.z + size.z - o.z) * iz;
		float lx = min( ax, bx ), ly = min( ay, by ), lz = min( az, bz );
		float lo = max( lx, max( ly, lz ) ), hi = min( max( ax, bx ), min( max( ay, by ), max( az, bz ) ) );
		n = lo == lx ? new Vector3( -sign( d.x ), 0f, 0f ) : lo == ly ? new Vector3( 0f, -sign( d.y ), 0f ) : new Vector3( 0f, 0f, -sign( d.z ) );
		return lo < hi && lo > 0f ? lo : -1f;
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
	bool Crossed( float t ) => Was < t && Now >= t;
	static Vector3 Seat( Party party, float owner ) { var tint = party.Tint[clamp( (int)owner, 0, Party.Max - 1 )]; return owner < -0.5f ? Cream : new Vector3( tint.x, tint.y, tint.z ); }
	static float Hangs( int style ) => style == War.Missile ? 2.1f : style == War.Rocket ? 0.9f : style == Crash ? 3f : 0.8f;
	static float Reach( int weapon ) => weapon == War.Bomb ? War.BombBlast : weapon == War.Shell ? War.ShellBlast : weapon == Crash ? 1.5f : 1.3f;

	/// <summary>What a landing's ring is drawn in for whoever plays: red if the weapon can kill the kind they are now, calm if not, and the other of the two where a change in time would turn it round. With nobody playing, the firer's colour.</summary>
	Vector3 Tone( Party party, Vector4 shot, Vector4 about, bool burst, out Vector3 other, out float split, out float deadly )
	{
		if ( ViewKind < 0 )
		{
			var plain = about.x < -0.5f ? new Vector3( 2.2f, 0.45f, 0.06f ) : Seat( party, about.x ) * 1.7f;
			other = plain; split = 0f; deadly = 0.6f;
			return plain;
		}
		bool now = Harms( shot, about, burst, ViewKind ), then = Harms( shot, about, burst, War.Next( ViewKind ) );
		other = then ? Red : Calm; split = now != then && ViewFree <= about.z ? 1f : 0f; deadly = now ? 1f : 0f;
		return now ? Red : Calm;
	}

	/// <summary>Whether a shot could put out whoever plays, were they of that kind: a burst by the War's own rule (its weapon, the barrage sparing nobody, only those at its height), a missile only the one it is after, a shot on its line the kinds its weapon kills, but for its firer.</summary>
	bool Harms( Vector4 shot, Vector4 about, bool burst, int kind )
	{
		int weapon = (int)shot.w;
		if ( burst ) return Blows( weapon, about.x, about.w, kind, kind == War.Plane ? War.Altitude : 0f );
		if ( (int)floor( about.x + 0.5f ) == ViewSeat ) return false;
		if ( weapon == War.Missile && about.y > 0.5f ) return (int)floor( about.y + 0.5f ) - 1 == ViewSeat && kind == War.Plane;
		return War.Kills( weapon, kind );
	}

	void Emit( int what, Vector4 unit, Vector4 go, float seat, float a, float b )
	{
		Ev[EvNext] = new Vector4( unit.x, unit.z, Now, what );
		EvIs[EvNext] = new Vector4( seat, a, b, unit.y );
		EvGo[EvNext] = go;
		EvNext = (EvNext + 1) % Events; EvAt = Now;
	}

	/// <summary>A blast newly seen: it joins the ones being drawn, burns its crater, and any seat it reaches that a change within the last moments made safe from it gets its shield.</summary>
	void Burst( Vector4 blast, Vector4 about )
	{
		int weapon = (int)blast.w;
		float r = about.y > 0.05f ? about.y : Reach( weapon ), high = about.z < -30f ? about.z - Ground : about.z;
		Bang[BangNext] = blast; BangIs[BangNext] = new Vector4( about.x, r, high, about.w );
		BangNext = (BangNext + 1) % Bangs; BangAt = Now; CharUntil = Now + 0.3f;
		if ( weapon != War.Bomb && weapon != War.Shell ) return;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var form = Forms[k]; var unit = Units[k];
			int before = (int)form.z;
			if ( form.w < 0.5f || form.y <= 0f || blast.z - form.y > 0.4f + War.ChangeSeconds || blast.z < form.y - 0.05f ) continue;
			if ( Blows( weapon, about.x, high, (int)form.x, unit.y ) || !Blows( weapon, about.x, high, before, before == War.Plane ? War.Altitude : 0f ) ) continue;
			var off = new Vector2( blast.x - unit.x, blast.y - unit.z );
			if ( length( off ) > r + 0.5f ) continue;
			Emit( Shielded, unit, new Vector4( off.x, high - unit.y, off.y, 0f ), k, weapon, 0f );
		}
	}

	/// <summary>The War's rule for who a burst takes: those at its height, of the kinds its weapon kills; the barrage's everyone.</summary>
	static bool Blows( int weapon, float owner, float high, int kind, float stands ) => abs( stands - high ) <= War.Reaches && (owner < -0.5f || War.Kills( weapon, kind ));

	/// <summary>One more point of a smoke thread: the thread of this owner if it has one, else a free one.</summary>
	void Feed( float owner, float stamp, int style, Vector3 at, bool shift )
	{
		int slot = -1, free = -1;
		for ( int t = 0; t < Trails; t++ )
		{
			if ( TrN[t] > 0 && Tr[t].x == owner && Tr[t].y == stamp ) slot = t;
			else if ( TrN[t] == 0 && free < 0 ) free = t;
		}
		var point = new Vector4( at.x, Ground + at.y, at.z, Now );
		if ( slot < 0 )
		{
			if ( free < 0 ) return;
			Tr[free] = new Vector4( owner, stamp, style, Now ); TrN[free] = 2;
			TrPt[free * Pts] = point; TrPt[free * Pts + 1] = point;
			return;
		}
		int n = TrN[slot];
		if ( shift )
		{
			for ( int j = Pts - 1; j > 0; j-- ) TrPt[slot * Pts + j] = TrPt[slot * Pts + j - 1];
			n = min( n + 1, Pts );
		}
		TrPt[slot * Pts] = point; TrN[slot] = n;
		Tr[slot] = new Vector4( owner, stamp, style, Now );
	}

	/// <summary>Where a jet put out is on its way down: the path WarUnit flies its wreck along.</summary>
	static Vector3 FallAt( Vector4 ev, Vector4 about, Vector4 go, float age )
	{
		float f = clamp( age / JetFalls, 0f, 1f ), far = War.PlaneSpeed * 0.5f * JetFalls * f, way = go.w + 1.2f * f, edge = WarTable.Half - 2.5f;
		return new Vector3( clamp( ev.x + sin( way ) * far, -edge, edge ), max( about.w, 1f ) * (1f - f * f) + 0.4f * f, clamp( ev.y + cos( way ) * far, -edge, edge ) );
	}

	/// <summary>For pictures: seat k as the Test fields pose it.</summary>
	void Posed( int k, out Vector4 form, out Vector4 unit, out Vector4 go, out Vector4 aim, out Vector4 fate, out bool alive )
	{
		int turns = 0;
		float turnedAt = 0f;
		if ( TestChange > 0f )
		{
			int beat = (int)floor( Now / TestChange );
			if ( beat >= k ) { turns = (beat - k) / Party.Max + 1; turnedAt = (beat - (beat - k) % Party.Max) * TestChange; }
		}
		int kind = ((k == 0 && TestKind >= 0 ? TestKind : k % 3) + turns) % 3;
		var home = War.SpawnAt( k );
		float fast = kind == War.Plane ? War.PlaneSpeed : kind == War.Tank ? War.TankSpeed : War.SoldierSpeed, wide = kind == War.Plane ? 8f : kind == War.Tank ? 3.8f : 2.6f;
		float a = fast / wide * Now + k * 0.8f;
		var mid = kind == War.Plane ? Vector2.Zero : home * 0.7f;
		form = new Vector4( kind, turnedAt, (kind + 2) % 3, turnedAt + War.ChangeCooldown );
		unit = new Vector4( mid.x + sin( a ) * wide, kind == War.Plane ? War.Altitude : 0f, mid.y + cos( a ) * wide, a + 1.5708f );
		go = new Vector4( cos( a ) * fast, 0f, -sin( a ) * fast, 0f );
		aim = Vector4.Zero;
		if ( kind == War.Tank ) aim = new Vector4( fract( Now * 0.45f + k * 0.3f ), 0f, 0f, 0f );
		else if ( TestLock && k == 3 ) aim = new Vector4( clamp( fract( Now / 2.4f ) * 1.5f, 0f, 1f ), 3f, 0f, 0f );
		fate = Vector4.Zero; alive = true;
		if ( TestOut > 0f && k > 0 )
		{
			int beat = (int)floor( Now / TestOut ), since = beat - (k - 1);
			if ( since >= 0 )
			{
				float at = (beat - since % 7) * TestOut;
				if ( Now - at < 2.5f ) { fate = new Vector4( max( at, 0.01f ), kind == War.Plane ? War.Missile : kind == War.Tank ? War.Bomb : War.Shell, 0f, kind ); alive = false; }
			}
		}
	}

	/// <summary>For pictures: the staged shot in slot i, as the War would have it.</summary>
	void Staged( int i, out Vector4 shot, out Vector4 go, out Vector4 about, out Vector4 to )
	{
		float turn = floor( Now / Cycle ) * Cycle, t = Now - turn;
		shot = Vector4.Zero; go = Vector4.Zero; about = Vector4.Zero;
		to = i == 0 ? new Vector4( 0.52f, 0f, 5.98f, War.BombBlast ) : i == 1 ? new Vector4( -2f, 0f, -3f, War.ShellBlast ) : i == 4 ? new Vector4( -9f, TestShots > 1 ? War.Altitude : 0f, -8.5f, War.BarrageBlast ) : Vector4.Zero;
		if ( i == 0 )
		{
			float age = t - 0.3f, part = age / War.BombFalls;
			if ( age < 0f || part > 1f ) return;
			var way = new Vector2( 0.944f, 0.33f ) * War.PlaneSpeed;
			shot = new Vector4( -8f + way.x * age, War.Altitude * (1f - part * part), 3f + way.y * age, War.Bomb );
			go = new Vector4( way.x, -2f * War.Altitude * part / War.BombFalls, way.y, turn + 0.3f ); about = new Vector4( 1f, 0f, turn + 0.3f + War.BombFalls, 0f );
		}
		else if ( i == 1 )
		{
			float age = t - 0.2f, part = age / 0.78f;
			if ( age < 0f || part > 1f ) return;
			var way = new Vector2( -0.857f, 0.514f ) * War.ShellSpeed;
			shot = new Vector4( 8f + way.x * age, 1.4f * (1f - part) + 12f * part * (1f - part), -9f + way.y * age, War.Shell );
			go = new Vector4( way.x, (-1.4f + 12f * (1f - 2f * part)) / 0.78f, way.y, turn + 0.2f ); about = new Vector4( 2f, 0f, turn + 0.98f, 11.66f );
		}
		else if ( i == 2 )
		{
			float age = t - 0.1f, part = age / 2.3f;
			if ( age < 0f || part > 1f ) return;
			float a = -1f + 2.4f * part, fast = 9f * 2.4f / 2.3f, high = 1.3f + 3.7f * smoothstep( 0f, 0.6f, part );
			shot = new Vector4( -1f + sin( a ) * 9f, high, 1f + cos( a ) * 9f, War.Missile );
			go = new Vector4( cos( a ) * fast, part < 0.6f ? 2.6f : 0f, -sin( a ) * fast, turn + 0.1f ); about = new Vector4( 3f, 3f, turn + 0.1f + War.MissileLives, 0f );
		}
		else if ( i == 3 )
		{
			float age = t - 0.5f;
			if ( age < 0f || age > 0.75f ) return;
			var way = new Vector2( -0.943f, -0.333f ) * War.RocketSpeed;
			shot = new Vector4( 9f + way.x * age, 1.2f, 9f + way.y * age, War.Rocket );
			go = new Vector4( way.x, 0f, way.y, turn + 0.5f ); about = new Vector4( 4f, 0f, turn + 0.5f + War.RocketLives, 0f );
		}
		else if ( i == 4 )
		{
			float age = t - 0.9f, part = age / 1.2f;
			if ( age < 0f || part > 1f ) return;
			shot = new Vector4( -9f, to.y + (War.BarrageHigh - to.y) * (1f - part) * (1f - 0.5f * part), -8.5f, War.Shell );
			go = new Vector4( 0f, -6f - 10f * part, 0f, turn + 0.9f ); about = new Vector4( -1f, 0f, turn + 2.1f, 0f );
		}
	}

	/// <summary>For pictures: the staged blast in slot i, if the Test fields stage one there.</summary>
	bool Banged( int i, out Vector4 blast, out Vector4 about )
	{
		blast = Vector4.Zero; about = Vector4.Zero;
		if ( TestShots > 0 && i < Staging )
		{
			float turn = floor( Now / Cycle ) * Cycle, t = Now - turn;
			float lands = i == 0 ? 0.3f + War.BombFalls : i == 1 ? 0.98f : i == 2 ? 2.4f : i == 3 ? 1.25f : 2.1f;
			if ( t < lands ) return true;
			var at = i == 0 ? new Vector2( 0.52f, 5.98f ) : i == 1 ? new Vector2( -2f, -3f ) : i == 2 ? new Vector2( 7.87f, 2.53f ) : i == 3 ? new Vector2( -6.56f, 3.51f ) : new Vector2( -9f, -8.5f );
			int weapon = i == 0 ? War.Bomb : i == 2 ? War.Missile : i == 3 ? War.Rocket : War.Shell;
			blast = new Vector4( at.x, at.y, turn + lands, weapon );
			about = new Vector4( i == 4 ? -1f : i + 1f, Reach( weapon ), i == 2 ? 5f : i == 3 ? 1.2f : i == 4 && TestShots > 1 ? War.Altitude : 0f, 0f );
			return true;
		}
		if ( TestBlast > 0f && i >= 8 && i < 13 )
		{
			int beat = (int)floor( Now / TestBlast ), which = i - 8;
			if ( beat % 5 != which ) return true;
			int weapon = which == 0 ? War.Bomb : which == 2 ? War.Missile : which == 3 ? War.Rocket : War.Shell;
			blast = new Vector4( sin( beat * 2.4f ) * 6f, cos( beat * 2.4f ) * 6f, max( beat * TestBlast, 0.01f ), weapon );
			about = new Vector4( which == 4 ? -1f : 1f, Reach( weapon ), which == 2 ? 5f : which == 3 ? 1.2f : 0f, 0f );
			return true;
		}
		if ( TestChange > 0f && TestUnits && i == 16 )
		{
			int beat = (int)floor( Now / TestChange ), seat = beat % Party.Max;
			float at = beat * TestChange + 0.15f;
			if ( (beat & 1) == 0 || Now < at ) return true;
			int kind = (int)Forms[seat].x, weapon = kind == War.Plane ? War.Bomb : War.Shell;
			blast = new Vector4( Units[seat].x + 0.6f, Units[seat].z - 0.4f, at, weapon );
			about = new Vector4( kind == War.Soldier ? -1f : (seat + 3) % Party.Max, Reach( weapon ), kind == War.Soldier ? War.Altitude : 0f, 0f );
			return true;
		}
		return false;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var war = Scene.First<War>();
		bool coming = party.IsValid() && party.Floor == Party.War - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		bool on = Active && party.IsValid() && party.Started && war.IsValid() && war.Set && (party.Floor == Party.War || coming);
		if ( !on ) { Live = false; CharCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f );
		Now = party.Clock;
		bool entered = !Live || war.Round != Round;
		if ( entered )
		{
			Live = true; Round = war.Round; Was = Now - dt; BangNext = 0; BangAt = -100f; EvNext = 0; EvAt = -100f; CharUntil = 0f; EndAt = 0f; PathAt = Now; WakeAt = Now;
			for ( int e = 0; e < Bangs; e++ ) { Bang[e] = Vector4.Zero; BangIs[e] = Vector4.Zero; }
			for ( int e = 0; e < Events; e++ ) { Ev[e] = Vector4.Zero; EvIs[e] = Vector4.Zero; EvGo[e] = Vector4.Zero; }
			for ( int t = 0; t < Trails; t++ ) { Tr[t] = Vector4.Zero; TrN[t] = 0; }
		}
		Clearing = entered;
		Ground = Party.Level( Party.War );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);

		bool wake = Now - WakeAt >= WakeEvery;
		if ( wake ) WakeAt = Now;
		Tracking = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var form = war.Form[k]; var unit = war.Unit[k]; var go = war.UnitGo[k]; var aim = war.Aim[k]; var fate = war.Fate[k];
			bool alive = party.State[k] == Party.Alive && fate.x <= 0f;
			if ( TestUnits ) Posed( k, out form, out unit, out go, out aim, out fate, out alive );
			int kind = (int)floor( form.x + 0.5f );
			var seen = Seen[k]; var was = Units[k];
			bool stood = Forms[k].w > 0.5f && !entered;
			if ( !entered )
			{
				if ( form.y != seen.x && form.y > 0f && Now - form.y < 0.5f ) Emit( Changed, unit, go, k, form.z, kind );
				if ( fate.x != seen.y && fate.x > 0f && Now - fate.x < 0.5f )
				{
					Emit( Wrecked, unit, new Vector4( go.x, go.y, go.z, unit.w ), k, fate.w, fate.z );
					if ( (int)floor( fate.w + 0.5f ) == War.Tank ) { Bang[BangNext] = new Vector4( unit.x, unit.z, Now, Smoulder ); BangIs[BangNext] = new Vector4( k, 1.5f, 0f, 0f ); BangNext = (BangNext + 1) % Bangs; CharUntil = Now + 0.3f; }
				}
			}
			bool same = stood && alive && kind == (int)seen.z;
			float moved = length( new Vector2( unit.x - was.x, unit.z - was.z ) );
			bool rolling = same && Sparkle && kind == War.Tank && moved > 0.002f && moved < 2f;
			Track[k] = rolling ? new Vector4( was.x, was.z, unit.x, unit.z ) : Vector4.Zero;
			TrackWay[k] = new Vector4( sin( unit.w ), cos( unit.w ), rolling ? 1f : 0f, 0f );
			if ( rolling ) Tracking = true;
			var here = new Vector4( unit.x, unit.y, unit.z, Now );
			if ( !same || moved > 4f ) { for ( int j = 0; j < Wake; j++ ) Wk[k * Wake + j] = here; }
			else
			{
				if ( wake ) { for ( int j = Wake - 1; j > 0; j-- ) Wk[k * Wake + j] = Wk[k * Wake + j - 1]; }
				Wk[k * Wake] = here;
			}
			Seen[k] = new Vector4( form.y, fate.x, kind, 0f );
			Units[k] = unit; UnitsGo[k] = new Vector4( go.x, go.y, go.z, TestUnits ? (k == 6 ? 1f : 0f) : war.Hand[k].y ); Forms[k] = new Vector4( kind, form.y, form.z, alive ? 1f : 0f ); Aims[k] = aim;
			Hunted[k] = Vector4.Zero;
		}
		ViewSeat = TestKind >= 0 || (party.Bot[0] == 0 && Forms[0].w > 0.5f) ? 0 : -1;
		ViewKind = TestKind >= 0 ? clamp( TestKind, 0, War.Kinds - 1 ) : ViewSeat >= 0 ? (int)Forms[0].x : -1;
		ViewFree = TestUnits ? 0f : war.Form[0].w;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var aim = Aims[k];
			int prey = (int)floor( aim.y + 0.5f ) - 1;
			if ( Forms[k].w < 0.5f || (int)Forms[k].x != War.Soldier || prey < 0 || prey >= Party.Max || aim.x <= 0.01f ) continue;
			if ( aim.x > Hunted[prey].x ) Hunted[prey] = new Vector4( aim.x, k, Hunted[prey].z, 0f );
		}

		bool shift = Now - PathAt >= Every;
		if ( shift ) PathAt = Now;
		ShCount = 0; Aloft = false;
		for ( int i = 0; i < Loop.Rolled( War.Shots ); i++ )
		{
			var shot = war.Shot[i]; var go = war.ShotGo[i]; var about = war.ShotIs[i]; var to = war.ShotTo[i];
			if ( TestShots > 0 && i < Staging ) Staged( i, out shot, out go, out about, out to );
			int weapon = (int)floor( shot.w + 0.5f );
			if ( weapon < War.Bomb || weapon > War.Rocket ) continue;
			var at = new Vector3( shot.x, shot.y < -30f ? shot.y - Ground : shot.y, shot.z );
			var vel = new Vector3( go.x, go.y, go.z );
			float age = max( Now - go.w, 0f ), left = max( about.z - Now, 0f );
			bool barrage = weapon == War.Shell && about.x < -0.5f;
			int prey = (int)floor( about.y + 0.5f ) - 1;
			if ( weapon == War.Missile && prey >= 0 && prey < Party.Max ) { Hunted[prey] = new Vector4( Hunted[prey].x, Hunted[prey].y, 1f, 0f ); Chase[prey] = new Vector4( at, Chase[prey].w ); }
			if ( ShCount < Flying )
			{
				var nose = vel;
				if ( weapon == War.Bomb )
				{
					if ( abs( nose.y ) < 0.01f ) nose.y = -2f * War.Altitude * age / (War.BombFalls * War.BombFalls);
					nose = nose.Normal + new Vector3( sin( age * 9f + i ), 0f, cos( age * 7f + i ) ) * 0.12f;
				}
				nose = dot( nose, nose ) > 1e-4f ? nose.Normal : new Vector3( 0f, -1f, 0f );
				bool lands = weapon == War.Bomb || weapon == War.Shell;
				if ( to.w < 0.05f ) to = new Vector4( at.x + vel.x * left, 0f, at.z + vel.z * left, weapon == War.Bomb ? War.BombBlast : War.ShellBlast );
				Sh[ShCount] = new Vector4( at, weapon ); ShGo[ShCount] = go; ShIs[ShCount] = new Vector4( about.x, about.y, about.z, lands ? to.y : 0f );
				ShAxis[ShCount] = new Vector4( nose, age * (weapon == War.Bomb ? 2.6f : 7f) + i );
				ShLand[ShCount] = lands ? new Vector4( to.x, to.z, to.w, weapon == War.Bomb ? 1f : barrage ? 3f : 2f ) : Vector4.Zero;
				if ( lands && to.y > 1.5f ) Aloft = true;
				ShCount++;
			}
			if ( Sparkle && weapon != War.Bomb && !barrage ) Feed( i + 1f, go.w, weapon, at, shift );
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			var form = Forms[k]; var unit = Units[k];
			bool shook = Chase[k].w > 0.5f && Hunted[k].z < 0.5f && !entered && form.w > 0.5f && (int)form.x == War.Soldier && form.y > 0f && Now - form.y < 0.5f;
			if ( shook ) Emit( Shielded, unit, new Vector4( Chase[k].x - unit.x, Chase[k].y - unit.y, Chase[k].z - unit.z, 0f ), k, War.Missile, 0f );
			Chase[k] = new Vector4( Chase[k].x, Chase[k].y, Chase[k].z, Hunted[k].z );
		}
		for ( int e = 0; e < Events; e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Wrecked || (int)floor( EvIs[e].y + 0.5f ) != War.Plane ) continue;
			if ( Sparkle && age < JetFalls + 0.4f ) Feed( -1f - e, ev.z, Crash, FallAt( ev, EvIs[e], EvGo[e], age ) + Up * 0.4f, shift );
			if ( Crossed( ev.z + JetFalls ) )
			{
				var down = FallAt( ev, EvIs[e], EvGo[e], JetFalls );
				Bang[BangNext] = new Vector4( down.x, down.z, Now, Crash ); BangIs[BangNext] = new Vector4( EvIs[e].x, 1.5f, 0f, 0f );
				BangNext = (BangNext + 1) % Bangs; BangAt = Now; CharUntil = Now + 0.3f;
			}
		}
		Threads = 0;
		for ( int t = 0; t < Trails; t++ )
		{
			int n = TrN[t];
			if ( n == 0 ) continue;
			if ( Now - Tr[t].w > Hangs( (int)Tr[t].z ) ) { TrN[t] = 0; continue; }
			var lo = TrPt[t * Pts]; var hi = lo;
			for ( int j = 1; j < Pts; j++ )
			{
				if ( j >= n ) break;
				var p = TrPt[t * Pts + j];
				lo = min( lo, p ); hi = max( hi, p );
			}
			var mid = (lo + hi) * 0.5f;
			TrBound[t] = new Vector4( mid.x, mid.y, mid.z, length( new Vector3( hi.x - lo.x, hi.y - lo.y, hi.z - lo.z ) ) * 0.5f + 2.2f );
			Threads++;
		}

		for ( int i = 0; i < Loop.Rolled( War.Blasts ); i++ )
		{
			var blast = war.Blast[i]; var about = war.BlastIs[i];
			Vector4 staged, stagedIs;
			if ( Banged( i, out staged, out stagedIs ) ) { blast = staged; about = stagedIs; }
			if ( blast.z > 0f && blast.z != BangSeen[i] )
			{
				BangSeen[i] = blast.z;
				if ( !entered && Now - blast.z < 0.6f ) Burst( blast, about );
			}
			if ( blast.z <= 0f ) BangSeen[i] = 0f;
		}

		GlowCount = 0;
		if ( Glowing )
		{
			for ( int e = 0; e < Bangs; e++ )
			{
				float age = Now - Bang[e].z;
				int weapon = (int)Bang[e].w;
				if ( Bang[e].z <= 0f || weapon == Smoulder || age < 0f || age > 0.5f || GlowCount >= Glows ) continue;
				float power = weapon == War.Bomb ? 9f : weapon == War.Shell ? 6.5f : 4.5f;
				Glow[GlowCount] = new Vector4( Bang[e].x, Ground + BangIs[e].z + 1.3f, Bang[e].y, 7f + 3.5f * BangIs[e].y );
				GlowTint[GlowCount] = new Vector4( (weapon == War.Missile || weapon == War.Rocket ? new Vector3( 0.9f, 0.85f, 1f ) : new Vector3( 1f, 0.55f, 0.2f )) * (BlastLight * power * smoothstep( 0f, 0.03f, age ) * exp( -7f * age )), 0f );
				GlowCount++;
			}
			for ( int e = 0; e < Events; e++ )
			{
				float age = Now - Ev[e].z;
				if ( (int)Ev[e].w != Shielded || age < 0f || age > 0.4f || GlowCount >= Glows ) continue;
				Glow[GlowCount] = new Vector4( Ev[e].x, Ground + EvIs[e].w + 1.5f, Ev[e].y, 9f );
				GlowTint[GlowCount] = new Vector4( mix( Seat( party, EvIs[e].x ), Cream, 0.4f ) * (BlastLight * 5f * exp( -6f * age )), 0f );
				GlowCount++;
			}
		}

		FrontAt = TestFront > 0f ? TestFront : war.Front;
		FrontOn = FrontAt > 0.1f && FrontAt < WarTable.Half * 1.5f - 0.05f;
		bool ending = party.Floor == Party.War && (party.Phase == Party.Break || party.Phase == Party.Fall);
		float began = ending ? Now - (party.Phase == Party.Break ? party.Since : Party.BreakSeconds + party.Since) : 0f;
		if ( TestEnd > 0f && Now >= TestEnd ) { ending = true; began = TestEnd; }
		EndAt = ending ? (EndAt > 0f ? EndAt : max( began, 0.001f )) : 0f;
		CharCount = Clearing || CharUntil > Now || Tracking ? Texels : 0;
		Was = Now;
	}

	/// <summary>The table's lasting marks: a fresh blast burns its crater in, a rolling tank presses its two tracks.</summary>
	[Kernel( Stage = KernelStage.Frame, Threads = Texels, Local = 64, Count = nameof( CharCount ) )]
	void Char( uint id )
	{
		if ( Clearing ) { Scar[id] = 0f; Rut[id] = 0f; return; }
		int tx = (int)id % Side, tz = (int)id / Side;
		var xz = new Vector2( tx + 0.5f, tz + 0.5f ) * (2f * Span / Side) - new Vector2( Span, Span );
		if ( CharUntil > Now )
		{
			float scar = Scar[id];
			for ( int e = 0; e < Loop.Rolled( Bangs ); e++ )
			{
				var bang = Bang[e];
				float age = Now - bang.z, r = BangIs[e].y;
				if ( bang.z <= 0f || age < 0f || age > 0.3f || BangIs[e].z > 1.5f ) continue;
				var d = xz - new Vector2( bang.x, bang.y );
				float far = length( d );
				if ( far > r * 1.5f ) continue;
				float rough = Noise( xz * 1.9f + new Vector2( bang.z, 0f ) ), ray = Noise( new Vector2( atan( d.x, d.y ) * 4f, bang.z * 3f ) );
				float deep = (int)bang.w == Smoulder ? 0.36f : (int)bang.w == War.Bomb ? 1f : 0.85f;
				scar = max( scar, deep * clamp( 1f - far / (r * (0.5f + 0.2f * rough + 0.35f * ray * ray)), 0f, 1f ) );
			}
			Scar[id] = scar;
		}
		if ( Tracking )
		{
			float rut = Rut[id];
			for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
			{
				if ( TrackWay[k].z < 0.5f ) continue;
				var a = new Vector2( Track[k].x, Track[k].y ); var b = new Vector2( Track[k].z, Track[k].w );
				if ( Apart( xz, a, b ) > 1.1f ) continue;
				var way = new Vector2( TrackWay[k].x, TrackWay[k].y ); var side = new Vector2( way.y, -way.x ) * 0.56f;
				float tread = 1f - smoothstep( 0.12f, 0.2f, min( Apart( xz, a + side, b + side ), Apart( xz, a - side, b - side ) ) );
				rut = max( rut, tread * (0.5f + 0.5f * step( 0.5f, fract( dot( xz, way ) * 3.4f ) )) );
			}
			Rut[id] = rut;
		}
	}

	float ScarAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) * (Side / (2f * Span)) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Scar[x0 + z0 * Side], Scar[x1 + z0 * Side], f.x ), mix( Scar[x0 + z1 * Side], Scar[x1 + z1 * Side], f.x ), f.y );
	}

	float RutAt( Vector2 xz )
	{
		var g = (xz + new Vector2( Span, Span )) * (Side / (2f * Span)) - new Vector2( 0.5f, 0.5f );
		var i = floor( g );
		var f = g - i;
		int x0 = clamp( (int)i.x, 0, Side - 1 ), x1 = min( x0 + 1, Side - 1 ), z0 = clamp( (int)i.y, 0, Side - 1 ), z1 = min( z0 + 1, Side - 1 );
		return mix( mix( Rut[x0 + z0 * Side], Rut[x1 + z0 * Side], f.x ), mix( Rut[x0 + z1 * Side], Rut[x1 + z1 * Side], f.x ), f.y );
	}

	/// <summary>What the round has left on the sand: tracks, soot, a crater's dark pit and the lighter ring of what it threw out, lit as the hollow it is.</summary>
	Vector3 Scars( Vector3 col, Vector2 xz )
	{
		float rut = RutAt( xz ), s = ScarAt( xz );
		col *= 1f - 0.6f * rut * (1f - smoothstep( 0.3f, 0.5f, s ));
		if ( s < 0.004f ) return col;
		float e = 0.17f;
		var slope = new Vector2( ScarAt( xz + new Vector2( e, 0f ) ) - ScarAt( xz - new Vector2( e, 0f ) ), ScarAt( xz + new Vector2( 0f, e ) ) - ScarAt( xz - new Vector2( 0f, e ) ) );
		float pit = smoothstep( 0.4f, 0.48f, s ), rim = smoothstep( 0.2f, 0.28f, s ) * (1f - pit), soot = smoothstep( 0f, 0.2f, s );
		float grit = Noise( xz * 7f ), streak = Noise( xz * 2.4f );
		col *= 1f - 0.4f * soot * (1f - rim) * (0.55f + 0.45f * streak);
		col = mix( col, (col * 1.4f + Sand * 0.3f) * (0.85f + 0.3f * grit), rim * 0.9f );
		col = mix( col, (col * 0.22f + Earth * 0.06f) * (0.75f + 0.5f * grit), pit * 0.94f );
		float lit = clamp( dot( slope, new Vector2( 0.6f, 0.75f ) ) * 3f, -1f, 1f ) * (2f * pit - 1f) * smoothstep( 0.16f, 0.24f, s );
		return col * (1f + 0.6f * lit);
	}

	/// <summary>The ground the barrage has taken: a hatched red veil outside its front, the front itself a hard line, a glow just inside it.</summary>
	Vector3 Veil( Vector3 col, Vector2 xz )
	{
		float far = length( xz ), over = far - FrontAt;
		if ( over < -2.5f ) return col;
		float beat = 0.5f + 0.5f * sin( Now * 5f );
		if ( over > 0f )
		{
			float stripe = step( 0.5f, fract( (xz.x + xz.y) * 0.8f ) ), creep = 0.75f + 0.25f * sin( far * 2.2f + Now * 3.5f );
			col = mix( col * 0.82f, new Vector3( 1.7f, 0.07f, 0.04f ) * creep, 0.07f + 0.2f * stripe );
		}
		else { float close = 1f + over / 2.5f; col = mix( col, new Vector3( 1.7f, 0.1f, 0.05f ), 0.34f * close * close * (0.6f + 0.4f * beat) ); }
		col = mix( col, Ink, 0.5f * Band( over, 0.24f ) );
		return mix( col, new Vector3( 3.2f, 0.45f, 0.25f ), 0.95f * Band( over, 0.1f ) );
	}

	/// <summary>Where a bomb or a shell will come down: the ring of its true blast, a disc that fills it and a thin ring that closes on it as the time runs out, a band in the firer's colour inside.</summary>
	Vector3 Landing( Vector3 col, Vector2 d, float r, float part, Vector3 main, Vector3 other, float split, float deadly, Vector3 tint, bool named, bool hatched )
	{
		float far = length( d );
		if ( far > r * 1.65f + 0.3f ) return col;
		float turn = atan( d.x, d.y );
		float dash = split * step( 0.5f, fract( turn * 4f / Tau + Now * 0.7f ) );
		var ink = mix( main, other, dash );
		float beat = 0.82f + 0.18f * sin( Now * (9f + 16f * part) ), line = 0.065f + 0.04f * deadly;
		col = mix( col, Ink, 0.5f * Band( far - r, line * 2.3f ) );
		float filled = 1f - smoothstep( r * part - 0.08f, r * part, far ), weave = hatched ? step( 0.45f, fract( (d.x - d.y) * 1.5f ) ) : 1f;
		col = mix( col, main, filled * weave * (0.1f + 0.3f * deadly) * (0.55f + 0.45f * part) );
		if ( hatched ) col = mix( col, main, 0.22f * weave * (1f - smoothstep( r - 0.1f, r, far )) );
		col = mix( col, ink * beat, 0.95f * Band( far - r, line ) );
		col = mix( col, ink, 0.75f * Band( far - r * (1.6f - 0.6f * part), 0.05f ) * (part < 0.995f ? 1f : 0f) );
		if ( named ) col = mix( col, tint * 1.5f, 0.9f * (1f - smoothstep( 0.1f, 0.14f, abs( far - r + 0.3f ) )) * step( 0.8f, fract( turn * 6f / Tau + 0.4f ) ) );
		col = mix( col, ink, 1f - smoothstep( 0.09f, 0.15f, far ) );
		return col + ink * (0.25f * smoothstep( 0.8f, 1f, part ) * deadly * (1f - smoothstep( r - 0.1f, r, far )) * step( 0.5f, fract( Now * 9f ) ));
	}

	/// <summary>Under every shot: its shadow, and where it is going: a bomb's and a shell's landing, the ground a missile or a rocket is about to cross.</summary>
	Vector3 Incoming( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int n = 0; n < Loop.Rolled( Flying ); n++ )
		{
			if ( n >= ShCount ) break;
			var s = Sh[n]; var land = ShLand[n]; var about = ShIs[n]; var go = ShGo[n];
			int weapon = (int)s.w;
			var under = xz - new Vector2( s.x, s.z );
			float below = length( under );
			if ( below > 14f && land.w < 0.5f ) continue;
			if ( below < 1.3f )
			{
				if ( weapon == War.Bomb ) col = mix( col, Ink, 0.82f * (1f - smoothstep( 0.42f, 0.47f, below )) );
				else col = mix( col, Ink, 0.5f * (1f - smoothstep( 0.12f, 0.42f, below )) * (1f - clamp( s.y / 16f, 0f, 0.8f )) );
			}
			Vector3 other;
			float split, deadly;
			if ( land.w > 0.5f )
			{
				var spot = xz - new Vector2( land.x, land.y );
				if ( about.w > 1.5f ) col = mix( col, Ink, 0.45f * Band( length( spot ) - land.z, 0.12f ) );
				else
				{
					var ring = Tone( party, s, about, true, out other, out split, out deadly );
					col = Landing( col, spot, land.z, clamp( 1f - (about.z - Now) / max( about.z - go.w, 0.2f ), 0f, 1f ), ring, other, split, deadly, Seat( party, about.x ), ViewKind >= 0 && about.x > -0.5f, land.w > 2.5f );
				}
				if ( weapon == War.Bomb || about.x < -0.5f || ViewKind != War.Plane ) continue;
			}
			var main = Tone( party, s, about, false, out other, out split, out deadly );
			var vel = new Vector2( go.x, go.z );
			float fast = length( vel ), run = fast * 0.42f;
			if ( fast < 1f || below > run + 1f ) continue;
			var way = vel / fast;
			float along = dot( under, way ), across = under.x * way.y - under.y * way.x;
			if ( along < 0.2f || along > run || abs( across ) > 0.5f ) continue;
			float u = along / run, lane = 1f - smoothstep( 0.3f * (1f - 0.6f * u), 0.4f * (1f - 0.6f * u) + 0.03f, abs( across ) );
			float rib = fract( (along + abs( across ) * 0.9f) / 0.85f - Now * 5f ), chevron = smoothstep( 0.4f, 0.5f, rib ) * (1f - smoothstep( 0.88f, 1f, rib ));
			float flip = split * step( 0.5f, fract( along / 1.7f - Now * 2.5f ) );
			col = mix( col, Ink, 0.4f * lane * (1f - u) );
			col = mix( col, mix( main, other, flip ), clamp( lane * (0.25f + 0.75f * chevron) * (1f - 0.7f * u) * (0.45f + 0.5f * deadly), 0f, 0.95f ) );
		}
		return col;
	}

	/// <summary>A burst called down at the planes' height: its ring hangs in the air where it will go off, as a landing's lies on the table.</summary>
	Vector3 Flak( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		if ( abs( rd.y ) < 1e-3f ) return col;
		for ( int n = 0; n < Loop.Rolled( Flying ); n++ )
		{
			if ( n >= ShCount ) break;
			var land = ShLand[n]; var about = ShIs[n];
			if ( land.w < 0.5f || about.w <= 1.5f ) continue;
			float t = (Ground + about.w - eye.y) / rd.y;
			if ( t <= 0f || t > depth ) continue;
			Vector3 other;
			float split, deadly;
			var ring = Tone( party, Sh[n], about, true, out other, out split, out deadly );
			col = Landing( col, new Vector2( eye.x + rd.x * t - land.x, eye.z + rd.z * t - land.y ), land.z, clamp( 1f - (about.z - Now) / max( about.z - ShGo[n].w, 0.2f ), 0f, 1f ), ring, other, split, deadly, Seat( party, about.x ), ViewKind >= 0 && about.x > -0.5f, land.w > 2.5f );
		}
		return col;
	}

	/// <summary>What each seat's kind lays on the table: a plane's shadow and its own player's bomb sight, a lock's ring under its prey, where a tank's range has walked to, a soldier's line of fire.</summary>
	Vector3 Tells( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var form = Forms[k];
			if ( form.w < 0.5f ) continue;
			var u = Units[k]; var aim = Aims[k];
			int kind = (int)form.x;
			var d = xz - new Vector2( u.x, u.z );
			float far = length( d );
			if ( far > 34f ) continue;
			var way = new Vector2( sin( u.w ), cos( u.w ) );
			float along = dot( d, way ), across = d.x * way.y - d.y * way.x;
			var tint = Seat( party, k );
			bool own = k == ViewSeat;
			if ( kind == War.Plane )
			{
				if ( far < 2.6f )
				{
					float body = max( abs( across ) - 0.24f, abs( along ) - 1.9f ), wings = max( abs( along - 0.1f ) - 0.42f + 0.16f * abs( across ), abs( across ) - 1.7f ), tail = max( abs( along + 1.6f ) - 0.22f, abs( across ) - 0.62f );
					float shade = 1f - smoothstep( -0.05f, 0.12f, min( body, min( wings, tail ) ) );
					col = mix( col, Ink, 0.76f * shade * smoothstep( 0.2f, 1.5f, u.y ) );
				}
				var hunt = Hunted[k];
				if ( (hunt.x > 0.01f || hunt.z > 0.5f) && far < 3.4f )
				{
					bool locked = hunt.x >= 0.99f || hunt.z > 0.5f;
					float ring = Band( far - mix( 3f, 2.3f, clamp( hunt.x, 0f, 1f ) ), 0.07f ) * (locked ? 1f : step( 0.5f, fract( atan( d.x, d.y ) * 8f / Tau + Now ) ));
					col = mix( col, locked ? Red * (0.8f + 0.2f * sin( Now * 18f )) : mix( Seat( party, hunt.y ) * 1.5f, Red, 0.5f * hunt.x ), 0.9f * ring );
				}
				if ( own )
				{
					var drop = d - new Vector2( UnitsGo[k].x, UnitsGo[k].z ) * War.BombFalls;
					float off = length( drop ), ready = Now >= aim.w ? 1f : 0.4f;
					if ( off < War.BombBlast + 0.4f )
					{
						float da = dot( drop, way ), dc = drop.x * way.y - drop.y * way.x;
						float sight = Band( off - War.BombBlast, 0.05f ) * step( 0.5f, fract( atan( drop.x, drop.y ) * 10f / Tau ) );
						sight = max( sight, (Band( da, 0.045f ) + Band( dc, 0.045f )) * step( off, 0.7f ) * step( 0.2f, off ) );
						col = mix( col, Ink, 0.4f * sight );
						col = mix( col, mix( Cream, tint, 0.3f ) * 1.5f, 0.85f * sight * ready );
					}
					float reach = length( new Vector2( UnitsGo[k].x, UnitsGo[k].z ) ) * War.BombFalls;
					if ( along > 2.2f && along < reach - 0.8f && abs( across ) < 0.2f ) col = mix( col, Cream * 1.3f, 0.55f * ready * Band( across, 0.05f ) * step( 0.5f, fract( along * 1.4f - Now * 3f ) ) );
				}
			}
			else if ( kind == War.Tank && aim.x > 0.01f )
			{
				float reach = mix( War.ShellNear, War.ShellFar, clamp( aim.x, 0f, 1f ) ), off = length( d - way * reach );
				if ( own )
				{
					if ( along > 2f && along < reach && abs( across ) < 0.25f ) col = mix( col, mix( Cream, tint, 0.3f ) * 1.4f, 0.8f * Band( across, 0.055f ) * step( 0.45f, fract( along * 1.1f - Now * 4f ) ) );
					if ( abs( across ) < 0.35f && (abs( along - War.ShellNear ) < 0.05f || abs( along - War.ShellFar ) < 0.05f) ) col = mix( col, Cream * 1.2f, 0.6f );
					if ( off < War.ShellBlast + 0.4f )
					{
						float mark = max( Band( off - War.ShellBlast, 0.065f ), 1f - smoothstep( 0.12f, 0.18f, off ) );
						col = mix( col, Ink, 0.45f * Band( off - War.ShellBlast, 0.15f ) );
						col = mix( col, mix( Cream, tint, 0.45f ) * 1.6f, 0.92f * mark );
					}
				}
				else if ( off < War.ShellBlast + 0.3f )
				{
					float mark = max( Band( off - War.ShellBlast, 0.045f ) * step( 0.4f, fract( atan( d.x - way.x * reach, d.y - way.y * reach ) * 14f / Tau + Now * 0.6f ) ), 1f - smoothstep( 0.1f, 0.16f, off ) );
					col = mix( col, tint * 1.5f, 0.42f * mark );
				}
			}
			else if ( kind == War.Soldier && (own || UnitsGo[k].w > 0.5f) && aim.y < 0.5f && Now >= aim.w && along > 0.9f && along < 15f )
			{
				float wide = along * War.RocketSpread + 0.03f, fade = (1f - along / 15f) * (UnitsGo[k].w > 0.5f ? own ? 1.6f : 0.8f : 0.6f);
				if ( abs( across ) < wide + 0.15f )
				{
					col = mix( col, Cream * 1.2f, 0.06f * fade * (1f - smoothstep( wide - 0.03f, wide, abs( across ) )) );
					col = mix( col, mix( Cream, tint, 0.3f ) * 1.3f, 0.4f * fade * Band( abs( across ) - wide, 0.035f ) );
				}
			}
		}
		return col;
	}

	/// <summary>The light an event leaves on the table: a blast's shock running out to its true radius, a change's ring, a shield's two, the ring of a seat put out.</summary>
	Vector3 Flashes( Vector3 col, Vector2 xz )
	{
		var party = Scene.First<Party>();
		if ( Now - BangAt < 0.8f )
			for ( int e = 0; e < Loop.Rolled( Bangs ); e++ )
			{
				var bang = Bang[e];
				float age = Now - bang.z, r = BangIs[e].y;
				if ( bang.z <= 0f || (int)bang.w == Smoulder || age < 0f || age > 0.7f ) continue;
				float far = length( xz - new Vector2( bang.x, bang.y ) );
				if ( far > r + 1.5f ) continue;
				float low = BangIs[e].z > 1.5f ? 0.4f : 1f, fade = 1f - age / 0.7f;
				col = mix( col, new Vector3( 4.2f, 3.6f, 2.6f ), 0.85f * low * (1f - smoothstep( r * 0.75f, r, far )) * max( 1f - age / 0.1f, 0f ) );
				col += Hot * (low * 2.6f * Band( far - r * Ease( age / 0.2f ), 0.13f + 0.25f * age ) * fade * fade);
				col = mix( col, Cream * 1.3f, 0.6f * low * Band( far - r, 0.05f ) * fade );
			}
		if ( Now - EvAt > 1f ) return col;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int what = (int)ev.w, seat = clamp( (int)EvIs[e].x, 0, Party.Max - 1 );
			float age = Now - ev.z;
			if ( what == 0 || age < 0f || age > 0.9f ) continue;
			var mid = what == Wrecked ? new Vector2( ev.x, ev.y ) : new Vector2( Units[seat].x, Units[seat].z );
			var d = xz - mid;
			float far = length( d );
			if ( far > 6.5f ) continue;
			var tint = Seat( party, seat );
			if ( what == Changed && age < 0.5f )
			{
				float panel = step( 0.3f, fract( atan( d.x, d.y ) * 8f / Tau + age * 3f ) );
				col = mix( col, mix( tint, Cream, 0.3f ) * 2.6f, clamp( Band( far - 0.7f - 2.2f * Ease( age / 0.35f ), 0.11f ) * panel * (1f - age / 0.5f), 0f, 0.95f ) );
			}
			else if ( what == Shielded )
			{
				float fade = 1f - age / 0.9f, ray = pow( abs( sin( atan( d.x, d.y ) * 7f ) ), 6f ) * (1f - smoothstep( 1.5f, 5f, far )) * max( 1f - age / 0.3f, 0f );
				float rings = Band( far - 1.2f - 4.2f * Ease( age / 0.5f ), 0.16f ) + Band( far - 0.8f - 2.6f * Ease( (age - 0.12f) / 0.5f ), 0.1f ) * step( 0.12f, age );
				col = mix( col, mix( tint, Cream, 0.5f ) * 3.4f, clamp( (rings + 0.6f * ray) * fade, 0f, 0.96f ) );
			}
			else if ( what == Wrecked && age < 0.6f )
				col = mix( col, mix( tint, Cream, 0.4f ) * 3f, clamp( Band( far - 0.5f - 3f * Ease( age / 0.35f ), 0.24f ) * (1f - age / 0.6f), 0f, 0.95f ) );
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

	/// <summary>The shots as bodies: the fat finned bomb with its firer's band, the shell a glowing slug on its tracer, the white missile on its flame, the rocket's streak, the barrage's shells dark lines from above.</summary>
	Vector3 Bodies( Vector3 col, Vector3 eye, Vector3 rd, float depth, out float nearest )
	{
		var party = Scene.First<Party>();
		var view = rd * -1f;
		nearest = depth;
		for ( int n = 0; n < Loop.Rolled( Flying ); n++ )
		{
			if ( n >= ShCount ) break;
			var s = Sh[n]; var axis = ShAxis[n];
			int weapon = (int)s.w;
			bool barrage = weapon == War.Shell && ShIs[n].x < -0.5f;
			var c = new Vector3( s.x, Ground + s.y, s.z );
			var hub = c - eye;
			float deep = dot( hub, rd ), gap2 = dot( hub, hub ) - deep * deep, room = barrage ? 7.5f : 3.4f;
			if ( deep < 0f || gap2 > room * room ) continue;
			var w = new Vector3( axis.x, axis.y, axis.z );
			var tint = Seat( party, ShIs[n].x );
			if ( weapon != War.Bomb )
			{
				var cord = Near( eye, rd, c - w * (weapon == War.Missile ? 0.55f : 0.2f), c - w * (barrage ? 7f : weapon == War.Shell ? 1.8f : weapon == War.Missile ? 1.6f : 3f) );
				if ( cord.y < nearest )
				{
					if ( barrage ) col = mix( col, Ink, 0.85f * (1f - smoothstep( 0.06f, 0.14f, cord.x )) * (1f - cord.z) );
					else
					{
						float wide = weapon == War.Missile ? 0.05f + 0.14f * (1f - cord.z) : weapon == War.Shell ? 0.1f : 0.065f;
						float flick = weapon == War.Missile ? 0.75f + 0.25f * sin( Now * 61f + cord.z * 9f ) : 1f;
						var flame = weapon == War.Shell ? new Vector3( 1f, 0.8f, 0.35f ) : mix( new Vector3( 1f, 0.95f, 0.8f ), new Vector3( 1f, 0.4f, 0.06f ), cord.z );
						col += flame * ((5f * (1f - smoothstep( wide * 0.4f, wide, cord.x )) + (Glowing ? 0.6f : 0.15f) * exp( -cord.x * cord.x / 0.12f )) * (1f - cord.z) * flick);
					}
				}
			}
			if ( gap2 > 1.6f ) continue;
			var e1 = normalize( cross( abs( w.y ) > 0.95f ? new Vector3( 1f, 0f, 0f ) : Up, w ) ); var e2 = cross( w, e1 );
			float cr = cos( axis.w ), sr = sin( axis.w );
			var u = e1 * cr + e2 * sr; var v = e2 * cr - e1 * sr;
			var o = new Vector3( dot( hub, u ), dot( hub, v ), dot( hub, w ) ) * -1f; var d = new Vector3( dot( rd, u ), dot( rd, v ), dot( rd, w ) );
			var radii = weapon == War.Bomb ? new Vector3( 0.34f, 0.34f, 0.62f ) : barrage ? new Vector3( 0.15f, 0.15f, 0.6f ) : weapon == War.Shell ? new Vector3( 0.14f, 0.14f, 0.38f ) : weapon == War.Missile ? new Vector3( 0.125f, 0.125f, 0.64f ) : new Vector3( 0.095f, 0.095f, 0.46f );
			float t = Strike( o, d, radii );
			var nl = Vector3.Zero;
			bool fin = false;
			if ( t > 0f ) { var on = o + d * t; nl = new Vector3( on.x / (radii.x * radii.x), on.y / (radii.y * radii.y), on.z / (radii.z * radii.z) ).Normal; }
			if ( weapon == War.Bomb || weapon == War.Missile )
			{
				float back = weapon == War.Bomb ? -0.66f : -0.5f, wing = weapon == War.Bomb ? 0.38f : 0.28f, chord = weapon == War.Bomb ? 0.2f : 0.13f;
				Vector3 n1, n2;
				float f1 = Slab( o, d, new Vector3( 0f, 0f, back ), new Vector3( 0.03f, wing, chord ), out n1 ), f2 = Slab( o, d, new Vector3( 0f, 0f, back ), new Vector3( wing, 0.03f, chord ), out n2 );
				if ( f1 > 0f && (t <= 0f || f1 < t) ) { t = f1; nl = n1; fin = true; }
				if ( f2 > 0f && (t <= 0f || f2 < t) ) { t = f2; nl = n2; fin = true; }
			}
			if ( t <= 0f || t >= nearest ) continue;
			var at = o + d * t;
			var nrm = u * nl.x + v * nl.y + w * nl.z;
			var skin = new Vector3( 0.03f, 0.03f, 0.04f ); var glow = new Vector3( 0.5f, 0.04f, 0.02f ) * pow( 1f - max( dot( nrm, view ), 0f ), 2f );
			float gloss = 0.5f;
			if ( weapon == War.Bomb )
			{
				float band = fin ? 1f : 1f - smoothstep( 0.11f, 0.15f, abs( at.z - 0.06f ) ), stripe = step( 0.82f, fract( atan( at.x, at.y ) * 3f / Tau ) ) * step( at.z, -0.1f );
				skin = mix( mix( new Vector3( 0.1f, 0.11f, 0.12f ), new Vector3( 0.6f, 0.6f, 0.56f ), stripe ), tint, band );
				skin = mix( skin, Yellow, fin ? 0f : smoothstep( 0.44f, 0.48f, at.z ) );
				glow = tint * (0.45f * band);
			}
			else if ( weapon == War.Shell && !barrage ) { skin = new Vector3( 1f, 0.8f, 0.4f ); glow = new Vector3( 4f, 2.8f, 1.1f ); }
			else if ( weapon == War.Missile )
			{
				float paint = fin ? 1f : max( smoothstep( 0.3f, 0.34f, at.z ), 1f - smoothstep( 0.05f, 0.08f, abs( at.z + 0.15f ) ) );
				skin = mix( new Vector3( 0.86f, 0.86f, 0.83f ), tint, paint ); glow = tint * (0.4f * paint); gloss = 0.8f;
			}
			else if ( weapon == War.Rocket ) { float paint = smoothstep( 0.16f, 0.2f, at.z ); skin = mix( new Vector3( 0.2f, 0.21f, 0.19f ), tint, paint ); glow = tint * (0.4f * paint) + new Vector3( 1f, 0.5f, 0.1f ) * 0.15f; }
			col = Shaded( nrm, view, skin, gloss ) + glow;
			nearest = t;
		}
		return col;
	}

	/// <summary>What a seat put out throws up: a soldier's helmet, a tank's hatch, tumbling up and coming down again.</summary>
	Vector3 Tossed( Vector3 col, Vector3 eye, Vector3 rd, float depth, out float nearest )
	{
		var party = Scene.First<Party>();
		nearest = depth;
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			int kind = (int)floor( EvIs[e].y + 0.5f );
			float age = Now - ev.z;
			if ( (int)ev.w != Wrecked || kind == War.Plane || age < 0f || age > 2.4f ) continue;
			bool lid = kind == War.Tank;
			uint h = Random.Hash( (uint)e, (uint)(ev.z * 97f) );
			float turn = Tau * Random.Float( h ), rise = lid ? 9.5f : 7.5f, from = lid ? 1.2f : 1.7f, side = lid ? 1.1f : 2f;
			float lands = (rise + sqrt( rise * rise + 32f * (from - 0.15f) )) / 16f, t = min( age, lands ), size = 1f - smoothstep( 1.9f, 2.4f, age );
			var c = new Vector3( ev.x + sin( turn ) * side * t, Ground + from + rise * t - 8f * t * t, ev.y + cos( turn ) * side * t );
			var hub = c - eye;
			float deep = dot( hub, rd );
			if ( deep < 0f || dot( hub, hub ) - deep * deep > 0.8f ) continue;
			float spin = age < lands ? t * (lid ? 9f : 13f) : 0f;
			var w = new Vector3( sin( spin ) * cos( turn ), cos( spin ), sin( spin ) * sin( turn ) );
			var u = normalize( cross( abs( w.y ) > 0.95f ? new Vector3( 1f, 0f, 0f ) : Up, w ) ); var v = cross( w, u );
			var o = new Vector3( dot( hub, u ), dot( hub, v ), dot( hub, w ) ) * -1f; var d = new Vector3( dot( rd, u ), dot( rd, v ), dot( rd, w ) );
			var radii = (lid ? new Vector3( 0.5f, 0.5f, 0.13f ) : new Vector3( 0.3f, 0.3f, 0.22f )) * size;
			float hit = Strike( o, d, radii );
			if ( hit <= 0f || hit >= nearest ) continue;
			var on = o + d * hit;
			var nl = new Vector3( on.x / (radii.x * radii.x), on.y / (radii.y * radii.y), on.z / (radii.z * radii.z) ).Normal;
			var tint = Seat( party, EvIs[e].x );
			var skin = lid ? mix( tint * 0.5f, new Vector3( 0.06f, 0.06f, 0.06f ), smoothstep( 0.2f, 0.26f, length( new Vector2( on.x, on.y ) ) / size ) * step( on.z, 0f ) ) : mix( tint, new Vector3( 0.05f, 0.05f, 0.05f ), step( on.z, -0.04f * size ) );
			col = Shaded( u * nl.x + v * nl.y + w * nl.z, rd * -1f, skin, 0.4f ) + tint * 0.25f;
			nearest = hit;
		}
		return col;
	}

	/// <summary>A point of a smoke thread where its age has carried it: it rises a little and drifts its own way.</summary>
	Vector4 Curled( Vector4 point, float curl )
	{
		float age = Now - point.w;
		var drift = new Vector3( Noise( new Vector2( point.x * 0.4f + point.w, point.z * 0.4f ) ) - 0.5f, 0.3f, Noise( new Vector2( point.z * 0.4f - point.w, point.x * 0.4f + 7f ) ) - 0.5f );
		return new Vector4( new Vector3( point.x, point.y, point.z ) + drift * (curl * age), age );
	}

	/// <summary>One smoke thread: the missile's thick white trail, the rocket's thinner one, the shell's grey line, the black spiral behind a falling jet.</summary>
	Vector3 Thread( Vector3 col, int t, Vector3 eye, Vector3 rd, float depth )
	{
		int n = TrN[t];
		if ( n < 2 ) return col;
		var bound = TrBound[t];
		var hub = new Vector3( bound.x, bound.y, bound.z ) - eye;
		float pass = dot( hub, rd );
		if ( dot( hub, hub ) - pass * pass > bound.w * bound.w ) return col;
		int style = (int)Tr[t].z;
		float thin = style == War.Missile ? 0.13f : style == War.Rocket ? 0.075f : style == Crash ? 0.28f : 0.06f;
		float grows = style == War.Missile ? 0.15f : style == War.Rocket ? 0.1f : style == Crash ? 0.3f : 0.08f;
		float curl = style == War.Missile ? 0.9f : style == Crash ? 1.1f : 0.4f, hangs = Hangs( style );
		float best = 1f, old = 0f, deep = 0f, lift = 0f;
		var a = Curled( TrPt[t * Pts], curl );
		for ( int j = 1; j < Loop.Rolled( Pts ); j++ )
		{
			if ( j >= n ) break;
			var b = Curled( TrPt[t * Pts + j], curl );
			var cord = Near( eye, rd, new Vector3( a.x, a.y, a.z ), new Vector3( b.x, b.y, b.z ) );
			float age = mix( a.w, b.w, cord.z ), wide = thin + grows * age, q = cord.x / wide;
			if ( q < best && age < hangs ) { best = q; old = age; deep = cord.y; lift = (eye.y + rd.y * cord.y - mix( a.y, b.y, cord.z )) / wide; }
			a = b;
		}
		if ( best >= 1f || deep > depth + 0.3f ) return col;
		var on = eye + rd * deep;
		float puff = Noise( new Vector2( on.x * 2.3f + on.z * 1.8f, on.y * 2.3f + old * 0.7f ) );
		float fade = 1f - smoothstep( hangs * 0.25f, hangs, old ), thick = style == War.Missile ? 1.3f : style == Crash ? 1.5f : style == War.Rocket ? 0.9f : 0.65f;
		float cover = clamp( (1f - best * best) * (0.5f + 0.8f * puff) * fade * thick * clamp( (depth - deep) / 0.4f + 1f, 0f, 1f ), 0f, 0.93f );
		var tone = style == Crash ? new Vector3( 0.06f, 0.055f, 0.055f ) : style == War.Shell ? new Vector3( 0.5f, 0.48f, 0.45f ) : new Vector3( 0.84f, 0.83f, 0.8f );
		tone *= (0.72f + 0.34f * clamp( lift, -1f, 1f )) * (0.8f + 0.35f * puff);
		if ( style == War.Missile || style == War.Rocket ) tone += new Vector3( 1.6f, 0.7f, 0.2f ) * exp( -old * 10f );
		if ( style == Crash ) tone += Blaze( 0.9f - old * 2.2f ) * (2.4f * max( 1f - old * 2.6f, 0f ) * (0.5f + puff));
		return mix( col, tone, cover );
	}

	/// <summary>How a ball of smoke is lit, as a cartoon draws it: a bright side and a dark one with a clean line between, darker at its rim.</summary>
	static float Billow( Vector3 n, Vector3 rd )
	{
		float lit = dot( n, new Vector3( -0.5f, 0.62f, 0.6f ) );
		return (0.42f + 0.4f * smoothstep( -0.05f, 0.1f, lit ) + 0.3f * smoothstep( 0.6f, 0.72f, lit )) * (0.72f + 0.28f * max( -dot( n, rd ), 0f ));
	}

	Vector3 Shower( Vector3 col, Vector3 eye, Vector3 rd, float depth, Vector3 seed, uint id, int count, float fast, float age, Vector3 tone )
	{
		var hub = seed - eye;
		float pass = dot( hub, rd );
		if ( dot( hub, hub ) - pass * pass > 30f ) return col;
		for ( int j = 0; j < Loop.Rolled( 16 ); j++ )
		{
			if ( j >= count ) break;
			uint h = Random.Hash( id * 16u + (uint)j, 7u );
			float life = 0.3f + 0.35f * Random.Float( h );
			if ( age > life ) continue;
			var way = (Random.Direction( h + 1u ) + Up * 0.7f).Normal;
			float speed = fast * (0.4f + 0.9f * Random.Float( h + 2u ));
			var cord = Near( eye, rd, Flung( seed, way, speed, 2.4f, 9f, age ), Flung( seed, way, speed, 2.4f, 9f, max( age - 0.04f, 0f ) ) );
			if ( cord.y > depth ) continue;
			col += mix( new Vector3( 1f, 0.3f, 0.05f ), tone, 1f - age / life ) * (7f * (1f - smoothstep( 0.02f, 0.085f, cord.x )) * (1f - age / life));
		}
		return col;
	}

	/// <summary>A blast in the air: the flash every one of them has, then by its weapon the bomb's dirty fireball on a stem of earth, the shell's fountain, a hit's metal burst; clods thrown up that fall back, sparks.</summary>
	Vector3 Blasts( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int e = 0; e < Loop.Rolled( Bangs ); e++ )
		{
			var bang = Bang[e];
			int weapon = (int)bang.w;
			float age = Now - bang.z, r = BangIs[e].y, high = BangIs[e].z;
			if ( bang.z <= 0f || weapon == Smoulder || age < 0f || age > 3.5f ) continue;
			var from = new Vector3( bang.x, Ground + high, bang.y );
			var hub = from + Up * r - eye;
			float pass = dot( hub, rd ), room = r * 2.4f + 3.5f;
			if ( pass < 0f || dot( hub, hub ) - pass * pass > room * room ) continue;
			bool low = high < 1.5f, bomb = weapon == War.Bomb && low, metal = weapon == War.Missile || weapon == War.Rocket || !low;
			if ( age < 0.2f )
			{
				var flash = Soft( eye, rd, from + Up * (low ? 0.4f * r : 0f), r * (0.3f + 0.6f * Ease( age / 0.09f )), 1f );
				col += (metal ? new Vector3( 4.6f, 4.9f, 5.6f ) : new Vector3( 6f, 4.6f, 2.6f )) * (flash.x * flash.x * (1f - age / 0.2f) * (flash.y < depth + r * 0.5f ? 1f : 0.25f));
			}
			if ( !Sparkle ) continue;
			float lasts = bomb ? 3.4f : metal ? 1.2f : 1.7f;
			if ( age < lasts )
			{
				int balls = bomb ? 9 : metal ? 4 : 6;
				float heat = exp( -age * (bomb ? 3.6f : 8f) ), seenAt = depth, seenCover = 0f;
				var seen = Vector3.Zero;
				var dirt = metal ? (weapon == War.Missile || weapon == War.Rocket ? new Vector3( 0.4f, 0.4f, 0.42f ) : new Vector3( 0.09f, 0.085f, 0.09f )) : mix( Earth * 1.2f, new Vector3( 0.075f, 0.07f, 0.068f ), bomb ? smoothstep( 0.15f, 1.4f, age ) : 0.2f );
				for ( int j = 0; j < Loop.Rolled( 9 ); j++ )
				{
					if ( j >= balls ) break;
					uint h = Random.Hash( (uint)(e * 16 + j), (uint)(bang.z * 53f) );
					float f1 = Random.Float( h ), f2 = Random.Float( h + 1u ), turn = Tau * (j / (float)balls + 0.25f * f1);
					bool crown = j >= balls - (bomb ? 3 : 2), stalk = bomb && j < 2;
					float away = stalk ? 0.04f : crown ? 0.16f : 0.4f, tall = stalk ? 0.3f + 0.4f * j : crown ? 1.05f + 0.25f * f2 : 0.4f + 0.3f * f2;
					float climb = bomb ? r * tall * (0.3f + 0.7f * Ease( age / 0.9f )) + 0.3f * age * tall : metal ? r * 0.5f * (tall - 0.6f) + 0.5f * age : r * tall * 1.3f * Ease( age / 0.4f ) * (1f - 0.5f * smoothstep( 0.6f, 1.3f, age ));
					float size = r * (bomb ? (stalk ? 0.2f : 0.33f) : metal ? 0.3f : 0.2f) * (0.8f + 0.4f * f1) * Swell( age / 0.16f ) * (1f - smoothstep( lasts * 0.45f, lasts, age + 0.25f * lasts * f2 ));
					if ( size < 0.03f ) continue;
					var centre = from + new Vector3( sin( turn ), 0f, cos( turn ) ) * (r * away * (metal ? 1.4f : 1f) * (0.35f + 0.65f * Ease( age / 0.5f ))) + Up * climb;
					var to = centre - eye;
					float run = dot( to, rd ), off2 = dot( to, to ) - run * run;
					if ( off2 >= size * size ) continue;
					float t = run - sqrt( size * size - off2 );
					if ( t <= 0f || t >= depth ) continue;
					seenCover = max( seenCover, smoothstep( 0f, 0.14f, 1f - off2 / (size * size) ) );
					if ( t >= seenAt ) continue;
					var n = (rd * t - to) / size;
					float warm = heat * (crown ? 0.75f : 1f) * (0.6f + 0.8f * f1), shade = Billow( n, rd );
					seen = mix( dirt * (0.8f + 0.4f * f2) * shade, Blaze( warm * 1.3f ) * (1f + 4f * warm), clamp( warm * 1.8f, 0f, 1f ) ) + Blaze( 0.5f ) * (0.6f * heat * max( -n.y, 0f ));
					seenAt = t;
				}
				col = mix( col, seen, seenCover );
			}
			if ( metal ) { if ( age < 0.65f ) col = Shower( col, eye, rd, depth, from, (uint)e + (uint)(bang.z * 31f), 14, 11f, age, new Vector3( 0.9f, 0.95f, 1f ) ); continue; }
			if ( age > 1.9f ) continue;
			int count = bomb ? 14 : weapon == Crash ? 6 : 9;
			for ( int j = 0; j < Loop.Rolled( 14 ); j++ )
			{
				if ( j >= count ) break;
				uint h = Random.Hash( (uint)(e * 16 + j), (uint)(bang.z * 97f) );
				float turn = Tau * Random.Float( h ), up = (5f + 6f * Random.Float( h + 1u )) * (bomb ? 1f : 0.8f), away = (0.5f + 2.4f * Random.Float( h + 2u )) * r / 2.7f, lands = up / 9f;
				if ( age > lands + 0.25f ) continue;
				float t1 = min( age, lands ), t0 = max( t1 - 0.014f, 0f );
				var flat = new Vector3( sin( turn ), 0f, cos( turn ) ) * away;
				var cord = Near( eye, rd, from + flat * t1 + Up * (up * t1 - 9f * t1 * t1 + 0.08f), from + flat * t0 + Up * (up * t0 - 9f * t0 * t0 + 0.08f) );
				if ( cord.y > depth ) continue;
				float size = (0.06f + 0.06f * Random.Float( h + 3u )) * (age > lands ? 1f - (age - lands) / 0.25f : 1f);
				col = mix( col, mix( new Vector3( 0.07f, 0.045f, 0.025f ), Sand * 0.7f, Random.Float( h + 4u ) * 0.5f ), 1f - smoothstep( size * 0.6f, size, cord.x ) );
			}
		}
		return col;
	}

	/// <summary>What the seats leave behind them: vapour off a plane's wingtips and the glow of its engine, the dust a tank's tracks and a sprinting soldier's boots raise.</summary>
	Vector3 Wakes( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Forms[k].w < 0.5f ) continue;
			var u = Units[k];
			int kind = (int)Forms[k].x;
			var c = new Vector3( u.x, Ground + u.y, u.z );
			var way = new Vector3( sin( u.w ), 0f, cos( u.w ) );
			if ( kind == War.Plane )
			{
				var jet = Soft( eye, rd, c - way * 2.1f, 0.55f, 1f );
				if ( Glowing && jet.y < depth ) col += new Vector3( 1f, 0.55f, 0.2f ) * (1.4f * jet.x * jet.x * (0.8f + 0.2f * sin( Now * 47f + k )));
				if ( !Sparkle || abs( rd.y ) < 1e-3f ) continue;
				float t = (c.y + 0.1f - eye.y) / rd.y;
				if ( t <= 0f || t > depth ) continue;
				var q = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
				if ( length( q - new Vector2( u.x, u.z ) ) > 13f ) continue;
				float best = 1e9f, where = 0f;
				var a = new Vector2( Wk[k * Wake].x, Wk[k * Wake].z );
				for ( int j = 1; j < Loop.Rolled( Wake ); j++ )
				{
					var b = new Vector2( Wk[k * Wake + j].x, Wk[k * Wake + j].z );
					var ab = b - a;
					float h = clamp( dot( q - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f ), gap = length( q - a - ab * h );
					if ( gap < best ) { best = gap; where = (j - 1f + h) / (Wake - 1f); }
					a = b;
				}
				float streak = Band( best - 1.7f, 0.05f + 0.1f * where ) * (1f - where) * smoothstep( 0.03f, 0.12f, where ) * (where < 0.97f ? 1f : 0f);
				col = mix( col, new Vector3( 0.9f, 0.92f, 0.95f ), 0.6f * streak );
				continue;
			}
			if ( !Sparkle ) continue;
			var hub = c + Up * 0.5f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 36f ) continue;
			for ( int j = 1; j < Loop.Rolled( Wake - 1 ); j++ )
			{
				var p = Wk[k * Wake + j]; var next = Wk[k * Wake + j + 1];
				float age = Now - p.w, fast = length( new Vector2( p.x - next.x, p.z - next.z ) ) / WakeEvery;
				float kicked = kind == War.Tank ? clamp( fast / War.TankSpeed, 0f, 1f ) : smoothstep( 3.8f, 4.8f, fast ) * 0.4f;
				if ( kicked < 0.05f || age > 1f ) continue;
				float size = (kind == War.Tank ? 0.5f : 0.18f) + (kind == War.Tank ? 0.9f : 0.36f) * age;
				var puff = Soft( eye, rd, new Vector3( p.x, Ground + 0.25f + 0.5f * age, p.z ) - way * (kind == War.Tank ? 1.2f : 0.2f), size, 1f );
				if ( puff.x <= 0f || puff.y - size > depth ) continue;
				var on = eye + rd * puff.y;
				float body = puff.x * (0.45f + 0.55f * Noise( new Vector2( on.x * 2.6f + on.z * 2.1f + j, on.y * 2.4f - age * 2f ) ));
				col = mix( col, Sand * 0.85f + col * 0.3f, clamp( body * kicked * (1f - age) * (1f - age) * 0.55f * clamp( (depth - puff.y + size) / size, 0f, 1f ), 0f, 0.8f ) );
			}
		}
		return col;
	}

	/// <summary>A seat put out, by the kind it was: a soldier's star and puff, a tank's flash and the smoke of its wreck, the fire on a falling jet; and over each the seat's badge, rising, so that everyone sees who went.</summary>
	Vector3 Wrecks( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Wrecked || age < 0f || age > 5f ) continue;
			int kind = (int)floor( EvIs[e].y + 0.5f ), seat = clamp( (int)EvIs[e].x, 0, Party.Max - 1 );
			var from = new Vector3( ev.x, Ground + EvIs[e].w, ev.y );
			var hub = from + Up * 2f - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 150f ) continue;
			var tint = Seat( party, seat );
			if ( kind == War.Plane && age < JetFalls + 0.1f )
			{
				var fire = Soft( eye, rd, FallAt( ev, EvIs[e], EvGo[e], age ) + Up * (Ground + 0.4f), 1.1f + 0.3f * sin( Now * 31f ), 1f );
				if ( fire.y < depth + 0.6f )
				{
					var on = eye + rd * fire.y;
					float lick = Noise( new Vector2( on.x * 3f + on.z * 2f, on.y * 3f - Now * 9f ) );
					col = mix( col, Blaze( fire.x * (0.6f + 0.7f * lick) ) * (1.5f + 4f * fire.x), clamp( fire.x * (0.6f + lick) * 1.4f, 0f, 0.95f ) * (Sparkle ? 1f : 0.6f) );
				}
				if ( Sparkle ) col = Shower( col, eye, rd, depth, from, (uint)e + (uint)(ev.z * 31f), 10, 8f, age, Hot );
			}
			if ( kind == War.Tank )
			{
				if ( age < 0.25f )
				{
					var flash = Soft( eye, rd, from + Up * 1.1f, 1.2f + 2.2f * Ease( age / 0.12f ), 1f );
					col += new Vector3( 6f, 4.4f, 2.2f ) * (flash.x * flash.x * (1f - age / 0.25f));
				}
				if ( Sparkle )
				{
					if ( age < 0.7f ) col = Shower( col, eye, rd, depth, from + Up * 1.2f, (uint)e + (uint)(ev.z * 31f), 12, 10f, age, Hot );
					float burns = 1f - smoothstep( 3.6f, 5f, age );
					float seenAt = depth, seenCover = 0f;
					var seen = Vector3.Zero;
					for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
					{
						float life = fract( age * 0.42f + j / 6f ), size = (0.3f + 0.75f * sin( life * 3.1416f )) * burns;
						if ( age < life / 0.42f || size < 0.03f ) continue;
						var to = from + new Vector3( 0.45f * sin( life * 5f + j ), 0.9f + 4.4f * life, 0.45f * cos( life * 4f + j * 2f ) ) - eye;
						float run = dot( to, rd ), off2 = dot( to, to ) - run * run;
						if ( off2 >= size * size ) continue;
						float t = run - sqrt( size * size - off2 );
						if ( t <= 0f || t >= depth ) continue;
						seenCover = max( seenCover, smoothstep( 0f, 0.14f, 1f - off2 / (size * size) ) );
						if ( t >= seenAt ) continue;
						var n = (rd * t - to) / size;
						float shade = Billow( n, rd );
						seen = mix( Blaze( 0.7f ) * 3f, new Vector3( 0.06f, 0.056f, 0.054f ) * shade, smoothstep( 0.02f, 0.2f, life ) ) + Blaze( 0.5f ) * (0.5f * max( -n.y, 0f ) * (1f - life));
						seenAt = t;
					}
					col = mix( col, seen, seenCover );
				}
			}
			if ( kind == War.Soldier && age < 0.9f && Sparkle )
			{
				var puff = Soft( eye, rd, from + Up * (0.6f + 0.8f * age), 0.7f + 1.3f * age, 1f );
				if ( puff.y < depth + 0.5f ) col = mix( col, Sand * 0.9f + col * 0.3f, clamp( puff.x * (1f - age / 0.9f) * 0.7f, 0f, 0.8f ) );
			}
			if ( kind != War.Plane && age < 0.45f )
			{
				var q = Facing( eye, rd, from + Up * 1.2f ) / (2.3f * Swell( age / 0.12f ));
				float far = length( q ), spoke = abs( fract( atan( q.y, q.x ) * 9f / Tau + 0.13f ) * 2f - 1f ), tip = mix( 0.42f, 1f, spoke * spoke ), fade = 1f - smoothstep( 0.3f, 0.45f, age );
				col = mix( col, Ink, (1f - smoothstep( tip + 0.06f, tip + 0.1f, far )) * fade );
				col = mix( col, mix( Yellow, tint, 0.35f ) * 2.2f, (1f - smoothstep( tip - 0.03f, tip, far )) * fade );
				col = mix( col, new Vector3( 3.2f, 3.1f, 2.8f ), (1f - smoothstep( tip * 0.5f - 0.03f, tip * 0.5f, far )) * fade );
			}
			if ( age > 0.15f && age < 1.7f )
			{
				float up = (age - 0.15f) / 1.55f;
				var q = Facing( eye, rd, from + Up * (1.6f + 3.4f * Ease( up )) ) / (0.95f * Swell( (age - 0.15f) / 0.16f ));
				float shape = Badge( seat % 4, q ), fade = 1f - smoothstep( 0.75f, 1f, up );
				col = mix( col, Ink, (1f - smoothstep( 0.1f, 0.16f, shape )) * fade );
				col = mix( col, tint * 2.4f, (1f - smoothstep( -0.03f, 0.02f, shape )) * fade );
				col = mix( col, Ink, (1f - smoothstep( 0.05f, 0.09f, abs( abs( q.x ) - abs( q.y ) ) )) * step( max( abs( q.x ), abs( q.y ) ), 0.3f ) * fade );
			}
		}
		return col;
	}

	/// <summary>The glow of a kind's outline about a point: a soldier upright, a tank long and low, a plane's cross.</summary>
	static float Ghost( int kind, Vector3 at, float heading, float size, Vector3 eye, Vector3 rd )
	{
		var way = new Vector3( sin( heading ), 0f, cos( heading ) ) * size; var side = new Vector3( way.z, 0f, -way.x );
		if ( kind == War.Soldier ) return 1f - smoothstep( 0.2f * size, 0.36f * size, Near( eye, rd, at + Up * (0.3f * size), at + Up * (1.6f * size) ).x );
		if ( kind == War.Tank ) return 1f - smoothstep( 0.5f * size, 0.8f * size, Near( eye, rd, at + Up * (0.6f * size) - way * 1.1f, at + Up * (0.6f * size) + way * 1.1f ).x );
		return 1f - smoothstep( 0.14f * size, 0.3f * size, min( Near( eye, rd, at - way * 1.9f, at + way * 1.9f ).x, Near( eye, rd, at - side * 1.7f, at + side * 1.7f ).x ) );
	}

	/// <summary>A change of kind: a ring of bright panels springing out round the seat, a flash, the old kind's ghost folding down as the new one's opens, sparks in the seat's colour.</summary>
	Vector3 Changes( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Changed || age < 0f || age > 0.55f ) continue;
			int seat = clamp( (int)EvIs[e].x, 0, Party.Max - 1 );
			var u = Units[seat];
			var c = new Vector3( u.x, Ground + u.y, u.z );
			var hub = c + Up - eye;
			float pass = dot( hub, rd );
			if ( pass < 0f || dot( hub, hub ) - pass * pass > 30f ) continue;
			var tint = Seat( party, seat ); var bright = mix( tint, Cream, 0.35f );
			float fade = 1f - age / 0.55f, fold = clamp( age / War.ChangeSeconds, 0f, 1f );
			var flash = Soft( eye, rd, c + Up * 0.9f, 1.6f, 1f );
			col += bright * (3.5f * flash.x * flash.x * exp( -age * 13f ));
			col += bright * (1.6f * Ghost( (int)floor( EvIs[e].y + 0.5f ), c, u.w + 5f * fold, 1f - 0.85f * Ease( fold ), eye, rd ) * (1f - fold));
			col += new Vector3( 1.4f, 1.35f, 1.2f ) * (Ghost( (int)floor( EvIs[e].z + 0.5f ), c, u.w, 0.3f + 0.7f * Ease( fold ), eye, rd ) * fold * fade);
			var o = new Vector2( eye.x - c.x, eye.z - c.z ); var d = new Vector2( rd.x, rd.z );
			float wide = 1.2f + 1.3f * Swell( age / 0.16f ), a = dot( d, d ), b = dot( o, d ), disc = b * b - a * (dot( o, o ) - wide * wide);
			if ( a > 1e-5f && disc > 0f )
			{
				for ( int face = 0; face < 2; face++ )
				{
					float t = (-b + (face == 0 ? -1f : 1f) * sqrt( disc )) / a;
					if ( t <= 0f || t > depth ) continue;
					var on = eye + rd * t;
					float tall = (on.y - c.y) / 2.4f + (u.y > 1f ? 0.5f : 0f), round = atan( on.x - c.x, on.z - c.z ) * 10f / Tau + age * 2.5f;
					if ( tall < 0f || tall > 1f ) continue;
					var cell = new Vector2( floor( round ), floor( tall * 3f ) );
					var within = new Vector2( fract( round ), fract( tall * 3f ) ) - new Vector2( 0.5f, 0.5f );
					float panel = (1f - smoothstep( 0.34f, 0.42f, max( abs( within.x ), abs( within.y ) ) )) * step( 0.35f, Hash( cell + new Vector2( floor( Now * 18f ), seat ) ) );
					col += bright * (panel * fade * (face == 0 ? 2.6f : 1.1f) * (1f - 0.5f * tall));
				}
			}
			if ( Sparkle ) col = Shower( col, eye, rd, depth, c + Up * 0.9f, (uint)e + (uint)(ev.z * 31f), 10, 7f, age, bright );
		}
		return col;
	}

	/// <summary>The storey's hero moment, a blast shrugged off by a change made just in time: a shield round the seat, a wave across it from where the blast struck, its lattice bright, a star where it took the blow and a shower of sparks thrown back.</summary>
	Vector3 Shields( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var party = Scene.First<Party>();
		for ( int e = 0; e < Loop.Rolled( Events ); e++ )
		{
			var ev = Ev[e];
			float age = Now - ev.z;
			if ( (int)ev.w != Shielded || age < 0f || age > 0.9f ) continue;
			int seat = clamp( (int)EvIs[e].x, 0, Party.Max - 1 ), kind = (int)Forms[seat].x;
			var u = Units[seat];
			float r = (kind == War.Plane ? 2.6f : kind == War.Tank ? 2.2f : 1.5f) * (0.85f + 0.15f * Swell( age / 0.12f ));
			var c = new Vector3( u.x, Ground + u.y + (kind == War.Plane ? 0f : 0.8f), u.z );
			var hub = c - eye;
			float pass = dot( hub, rd ), miss2 = dot( hub, hub ) - pass * pass;
			if ( pass < 0f || miss2 > 40f ) continue;
			var tint = Seat( party, seat ); var bright = mix( tint, Cream, 0.25f );
			float fade = (1f - age / 0.9f) * (1f - age / 0.9f);
			var blow = (new Vector3( EvGo[e].x, EvGo[e].y, EvGo[e].z ) + Up * 0.01f).Normal;
			if ( miss2 < r * r )
			{
				float half = sqrt( r * r - miss2 ), t = pass - half;
				if ( t > 0f && t < depth + 0.5f )
				{
					var n = (rd * t - hub) / r;
					float edge = pow( 1f - max( -dot( n, rd ), 0f ), 2.2f ), wave = Band( dot( n, blow ) - (1f - 2.4f * age / 0.5f), 0.22f );
					float net = max( Band( fract( atan( n.x, n.z ) * 9f / Tau + n.y * 1.5f ) - 0.5f, 0.07f ), Band( fract( n.y * 3.5f + 0.25f ) - 0.5f, 0.07f ) );
					col += bright * ((1.6f * edge + (0.5f + 2.8f * wave) * net + 1.4f * wave + 0.12f) * fade * 2.2f);
				}
			}
			var q = Facing( eye, rd, c + blow * r ) / (1.5f * Swell( age / 0.1f ));
			float star = max( Band( q.x, 0.035f + 0.02f * abs( q.y ) ) * step( abs( q.y ), 1f ) * (1f - abs( q.y )), Band( q.y, 0.035f + 0.02f * abs( q.x ) ) * step( abs( q.x ), 1f ) * (1f - abs( q.x )) );
			col += new Vector3( 5f, 4.8f, 4.2f ) * (star * max( 1f - age / 0.35f, 0f ));
			if ( Sparkle ) col = Shower( col, eye, rd, depth, c + blow * r, (uint)e + (uint)(ev.z * 31f), 16, 12f, age, bright );
		}
		return col;
	}

	/// <summary>A lock in the making and a missile on its way: a line from the soldier to its plane, a bracket closing round the plane and going red when the lock is whole, a diamond on whoever a missile is after.</summary>
	Vector3 Locks( Vector3 col, Vector3 eye, Vector3 rd )
	{
		var party = Scene.First<Party>();
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var hunt = Hunted[k];
			if ( Forms[k].w < 0.5f || (hunt.x <= 0.01f && hunt.z < 0.5f) ) continue;
			var u = Units[k];
			int kind = (int)Forms[k].x;
			float girth = kind == War.Plane ? 1f : kind == War.Tank ? 0.8f : 0.5f;
			var c = new Vector3( u.x, Ground + u.y + (kind == War.Plane ? 0.3f : 0.9f), u.z );
			bool mine = k == ViewSeat;
			if ( hunt.x > 0.01f )
			{
				int by = clamp( (int)hunt.y, 0, Party.Max - 1 );
				bool whole = hunt.x >= 0.99f;
				var tone = whole ? Red * (0.75f + 0.25f * sin( Now * 20f )) : mix( Seat( party, by ) * 1.6f, Red, 0.6f * hunt.x );
				var cord = Near( eye, rd, new Vector3( Units[by].x, Ground + Units[by].y + 1.4f, Units[by].z ), c );
				float reach = length( new Vector3( Units[by].x - u.x, Units[by].y + 1.1f - u.y, Units[by].z - u.z ) );
				float thread = (1f - smoothstep( 0.025f, 0.06f, cord.x )) * (whole ? 1f : step( 0.5f, fract( cord.z * reach * 1.3f - Now * 5f ) ) * step( cord.z, hunt.x ));
				col = mix( col, tone, 0.85f * thread );
				float size = mix( 4.2f, 2.5f, Ease( hunt.x ) ) * girth, spin = (1f - hunt.x) * 0.8f;
				var q = Facing( eye, rd, c );
				q = new Vector2( q.x * cos( spin ) - q.y * sin( spin ), q.x * sin( spin ) + q.y * cos( spin ) );
				float box = max( abs( q.x ), abs( q.y ) ), corner = step( size * 0.5f, min( abs( q.x ), abs( q.y ) ) );
				col = mix( col, Ink, 0.5f * Band( box - size, 0.16f ) * corner );
				col = mix( col, tone, 0.95f * Band( box - size, mine ? 0.11f : 0.08f ) * corner );
			}
			if ( hunt.z > 0.5f )
			{
				var q = Facing( eye, rd, c );
				float size = (2.6f + 0.25f * sin( Now * 13f )) * girth, rhomb = abs( q.x ) + abs( q.y );
				col = mix( col, Ink, 0.5f * Band( rhomb - size, 0.18f ) );
				col = mix( col, Red * (0.8f + 0.2f * sin( Now * 26f )), 0.95f * Band( rhomb - size, mine ? 0.13f : 0.09f ) );
			}
		}
		return col;
	}

	/// <summary>The dust that hangs over the ground the barrage has taken.</summary>
	Vector3 Dust( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		if ( rd.y > -0.05f ) return col;
		float cover = 0f;
		for ( int layer = 0; layer < 3; layer++ )
		{
			float t = (Ground + 0.5f + 0.8f * layer - eye.y) / rd.y;
			if ( t <= 0f || t > depth ) continue;
			var q = new Vector2( eye.x + rd.x * t, eye.z + rd.z * t );
			float over = length( q ) - FrontAt;
			if ( over < 0f || abs( q.x ) > WarTable.Half + 1f || abs( q.y ) > WarTable.Half + 1f ) continue;
			cover += 0.1f * smoothstep( 0f, 2.5f, over ) * smoothstep( 0.35f, 0.8f, Noise( q * 0.55f + new Vector2( Now * 0.35f + layer * 3.1f, Now * 0.2f ) ) );
		}
		return mix( col, new Vector3( 0.34f, 0.22f, 0.16f ) + col * 0.3f, min( cover, 0.28f ) );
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
			if ( y > -0.8f && y < 9f && abs( p.x ) < Span + 8f && abs( p.z ) < Span + 8f )
			{
				var surface = Scene.Albedo.Sample( px.Uv );
				var normal = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
				if ( surface.a >= 0.5f && normal.Length > 0.5f )
				{
					var n = normal.Normal;
					if ( GlowCount > 0 ) col += Lit( p, n, surface.Rgb );
					if ( n.y > 0.5f && y < 0.5f && abs( p.x ) < Span && abs( p.z ) < Span )
					{
						var xz = new Vector2( p.x, p.z );
						if ( abs( y ) < 0.3f ) col = Scars( col, xz );
						if ( FrontOn ) col = Veil( col, xz );
						col = Tells( col, xz );
						if ( ShCount > 0 ) col = Incoming( col, xz );
						col = Flashes( col, xz );
					}
				}
			}
		}
		float nearest = depth, behind = depth;
		if ( Aloft ) col = Flak( col, eye, rd, depth );
		if ( ShCount > 0 ) col = Bodies( col, eye, rd, depth, out nearest );
		if ( Now - EvAt < 2.5f ) { behind = nearest; col = Tossed( col, eye, rd, behind, out nearest ); }
		if ( Now - BangAt < 3.6f ) col = Blasts( col, eye, rd, nearest );
		if ( Sparkle )
			for ( int t = 0; t < Loop.Rolled( Trails ); t++ )
			{
				if ( Threads == 0 ) break;
				col = Thread( col, t, eye, rd, nearest );
			}
		col = Wakes( col, eye, rd, nearest );
		if ( Now - EvAt < 5.1f )
		{
			col = Wrecks( col, eye, rd, nearest );
			col = Changes( col, eye, rd, nearest );
			col = Shields( col, eye, rd, nearest );
		}
		if ( FrontOn && Sparkle ) col = Dust( col, eye, rd, nearest );
		col = Locks( col, eye, rd );
		if ( EndAt > 0f && Glowing )
		{
			float gone = Now - EndAt;
			col = mix( col, new Vector3( 3.2f, 3f, 2.7f ), 0.92f * smoothstep( 0.5f, 1.05f, gone ) * exp( -max( gone - 1.05f, 0f ) * 2.4f ) );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
