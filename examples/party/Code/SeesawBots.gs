using static Sandbox.Gpu.Glsl;

/// <summary>
/// The seesaw's bots. Each one weighs everything else on the plate and knows the spot where its own weight would
/// level it; a steadier bot goes and stands there, a meaner one leaves it to go for whoever is nearest the rim or
/// downhill of it and dashes at them when the dash would not carry it over the rim itself. All of them get out from
/// under a falling crate, turn uphill and inward once the lean carries them or the rim is near, and dash uphill when
/// walking no longer gains ground. Which of the two a bot is doing changes every second or two, the meaner the bot
/// and the later the round the oftener it hunts. OnUpdate tells Party (Party.Will).
/// </summary>
[Title( "Seesaw Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 33 )]
public sealed class SeesawBots : GpuComponent
{
	/// <summary>How far from the rim a bot starts to turn back, how far a dash carries, and how far inside the rim it wants to end one.</summary>
	const float Shy = 2.4f, Lunge = 3f, Margin = 1.1f;

	/// <summary>For pictures: every bot only balances and never hunts.</summary>
	[Property] public bool TestCalm { get; set; }
	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;

	[Buffer( Party.Max )] public Vector4[] Hand;   // presses the action until, the seat it is after (-1: none), Clock it last chose, 1 while it hunts

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }

	[Rolled]
	Vector4 Walk( Party party, Seesaw seesaw, int k, float now )
	{
		uint h = Random.Hash( (uint)(k * 211 + 17), (uint)party.Luck );
		float skill = TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h ), mean = 0.2f + 0.8f * Random.Float( h + 1u );
		var at = Flat( party.At[k] ); var lean = new Vector2( seesaw.Tilt.x, seesaw.Tilt.y );
		float steep = length( lean ), mine = seesaw.Out( at ), late = smoothstep( 10f, 45f, seesaw.Elapsed );
		var others = Vector2.Zero;
		for ( int j = 0; j < party.Players; j++ ) if ( j != k && party.State[j] == Party.Alive ) others += Flat( party.At[j] );
		for ( int i = 0; i < Seesaw.Crates; i++ ) if ( (int)seesaw.Crate[i].w == Seesaw.Lying ) others += new Vector2( seesaw.Crate[i].x, seesaw.Crate[i].y ) * Seesaw.CrateWeight;
		var level = Unit( length( others ) > 0.3f ? others * -1f : at ) * clamp( length( others ), Seesaw.Hub + 1.6f, Seesaw.Radius - Shy - 0.4f );

		var hand = Hand[k];
		uint epoch = (uint)(int)(now / 1.4f + k * 0.37f);
		if ( (float)epoch != hand.z )
		{
			int prey = -1;
			float best = 0f;
			bool hunts = !TestCalm && Random.Float( Random.Hash( h + 3u, epoch ) ) < mean * (0.25f + 0.55f * late);
			for ( int j = 0; j < party.Players && hunts; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var them = Flat( party.At[j] );
				float worth = seesaw.Out( them ) + 6f * dot( them - at, lean ) - 0.8f * length( them - at ) + 2f * Random.Float( Random.Hash( h + 4u + (uint)j, epoch ) );
				if ( worth > best ) { best = worth; prey = j; }
			}
			hand = new Vector4( hand.x, prey, (float)epoch, prey >= 0 ? 1f : 0f );
		}
		int target = (int)hand.y;
		if ( target >= 0 && party.State[target] != Party.Alive ) target = -1;

		var want = level - at;
		want = length( want ) > 0.5f ? Unit( want ) * min( length( want ) / 1.5f, 1f ) : Vector2.Zero;
		bool act = false, ready = now - party.ActedAt[k] >= Party.DashCooldown && party.Stunned[k] <= 0f && now > hand.x + 0.3f;
		var way = want;
		if ( target >= 0 )
		{
			var them = Flat( party.At[target] );
			var to = them + Flat( party.Go[target] ) * 0.2f - at;
			float gap = length( to );
			want = Unit( to );
			var after = at + want * Lunge;
			if ( ready && gap < Lunge - 0.3f && gap > 0.9f && seesaw.Out( after ) < Seesaw.Radius - Margin * skill && dot( want, lean ) > -0.02f ) { act = true; way = want; }
		}
		for ( int i = 0; i < Seesaw.Crates; i++ )
		{
			if ( (int)seesaw.Crate[i].w != Seesaw.Falling || seesaw.CrateIs[i].x - now > 0.9f * skill + 0.3f ) continue;
			var off = at - new Vector2( seesaw.Crate[i].x, seesaw.Crate[i].y );
			if ( length( off ) < Seesaw.CrateRadius + 1.4f ) want = Unit( off + Unit( at * -1f ) * 0.4f );
		}
		float drift = length( seesaw.Drift( at, false ) ), near = smoothstep( Seesaw.Radius - Shy, Seesaw.Radius - 0.6f, mine + drift * 0.35f );
		var home = Unit( Unit( at * -1f ) + (steep > 1e-4f ? lean / steep * -1f : Vector2.Zero) * min( steep * 6f, 1.5f ) );
		if ( near > 0f )
		{
			want = Unit( mix( want, home, near ) );
			if ( ready && near > 0.75f && (drift > Party.WalkSpeed * 0.7f || mine > Seesaw.Radius - 0.9f) && Random.Float( Random.Hash( h + 6u, (uint)(int)(now * 4f) ) ) < skill ) { act = true; way = home; }
		}
		want += new Vector2( sin( now * 1.7f + k * 1.9f ), cos( now * 1.3f + k * 2.7f ) ) * (0.3f * (1f - skill));
		if ( act ) { hand.x = now + 0.1f; want = way; }
		Hand[k] = hand;
		float push = length( want );
		if ( push > 1f ) want /= push;
		return new Vector4( want.x, want.y, now < hand.x ? 1f : 0f, 0f );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var seesaw = Scene.First<Seesaw>();
		if ( !party.IsValid() || !seesaw.IsValid() || !party.Started || party.Floor != Party.Seesaw || !seesaw.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); continue; }
			party.Will( k, Walk( party, seesaw, k, now ) );
		}
	}
}
