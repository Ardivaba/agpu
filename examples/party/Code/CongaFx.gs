using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the conga, read from Conga's ledgers and never written into its rules. Each
/// frame the seats, the guests and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the dance floor and in the air over it.
/// Every line is one rope on the floor in its seat's colour, from the seat through every guest in order, with a ring
/// round every guest's feet: the front part, which holds, is a solid thick rope, and the back part, which can be cut
/// loose, a thin paler rope of dashes; the line of a seat somebody plays is thicker and white dashes run up its front
/// to its head. A rope that is stretched (guests running to their new place) is thin. While a leader dawdles, its
/// last guest's rope and a ring round that guest blink red, faster as the guest is about to leave; when it leaves, a
/// red cross and a ring mark where it let go and its rope trails after it and fades.
/// Every seat stands in a ring of its colour; a seat somebody plays wears a wider broken ring that turns and a wedge
/// of its colour over its head, in front of everything. Over every seat is the number of guests it leads, in its
/// colour, which swells white when it grows and shrinks red when it is robbed: that is the floor's only scoreboard.
/// Numbers that would cover one another in the picture are stacked in height.
/// The seat that leads wears a gold crown over its number and a ring of gold dashes round its feet; the crown flies
/// to a new leader.
/// A guest who dances alone stands in a soft white ring (faint until it can be taken). A guest that cannot be taken
/// wears a bright closed ring in its line's colour that runs out as that ends, and blinks at the last.
/// A cut: a slash along the thief's dash where the line was cut, in the thief's colour, and a ring from it; the taken
/// guests' rope turns from the old colour to the new through white; "+N" rises by the thief's number and a red "-N"
/// by the robbed seat's. All of it bigger the more guests changed hands; from BigCut guests on, the whole floor
/// flashes in the thief's colour and a shock ring runs to its edges.
/// A guest joining a line: a ring pops out of it in the line's colour. Guests coming onto the floor: a white ring
/// closes on each. The last seconds: the floor's edge beats red, faster and faster, and a white line runs in from
/// the edge when they begin. The winner: its rope lights up gold from head to tail, the other ropes go dull.
/// PARTY LIGHTS in the effects panel (F1) switches the dim pools of warm white light that drift over the floor and beat
/// with the music, the lamps that chase round its edge and the winner's column of light; PARTICLES the trail behind
/// a dashing seat, the confetti and the star of a cut and the winner's stars. Everything else is a mark of the game
/// and always draws.
/// </summary>
[Title( "Conga effects" ), Category( "Party" ), Icon( "celebration" ), Order( 99 )]
public sealed class CongaFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f;
	/// <summary>The rings round a seat's feet, from its middle: its own and the one of a seat somebody plays; round a guest's: its line's, the one that says it cannot be taken, the one of a guest who dances alone.</summary>
	public const float FootAt = 0.72f, Mine = 1.12f, GuestAt = 0.42f, ShieldAt = 0.62f, FreeAt = 0.56f;
	/// <summary>Half the width of a line's rope at its head, and of the line of a seat somebody plays.</summary>
	public const float Rope = 0.12f, RopeMine = 0.2f;
	/// <summary>A seat's number is NumberTall metres tall and its middle NumberHigh over the floor (MineTall and MineHigh for a seat somebody plays, whose wedge hangs MarkHigh over the floor under it); a figure's strokes are Thick of its height to either side, inked Rim further.</summary>
	public const float NumberHigh = 3.05f, NumberTall = 1.3f, MineHigh = 4f, MineTall = 1.65f, MarkHigh = 2.62f, Thick = 0.088f, Rim = 0.075f, CrownTall = 0.9f;
	/// <summary>The floor under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>The music's beats a minute; a cut of BigCut guests or more is the floor's big moment.</summary>
	public const float Tempo = 100f, BigCut = 6f;
	/// <summary>Two numbers nearer than Apart metres across the picture are stacked Clear metres apart in height; a metre of floor away from the camera is Tilt of a metre up the picture, a metre of height Rise.</summary>
	public const float Apart = 2f, Clear = 1.8f, Tilt = 0.69f, Rise = 0.72f, LeaveSeconds = 0.6f;
	public const float CutSeconds = 0.75f, TallySeconds = 1.3f, JoinSeconds = 0.35f, ComeSeconds = 0.6f, SnapSeconds = 0.3f, PopSeconds = 0.5f, LedSeconds = 0.4f, TrailSeconds = 0.35f, ConfettiSeconds = 1.7f, Longest = 1.7f;
	public const int Hits = 16, Confetti = 16;
	public const float ShowLap = 12f, Coil = 3.2f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Pale = new Vector3( 0.8f, 0.8f, 0.86f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Warm = new Vector3( 1.2f, 1.08f, 0.9f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );
	static readonly int[] Wires = { 0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F };

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: marks nobody plays for, twelve seconds long and then again, every seat on its first spot and the guests laid out in coils behind them (the bodies are not moved). 1: seat 0, played by somebody, leads 5, seat 4 leads 9 and wears the crown, seat 2 leads 3, seat 1 4, seat 5 2, seat 6 6, seat 7 1, seat 3 none. Two guests come onto the floor at 0.5; one of them joins seat 3 at 1.5. Seat 0 dashes from 2.78 and at 3 cuts seat 4's line behind its second guest: seven guests run over, the crown flies to seat 0. Seat 2 cuts the last guest off seat 6's line at 6. The last seconds begin at 7.5. Seat 6 dawdles from 8 and its last guest leaves at 9.5. Seat 0 wins at 10.5.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: TestShow begins this many seconds after the round does, and the round is played until then.</summary>
	[Property] public float TestShowAfter { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one somebody plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public float Broke;           // seconds since the floor broke (-1: it has not)
	[Local] public int Handled;           // events of the conga already seen
	[Local] public int HitNext;           // marks so far; mark n is in slot n % Hits
	[Local] public int Leads;             // the seat that wears the crown (-1: nobody)
	[Local] public float LedAt;           // Clock the crown last changed heads
	[Local] public Vector2 LedFrom;       // where the seat that wore it stood
	[Local] public bool Ending;           // the round's last seconds have begun
	[Local] public float LateAt;          // Clock they began
	[Local] public float Hurry;           // how far through them the round is 0..1
	[Local] public float Throb;           // beats of the edge so far in them
	[Local] public float Bar;             // beats of the music so far
	[Local] public float BigAt;           // Clock of the last big cut
	[Local] public int BigSeat;           // the seat that made it
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Party.Max )] public Vector4[] Foot;      // a seat: x, z, 0 = in the round (-1: not), 1 = somebody plays it
	[Buffer( Party.Max )] public Vector4[] Tally;     // guests it leads, Clock that last changed, 1 = it grew then (-1: it shrank), metres it has fallen with the floor
	[Buffer( Party.Max )] public Vector4[] Paint;     // its colour
	[Buffer( Party.Max )] public Vector4[] Rush;      // where its last dash began: x, z, the Clock, Clock it was last dashing
	[Buffer( Party.Max )] public Vector4[] Hold;      // the first place of its line that can be cut loose, how near its last guest is to leaving because it dawdles 0..1, metres its number is raised to stand clear of another's
	[Buffer( Conga.Guests )] public Vector4[] Mate;     // a guest: x, z, and where the one ahead of it in its line is: x, z
	[Buffer( Conga.Guests )] public Vector4[] MateIs;   // the seat whose line it is in + 1 (0: it dances alone, -1: it is not on the floor), its place in the line, seconds it still cannot be taken, out of how many
	[Buffer( Conga.Guests )] public Vector4[] MateWas;  // what it was before (as MateIs.x), Clock that changed, Clock it came onto the floor
	[Buffer( Hits )] public Vector4[] Hit;            // x, z, the Clock, what (Conga.Joined, Conga.Cut)
	[Buffer( Hits )] public Vector4[] HitIs;          // the seat whose doing it was, the seat that was robbed (-1: nobody), how many guests
	[Buffer( Hits )] public Vector4[] HitWay;         // the way the seat was going (x, z)

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	static Vector2 Unit( Vector2 v ) => v / max( length( v ), 1e-4f );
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

	static float Stroke( Vector2 p, Vector2 a, Vector2 b ) => Along( p, a, b ).x;
	/// <summary>A ring painted over its dark outline.</summary>
	static Vector3 Ringed( Vector3 col, Vector3 paint, float off, float wide, float much, float soft )
	{
		col = mix( col, Ink, 0.75f * much * Line( off, wide + 0.06f, soft ) );
		return mix( col, paint, much * Line( off, wide, soft ) );
	}

	static Vector3 Hue( float h )
	{
		float r = abs( fract( h ) * 6f - 3f ) - 1f, g = abs( fract( h + 0.6667f ) * 6f - 3f ) - 1f, b = abs( fract( h + 0.3333f ) * 6f - 3f ) - 1f;
		return new Vector3( clamp( r, 0f, 1f ), clamp( g, 0f, 1f ), clamp( b, 0f, 1f ) );
	}

	/// <summary>How far q (in figure heights from the figure's middle) is from the strokes of a figure: 0 to 9, 10 a plus, 11 a minus.</summary>
	static float Figure( int which, Vector2 q )
	{
		float w = 0.24f, h = 0.44f;
		float dash = Stroke( q, new Vector2( -w, 0f ), new Vector2( w, 0f ) );
		if ( which == 11 ) return dash;
		if ( which == 10 ) return min( dash, Stroke( q, new Vector2( 0f, -w ), new Vector2( 0f, w ) ) );
		int lit = Wires[clamp( which, 0, 9 )];
		float near = (lit & 64) != 0 ? dash : 9f;
		if ( which == 1 ) near = Stroke( q, new Vector2( w, h ), new Vector2( w - 0.22f, h - 0.18f ) );
		if ( (lit & 1) != 0 ) near = min( near, Stroke( q, new Vector2( -w, h ), new Vector2( w, h ) ) );
		if ( (lit & 2) != 0 ) near = min( near, Stroke( q, new Vector2( w, h ), new Vector2( w, 0f ) ) );
		if ( (lit & 4) != 0 ) near = min( near, Stroke( q, new Vector2( w, 0f ), new Vector2( w, -h ) ) );
		if ( (lit & 8) != 0 ) near = min( near, Stroke( q, new Vector2( -w, -h ), new Vector2( w, -h ) ) );
		if ( (lit & 16) != 0 ) near = min( near, Stroke( q, new Vector2( -w, 0f ), new Vector2( -w, -h ) ) );
		if ( (lit & 32) != 0 ) near = min( near, Stroke( q, new Vector2( -w, h ), new Vector2( -w, 0f ) ) );
		return near;
	}

	/// <summary>How far q (in figure heights from the number's middle) is from the strokes of a number 0 to 99, leaning; lead 1 puts a plus before it, 2 a minus.</summary>
	static float Numeral( int number, int lead, Vector2 q )
	{
		int value = clamp( number, 0, 99 ), tens = value / 10, count = (tens > 0 ? 2 : 1) + (lead > 0 ? 1 : 0), at = 0;
		float pitch = 0.76f, x = q.x - 0.14f * q.y + 0.5f * pitch * (count - 1), near = 9f;
		if ( lead > 0 ) { near = Figure( 9 + lead, new Vector2( x, q.y ) ); at++; }
		if ( tens > 0 ) { near = min( near, Figure( tens, new Vector2( x - pitch * at, q.y ) ) ); at++; }
		return min( near, Figure( value - tens * 10, new Vector2( x - pitch * at, q.y ) ) );
	}

	/// <summary>Strokes `near` away, painted over their dark outline.</summary>
	static Vector3 Inked( Vector3 col, Vector3 paint, float near, float fine, float much )
	{
		col = mix( col, Ink, 0.93f * much * (1f - smoothstep( Thick + Rim - fine, Thick + Rim + fine, near )) );
		return mix( col, paint, much * (1f - smoothstep( Thick - fine, Thick + fine, near )) );
	}

	/// <summary>For pictures: where the guest at a place of seat k's line stands, the line a coil behind the seat's first spot.</summary>
	static Vector2 Staged( int k, int place )
	{
		var head = Conga.SpawnAt( k );
		var inward = Unit( -head );
		var aside = new Vector2( -inward.y, inward.x ) * (inward.x * head.y > 0f ? -1f : 1f);
		float turn = Conga.Gap * (place + 1f) / Coil;
		var at = head + inward * (Coil * sin( turn )) + aside * (Coil * (1f - cos( turn )));
		return new Vector2( clamp( at.x, -Conga.Wide + 0.5f, Conga.Wide - 0.5f ), clamp( at.y, -Conga.Deep + 0.5f, Conga.Deep - 0.5f ) );
	}

	Vector3 Tone( int seat ) { var paint = Paint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( paint.x, paint.y, paint.z ); }

	void Marked( int slot, int what, Vector2 at, float when, float seat, float other, float much, Vector2 way )
	{
		Hit[slot] = new Vector4( at.x, at.y, when, what );
		HitIs[slot] = new Vector4( seat, other, much, 0f );
		HitWay[slot] = new Vector4( way.x, way.y, 0f, 0f );
	}

	void Noted( int what, Vector2 at, float when, float seat, float other, float much, Vector2 way )
	{
		int slot = HitNext % Hits;
		HitNext++;
		Marked( slot, what, at, when, seat, other, much, way );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var conga = Scene.First<Conga>();
		bool here = party.IsValid() && party.Floor == Party.Conga && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !conga.IsValid() || !conga.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		bool fresh = !Live || conga.Round != Round;
		if ( fresh )
		{
			Live = true; Round = conga.Round; Began = Now; before = Now; Handled = 0; HitNext = 0; Leads = -1; LedAt = -100f; LedFrom = Vector2.Zero; Ending = false; LateAt = -100f; Hurry = 0f; Throb = 0f; Bar = 0f; BigAt = -100f; BigSeat = 0; Winner = -1; WonAt = -100f;
			for ( int k = 0; k < Party.Max; k++ ) { Tally[k] = new Vector4( 0f, -100f, 0f, 0f ); Rush[k] = new Vector4( 0f, 0f, -100f, -100f ); Hold[k] = Vector4.Zero; }
			for ( int g = 0; g < Conga.Guests; g++ ) { Mate[g] = Vector4.Zero; MateIs[g] = new Vector4( -1f, 0f, 0f, 1f ); MateWas[g] = new Vector4( -1f, -100f, -100f, 0f ); }
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitWay[i] = Vector4.Zero; }
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Conga );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Broke = party.Phase == Party.Break ? party.Since : -1f;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		Bar += dt * Tempo / 60f;
		float t = Now - Began - TestShowAfter;
		int show = t >= 0f ? TestShow : 0;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		var home = Conga.SpawnAt( 0 ); var severed = Staged( 4, 2 ); var nicked = Staged( 6, 5 );
		var charge = Unit( severed - home );
		int lead = conga.Leader;
		bool late = conga.Late;
		float hurry = late ? 1f - clamp( party.Left / Conga.LastSeconds, 0f, 1f ) : 0f;
		if ( show > 0 )
		{
			lead = t < 3f ? 4 : 0; late = t >= 7.5f; hurry = clamp( (t - 7.5f) / 3f, 0f, 1f );
			Winner = t >= 10.5f ? 0 : -1; WonAt = lapAt + 10.5f;
			BigAt = t >= 3f ? lapAt + 3f : -100f; BigSeat = 0;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitWay[i] = Vector4.Zero; }
			if ( t >= 1.5f ) Marked( 0, Conga.Joined, Staged( 3, 0 ), lapAt + 1.5f, 3f, -1f, 1f, Vector2.Zero );
			if ( t >= 3f ) Marked( 1, Conga.Cut, severed, lapAt + 3f, 0f, 4f, 7f, charge );
			if ( t >= 9.5f ) Marked( 3, Conga.Left, Staged( 6, 4 ), lapAt + 9.5f, 6f, 27f, 4f, Vector2.Zero );
			if ( t >= 6f ) Marked( 2, Conga.Cut, nicked, lapAt + 6f, 2f, 6f, 1f, Unit( nicked - Conga.SpawnAt( 2 ) ) );
		}
		else
		{
			int next = conga.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Conga.Events );
			for ( int e = 0; e < Conga.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = conga.Event[n % Conga.Events]; var about = conga.EventIs[n % Conga.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 );
				var where = new Vector2( ev.x, ev.y );
				if ( what == Conga.Joined ) Noted( Conga.Joined, where, ev.z, seat, -1f, about.w, Vector2.Zero );
				else if ( what == Conga.Cut )
				{
					var going = new Vector2( party.Go[seat].x, party.Go[seat].z );
					var way = length( going ) > 1f ? Unit( going ) : new Vector2( sin( party.At[seat].w ), cos( party.At[seat].w ) );
					Noted( Conga.Cut, where, ev.z, seat, about.z, about.w, way );
					if ( about.w >= BigCut - 0.5f ) { BigAt = ev.z; BigSeat = seat; }
				}
				else if ( what == Conga.Left ) Noted( Conga.Left, where, ev.z, seat, about.y, about.w, Vector2.Zero );
				else if ( what == Conga.Won ) { Winner = seat; WonAt = ev.z; }
			}
			Handled = next;
		}
		if ( late && !Ending ) LateAt = Now;
		Ending = late; Hurry = hurry;
		Throb = late ? Throb + dt * (1.6f + 4.4f * hurry) : 0f;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive, human = party.Bot[k] == 0 || TestView == k + 1, dashing = party.Dash[k] > 0f;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int count = conga.Count( k ), front = conga.Front( k );
			float bored = count > 0 && party.Phase == Party.Play ? clamp( conga.Idle[k].x / Conga.Bores, 0f, 1f ) : 0f;
			if ( show > 0 )
			{
				at = Conga.SpawnAt( k ); there = true; human = k == 0 || TestView == k + 1; dashing = false;
				count = k == 0 ? (t < 3f ? 5 : 12) : k == 1 ? 4 : k == 2 ? (t < 6f ? 3 : 4) : k == 3 ? (t < 1.5f ? 0 : 1) : k == 4 ? (t < 3f ? 9 : 2) : k == 5 ? 2 : k == 6 ? (t < 6f ? 6 : t < 9.5f ? 5 : 4) : 1;
				front = count - max( 1, (int)floor( count * 0.5f + 0.5f ) ); bored = k == 6 ? clamp( (t - 8f) / 1.5f, 0f, 1f ) : 0f;
				if ( k == 0 ) { at = home + (severed + charge * 0.6f - home) * clamp( (t - 2.78f) / 0.22f, 0f, 1f ); dashing = t >= 2.78f && t < 3f; }
			}
			float fallen = Broke >= 0f ? 11f * max( Broke - Party.Loosens( at ) - 0.05f, 0f ) * max( Broke - Party.Loosens( at ) - 0.05f, 0f ) : 0f;
			int had = Whole( Tally[k].x );
			var tally = Tally[k];
			if ( fresh ) tally = new Vector4( count, -100f, 0f, 0f );
			else if ( count != had ) tally = new Vector4( count, Now, count > had ? 1f : -1f, 0f );
			Tally[k] = new Vector4( tally.x, tally.y, tally.z, fallen );
			var rush = Rush[k];
			if ( dashing && Now - rush.w > 0.2f ) rush = new Vector4( at.x, at.y, Now, Now );
			if ( dashing ) rush.w = Now;
			Rush[k] = rush;
			var tint = Seat( party, k );
			Paint[k] = new Vector4( tint.x, tint.y, tint.z, 0f );
			Foot[k] = new Vector4( at.x, at.y, there ? 0f : -1f, human ? 1f : 0f );
			Hold[k] = new Vector4( front, bored, Hold[k].z, 0f );
		}
		for ( int k = 0; k < Party.Max; k++ )
		{
			float across = Foot[k].x * View.x + Foot[k].y * View.y, up = (Foot[k].x * View.z + Foot[k].y * View.w) * Tilt + (Foot[k].w > 0.5f ? MineHigh : NumberHigh) * Rise, raised = 0f;
			for ( int pass = 0; pass < 2; pass++ )
				for ( int j = 0; j < k; j++ )
				{
					float theirs = (Foot[j].x * View.z + Foot[j].y * View.w) * Tilt + ((Foot[j].w > 0.5f ? MineHigh : NumberHigh) + Hold[j].z) * Rise;
					bool clash = Foot[j].z > -0.5f && Foot[k].z > -0.5f && abs( Foot[j].x * View.x + Foot[j].y * View.y - across ) < Apart && abs( theirs - up - raised * Rise ) < Clear * Rise;
					if ( clash ) raised = max( (theirs - up) / Rise + Clear, 0f );
				}
			Hold[k] = new Vector4( Hold[k].x, Hold[k].y, fresh ? raised : Hold[k].z + (raised - Hold[k].z) * min( dt * 9f, 1f ), 0f );
		}
		if ( lead >= 0 && Foot[clamp( lead, 0, Party.Max - 1 )].z < -0.5f ) lead = -1;
		if ( lead != Leads )
		{
			int worn = clamp( Leads >= 0 ? Leads : lead, 0, Party.Max - 1 );
			LedFrom = new Vector2( Foot[worn].x, Foot[worn].y );
			LedAt = fresh || lead < 0 ? -100f : Now;
			Leads = lead;
		}
		for ( int g = 0; g < Conga.Guests; g++ )
		{
			var its = conga.GuestIs[g]; var body = conga.Guest[g];
			bool there = its.w > 0.5f;
			int seat = Whole( its.x ), place = Whole( its.y );
			var at = new Vector2( body.x, body.y );
			var ahead = at;
			float spared = max( its.z - Now, 0f );
			if ( show == 0 && seat > 0 )
			{
				int leader = clamp( seat - 1, 0, Party.Max - 1 ), prior = place > 0 ? conga.Slot[leader * Conga.Guests + min( place - 1, Conga.Guests - 1 )] : -1;
				ahead = prior >= 0 ? new Vector2( conga.Guest[clamp( prior, 0, Conga.Guests - 1 )].x, conga.Guest[clamp( prior, 0, Conga.Guests - 1 )].y ) : new Vector2( Foot[leader].x, Foot[leader].y );
				if ( party.Phase == Party.Play ) spared = max( spared, Conga.Opens - conga.Elapsed );
			}
			if ( show > 0 )
			{
				int old = -1, oldPlace = 0;
				float since = 0f;
				bool first = false;
				there = true; spared = 0f; seat = 0; place = 0;
				if ( g < 5 ) { seat = 1; place = g; }
				else if ( g < 14 )
				{
					bool taken = g >= 7 && t >= 3f;
					seat = taken ? 1 : 5; place = taken ? g - 2 : g - 5;
					if ( taken ) { old = 4; oldPlace = g - 5; since = t - 3f; first = g == 7; }
				}
				else if ( g < 17 ) { seat = 3; place = g - 14; }
				else if ( g < 21 ) { seat = 2; place = g - 17; }
				else if ( g < 23 ) { seat = 6; place = g - 21; }
				else if ( g < 29 )
				{
					bool taken = g == 28 && t >= 6f;
					seat = taken ? 3 : 7; place = taken ? 3 : g - 23;
					if ( taken ) { old = 6; oldPlace = 5; since = t - 6f; first = true; }
				}
				else if ( g == 29 ) { seat = 8; }
				else if ( g == 30 ) { there = t >= 0.5f; seat = t >= 1.5f ? 4 : 0; spared = t >= 1.5f ? max( 2f - t, 0f ) : max( 0.9f - t, 0f ); }
				else { there = t >= 0.5f; spared = max( 0.9f - t, 0f ); }
				at = seat > 0 ? Staged( seat - 1, place ) : g == 30 ? Staged( 3, 0 ) : new Vector2( 0.6f, 0.4f );
				ahead = seat > 0 ? (place > 0 ? Staged( seat - 1, place - 1 ) : new Vector2( Foot[seat - 1].x, Foot[seat - 1].y )) : at;
				if ( old >= 0 )
				{
					float e = Ease( since / 0.7f );
					at = mix( Staged( old, oldPlace ), at, e );
					if ( !first ) ahead = mix( Staged( old, oldPlace - 1 ), ahead, e );
					spared = max( Conga.Safe - since, 0f );
				}
				if ( g == 27 && t >= 9.5f ) { seat = 0; at = Staged( 6, 4 ) + new Vector2( -2f, 1.5f ) * clamp( (t - 9.5f) / 0.6f, 0f, 1f ); ahead = at; spared = max( 10.7f - t, 0f ); }
			}
			int owns = there ? seat : -1, was = Whole( MateIs[g].x );
			float total = MateIs[g].w;
			if ( spared > MateIs[g].z + 0.05f || total < 0.05f ) total = max( spared, 0.05f );
			var past = MateWas[g];
			if ( fresh ) past = new Vector4( owns, -100f, -100f, 0f );
			else if ( owns != was ) past = new Vector4( was, Now, was < 0 ? Now : past.z, 0f );
			Mate[g] = new Vector4( at.x, at.y, ahead.x, ahead.y );
			MateIs[g] = new Vector4( owns, place, spared, total );
			MateWas[g] = past;
		}
	}

	/// <summary>The floor's own lights: pools of colour that drift over it and beat with the music, lamps that chase round its edge, and the flash of a big cut in the thief's colour.</summary>
	Vector3 Lighted( Vector3 col, Vector2 xz, float back )
	{
		if ( !Glowing ) return col;
		float kick = exp( -5f * fract( Bar ) );
		for ( int j = 0; j < Loop.Rolled( 4 ); j++ )
		{
			var hub = new Vector2( 7.5f * sin( Now * 0.37f + j * 1.9f ), 4.8f * cos( Now * 0.29f + j * 2.6f ) );
			var off = xz - hub;
			float fall = max( 1f - dot( off, off ) / 22f, 0f );
			col = mix( col, Warm, (0.02f + 0.045f * kick) * fall * fall );
		}
		if ( back < 0.5f )
		{
			float lap = abs( xz.x ) > Conga.Wide - 0.5f ? xz.y : xz.x, lamp = step( 0.5f, fract( lap * 0.5f + floor( Bar ) * 0.5f ) );
			col = mix( col, mix( Warm, Hue( 0.08f * floor( Bar ) ) * 1.5f, 0.3f ), (0.08f + 0.25f * kick) * lamp * (1f - back / 0.5f) );
		}
		float age = Now - BigAt;
		if ( age < 0f || age >= 0.8f ) return col;
		return mix( col, mix( Tone( BigSeat ) * 1.6f, White, 0.3f ), 0.2f * exp( -age * 5f ) );
	}

	/// <summary>The round's last seconds, `back` in from the floor's edge: the edge beats red, faster as the end comes, and a white line runs in from it when they begin.</summary>
	Vector3 Hurried( Vector3 col, float back, float soft )
	{
		if ( !Ending || Winner >= 0 ) return col;
		float beat = exp( -4f * fract( Throb ) ), band = 1f - smoothstep( 0.2f, 0.85f + 0.5f * beat, back );
		col = mix( col, mix( Warn * 1.5f, White, 0.35f * beat ), (0.3f + 0.6f * beat) * band );
		col = Ringed( col, mix( Warn * 1.5f, White, beat ), back - 0.95f - 0.5f * beat, max( 0.07f, soft ), 0.5f + 0.5f * beat, soft );
		float age = Now - LateAt;
		if ( age < 0f || age >= 0.9f ) return col;
		return mix( col, White, (1f - age / 0.9f) * Line( back - Conga.Deep * Ease( age / 0.9f ), max( 0.22f, soft ), soft ) );
	}

	/// <summary>The trail behind a seat that dashes: a wedge on the floor from where its dash began to its feet.</summary>
	Vector3 Trailed( Vector3 col, Vector2 xz, float soft )
	{
		if ( !Sparkle ) return col;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float age = Now - Rush[k].w;
			if ( Foot[k].z < -0.5f || age < 0f || age >= TrailSeconds ) continue;
			var on = Along( xz, new Vector2( Rush[k].x, Rush[k].y ), new Vector2( Foot[k].x, Foot[k].y ) );
			if ( on.x > 0.6f || on.z < 0.3f ) continue;
			float gone = 1f - age / TrailSeconds, wide = max( 0.42f * on.y, soft );
			col = mix( col, Tone( k ) * 1.6f, 0.5f * gone * on.y * Line( on.x, wide, soft ) );
			col = mix( col, White, 0.7f * gone * on.y * on.y * Line( on.x, max( 0.3f * wide, 0.5f * soft ), soft ) );
		}
		return col;
	}

	/// <summary>Every guest's marks: the white ring that closes on one that has just come, the soft white ring of one who dances alone, and for one in a line the rope to the one ahead, the ring round its feet and the closed ring that runs out while it cannot be taken.</summary>
	Vector3 Roped( Vector3 col, Vector2 xz, float soft )
	{
		float inked = 0f, painted = 0f, cored = 0f, won = Now - WonAt;
		var paint = Vector3.Zero;
		for ( int g = 0; g < Loop.Rolled( Conga.Guests ); g++ )
		{
			int owns = Whole( MateIs[g].x );
			if ( owns < 0 ) continue;
			var f = xz - new Vector2( Mate[g].x, Mate[g].y );
			float gap = length( f ), changed = Now - MateWas[g].y, arrived = Now - MateWas[g].z, spared = MateIs[g].z;
			if ( arrived >= 0f && arrived < ComeSeconds && gap < 3.4f )
			{
				col = mix( col, White, 0.5f * exp( -arrived * 8f ) * Disk( gap, 0.9f, 0.3f ) );
				col = Ringed( col, White, gap - GuestAt - 2.6f * (1f - Ease( arrived / (ComeSeconds * 0.7f) )), max( 0.08f, soft ), 1f - arrived / ComeSeconds, soft );
			}
			if ( owns == 0 )
			{
				if ( gap > FreeAt + 0.5f ) continue;
				float ready = spared > 0f ? 0.45f : 1f, breath = 0.5f + 0.5f * sin( Now * 3f + g * 1.3f );
				col = mix( col, White, 0.14f * ready * Disk( gap, FreeAt, soft ) );
				col = Ringed( col, mix( Pale, White, 0.4f + 0.6f * breath ), gap - FreeAt - 0.04f * breath, max( 0.065f, 0.9f * soft ), ready, soft );
				continue;
			}
			var on = Along( f, Vector2.Zero, new Vector2( Mate[g].z - Mate[g].x, Mate[g].w - Mate[g].y ) );
			if ( on.x > 1.1f ) continue;
			int seat = owns - 1, was = Whole( MateWas[g].x );
			bool mine = Foot[seat].w > 0.5f, winning = seat == Winner;
			float place = MateIs[g].y, count = max( Tally[seat].x, 1f ), flash = changed >= 0f && changed < 1f ? exp( -changed * 5f ) : 0f;
			var tone = Tone( seat );
			if ( was > 0 && changed < SnapSeconds ) tone = mix( Tone( was - 1 ), tone, smoothstep( 0.06f, SnapSeconds, changed ) );
			float lit = winning ? step( place * 0.07f, won ) * (0.45f + 0.3f * sin( Now * 9f - place * 0.9f ) + 0.5f * exp( -max( won - place * 0.07f, 0f ) * 5f )) : 0f;
			float dull = Winner >= 0 && !winning ? 0.4f : 1f, beat = Ending && Winner < 0 ? 0.25f * exp( -4f * fract( Throb ) ) : 0f;
			bool holds = place < Hold[seat].x - 0.5f || winning, last = place > count - 1.5f;
			float fray = last && Winner < 0 ? smoothstep( 0.2f, 1f, Hold[seat].y ) : 0f, alarm = fray * step( 0.5f, fract( Now * (3f + 7f * fray) ) );
			tone = mix( holds ? tone : mix( tone, White, 0.3f ), Warn, alarm );
			float taut = clamp( 1.6f * Conga.Gap / max( on.z, 0.1f ), 0.45f, 1f ), wide = max( (mine ? RopeMine : Rope) * (holds ? 1.2f : 0.6f) * taut * (winning ? 1.4f : 1f), 0.9f * soft );
			float rope = Line( on.x, wide, soft ) * (holds ? 1f : step( 0.42f, fract( (1f - on.y) * on.z / 0.34f ) )), ring = Line( gap - GuestAt, max( 0.045f, 0.8f * soft ), soft ), cover = max( rope, ring );
			inked = max( inked, dull * max( holds ? Line( on.x, wide + 0.06f, soft ) : rope * Line( on.x, wide + 0.05f, soft ), Line( gap - GuestAt, max( 0.045f, 0.8f * soft ) + 0.05f, soft ) ) );
			if ( cover > painted ) { painted = cover; paint = mix( tone * (1.5f + beat) * dull, winning ? mix( Gold * 1.5f, White, 0.5f ) : White, clamp( max( 0.85f * flash, lit ), 0f, 1f ) ); }
			if ( fray > 0f && gap < GuestAt + 0.6f ) col = Ringed( col, mix( Warn * 1.5f, White, alarm ), gap - GuestAt - 0.17f - 0.1f * alarm, max( 0.06f, soft ), fray, soft );
			if ( mine && holds ) cored = max( cored, step( 0.5f, fract( ((1f - on.y) * on.z + place * Conga.Gap) / 0.55f + Now * 2.4f ) ) * Line( on.x, max( 0.3f * wide, 0.5f * soft ), soft ) * taut );
			if ( spared <= 0f || gap > ShieldAt + 0.3f ) continue;
			var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
			float turn = fract( atan( q.x, q.y ) / Tau ), kept = step( turn, spared / max( MateIs[g].w, 0.05f ) ), blink = spared < 0.35f ? step( 0.5f, fract( Now * 9f ) ) : 1f;
			col = mix( col, tone * 1.5f, 0.1f * blink * Disk( gap, ShieldAt, soft ) );
			col = Ringed( col, mix( tone * 1.7f, White, 0.28f + 0.22f * sin( Now * 16f + turn * 19f ) ), gap - ShieldAt, max( 0.06f, soft ), kept * blink, soft );
		}
		col = mix( col, Ink, 0.75f * inked );
		col = mix( col, paint, painted );
		return mix( col, White, 0.85f * cored );
	}

	/// <summary>What a seat wears on the floor, `f` from under it: its shadow and its ring; the wider turning ring of a seat somebody plays; the ring of gold dashes of the seat that leads, which closes on it when it takes the lead; the ring that leaves it when its line grows and the red one that falls in on it when it is robbed.</summary>
	Vector3 Seated( Vector3 col, Vector3 tint, Vector2 f, int k, float soft )
	{
		float away = length( f ), changed = Now - Tally[k].y, led = Now - LedAt;
		bool human = Foot[k].w > 0.5f, leads = k == Leads, winning = k == Winner;
		var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
		float turn = fract( atan( q.x, q.y ) / Tau ), outer = human ? Mine : FootAt;
		col = mix( col, Ink, 0.5f * Disk( away, 0.5f, 0.16f ) );
		if ( changed >= 0f && changed < PopSeconds )
		{
			bool grew = Tally[k].z > 0f;
			float s = changed / PopSeconds, at = grew ? outer + 0.2f + 1.5f * Ease( s ) : outer + 0.2f + 1.5f * (1f - Ease( s ));
			col = Ringed( col, grew ? mix( tint * 1.7f, White, 0.5f ) : mix( Warn * 1.5f, White, 0.2f ), away - at, max( 0.09f, soft ), 1f - s, soft );
		}
		if ( human && away < Mine + 0.5f )
		{
			float wider = Mine + 0.06f * sin( Now * 5f ), arc = step( 0.14f, fract( turn * 4f + Now * 0.25f ) );
			col = mix( col, tint * 1.5f, 0.12f * Disk( away, wider, soft ) );
			col = Ringed( col, tint * 1.7f, away - wider, max( 0.1f, soft ), arc, soft );
			col = mix( col, White, arc * (0.6f + 0.4f * sin( Now * 5f )) * Line( away - wider, max( 0.035f, 0.5f * soft ), soft ) );
		}
		if ( leads || winning )
		{
			float crown = outer + 0.27f, dash = step( 0.35f, fract( turn * 10f - Now * 0.4f ) );
			col = Ringed( col, mix( Gold * 1.5f, White, 0.3f + 0.3f * sin( Now * 6f ) ), away - crown, max( 0.08f, soft ), dash, soft );
			if ( led >= 0f && led < LedSeconds + 0.3f ) col = Ringed( col, mix( Gold * 1.6f, White, 0.5f ), away - crown - 3f * (1f - Ease( led / (LedSeconds + 0.3f) )), max( 0.1f, soft ), 1f - led / (LedSeconds + 0.3f), soft );
		}
		return Ringed( col, winning ? mix( Gold * 1.5f, White, 0.5f + 0.5f * sin( Now * 8f ) ) : tint * 1.5f, away - FootAt, max( human ? 0.1f : 0.085f, soft ), 1f, soft );
	}

	/// <summary>A cut, `g` from where the thief went through the line and `age` seconds after: the slash along its dash, a ring, and from BigCut guests on a second ring and a shock ring over the whole floor.</summary>
	Vector3 Slashed( Vector3 col, Vector3 tint, Vector2 g, Vector2 way, float age, float much, float soft )
	{
		float gap = length( g ), size = clamp( much / BigCut, 0.2f, 1.6f ), gone = 1f - age / CutSeconds;
		bool big = much >= BigCut - 0.5f;
		if ( big )
		{
			float front = 26f * Ease( age / CutSeconds ), thick = max( 0.1f + 0.22f * gone, 1.5f * soft );
			col = mix( col, tint * 1.5f, 0.16f * gone * gone * smoothstep( front - 3f, front, gap ) * step( gap, front ) );
			col = Ringed( col, mix( tint * 1.7f, White, 0.6f ), gap - front, thick, min( 2f * gone, 1f ), soft );
		}
		if ( gap > 12f ) return col;
		float along = dot( g, way ), across = g.x * way.y - g.y * way.x, reach = (1.5f + 3.2f * size) * Ease( age / 0.08f ), s = clamp( abs( along ) / max( reach, 0.1f ), 0f, 1f );
		float wide = max( (0.08f + 0.2f * size) * (1f - s * s) * (0.35f + 0.65f * gone), 0.8f * soft ), shown = min( 2.5f * gone, 1f ) * step( abs( along ), reach );
		col = mix( col, White, 0.85f * exp( -age * 9f ) * Disk( gap, 0.6f + 1.1f * size, 0.4f ) );
		col = mix( col, Ink, 0.8f * shown * Line( across, wide + 0.07f, soft ) );
		col = mix( col, mix( tint * 1.7f, White, exp( -age * 4f ) ), shown * Line( across, wide, soft ) );
		col = mix( col, White, shown * Line( across, max( 0.3f * wide, 0.5f * soft ), soft ) );
		col = Ringed( col, mix( tint * 1.7f, White, 0.4f ), gap - 0.5f - (1.6f + 2.8f * size) * Ease( age / 0.4f ), max( 0.06f + 0.1f * size * gone, soft ), gone, soft );
		if ( !big || age < 0.1f ) return col;
		return Ringed( col, White, gap - 0.5f - (1.6f + 2.8f * size) * Ease( (age - 0.1f) / 0.4f ), max( 0.06f, soft ), gone, soft );
	}

	/// <summary>Everything the floor wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		float back = min( Conga.Wide - abs( xz.x ), Conga.Deep - abs( xz.y ) );
		col = Lighted( col, xz, back );
		col = Hurried( col, back, soft );
		col = Trailed( col, xz, soft );
		col = Roped( col, xz, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			if ( Foot[k].z < -0.5f || dot( f, f ) > 22f ) continue;
			col = Seated( col, Tone( k ), f, k, soft );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			if ( age < 0f || age >= CutSeconds ) continue;
			int what = Whole( Hit[i].w );
			var g = xz - new Vector2( Hit[i].x, Hit[i].y );
			var tint = Tone( Whole( HitIs[i].x ) );
			if ( what == Conga.Cut ) col = Slashed( col, tint, g, new Vector2( HitWay[i].x, HitWay[i].y ), age, HitIs[i].z, soft );
			else if ( what == Conga.Left && age < LeaveSeconds )
			{
				int gone = clamp( Whole( HitIs[i].y ), 0, Conga.Guests - 1 );
				var on = Along( g, Vector2.Zero, new Vector2( Mate[gone].x - Hit[i].x, Mate[gone].y - Hit[i].y ) );
				float s = age / LeaveSeconds, gap = length( g ), bar = min( abs( g.x - g.y ), abs( g.x + g.y ) ) * 0.7071f;
				if ( on.x < 0.5f ) col = Ringed( col, mix( tint * 1.5f, Pale, s ), on.x, max( Rope * 0.6f * (1f - s), 0.7f * soft ), (1f - s) * step( 0.42f, fract( on.y * on.z / 0.34f ) ) * step( s, on.y + 0.15f ), soft );
				if ( gap < 2.5f )
				{
					col = Ringed( col, mix( Warn * 1.5f, White, 0.3f ), bar, max( 0.07f, soft ), (1f - s) * Disk( gap, 0.2f + 0.45f * Ease( age / 0.1f ), soft ), soft );
					col = Ringed( col, mix( tint * 1.6f, White, 0.3f ), gap - GuestAt - 1.1f * Ease( s ), max( 0.06f, soft ), 1f - s, soft );
				}
			}
			else if ( what == Conga.Joined && age < JoinSeconds && dot( g, g ) < 6f )
			{
				float gap = length( g ), s = age / JoinSeconds;
				col = mix( col, mix( tint * 1.6f, White, 0.5f ), 0.6f * exp( -age * 12f ) * Disk( gap, 0.8f, 0.3f ) );
				col = Ringed( col, mix( tint * 1.7f, White, 0.4f ), gap - GuestAt - 1.3f * Ease( s ), max( 0.09f * (1f - 0.5f * s), soft ), 1f - s, soft );
			}
		}
		return col;
	}

	/// <summary>A number that stands in the air about a spot, `tall` metres tall, in front of everything.</summary>
	Vector3 Numbered( Vector3 col, Vector3 paint, Vector3 eye, Vector3 rd, Vector3 mid, Vector2 aside, float tall, int number, int lead, float grain, float much )
	{
		if ( !Passes( eye, rd, mid, 2.2f * tall + length( aside ) ) ) return col;
		var q = (Facing( eye, rd, mid ) - aside) / tall;
		if ( abs( q.y ) > 0.75f || abs( q.x ) > 1.8f ) return col;
		return Inked( col, paint, Numeral( number, lead, q ), max( grain * dot( mid - eye, rd ) / tall, 0.003f ), much );
	}

	/// <summary>The crown, about a spot in the air.</summary>
	Vector3 Crown( Vector3 col, Vector3 eye, Vector3 rd, Vector3 mid, float tall, float grain )
	{
		if ( !Passes( eye, rd, mid, tall ) ) return col;
		var q = Facing( eye, rd, mid ) / tall;
		float fine = max( grain * dot( mid - eye, rd ) / tall, 0.003f ), tooth = abs( fract( q.x / 0.6f + 0.5f ) - 0.5f ) * 2f;
		float inside = min( min( 0.66f - abs( q.x ), q.y + 0.5f ), (0.5f - 0.62f * tooth - q.y) * 0.8f );
		col = mix( col, Ink, 0.93f * smoothstep( -0.1f - fine, -0.1f + fine, inside ) );
		col = mix( col, mix( Gold * 1.6f, White, 0.15f + 0.15f * sin( Now * 6f ) ), smoothstep( -fine, fine, inside ) );
		return mix( col, White, smoothstep( -fine, fine, min( inside - 0.07f, 0.09f - abs( q.y + 0.3f ) ) ) );
	}

	/// <summary>What stands in the air: every seat's number, the wedge over a seat somebody plays, the crown, the "+N" and "-N" of a cut, its star and its confetti.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float grain )
	{
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z, much = HitIs[i].z;
			if ( !Sparkle || age < 0f || age >= ConfettiSeconds || Whole( Hit[i].w ) != Conga.Cut || much < 2.5f ) continue;
			var hit = new Vector3( Hit[i].x, Top + 1.2f, Hit[i].y );
			if ( !Passes( eye, rd, hit, 9f ) ) continue;
			var tint = Tone( Whole( HitIs[i].x ) );
			bool big = much >= BigCut - 0.5f;
			if ( age < 0.3f ) col = mix( col, mix( White, tint * 1.6f, 0.3f ), clamp( 1.4f * Spiked( Facing( eye, rd, hit ) / ((big ? 3.2f : 1.8f) * (1f - 0.5f * age / 0.3f)) ), 0f, 1f ) * (1f - age / 0.3f) );
			int pieces = big ? Confetti : 7;
			for ( int j = 0; j < Loop.Rolled( Confetti ); j++ )
			{
				if ( j >= pieces ) continue;
				uint h = Random.Hash( (uint)(j + 3), (uint)(i * 7 + 11) );
				float luck = Random.Float( h ), more = Random.Float( h + 1u ), turn = Tau * (j + luck) / pieces, flung = (1.2f + 3.2f * more) * (1f - exp( -3f * age ));
				var at = hit + new Vector3( cos( turn ) * flung, (5.5f + 4f * luck) * age - 4.6f * age * age, sin( turn ) * flung );
				if ( at.y < Top || dot( at - eye, rd ) > depth + 1f ) continue;
				var q = Facing( eye, rd, at ) / 0.17f;
				float flip = abs( sin( age * (9f + 8f * more) + j ) ), spin = age * (3f + 5f * luck) + j;
				var r = new Vector2( q.x * cos( spin ) + q.y * sin( spin ), q.y * cos( spin ) - q.x * sin( spin ) );
				if ( abs( r.x ) > 1f || abs( r.y ) > 0.2f + 0.5f * flip ) continue;
				col = mix( col, j % 3 == 0 ? tint * 1.7f : j % 3 == 1 ? Gold * 1.5f : White, 1f - smoothstep( ConfettiSeconds - 0.4f, ConfettiSeconds, age ) );
			}
		}
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Foot[k].z < -0.5f ) continue;
			bool human = Foot[k].w > 0.5f;
			var feet = new Vector3( Foot[k].x, Top - Tally[k].w, Foot[k].y );
			var tint = Tone( k );
			float changed = Now - Tally[k].y, pop = changed >= 0f && changed < PopSeconds ? exp( -changed * 7f ) : 0f, grew = Tally[k].z;
			float tall = (human ? MineTall : NumberTall) * (1f + (grew > 0f ? 0.45f : -0.22f) * pop);
			var paint = mix( mix( tint * 1.35f, White, 0.08f ), grew > 0f ? mix( tint * 1.35f, White, 0.7f ) : Warn * 1.5f, min( 1.3f * pop, 1f ) );
			col = Numbered( col, paint, eye, rd, feet + Up * ((human ? MineHigh : NumberHigh) + Hold[k].z), Vector2.Zero, tall, Whole( Tally[k].x ), 0, grain, 1f );
			if ( !human ) continue;
			var head = feet + Up * (MarkHigh + 0.1f * sin( Now * 4f + k ));
			if ( !Passes( eye, rd, head, 1.2f ) ) continue;
			var q = Facing( eye, rd, head ) / 1.05f;
			float fine = grain * dot( head - eye, rd ) / 1.05f;
			float inside = min( 0.4f - q.y, (0.5f * (q.y + 0.45f) / 0.85f - abs( q.x )) * 0.862f );
			col = mix( col, Ink, 0.9f * smoothstep( -0.1f - fine, -0.1f, inside ) );
			col = mix( col, tint * 1.7f, smoothstep( -fine, 0f, inside ) );
			col = mix( col, White, smoothstep( 0.11f, 0.11f + fine, inside ) );
		}
		if ( Leads >= 0 && Foot[Leads].z > -0.5f )
		{
			bool human = Foot[Leads].w > 0.5f;
			float led = Now - LedAt, e = led >= 0f && led < LedSeconds ? Ease( led / LedSeconds ) : 1f, landed = led >= LedSeconds && led < LedSeconds + 0.5f ? exp( -(led - LedSeconds) * 8f ) : 0f;
			var over = mix( new Vector2( LedFrom.x, LedFrom.y ), new Vector2( Foot[Leads].x, Foot[Leads].y ), e );
			float high = (human ? MineHigh + 0.5f * MineTall : NumberHigh + 0.5f * NumberTall) + Hold[Leads].z + 0.2f + 0.5f * CrownTall + 6f * e * (1f - e);
			col = Crown( col, eye, rd, new Vector3( over.x, Top - Tally[Leads].w + high, over.y ), CrownTall * (1f + 0.45f * landed), grain );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z, much = HitIs[i].z;
			if ( age < 0f || age >= TallySeconds || Whole( Hit[i].w ) != Conga.Cut ) continue;
			int thief = clamp( Whole( HitIs[i].x ), 0, Party.Max - 1 ), robbed = clamp( Whole( HitIs[i].y ), 0, Party.Max - 1 );
			float tall = clamp( 0.8f + 0.07f * much, 0.85f, 1.35f ) * (1f + 0.4f * exp( -age * 9f )), wide = (much > 9.5f ? 1f : 0.65f) * tall, side = (Foot[thief].x - Foot[robbed].x) * View.x + (Foot[thief].y - Foot[robbed].y) * View.y >= 0f ? 1f : -1f, rise = 0.9f * Ease( age / TallySeconds ), fade = 1f - smoothstep( TallySeconds - 0.3f, TallySeconds, age );
			bool mine = Foot[thief].w > 0.5f, theirs = Foot[robbed].w > 0.5f;
			var gained = new Vector3( Foot[thief].x, Top + (mine ? MineHigh : NumberHigh) + Hold[thief].z + rise, Foot[thief].y );
			var lost = new Vector3( Foot[robbed].x, Top + (theirs ? MineHigh : NumberHigh) + Hold[robbed].z + rise, Foot[robbed].y );
			col = Numbered( col, mix( Tone( thief ) * 1.35f, White, 0.15f + 0.5f * exp( -age * 6f ) ), eye, rd, gained, new Vector2( side * ((mine ? 1.7f : 1.35f) + wide), 0f ), tall, Whole( much ), 1, grain, fade );
			if ( HitIs[i].y > -0.5f ) col = Numbered( col, mix( Warn * 1.5f, White, 0.4f * exp( -age * 6f ) ), eye, rd, lost, new Vector2( -side * ((theirs ? 1.5f : 1.2f) + wide), 0f ), tall, Whole( much ), 2, grain, fade );
		}
		return col;
	}

	/// <summary>Over the winner: a column of light, and stars that climb round it.</summary>
	Vector3 Crowned( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var feet = new Vector3( Foot[Winner].x, Top + 0.1f - Tally[Winner].w, Foot[Winner].y );
		if ( !Passes( eye, rd, feet + Up * 6f, 8f ) ) return col;
		float age = Now - WonAt;
		var tint = Tone( Winner ) * 1.25f;
		if ( Glowing )
		{
			var beam = Near( eye, rd, feet, feet + Up * 12f );
			if ( beam.x < 0.85f && beam.y < depth ) col = mix( col, mix( tint, White, 0.4f ), 0.6f * (1f - beam.x * beam.x / 0.7225f) * (1f - 0.8f * beam.z) * Ease( age / 0.3f ) );
		}
		if ( !Sparkle ) return col;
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
		if ( rd.y < -1e-3f && eye.y > Top )
		{
			float reach = (Top - eye.y) / rd.y;
			var p = eye + rd * reach;
			var xz = new Vector2( p.x, p.z );
			float glare = max( max( col.x, max( col.y, col.z ) ) / Matte, 1f );
			if ( depth > reach - Above / -rd.y && abs( p.x ) < Conga.Wide && abs( p.z ) < Conga.Deep && (Broke < 0f || Broke < Party.Loosens( xz )) )
			{
				var bare = col / glare;
				var done = Floored( bare, xz, max( grain * reach, 0.012f ) );
				float most = max( done.x, max( done.y, done.z ) ), least = min( done.x, min( done.y, done.z ) ), vivid = most > 1e-3f ? 1f - least / most : 0f;
				col = done * mix( glare, min( glare, Lamp ), clamp( 3f * length( done - bare ), 0f, 1f ) * smoothstep( 0.3f, 0.7f, vivid ) );
			}
		}
		col = Aloft( col, eye, rd, depth, grain );
		if ( Winner >= 0 && Foot[Winner].z > -0.5f && (Sparkle || Glowing) ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
