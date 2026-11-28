using static Sandbox.Gpu.Glsl;

/// <summary>
/// Everything drawn that is the game of the bell, read from Bell's ledgers and never written into its rules. Each
/// frame the seats, their rings and what has happened are copied into this component's own tables (or staged by
/// TestShow, for pictures), and one pass after the lighting draws them on the planks.
/// A seat that winds a ring up stands in a circle of its colour that reaches exactly as far as its ring would if it
/// were let go now: a thick bright rim, a faint wash inside it, and a thin ring of dashes where the reach at the full
/// lies. Nearing the full, and through the hold after it, the rim beats faster and whitens: it is about to go off by
/// itself. A ring let go is a shock ring that races out to its reach, thicker and whiter the stronger, and the planks
/// flash under it; whoever it throws trails a streak the way they fly, and stars circle their head for as long as
/// they are stunned. A ring that is broken flashes white over its whole circle, an X cracks open at the winder's
/// feet, and whoever broke it stands in a burst of gold rays.
/// Every seat rolls in a ball, and round the ball's footprint lies an arc of its colour that is whole when it may
/// wind and refills clockwise through its rest; a stunned seat has none. A ball faster than six metres a second
/// trails a streak of its colour on the planks, longer the faster it rolls. A seat within a stride and a half of the
/// edge wears a red arc on its outer side; one that heads for the edge too fast to stop in the room it has wears it
/// early, blinking, on the side it rolls toward. Where two balls meet hard a flash and a ring run out on the planks
/// under a burst of sparks (a meeting that breaks a ring has the break's marks alone).
/// The edge of the floor is a bright line. The ring of planks that drops next is marked off by a dim line, and
/// through its warning it reddens and flashes faster to the drop; when it has gone a shock runs in from the new edge.
/// Where a seat goes over the edge: a burst on the planks, a streak outward and down, and, when someone put it over,
/// a line of gold dashes back to that seat, a gold ring under them and a crown over their head for a moment.
/// For whoever plays: while they wind, a thin line ties them to each rival their ring would throw; while a rival
/// winds and they stand inside its circle, the ring at their own feet is red.
/// PARTICLES in the effects panel (F1) switches the shards of a broken circle, the sparks behind a ring let go, the
/// sparks where two balls meet and the winner's stars, PARTY LIGHTS the winner's column of light; everything else is a mark of the game and always
/// draws, and none of it once the floor has broken.
/// </summary>
[Title( "Bell effects" ), Category( "Party" ), Icon( "notifications_active" ), Order( 99 )]
public sealed class BellFx : GpuComponent
{
	public const float Tau = 6.2831853f, Below = 0.16f, Above = 0.2f, FootAt = 1.2f, EdgeNear = 1.6f;
	/// <summary>A ball faster than Fast metres a second trails a streak; one that could not stop before the edge at Stops metres a second squared is warned early.</summary>
	public const float Fast = 6f, Stops = 10f, BumpSeconds = 0.4f;
	public const float RangOut = 0.25f, RangSeconds = 0.6f, TossSeconds = 0.8f, CrackSeconds = 0.75f, GladSeconds = 0.5f, FallSeconds = 1f, CrownSeconds = 1.1f, DropSeconds = 0.8f, Shards = 18f;
	public const int Reel = 7;
	public const float ShowLap = 4f, ShowRings = 1.9f, ShowBreaks = 1.5f, ShowDrops = 2f, ShowFalls = 1.5f, ShowWins = 1f;
	static readonly Vector3 Up = new Vector3( 0f, 1f, 0f );
	static readonly Vector3 Ink = new Vector3( 0.012f, 0.008f, 0.02f );
	static readonly Vector3 Cream = new Vector3( 1f, 0.92f, 0.76f );
	static readonly Vector3 White = new Vector3( 1.7f, 1.45f, 1f );
	static readonly Vector3 Gold = new Vector3( 1f, 0.76f, 0.03f );
	static readonly Vector3 Amber = new Vector3( 1.4f, 0.62f, 0.03f );
	static readonly Vector3 Warn = new Vector3( 0.95f, 0.02f, 0.02f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>For pictures: a floor nobody plays, four seconds long and then again. 1: winds side by side: seat 0 a short one, seat 1 a half, seat 2 at the full and through its hold; seat 7, as one who plays, inside seat 2's circle; seat 3's arc refilling; seat 6 by the edge; seat 5 rolls across the floor at eight metres a second, toward the edge. 2: a ring goes off: seat 0, as one who plays, winds in the middle from 0.4 seconds with seats 1 and 2 inside its circle and seat 3 outside, and lets go at 1.9: both are thrown and stunned. 3: a break: seat 0 winds from 0.4 seconds, seat 1, as one who plays, rolls into it at 1.5; seat 0 is knocked back and stunned. 4: the edge: the outermost ring's warning from 0.4 seconds, its drop at 2, seat 6 by the edge; two balls meet at 1 second, and two harder at 2.8. 5: a fall with credit: seat 5 goes over the edge at 1.5 seconds, put over by seat 2. 6: the win: seat 2 at 1 second. 7: all six, one after another.</summary>
	[Property] public int TestShow { get; set; }
	/// <summary>For pictures: this seat (1..8) is marked as one who plays, though a bot plays it (0: the humans).</summary>
	[Property] public int TestView { get; set; }

	[Local] public bool Live;
	[Local] public int Round;
	[Local] public float Now;
	[Local] public float Began;           // Clock the storey's effects came alive
	[Local] public float Top;
	[Local] public bool Sparkle;
	[Local] public bool Glowing;
	[Local] public bool Intact;           // the floor has not broken: the marks are drawn
	[Local] public bool Airy;             // something stands in the air: a stunned seat's stars, a crown, a fall's streak
	[Local] public float Rim;             // the floor's radius now
	[Local] public bool More;             // another ring of planks will drop
	[Local] public float Warned;          // how far through its warning the next ring is 0..1 (0: not yet)
	[Local] public float EdgePulse;       // the phase the warned ring flashes in
	[Local] public float DropAt;          // Clock the last ring dropped
	[Local] public int Handled;           // events of the ring already seen
	[Local] public int Winner;
	[Local] public float WonAt;
	[Local] public Vector4 View;          // the picture's right (x, z) and its up (x, z) on the floor
	[Buffer( Party.Max )] public Vector4[] Foot;   // a seat: x, z, 0 = it is on the floor (-1: it is not), 1 = it is one who plays
	[Buffer( Party.Max )] public Vector4[] Wind;   // its ring: how far wound 0..1 (0: it does not wind), how far it would reach now, how near it is to going off by itself 0..1, the phase its rim beats in
	[Buffer( Party.Max )] public Vector4[] Rest;   // how ready it is to wind 0..1, seconds it is still stunned, seconds since it was ready, 1 = it is one who plays and stands inside a rival's circle
	[Buffer( Party.Max )] public Vector4[] Ring;   // its last ring let go: x, z, the Clock, how strong 0..1
	[Buffer( Party.Max )] public Vector4[] Toss;   // where it was last thrown from: x, z, the Clock, how hard
	[Buffer( Party.Max )] public Vector4[] Crack;  // where its ring was last broken: x, z, the Clock, how far the circle reached
	[Buffer( Party.Max )] public Vector4[] Glee;   // Clock it last broke a ring, Clock it last put a seat over the edge
	[Buffer( Party.Max )] public Vector4[] Fall;   // where it went over the edge: x, z, the Clock, the seat that put it over + 1 (0: nobody)
	[Buffer( Party.Max )] public Vector4[] FallIs; // the way it went over (x, z), how fast
	[Buffer( Party.Max )] public Vector4[] Trail;  // the way its ball rolls (x, z), how fast, 1 = it heads for the edge too fast to stop in the room it has
	[Buffer( Party.Max )] public Vector4[] Bump;   // where its ball last met another hard: x, z, the Clock, how hard
	[Buffer( Party.Max )] public int[] Mark;       // the one who plays whose winding circle it stands in (-1: none)

	protected override bool ShouldDraw() => Live;

	static int Whole( float v ) => (int)floor( v + 0.5f );
	static float Ease( float x ) { float a = 1f - clamp( x, 0f, 1f ); return 1f - a * a; }
	/// <summary>How much of a line `wide` to either side a spot `off` from its middle is on, when a pixel is `soft` across.</summary>
	static float Line( float off, float wide, float soft ) => 1f - smoothstep( wide - soft, wide + soft, abs( off ) );
	/// <summary>How much of a disc of radius `r` a spot `far` from its middle is on.</summary>
	static float Disk( float far, float r, float soft ) => 1f - smoothstep( r - soft, r + soft, far );
	/// <summary>A seat's colour as paint under the storey's lamps: deepened, so that the picture's tone curve gives the badge's colour back and not a pastel of it.</summary>
	static Vector3 Seat( Party party, int seat ) { var tint = party.Tint[clamp( seat, 0, Party.Max - 1 )]; return new Vector3( tint.x * tint.x, tint.y * tint.y, tint.z * tint.z ) * 0.85f; }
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
	static bool Passes( Vector3 eye, Vector3 rd, Vector3 centre, float r )
	{
		var hub = centre - eye;
		float along = dot( hub, rd );
		return along > 0f && dot( hub, hub ) - along * along < r * r;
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
	static float Glint( float x, float wide ) => exp( -x * x / (wide * wide) );
	static float Star( Vector2 q ) => max( Glint( q.x, 0.28f ) * max( 1f - abs( q.y ), 0f ), Glint( q.y, 0.28f ) * max( 1f - abs( q.x ), 0f ) );
	static float Spiked( Vector2 q ) => max( Star( q ), Star( new Vector2( q.x + q.y, q.x - q.y ) * 0.9f ) );
	/// <summary>How far inside a crown of three points a spot is (below 0: outside); the crown is 2 wide.</summary>
	static float Crown( Vector2 q ) => min( 1f - abs( q.x ), min( q.y + 0.6f, 0.8f - 1.7f * abs( fract( q.x + 0.5f ) - 0.5f ) - q.y ) );

	/// <summary>For pictures: where seat k stands in the staged floor (x, z), seconds it has wound its ring for (0: it does not wind), seconds it is still stunned.</summary>
	static Vector4 Posed( int show, int k, float t )
	{
		var at = Bell.SpawnAt( k ) * 1.4f;
		float held = 0f, stunned = 0f;
		if ( show == 1 )
		{
			at = k == 0 ? new Vector2( -6f, -2f ) : k == 1 ? new Vector2( 0.5f, 6f ) : k == 2 ? new Vector2( 5f, -3.5f ) : k == 3 ? new Vector2( -2.5f, -6.5f ) : k == 4 ? new Vector2( -7.5f, 3.5f ) : k == 5 ? new Vector2( 0.7071f, -0.7071f ) * (-7f + 15.6f * fract( t * 0.5f )) - new Vector2( 0.85f, 0.85f ) : k == 6 ? new Vector2( -6.4f, -6.3f ) : new Vector2( 3f, -1.5f );
			held = k == 0 ? 0.25f : k == 1 ? 0.65f : k == 2 ? Bell.WindSeconds + Bell.HoldMost * fract( t * 0.5f ) : 0f;
		}
		else if ( show == 2 )
		{
			float since = t - ShowRings;
			if ( k == 0 ) { at = Vector2.Zero; held = t >= 0.4f && since < 0f ? t - 0.4f : 0f; }
			else if ( k < 4 )
			{
				at = k == 1 ? new Vector2( 2.5f, 1f ) : k == 2 ? new Vector2( -1.5f, -3.5f ) : new Vector2( 5.2f, -5.2f );
				float gap = length( at ), fast = Bell.Throws( 1f, gap );
				if ( since >= 0f && fast > 0f ) { at = at + at / gap * (fast * (1f - exp( -3f * since )) / 3f); stunned = max( Bell.DazeMost - since, 0f ); }
			}
		}
		else if ( show == 3 )
		{
			float since = t - ShowBreaks;
			if ( k == 0 ) { at = new Vector2( since >= 0f ? -Bell.BreakThrow * (1f - exp( -3f * since )) / 3f : 0f, 0f ); held = t >= 0.4f && since < 0f ? t - 0.4f : 0f; stunned = since >= 0f ? max( Bell.BreakStuns - since, 0f ) : 0f; }
			else if ( k == 1 ) at = new Vector2( mix( 6.5f, 2.05f, clamp( t / ShowBreaks, 0f, 1f ) ), 0f );
		}
		else if ( show == 4 ) { if ( k == 6 ) at = new Vector2( -6.3f, -6.1f ); }
		else if ( show == 5 )
		{
			if ( k == 5 ) at = new Vector2( 0.7071f, -0.7071f ) * mix( 8.4f, 10.1f, clamp( t / ShowFalls, 0f, 1f ) );
			else if ( k == 2 ) at = new Vector2( 4.5f, -1f );
		}
		else if ( show == 6 && k == 2 ) at = new Vector2( 1f, -1f );
		return new Vector4( at.x, at.y, held, stunned );
	}

	[Rolled]
	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var bell = Scene.First<Bell>();
		bool here = party.IsValid() && party.Floor == Party.Bell && (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break);
		if ( !Active || !here || !party.Started || !bell.IsValid() || !bell.Set ) { Live = false; return; }
		float before = Now;
		Now = party.Clock;
		bool entered = !Live || bell.Round != Round;
		if ( entered )
		{
			Live = true; Round = bell.Round; Began = Now; before = Now; Handled = 0; EdgePulse = 0f; DropAt = -100f; Winner = -1; WonAt = -100f;
			for ( int k = 0; k < Party.Max; k++ )
			{
				Wind[k] = Vector4.Zero; Ring[k] = new Vector4( 0f, 0f, -100f, 0f ); Toss[k] = new Vector4( 0f, 0f, -100f, 0f ); Crack[k] = new Vector4( 0f, 0f, -100f, 0f );
				Glee[k] = new Vector4( -100f, -100f, 0f, 0f ); Fall[k] = new Vector4( 0f, 0f, -100f, 0f ); FallIs[k] = Vector4.Zero; Mark[k] = -1; Trail[k] = Vector4.Zero; Bump[k] = new Vector4( 0f, 0f, -100f, 0f );
			}
		}
		float dt = clamp( Now - before, 0f, 0.1f );
		Top = Party.Level( Party.Bell );
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Glowing = !(fx.IsValid() && fx.PartyLightsOff);
		Intact = party.Phase != Party.Break;
		var camera = Scene.First<PartyCamera>();
		float yaw = radians( camera.IsValid() ? camera.Heading : 45f );
		View = new Vector4( cos( yaw ), -sin( yaw ), -sin( yaw ), -cos( yaw ) );

		float t = Now - Began;
		int show = TestShow == Reel ? 1 + (int)floor( t / ShowLap ) % (Reel - 1) : TestShow;
		t -= ShowLap * floor( t / ShowLap );
		float lapAt = Now - t, drops = bell.Drops();
		Rim = bell.Floor; More = drops < 1e5f;
		if ( show > 0 )
		{
			bool gone = show == 4 && t >= ShowDrops;
			Rim = gone ? Bell.Radius - Bell.RingWide : Bell.Radius; More = true;
			drops = show != 4 ? 9f : gone ? Bell.DropEvery - (t - ShowDrops) : ShowDrops - t;
			DropAt = gone ? lapAt + ShowDrops : -100f;
			Winner = show == 6 && t >= ShowWins ? 2 : -1; WonAt = lapAt + ShowWins;
		}
		else
		{
			int next = bell.EventNext;
			if ( next < Handled ) Handled = 0;
			int from = max( Handled, next - Bell.Events );
			for ( int e = 0; e < Bell.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var ev = bell.Event[n % Bell.Events]; var about = bell.EventIs[n % Bell.Events];
				int what = Whole( ev.w ), seat = clamp( Whole( about.x ), 0, Party.Max - 1 ), by = Whole( about.z );
				if ( what == Bell.Rang ) Ring[seat] = new Vector4( ev.x, ev.y, ev.z, about.y );
				else if ( what == Bell.Thrown ) Toss[seat] = new Vector4( ev.x, ev.y, ev.z, about.w );
				else if ( what == Bell.Broken )
				{
					Crack[seat] = new Vector4( ev.x, ev.y, ev.z, max( Wind[seat].y, Bell.ReachLeast ) );
					if ( by >= 0 && by < Party.Max ) Glee[by] = new Vector4( ev.z, Glee[by].y, 0f, 0f );
				}
				else if ( what == Bell.Dropped ) DropAt = ev.z;
				else if ( what == Bell.Bumped )
				{
					bool broke = abs( Crack[seat].z - ev.z ) < 0.05f || (by >= 0 && by < Party.Max && abs( Crack[by].z - ev.z ) < 0.05f);
					if ( !broke ) Bump[seat] = new Vector4( ev.x, ev.y, ev.z, about.w );
				}
				else if ( what == Bell.Fell )
				{
					var way = new Vector2( party.Go[seat].x, party.Go[seat].z ); var spot = new Vector2( ev.x, ev.y );
					float fast = length( way );
					var dir = fast > 0.5f ? way / fast : spot / max( length( spot ), 0.01f );
					Fall[seat] = new Vector4( ev.x, ev.y, ev.z, by >= 0 && by < Party.Max ? by + 1 : 0 ); FallIs[seat] = new Vector4( dir.x, dir.y, about.w, 0f );
					if ( by >= 0 && by < Party.Max ) Glee[by] = new Vector4( Glee[by].x, ev.z, 0f, 0f );
				}
				else if ( what == Bell.Won ) { Winner = seat; WonAt = ev.z; }
			}
			Handled = next;
		}
		bool warning = More && drops < Bell.Warns && party.Phase == Party.Play;
		Warned = warning ? max( 1f - drops / Bell.Warns, 0.001f ) : 0f;
		EdgePulse += dt * mix( 9f, 34f, Warned );
		if ( EdgePulse > 1000f ) EdgePulse -= 160f * Tau;

		bool airy = false;
		for ( int k = 0; k < Party.Max; k++ )
		{
			bool there = k < party.Players && party.State[k] == Party.Alive && Intact, plays = party.Bot[k] == 0 || TestView == k + 1;
			var at = new Vector2( party.At[k].x, party.At[k].z );
			var hand = bell.Hand[k];
			var roll = new Vector2( party.Go[k].x, party.Go[k].z );
			float held = hand.y > 0f ? max( Now - hand.y, 0.001f ) : 0f, ready = clamp( 1f - (hand.z - Now) / Bell.RestMost, 0f, 1f ), since = Now - hand.z, stunned = party.Stunned[k];
			if ( show > 0 )
			{
				var pose = Posed( show, k, t ); var first = Posed( show, k, 0f );
				var lately = Posed( show, k, t - 0.02f );
				at = new Vector2( pose.x, pose.y ); held = pose.z; stunned = pose.w;
				roll = t > 0.05f ? (at - new Vector2( lately.x, lately.y )) / 0.02f : Vector2.Zero;
				bool clack = show == 4 && ((k == 0 && t >= 1f) || (k == 1 && t >= 2.8f));
				Bump[k] = new Vector4( k == 0 ? 2f : -3f, k == 0 ? -2f : -1f, clack ? lapAt + (k == 0 ? 1f : 2.8f) : -100f, k == 0 ? 5f : 13f );
				there = Intact && !(show == 5 && k == 5 && t >= ShowFalls) && !(show == 6 && k != 2);
				plays = plays || (show == 1 && k == 7) || (show == 2 && k == 0) || (show == 3 && k == 1);
				ready = show == 1 && k == 3 ? fract( t * 0.5f ) : show == 2 && k == 0 && t >= ShowRings ? clamp( (t - ShowRings) / Bell.RestMost, 0f, 1f ) : 1f;
				since = show == 2 && k == 0 && t >= ShowRings ? t - ShowRings - Bell.RestMost : 9f;
				bool rung = show == 2 && t >= ShowRings, hit = rung && (k == 1 || k == 2), broke = show == 3 && t >= ShowBreaks, fell = show == 5 && t >= ShowFalls;
				Ring[k] = new Vector4( 0f, 0f, rung && k == 0 ? lapAt + ShowRings : -100f, 1f );
				Toss[k] = new Vector4( first.x, first.y, hit ? lapAt + ShowRings : -100f, 12f );
				Crack[k] = new Vector4( 0f, 0f, broke && k == 0 ? lapAt + ShowBreaks : -100f, Bell.Reach( (ShowBreaks - 0.4f) / Bell.WindSeconds ) );
				Glee[k] = new Vector4( broke && k == 1 ? lapAt + ShowBreaks : -100f, fell && k == 2 ? lapAt + ShowFalls : -100f, 0f, 0f );
				Fall[k] = new Vector4( 7.14f, -7.14f, fell && k == 5 ? lapAt + ShowFalls : -100f, 3f ); FallIs[k] = new Vector4( 0.7071f, -0.7071f, 9f, 0f );
			}
			float wound = held > 0f ? clamp( held / Bell.WindSeconds, 0.001f, 1f ) : 0f;
			float heat = 0.45f * smoothstep( 0.55f, 1f, wound ) + 0.55f * clamp( (held - Bell.WindSeconds) / Bell.HoldMost, 0f, 1f );
			Wind[k] = there && wound > 0f ? new Vector4( wound, Bell.Reach( wound <= 0.12f ? 0f : wound ), heat, Wind[k].w + dt * mix( 7f, 36f, heat ) ) : Vector4.Zero;
			float fast = length( roll ), stood = length( at ), outward = dot( roll, at ) / max( stood, 0.01f );
			bool rush = outward > 2f && outward * outward / (2f * Stops) > Rim - stood - 0.2f;
			Trail[k] = there && fast > 0.1f ? new Vector4( roll.x / fast, roll.y / fast, fast, rush ? 1f : 0f ) : Vector4.Zero;
			Foot[k] = new Vector4( at.x, at.y, there ? 0f : -1f, plays ? 1f : 0f );
			Rest[k] = new Vector4( ready, there ? stunned : 0f, since, 0f );
			airy = airy || (there && stunned > 0f) || Now - Glee[k].y < CrownSeconds || Now - Fall[k].z < FallSeconds || Now - Bump[k].z < BumpSeconds;
		}
		Airy = airy;
		for ( int k = 0; k < Party.Max; k++ )
		{
			int marked = -1;
			bool peril = false;
			for ( int j = 0; j < Party.Max; j++ )
			{
				if ( j == k || Foot[j].z < -0.5f || Wind[j].x <= 0f ) continue;
				if ( length( new Vector2( Foot[j].x - Foot[k].x, Foot[j].y - Foot[k].y ) ) >= Wind[j].y ) continue;
				if ( Foot[j].w > 0.5f ) marked = j;
				if ( Foot[k].w > 0.5f ) peril = true;
			}
			Mark[k] = Foot[k].z < -0.5f ? -1 : marked;
			Rest[k] = new Vector4( Rest[k].x, Rest[k].y, Rest[k].z, peril ? 1f : 0f );
		}
	}

	/// <summary>The circle a winding seat stands in, `away` from it: the wash, the thin ring of dashes at the full's reach, and the rim at where its ring would reach now.</summary>
	Vector3 Wound( Vector3 col, Vector3 tint, Vector2 f, float away, int k, float soft )
	{
		float reach = Wind[k].y, heat = Wind[k].z, beat = 0.5f + 0.5f * sin( Wind[k].w ), glow = 0.55f * beat * smoothstep( 0.3f, 0.9f, heat );
		float thick = max( 0.14f + 0.1f * heat * beat, 1.5f * soft );
		col = mix( col, mix( tint * 1.3f, White, 0.15f * glow ), (0.14f + 0.14f * smoothstep( reach - 1.2f, reach, away ) + 0.08f * heat * beat) * Disk( away, reach, soft ) );
		if ( away > reach )
		{
			float most = max( 0.04f, 0.7f * soft ), dash = step( 0.35f, fract( atan( f.x, f.y ) / Tau * 36f + Now * 0.25f ) );
			col = mix( col, Ink, 0.55f * Line( away - Bell.ReachMost, most + 0.05f, soft ) );
			col = mix( col, mix( tint * 1.3f, Cream, 0.4f ), dash * Line( away - Bell.ReachMost, most, soft ) );
		}
		col = mix( col, Ink, 0.9f * Line( away - reach, thick + 0.08f, soft ) );
		return mix( col, mix( tint * 1.5f, White, glow ), Line( away - reach, thick, soft ) );
	}

	/// <summary>A ring let go, `g` from where it went off and `age` seconds after: the shock ring racing out to its reach, the planks' flash behind it and its sparks.</summary>
	Vector3 Rung( Vector3 col, Vector3 tint, Vector2 g, float age, float strong, float soft )
	{
		float gap = length( g ), reach = Bell.Reach( strong ), front = reach * Ease( age / RangOut ), fade = 1f - smoothstep( RangOut, RangSeconds, age );
		if ( gap > reach + 0.6f ) return col;
		float thick = max( 0.13f + 0.2f * strong, 1.4f * soft ) * (0.5f + 0.5f * fade), behind = Disk( gap, front, soft );
		var paint = mix( tint * 1.6f, White, 0.35f + 0.6f * strong );
		col = mix( col, paint, 0.7f * max( 1f - age / 0.32f, 0f ) * behind * (0.3f + 0.7f * smoothstep( front - 1.6f, front, gap )) );
		if ( Sparkle ) col = mix( col, White, 0.85f * fade * behind * smoothstep( front - 1.1f, front - 0.2f, gap ) * step( 0.78f, fract( atan( g.x, g.y ) / Tau * 30f + strong * 3f ) ) );
		col = mix( col, Ink, 0.85f * fade * Line( gap - front, thick + 0.19f, soft ) );
		col = mix( col, tint * 1.6f, fade * Line( gap - front, thick + 0.11f, soft ) );
		col = mix( col, White, fade * Line( gap - front, thick * (0.25f + 0.55f * strong), soft ) );
		return mix( col, tint * 1.6f, 0.8f * fade * strong * Line( gap - front * 0.72f, max( thick * 0.4f, 0.8f * soft ), soft ) );
	}

	/// <summary>The streak a thrown seat trails from where it was thrown to where it is.</summary>
	Vector3 Streaked( Vector3 col, Vector3 tint, Vector2 rel, Vector2 ab, float age, float soft )
	{
		float span = length( ab );
		if ( span < 0.3f ) return col;
		var dir = ab / span;
		float along = dot( rel, dir ), across = dot( rel, new Vector2( dir.y, -dir.x ) ), s = clamp( along / span, 0f, 1f );
		if ( along < 0f || along > span - FootAt * 0.5f || abs( across ) > 0.6f ) return col;
		float fade = (1f - smoothstep( TossSeconds * 0.5f, TossSeconds, age )) * smoothstep( 0f, 0.35f, s ), core = max( 0.035f + 0.075f * s, 0.8f * soft );
		col = mix( col, Ink, 0.8f * fade * Line( across, core + 0.07f, soft ) );
		col = mix( col, mix( tint * 1.6f, White, 0.6f * smoothstep( 0.6f, 1f, s ) ), fade * Line( across, core, soft ) );
		return mix( col, White, 0.85f * fade * step( 0.3f, s ) * Line( abs( across ) - 0.34f, max( 0.035f, 0.6f * soft ), soft ) );
	}

	/// <summary>The streak a fast ball leaves on the planks behind it, longer the faster it rolls.</summary>
	Vector3 Sped( Vector3 col, Vector3 tint, Vector2 f, int k, float soft )
	{
		var dir = new Vector2( Trail[k].x, Trail[k].y );
		float fast = Trail[k].z, along = -dot( f, dir ) - FootAt - 0.14f, across = dot( f, new Vector2( dir.y, -dir.x ) ), reach = clamp( 1.2f + 0.6f * (fast - Fast), 1.2f, 6f );
		if ( along < 0f || along > reach || abs( across ) > 1f ) return col;
		float s = along / reach, fade = smoothstep( Fast - 0.5f, Fast + 0.8f, fast ) * (1f - s), core = max( 0.27f * (1f - s) + 0.03f, 0.8f * soft );
		col = mix( col, Ink, 0.75f * fade * Line( across, core + 0.07f, soft ) );
		col = mix( col, tint * 1.5f, fade * Line( across, core, soft ) );
		return mix( col, mix( tint * 1.5f, White, 0.5f ), 0.9f * fade * step( s, 0.65f ) * Line( abs( across ) - 0.6f, max( 0.06f * (1f - s) + 0.02f, 0.6f * soft ), soft ) );
	}

	/// <summary>Where two balls met hard, `gap` from the spot: a flash on the planks and a ring that runs out, wider the harder they met.</summary>
	Vector3 Clacked( Vector3 col, float gap, float age, float hit, float soft )
	{
		if ( gap > 3.4f ) return col;
		float much = clamp( hit / 12f, 0.3f, 1f ), gone = 1f - age / BumpSeconds, at = 0.3f + (0.9f + 1.5f * much) * Ease( age / 0.3f ), wide = max( 0.05f + 0.05f * much, soft );
		col = mix( col, White, 0.6f * much * exp( -age * 14f ) * Disk( gap, 1.2f, 0.4f ) );
		col = mix( col, Ink, 0.6f * gone * Line( gap - at, wide + 0.06f, soft ) );
		return mix( col, White, gone * Line( gap - at, wide, soft ) );
	}

	/// <summary>A ring that was broken, `g` from where its seat stood: the white flash over its whole circle, the X that cracks open at the feet, and the shards of its rim flying out.</summary>
	Vector3 Cracked( Vector3 col, Vector3 tint, Vector2 g, float age, float reach, int k, float soft )
	{
		float gap = length( g );
		if ( gap > reach + 2.2f ) return col;
		var q = new Vector2( dot( g, new Vector2( View.x, View.y ) ), dot( g, new Vector2( View.z, View.w ) ) );
		col = mix( col, White, 0.9f * exp( -age * 7f ) * Disk( gap, reach, soft ) );
		float fade = 1f - smoothstep( CrackSeconds - 0.3f, CrackSeconds, age ), inside = Disk( gap, 0.8f + 1.6f * Ease( age / 0.12f ), soft );
		float bar = min( abs( q.x - q.y ), abs( q.x + q.y ) ) * 0.7071f;
		col = mix( col, Ink, 0.9f * fade * inside * Line( bar, 0.23f, soft ) );
		col = mix( col, mix( White, Warn, smoothstep( 0.1f, 0.4f, age ) ), fade * inside * Line( bar, max( 0.14f, soft ), soft ) );
		if ( !Sparkle ) return col;
		float turn = atan( g.x, g.y ) / Tau * Shards, flown = Ease( age / 0.5f ), luck = Random.Float( Random.Hash( (uint)((int)floor( turn ) + 64), (uint)(k + 7) ) );
		float piece = step( 0.12f + 0.5f * luck * flown, fract( turn ) ) * Line( gap - reach - (0.2f + 1.7f * luck) * flown, max( 0.12f * (1f - 0.5f * age / CrackSeconds), soft ), soft ) * (1f - age / CrackSeconds);
		return mix( col, mix( White, tint * 1.5f, smoothstep( 0f, 0.2f, age ) ), piece );
	}

	/// <summary>Where a seat went over the edge: the burst on the planks there, and the line of gold dashes back to the seat that put it over.</summary>
	Vector3 Fallen( Vector3 col, Vector2 xz, int k, float age, float soft )
	{
		var over = new Vector2( Fall[k].x, Fall[k].y );
		float stood = length( over ), fade = 1f - age / FallSeconds, hard = step( 0.5f, fract( Now * 7f ) );
		var brim = over / max( stood, 0.01f ) * min( stood, Rim - 0.05f );
		var g = xz - brim;
		float gap = length( g );
		if ( gap < 2.2f )
		{
			float rays = smoothstep( 0.55f, 0.9f, abs( sin( 4f * atan( g.x, g.y ) ) ) ) * step( 0.3f, gap ) * Disk( gap, 0.4f + 1.3f * Ease( age / 0.3f ), soft ) * fade;
			col = mix( col, Warn, 0.5f * fade * (1f - smoothstep( 0.5f, 1.5f, gap )) );
			col = mix( col, mix( Warn, White, hard ), rays );
			col = mix( col, White, fade * Line( gap - 0.3f - 1.5f * Ease( age / 0.35f ), max( 0.07f, soft ), soft ) );
		}
		int by = Whole( Fall[k].w ) - 1;
		if ( by < 0 || Foot[by].z < -0.5f ) return col;
		var to = new Vector2( Foot[by].x, Foot[by].y ) - brim;
		float span = max( length( to ), 0.01f ), on = clamp( dot( g, to ) / span, 0f, max( span * Ease( age / 0.25f ) - FootAt, 0f ) ), off = length( g - to / span * on );
		if ( off > 0.3f ) return col;
		float shown = 1f - smoothstep( FallSeconds - 0.3f, FallSeconds, age ), dash = step( 0.35f, fract( on / 0.6f - Now * 5f ) );
		col = mix( col, Ink, 0.75f * shown * Line( off, 0.14f, soft ) );
		return mix( col, mix( Gold * 1.4f, White, 0.5f * hard ), shown * dash * Line( off, max( 0.075f, soft ), soft ) );
	}

	/// <summary>The floor's edge, `far` from its middle: the ring that drops next reddening through its warning, the bright line along the edge, and the shock in from a new edge.</summary>
	Vector3 Edged( Vector3 col, float far, float soft )
	{
		float back = Rim - far, fresh = Now - DropAt, shock = fresh >= 0f && fresh < DropSeconds ? 1f - fresh / DropSeconds : 0f;
		if ( back > Bell.RingWide + 0.3f && shock <= 0f ) return col;
		float flash = 0.5f + 0.5f * sin( EdgePulse ), band = Disk( back, Bell.RingWide, soft );
		var line = mix( Amber, White, 0.6f );
		if ( Warned > 0f )
		{
			col = mix( col, mix( Warn, White, 0.2f * flash * Warned ), (0.45f + 0.25f * Warned + 0.25f * flash) * band );
			col = mix( col, Ink, 0.7f * Line( back - Bell.RingWide, max( 0.12f, 1.4f * soft ), soft ) );
			col = mix( col, mix( Warn, White, flash ), Line( back - Bell.RingWide, max( 0.06f, 0.9f * soft ), soft ) );
			line = mix( Warn, White, flash );
		}
		else if ( More ) col = mix( col, Amber * 0.8f, 0.55f * Line( back - Bell.RingWide, max( 0.035f, 0.6f * soft ), soft ) );
		if ( shock > 0f )
		{
			col = mix( col, White, 0.55f * shock * (1f - smoothstep( 0f, 1.8f, back )) );
			col = mix( col, White, shock * Line( back - 2.6f * Ease( fresh / 0.5f ), max( 0.08f, soft ), soft ) );
		}
		float wide = max( 0.09f, 1.2f * soft ) + 0.12f * shock;
		col = mix( col, Ink, 0.8f * Line( back - wide - 0.03f, wide + 0.06f, soft ) );
		return mix( col, mix( line, White, shock ), Line( back - wide - 0.03f, wide, soft ) );
	}

	/// <summary>Everything the planks wear where a ray meets them, `far` from the floor's middle.</summary>
	Vector3 Floored( Vector3 col, Vector2 xz, float far, float soft )
	{
		var party = Scene.First<Party>();
		var side = new Vector2( View.x, View.y ); var ahead = new Vector2( View.z, View.w );
		float hard = step( 0.5f, fract( Now * 7f ) );
		col = Edged( col, far, soft );
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			var tint = Seat( party, k );
			var foot = new Vector2( Foot[k].x, Foot[k].y ); var f = xz - foot;
			float away = length( f ), rang = Now - Ring[k].z, tossed = Now - Toss[k].z, cracked = Now - Crack[k].z, fell = Now - Fall[k].z, bumped = Now - Bump[k].z;
			bool there = Foot[k].z > -0.5f;
			if ( there && Wind[k].x > 0f && away < Bell.ReachMost + 0.4f ) col = Wound( col, tint, f, away, k, soft );
			if ( rang >= 0f && rang < RangSeconds ) col = Rung( col, tint, xz - new Vector2( Ring[k].x, Ring[k].y ), rang, Ring[k].w, soft );
			if ( cracked >= 0f && cracked < CrackSeconds ) col = Cracked( col, tint, xz - new Vector2( Crack[k].x, Crack[k].y ), cracked, Crack[k].w, k, soft );
			if ( fell >= 0f && fell < FallSeconds ) col = Fallen( col, xz, k, fell, soft );
			if ( bumped >= 0f && bumped < BumpSeconds ) col = Clacked( col, length( xz - new Vector2( Bump[k].x, Bump[k].y ) ), bumped, Bump[k].w, soft );
			if ( !there ) continue;
			if ( tossed >= 0f && tossed < TossSeconds ) col = Streaked( col, tint, xz - new Vector2( Toss[k].x, Toss[k].y ), foot - new Vector2( Toss[k].x, Toss[k].y ), tossed, soft );
			else if ( Trail[k].z > Fast - 0.5f && away < 8.5f ) col = Sped( col, tint, f, k, soft );
			if ( Mark[k] >= 0 )
			{
				var to = new Vector2( Foot[Mark[k]].x, Foot[Mark[k]].y ) - foot;
				float span = max( length( to ), 0.01f ), on = clamp( dot( f, to ) / span, FootAt + 0.2f, max( span - FootAt - 0.2f, FootAt + 0.2f ) ), off = length( f - to / span * on ), thin = max( 0.04f, 0.7f * soft );
				col = mix( col, Ink, 0.7f * Line( off, thin + 0.05f, soft ) );
				col = mix( col, mix( Seat( party, Mark[k] ) * 1.5f, White, 0.55f ), Line( off, thin, soft ) );
			}
			if ( away > 3.4f ) continue;
			float glad = Now - Glee[k].x, crowned = Now - Glee[k].y;
			if ( glad >= 0f && glad < GladSeconds )
			{
				float gone = 1f - glad / GladSeconds, rays = smoothstep( 0.5f, 0.9f, abs( sin( 4f * atan( f.x, f.y ) ) ) ) * step( FootAt + 0.15f, away ) * Disk( away, FootAt + 0.4f + 1.2f * Ease( glad / 0.2f ), soft );
				col = mix( col, White, 0.8f * exp( -glad * 12f ) * Disk( away, FootAt + 0.6f, 0.3f ) );
				col = mix( col, mix( Gold * 1.6f, White, 0.6f * exp( -glad * 14f ) ), min( 1.6f * gone, 1f ) * rays );
				col = mix( col, White, gone * Line( away - FootAt - 0.2f - 1.2f * Ease( glad / 0.3f ), max( 0.07f, soft ), soft ) );
			}
			if ( crowned >= 0f && crowned < CrownSeconds )
			{
				float gone = 1f - smoothstep( CrownSeconds - 0.4f, CrownSeconds, crowned ), at = FootAt + 0.3f + 0.25f * Ease( crowned / 0.25f );
				col = mix( col, Ink, 0.8f * gone * Line( away - at, 0.16f, soft ) );
				col = mix( col, mix( Gold * 1.5f, White, 0.5f + 0.5f * sin( Now * 16f ) ), gone * Line( away - at, max( 0.1f, soft ), soft ) );
			}
			if ( away > FootAt + 0.6f || away < FootAt - 0.35f ) continue;
			float stood = length( foot );
			bool rush = Trail[k].w > 0.5f;
			var toward = rush ? new Vector2( Trail[k].x, Trail[k].y ) : foot / max( stood, 0.01f );
			float brink = (rush ? 0.45f + 0.55f * step( 0.5f, fract( Now * 9f ) ) : 1f - smoothstep( EdgeNear * 0.75f, EdgeNear * 1.1f, Rim - stood )) * smoothstep( 0.25f, 0.6f, dot( f, toward ) / max( away, 0.01f ) );
			if ( brink > 0f )
			{
				col = mix( col, Ink, 0.85f * brink * Line( away - FootAt - 0.24f, rush ? 0.2f : 0.15f, soft ) );
				col = mix( col, mix( Warn, White, rush ? 0.12f : 0.5f * hard ), brink * Line( away - FootAt - 0.24f, max( rush ? 0.14f : 0.095f, soft ), soft ) );
			}
			if ( k == Winner )
			{
				col = mix( col, Ink, 0.8f * Line( away - FootAt, 0.15f, soft ) );
				col = mix( col, mix( Gold * 1.4f, White, 0.5f + 0.5f * sin( Now * 8f ) ), Line( away - FootAt, 0.095f, soft ) );
				continue;
			}
			if ( Rest[k].y > 0f ) continue;
			float turn = atan( dot( f, side ), dot( f, ahead ) ) / Tau, wide = max( 0.075f, soft );
			if ( Rest[k].w > 0.5f )
			{
				float at = FootAt + 0.06f * hard;
				col = mix( col, Ink, 0.85f * Line( away - at, wide + 0.1f, soft ) );
				col = mix( col, mix( Warn, White, 0.4f * hard ), step( 0.25f, fract( turn * 6f + Now * 2.5f ) ) * Line( away - at, wide + 0.04f, soft ) );
				continue;
			}
			float charge = Rest[k].x, since = Rest[k].z, flash = charge >= 1f && since >= 0f && since < 0.35f ? 1f - since / 0.35f : 0f;
			bool lit = fract( turn ) < charge;
			col = mix( col, Ink, 0.75f * Line( away - FootAt, wide + 0.055f, soft ) );
			col = mix( col, lit ? mix( tint * (charge >= 1f ? 1.4f : 0.9f), White, max( flash, Wind[k].x > 0f ? 0.5f : 0f ) ) : tint * 0.05f, (lit ? 1f : 0.8f) * Line( away - FootAt, wide, soft ) );
			if ( flash > 0f ) col = mix( col, White, 0.9f * flash * Line( away - FootAt - 0.45f * Ease( since / 0.35f ), 0.06f, soft ) );
		}
		return col;
	}

	/// <summary>What stands in the air: stars round the head of a seat that is stunned, a crown over one who has just put a seat over the edge, and the streak of a seat that went over, outward and down.</summary>
	Vector3 Aloft( Vector3 col, Vector3 eye, Vector3 rd, float depth )
	{
		for ( int k = 0; k < Loop.Rolled( Party.Max ); k++ )
		{
			float fell = Now - Fall[k].z, crowned = Now - Glee[k].y;
			if ( fell >= 0f && fell < FallSeconds )
			{
				var over = new Vector2( Fall[k].x, Fall[k].y );
				var brim = over / max( length( over ), 0.01f ) * min( length( over ), Rim );
				var from = new Vector3( brim.x, Top + 0.8f, brim.y );
				float flown = clamp( 0.3f * FallIs[k].z, 1.6f, 4.5f ) * Ease( fell / 0.3f );
				if ( Passes( eye, rd, from, 6f ) )
				{
					var beam = Near( eye, rd, from, from + new Vector3( FallIs[k].x, -0.45f - 0.6f * fell, FallIs[k].y ) * flown );
					float wide = 0.07f + 0.2f * beam.z;
					if ( beam.x < wide && beam.y < depth ) col = mix( col, mix( Warn, White, beam.z ), (1f - fell / FallSeconds) * (1f - smoothstep( wide * 0.45f, wide, beam.x )) * smoothstep( 0f, 0.15f, beam.z ) );
				}
			}
			float bumped = Now - Bump[k].z;
			if ( Sparkle && bumped >= 0f && bumped < BumpSeconds )
			{
				var hit = new Vector3( Bump[k].x, Top + Bell.Ball, Bump[k].y );
				float much = clamp( Bump[k].w / 12f, 0.3f, 1f ), fading = 1f - bumped / BumpSeconds;
				if ( Passes( eye, rd, hit, 3f ) && dot( hit - eye, rd ) < depth + 1.5f )
				{
					var q = Facing( eye, rd, hit ) / (0.7f + 1.3f * much);
					float rad = length( q ), spoke = abs( fract( atan( q.x, q.y ) / Tau * 8f ) - 0.5f ) * rad * 0.785f, front = 0.3f + 0.7f * Ease( bumped / 0.25f );
					col = mix( col, mix( White, Gold * 1.4f, bumped / BumpSeconds ), clamp( 1.4f * Spiked( q / (0.45f + 0.3f * fading) ), 0f, 1f ) * fading );
					col = mix( col, Gold * 1.5f, fading * (1f - smoothstep( 0.025f, 0.05f, spoke )) * step( front * 0.55f, rad ) * step( rad, front ) );
				}
			}
			if ( Foot[k].z < -0.5f ) continue;
			var feet = new Vector3( Foot[k].x, Top, Foot[k].y );
			var head = feet + Up * (Bell.Ball * 2f + 0.7f);
			if ( Rest[k].y > 0f && Passes( eye, rd, head, 2.3f ) && dot( head - eye, rd ) < depth + 1.5f )
				for ( int j = 0; j < 5; j++ )
				{
					float turn = Tau * j / 5f + Now * 5f;
					var q = Facing( eye, rd, head + new Vector3( cos( turn ) * 1.2f, 0.12f * sin( turn * 2f ), sin( turn ) * 1.2f ) ) / (0.55f + 0.12f * sin( turn ));
					col = mix( col, j % 2 == 0 ? Gold * 1.25f : White, clamp( 2f * Star( q ), 0f, 1f ) * smoothstep( 0f, 0.3f, Rest[k].y ) );
				}
			var over0 = feet + Up * (3.4f + 0.5f * Ease( crowned / 0.2f ));
			if ( crowned < 0f || crowned >= CrownSeconds || !Passes( eye, rd, over0, 1.6f ) || dot( over0 - eye, rd ) > depth + 1.5f ) continue;
			float grown = 0.75f * (0.4f + 0.6f * Ease( crowned / 0.12f )) * (1f + 0.2f * sin( 3.1415927f * clamp( crowned / 0.25f, 0f, 1f ) )), gone = 1f - smoothstep( CrownSeconds - 0.35f, CrownSeconds, crowned );
			float crown = Crown( Facing( eye, rd, over0 ) / grown );
			col = mix( col, Ink, 0.9f * gone * smoothstep( -0.16f, -0.1f, crown ) );
			col = mix( col, mix( Gold * 1.5f, White, 0.5f * exp( -crowned * 6f ) ), gone * smoothstep( -0.03f, 0.02f, crown ) );
			col = mix( col, White, 0.7f * gone * smoothstep( 0.14f, 0.2f, crown ) );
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
		var p = eye + rd * depth;
		float high = p.y - Top, far = length( new Vector2( p.x, p.z ) );
		if ( Intact && depth < 1e5f && high > -Below && high < Above && far < Rim + 0.03f )
			col = Floored( col, new Vector2( p.x, p.z ), far, max( 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y * depth, 0.012f ) );
		if ( Intact && Airy ) col = Aloft( col, eye, rd, depth );
		if ( Winner >= 0 && (Sparkle || Glowing) ) col = Crowned( col, eye, rd, depth );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
