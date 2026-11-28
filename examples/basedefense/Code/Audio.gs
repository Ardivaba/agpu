using static Sandbox.Gpu.Glsl;

public static class Sfx
{
	public const float Carries = 12000f;

	public static int Groan( int kind, int take ) =>
		kind == Horde.Runner ? BaseSounds.RunnerScreech + take % BaseSounds.RunnerScreechCount
		: kind == Horde.Brute || kind == Horde.Boss ? BaseSounds.BruteRoar + take % BaseSounds.BruteRoarCount
		: kind == Horde.Spitter ? BaseSounds.SpitterHiss + take % BaseSounds.SpitterHissCount
		: BaseSounds.WalkerGroan + take % BaseSounds.WalkerGroanCount;
	public static int Attack( int kind, int take ) =>
		kind == Horde.Runner ? BaseSounds.RunnerAttack + take % BaseSounds.RunnerAttackCount
		: kind == Horde.Brute || kind == Horde.Boss ? BaseSounds.BruteAttack + take % BaseSounds.BruteAttackCount
		: kind == Horde.Spitter ? BaseSounds.SpitterAttack + take % BaseSounds.SpitterAttackCount
		: BaseSounds.WalkerAttack + take % BaseSounds.WalkerAttackCount;
	public static int Death( int kind, int take ) =>
		kind == Horde.Runner ? BaseSounds.RunnerDeath + take % BaseSounds.RunnerDeathCount
		: kind == Horde.Brute || kind == Horde.Boss ? BaseSounds.BruteDeath + take % BaseSounds.BruteDeathCount
		: kind == Horde.Spitter ? BaseSounds.SpitterDeath + take % BaseSounds.SpitterDeathCount
		: BaseSounds.WalkerDeath + take % BaseSounds.WalkerDeathCount;
	public static float Voice( int kind ) => kind == Horde.Boss ? 0.7f : kind == Horde.Brute ? 0.95f : 1f;
	public static float Loud( int kind ) => kind == Horde.Boss ? 1f : kind == Horde.Brute ? 0.85f : 0.6f;

	public static void Flat( int sound, float volume, float pitch ) { Vol.Play2D( sound, volume, pitch, 0 ); }
	public static void At( int sound, Vector3 metres, float volume, float pitch ) { Vol.PlayAt( sound, Isl.ToSbox( metres ), volume, pitch, Carries ); }
}

[Title( "Audio" ), Category( "Base Defense" ), Icon( "volume_up" ), Order( 45 )]
public sealed class Audio : GpuComponent
{
	public const int MusicSlot = 24, ForestSlot = 28, FireSlot = 29;
	[Property, Range( 0f, 1f )] public float Music { get; set; } = 0.55f;
	[Property, Range( 0f, 1f )] public float Ambience { get; set; } = 0.5f;
	[Property, Range( 0f, 1f )] public float Voices { get; set; } = 0.8f;
	[Property] public float Crossfade { get; set; } = 2.5f;
	[Property] public Vector3 Fire { get; set; } = new Vector3( 3f, 0.6f, 11.5f );

	[Local] public bool Started;
	[Local] public int PhaseWas;
	[Local] public int Piece;
	[Local] public float Calm;
	[Local] public float Drive;
	[Local] public int SpawnsWas;
	[Local] public int SwingsWas;
	[Local] public int DeathsWas;
	[Local] public int ScrapWas;
	[Local] public float Groaned;
	[Local] public float Swung;
	[Local] public float Died;
	[Local] public float Clinked;
	[Local] public float NextGroan;
	[Local] public int Takes;
	[Local] public float Warm;

	[Message] public void Play( int sound, float volume, float pitch ) { Vol.Play2D( sound, volume, pitch, 0 ); }
	[Message] public void PlayAt( int sound, Vector3 metres, float volume, float pitch ) { Vol.PlayAt( sound, Isl.ToSbox( metres ), volume, pitch, Sfx.Carries ); }

	protected override void OnUpdate()
	{
		float now = Time.Now, dt = min( Time.Delta, 0.05f );
		var game = Scene.First<Game>();
		var horde = Scene.First<Horde>();
		int phase = game.IsValid() ? game.Phase : Game.Building;
		if ( !Started )
		{
			Started = true; PhaseWas = phase; Calm = phase == Game.Fighting ? 0f : 1f; Drive = 1f - Calm;
			if ( horde.IsValid() ) { SpawnsWas = horde.Spawns; SwingsWas = horde.Swings; DeathsWas = horde.Deaths; }
			if ( game.IsValid() ) ScrapWas = game.Scrap;
			NextGroan = now + 2f;
		}

		if ( phase != PhaseWas )
		{
			if ( phase == Game.Fighting )
			{
				Vol.Play2D( BaseSounds.WaveStart, 0.8f, 1f, 0 );
				if ( BaseSounds.MusicPieces > 0 ) Piece = game.Wave % min( BaseSounds.MusicPieces, 2 );
			}
			else if ( phase == Game.Lost ) Vol.Play2D( BaseSounds.Lost, 0.9f, 1f, 0 );
			else if ( PhaseWas == Game.Fighting ) Vol.Play2D( BaseSounds.WaveCleared, 0.8f, 1f, 0 );
			PhaseWas = phase;
		}

		float step = dt / max( Crossfade, 0.05f );
		Calm = clamp( Calm + (phase == Game.Fighting ? -step : step), 0f, 1f );
		Drive = clamp( Drive + (phase == Game.Fighting ? step : -step), 0f, 1f );
		if ( BaseSounds.MusicPieces > 0 && Music > 0f )
		{
			float low = phase == Game.Lost ? 0.6f : 1f;
			Sound.Loop2D( MusicSlot + Piece * 2, BaseSounds.Music + Piece * 2, max( sqrt( Calm ) * Music * Profile.Gain( Profile.Music ) * low, 0.002f ), phase == Game.Lost ? 0.84f : 1f );
			Sound.Loop2D( MusicSlot + Piece * 2 + 1, BaseSounds.Music + Piece * 2 + 1, max( sqrt( Drive ) * Music * Profile.Gain( Profile.Music ), 0.002f ), 1f );
			if ( Warm < 1f )
			{
				Warm += dt;
				for ( int other = 0; other < BaseSounds.MusicPieces && other < 2; other++ )
				{
					if ( other == Piece ) continue;
					Sound.Loop2D( MusicSlot + other * 2, BaseSounds.Music + other * 2, 0.002f, 1f );
					Sound.Loop2D( MusicSlot + other * 2 + 1, BaseSounds.Music + other * 2 + 1, 0.002f, 1f );
				}
			}
		}
		if ( Ambience > 0f )
		{
			Sound.Loop2D( ForestSlot, BaseSounds.NightForest, Ambience * Profile.Gain( Profile.Ambience ) * (phase == Game.Fighting ? 0.55f : 1f), 1f );
			Sound.Loop( FireSlot, BaseSounds.Campfire, Isl.ToSbox( Fire ), Ambience * Profile.Gain( Profile.Ambience ) * 1.6f, 1f, 5000f );
		}

		if ( game.IsValid() )
		{
			if ( game.Scrap > ScrapWas && now - Clinked > 0.22f )
			{
				Clinked = now; Takes++;
				Vol.Play2D( BaseSounds.Scrap + Takes % BaseSounds.ScrapCount, 0.22f, 0.92f + 0.2f * Random.Float( Random.Hash( (uint)Takes, 3u ) ), 0 );
			}
			ScrapWas = game.Scrap;
		}

		if ( !horde.IsValid() || Voices <= 0f ) return;
		uint roll = Random.Hash( (uint)Time.Tick, 41u );
		if ( horde.Spawns != SpawnsWas )
		{
			var who = horde.LastSpawn;
			int kind = (int)who.w;
			if ( kind >= Horde.Brute && kind != Horde.Spitter || now - Groaned > 0.5f )
			{
				Groaned = now; Takes++;
				Vol.PlayAt( Sfx.Groan( kind, Takes ), Isl.ToSbox( new Vector3( who.x, 1.5f, who.z ) ), Voices * Profile.Gain( Profile.Voices ) / max( Profile.Gain( Profile.Effects ), 0.01f ) * Sfx.Loud( kind ), Sfx.Voice( kind ) * (0.9f + 0.2f * Random.Float( roll )), Sfx.Carries * (kind == Horde.Boss ? 3f : 1f) );
			}
			SpawnsWas = horde.Spawns;
		}
		if ( horde.Swings != SwingsWas )
		{
			if ( now - Swung > 0.11f )
			{
				var who = horde.LastSwing;
				int kind = (int)who.w;
				Swung = now; Takes++;
				var at = Isl.ToSbox( new Vector3( who.x, who.y + 1.2f, who.z ) );
				if ( Takes % 2 == 0 ) Vol.PlayAt( Sfx.Attack( kind, Takes ), at, Voices * Profile.Gain( Profile.Voices ) / max( Profile.Gain( Profile.Effects ), 0.01f ) * Sfx.Loud( kind ) * 0.8f, Sfx.Voice( kind ) * (0.9f + 0.2f * Random.Float( roll + 1u )), Sfx.Carries );
				if ( kind != Horde.Spitter ) Vol.PlayAt( BaseSounds.StructureHit + Takes % BaseSounds.StructureHitCount, at, kind >= Horde.Brute ? 0.9f : 0.5f, (kind >= Horde.Brute ? 0.75f : 1f) * (0.9f + 0.2f * Random.Float( roll + 2u )), Sfx.Carries );
			}
			SwingsWas = horde.Swings;
		}
		if ( horde.Deaths != DeathsWas )
		{
			var who = horde.LastDeath;
			int kind = (int)who.w;
			if ( kind >= Horde.Brute && kind != Horde.Spitter || now - Died > 0.14f )
			{
				Died = now; Takes++;
				Vol.PlayAt( Sfx.Death( kind, Takes ), Isl.ToSbox( new Vector3( who.x, who.y + 1.2f, who.z ) ), Voices * Profile.Gain( Profile.Voices ) / max( Profile.Gain( Profile.Effects ), 0.01f ) * Sfx.Loud( kind ), Sfx.Voice( kind ) * (0.88f + 0.24f * Random.Float( roll + 3u )), Sfx.Carries * (kind == Horde.Boss ? 3f : 1f) );
			}
			DeathsWas = horde.Deaths;
		}
		if ( now >= NextGroan )
		{
			NextGroan = now + (0.5f + 2.5f * Random.Float( roll + 4u )) * (horde.Alive > 40 ? 0.5f : 1f);
			int used = max( horde.Used, 1 );
			for ( int tries = 0; tries < 8; tries++ )
			{
				int i = (int)(Random.Hash( roll, (uint)tries ) % (uint)used);
				if ( horde.State[i] != Horde.Walking && horde.State[i] != Horde.Attacking ) continue;
				var who = horde.At[i];
				int kind = horde.Kind[i];
				Takes++;
				Vol.PlayAt( Sfx.Groan( kind, Takes ), Isl.ToSbox( new Vector3( who.x, who.y + 1.5f, who.z ) ), Voices * Profile.Gain( Profile.Voices ) / max( Profile.Gain( Profile.Effects ), 0.01f ) * Sfx.Loud( kind ) * 0.75f, Sfx.Voice( kind ) * (0.85f + 0.3f * Random.Float( roll + 5u )), Sfx.Carries );
				break;
			}
		}
	}
}
