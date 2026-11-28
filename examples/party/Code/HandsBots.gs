using static Sandbox.Gpu.Glsl;

/// <summary>
/// Rock paper scissors' bots. Each seat has a skill and a nerve from a hash of its seat and the round's luck, as on
/// every other storey.
/// Seeing: every tick a seat reckons, for every other seat still in, what that seat is to it now (it beats them, they
/// beat it, the same sign), what it would be after one throw of its own and after two, how long their hand still
/// rests, and how soon the two could touch. It sees a throw only a moment after it is made (0.15 s for the best seat,
/// 0.45 s for the worst), and a poor seat forgets now and then who beats it.
/// Walking: of sixteen ways and standing still it takes the one that leaves it best placed a moment on. From every
/// seat that beats it, it runs the chase forward (the hunter coming straight at it, the ring holding it in) and counts
/// how near the hunter gets, so it does not run into a wall, a corner or another hunter; a seat that cannot touch yet
/// (just beaten, a grudge, the round's first seconds) is hardly feared. It walks at where the seat it beats will be,
/// sooner at one on its last life, hardly at one it cannot beat yet (a mean seat waits beside it), and at nobody until
/// the ring has been open a moment. Its own sign it
/// closes on when its hand is ready first, the bolder the more nerve it has, and keeps clear of when its hand rests
/// and theirs does not. A hunter whose hand rests long enough to be caught by an answer is prey.
/// Throwing: at its own sign it throws as they touch, so the throw cannot be answered: a good seat a few hundredths
/// before, a poor one up to half a second early; a good seat throws sooner at a hand that rests, which cannot answer.
/// Hunted, it throws once at the last moment to tie, or at once when the hunter's hand rests (the answer catches a
/// resting hand), and a good seat with a hunter still far enough throws now to throw again and turn the tables. It
/// leaves a throw that would put a nearer seat over it. With nobody near it throws when the next sign suits the seats
/// around it better. A poor seat throws at random now and then.
/// OnUpdate keeps the round's ledger (every beating, when the round was decided) and tells Party (Party.Will).
/// </summary>
[Title( "Hands Bots" ), Category( "Party" ), Icon( "smart_toy" ), Order( 48 )]
public sealed class HandsBots : GpuComponent
{
	public const int Max = Party.Max, Logs = 96, Ways = 16, Strides = 4;
	/// <summary>How long after a throw a poor and a good seat see it (seconds), how often a poor seat forgets who beats it, how much a poor and a good seat's choice of way wavers, and what keeping to the way it took last is worth.</summary>
	const float ReactPoor = 0.45f, ReactGood = 0.22f, Forgets = 0.45f, NoisePoor = 0.55f, NoiseGood = 0.06f, Keeps = 0.12f;
	/// <summary>How far ahead a way is judged (seconds), the stride of a chase run forward (seconds), within how many metres a hunter is taken to give chase, how near a hunter is feared and what that costs, and how long before a seat can touch it is heeded.</summary>
	const float Look = 0.45f, Stride = 0.3f, Chased = 7f, Fear = 6.5f, FearCost = 3.2f, Heeds = 1.3f;
	/// <summary>What a seat it beats is worth, how much of that a mean seat still gives one it cannot beat yet, how long after the ring opens it hunts nobody, what its own sign is worth, how near a wall costs what, and what a corner costs.</summary>
	const float PreyGain = 1.6f, Camps = 0.5f, Holds = 1.5f, DuelGain = 1.1f, WallRoom = 1.5f, WallCost = 0.5f, CornerCost = 0.5f;
	/// <summary>How long before the touch a good seat throws at its own sign and the most a poor one does, the skill over which a seat throws at a resting hand, how long before the touch a seat throws to tie, how often a poor seat misses that, and the skill over which a hunted seat throws twice.</summary>
	const float LeadGood = 0.03f, LeadPoor = 0.55f, PunishOver = 0.45f, SaveGood = 0.07f, SaveMiss = 0.5f, DoubleOver = 0.4f;
	/// <summary>The skill over which a seat throws for a better sign, how much better it must be, how often a poor seat throws at random (a second), and how long a press is held.</summary>
	const float RotateOver = 0.3f, RotateMargin = 0.55f, RandomPoor = 0.35f, Tap = 0.05f;

	/// <summary>For pictures: every bot plays this well (0.4 the worst, 1 the best; below 0: each seat its own).</summary>
	[Property] public float TestSkill { get; set; } = -1f;
	/// <summary>For pictures: every bot has this much nerve (0 keeps from its own sign, 1 goes for it; below 0: each seat its own).</summary>
	[Property] public float TestNerve { get; set; } = -1f;
	/// <summary>For pictures: added to the round's luck, for another ring of bots.</summary>
	[Property] public int TestLuck { get; set; }
	/// <summary>For pictures: no bot ever throws.</summary>
	[Property] public bool TestStill { get; set; }

	[Local] public int Round;
	[Local] public float Length;               // the round's second its last seat but one went out (0: not yet)
	[Local] public float First;                // the round's second of its first beating (0: none yet)
	[Local] public int Seen;                   // the ring's events read so far
	[Local] public int Logged;                 // beatings written to Log (the first Logs of them)
	[Buffer( Max * Max )] public Vector4[] Sees;  // seat k of seat j (k * Max + j): what j is to it (1: it beats j, -1: j beats it, 0: the same sign, 2: j beats it and it forgot, 9: j is not in), the same after one throw of its own, after two, seconds j's hand still rests
	[Buffer( Max * Max )] public Vector4[] Reach; // seat k of seat j: seconds until they touch as they walk now, the soonest they could, seconds until j can touch it at all, seconds until either can touch the other
	[Buffer( Max )] public Vector4[] Grip;     // 1 while it holds the action, Clock it lets go, the way it took last (0 .. Ways; -1: none), unused
	[Buffer( Max )] public Vector4[] Traits;   // its skill, its nerve, its skill from 0 to 1, how long it takes to see a throw (seconds)
	[Local] public int Answered;               // beatings this round that were an answer catching a resting hand
	[Buffer( Logs )] public Vector4[] Log;     // every beating: the round's second, the seat that won, the seat that lost, the lives it has left

	static Vector2 Flat( Vector4 at ) => new Vector2( at.x, at.z );
	static float Roll( uint h, int n ) => Random.Float( Random.Hash( h, (uint)n ) );
	static float Bell( uint h, int n ) => (Roll( h, n ) + Roll( h + 1u, n ) + Roll( h + 2u, n ) - 1.5f) * 2f;
	static float Squared( float v ) => v * v;
	static int Rel( int a, int b ) => Hands.Wins( a, b ) ? 1 : Hands.Wins( b, a ) ? -1 : 0;
	static Vector2 Held( Vector2 at, Vector2 ring ) => new Vector2( clamp( at.x, -ring.x, ring.x ), clamp( at.y, -ring.y, ring.y ) );
	uint Seed( int k, int luck ) => Random.Hash( (uint)(k * 97 + 11), (uint)(luck + TestLuck) );
	float SkillOf( uint h ) => TestSkill >= 0f ? clamp( TestSkill, 0.4f, 1f ) : 0.4f + 0.6f * Random.Float( h );
	float NerveOf( uint h ) => TestNerve >= 0f ? clamp( TestNerve, 0f, 1f ) : Random.Float( h + 1u );

	/// <summary>What every other seat is to seat k, as it sees them.</summary>
	[Rolled]
	void Sights( Party party, Hands hands, int k, uint h, float able, float react, float now )
	{
		int mine = hands.Sign( k ), next = (mine + 1) % 3, after = (mine + 2) % 3;
		var me = Flat( party.At[k] ); var go = Flat( party.Go[k] );
		float spared = max( hands.Life[k].y - now, 0f ), opens = Hands.Opens - hands.Elapsed;
		int beater = (int)floor( hands.Life[k].w + 0.5f ) - 1;
		for ( int j = 0; j < Max; j++ )
		{
			Sees[k * Max + j] = new Vector4( 9f, 0f, 0f, 0f ); Reach[k * Max + j] = new Vector4( 99f, 99f, 99f, 99f );
			if ( j >= party.Players || j == k || party.State[j] != Party.Alive || hands.Life[j].x <= 0f ) continue;
			bool fresh = now - hands.Hand[j].y < react;
			int theirs = fresh ? (hands.Sign( j ) + 2) % 3 : hands.Sign( j );
			var off = Flat( party.At[j] ) - me;
			float far = max( length( off ), 0.01f ), closing = dot( go - Flat( party.Go[j] ), off ) / far;
			float back = max( max( hands.Life[j].y - now, opens ), 0f ), wait = max( back, spared ), gap = max( far - Hands.Touch, 0f );
			float grudge = beater == j ? max( hands.Life[k].z + Hands.Grudge - now, 0f ) : 0f;
			int is0 = Rel( mine, theirs );
			if ( is0 < 0 && Roll( h + 60u, (int)(now / 1.2f) * 8 + j ) < Forgets * (1f - able) ) is0 = 2;
			Sees[k * Max + j] = new Vector4( is0, Rel( next, theirs ), Rel( after, theirs ), fresh ? 0f : max( hands.Hand[j].z - now, 0f ) );
			Reach[k * Max + j] = new Vector4( max( gap / max( closing, 1f ), wait ), max( gap / (Party.WalkSpeed * 2f), wait ), max( back, grudge ), wait );
		}
	}

	[Rolled]
	Vector4 Think( Party party, Hands hands, int k, float now, float dt )
	{
		uint h = Seed( k, party.Luck );
		float skill = SkillOf( h ), able = (skill - 0.4f) / 0.6f, nerve = NerveOf( h ), react = mix( ReactPoor, ReactGood, able );
		var grip = Grip[k];
		Traits[k] = new Vector4( skill, nerve, able, react );
		if ( party.Stunned[k] > 0f ) { Grip[k] = new Vector4( 0f, grip.y, grip.z, 0f ); return Vector4.Zero; }
		if ( grip.x > 0.5f && now >= grip.y ) grip.x = 0f;
		Sights( party, hands, k, h, able, react, now );
		var me = Flat( party.At[k] ); var go = Flat( party.Go[k] );
		var ring = Hands.HalfAt( hands.Elapsed + 0.8f * able ) - new Vector2( Hands.Body, Hands.Body );
		int turn = (int)(now * 3f), kept = (int)floor( grip.z + 0.5f );
		float rest = max( hands.Hand[k].z - now, 0f ), speed = Party.WalkSpeed, wary = mix( 0.2f, 1f, able );
		float danger = 99f, dangerNext = 99f, pressed = 0f;
		for ( int j = 0; j < party.Players; j++ )
		{
			var see = Sees[k * Max + j]; var reach = Reach[k * Max + j];
			if ( see.x > 8f ) continue;
			if ( see.x < -0.5f )
			{
				danger = min( danger, reach.y );
				if ( reach.z <= Heeds ) pressed = max( pressed, 1f - length( Flat( party.At[j] ) - me ) / Fear );
			}
			if ( see.y < -0.5f ) dangerNext = min( dangerNext, reach.y );
		}

		float top = -1e9f;
		var want = Vector2.Zero;
		int head = -1;
		for ( int c = 0; c <= Ways; c++ )
		{
			float turnBy = c * 0.3926991f;
			var way = c < Ways ? new Vector2( sin( turnBy ), cos( turnBy ) ) : Vector2.Zero;
			var spot = Held( me + way * (speed * Look), ring );
			float w = (Roll( h + 30u, turn * 32 + c ) - 0.5f) * 2f * mix( NoisePoor, NoiseGood, able ) + (c == kept ? Keeps : 0f);
			for ( int j = 0; j < party.Players; j++ )
			{
				var see = Sees[k * Max + j]; var reach = Reach[k * Max + j];
				if ( see.x > 8f ) continue;
				var at = Flat( party.At[j] ); var its = Flat( party.Go[j] );
				float far = max( length( at - me ), 0.01f ), is0 = see.x;
				if ( is0 < -0.5f && able > 0.3f && see.w > reach.x + 0.12f && rest < reach.x ) is0 = 1f;
				if ( is0 < -0.5f )
				{
					float chases = far < Chased ? 1.04f : 0.5f, least = 99f, last = far;
					var mover = me; var hunter = at;
					for ( int i = 1; i <= Strides; i++ )
					{
						mover = Held( mover + way * (speed * Stride), ring );
						var apart = mover - hunter;
						float open = max( length( apart ), 0.01f ), run = min( speed * chases * Stride, open );
						hunter += apart / open * run; last = open - run;
						if ( i * Stride >= reach.w ) least = min( least, last );
					}
					float near = min( least, last + 1.5f ), soon = reach.z > Heeds ? 0.2f : 1f;
					if ( near < Fear ) w -= FearCost * soon * (Squared( 1f - near / Fear ) * (1f + 1.5f / (near + 0.5f)) + (near < Hands.Touch ? 2f : 0f));
				}
				else if ( is0 > 0.5f && is0 < 1.5f )
				{
					float near = length( spot - at - its * (min( far / speed, 0.6f ) * able) );
					bool owed = (int)floor( hands.Life[j].w + 0.5f ) == k + 1 && hands.Life[j].z + Hands.Grudge - now > far / speed;
					float waits = hands.Elapsed < Hands.Opens + Holds || owed ? 0.1f : reach.w > far / speed ? mix( 0.15f, Camps, nerve ) : 1f;
					w += PreyGain * waits * (hands.Life[j].x <= 1.5f ? 1.25f : 1f) / (near + 0.6f);
				}
				else if ( is0 > -0.5f && is0 < 0.5f )
				{
					float near = length( spot - at - its * (Look * 0.5f) );
					bool sooner = rest <= see.w + 0.02f;
					if ( !sooner && near < 3.2f ) w -= FearCost * 0.6f * (1f - near / 3.2f);
					else if ( sooner && dangerNext > 0.8f ) w += DuelGain * (0.25f + nerve) * (see.w > rest + 0.15f ? 1.6f : 1f) * mix( 0.5f, 1f, able ) / (near + 0.6f);
				}
			}
			float edgeX = ring.x - abs( spot.x ), edgeZ = ring.y - abs( spot.y );
			if ( edgeX < WallRoom ) w -= WallCost * wary * Squared( 1f - edgeX / WallRoom );
			if ( edgeZ < WallRoom ) w -= WallCost * wary * Squared( 1f - edgeZ / WallRoom );
			if ( edgeX < WallRoom && edgeZ < WallRoom ) w -= CornerCost * wary * (1f - edgeX / WallRoom) * (1f - edgeZ / WallRoom) * (danger < 2f ? 2f : 1f);
			if ( c == Ways ) w -= 0.15f + pressed;
			if ( w > top ) { top = w; want = way; head = c; }
		}

		bool press = false, ready = !TestStill && grip.x < 0.5f && now >= hands.Hand[k].z && now >= grip.y + 2f * dt;
		float poor = 1f - able;
		for ( int j = 0; j < party.Players; j++ )
		{
			var see = Sees[k * Max + j]; var reach = Reach[k * Max + j];
			if ( !ready || press || see.x > 8f ) continue;
			float guard = 99f;
			for ( int i = 0; i < party.Players; i++ ) if ( i != j && Sees[k * Max + i].x < 8f && Sees[k * Max + i].y < -0.5f ) guard = min( guard, Reach[k * Max + i].y );
			bool guards = Roll( h + 62u, turn * 8 + j ) < 0.25f + 0.75f * able;
			if ( see.y > 0.5f && see.x < 0.5f )
			{
				float lead = mix( LeadPoor * Roll( h + 40u, turn * 8 + j ), LeadGood + abs( Bell( h + 44u, turn * 8 + j ) ) * 0.03f, able );
				if ( able > PunishOver && see.w > reach.x + 0.06f ) lead = max( lead, min( see.w - 0.06f, 0.45f ) );
				if ( reach.x <= lead && (!guards || guard > reach.x + 0.3f) ) press = true;
			}
			if ( see.x < -0.5f && abs( see.y ) < 0.5f )
			{
				var off = Flat( party.At[j] ) - me;
				float far = max( length( off ), 0.01f ), closing = dot( go - Flat( party.Go[j] ), off ) / far;
				bool misses = Roll( h + 48u, (int)(now / 0.8f) * 8 + j ) < SaveMiss * poor;
				float lead = SaveGood + abs( Bell( h + 52u, turn * 8 + j ) ) * mix( 0.3f, 0.04f, able );
				if ( !misses && reach.x <= lead && (!guards || guard > reach.x + 0.1f) ) press = true;
				if ( able > PunishOver && see.w > reach.x + 0.06f && reach.x < 0.6f && guard > reach.x + 0.3f ) press = true;
				bool hunted = closing > 0.5f && far < Hands.Scents;
				if ( !press && able > DoubleOver && hunted && see.z > 0.5f && reach.x > Hands.Rests + 0.15f && reach.x < Hands.Rests + 0.65f + nerve && guard > Hands.Rests + 0.6f ) press = true;
			}
		}
		if ( ready && !press && now - hands.Hand[k].y > 1.5f && able > RotateOver && danger > 1.2f && dangerNext > 1.4f )
		{
			float here = 0f, there = 0f;
			for ( int j = 0; j < party.Players; j++ )
			{
				var see = Sees[k * Max + j];
				if ( see.x > 8f ) continue;
				float weight = 1f / (1f + length( Flat( party.At[j] ) - me ) / 4f);
				here += weight * (see.x < -0.5f ? -1.3f : see.x > 0.5f && see.x < 1.5f ? 1f : 0f);
				there += weight * (see.y < -0.5f ? -1.3f : see.y > 0.5f ? 1f : 0f);
			}
			if ( there > here + RotateMargin + (Roll( h + 56u, turn ) - 0.5f) * 0.3f ) press = true;
		}
		if ( ready && !press && Roll( h + 58u, (int)(now * 60f) ) < RandomPoor * poor * poor * dt ) press = true;
		if ( press ) { grip.x = 1f; grip.y = now + Tap; }
		Grip[k] = new Vector4( grip.x, grip.y, head, 0f );
		return new Vector4( want.x, want.y, grip.x, 0f );
	}

	/// <summary>The ring's events since the last tick, for the round's ledger: every beating.</summary>
	[Rolled]
	void Reads( Hands hands, float began )
	{
		for ( int e = 0; e < 24; e++ )
		{
			int n = Seen + e;
			if ( n >= hands.EventNext ) continue;
			int slot = n % Hands.Events, what = (int)floor( hands.Event[slot].w + 0.5f );
			if ( what != Hands.Beat && what != Hands.Caught ) continue;
			float second = max( hands.Event[slot].z - began, 0.01f );
			if ( First <= 0f ) First = second;
			if ( what == Hands.Caught ) Answered++;
			if ( Logged >= Logs ) continue;
			Log[Logged] = new Vector4( second, hands.EventIs[slot].x, hands.EventIs[slot].z, hands.EventIs[slot].w );
			Logged++;
		}
		Seen = min( Seen + 24, hands.EventNext );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var hands = Scene.First<Hands>();
		if ( !party.IsValid() || !hands.IsValid() || !party.Started || party.Floor != Party.Hands || !hands.Set ) return;
		bool playing = party.Phase == Party.Play;
		float now = party.Clock, dt = clamp( Time.Delta, 1e-4f, 0.05f );
		if ( Round != hands.Round || party.Phase == Party.Intro )
		{
			Round = hands.Round; Length = 0f; First = 0f; Seen = 0; Logged = 0; Answered = 0;
			for ( int k = 0; k < Party.Max; k++ )
			{
				uint h = Seed( k, party.Luck );
				Grip[k] = new Vector4( 0f, 0f, -1f, 0f );
				Traits[k] = new Vector4( SkillOf( h ), NerveOf( h ), (SkillOf( h ) - 0.4f) / 0.6f, 0f );
			}
		}
		if ( playing ) Reads( hands, party.PhaseAt - hands.TestElapsed );
		if ( hands.Winner >= 0 && Length <= 0f ) Length = hands.Elapsed;
		for ( int k = 0; k < Loop.Rolled( party.Players ); k++ )
		{
			if ( party.Bot[k] == 0 || (party.TestTake > 0 && TutorialTakes.Plays[(party.TestTake - 1) * TutorialTakes.Seats + k] == TutorialTakes.Keyed) ) continue;
			if ( !playing || party.State[k] != Party.Alive ) { party.Will( k, Vector4.Zero ); Grip[k] = new Vector4( 0f, 0f, -1f, 0f ); continue; }
			if ( hands.Winner >= 0 ) { party.Will( k, new Vector4( 0f, 0f, 0f, k == hands.Winner ? 1f : 0f ) ); continue; }
			party.Will( k, Think( party, hands, k, now, dt ) );
		}
	}
}
