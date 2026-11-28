using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of rock paper scissors, read from Hands' ledgers and never written into its
/// rules. Each frame the seats and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the floor and in the air over it.
/// Every seat stands in a ring of its colour over a dark shadow; a seat somebody plays wears a wider broken ring that
/// turns and a wedge of its colour over its head, in front of everything. In front of every seat, toward the camera,
/// lies a dark plate rimmed in its colour with its sign drawn on it as a hand: a fist, an open hand, two fingers.
/// A throw flips the plate over to the new sign and a white ring leaves it. A hand that rests turns its seat's ring
/// dull and lays a thick amber arc on it that runs out as the hand comes back.
/// What every other seat is to a seat somebody plays is a band round that other seat: a red ring of spikes round one
/// that beats it (grey and broken while that one cannot beat it again, having beaten it last), a green ring with four ticks round one it beats, pale dashes round an equal sign; fainter the
/// further away, and the red one beats when it is close. With several played seats each has only the quarter of its
/// band that faces it, edged in that seat's colour; with more than Views of them the bands are left out. From the ring of a played
/// seat a solid red arrowhead points at the nearest seat that beats it and an open green chevron at the nearest it
/// beats.
/// A beating: where they met, a plate in the winner's colour with the winning sign large on it (rock round with
/// cracks running out of it, paper a square sheet, scissors with a slash through it), a ring, and a streak the way
/// the loser is knocked (the plate is dark and rimmed in the winner's colour, as a seat's own is). Two equal signs
/// of which the one that threw last caught the other's resting hand: the plate round and bare, and the amber arc of the
/// rest flies off it in pieces. A tie: a small pale cross and a ring. A seat that cannot be touched wears its ring as pale
/// dashes that run out; a ring closes on it when it is live again. A seat's last life: a red cross where it stood.
/// Nothing is drawn outside the ring, where the room's kerb and apron are. Along the kerb runs a bright line that
/// swells and throws a band inward each time the ring is told to have closed. Until the round opens every seat
/// wears a white ring that runs out, the edge is white, and both flash when it ends. The winner's ring is gold.
/// PARTY LIGHTS in the effects panel (F1) switches the flash of the floor in the winner's colour at a beating and
/// the winner's column of light; PARTICLES the sparks and the dust of a beating, the trail behind a seat that has
/// prey within Hands.Scents, and the winner's stars. Everything else is a mark of the game and always draws, and
/// none of it once the floor has broken.
/// </summary>
[Title( "Hands effects" ), Category( "Party" ), Icon( "back_hand" ), Order( 99 )]
public sealed class HandsFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f;
	/// <summary>The rings round a seat's feet, from its middle: its own, the one that says nobody can be beaten yet, the one of a seat somebody plays; the first band of what it is to a played seat (BandMine round a played seat) and Pitch more for every further played seat; the wedge hangs MarkHigh over its feet.</summary>
	public const float FootAt = 0.72f, Shield = 0.92f, Mine = 1.14f, Band = 1.1f, BandMine = 1.46f, Pitch = 0.2f, MarkHigh = 4.8f;
	/// <summary>A seat's plate lies PlateAt metres toward the camera from its feet and is Plate metres in radius (PlateMine for a played seat); the hand on it is Unit of its radius to a side, drawn Tall times as deep as wide because the floor is seen aslant.</summary>
	public const float PlateAt = 1.32f, Plate = 0.56f, PlateMine = 0.66f, Unit = 0.75f, Tall = 1.2f;
	/// <summary>The floor under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>The plate of a beating is Big metres in radius.</summary>
	public const float Big = 1.25f, FlipSeconds = 0.2f, BeatSeconds = 0.9f, TieSeconds = 0.4f, BackSeconds = 0.4f, GoneSeconds = 1.4f, OpenSeconds = 0.5f, CloserSeconds = 0.8f, Longest = 1.4f;
	public const int Hits = 12, Views = 4;
	public const float ShowLap = 12f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 Bone = new Vector3( 1.25f, 1.17f, 1f );
	static readonly Vector3 Pale = new Vector3( 0.8f, 0.8f, 0.86f );
	static readonly Vector3 Ash = new Vector3( 0.42f, 0.42f, 0.47f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );
	static readonly Vector3 Game = new Vector3( 0.04f, 0.9f, 0.16f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: marks nobody plays for, twelve seconds long and then again, every seat on its first spot (the bodies are not moved). 1: seat k carries sign k % 3 and seat 0 is played by somebody. Nobody can be beaten until 2.5. Seat 2 throws rock at 3 and seat 0 paper at 4; seat 1 catches seat 4's resting hand at 3.5, paper on paper. Until 7 the seat that would beat seat 0 from its right (seat 4, then seat 5) cannot, having beaten it last. seat 0 has prey close from 4.7. Seat 1 beats seat 3 with paper at 5, which cannot be touched for Hands.Spares. Seats 4 and 7 tie at 6. Seat 0 beats seat 6 with paper at 6.5, its last life. Seat 5 beats seat 4 with scissors at 7.5 and seat 2 beats seat 5 with rock at 8.4. The ring closes from 3 on and is told to have closed at 9. Seat 7 throws scissors at 9.6. Seat 0 wins at 10.5. Every second time through, TestView and TestViewToo are played seats too.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: TestShow begins this many seconds after the round does, and the round is played until then.</summary>
	[Property] public float TestShowAfter { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one somebody plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }
	/// <summary>For pictures: this seat (1..8) too.</summary>
	[Property] public int TestViewToo { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public int Handled;           // events of the round already seen
	[Local] public int HitNext;           // marks so far; mark n is in slot n % Hits
	[Local] public Vector2 Rim;           // the ring now: metres to either side and to the front and back of its middle
	[Local] public bool Closing;          // the ring is closing in
	[Local] public bool Truce;            // nobody can be beaten yet
	[Local] public float OpenedAt;        // Clock that ended
	[Local] public float ClosedAt;        // Clock the ring was last told to have closed
	[Local] public float BeatAt;          // Clock of the last beating
	[Local] public int BeatBy;            // the seat that won it
	[Local] public int Viewers;           // played seats that have a band of their own
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Party.Max )] public Vector4[] Foot;      // a seat: x, z, 0 = in the round (-1: not), 1 = somebody plays it
	[Buffer( Party.Max )] public Vector4[] Sig;       // its sign, seconds since it threw it, how much of its hand's rest is left 0..1, how much of the time it cannot be touched is left 0..1
	[Buffer( Party.Max )] public Vector4[] Soul;      // 1 = it was beaten and cannot be touched, how much of the round's opening is left 0..1, 1 = it can touch and be touched, how hot it is on prey 0..1
	[Buffer( Party.Max )] public Vector4[] Peril;     // the way to the nearest seat that beats it (x, z) and how far (-1: none)
	[Buffer( Party.Max )] public Vector4[] Quarry;    // the way to the nearest seat it beats (x, z) and how far (-1: none)
	[Buffer( Party.Max )] public Vector4[] Wake;      // where it was a moment ago: x, z
	[Buffer( Party.Max )] public Vector4[] Paint;     // its colour
	[Buffer( Party.Max )] public Vector4[] Feud;      // the seat that beat it last and cannot beat it again yet (-1: none), how much of that time is left 0..1
	[Buffer( Party.Max )] public Vector4[] Tag;       // where its plate lies from its feet, to the picture's right and up
	[Buffer( Views )] public int[] Seen;              // the played seats that have a band (-1: none)
	[Buffer( Hits )] public Vector4[] Hit;            // x, z, the Clock, what (Hands.Beat, Tied, Gone, Back)
	[Buffer( Hits )] public Vector4[] HitIs;          // the seat it is about (the winner), the sign, the other seat (the beaten one; -1: nobody)
	[Buffer( Hits )] public Vector4[] HitWay;         // the way the beaten seat is knocked (x, z), 1 = two equal signs met and the hand that threw last caught the one that rested

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
	static Vector2 Unitary( Vector2 v ) => v / max( length( v ), 1e-4f );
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
	/// <summary>How far outside a box with rounded corners a spot is (below 0: inside).</summary>
	static float Slab( Vector2 q, Vector2 mid, Vector2 size, float r )
	{
		float dx = abs( q.x - mid.x ) - size.x + r, dy = abs( q.y - mid.y ) - size.y + r;
		return length( new Vector2( max( dx, 0f ), max( dy, 0f ) ) ) + min( max( dx, dy ), 0f ) - r;
	}

	/// <summary>A ring painted over its dark outline.</summary>
	static Vector3 Ringed( Vector3 col, Vector3 paint, float off, float wide, float much, float soft )
	{
		col = mix( col, Ink, 0.75f * much * Line( off, wide + 0.06f, soft ) );
		return mix( col, paint, much * Line( off, wide, soft ) );
	}

	/// <summary>A sign as a hand, q within -1..1 with the fingers up: how far outside the hand q is (below 0: inside), and how far from the lines drawn on it.</summary>
	static Vector2 Glyph( int which, Vector2 q )
	{
		if ( which == Hands.Rock )
		{
			float fist = Slab( q, new Vector2( 0f, -0.1f ), new Vector2( 0.62f, 0.5f ), 0.24f );
			float knuckles = min( min( length( q - new Vector2( -0.42f, 0.38f ) ), length( q - new Vector2( -0.14f, 0.38f ) ) ), min( length( q - new Vector2( 0.14f, 0.38f ) ), length( q - new Vector2( 0.42f, 0.38f ) ) ) ) - 0.18f;
			float folds = min( Stroke( q, new Vector2( -0.5f, -0.08f ), new Vector2( 0.5f, -0.08f ) ), Stroke( new Vector2( abs( q.x ), q.y ), new Vector2( 0.28f, 0.5f ), new Vector2( 0.28f, -0.08f ) ) );
			return new Vector2( min( fist, knuckles ), min( folds, Stroke( q, new Vector2( 0f, 0.5f ), new Vector2( 0f, -0.08f ) ) ) );
		}
		if ( which == Hands.Paper )
		{
			float palm = Slab( q, new Vector2( 0f, -0.45f ), new Vector2( 0.44f, 0.38f ), 0.16f );
			float outer = min( Stroke( q, new Vector2( -0.3f, -0.2f ), new Vector2( -0.54f, 0.56f ) ), Stroke( q, new Vector2( 0.3f, -0.2f ), new Vector2( 0.52f, 0.6f ) ) ) - 0.11f;
			float inner = min( Stroke( q, new Vector2( -0.1f, -0.15f ), new Vector2( -0.19f, 0.86f ) ), Stroke( q, new Vector2( 0.1f, -0.15f ), new Vector2( 0.17f, 0.86f ) ) ) - 0.11f;
			float thumb = Stroke( q, new Vector2( 0.38f, -0.55f ), new Vector2( 0.88f, -0.1f ) ) - 0.12f;
			return new Vector2( min( min( palm, thumb ), min( outer, inner ) ), 9f );
		}
		float grip = Slab( q, new Vector2( 0f, -0.5f ), new Vector2( 0.38f, 0.32f ), 0.16f );
		float pair = Stroke( new Vector2( abs( q.x ), q.y ), new Vector2( 0.14f, -0.3f ), new Vector2( 0.5f, 0.84f ) ) - 0.135f;
		return new Vector2( min( grip, pair ), Stroke( q, new Vector2( -0.26f, -0.5f ), new Vector2( 0.26f, -0.5f ) ) );
	}

	/// <summary>A hand painted over its dark outline, with its lines; `fine` is a pixel in the hand's own measure.</summary>
	static Vector3 Drawn( Vector3 col, Vector3 paint, Vector2 hand, float fine, float rim, float much )
	{
		col = mix( col, Ink, 0.9f * much * (1f - smoothstep( rim - fine, rim + fine, hand.x )) );
		col = mix( col, paint, much * (1f - smoothstep( -fine, fine, hand.x )) );
		return mix( col, Ink, 0.9f * much * (1f - smoothstep( 0.045f - fine, 0.045f + fine, hand.y )) * (1f - smoothstep( -0.06f, -0.02f, hand.x )) );
	}

	Vector3 Tone( int seat ) { var paint = Paint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( paint.x, paint.y, paint.z ); }

	void Marked( int slot, int what, Vector2 at, float when, float seat, float shape, float other, Vector2 way )
	{
		Hit[slot] = new Vector4( at.x, at.y, when, what );
		HitIs[slot] = new Vector4( seat, shape, other, 0f );
		HitWay[slot] = new Vector4( way.x, way.y, 0f, 0f );
	}

	void Noted( int what, Vector2 at, float when, float seat, float shape, float other, Vector2 way )
	{
		int slot = HitNext % Hits;
		HitNext++;
		Marked( slot, what, at, when, seat, shape, other, way );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var hands = Scene.First<Hands>();
		bool here = party.IsValid() && party.Floor == Party.Hands && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !hands.IsValid() || !hands.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		bool fresh = !Live || hands.Round != Round;
		if ( fresh )
		{
			Live = true; Round = hands.Round; Began = Now; before = Now; Handled = 0; HitNext = 0; Truce = false; OpenedAt = -100f; ClosedAt = -100f; BeatAt = -100f; BeatBy = 0; Winner = -1; WonAt = -100f;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitWay[i] = Vector4.Zero; }
			for ( int k = 0; k < Party.Max; k++ ) { Soul[k] = Vector4.Zero; Wake[k] = new Vector4( party.At[k].x, party.At[k].z, 0f, 0f ); }
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Hands );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 0f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );
		float t = Now - Began - TestShowAfter;
		int show = t >= 0f ? TestShow : 0;
		bool guests = ((int)floor( t / ShowLap ) & 1) == 1;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		bool playing = party.Phase == Party.Play;
		float elapsed = hands.Elapsed, opening = party.Phase == Party.Intro ? 1f : playing ? clamp( 1f - elapsed / Hands.Opens, 0f, 1f ) : 0f;
		var s0 = Hands.SpawnAt( 0 ); var s1 = Hands.SpawnAt( 1 ); var s2 = Hands.SpawnAt( 2 ); var s3 = Hands.SpawnAt( 3 ); var s4 = Hands.SpawnAt( 4 ); var s5 = Hands.SpawnAt( 5 ); var s6 = Hands.SpawnAt( 6 ); var s7 = Hands.SpawnAt( 7 );
		var wayA = Unitary( s3 - s1 ); var wayB = Unitary( s6 - s0 ); var wayC = Unitary( s4 - s5 ); var wayD = Unitary( s5 - s2 );
		Rim = hands.Half;
		if ( show > 0 )
		{
			elapsed = t < 3f ? t : 8f + (t - 3f) * 1.5f; opening = clamp( 1f - t / Hands.Opens, 0f, 1f ); playing = true;
			Rim = Hands.HalfAt( elapsed );
			ClosedAt = t >= 9f ? lapAt + 9f : -100f;
			Winner = t >= 10.5f ? 0 : -1; WonAt = lapAt + 10.5f;
			BeatAt = t >= 8.4f ? lapAt + 8.4f : t >= 7.5f ? lapAt + 7.5f : t >= 6.5f ? lapAt + 6.5f : t >= 5f ? lapAt + 5f : -100f; BeatBy = t >= 8.4f ? 2 : t >= 7.5f ? 5 : t >= 6.5f ? 0 : 1;
			for ( int i = 0; i < Hits; i++ ) { Hit[i] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[i] = Vector4.Zero; HitWay[i] = Vector4.Zero; }
			if ( t >= 3.5f ) { Marked( 7, Hands.Beat, s4 - Unitary( s4 - s1 ) * 0.5f, lapAt + 3.5f, 1f, Hands.Paper, 4f, Unitary( s4 - s1 ) ); HitWay[7] = new Vector4( HitWay[7].x, HitWay[7].y, 1f, 0f ); }
			if ( t >= 5f ) Marked( 0, Hands.Beat, s3 - wayA * 0.5f, lapAt + 5f, 1f, Hands.Paper, 3f, wayA );
			if ( t >= 6f ) Marked( 1, Hands.Tied, s7 + Unitary( s4 - s7 ) * 0.5f, lapAt + 6f, 4f, Hands.Paper, 7f, Vector2.Zero );
			if ( t >= 6.5f ) Marked( 2, Hands.Beat, s6 - wayB * 0.5f, lapAt + 6.5f, 0f, Hands.Paper, 6f, wayB );
			if ( t >= 6.5f ) Marked( 3, Hands.Gone, s6, lapAt + 6.5f, 6f, Hands.Rock, 0f, wayB );
			if ( t >= 5f + Hands.Spares ) Marked( 4, Hands.Back, s3 + wayA * 2.4f, lapAt + 5f + Hands.Spares, 3f, Hands.Rock, -1f, Vector2.Zero );
			if ( t >= 7.5f ) Marked( 5, Hands.Beat, s4 - wayC * 0.5f, lapAt + 7.5f, 5f, Hands.Scissors, 4f, wayC );
			if ( t >= 8.4f ) Marked( 6, Hands.Beat, s5 - wayD * 0.5f, lapAt + 8.4f, 2f, Hands.Rock, 5f, wayD );
		}
		else
		{
			int next = hands.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Hands.Events );
			for ( int e = 0; e < Hands.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = hands.Event[n % Hands.Events]; var about = hands.EventIs[n % Hands.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), other = clamp( Whole( about.z ), 0, Party.Max - 1 );
				var where = new Vector2( ev.x, ev.y );
				if ( what == Hands.Beat || what == Hands.Caught )
				{
					Noted( Hands.Beat, where, ev.z, seat, about.y, other, Unitary( new Vector2( party.At[other].x - party.At[seat].x, party.At[other].z - party.At[seat].z ) ) );
					BeatAt = ev.z; BeatBy = seat;
					if ( what == Hands.Caught ) { int last = (HitNext + Hits - 1) % Hits; HitWay[last] = new Vector4( HitWay[last].x, HitWay[last].y, 1f, 0f ); }
				}
				else if ( what == Hands.Tied || what == Hands.Gone || what == Hands.Back ) Noted( what, where, ev.z, seat, about.y, about.z, Vector2.Zero );
				else if ( what == Hands.Closer ) ClosedAt = ev.z;
				else if ( what == Hands.Won ) { Winner = seat; WonAt = ev.z; }
			}
			Handled = next;
		}
		Closing = playing && elapsed > Hands.ClosesFrom && elapsed < Hands.ClosesBy && Winner < 0;
		bool truce = opening > 0f;
		if ( Truce && !truce && !fresh ) OpenedAt = Now;
		Truce = truce;
		for ( int i = 0; i < Views; i++ ) Seen[i] = -1;
		int played = 0;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && hands.Life[k].x > 0f && Intact, human = party.Bot[k] == 0 || TestView == k + 1 || TestViewToo == k + 1;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			int shape = hands.Sign( k ), rival = Whole( hands.Life[k].w ) - 1;
			float feud = clamp( 1f - (Now - hands.Life[k].z) / Hands.Grudge, 0f, 1f );
			float threw = Now - hands.Hand[k].y, rest = clamp( (hands.Hand[k].z - Now) / Hands.Rests, 0f, 1f ), spared = hands.Life[k].z > 0f ? clamp( (hands.Life[k].y - Now) / Hands.Spares, 0f, 1f ) : 0f;
			if ( show > 0 )
			{
				at = Hands.SpawnAt( k ); there = Intact; human = k == 0 || (guests && (TestView == k + 1 || TestViewToo == k + 1)); shape = k % 3; threw = 100f; spared = 0f;
				if ( k == 2 && t >= 3f ) { shape = Hands.Rock; threw = t - 3f; }
				if ( k == 0 && t >= 4f ) { shape = Hands.Paper; threw = t - 4f; }
				if ( k == 7 && t >= 9.6f ) { shape = Hands.Scissors; threw = t - 9.6f; }
				rest = clamp( 1f - threw / Hands.Rests, 0f, 1f );
				rival = k != 0 ? -1 : t < 4f ? 4 : 5; feud = clamp( (7f - t) / Hands.Grudge, 0f, 1f );
				if ( k == 3 && t >= 5f ) { at += wayA * (2.4f * Ease( (t - 5f) / 0.4f )); spared = clamp( (5f + Hands.Spares - t) / Hands.Spares, 0f, 1f ); }
				if ( k == 4 && t >= 7.5f ) { at += wayC * (2.4f * Ease( (t - 7.5f) / 0.4f )); spared = clamp( (7.5f + Hands.Spares - t) / Hands.Spares, 0f, 1f ); }
				if ( k == 5 && t >= 8.4f ) { at += wayD * (2.4f * Ease( (t - 8.4f) / 0.4f )); spared = clamp( (8.4f + Hands.Spares - t) / Hands.Spares, 0f, 1f ); }
				if ( (k == 6 && t >= 6.5f) || (k != 0 && t >= 10.5f) ) there = false;
			}
			if ( there && human ) { if ( played < Views ) Seen[played] = k; played++; }
			var tint = Seat( party, k );
			Paint[k] = new Vector4( tint.x, tint.y, tint.z, 0f );
			Foot[k] = new Vector4( at.x, at.y, there ? 0f : -1f, human ? 1f : 0f );
			float lies = PlateAt + (human ? 0.12f : 0f), front = -(at.x * View.z + at.y * View.w), drop = clamp( Rim.y - (human ? PlateMine : Plate) - 0.12f - front, -0.2f, lies );
			Tag[k] = new Vector4( (at.x * View.x + at.y * View.y > 0f ? -1f : 1f) * sqrt( max( lies * lies - drop * drop, 0f ) ), -drop, 0f, 0f );
			Sig[k] = new Vector4( shape, threw, rest, spared );
			Feud[k] = new Vector4( rival >= 0 && feud > 0f ? rival : -1f, feud, 0f, 0f );
			Soul[k] = new Vector4( spared > 0f ? 1f : 0f, opening, there && spared <= 0f ? 1f : 0f, Soul[k].w );
		}
		Viewers = played > Views ? 0 : played;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var mine = new Vector2( Foot[k].x, Foot[k].y );
			var peril = new Vector4( 0f, 0f, -1f, 0f ); var quarry = new Vector4( 0f, 0f, -1f, 0f );
			int shape = Whole( Sig[k].x );
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Soul[j].z < 0.5f || Soul[k].z < 0.5f ) continue;
				var off = new Vector2( Foot[j].x, Foot[j].y ) - mine;
				float gap = length( off );
				int theirs = Whole( Sig[j].x );
				if ( Hands.Wins( theirs, shape ) && Whole( Feud[k].x ) != j && (peril.z < 0f || gap < peril.z) ) peril = new Vector4( off.x / max( gap, 1e-3f ), off.y / max( gap, 1e-3f ), gap, 0f );
				if ( Hands.Wins( shape, theirs ) && (quarry.z < 0f || gap < quarry.z) ) quarry = new Vector4( off.x / max( gap, 1e-3f ), off.y / max( gap, 1e-3f ), gap, 0f );
			}
			Peril[k] = peril; Quarry[k] = quarry;
			bool hot = quarry.z >= 0f && quarry.z < Hands.Scents && playing && !truce && Winner < 0;
			if ( show > 0 ) hot = k == 0 && t >= 4.7f && t < 6.5f;
			var wake = new Vector2( Wake[k].x, Wake[k].y );
			wake = fresh ? mine : wake + (mine - wake) * min( dt * 2.4f, 1f );
			if ( show > 0 && k == 0 ) wake = mine - wayB * 2.6f;
			Wake[k] = new Vector4( wake.x, wake.y, 0f, 0f );
			Soul[k] = new Vector4( Soul[k].x, Soul[k].y, Soul[k].z, fresh ? 0f : Soul[k].w + ((hot ? 1f : 0f) - Soul[k].w) * min( dt * 5f, 1f ) );
		}
	}

	/// <summary>The ring's edge, `back` inside it: a bright line along the kerb, white until the round opens, which glows inward, beats while the ring closes, and swells and throws a band inward when it is told to have closed.</summary>
	Vector3 Edged( Vector3 col, float back, float soft )
	{
		float closed = Now - ClosedAt, opened = Now - OpenedAt;
		float pulse = closed >= 0f && closed < CloserSeconds ? 1f - closed / CloserSeconds : 0f, burst = opened >= 0f && opened < OpenSeconds ? 1f - opened / OpenSeconds : 0f;
		var hot = Truce ? mix( Pale, White, 0.5f ) : mix( mix( Amber, White, 0.25f ), White, max( pulse, burst ) );
		if ( back < 0.9f && !Truce ) col = mix( col, Amber, (0.1f + 0.25f * pulse) * (1f - back / 0.9f) * (1f - back / 0.9f) );
		if ( pulse > 0f ) col = Ringed( col, mix( Amber, White, 0.5f ), back - 2.6f * Ease( closed / CloserSeconds ), max( 0.1f, soft ), pulse, soft );
		if ( burst > 0f ) col = Ringed( col, White, back - 1.6f * Ease( opened / OpenSeconds ), max( 0.08f, soft ), burst, soft );
		return Ringed( col, hot, back - 0.14f, max( 0.06f + 0.12f * pulse + 0.1f * burst + (Closing ? 0.02f * sin( Now * 6f ) : 0f), soft ), 1f, soft );
	}

	/// <summary>The trail behind a seat that has prey close by: a wedge on the floor from where it was a moment ago to its feet.</summary>
	Vector3 Trailed( Vector3 col, Vector2 xz, float soft )
	{
		if ( !Sparkle ) return col;
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float heat = Soul[k].w;
			if ( Foot[k].z < -0.5f || heat < 0.05f ) continue;
			var on = Along( xz, new Vector2( Wake[k].x, Wake[k].y ), new Vector2( Foot[k].x, Foot[k].y ) );
			if ( on.x > 0.6f || on.z < 0.5f ) continue;
			float wide = max( 0.36f * on.y, soft );
			col = mix( col, Tone( k ) * 1.6f, 0.34f * heat * on.y * Line( on.x, wide, soft ) );
			col = mix( col, White, 0.3f * heat * on.y * on.y * Line( on.x, max( 0.25f * wide, 0.5f * soft ), soft ) );
		}
		return col;
	}

	/// <summary>What seat k is to a played seat, as a band `off` from its radius: spikes round one that beats it (kind 1), a ring with four ticks round one it beats (2), dashes round an equal sign (0), and grey broken spikes round one that would beat it but cannot yet, having beaten it last (3).</summary>
	static Vector3 Related( Vector3 col, int kind, float off, float away, float turn, float much, float beat, float soft )
	{
		if ( kind == 1 )
		{
			float saw = abs( fract( turn * 12f ) - 0.5f ) * 2f;
			return Ringed( col, mix( Warn * 1.5f, White, 0.45f * beat ), off - 0.15f * saw, max( 0.075f + 0.02f * beat, soft ), much, soft );
		}
		if ( kind == 2 )
		{
			float tick = abs( fract( turn * 4f + 0.5f ) - 0.5f ) * away * Tau / 4f;
			col = Ringed( col, Game * 1.5f, off, max( 0.045f, 0.9f * soft ), much, soft );
			return Ringed( col, Game * 1.5f, tick, max( 0.055f, soft ), much * step( abs( off ), 0.2f ), soft );
		}
		if ( kind == 3 ) return Ringed( col, Ash, off - 0.15f * abs( fract( turn * 12f ) - 0.5f ) * 2f, max( 0.045f, 0.9f * soft ), 0.75f * much * step( 0.3f, fract( turn * 12f + 0.15f ) ), soft );
		return Ringed( col, Pale, off, max( 0.035f, 0.8f * soft ), 0.6f * much * step( 0.5f, fract( turn * 16f ) ), soft );
	}

	/// <summary>The pointer on a played seat's ring, `f` from its feet, toward the seat `far` metres along `way`: a solid arrowhead, or an open chevron.</summary>
	static Vector3 Pointed( Vector3 col, Vector3 paint, Vector2 f, Vector2 way, float from, bool solid, float soft )
	{
		var p = new Vector2( dot( f, way ) - from, f.x * way.y - f.y * way.x );
		if ( p.x < -0.2f || p.x > 0.75f || abs( p.y ) > 0.6f ) return col;
		if ( solid )
		{
			float inside = min( p.x, (0.42f * (1f - p.x / 0.55f) - abs( p.y )) * 0.8f );
			col = mix( col, Ink, 0.85f * smoothstep( -0.08f - soft, -0.08f + soft, inside ) );
			return mix( col, paint, smoothstep( -soft, soft, inside ) );
		}
		float stroke = Stroke( new Vector2( p.x, abs( p.y ) ), new Vector2( 0.5f, 0f ), new Vector2( 0f, 0.4f ) );
		return Ringed( col, paint, stroke, max( 0.07f, soft ), 1f, soft );
	}

	/// <summary>A seat's plate, `b` from its middle in the picture's own right and up: dark, rimmed in the seat's colour, its sign on it as a hand; a throw flips it over to the new sign and a white ring leaves it.</summary>
	Vector3 Plated( Vector3 col, Vector3 tint, Vector2 b, int k, float r, float soft )
	{
		float far = length( b ), age = Sig[k].y;
		if ( far > r + 1.2f ) return col;
		bool ghost = Soul[k].x > 0.5f, flips = age >= 0f && age < FlipSeconds;
		int shape = Whole( Sig[k].x ), shown = flips && age < 0.5f * FlipSeconds ? (shape + 2) % 3 : shape;
		float squash = flips ? max( abs( cos( 3.14159f * age / FlipSeconds ) ), 0.08f ) : 1f, pop = age >= 0f && age < 0.4f ? exp( -age * 8f ) : 0f, unit = r * Unit;
		if ( age >= 0f && age < 0.4f ) col = Ringed( col, White, far - r - 1f * Ease( age / 0.4f ), max( 0.06f, soft ), 1f - age / 0.4f, soft );
		if ( far > r + 0.2f ) return col;
		col = mix( col, mix( Ink, White, 0.5f * pop ), 0.9f * Disk( far, r, soft ) );
		col = Ringed( col, mix( tint * (ghost ? 0.7f : 1.5f), White, pop ), far - r, max( 0.05f, soft ), 1f, soft );
		var hand = Glyph( shown, new Vector2( b.x / (unit * squash), b.y / (unit * Tall) ) );
		return Drawn( col, ghost ? Pale * 0.75f : Bone, hand, soft / unit, 0f, 1f );
	}

	/// <summary>What a seat wears on the floor, `f` from under it: its shadow and its ring, which is pale dashes that run out while it cannot be touched and dull under an amber arc that runs out while its hand rests; the white ring that runs out until the round opens; the wider turning ring of a seat somebody plays and its pointers; the bands of what it is to every played seat; its plate.</summary>
	Vector3 Seated( Vector3 col, Vector3 tint, Vector2 f, int k, float soft )
	{
		float away = length( f ), rest = Sig[k].z, opening = Soul[k].y, opened = Now - OpenedAt;
		bool human = Foot[k].w > 0.5f, ghost = Soul[k].x > 0.5f, winning = k == Winner;
		var q = new Vector2( dot( f, new Vector2( View.x, View.y ) ), dot( f, new Vector2( View.z, View.w ) ) );
		float turn = fract( atan( q.x, q.y ) / Tau );
		col = mix( col, Ink, (ghost ? 0.25f : 0.5f) * Disk( away, 0.5f, 0.16f ) );
		if ( human && away < Mine + 0.5f )
		{
			float wider = Mine + 0.06f * sin( Now * 5f ), arc = step( 0.14f, fract( turn * 4f + Now * 0.25f ) ), dim = ghost ? 0.5f : 1f;
			col = mix( col, tint * 1.5f, 0.12f * dim * Disk( away, wider, soft ) );
			col = Ringed( col, tint * 1.7f, away - wider, max( 0.1f, soft ), arc * dim, soft );
			col = mix( col, White, arc * dim * (0.6f + 0.4f * sin( Now * 5f )) * Line( away - wider, max( 0.035f, 0.5f * soft ), soft ) );
		}
		if ( Viewers > 0 && Soul[k].z > 0.5f && Winner < 0 )
		{
			for ( int i = 0; i < Loop.Rolled( Views ); i++ )
			{
				int v = Seen[i];
				if ( v < 0 || v == k ) continue;
				var toward = new Vector2( Foot[v].x - Foot[k].x, Foot[v].y - Foot[k].y );
				bool arcs = Viewers > 1;
				float gap = length( toward ), close = 1f - smoothstep( Hands.Scents, 9f, gap ), at = (human ? BandMine : Band) + (arcs ? Pitch * i : 0f);
				float facing = fract( (atan( f.x, f.y ) - atan( toward.x, toward.y )) / Tau + 0.5f ) - 0.5f, shown = arcs ? step( abs( facing ), 0.125f ) : 1f;
				int kind = (Whole( Sig[k].x ) - Whole( Sig[v].x ) + 3) % 3;
				if ( kind == 1 && Whole( Feud[v].x ) == k && (Feud[v].y * Hands.Grudge > 0.6f || fract( Now * 8f ) < 0.5f) ) kind = 3;
				float much = shown * (Soul[v].z > 0.5f ? 1f : 0.35f) * mix( 0.6f, 1f, close ), beat = kind == 1 && gap < 3.2f && Soul[v].z > 0.5f ? 0.5f + 0.5f * sin( Now * 14f ) : 0f;
				col = Related( col, kind, away - at, away, arcs ? facing : turn, much, beat, soft );
				if ( arcs ) col = Ringed( col, Tone( v ) * 1.6f, away - at + 0.15f, max( 0.045f, 0.8f * soft ), much, soft );
			}
		}
		if ( winning ) col = Ringed( col, mix( Gold * 1.5f, White, 0.5f + 0.5f * sin( Now * 8f ) ), away - FootAt, max( 0.11f, soft ), 1f, soft );
		else if ( ghost )
		{
			float kept = step( turn, Sig[k].w ), blink = Sig[k].w < 0.2f ? step( 0.5f, fract( Now * 9f ) ) : 1f;
			col = Ringed( col, mix( tint * 0.7f, White, 0.7f * kept ), away - FootAt, max( 0.05f, soft ), (0.35f + 0.65f * kept * blink) * step( 0.45f, fract( turn * 14f ) ), soft );
		}
		else if ( rest > 0f )
		{
			col = Ringed( col, tint * 0.45f, away - FootAt, max( 0.06f, soft ), 1f, soft );
			col = Ringed( col, mix( Amber, White, 0.25f ), away - FootAt, max( 0.15f, soft ), step( turn, rest ), soft );
		}
		else col = Ringed( col, tint * 1.5f, away - FootAt, max( human ? 0.1f : 0.085f, soft ), 1f, soft );
		if ( opening > 0f )
		{
			float fading = opening < 0.2f ? step( 0.5f, fract( Now * 9f ) ) : 1f;
			col = Ringed( col, White, away - Shield, max( 0.05f, 0.8f * soft ), fading * step( turn, opening ), soft );
		}
		if ( opened >= 0f && opened < OpenSeconds ) col = Ringed( col, White, away - Shield - 1.4f * Ease( opened / OpenSeconds ), max( 0.09f, soft ), 1f - opened / OpenSeconds, soft );
		float r = human ? PlateMine : Plate;
		col = Plated( col, tint, new Vector2( q.x - Tag[k].x, q.y - Tag[k].y ), k, r, soft );
		if ( !human || Soul[k].z < 0.5f || Winner >= 0 ) return col;
		if ( Quarry[k].z >= 0f ) col = Pointed( col, Game * 1.5f, f, new Vector2( Quarry[k].x, Quarry[k].y ), Mine + 0.22f, false, soft );
		if ( Peril[k].z >= 0f ) col = Pointed( col, mix( Warn * 1.5f, White, Peril[k].z < 3.2f ? 0.4f + 0.4f * sin( Now * 14f ) : 0f ), f, new Vector2( Peril[k].x, Peril[k].y ), Mine + 0.72f + (Peril[k].z < Hands.Scents ? 0.07f * sin( Now * 9f ) : 0f), true, soft );
		return col;
	}

	/// <summary>A beating, `age` seconds after: the floor's flash, the streak the way the loser is knocked, a ring, the dust, and the plate in the winner's colour with the winning sign on it: rock round with cracks running out of it, paper a square sheet, scissors with a slash through it.</summary>
	Vector3 Smashed( Vector3 col, Vector3 tint, Vector2 xz, int i, float age, float soft )
	{
		var at = new Vector2( Hit[i].x, Hit[i].y ); var way = new Vector2( HitWay[i].x, HitWay[i].y );
		var g = xz - at;
		int shape = Whole( HitIs[i].y );
		bool caught = HitWay[i].z > 0.5f;
		float gap = length( g ), gone = 1f - age / BeatSeconds;
		if ( Glowing ) col = mix( col, tint * 1.5f, 0.1f * exp( -age * 8f ) );
		var on = Along( xz, at, at + way * (1.2f + 3.6f * Ease( age / 0.16f )) );
		if ( on.x < 0.7f ) col = Ringed( col, mix( tint * 1.7f, White, exp( -age * 5f ) ), on.x, max( 0.34f * (1f - on.y) + 0.03f, soft ), 1f - smoothstep( 0.45f, 0.8f, age ), soft );
		if ( gap > 7f ) return col;
		float size = Big * (1f + 0.7f * (1f - Ease( age / 0.09f ))), fade = 1f - smoothstep( 0.6f, BeatSeconds, age );
		col = mix( col, White, 0.9f * exp( -age * 18f ) * Disk( gap, 2.1f, 0.5f ) );
		col = Ringed( col, mix( tint * 1.7f, White, 0.4f ), gap - size - 0.2f - 2.6f * Ease( age / 0.45f ), max( 0.13f * gone, soft ), gone, soft );
		if ( Sparkle && gap > size && gap < size + 2.2f * Ease( age / 0.3f ) )
		{
			float speck = Random.Float( Random.Hash( (uint)(int)(xz.x * 9f + 300f), (uint)(int)(xz.y * 9f + 300f + floor( Now * 14f ) * 13f) ) );
			col = mix( col, Cream, 0.75f * gone * step( 0.93f, speck ) );
		}
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float edge = shape == Hands.Paper && !caught ? max( abs( q.x ), abs( q.y ) ) - 0.9f * size : gap - size;
		if ( caught ) col = Ringed( col, mix( Amber, White, 0.25f + 0.5f * exp( -age * 8f ) ), gap - size - 0.3f - 1.5f * Ease( age / 0.35f ), max( 0.15f * gone, soft ), min( 2f * gone, 1f ) * step( 0.45f, fract( atan( g.x, g.y ) / Tau * 6f + 2f * age ) ), soft );
		if ( shape == Hands.Rock && !caught )
		{
			float cracks = smoothstep( 0.9f, 0.99f, abs( sin( 4f * atan( g.x, g.y ) + i ) ) ) * step( size, gap ) * Disk( gap, size + 1.5f * Ease( age / 0.2f ), soft );
			col = mix( col, mix( tint * 1.7f, White, 0.5f ), fade * cracks );
		}
		col = mix( col, Ink, 0.85f * fade * (1f - smoothstep( 0.09f - soft, 0.09f + soft, edge )) );
		col = mix( col, mix( tint * 1.6f, White, exp( -age * 14f ) ), fade * (1f - smoothstep( -soft, soft, edge )) );
		col = mix( col, Ink, 0.93f * fade * (1f - smoothstep( -soft, soft, edge + 0.2f )) );
		float unit = 0.6f * size;
		col = Drawn( col, Bone, Glyph( shape, new Vector2( q.x / unit, q.y / (unit * 1.12f) ) ), soft / unit, 0f, fade );
		if ( shape != Hands.Scissors || caught ) return col;
		float slash = Line( dot( g, way ), max( 0.07f, soft ), soft ) * step( abs( g.x * way.y - g.y * way.x ), (size + 1.3f) * Ease( age / 0.1f ) );
		col = mix( col, Ink, 0.85f * fade * Line( dot( g, way ), 0.14f, soft ) * step( abs( g.x * way.y - g.y * way.x ), (size + 1.3f) * Ease( age / 0.1f ) ) );
		return mix( col, White, fade * slash );
	}

	/// <summary>A tie, `g` from where they met: a small pale cross and a ring.</summary>
	Vector3 Clashed( Vector3 col, Vector2 g, float age, float soft )
	{
		float gap = length( g ), s = age / TieSeconds;
		if ( gap > 2.6f ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f;
		col = mix( col, White, 0.4f * exp( -age * 14f ) * Disk( gap, 0.8f, 0.3f ) );
		col = Ringed( col, mix( Pale, White, 0.5f ), bar, max( 0.07f * (1f - 0.5f * s), soft ), (1f - s) * Disk( gap, 0.25f + 0.55f * Ease( age / 0.1f ), soft ), soft );
		return Ringed( col, Pale, gap - 0.6f - 1f * Ease( s ), max( 0.05f, soft ), 1f - s, soft );
	}

	/// <summary>A seat's last life, `g` from where it stood: a ring, and once the beating's plate has been read a red cross.</summary>
	Vector3 Ended( Vector3 col, Vector3 tint, Vector2 g, float age, float soft )
	{
		float gap = length( g );
		if ( gap > 5f ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		float late = age - 0.5f, bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f, inside = Disk( gap, 0.4f + 1f * Ease( late / 0.12f ), soft ), fade = step( 0f, late ) * (1f - smoothstep( GoneSeconds - 0.3f, GoneSeconds, age ));
		col = Ringed( col, mix( tint * 1.5f, Warn * 1.5f, 0.5f ), gap - FootAt - 2.6f * Ease( age / 0.5f ), max( 0.09f, soft ), clamp( 1f - age / 0.6f, 0f, 1f ), soft );
		col = mix( col, Ink, 0.9f * fade * inside * Line( bar, 0.24f, soft ) );
		return mix( col, mix( White, Warn * 1.4f, smoothstep( 0.08f, 0.3f, late ) ), fade * inside * Line( bar, max( 0.15f, soft ), soft ) );
	}

	/// <summary>Everything the floor wears where a ray meets it.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float soft )
	{
		col = Edged( col, min( Rim.x - abs( xz.x ), Rim.y - abs( xz.y ) ), soft );
		col = Trailed( col, xz, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			if ( Foot[k].z < -0.5f || dot( f, f ) > 10f ) continue;
			col = Seated( col, Tone( k ), f, k, soft );
		}
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			if ( age < 0f || age >= Longest ) continue;
			int what = Whole( Hit[i].w ), seat = Whole( HitIs[i].x );
			var g = xz - new Vector2( Hit[i].x, Hit[i].y );
			if ( what == Hands.Beat && age < BeatSeconds ) col = Smashed( col, Tone( seat ), xz, i, age, soft );
			else if ( what == Hands.Tied && age < TieSeconds ) col = Clashed( col, g, age, soft );
			else if ( what == Hands.Gone ) col = Ended( col, Tone( seat ), g, age, soft );
			else if ( what == Hands.Back && age < BackSeconds )
			{
				var f = xz - new Vector2( Foot[clamp( seat, 0, Party.Max - 1 )].x, Foot[clamp( seat, 0, Party.Max - 1 )].y );
				col = Ringed( col, mix( Tone( seat ) * 1.6f, White, 0.5f ), length( f ) - FootAt - 2.2f * (1f - Ease( age / (BackSeconds * 0.7f) )), max( 0.08f, soft ), 1f - age / BackSeconds, soft );
			}
		}
		return col;
	}

	/// <summary>What stands in the air: the wedge over every seat somebody plays, in front of everything, and the star and the sparks of a beating.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth, float grain )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			if ( Foot[k].z < -0.5f || Foot[k].w < 0.5f || k == Winner ) continue;
			var head = new Vector3( Foot[k].x, Top + MarkHigh + 0.12f * sin( Now * 4f + k ), Foot[k].y );
			if ( !Passes( eye, rd, head, 0.9f ) ) continue;
			var q = Facing( eye, rd, head ) / 0.85f;
			float fine = grain * dot( head - eye, rd ) / 0.85f, dim = Soul[k].x > 0.5f ? 0.6f : 0f;
			float inside = min( 0.4f - q.y, (0.5f * (q.y + 0.45f) / 0.85f - abs( q.x )) * 0.862f );
			var tint = Tone( k );
			col = mix( col, Ink, 0.9f * smoothstep( -0.1f - fine, -0.1f, inside ) );
			col = mix( col, mix( tint * 1.7f, tint * 0.5f, dim ), smoothstep( -fine, 0f, inside ) );
			col = mix( col, White, (1f - dim) * smoothstep( 0.11f, 0.11f + fine, inside ) );
		}
		if ( !Sparkle ) return col;
		for ( int i = 0; i < Loop.Rolled( Hits ); i++ )
		{
			float age = Now - Hit[i].z;
			if ( age < 0f || age >= 0.5f || Whole( Hit[i].w ) != Hands.Beat ) continue;
			var hit = new Vector3( Hit[i].x, Top + 1.1f, Hit[i].y );
			if ( !Passes( eye, rd, hit, 6f ) ) continue;
			var paint = Tone( Whole( HitIs[i].x ) );
			if ( age < 0.2f && dot( hit - eye, rd ) < depth + 3f ) col = mix( col, mix( White, paint * 1.6f, 0.3f ), clamp( 1.4f * Spiked( Facing( eye, rd, hit ) / (2.2f * (1f - 0.5f * age / 0.2f)) ), 0f, 1f ) * (1f - age / 0.2f) );
			for ( int j = 0; j < Loop.Rolled( 6 ); j++ )
			{
				float luck = Random.Float( Random.Hash( (uint)(j + 3), (uint)(i * 7 + 11) ) ), turn = Tau * (j + luck) / 6f, flung = 2.5f + 3.5f * luck;
				var at = hit + new Vector3( (cos( turn ) * flung + HitWay[i].x * 3f) * age, (4.5f + 3f * luck) * age - 11f * age * age, (sin( turn ) * flung + HitWay[i].y * 3f) * age );
				if ( at.y < Top || dot( at - eye, rd ) > depth + 1f ) continue;
				col = mix( col, mix( Cream, paint * 1.5f, 0.35f ), clamp( 2f * Star( Facing( eye, rd, at ) / (0.3f * (1f - age)) ), 0f, 1f ) * (1f - age / 0.5f) );
			}
		}
		return col;
	}

	/// <summary>Over the winner: a column of light, and stars that climb round it.</summary>
	Vector3 Crowned( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		var feet = new Vector3( Foot[Winner].x, Top + 0.1f, Foot[Winner].y );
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
		if ( Intact && rd.y < -1e-3f && eye.y > Top )
		{
			float reach = (Top - eye.y) / rd.y;
			var p = eye + rd * reach;
			float glare = max( max( col.x, max( col.y, col.z ) ) / Matte, 1f );
			if ( depth > reach - Above / -rd.y && abs( p.x ) < Rim.x && abs( p.z ) < Rim.y )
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
