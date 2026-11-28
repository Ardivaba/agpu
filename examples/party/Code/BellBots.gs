using static Sandbox.Gpu.Glsl;

/// <summary>
/// The bell's bots. Each seat has a skill and a temper from a hash of its seat and the round's luck.
/// Rolling: a seat keeps to its own share of the floor's radius, a little apart from the others, and reckons where
/// its ball would come to rest if it ran against its roll from now: before that is over the edge it turns back,
/// sooner on a floor whose outermost ring trembles; a poor seat keeps less room and overshoots.
/// The bell: a seat looks a moment ahead along the bell's swing (a good seat further) and rolls out of its way to
/// the nearer side while the bell is low enough to touch it.
/// Ramming: a seat that has a rival between itself and the edge, close and near the edge, runs at it and bursts;
/// a mean seat does so from further off, and also rams the bell when a rival stands beyond it.
/// OnUpdate tells Party (Party.Will).
/// </summary>
[Title( "Bell Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 39 )]
public sealed class BellBots : GpuComponent
{
	public const int Max = Party.Max;
	/// <summary>How long a burst's press is held, how far a seat keeps from the others, and how much room it wants between where it would stop and the edge.</summary>
	const float Tap = 0.07f, Room = 3.2f, Margin = 1.6f;

	/// <summary>For pictures: every bot plays this well (0.35 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot is this mean (0 never rams, 1 often; below 0: each seat its own).</summary>
	[Property] public float TestMean { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another table of bots.</summary>
	[Property] public int TestLuck { get; set; }

	[Buffer( Max )] public Vector4[] Hand;     // 1 while it holds the action, Clock it lets go, Clock it may next burst, the seat it rams + 1 (0: none)
	[Buffer( Max )] public Vector4[] Traits;   // its skill, how mean it is, the share of the floor's radius it keeps to, unused
	[Buffer( Max )] public Vector4[] Deeds;    // bursts at a rival, bursts at the bell, turns away from the bell, unused

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static Vector2 Unit( Vector2 v ) { float far = length( v ); return far > 1e-4f ? v / far : new Vector2( 0f, 1f ); }

	[Rolled]
	void Thinks( Party party, Bell bell, float now )
	{
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.Bot[k] == 0 || party.State[k] != Party.Alive ) { Hand[k] = Vector4.Zero; continue; }
			uint h = Random.Hash( (uint)(k * 197 + 59), (uint)(party.Luck + TestLuck) );
			float skill = TestSkill >= 0f ? clamp( TestSkill, 0.35f, 1f ) : 0.35f + 0.65f * Random.Float( h );
			float mean = TestMean >= 0f ? clamp( TestMean, 0f, 1f ) : Random.Float( h + 1u );
			float roam = mix( 0.72f, 0.5f, Random.Float( h + 2u ) );
			Traits[k] = new Vector4( skill, mean, roam, 0f );
			var at = Flat( party.At[k] ); var roll = Flat( party.Go[k] );
			float far = length( at ), speed = length( roll ), floor0 = bell.Floor;
			var outward = Unit( at );
			var wish = outward * clamp( (floor0 * roam - far) * 0.6f, -1f, 1f );
			for ( int j = 0; j < party.Players; j++ )
			{
				if ( j == k || party.State[j] != Party.Alive ) continue;
				var apart = at - Flat( party.At[j] );
				float gap = length( apart );
				if ( gap < Room && gap > 1e-3f ) wish += apart / gap * ((Room - gap) / Room);
			}
			var swing = bell.Swing; var swings = bell.SwingGo;
			float looks = mix( 0.5f, 1.3f, skill ), fast = length( swings );
			bool turned = false;
			if ( fast > 0.8f )
			{
				var along = swings / fast;
				var from = at - swing;
				float ahead = dot( from, along ), beside = from.x * along.y - from.y * along.x;
				bool reaches = ahead > -1.5f && ahead < fast * looks + 2.6f && abs( beside ) < Bell.Ball + Bell.BellWide + 0.9f && length( swing + along * max( ahead, 0f ) ) <= Bell.Strikes + 1f;
				if ( reaches )
				{
					var aside = new Vector2( along.y, -along.x ) * (beside >= 0f ? 1f : -1f);
					if ( length( at + aside * 3f ) > floor0 - 1f ) aside = -aside;
					wish = aside * 1.4f + along * 0.2f;
					turned = true;
				}
			}
			int prey = -1; float best = 0f;
			bool free = now >= Hand[k].z && party.Stunned[k] <= 0f;
			if ( !turned && mean > 0.15f )
			{
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive ) continue;
					var to = Flat( party.At[j] ) - at;
					float gap = length( to ), rim = floor0 - length( Flat( party.At[j] ) );
					if ( gap > mix( 3.5f, 6.5f, mean ) || gap < 1e-3f || rim > mix( 2.5f, 4.5f, mean ) ) continue;
					float lined = dot( to / gap, Unit( Flat( party.At[j] ) ) );
					float worth = lined * 2f - gap * 0.2f - rim * 0.3f;
					if ( lined > 0.45f && worth > best ) { best = worth; prey = j; }
				}
				if ( prey >= 0 ) wish = Unit( Flat( party.At[prey] ) - at ) * 1.5f;
			}
			bool tolls = false;
			if ( !turned && prey < 0 && mean > 0.6f && bell.Low() && fast < 4f && length( at - swing ) < 6f )
			{
				var to = swing - at;
				for ( int j = 0; j < party.Players; j++ )
				{
					if ( j == k || party.State[j] != Party.Alive ) continue;
					var beyond = Flat( party.At[j] ) - swing;
					if ( length( beyond ) < 7f && dot( Unit( beyond ), Unit( to ) ) > 0.75f ) tolls = true;
				}
				if ( tolls ) wish = Unit( to ) * 1.5f;
			}
			var rest = at + (speed > 0.2f ? roll / speed * (speed * speed / 14f) : Vector2.Zero);
			float warned = bell.Drops() < Bell.Warns * skill ? Bell.RingWide : 0f, room = Margin * mix( 0.45f, 1f, skill );
			bool over = length( rest ) > floor0 - warned - room || far > floor0 - warned - room * 0.6f;
			if ( over ) wish = -Unit( length( rest ) > far ? rest : at ) * 1.6f;
			bool bursts = !over && free && ((prey >= 0 && length( Flat( party.At[prey] ) - at ) < 4.2f) || (tolls && length( swing - at ) < 4.5f)) && Random.Float( h + (uint)(now * 7f) ) < 0.5f;
			var hand = Hand[k];
			if ( bursts )
			{
				hand = new Vector4( 1f, now + Tap, now + Party.DashCooldown + mix( 1.6f, 0.3f, mean ), prey + 1 );
				Deeds[k] = new Vector4( Deeds[k].x + (prey >= 0 ? 1f : 0f), Deeds[k].y + (prey >= 0 ? 0f : 1f), Deeds[k].z, 0f );
			}
			else if ( hand.x > 0.5f && now >= hand.y ) hand = new Vector4( 0f, hand.y, hand.z, 0f );
			if ( turned ) Deeds[k] = new Vector4( Deeds[k].x, Deeds[k].y, Deeds[k].z + Time.Delta, 0f );
			Hand[k] = hand;
			float press = length( wish );
			var steer = press > 1f ? wish / press : wish;
			party.Will( k, new Vector4( steer.x, steer.y, hand.x, 0f ) );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var bell = Scene.First<Bell>();
		if ( !party.IsValid() || !party.Started || !bell.IsValid() || !bell.Set || party.Floor != Party.Bell ) return;
		if ( party.Phase != Party.Play ) { for ( int k = 0; k < Max; k++ ) { Hand[k] = Vector4.Zero; Deeds[k] = Vector4.Zero; } return; }
		Thinks( party, bell, party.Clock );
	}
}
