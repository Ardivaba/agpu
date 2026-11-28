using static Sandbox.Gpu.Glsl;

/// <summary>
/// The carousel's bots. Each seat has a skill from a hash of its seat and the round's luck.
/// Bars: a seat reckons when each bar reaches its lane and presses so that the top of its jump is over the bar; each
/// jump has its own timing error, larger for a poor seat and as the bars go round faster.
/// Gates: a seat walks to the row of the next gate's doorway; a good seat goes as soon as it sees where the doorway
/// is moving to, a poor one late and to where the doorway is now.
/// OnUpdate tells Party (Party.Will).
/// </summary>
[Title( "Carousel Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 40 )]
public sealed class CarouselBots : GpuComponent
{
	public const int Max = Party.Max;
	const float Tap = 0.08f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }

	[Buffer( Max )] public Vector4[] Hand;    // 1 while it holds the action, Clock it lets go, jumps it has made, unused
	[Buffer( Max )] public Vector4[] Traits;  // its skill, the row it likes when no gate is near, unused, unused

	static float Wrapped( float turn ) => turn - 6.2831855f * floor( turn / 6.2831855f );

	[Rolled]
	void Thinks( Party party, Carousel deck, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.Bot[k] == 0 || party.State[k] != Party.Alive || deck.Winner >= 0 ) { Hand[k] = new Vector4( 0f, 0f, Hand[k].z, 0f ); if ( party.Bot[k] != 0 ) party.Will( k, Vector4.Zero ); continue; }
			uint h = Random.Hash( (uint)(k * 131 + 17), (uint)(party.Luck + TestLuck) );
			float skill = TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
			int likes = (int)(Random.Float( h + 1u ) * Carousel.Rows);
			Traits[k] = new Vector4( skill, likes, 0f, 0f );
			var at = new Vector2( party.At[k].x, party.At[k].z );
			float lane = Carousel.LaneOf( k, deck.Seats ), far = length( at );
			float soonest = 1e6f, door = Carousel.RowAt( likes );
			bool jump = false;
			for ( int i = 0; i < Carousel.Arms; i++ )
			{
				var arm = deck.Arm[i];
				if ( arm.z < 0.5f || abs( arm.y ) < 1e-3f ) continue;
				bool bar = (int)arm.z == Carousel.Bar;
				float takes = Wrapped( bar ? arm.x - lane : lane - arm.x ) / abs( arm.y );
				if ( deck.Elapsed + takes < arm.w ) continue;
				if ( bar )
				{
					uint each = Random.Hash( h + (uint)(i * 7 + 3), (uint)(Hand[k].z) );
					float wide = mix( 0.2f, 0.035f, skill ) * (1f + 0.5f * abs( arm.y ));
					float lead = Carousel.JumpSpeed / Carousel.Gravity + (Random.Float( each ) * 2f - 1f) * wide;
					if ( takes <= lead && takes > lead - 0.2f ) jump = true;
					continue;
				}
				if ( takes >= soonest ) continue;
				float sees = mix( 0.7f, 3.5f, skill );
				if ( takes > sees ) continue;
				soonest = takes;
				door = skill > 0.6f || takes < 0.5f ? deck.Gap[i].y : deck.Gap[i].x;
			}
			var hand = Hand[k];
			bool grounded = !deck.Leaps( k ) && party.Stunned[k] <= 0f;
			if ( hand.x > 0.5f ) { if ( now >= hand.y ) hand = new Vector4( 0f, hand.y, hand.z, 0f ); }
			else if ( jump && grounded && now - hand.y > 0.15f ) hand = new Vector4( 1f, now + Tap, hand.z + 1f, 0f );
			Hand[k] = hand;
			var outward = new Vector2( sin( lane ), cos( lane ) );
			var steer = outward * clamp( (door - far) * 2.5f, -1f, 1f );
			party.Will( k, new Vector4( steer.x, steer.y, hand.x, 0f ) );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var deck = Scene.First<Carousel>();
		if ( !party.IsValid() || !party.Started || !deck.IsValid() || !deck.Set || party.Floor != Party.Carousel ) return;
		if ( party.Phase != Party.Play ) { for ( int k = 0; k < Max; k++ ) Hand[k] = Vector4.Zero; return; }
		Thinks( party, deck, party.Clock );
	}
}
