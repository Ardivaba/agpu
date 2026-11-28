using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the carousel, read from Carousel's ledgers and never written into its rules.
/// Each frame the arms, the seats and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the deck.
/// Under every arm lies its lane, exactly as wide as the arm touches (a bar Carousel.BarNear to either side, a gate Thick + Body). A bar's lane is amber, with a white line on the
/// side it goes toward and a tail fading behind it, and it brightens where it nears a seat. A gate's lane is a red
/// wall with its gap left open between two green posts that reach out past the lane; while the gap moves, a blinking
/// pair of posts stands where it is going and arrows run from the gap to them. An arm that has come but cannot touch
/// yet sweeps in from the post as dashes and fills in from the post outward until it is solid, and flashes then.
/// A seat in the air has its shadow on the deck inside a thin ring of its colour: the shadow shrinks and pales the
/// higher the feet, so the room between shadow and ring is the height. Where it lands a ring runs out. A seat that
/// was squashed stands in a burst and then a turning ring of dashes in the colour of whoever came down on it, for as
/// long as it cannot jump. Where an arm takes a seat or a seat goes over the rim: a flash, rays, a ring and a streak
/// the way it was thrown, in its colour.
/// The deck's outer metre is a red band of slanted stripes that turn with the deck, redder and beating faster the
/// faster the deck turns. Every time the deck is told to be faster, one ring races from the post to the rim over a
/// flash of the whole deck, a second one behind it, and the rim band goes white for a moment.
/// The winner stands in a gold ring with rays, under a column of light and climbing stars.
/// PARTICLES in the effects panel (F1) switches the speed streaks that turn with the deck (longer the faster it
/// turns), the dust where a seat lands, the sparks where a bar passes close under a seat's feet and the winner's
/// stars, PARTY LIGHTS the winner's column of light; everything else is a mark of the game and always draws, and
/// none of it once the floor has broken.
/// </summary>
[Title( "Carousel effects" ), Category( "Party" ), Icon( "attractions" ), Order( 99 )]
public sealed class CarouselFx : GpuComponent
{
	public const float Tau = 6.2831853f, Above = 0.14f, RimWide = 1f, FootAt = 0.62f;
	/// <summary>The deck under its lamps is far brighter than paint: the marks are painted on it as if its brightest colour were Matte and lit with it again, but a mark of strong colour is lit no brighter than Lamp, so that the picture's tone curve gives its colour back and not a pastel of it.</summary>
	public const float Matte = 0.8f, Lamp = 1.25f;
	/// <summary>A jump's feet go Apex metres up; a bar that passes under feet lower than Close is a near miss.</summary>
	public const float Apex = 1.08f, Close = 0.85f;
	public const float SweepSeconds = 0.4f, FirmSeconds = 0.3f, LandSeconds = 0.35f, HitSeconds = 0.8f, BeatSeconds = 1.1f, MissSeconds = 0.25f;
	public const int Reel = 6;
	public const float ShowLap = 4f, ShowBeat = 1f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );
	static readonly Vector3 Safe = new Vector3( 0.05f, 1.2f, 0.45f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: marks nobody plays for, four seconds long and then again, on the deck as it is (run it with Carousel.TestArms=0 and TestSpare). 1: lanes: a bar; a gate whose gap moves outward from 1.5 seconds; a second bar that comes at 0.5 and is solid at 2; a second gate that comes at 1 and is solid at 2.5. 2: jumps: seat 0's feet a quarter metre up, seat 1's 0.6 with a bar right under it, seat 2's at the top; seat 3 jumps at 1 second and lands at 1.58; seat 5 is squashed by seat 6 at 2. 3: the deck at its fastest; a bar takes seat 2 at 1 second, seat 5 goes over the rim at 2.4. 4: the deck is told to be faster at 1 second. 5: seat 2 wins at 1 second. 6: all five, one after another.</summary>
	[Property] public int TestShow { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public bool Airy;             // something stands in the air: a near miss's sparks
	[Local] public float Turn;            // how far the deck has turned
	[Local] public float Speed;           // how fast it turns
	[Local] public float Swift;           // that, from its slowest to its fastest 0..1
	[Local] public float FasterAt;        // Clock the deck was last told to be faster
	[Local] public int Handled;           // events of the carousel already seen
	[Local] public int Winner;
	[Local] public float WonAt;
	[Buffer( Carousel.Arms )] public Vector4[] Lane;  // where the arm points (radians), Bar or Gate (0: not come), how solid 0..1 (1: it can touch), seconds since it came
	[Buffer( Carousel.Arms )] public Vector4[] Hole;  // a gate's gap: its middle now, where it is moving to; which way the arm goes round (1 with the deck's turn, -1 against), seconds since it became solid
	[Buffer( Carousel.Arms )] public Vector4[] Hot;   // how near it is to the nearest seat it goes toward 0..1, how far out that seat stands
	[Buffer( Party.Max )] public Vector4[] Foot;      // a seat: x, z, 0 = it is on the deck (-1: it is not), 1 = it is one who plays
	[Buffer( Party.Max )] public Vector4[] Hop;       // feet above the deck, Clock it last landed, Clock it was last squashed, the seat that squashed it (-1: nobody)
	[Buffer( Party.Max )] public Vector4[] Hit;       // where it was put out: x, z, the Clock, Carousel.Struck or Carousel.Fell
	[Buffer( Party.Max )] public Vector4[] HitIs;     // the way it was thrown (x, z)
	[Buffer( Party.Max )] public Vector4[] Miss;      // where a bar last passed close under its feet: x, z, the Clock, how high the feet were

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	static Vector2 Way( float turn ) => new Vector2( sin( turn ), cos( turn ) );
	/// <summary>How far to the side of an arm's middle line a spot is, as Carousel.Beside has it (100: the arm points the other way).</summary>
	static float Off( float points, Vector2 at ) { var way = Way( points ); return dot( at, way ) <= 0f ? 100f : at.x * way.y - at.y * way.x; }
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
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

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var carousel = Scene.First<Carousel>();
		bool here = party.IsValid() && party.Floor == Party.Carousel && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !carousel.IsValid() || !carousel.Set ) { Live = false; return; }
		Now = party.Clock;
		if ( !Live || carousel.Round != Round )
		{
			Live = true; Round = carousel.Round; Began = Now; Handled = 0; FasterAt = -100f; Winner = -1; WonAt = -100f;
			for ( int k = 0; k < Party.Max; k++ ) { Hit[k] = new Vector4( 0f, 0f, -100f, 0f ); HitIs[k] = Vector4.Zero; Miss[k] = new Vector4( 0f, 0f, -100f, 0f ); Hop[k] = new Vector4( 0f, -100f, -100f, -1f ); }
		}
		Top = Party.Level( Party.Carousel );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;

		float t = Now - Began;
		int show = TestShow == Reel ? 1 + (int)floor( t / ShowLap ) % (Reel - 1) : TestShow;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t;
		Turn = carousel.Turn; Speed = carousel.Speed;
		if ( show > 0 )
		{
			Speed = show == 3 ? Carousel.SpinMost : show == 4 && t >= ShowBeat ? 1.9f : 1f;
			FasterAt = show == 4 && t >= ShowBeat ? lapAt + ShowBeat : -100f;
			Winner = show == 5 && t >= ShowBeat ? 2 : -1; WonAt = lapAt + ShowBeat;
		}
		else
		{
			int next = carousel.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Carousel.Events );
			for ( int e = 0; e < Carousel.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = carousel.Event[n % Carousel.Events]; var about = carousel.EventIs[n % Carousel.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), arm = Whole( about.y );
				if ( what == Carousel.Faster ) FasterAt = ev.z;
				else if ( what == Carousel.Won ) { Winner = seat; WonAt = ev.z; }
				else if ( what == Carousel.Struck || what == Carousel.Fell )
				{
					var spot = new Vector2( ev.x, ev.y );
					var outward = spot / max( length( spot ), 0.01f );
					bool against = arm >= 0 && arm < Carousel.Arms && carousel.Arm[arm].y < 0f;
					var along = new Vector2( outward.y, -outward.x ) * (against ? -1f : 1f);
					var push = along * (what == Carousel.Struck ? Carousel.StruckAlong : about.w * length( spot )) + outward * Carousel.StruckOut;
					Hit[seat] = new Vector4( ev.x, ev.y, ev.z, what ); HitIs[seat] = new Vector4( push.x, push.y, 0f, 0f ) / max( length( push ), 0.01f );
				}
			}
			Handled = next;
		}
		Swift = clamp( (Speed - Carousel.SpinFirst) / (Carousel.SpinMost - Carousel.SpinFirst), 0f, 1f );

		float under = atan( party.At[1].x, party.At[1].z );
		for ( int i = 0; i < Carousel.Arms; i++ )
		{
			var arm = carousel.Arm[i]; var gap = carousel.Gap[i];
			float since = carousel.Elapsed - (arm.w - Carousel.ArmWarns);
			var lane = arm.z > 0.5f ? new Vector4( arm.x, arm.z, clamp( since / Carousel.ArmWarns, 0f, 1f ), since ) : Vector4.Zero;
			var hole = new Vector4( gap.x, gap.y, arm.y < 0f ? -1f : 1f, since - Carousel.ArmWarns );
			if ( show > 0 )
			{
				lane = Vector4.Zero; hole = Vector4.Zero;
				if ( show == 1 && i == 0 ) { lane = new Vector4( 0.5f - 0.5f * t, Carousel.Bar, 1f, 9f ); hole = new Vector4( 0f, 0f, -1f, 9f ); }
				else if ( show == 1 && i == 1 ) { lane = new Vector4( 3.4f + 0.4f * t, Carousel.Gate, 1f, 9f ); hole = new Vector4( min( 3.2f + Carousel.GapMoves * max( t - 1.5f, 0f ), 5.6f ), t < 1.5f ? 3.2f : 5.6f, 1f, 9f ); }
				else if ( show == 1 && i == 2 && t >= 0.5f ) { lane = new Vector4( 3.64f - 0.5f * t, Carousel.Bar, clamp( (t - 0.5f) / Carousel.ArmWarns, 0f, 1f ), t - 0.5f ); hole = new Vector4( 0f, 0f, -1f, t - 0.5f - Carousel.ArmWarns ); }
				else if ( show == 1 && i == 3 && t >= 1f ) { lane = new Vector4( 1.6f + 0.4f * t, Carousel.Gate, clamp( (t - 1f) / Carousel.ArmWarns, 0f, 1f ), t - 1f ); hole = new Vector4( 4.5f, 4.5f, 1f, t - 1f - Carousel.ArmWarns ); }
				else if ( show == 2 && i == 0 ) { lane = new Vector4( under, Carousel.Bar, 1f, 9f ); hole = new Vector4( 0f, 0f, -1f, 9f ); }
			}
			Lane[i] = lane; Hole[i] = hole;
		}

		bool airy = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && Intact;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			var air = carousel.Air[k]; var hurt = carousel.Hurt[k];
			var hop = new Vector4( air.x, air.w, hurt.y, hurt.x - 1f );
			if ( show > 0 )
			{
				float flown = t - 1f;
				hop = new Vector4( 0f, -100f, -100f, -1f );
				Hit[k] = new Vector4( 0f, 0f, -100f, 0f ); Miss[k] = new Vector4( 0f, 0f, -100f, 0f );
				if ( show == 2 )
				{
					hop.x = k == 0 ? 0.25f : k == 1 ? 0.6f : k == 2 ? Apex : k == 3 ? max( Carousel.JumpSpeed * flown - 0.5f * Carousel.Gravity * flown * flown, 0f ) * step( 0f, flown ) : 0f;
					if ( k == 3 && flown >= 0.577f ) hop.y = lapAt + 1.577f;
					if ( k == 5 && t >= 2f ) { hop.z = lapAt + 2f; hop.w = 6f; }
				}
				if ( show == 3 && k == 2 && t >= 1f ) { var spot = Way( 1f ) * 5f; Hit[k] = new Vector4( spot.x, spot.y, lapAt + 1f, Carousel.Struck ); HitIs[k] = new Vector4( -0.3162f, 0.9487f, 0f, 0f ); }
				if ( show == 3 && k == 5 && t >= 2.4f ) { var spot = Way( 4f ) * 8.05f; Hit[k] = new Vector4( spot.x, spot.y, lapAt + 2.4f, Carousel.Fell ); HitIs[k] = new Vector4( -0.9615f, 0.2747f, 0f, 0f ); }
			}
			Foot[k] = new Vector4( at.x, at.y, there ? 0f : -1f, party.Bot[k] == 0 ? 1f : 0f );
			Hop[k] = hop;
			if ( there && hop.x >= Carousel.BarTall && hop.x < Close )
				for ( int i = 0; i < Carousel.Arms; i++ )
					if ( Whole( Lane[i].y ) == Carousel.Bar && Lane[i].z >= 1f && abs( Off( Lane[i].x, at ) ) < Carousel.BarNear ) Miss[k] = new Vector4( at.x, at.y, Now, hop.x );
			airy = airy || Now - Miss[k].z < MissSeconds;
		}
		Airy = airy;

		for ( int i = 0; i < Carousel.Arms; i++ )
		{
			float nearest = 0f, stands = 0f, closes = Hole[i].z;
			for ( int k = 0; k < Party.Max; k++ )
			{
				if ( Foot[k].z < -0.5f || Lane[i].y < 0.5f ) continue;
				var at = new Vector2( Foot[k].x, Foot[k].y );
				float beside = Off( Lane[i].x, at ), near = 1f - smoothstep( 0.6f, 3f, abs( beside ) );
				if ( beside > 50f || beside * closes < 0f || near <= nearest ) continue;
				nearest = near; stands = length( at );
			}
			Hot[i] = new Vector4( nearest, stands, 0f, 0f );
		}
	}

	/// <summary>The speed streaks painted on the deck, `onDeck` round it: short ticks when it turns slowly, long tails behind them when it turns fast.</summary>
	Vector3 Streaked( Vector3 col, float far, float onDeck, float soft )
	{
		float row = floor( (far - Carousel.Hub) / 0.82f ), middle = Carousel.Hub + (row + 0.5f) * 0.82f, count = 3f + row;
		if ( far > Carousel.Radius - RimWide - 0.1f ) return col;
		float luck = Random.Float( Random.Hash( (uint)((int)row + 3), 77u ) );
		float cell = fract( onDeck / Tau * count + luck ), room = Tau * middle / count, reach = min( (0.25f + 1.5f * Speed) / room, 0.85f ), s = (0.92f - cell) / reach;
		if ( s < 0f || s > 1f ) return col;
		return mix( col, Cream, (0.2f + 0.25f * Swift) * (1f - s) * Line( far - middle, max( 0.045f * (1f - 0.6f * s), 0.7f * soft ), soft ) );
	}

	/// <summary>The deck's outer metre, `back` in from the rim: the band of slanted stripes that turn with the deck, redder and beating faster the faster it turns, and the line along the rim.</summary>
	Vector3 Rimmed( Vector3 col, float back, float onDeck, float soft )
	{
		if ( back > RimWide + 0.3f ) return col;
		float beat = 0.5f + 0.5f * sin( Now * (3f + 9f * Swift) ), told = Now - FasterAt, flash = told >= 0f && told < BeatSeconds ? exp( -told * 4f ) : 0f;
		float stripe = step( 0.5f, fract( onDeck / Tau * 40f + back * 0.9f ) ), band = Disk( back, RimWide, soft ) * step( 0f, back );
		var paint = mix( Warn, White, flash );
		col = mix( col, paint, band * (0.22f + 0.45f * Swift + 0.2f * Swift * beat + 0.4f * flash) * (0.45f + 0.55f * stripe) );
		col = mix( col, paint, (0.35f + 0.65f * Swift) * Line( back - RimWide, max( 0.03f, 0.6f * soft ), soft ) );
		float wide = max( 0.08f, 1.2f * soft );
		col = mix( col, Ink, 0.8f * Line( back - wide - 0.02f, wide + 0.06f, soft ) );
		return mix( col, mix( mix( Amber, Warn, Swift ), White, max( flash, 0.35f * beat * Swift ) ), Line( back - wide - 0.02f, wide, soft ) );
	}

	/// <summary>The deck told to be faster, `age` seconds ago: a flash of the whole deck and two rings that race from the post to the rim.</summary>
	Vector3 Notched( Vector3 col, float far, float age, float soft )
	{
		float span = Carousel.Radius - Carousel.Hub, front = Carousel.Hub + span * Ease( age / 0.55f ), second = Carousel.Hub + span * Ease( (age - 0.16f) / 0.6f ), gone = 1f - age / BeatSeconds;
		col = mix( col, mix( White, Amber, 0.4f ), 0.3f * exp( -age * 8f ) );
		col = mix( col, Amber, 0.3f * gone * smoothstep( front - 2.4f, front, far ) * step( far, front ) );
		float wide = max( 0.07f + 0.22f * gone, 1.4f * soft );
		col = mix( col, Ink, 0.8f * gone * Line( far - front, wide + 0.08f, soft ) );
		col = mix( col, White, min( 2f * gone, 1f ) * Line( far - front, wide, soft ) );
		if ( age < 0.16f ) return col;
		return mix( col, Amber, min( 2f * gone, 1f ) * Line( far - second, max( 0.5f * wide, soft ), soft ) );
	}

	/// <summary>Arm i's lane where the deck is `xz`: the band it touches, a bar's amber or a gate's wall with its gap open; dashes that fill in from the post while it cannot touch yet.</summary>
	Vector3 Laned( Vector3 col, Vector2 xz, float far, int i, float soft )
	{
		var way = Way( Lane[i].x );
		bool gate = Whole( Lane[i].y ) == Carousel.Gate, firm = Lane[i].z >= 1f;
		float reach = gate ? Carousel.Thick + Carousel.Body : Carousel.BarNear, clear = Carousel.GapHalf - Carousel.Body;
		float beside = xz.x * way.y - xz.y * way.x, off = abs( beside );
		if ( dot( xz, way ) <= 0f || off > reach + 1.1f ) return col;
		float came = Lane[i].w, span = Carousel.Radius - Carousel.Hub, shown = Carousel.Hub + span * Ease( came / SweepSeconds );
		if ( far > shown + 0.2f ) return col;
		float ahead = beside * Hole[i].z, thin = max( 0.04f, 0.7f * soft ), solid = Hole[i].w;
		float filled = firm ? 1f : 1f - smoothstep( -0.05f, 0.05f, far - Carousel.Hub - span * Lane[i].z ), dash = step( 0.4f, fract( far / 0.62f ) );
		float body = Line( beside, reach, soft ), edges = Line( off - reach, thin, soft ), lead = Line( ahead - reach, thin + 0.015f, soft );
		float heat = Hot[i].x * exp( -(far - Hot[i].y) * (far - Hot[i].y) / 2.6f ), struck = firm && solid >= 0f && solid < FirmSeconds ? 1f - solid / FirmSeconds : 0f;
		float sweep = came < SweepSeconds + 0.15f ? Line( far - shown, 0.14f, soft ) * step( off, reach + 0.3f ) : 0f;
		float hole = Hole[i].x, bound = Hole[i].y, wall = gate ? smoothstep( clear - soft, clear + soft, abs( far - hole ) ) : 1f;
		var paint = gate ? Warn : Amber;
		var lit = mix( paint * (1f + 0.5f * heat), White, max( 0.55f * heat, struck ) );
		if ( firm )
		{
			float behind = -ahead - reach;
			if ( behind > 0f && behind < 1f ) col = mix( col, paint, wall * (gate ? 0.3f : 0.5f) * (1f - behind) * (1f - behind) );
			col = mix( col, Ink, 0.6f * wall * Line( beside, reach + 0.07f, soft ) );
			col = mix( col, lit, wall * (gate ? 0.9f : 0.8f + 0.15f * heat) * body );
			if ( gate ) col = mix( col, Ink, 0.35f * wall * body * step( 0.5f, fract( (far + beside) / 0.5f ) ) );
			col = mix( col, lit, wall * edges );
			col = mix( col, White, wall * lead );
		}
		else
		{
			col = mix( col, paint, wall * 0.5f * filled * body );
			col = mix( col, Ink, 0.5f * wall * dash * Line( off - reach, thin + 0.05f, soft ) );
			col = mix( col, mix( paint, White, 0.35f ), wall * edges * max( dash, filled ) );
		}
		col = mix( col, White, sweep );
		if ( !gate ) return col;

		float post = Line( abs( far - hole ) - clear, max( 0.07f, soft ), soft ) * Line( beside, reach + 0.55f, soft );
		col = mix( col, Safe, (firm ? 0.45f : 0.2f) * (1f - wall) * body );
		col = mix( col, Ink, 0.8f * Line( abs( far - hole ) - clear, max( 0.07f, soft ) + 0.06f, soft ) * Line( beside, reach + 0.61f, soft ) );
		col = mix( col, mix( Safe, White, 0.25f ), post );
		if ( abs( bound - hole ) < 0.03f ) return col;
		float toward = bound > hole ? 1f : -1f, blink = 0.55f + 0.45f * step( 0.5f, fract( Now * 6f ) );
		float between = step( (hole - far) * toward, -clear ) * step( (far - bound) * toward, 0f );
		float arrow = step( 0.5f, fract( (toward * far + 0.9f * off) / 0.6f - Now * 3.5f ) );
		col = mix( col, mix( Safe, White, 0.5f ), 0.95f * between * arrow * Line( beside, reach - 0.08f, soft ) );
		float ghost = Line( abs( far - bound ) - clear, max( 0.06f, soft ), soft ) * Line( beside, reach + 0.55f, soft );
		col = mix( col, Ink, 0.6f * blink * Line( abs( far - bound ) - clear, max( 0.06f, soft ) + 0.05f, soft ) * Line( beside, reach + 0.6f, soft ) );
		return mix( col, mix( Safe, White, 0.6f ), blink * ghost );
	}

	/// <summary>Where a seat was put out, `g` from the spot and `age` seconds after: the flash, the rays, the ring that runs out and the streak the way it was thrown.</summary>
	Vector3 Smashed( Vector3 col, Vector3 tint, Vector2 g, int k, float age, float soft )
	{
		float gap = length( g );
		if ( gap > 5.2f ) return col;
		float gone = 1f - age / HitSeconds, hard = step( 0.5f, fract( Now * 7f ) );
		var dir = new Vector2( HitIs[k].x, HitIs[k].y );
		float along = dot( g, dir ), across = dot( g, new Vector2( dir.y, -dir.x ) ), reach = 4.6f * Ease( age / 0.25f );
		if ( along > 0.2f && along < reach && abs( across ) < 0.6f )
		{
			float s = along / 4.6f, core = max( 0.2f * (1f - s) + 0.03f, 0.8f * soft );
			col = mix( col, Ink, 0.8f * gone * Line( across, core + 0.07f, soft ) );
			col = mix( col, mix( tint * 1.6f, White, 0.5f * (1f - s) ), gone * Line( across, core, soft ) );
		}
		if ( gap > 2.2f ) return col;
		float rays = smoothstep( 0.55f, 0.9f, abs( sin( 4f * atan( g.x, g.y ) ) ) ) * step( 0.3f, gap ) * Disk( gap, 0.4f + 0.9f * Ease( age / 0.3f ), soft ) * gone;
		col = mix( col, White, 0.9f * exp( -age * 10f ) * Disk( gap, 1f, 0.3f ) );
		col = mix( col, Warn, 0.5f * gone * (1f - smoothstep( 0.5f, 1.5f, gap )) );
		col = mix( col, mix( Warn, White, hard ), rays );
		col = mix( col, Ink, 0.7f * gone * Line( gap - 0.3f - 1.4f * Ease( age / 0.35f ), max( 0.08f, soft ) + 0.06f, soft ) );
		return mix( col, mix( tint * 1.6f, White, 0.6f ), gone * Line( gap - 0.3f - 1.4f * Ease( age / 0.35f ), max( 0.08f, soft ), soft ) );
	}

	/// <summary>Everything the deck wears where a ray meets it, `far` from its middle.</summary>
	/// <summary>The stand along the near side, painted over the turning deck: plain boards, the three rows, and every seat's lane in its colour, dim once its seat is out.</summary>
	Vector3 Stood( Vector3 col, Party party, Vector2 xz, float far, float soft )
	{
		var deck = Scene.First<Carousel>();
		int seats = max( deck.Seats, 1 );
		float turn = atan( xz.x, xz.y ) - Carousel.Near;
		turn -= Tau * floor( turn / Tau + 0.5f );
		float half = seats * 0.5f * Carousel.Fan + 0.05f, inner = Carousel.RowAt( 0 ) - 0.75f, side = far * (abs( turn ) - half);
		if ( far < inner - 0.2f || side > 0.2f ) return col;
		float on = smoothstep( inner - soft, inner + soft, far ) * (1f - smoothstep( -soft, soft, side ));
		col = mix( col, new Vector3( 0.2f, 0.13f, 0.09f ), 0.84f * on );
		float lane = clamp( floor( turn / Carousel.Fan + seats * 0.5f ), 0f, seats - 1f );
		int k = (int)lane;
		float beside = (turn - (lane - (seats - 1) * 0.5f) * Carousel.Fan) * far;
		bool there = k < party.Players && party.State[k] == Party.Alive;
		var tint = Seat( party, k );
		col = mix( col, tint, (there ? 0.42f : 0.07f) * on * Line( beside, 0.46f, soft ) );
		col = mix( col, mix( tint, White, 0.25f ), (there ? 0.75f : 0.1f) * on * Line( abs( beside ) - 0.46f, max( 0.03f, soft ), soft ) );
		for ( int row = 0; row < Loop.Rolled( Carousel.Rows ); row++ )
			col = mix( col, Cream, 0.7f * on * Line( far - Carousel.RowAt( row ), max( 0.04f, soft ), soft ) * step( 0.2f, fract( turn * far * 1.6f ) ) );
		col = mix( col, Ink, 0.85f * Line( far - inner, max( 0.06f, soft ), soft ) * (1f - smoothstep( -soft, soft, side )) );
		return mix( col, Ink, 0.85f * Line( side, max( 0.06f, soft ), soft ) * step( inner, far ) );
	}

	Vector3 Decked( Vector3 col, Vector2 xz, float far, float soft )
	{
		var party = Scene.First<Party>();
		float onDeck = atan( xz.x, xz.y ) - Turn, told = Now - FasterAt;
		if ( Sparkle ) col = Streaked( col, far, onDeck, soft );
		col = Rimmed( col, Carousel.Radius - far, onDeck, soft );
		col = Stood( col, party, xz, far, soft );
		for ( int i = 0; i < Loop.Rolled( Carousel.Arms ); i++ )
			if ( Lane[i].y > 0.5f ) col = Laned( col, xz, far, i, soft );
		if ( told >= 0f && told < BeatSeconds ) col = Notched( col, far, told, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var tint = Seat( party, k );
			var f = xz - new Vector2( Foot[k].x, Foot[k].y );
			float away = length( f ), put = Now - Hit[k].z;
			if ( put >= 0f && put < HitSeconds ) col = Smashed( col, tint, xz - new Vector2( Hit[k].x, Hit[k].y ), k, put, soft );
			if ( Foot[k].z < -0.5f || away > 2.6f ) continue;
			float high = Hop[k].x, landed = Now - Hop[k].y, squashed = Now - Hop[k].z, turn = atan( f.x, f.y ) / Tau;
			if ( high > 0f )
			{
				float lift = clamp( high / Apex, 0f, 1f ), wide = max( 0.045f, 0.8f * soft );
				col = mix( col, Ink, (0.92f - 0.35f * lift) * Disk( away, 0.5f - 0.3f * lift, max( soft, 0.03f + 0.09f * lift ) ) );
				col = mix( col, Ink, 0.75f * Line( away - FootAt, wide + 0.05f, soft ) );
				col = mix( col, mix( tint * 1.5f, White, 0.25f ), Line( away - FootAt, wide, soft ) );
			}
			if ( landed >= 0f && landed < LandSeconds )
			{
				float gone = 1f - landed / LandSeconds, at = 0.4f + 0.95f * Ease( landed / LandSeconds ), wide = max( 0.03f + 0.07f * gone, soft );
				col = mix( col, Ink, 0.7f * gone * Line( away - at, wide + 0.05f, soft ) );
				col = mix( col, mix( tint * 1.5f, White, 0.5f * gone ), gone * Line( away - at, wide, soft ) );
				if ( Sparkle )
				{
					float luck = Random.Float( Random.Hash( (uint)((int)floor( turn * 11f ) + 40), (uint)(k + 3) ) );
					var puff = new Vector2( (fract( turn * 11f ) - 0.5f) * away * Tau / 11f, away - 0.45f - (0.5f + 0.9f * luck) * Ease( landed / LandSeconds ) );
					col = mix( col, Cream, 0.55f * gone * Disk( length( puff ), 0.07f + 0.1f * luck * (landed / LandSeconds), max( soft, 0.04f ) ) );
				}
			}
			if ( squashed >= 0f && squashed < Carousel.StompStuns && Hop[k].w > -0.5f )
			{
				var paint = Seat( party, Whole( Hop[k].w ) ) * 1.6f;
				float gone = 1f - squashed / Carousel.StompStuns, rays = smoothstep( 0.5f, 0.9f, abs( sin( 4f * atan( f.x, f.y ) ) ) ) * step( 0.5f, away ) * Disk( away, 0.7f + 1.2f * Ease( squashed / 0.15f ), soft );
				col = mix( col, White, 0.85f * exp( -squashed * 12f ) * Disk( away, 1.1f, 0.3f ) );
				col = mix( col, mix( paint, White, exp( -squashed * 10f ) ), min( 3f * gone, 1f ) * (1f - smoothstep( 0.1f, 0.3f, squashed )) * rays );
				col = mix( col, Ink, 0.85f * Line( away - 0.85f, 0.17f, soft ) );
				col = mix( col, paint, step( 0.3f, fract( turn * 8f - Now * 2f ) ) * Line( away - 0.85f, max( 0.11f, soft ), soft ) );
				col = mix( col, White, gone * Line( away - 0.85f - 1.3f * Ease( squashed / 0.25f ), max( 0.06f, soft ), soft ) * step( squashed, 0.3f ) );
			}
			if ( k != Winner ) continue;
			float won = Now - WonAt, crown = smoothstep( 0.5f, 0.9f, abs( sin( 6f * atan( f.x, f.y ) + Now * 1.5f ) ) ) * step( 0.95f, away ) * Disk( away, 1f + 1.2f * Ease( won / 0.3f ), soft );
			col = mix( col, mix( Gold * 1.5f, White, 0.3f ), 0.8f * crown );
			col = mix( col, Ink, 0.8f * Line( away - 0.8f, 0.15f, soft ) );
			col = mix( col, mix( Gold * 1.4f, White, 0.5f + 0.5f * sin( Now * 8f ) ), Line( away - 0.8f, max( 0.095f, soft ), soft ) );
		}
		return col;
	}

	/// <summary>What stands in the air: the sparks where a bar passes close under a seat's feet.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float missed = Now - Miss[k].z;
			var hit = new Vector3( Miss[k].x, Top + 0.5f * (Carousel.BarTall + Miss[k].w), Miss[k].y );
			if ( missed < 0f || missed >= MissSeconds || !Passes( eye, rd, hit, 1.6f ) || dot( hit - eye, rd ) > depth + 1.5f ) continue;
			float fading = 1f - missed / MissSeconds, flicker = Random.Float( Random.Hash( (uint)(int)(Now * 60f), (uint)(k + 11) ) );
			var q = Facing( eye, rd, hit ) / (0.32f + 0.3f * flicker);
			float rad = length( q ), spoke = abs( fract( atan( q.x, q.y ) / Tau * 7f + flicker ) - 0.5f ) * rad;
			col = mix( col, mix( White, Gold * 1.5f, 0.3f ), clamp( 1.5f * Spiked( q ), 0f, 1f ) * fading );
			col = mix( col, Gold * 1.6f, fading * (1f - smoothstep( 0.03f, 0.07f, spoke )) * step( 0.5f, rad ) * step( rad, 1.6f + 1.2f * flicker ) );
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
			float far = length( new Vector2( p.x, p.z ) );
			float glare = max( max( col.x, max( col.y, col.z ) ) / Matte, 1f );
			if ( depth > reach - Above / -rd.y && far < Carousel.Radius + 0.03f && far > Carousel.Hub - 0.05f )
			{
				var bare = col / glare;
				var done = Decked( bare, new Vector2( p.x, p.z ), far, max( 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y * reach, 0.012f ) );
				float most = max( done.x, max( done.y, done.z ) ), least = min( done.x, min( done.y, done.z ) ), vivid = most > 1e-3f ? 1f - least / most : 0f;
				col = done * mix( glare, min( glare, Lamp ), clamp( 3f * length( done - bare ), 0f, 1f ) * smoothstep( 0.3f, 0.7f, vivid ) );
			}
		}
		if ( Intact && Airy && Sparkle ) col = Aloft( col, eye, rd, depth );
		if ( Winner >= 0 && Foot[Winner].z > -0.5f && (Sparkle || Glowing) ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
