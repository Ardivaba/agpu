using static Sandbox.Gpu.Glsl;

/// <summary>
/// Lights Out's light. While the match is on the server floor this pass takes the storey's own light away, bank by
/// bank as the power cuts, and puts back only what the game gives: the lamp each seat carries (a torch cone and a
/// weak spill, red and beating for the one who is it, and always enough on its own carrier to tell who holds it).
/// It feeds the emergency lights' circuit in a surge and the mains' when the round ends (SyntyLights.Feed). Every
/// carried lamp is shadowed analytically: the racks are Dark.Rack's grid of boxes, walked cell by cell from the lit
/// point to the lamp, and each body is an upright capsule. The same walk cuts the lamps' beams in the air. Round it:
/// the blinking of the racks' status lights, the dust a runner kicks up into its own beam, the red afterglow it
/// leaves on the floor, a tag's arc, ring, flash and sparks, and the tripped breaker that spits now and then.
/// </summary>
[Title( "Dark effects" ), Category( "Party" ), Icon( "flashlight_on" ), Order( 91 )]
public sealed class DarkFx : GpuComponent
{
	public const int Lamps = Party.Max, Lights = Lamps + 2, Banks = 5;
	public const int TrailLen = 12, PerSeat = TrailLen * 2, Motes = Lamps * PerSeat, Embers = 40, Sparks = 18, BeamSteps = 12;
	const float Pi = 3.14159265f, Tau = 6.2831853f;
	const float TrailEvery = 0.09f, MoteLife = 1.25f, EmberEvery = 0.075f, EmberLife = 2.8f, TagSeconds = 0.75f, ArcSeconds = 0.34f;
	const float BodyWide = 0.3f, BodyTall = 2.15f, SpillReach = 3.6f;
	static readonly Vector3 Warm = new Vector3( 1f, 0.8f, 0.55f ), ItRed = new Vector3( 1f, 0.05f, 0.03f ), White = new Vector3( 1f, 0.97f, 0.92f );
	static readonly Vector3 Emergency = new Vector3( 1f, 0.3f, 0.07f ), Up = new Vector3( 0f, 1f, 0f );

	[Property] public bool Active { get; set; } = true;
	/// <summary>How much of the storey's own light (ambient, sky, moon) is left in the dark.</summary>
	[Property, Range( 0f, 1f )] public float Ambient { get; set; } = 0.09f;
	/// <summary>How much of the city beyond the open sides is left.</summary>
	[Property, Range( 0f, 1f )] public float City { get; set; } = 0.32f;
	/// <summary>Where a seat carries its lamp while Revelers shows no torch: metres over its feet and ahead of it.</summary>
	[Property] public float LampHeight { get; set; } = 1.35f;
	[Property] public float LampAhead { get; set; } = 0.4f;
	[Property, Range( 0f, 30f )] public float LampPower { get; set; } = 7f;
	[Property, Range( 2f, 20f )] public float LampReach { get; set; } = 9.5f;
	/// <summary>The part of a lamp's light that goes every way, to its carrier and the floor at its feet.</summary>
	[Property, Range( 0f, 1f )] public float Spill { get; set; } = 0.16f;
	/// <summary>How far a seat's own colour tints its lamp.</summary>
	[Property, Range( 0f, 1f )] public float SeatTint { get; set; } = 0.24f;
	/// <summary>Radius of a lamp's glass (metres): the width of its shadows' soft edge.</summary>
	[Property, Range( 0f, 0.3f )] public float Soft { get; set; } = 0.04f;
	/// <summary>The dust in the air: how much of a lamp's light it throws at the eye.</summary>
	[Property, Range( 0f, 0.5f )] public float BeamHaze { get; set; } = 0.13f;
	/// <summary>A rack as the lights see it: half its length along the row, half its depth, its height (metres).</summary>
	[Property] public float RackWide { get; set; } = 1f;
	[Property] public float RackDeep { get; set; } = 0.95f;
	[Property] public float RackTall { get; set; } = 2f;
	/// <summary>The power the surge gives the emergency lights' circuit, and the mains' when they are up (SyntyLights.Feed).</summary>
	[Property, Range( 0f, 4f )] public float SurgePower { get; set; } = 0.8f;
	[Property, Range( 0f, 4f )] public float MainsPower { get; set; } = 1f;
	/// <summary>The tripped breaker's open front (tools/scene-dark.mjs TRIPPED, a hand out of the cabinet): it arcs now and then in the dark.</summary>
	[Property] public Vector3 Breaker { get; set; } = new Vector3( -20.5f, 1.35f, -5.5f );
	/// <summary>For pictures: the breaker arcs all the time.</summary>
	[Property] public bool TestArc { get; set; }
	/// <summary>For pictures: eight lamps stand in the aisles and look about, with no bodies and no rules.</summary>
	[Property] public bool TestLamps { get; set; }
	/// <summary>With TestLamps: the lamp that is it (-1: none), and the lamps that are embers, one bit each.</summary>
	[Property] public int TestIt { get; set; } = -1;
	[Property] public int TestEmber { get; set; }
	/// <summary>With TestLamps: a tag passes it on to the next lamp every this many seconds (0: never).</summary>
	[Property] public float TestTag { get; set; }

	[Local] public bool Live;
	[Local] public float Now;
	[Local] public float Ground;
	[Local] public float Darkness;
	[Local] public float Surge;
	[Local] public float Lift;
	[Local] public float Fill;
	[Local] public bool Sparkle;
	[Local] public bool Beamy;
	[Local] public bool Shadowed;
	[Local] public int Human;
	[Local] public float Beat;
	[Local] public float SeenTag;
	[Local] public int TagSerial;
	[Local] public float TagAt;
	[Local] public float BoomAt;    // when whoever was it went up at the round's end (the tag's flash, far larger)
	[Local] public float SeenBoom;
	[Local] public int TagFrom;
	[Local] public int TagTo;
	[Local] public Vector3 TagSpot;
	[Local] public Vector3 ArcFrom;
	[Local] public Vector3 ArcTo;
	[Local] public int Staged;
	[Local] public float StagedAt;
	[Local] public int TrailNext;
	[Local] public float TrailAt;
	[Local] public int EmberNext;
	[Local] public float EmberAt;
	[Local] public Vector4 EmberBox;   // x, z, radius, 1 while any glows
	[Local] public int MoteCount;
	[Local] public float Short;        // seconds into the breaker's arc (-1: quiet)
	[Local] public int Shorts;
	[Buffer( Lights )] public Vector4[] LAt;       // where a light is; w its reach (0: out)
	[Buffer( Lights )] public Vector4[] LAxis;     // a cone's axis; w the cosine of its outer half angle (-3: every way)
	[Buffer( Lights )] public Vector4[] LTint;     // colour times power; w the share that spills every way
	[Buffer( Lamps )] public Vector4[] Shine;      // a lamp's glass as seen: colour, brightness
	[Buffer( Lamps )] public Vector4[] Stood;      // a body: its feet; w 1 while it casts a shadow
	[Buffer( Lamps )] public float[] Red;          // 0..1: how far a lamp has turned to it's red
	[Buffer( Banks )] public float[] Bank;         // how far each bank of strip lights is up, from the back corner to the camera's
	[Buffer( Lamps * TrailLen )] public Vector4[] Trail;   // where a seat ran: x, z, Clock, how much dust it raised
	[Buffer( Lamps )] public Vector4[] MoteBox;    // the sphere a seat's dust is in; w its radius (0: none)
	[Buffer( Motes )] public Vector4[] Mote;       // a mote: where; w its size (0: none)
	[Buffer( Motes )] public Vector4[] MoteLit;    // the light it catches
	[Buffer( Embers )] public Vector4[] Ember;     // where it trod: x, z, Clock, 1

	protected override bool ShouldDraw() => Live;

	static float Rnd( uint a, uint b ) => Random.Float( Random.Hash( a, b ) );
	static float Most( Vector3 v ) => max( v.x, max( v.y, v.z ) );
	static float Wig( float x, float seed )
	{
		float i = floor( x ), f = x - i;
		f = f * f * (3f - 2f * f);
		return mix( Rnd( (uint)(i + 64f), (uint)seed ), Rnd( (uint)(i + 65f), (uint)seed ), f ) - 0.5f;
	}
	bool Within( Vector3 p ) => p.y > Ground - 0.7f && p.y < Ground + Party.Storey - 1f && p.x > -23.3f && p.x < Party.Half + 0.4f && p.z > -23.3f && p.z < Party.Half + 0.4f;

	/// <summary>A strip light as the power cuts: steady, a stutter, an afterglow, out.</summary>
	static float Dying( float t, int i )
	{
		if ( t < 0f ) return 1f;
		if ( t < 0.5f ) return (Rnd( (uint)(t * 24f), (uint)(i + 3) ) > t * 1.7f ? 1f : 0.1f) * (1f - 0.5f * t);
		return 0.1f * exp( -(t - 0.5f) * 8f );
	}
	/// <summary>A strip light as the power returns: a spit, a hard overshoot, steady.</summary>
	static float Returning( float t )
	{
		if ( t < 0f ) return 0f;
		if ( t < 0.07f ) return 0.35f;
		return 1f + 0.9f * exp( -(t - 0.07f) * 9f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var dark = Scene.First<Dark>();
		bool on = Active && party.IsValid() && party.Started && party.Floor == Party.Dark
			&& (party.Phase == Party.Intro || party.Phase == Party.Play || party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !on ) { Live = false; MoteCount = 0; return; }
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock, since = party.Since;
		bool ruled = dark.IsValid() && dark.Set;
		bool entered = !Live;
		if ( entered )
		{
			TagAt = -100f; TagFrom = -1; TagTo = -1; SeenTag = ruled ? dark.TaggedAt : 0f; Beat = 0f; TrailNext = 0; TrailAt = now; EmberNext = 0; EmberAt = now; EmberBox = Vector4.Zero;
			Staged = TestIt; StagedAt = now;
			for ( int i = 0; i < Lamps * TrailLen; i++ ) Trail[i] = Vector4.Zero;
			for ( int i = 0; i < Embers; i++ ) Ember[i] = Vector4.Zero;
			for ( int k = 0; k < Lamps; k++ ) { Red[k] = 0f; MoteBox[k] = Vector4.Zero; }
		}
		Live = true; Now = now; Ground = party.Ground;
		var fx = Scene.First<SyntyEffects>();
		Sparkle = !(fx.IsValid() && fx.ParticlesOff); Beamy = !(fx.IsValid() && fx.VolumetricsOff) && BeamHaze > 0f;
		Shadowed = !(fx.IsValid() && (fx.LampShadowsOff || fx.LampsOff));
		bool lampless = fx.IsValid() && fx.LampsOff, plain = lampless || (fx.IsValid() && fx.PartyLightsOff);
		int phase = party.Phase;

		float envelope = 0f, warned = 0f, begun = 9f;
		if ( ruled && phase == Party.Play )
		{
			if ( dark.SurgeUntil > now ) { envelope = 1f; begun = dark.SurgeAt > 0f ? now - dark.SurgeAt : 9f; }
			else if ( dark.SurgeAt > 0f && now - dark.SurgeUntil < 0.9f ) envelope = exp( -(now - dark.SurgeUntil) * 6f );
			if ( envelope < 1f && now >= dark.SurgeWarn && now < dark.SurgeNext ) warned = clamp( (now - dark.SurgeWarn) / Dark.SurgeWarns, 0f, 1f ) + 0.01f;
		}
		float feed = envelope;
		if ( !plain )
		{
			if ( envelope >= 1f ) feed = begun < 0.05f ? 1.4f : begun < 0.11f ? 0.2f : begun < 0.18f ? 1.25f : begun < 0.23f ? 0.45f : 0.94f + 0.06f * sin( now * 70f );
			else if ( envelope > 0f ) feed = envelope * (Rnd( (uint)(now * 26f), 31u ) > 0.35f ? 1f : 0.3f);
			if ( warned > 0f && Rnd( (uint)(now * 28f), 11u ) < 0.12f + 0.4f * warned ) feed = max( feed, 0.25f + 0.35f * warned );
		}
		float power = 0f;
		for ( int b = 0; b < Banks; b++ )
		{
			float order = b / (Banks - 1f), strip = 0f;
			if ( phase == Party.Intro ) strip = Dying( since - 0.2f - 0.85f * (1f - order), b );
			else if ( phase == Party.Break || phase == Party.Fall ) strip = Returning( (phase == Party.Break ? since : Party.BreakSeconds + since) - 0.08f - 0.5f * order );
			Bank[b] = min( strip, 1f ); power += strip / Banks;
		}
		Darkness = 1f - clamp( power, 0f, 1f );
		Surge = min( feed, 1f );
		Lift = lampless ? envelope : 0f; Fill = lampless ? 1f - Darkness : 0f;
		var lights = Scene.First<SyntyLights>();
		if ( lights.IsValid() ) lights.Feed( feed * SurgePower, power * MainsPower );

		int it = ruled ? dark.It : -1;
		if ( TestLamps )
		{
			if ( TestTag > 0f && now - StagedAt >= TestTag )
			{
				int next = (max( Staged, 0 ) + 1) % Lamps;
				TagFrom = Staged; TagTo = next; TagAt = now; TagSerial++; Staged = next; StagedAt = now;
			}
			it = Staged;
		}
		if ( ruled && dark.Blew.z != SeenBoom )
		{
			SeenBoom = dark.Blew.z;
			if ( dark.Blew.z > 0f && !entered ) { TagFrom = -1; TagTo = (int)dark.Blew.w; TagAt = now; BoomAt = now; TagSerial++; TagSpot = new Vector3( dark.Blew.x, Ground, dark.Blew.y ); }
		}
		else if ( ruled && dark.TaggedAt != SeenTag )
		{
			SeenTag = dark.TaggedAt;
			if ( dark.It >= 0 && !entered && phase == Party.Play ) { TagFrom = dark.Was; TagTo = dark.It; TagAt = now; TagSerial++; }
		}

		float worn = it >= 0 && ruled && !TestLamps ? clamp( (now - dark.Lamp[it].y) / 20f, 0f, 1f ) + 0.5f * dark.Hot : 0.3f;
		Beat += (1.1f + 1.5f * min( worn, 1.3f )) * dt;
		float throb = fract( Beat ), pulse = exp( -throb * 9f ) + (throb > 0.3f ? 0.65f * exp( -(throb - 0.3f) * 11f ) : 0f);
		float lampsUp = phase == Party.Intro ? Darkness * Darkness : 1f, washed = 1f - 0.45f * Surge - 0.5f * (1f - Darkness);

		Human = -1;
		var bodies = Scene.First<Revelers>();
		bool sample = now - TrailAt >= TrailEvery, tread = now - EmberAt >= EmberEvery;
		for ( int k = 0; k < Lamps; k++ )
		{
			bool alive = party.State[k] == Party.Alive && phase != Party.Fall;
			var at = party.At[k];
			float bright = ruled ? dark.Lamp[k].x : 1f, became = ruled ? dark.Lamp[k].y : 0f, bumped = ruled ? dark.Lamp[k].w : 0f;
			float speed = length( new Vector2( party.Go[k].x, party.Go[k].z ) );
			if ( TestLamps )
			{
				var spot = Dark.SpawnAt( k );
				alive = true; speed = 0f; became = k == Staged && TagAt > 0f ? TagAt : 0f; bumped = 0f;
				bright = (TestEmber >> k & 1) != 0 ? Dark.Ember : 1f;
				at = new Vector4( spot.x, Ground, spot.y, (k < 4 ? (spot.x < 0f ? 1.5708f : -1.5708f) : atan( -spot.x, -spot.y )) + 0.6f * sin( now * 0.6f + k * 1.7f ) );
			}
			if ( sample ) Trail[k * TrailLen + TrailNext] = new Vector4( at.x, at.z, now, alive && speed > 1.2f && bright > 0.3f ? bright : 0f );
			if ( !alive )
			{
				LAt[k] = Vector4.Zero; Shine[k] = Vector4.Zero; Stood[k] = Vector4.Zero; Red[k] = 0f;
				continue;
			}
			if ( party.Bot[k] == 0 && !TestLamps ) Human = k;
			bool isIt = k == it;
			Red[k] = entered ? (isIt ? 1f : 0f) : mix( Red[k], isIt ? 1f : 0f, 1f - exp( -18f * dt ) );
			float red = Red[k];
			var seat = new Vector3( party.Tint[k].x, party.Tint[k].y, party.Tint[k].z );
			var hue = mix( mix( Warm, seat, SeatTint ), ItRed, red );
			float strength = LampPower * (1f + 0.9f * red) * (1f - red + red * (0.72f + 0.5f * pulse)) * lampsUp * washed;
			float shock = isIt && became > 0f ? clamp( 1f - (now - became) / Dark.Shock, 0f, 1f ) : 0f;
			if ( shock > 0f )
			{
				hue = mix( hue, White, shock * (Rnd( (uint)(now * 30f), (uint)(k + 5) ) > 0.4f ? 1f : 0.25f) );
				strength *= 1f + 1.3f * shock;
			}
			float flare = bumped > 0f ? clamp( 1f - (now - bumped) / 0.3f, 0f, 1f ) : 0f;
			hue = mix( hue, White, 0.4f * flare * flare );
			strength *= 1f + 1.7f * flare * flare;
			hue = mix( hue, hue * 0.55f + new Vector3( 0.3f, 0.3f, 0.3f ), 0.5f * Surge );
			var ahead = new Vector3( sin( at.w ), 0f, cos( at.w ) );
			var lamp = new Vector3( at.x, at.y + LampHeight, at.z ) + ahead * LampAhead;
			var beam = new Vector3( ahead.x * 0.988f, -0.156f, ahead.z * 0.988f );
			if ( bodies.IsValid() && !TestLamps && bodies.LampAt[k].w > 0.5f )
			{
				var lens = bodies.LampAt[k]; var aim = bodies.LampDir[k];
				lamp = new Vector3( lens.x + party.Go[k].x * dt, lens.y, lens.z + party.Go[k].z * dt );
				beam = normalize( new Vector3( aim.x, aim.y - 0.06f, aim.z ) );
			}
			float cone = pow( bright, 2.2f ), near = pow( bright, 1.4f );
			LAt[k] = new Vector4( lamp.x, lamp.y, lamp.z, LampReach * (1f + 0.1f * red) );
			LAxis[k] = new Vector4( beam.x, beam.y, beam.z, mix( 0.788f, 0.669f, red ) );
			LTint[k] = new Vector4( hue.x * strength * cone, hue.y * strength * cone, hue.z * strength * cone, Spill * near / max( cone, 1e-4f ) );
			Shine[k] = new Vector4( hue.x, hue.y, hue.z, (0.3f + 0.7f * bright) * (1f + red * (0.5f * pulse - 0.1f) + shock + flare) * lampsUp );
			Stood[k] = new Vector4( at.x, at.y, at.z, TestLamps ? 0f : 1f );
			if ( tread && isIt && speed > 0.6f && phase == Party.Play ) { Ember[EmberNext] = new Vector4( at.x, at.z, now, 1f ); EmberNext = (EmberNext + 1) % Embers; }
		}
		if ( sample ) { TrailNext = (TrailNext + 1) % TrailLen; TrailAt = now; }
		if ( tread ) EmberAt = now;

		float tagged = now - TagAt;
		if ( tagged < TagSeconds && TagTo >= 0 )
		{
			var to = Stood[TagTo]; var from = TagFrom >= 0 ? Stood[TagFrom] : to;
			if ( TestLamps ) { to = LAt[TagTo]; to.y = Ground; from = TagFrom >= 0 ? LAt[TagFrom] : to; from.y = Ground; }
			if ( tagged <= dt * 1.5f && BoomAt != TagAt ) TagSpot = new Vector3( to.x, Ground, to.z );
			ArcTo = new Vector3( to.x, Ground + 1.3f, to.z );
			ArcFrom = TagFrom >= 0 ? new Vector3( from.x, Ground + 1.3f, from.z ) : ArcTo + new Vector3( 0.6f, 7f, 0.4f );
			float flash = exp( -tagged * 8f ) * (tagged < 0.06f ? 1.8f : 1f) * (BoomAt == TagAt ? 4f : 1f);
			var glare = mix( ItRed, White, tagged < 0.06f ? 0.7f : 0.1f ) * (9f * flash);
			LAt[Lamps] = new Vector4( (ArcFrom.x + ArcTo.x) * 0.5f, Ground + 1.5f, (ArcFrom.z + ArcTo.z) * 0.5f, 11f );
			if ( TagFrom < 0 ) LAt[Lamps] = new Vector4( ArcTo.x, Ground + 2.7f, ArcTo.z, 11f );
			LAxis[Lamps] = new Vector4( 0f, -1f, 0f, -3f );
			LTint[Lamps] = new Vector4( glare.x, glare.y, glare.z, 0f );
		}
		else LAt[Lamps] = Vector4.Zero;

		float beat = floor( now / 0.8f );
		Shorts = (int)beat;
		Short = Darkness > 0.6f && (TestArc || Rnd( (uint)beat, 53u ) < 0.2f) ? now - beat * 0.8f : -1f;
		if ( Short >= 0f && Short < 0.4f )
		{
			float spit = (Rnd( (uint)(now * 45f), 59u ) > 0.45f ? 1f : 0.15f) * (1f - Short / 0.4f);
			LAt[Lamps + 1] = new Vector4( Breaker.x + 0.2f, Ground + Breaker.y, Breaker.z, 6.5f );
			LAxis[Lamps + 1] = new Vector4( 0f, -1f, 0f, -3f );
			LTint[Lamps + 1] = new Vector4( 0.55f * 6f * spit, 0.75f * 6f * spit, 6f * spit, 0f );
		}
		else LAt[Lamps + 1] = Vector4.Zero;

		if ( sample )
			for ( int k = 0; k < Lamps; k++ )
			{
				var low = new Vector2( 1e9f, 1e9f ); var high = new Vector2( -1e9f, -1e9f );
				for ( int i = 0; i < TrailLen; i++ )
				{
					var s = Trail[k * TrailLen + i];
					if ( s.w <= 0f || now - s.z > MoteLife ) continue;
					low = new Vector2( min( low.x, s.x ), min( low.y, s.y ) ); high = new Vector2( max( high.x, s.x ), max( high.y, s.y ) );
				}
				MoteBox[k] = low.x > high.x ? Vector4.Zero : new Vector4( (low.x + high.x) * 0.5f, Ground + 0.6f, (low.y + high.y) * 0.5f, length( high - low ) * 0.5f + 1.1f );
			}
		if ( tread )
		{
			var low = new Vector2( 1e9f, 1e9f ); var high = new Vector2( -1e9f, -1e9f );
			for ( int i = 0; i < Embers; i++ )
			{
				var e = Ember[i];
				if ( e.w <= 0f || now - e.z > EmberLife ) continue;
				low = new Vector2( min( low.x, e.x ), min( low.y, e.y ) ); high = new Vector2( max( high.x, e.x ), max( high.y, e.y ) );
			}
			EmberBox = low.x > high.x ? Vector4.Zero : new Vector4( (low.x + high.x) * 0.5f, (low.y + high.y) * 0.5f, length( high - low ) * 0.5f + 0.9f, 1f );
		}
		MoteCount = Sparkle ? Motes : 0;
	}

	bool Struck( Vector3 from, Vector3 inv, int cx, int cz, float run )
	{
		var mid = Dark.Centre( cx, cz );
		float ax = (mid.x - RackWide - from.x) * inv.x, bx = (mid.x + RackWide - from.x) * inv.x;
		float ay = (Ground - from.y) * inv.y, by = (Ground + RackTall - from.y) * inv.y;
		float az = (mid.y - RackDeep - from.z) * inv.z, bz = (mid.y + RackDeep - from.z) * inv.z;
		float enter = max( max( min( ax, bx ), min( ay, by ) ), min( az, bz ) ), leave = min( min( max( ax, bx ), max( ay, by ) ), max( az, bz ) );
		return enter > 0f && leave > enter && enter < run;
	}

	/// <summary>Whether a rack stands in the way from a point along a direction for `run` metres: Dark.Rack's grid walked cell by cell.</summary>
	bool Blocked( Vector3 from, Vector3 dir, float run )
	{
		float top = Ground + RackTall;
		if ( from.y >= top && dir.y >= 0f ) return false;
		if ( dir.y > 1e-4f ) run = min( run, (top - from.y) / dir.y );
		float gx = (from.x + Dark.Half) / Dark.Cell, gz = (from.z + Dark.Half) / Dark.Cell;
		int cx = (int)floor( gx ), cz = (int)floor( gz );
		int sx = dir.x >= 0f ? 1 : -1, sz = dir.z >= 0f ? 1 : -1;
		float px = Dark.Cell / max( abs( dir.x ), 1e-5f ), pz = Dark.Cell / max( abs( dir.z ), 1e-5f );
		float tx = (dir.x >= 0f ? cx + 1f - gx : gx - cx) * px, tz = (dir.z >= 0f ? cz + 1f - gz : gz - cz) * pz;
		var inv = new Vector3( 1f / (abs( dir.x ) > 1e-5f ? dir.x : 1e-5f), 1f / (abs( dir.y ) > 1e-5f ? dir.y : 1e-5f), 1f / (abs( dir.z ) > 1e-5f ? dir.z : 1e-5f) );
		for ( int i = 0; i < Loop.Rolled( 18 ); i++ )
		{
			if ( Dark.Rack( cx, cz ) && Struck( from, inv, cx, cz, run ) ) return true;
			if ( min( tx, tz ) >= run ) break;
			if ( tx < tz ) { cx += sx; tx += px; } else { cz += sz; tz += pz; }
			if ( (cx < 1 && sx < 0) || (cx > Dark.N - 2 && sx > 0) || (cz < 1 && sz < 0) || (cz > Dark.N - 2 && sz > 0) ) break;
		}
		return false;
	}

	/// <summary>How much of a light gets past the bodies: each an upright capsule, soft at its edge. A lamp's own carrier shadows only what is behind it.</summary>
	float Bodies( Vector3 from, Vector3 dir, float run, int own )
	{
		float seen = 1f;
		var o = new Vector2( from.x, from.z ); var d = new Vector2( dir.x, dir.z );
		float flat = max( dot( d, d ), 1e-5f );
		for ( int k = 0; k < Loop.Rolled( Lamps ); k++ )
		{
			var body = Stood[k];
			if ( body.w < 0.5f ) continue;
			var w = new Vector2( body.x, body.z ) - o;
			if ( dot( w, w ) < BodyWide * BodyWide * 2.6f && from.y < body.y + BodyTall + 0.2f ) continue;
			float t = clamp( dot( w, d ) / flat, 0f, run ), y = from.y + dir.y * t;
			if ( y < body.y || y > body.y + BodyTall || (k == own && t > run - 0.02f) ) continue;
			seen *= smoothstep( BodyWide * 0.55f, BodyWide * 1.15f, length( w - d * t ) );
			if ( seen < 0.004f ) return 0f;
		}
		return seen;
	}

	static float Ggx( float noh, float a ) { float a2 = a * a, d = noh * noh * (a2 - 1f) + 1f; return a2 / (Pi * d * d); }
	static float Smith( float nov, float nol, float a )
	{
		float a2 = a * a;
		return 0.5f / max( nol * sqrt( nov * nov * (1f - a2) + a2 ) + nov * sqrt( nol * nol * (1f - a2) + a2 ), 1e-4f );
	}

	/// <summary>How much of light i reaches a point `run` metres from it along -l, before any shadow: its cone and its spill.</summary>
	float Reaches( int i, Vector3 l, float d2 )
	{
		float reach = LAt[i].w;
		var axis = LAxis[i];
		float spot = smoothstep( axis.w, mix( axis.w, 1f, 0.42f ), dot( -l, new Vector3( axis.x, axis.y, axis.z ) ) );
		float window = 1f - d2 / (reach * reach), spill = max( 1f - d2 / (SpillReach * SpillReach), 0f );
		return spot * window * window / (1f + d2 * 0.045f) + LTint[i].w * spill * spill;
	}

	/// <summary>The carried lamps and a tag's flash on a surface; with the scene's lamps switched off, a plain fill for the surge and the mains.</summary>
	Vector3 Lit( Vector3 p, Vector3 n, Vector3 v, Vector3 albedo, float rough, float metal, float noise )
	{
		float a = max( rough * rough, 0.08f ), f0 = mix( 0.04f, 1f, metal ), nov = max( dot( n, v ), 0.001f );
		var diffuse = albedo * (1f - metal);
		var from = p + n * 0.03f;
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Lights ); i++ )
		{
			var at = LAt[i];
			if ( at.w <= 0f ) continue;
			var delta = new Vector3( at.x, at.y, at.z ) - p;
			float d2 = dot( delta, delta );
			if ( d2 >= at.w * at.w ) continue;
			float run = sqrt( max( d2, 1e-6f ) );
			var l = delta / run;
			float nol = dot( n, l );
			if ( i < Lamps )
			{
				var carrier = Stood[i];
				var off = new Vector2( p.x - carrier.x, p.z - carrier.z );
				if ( carrier.w > 0.5f && dot( off, off ) < 0.25f && p.y > carrier.y + 0.05f && p.y < carrier.y + BodyTall + 0.2f ) nol = max( nol, 0.3f );
			}
			if ( nol <= 0.001f ) continue;
			var tint = LTint[i];
			var hue = new Vector3( tint.x, tint.y, tint.z );
			float amount = Reaches( i, l, d2 ) * nol;
			if ( amount * Most( hue ) < 0.003f ) continue;
			float seen = 1f;
			if ( Shadowed )
			{
				float turn = (noise + i * 0.381f) * Tau;
				var side = normalize( new Vector3( l.z, 0f, -l.x ) + new Vector3( 1e-4f, 0f, 0f ) );
				var soft = delta + (side * cos( turn ) + Up * sin( turn )) * Soft;
				float far = length( soft );
				if ( Blocked( from, soft / far, far ) ) continue;
				seen = Bodies( from, l, run, i );
				if ( seen <= 0f ) continue;
			}
			var h = normalize( v + l );
			float fresnel = f0 + (1f - f0) * pow( 1f - max( dot( v, h ), 0f ), 5f );
			float spec = min( Ggx( max( dot( n, h ), 0f ), a ) * Smith( nov, nol, a ) * fresnel * Pi, 6f );
			col += hue * (amount * seen) * (diffuse * (1f - fresnel) + new Vector3( spec, spec, spec ));
		}
		if ( Lift > 0f || Fill > 0f ) col += diffuse * (Emergency * Lift + White * Fill) * (0.8f * (0.55f + 0.45f * n.y));
		return col;
	}

	/// <summary>What the floor shows: the red afterglow where it trod, a tag's ring running out.</summary>
	Vector3 Floor( Vector3 p )
	{
		var col = Vector3.Zero;
		var xz = new Vector2( p.x, p.z );
		if ( Sparkle && EmberBox.w > 0.5f && length( xz - new Vector2( EmberBox.x, EmberBox.y ) ) < EmberBox.z )
		{
			float glow = 0f;
			for ( int i = 0; i < Loop.Rolled( Embers ); i++ )
			{
				var e = Ember[i]; var next = Ember[(i + 1) % Embers];
				float age = Now - e.z;
				if ( e.w <= 0f || age > EmberLife ) continue;
				var a = new Vector2( e.x, e.y );
				var ab = next.w > 0f && next.z > e.z && next.z - e.z < 0.25f ? new Vector2( next.x, next.y ) - a : Vector2.Zero;
				float along = clamp( dot( xz - a, ab ) / max( dot( ab, ab ), 1e-5f ), 0f, 1f );
				var off = xz - a - ab * along;
				float fade = 1f - (age - along * (next.z - e.z)) / EmberLife;
				glow = max( glow, exp( -dot( off, off ) / 0.06f ) * fade * fade );
			}
			float grain = 0.75f + 0.25f * Rnd( (uint)(p.x * 9f + 400f), (uint)(p.z * 9f + 400f) );
			col += ItRed * (0.55f * glow * grain);
		}
		float tagged = Now - TagAt;
		if ( tagged < TagSeconds && tagged >= 0f )
		{
			float far = length( xz - new Vector2( TagSpot.x, TagSpot.z ) ), u = tagged / TagSeconds, big = BoomAt == TagAt ? 2.6f : 1f, wide = 0.3f + 5.5f * big * (1f - (1f - u) * (1f - u));
			float band = (far - wide) / (0.05f + 0.15f * u);
			col += mix( ItRed, White, 0.25f * (1f - u) ) * (3.2f * big * exp( -band * band ) * (1f - u) * (1f - u));
			if ( big > 1f ) col += mix( White, new Vector3( 1f, 0.45f, 0.1f ), u ) * (2.4f * exp( -far * far / (9f + 60f * u) ) * (1f - u) * (1f - u));
		}
		return col;
	}

	/// <summary>How far a status light the storey's own racks carry is up now: most steady, some busy, a few breathing.</summary>
	float Blink( Vector3 p, Vector3 n )
	{
		var q = p - n * 0.12f;
		int cx = (int)floor( (q.x + Dark.Half) / Dark.Cell ), cz = (int)floor( (q.z + Dark.Half) / Dark.Cell );
		if ( !Dark.Rack( cx, cz ) ) return 1f;
		int column = p.x - Dark.Centre( cx, cz ).x > 0.3f ? 1 : 0, row = (int)floor( (p.y - Ground) / 0.142f );
		uint seed = Random.Hash( (uint)(cx + cz * Dark.N + column * 400), (uint)(row + 20) );
		float kind = Random.Float( seed ), rate = 3f + 9f * Random.Float( seed + 1u );
		if ( kind < 0.5f ) return 1f;
		if ( kind < 0.88f ) return Rnd( (uint)(Now * rate), seed ) > 0.35f ? 1f : 0.05f;
		return 0.5f + 0.5f * sin( Now * rate * 0.5f + kind * 60f );
	}

	/// <summary>The lamps' light in the dust between the eye and what it sees, cut by the racks: sampled where the light is.</summary>
	Vector3 Beams( Vector3 eye, Vector3 rd, float depth, float noise )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Lamps ); i++ )
		{
			var at = LAt[i]; var tint = LTint[i];
			var hue = new Vector3( tint.x, tint.y, tint.z );
			if ( at.w <= 0f || Most( hue ) < 0.08f ) continue;
			var lamp = new Vector3( at.x, at.y, at.z );
			var w = eye - lamp;
			float reach = min( at.w, 7.5f ), b = dot( w, rd ), disc = b * b - dot( w, w ) + reach * reach;
			if ( disc <= 0f ) continue;
			float half = sqrt( disc ), t0 = max( -b - half, 0f ), t1 = min( -b + half, depth );
			if ( t1 <= t0 ) continue;
			float off = sqrt( max( dot( w, w ) - b * b, 1e-4f ) );
			float from = MathF.Atan( (t0 + b) / off ), to = MathF.Atan( (t1 + b) / off );
			var axis = new Vector3( LAxis[i].x, LAxis[i].y, LAxis[i].z );
			float outer = LAxis[i].w, sum = 0f;
			for ( int j = 0; j < Loop.Rolled( BeamSteps ); j++ )
			{
				float t = off * MathF.Tan( mix( from, to, (j + fract( noise + j * 0.618f + i * 0.37f )) / BeamSteps ) ) - b;
				var q = eye + rd * t;
				var delta = lamp - q;
				float d2 = dot( delta, delta ), run = sqrt( max( d2, 1e-6f ) );
				var l = delta / run;
				float spot = smoothstep( outer, mix( outer, 1f, 0.42f ), dot( -l, axis ) );
				if ( spot < 0.01f ) continue;
				float window = max( 1f - d2 / (reach * reach), 0f );
				float air = smoothstep( Party.Half + 0.3f, Party.Half - 0.7f, max( q.x, q.z ) ) * smoothstep( 5f, 2.6f, q.y - Ground );
				if ( air <= 0f || (Shadowed && Blocked( q, l, run )) ) continue;
				sum += spot * window * window * air;
			}
			col += hue * (BeamHaze * sum / BeamSteps * (to - from) / max( off, 0.15f ));
		}
		return col;
	}

	/// <summary>What hangs in the air: each lamp's glass, the dust in the beams, a tag's sparks and its arc.</summary>
	Vector3 Points( Vector3 eye, Vector3 rd, float depth, float pixel )
	{
		var col = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Lamps ); i++ )
		{
			var shine = Shine[i];
			if ( LAt[i].w <= 0f || shine.w <= 0f ) continue;
			var v = new Vector3( LAt[i].x, LAt[i].y, LAt[i].z ) - eye;
			float t = dot( v, rd ), d2 = dot( v, v ) - t * t;
			if ( t <= 0f || d2 > 0.2f || t > depth + 0.45f ) continue;
			float show = clamp( (depth + 0.45f - t) / 0.3f, 0f, 1f ), core = max( 0.045f, t * pixel * 1.1f );
			float toward = 0.45f + 0.55f * max( dot( new Vector3( LAxis[i].x, LAxis[i].y, LAxis[i].z ), -rd ), 0f );
			col += new Vector3( shine.x, shine.y, shine.z ) * (show * shine.w * (4.5f * exp( -d2 / (core * core) ) + 0.5f * toward * shine.w * exp( -d2 / 0.03f )));
		}
		if ( Sparkle )
		{
			for ( int k = 0; k < Loop.Rolled( Lamps ); k++ )
			{
				var box = MoteBox[k];
				if ( box.w <= 0f ) continue;
				var c = new Vector3( box.x, box.y, box.z ) - eye;
				float along = dot( c, rd );
				if ( dot( c, c ) - along * along > box.w * box.w ) continue;
				for ( int j = 0; j < Loop.Rolled( PerSeat ); j++ )
				{
					var mote = Mote[k * PerSeat + j];
					if ( mote.w <= 0f ) continue;
					var v = new Vector3( mote.x, mote.y, mote.z ) - eye;
					float t = dot( v, rd );
					if ( t <= 0f || t > depth ) continue;
					float size = max( mote.w, t * pixel * 0.8f ), d2 = dot( v, v ) - t * t;
					if ( d2 > size * size * 6f ) continue;
					var lit = MoteLit[k * PerSeat + j];
					col += new Vector3( lit.x, lit.y, lit.z ) * (exp( -d2 / (size * size) ) * mote.w * mote.w / (size * size));
				}
			}
		}
		var cabinet = new Vector3( Breaker.x, Ground + Breaker.y, Breaker.z ) - eye;
		float reach = dot( cabinet, rd ), miss = dot( cabinet, cabinet ) - reach * reach;
		if ( reach > 0f && miss < 6f && Darkness > 0.6f )
		{
			if ( reach < depth + 0.3f ) col += new Vector3( 1f, 0.35f, 0.08f ) * ((0.25f + 0.15f * sin( Now * 2.3f )) * exp( -miss / 0.012f ));
			if ( Short >= 0f )
			{
				float size = max( 0.03f, reach * pixel );
				if ( Short < 0.4f && reach < depth + 0.3f ) col += new Vector3( 0.7f, 0.85f, 1f ) * (LTint[Lamps + 1].z * 1.2f * exp( -miss / (size * size * 4f) ));
				if ( Sparkle )
					for ( int s = 0; s < Loop.Rolled( 10 ); s++ )
					{
						uint seed = Random.Hash( (uint)s, (uint)(Shorts + 11) );
						float life = 0.35f + 0.4f * Random.Float( seed ), out1 = 1f + 2.6f * Random.Float( seed + 1u ), side = (Random.Float( seed + 2u ) - 0.5f) * 2.4f, up = 0.5f + 2.2f * Random.Float( seed + 3u );
						if ( Short > life ) continue;
						float y = Ground + Breaker.y + up * Short - 6f * Short * Short;
						var spark = new Vector3( Breaker.x + out1 * Short, max( y, Ground + 0.03f ), Breaker.z + side * Short ) - eye;
						float t = dot( spark, rd );
						if ( t <= 0f || t > depth + 0.1f ) continue;
						float d2 = dot( spark, spark ) - t * t, u = Short / life;
						col += mix( new Vector3( 0.9f, 0.95f, 1f ), new Vector3( 1f, 0.5f, 0.1f ), u ) * (6f * (1f - u) * exp( -d2 / (size * size) ) * 0.03f / size);
					}
			}
		}
		float tagged = Now - TagAt;
		if ( tagged >= 0f && tagged < TagSeconds && TagTo >= 0 )
		{
			var hub = TagSpot + Up * 1.2f - eye;
			float near = dot( hub, rd );
			if ( Sparkle && dot( hub, hub ) - near * near < 12f )
				for ( int s = 0; s < Loop.Rolled( Sparks ); s++ )
				{
					uint seed = Random.Hash( (uint)s, (uint)(TagSerial + 3) );
					float boom = BoomAt == TagAt ? 2.4f : 1f, life = (0.3f + 0.45f * Random.Float( seed )) * boom, turn = Tau * Random.Float( seed + 1u ), up = (1.5f + 4f * Random.Float( seed + 2u )) * boom, out1 = (1.5f + 4.5f * Random.Float( seed + 3u )) * boom;
					if ( tagged > life ) continue;
					float y = TagSpot.y + 1.2f + up * tagged - 7f * tagged * tagged;
					var spark = new Vector3( TagSpot.x + sin( turn ) * out1 * tagged, max( y, TagSpot.y + 0.03f ), TagSpot.z + cos( turn ) * out1 * tagged ) - eye;
					float t = dot( spark, rd );
					if ( t <= 0f || t > depth + 0.1f ) continue;
					float size = max( 0.028f, t * pixel * 0.9f ), d2 = dot( spark, spark ) - t * t, u = tagged / life;
					col += mix( new Vector3( 1f, 0.9f, 0.7f ), ItRed, u ) * (7f * (1f - u) * exp( -d2 / (size * size) ) * 0.028f / size);
				}
			if ( tagged < ArcSeconds )
			{
				var span = ArcTo - ArcFrom;
				float far = length( span );
				if ( far > 0.05f )
				{
					var e = span / far; var w0 = eye - ArcFrom;
					float be = dot( rd, e ), dw = dot( rd, w0 ), ew = dot( e, w0 ), slant = 1f - be * be;
					if ( slant > 1e-3f )
					{
						float u = clamp( (ew - be * dw) / slant, 0f, far ), x = u / far, strike = floor( tagged * 34f );
						var side = normalize( cross( e, rd ) );
						float live = Rnd( (uint)strike, (uint)(TagSerial + 7) ) > 0.25f ? 1f : 0.15f, fade = 1f - tagged / ArcSeconds;
						for ( int fork = 0; fork < 2; fork++ )
						{
							float seed = strike * 3f + fork * 17f + TagSerial;
							float bend = (Wig( x * 5f, seed ) * 0.5f + Wig( x * 14f, seed + 5f ) * 0.18f) * sin( Pi * x ) * min( far, 2.5f ) * (fork == 0 ? 1f : 1.8f);
							var on = ArcFrom + e * u + side * bend - eye;
							float t = dot( on, rd );
							if ( t <= 0f || t > depth + 0.4f ) continue;
							float d2 = dot( on, on ) - t * t, thin = max( 0.012f, t * pixel * 0.7f );
							float bolt = thin * thin / (d2 + thin * thin) + 0.05f * exp( -d2 / 0.02f );
							col += mix( new Vector3( 0.75f, 0.85f, 1f ), ItRed, 0.3f + 0.4f * fork ) * (bolt * live * fade * (fork == 0 ? 9f : 4f));
						}
					}
				}
			}
		}
		return col;
	}

	[Kernel( Stage = KernelStage.Frame, Threads = Motes, Local = 64, Count = nameof( MoteCount ) )]
	void Dust( uint id )
	{
		int k = (int)id / PerSeat, j = (int)id % PerSeat;
		var s = Trail[k * TrailLen + j % TrailLen];
		float age = Now - s.z;
		if ( s.w <= 0f || age < 0f || age > MoteLife ) { Mote[(int)id] = Vector4.Zero; MoteLit[(int)id] = Vector4.Zero; return; }
		uint seed = Random.Hash( id, (uint)(s.z * 60f) );
		float turn = Tau * Random.Float( seed ), out1 = 0.45f * sqrt( Random.Float( seed + 1u ) ), rise = 0.25f + 0.75f * Random.Float( seed + 2u );
		var p = new Vector3( s.x + sin( turn ) * out1 * (1f + age) + 0.08f * sin( age * 3f + turn ), Ground + 0.06f + rise * (1f - exp( -age * 2.2f )), s.y + cos( turn ) * out1 * (1f + age) + 0.08f * cos( age * 2.6f + turn ) );
		var light = Vector3.Zero;
		for ( int i = 0; i < Loop.Rolled( Lights ); i++ )
		{
			var at = LAt[i];
			if ( at.w <= 0f ) continue;
			var delta = new Vector3( at.x, at.y, at.z ) - p;
			float d2 = dot( delta, delta );
			if ( d2 >= at.w * at.w ) continue;
			float run = sqrt( max( d2, 1e-6f ) );
			var l = delta / run;
			float amount = Reaches( i, l, d2 );
			if ( amount < 0.002f || Blocked( p, l, run ) ) continue;
			light += new Vector3( LTint[i].x, LTint[i].y, LTint[i].z ) * amount;
		}
		float fade = smoothstep( 0f, 0.12f, age ) * (1f - age / MoteLife) * s.w;
		Mote[(int)id] = new Vector4( p.x, p.y, p.z, 0.012f + 0.016f * Random.Float( seed + 3u ) );
		MoteLit[(int)id] = new Vector4( light.x * fade * 0.5f, light.y * fade * 0.5f, light.z * fade * 0.5f, 0f );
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
		var p = eye + rd * depth;
		var surface = Scene.Albedo.Sample( px.Uv );
		var albedo = surface.Rgb;
		var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
		float rough = clamp( Scene.Roughness.Sample( px.Uv ), 0.05f, 1f ), metal = Scene.Metalness.Sample( px.Uv );
		bool within = !sky && Within( p ), solid = !sky && surface.a >= 0.5f && n.Length > 0.5f;
		var pix = px.Uv * Scene.Resolution;
		float noise = fract( 52.9829189f * fract( 0.06711056f * pix.x + 0.00583715f * pix.y ) + Time.Now * 0.613f );
		float pixel = 2f * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f ) / Scene.Resolution.y;
		float keep = within ? Ambient : City;
		if ( within )
		{
			float glows = smoothstep( 0.7f, 1.6f, Most( col ) );
			if ( glows > 0f && Sparkle && n.Length > 0.5f ) glows *= Blink( p, n.Normal );
			keep = mix( keep, 1f, glows );
		}
		float dim = within ? 1f - Bank[clamp( (int)floor( (p.x + p.z + 46f) / 70f * Banks ), 0, Banks - 1 )] : Darkness;
		col *= mix( 1f, keep, dim );
		if ( within && solid )
		{
			n = n.Normal;
			col += Lit( p, n, -rd, albedo, rough, metal, noise );
			if ( n.y > 0.6f && abs( p.y - Ground ) < 0.2f ) col += Floor( p );
			if ( Human >= 0 )
			{
				var me = Stood[Human];
				if ( length( new Vector2( p.x - me.x, p.z - me.z ) ) < 0.6f && p.y > me.y + 0.06f && p.y < me.y + 2.5f )
					col += new Vector3( 0.55f, 0.7f, 1f ) * (Darkness * (0.5f * pow( 1f - max( dot( n, -rd ), 0f ), 1.5f ) + 0.05f));
			}
		}
		if ( Beamy ) col += Beams( eye, rd, depth, noise );
		col += Points( eye, rd, depth, pixel );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
