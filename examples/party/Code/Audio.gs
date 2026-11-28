using static Sandbox.Gpu.Glsl;

/// <summary>How every component makes a sound: Sfx.Flat for one heard the same everywhere, Sfx.At for one in the world.</summary>
public static class Sfx
{
	public const float Carries = 9000f;
	public static void Flat( int sound, float volume, float pitch ) { Vol.Play2D( sound, volume, pitch, 0 ); }
	public static void At( int sound, Vector3 metres, float volume, float pitch ) { Vol.PlayAt( sound, Isl.ToSbox( metres ), volume, pitch, Carries ); }
}

/// <summary>
/// The music and the air of the place: each storey's own track, faded across as the players fall from one to the
/// next, hurried in a round's last seconds (but not the office's, which carries on calmly); in the dark storey only a drone; the dance floor's song put on from its first sample the moment its round starts, whole at once and never hurried, since the floor keeps its beat; the lava floor's wound up, faster and louder, from the moment the lava begins to rise until the round ends; the pitch's, the seesaw's, the tic tac toe's, the lift's and the bell's on the diner's voice, since every voice is taken, put on from its first bar as its storey begins; the street's struck up as the winner lands; the wind of the fall; the roof's crowd.
/// </summary>
[Title( "Audio" ), Category( "Party" ), Icon( "volume_up" ), Order( 45 )]
public sealed class Audio : GpuComponent
{
	public const int MusicSlot = 8, WindSlot = 11, CrowdSlot = 12, StreetSlot = 13, OfficeSlot = 14, DroneSlot = 15, ArcadeSlot = 19, WarSlot = 5, SkySlot = 4, RaceSlot = 3, BeatSlot = 2, SkateSlot = 1, MotoSlot = 20, LavaSlot = 21, DinerSlot = 0, SoccerSlot = DinerSlot, SeesawSlot = DinerSlot, TictacSlot = DinerSlot, LiftSlot = DinerSlot, BellSlot = DinerSlot, CarouselSlot = DinerSlot, CourtSlot = DinerSlot, CueSlot = DinerSlot, AlleySlot = DinerSlot, CongaSlot = DinerSlot, HandsSlot = DinerSlot;
	[Property, Range( 0f, 1f )] public float Music { get; set; } = 0.5f;
	[Property, Range( 0f, 1f )] public float Air { get; set; } = 0.5f;
	[Property] public float Crossfade { get; set; } = 1.2f;
	[Property] public float HurrySeconds { get; set; } = 10f;

	[Local] public bool Started;
	[Local] public Vector4 Heard;   // how much of each storey's track is up
	[Local] public float Desk;      // how much of the office's track is up
	[Local] public float Gloom;     // how much of the dark storey's drone is up
	[Local] public float Tables;    // how much of the arcade's track is up
	[Local] public float March;     // how much of the war room's track is up
	[Local] public float Heat;      // how much of the lava floor's track is up
	[Local] public float Grill;     // how much of the diner's track is up
	[Local] public float Stands;    // how much of the pitch's track is up
	[Local] public float Sways;     // how much of the seesaw's track is up
	[Local] public float Thinks;    // how much of the tic tac toe's track is up
	[Local] public float Rides;     // how much of the lift's track is up
	[Local] public float Tolls;     // how much of the bell's track is up
	[Local] public float Whirls;    // how much of the carousel's track is up
	[Local] public float Rallies;   // how much of the court's track is up
	[Local] public float Racks;     // how much of eight ball's track is up
	[Local] public float Bowls;     // how much of the alley's track is up
	[Local] public float Dances;    // how much of the conga's track is up
	[Local] public float Shoots;    // how much of rock paper scissors' track is up
	[Local] public float Dirt;      // how much of the dirt track's track is up
	[Local] public float Wheels;    // how much of the skatepark's track is up
	[Local] public float Engines;   // how much of the kart hall's track is up
	[Local] public float Rotors;    // how much of the skyline's track is up
	[Local] public bool Spun;       // the dance floor's song is on
	[Local] public float SpunAt;    // the volume it was put on at
	[Local] public float Behind;    // seconds the round's clock has fallen behind the song (it stops counting a frame at a twentieth of a second, the song does not)
	[Local] public float Falling;
	[Local] public float Crowd;

	/// <summary>A sound a voice slot owns, heard the same everywhere: from its first sample, whole at once, until it ends or Sound.Stop fades it.</summary>
	[Glsl( "sgSoundInSlot({0}, {1}, vec3(0.0), {2}, {3}, 0.0, true)" )] static void PutOn( int slot, int sound, float volume, float pitch ) { }

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() ) return;
		float dt = min( Time.Delta, 0.05f ), step = dt / max( Crossfade, 0.05f );
		if ( !Started ) { Started = true; Heard = new Vector4( 1f, 0f, 0f, 0f ); }
		bool dropping = party.Phase == Party.Break || party.Phase == Party.Fall;
		bool over = party.Phase == Party.Results;
		int floor = party.Floor;
		float title = party.Phase == Party.Title ? 0.6f : 1f;
		bool crowned = over && party.Since >= party.CrownAt;
		var want = dropping ? Vector4.Zero : new Vector4( floor == Party.Roof ? title : 0f, floor == Party.Freezer ? 1f : 0f, floor == Party.Flood ? 1f : 0f, crowned ? 1f : 0f );
		float rise = crowned ? 1f : step;
		Heard = new Vector4( Heard.x + clamp( want.x - Heard.x, -step, step ), Heard.y + clamp( want.y - Heard.y, -step, step ), Heard.z + clamp( want.z - Heard.z, -step, step ), Heard.w + clamp( want.w - Heard.w, -step, rise ) );
		float hurry = party.Phase == Party.Play && floor != Party.Roof ? clamp( 1f - party.Left / max( HurrySeconds, 0.1f ), 0f, 1f ) : 0f;
		float pitch = 1f + 0.07f * hurry * hurry;
		float music = Music * Profile.Gain( Profile.Music );
		Vol.Loop2D( MusicSlot, Sounds.MusicRoof, max( Heard.x * music, 0.002f ), 1f );
		Vol.Loop2D( MusicSlot + 1, Sounds.MusicFreezer, max( Heard.y * music, 0.002f ), floor == Party.Freezer ? pitch : 1f );
		Vol.Loop2D( MusicSlot + 2, Sounds.MusicFlood, max( Heard.z * music, 0.002f ), floor == Party.Flood ? pitch : 1f );
		Desk += clamp( (floor == Party.Office && !dropping && !over ? 1f : 0f) - Desk, -step, step );
		Vol.Loop2D( OfficeSlot, Sounds.MusicDesks, max( Desk * music, 0.002f ), 1f );
		Gloom += clamp( (floor == Party.Dark && !dropping && !over ? 1f : 0f) - Gloom, -step, step );
		Vol.Loop2D( DroneSlot, Sounds.DarkDrone, max( Gloom * music * 0.8f, 0.002f ), 1f );
		Tables += clamp( (floor == Party.Arcade && !dropping && !over ? 1f : 0f) - Tables, -step, step );
		var arcade = Scene.First<Arcade>();
		Vol.Loop2D( ArcadeSlot, Sounds.MusicArcade, max( Tables * music, 0.002f ), 1f + (arcade.IsValid() && floor == Party.Arcade ? 0.035f * max( arcade.Live - 1, 0 ) : 0f) );
		March += clamp( (floor == Party.War && !dropping && !over ? 1f : 0f) - March, -step, step );
		Vol.Loop2D( WarSlot, Sounds.MusicWar, max( March * music, 0.002f ), floor == Party.War ? pitch : 1f );
		Rotors += clamp( (floor == Party.Sky && !dropping && !over ? 1f : 0f) - Rotors, -step, step );
		Vol.Loop2D( SkySlot, Sounds.MusicSky, max( Rotors * music, 0.002f ), floor == Party.Sky ? pitch : 1f );
		Engines += clamp( (floor == Party.Race && !dropping && !over ? 1f : 0f) - Engines, -step, step );
		Vol.Loop2D( RaceSlot, Sounds.MusicRace, max( Engines * music, 0.002f ), floor == Party.Race ? pitch : 1f );
		bool dancing = floor == Party.Beat && party.Phase == Party.Play;
		if ( dancing && !Spun ) { SpunAt = max( music, 0.002f ); Behind = 0f; PutOn( BeatSlot, Sounds.MusicBeat, SpunAt, 1f ); }
		else if ( dancing ) Behind += Time.Delta - max( dt, 1e-4f );
		if ( dancing && abs( music - SpunAt ) > 0.001f ) Sound.Shape( BeatSlot, music / SpunAt, 20000f );
		if ( dancing ) Vol.Tell( Sounds.MusicBeat, music, 1 );
		if ( !dancing && Spun ) Sound.Stop( BeatSlot, Crossfade * 0.5f );
		Spun = dancing;
		Wheels += clamp( (floor == Party.Skate && !dropping && !over ? 1f : 0f) - Wheels, -step, step );
		Vol.Loop2D( SkateSlot, Sounds.MusicSkate, max( Wheels * music, 0.002f ), floor == Party.Skate ? pitch : 1f );
		Dirt += clamp( (floor == Party.Moto && !dropping && !over ? 1f : 0f) - Dirt, -step, step );
		Vol.Loop2D( MotoSlot, Sounds.MusicMoto, max( Dirt * music, 0.002f ), floor == Party.Moto ? pitch : 1f );
		Heat += clamp( (floor == Party.Lava && !dropping && !over ? 1f : 0f) - Heat, -step, step );
		var lava = Scene.First<Lava>();
		float wound = lava.IsValid() && floor == Party.Lava && party.Phase == Party.Play && lava.Rising ? clamp( (lava.Elapsed - lava.RoseElapsed) / max( lava.Span, 1f ), 0f, 1f ) : 0f;
		Vol.Loop2D( LavaSlot, Sounds.MusicLava, max( Heat * music * (1f + 0.25f * wound), 0.002f ), floor == Party.Lava ? 1f + 0.06f * wound + 0.05f * hurry * hurry : 1f );
		Grill += clamp( (floor == Party.Diner && !dropping && !over ? 1f : 0f) - Grill, -step, step );
		Stands += clamp( (floor == Party.Soccer && !dropping && !over ? 1f : 0f) - Stands, -step, step );
		Sways += clamp( (floor == Party.Seesaw && !dropping && !over ? 1f : 0f) - Sways, -step, step );
		Thinks += clamp( (floor == Party.Tictac && !dropping && !over ? 1f : 0f) - Thinks, -step, step );
		Rides += clamp( (floor == Party.Lift && !dropping && !over ? 1f : 0f) - Rides, -step, step );
		Tolls += clamp( (floor == Party.Bell && !dropping && !over ? 1f : 0f) - Tolls, -step, step );
		Whirls += clamp( (floor == Party.Carousel && !dropping && !over ? 1f : 0f) - Whirls, -step, step );
		Rallies += clamp( (floor == Party.Court && !dropping && !over ? 1f : 0f) - Rallies, -step, step );
		Racks += clamp( (floor == Party.Cue && !dropping && !over ? 1f : 0f) - Racks, -step, step );
		Bowls += clamp( (floor == Party.Alley && !dropping && !over ? 1f : 0f) - Bowls, -step, step );
		Dances += clamp( (floor == Party.Conga && !dropping && !over ? 1f : 0f) - Dances, -step, step );
		Shoots += clamp( (floor == Party.Hands && !dropping && !over ? 1f : 0f) - Shoots, -step, step );
		if ( floor == Party.Hands ) Vol.Loop2D( HandsSlot, Sounds.MusicHands, max( Shoots * music, 0.002f ), pitch );
		else if ( floor == Party.Conga ) Vol.Loop2D( CongaSlot, Sounds.MusicConga, max( Dances * music, 0.002f ), pitch );
		else if ( floor == Party.Alley ) Vol.Loop2D( AlleySlot, Sounds.MusicAlley, max( Bowls * music, 0.002f ), pitch );
		else if ( floor == Party.Cue ) Vol.Loop2D( CueSlot, Sounds.MusicCue, max( Racks * music, 0.002f ), pitch );
		else if ( floor == Party.Court ) Vol.Loop2D( CourtSlot, Sounds.MusicCourt, max( Rallies * music, 0.002f ), pitch );
		else if ( floor == Party.Carousel ) Vol.Loop2D( CarouselSlot, Sounds.MusicCarousel, max( Whirls * music, 0.002f ), pitch );
		else if ( floor == Party.Bell ) Vol.Loop2D( BellSlot, Sounds.MusicBell, max( Tolls * music, 0.002f ), pitch );
		else if ( floor == Party.Lift ) Vol.Loop2D( LiftSlot, Sounds.MusicLift, max( Rides * music, 0.002f ), pitch );
		else if ( floor == Party.Tictac ) Vol.Loop2D( TictacSlot, Sounds.MusicTictac, max( Thinks * music, 0.002f ), pitch );
		else if ( floor == Party.Seesaw ) Vol.Loop2D( SeesawSlot, Sounds.MusicSeesaw, max( Sways * music, 0.002f ), pitch );
		else if ( floor == Party.Soccer ) Vol.Loop2D( SoccerSlot, Sounds.MusicSoccer, max( Stands * music, 0.002f ), pitch );
		else Vol.Loop2D( DinerSlot, Sounds.MusicDiner, max( Grill * music, 0.002f ), floor == Party.Diner ? pitch : 1f );
		Vol.Loop2D( StreetSlot, Sounds.MusicStreet, max( Heard.w * music, 0.002f ), 1f );

		Falling += clamp( (party.Phase == Party.Fall ? 1f : 0f) - Falling, -dt * 2.5f, dt * 4f );
		Crowd += clamp( (floor == Party.Roof && !dropping ? 1f : 0f) - Crowd, -dt * 3f, dt * 0.8f );
		float air = Air * Profile.Gain( Profile.Ambience );
		Vol.Loop2D( WindSlot, Sounds.Wind, max( Falling * air * 1.4f, 0.002f ), 0.85f + 0.4f * Falling );
		Vol.Loop2D( CrowdSlot, Sounds.CrowdMurmur, max( Crowd * air * 0.7f, 0.002f ), 1f );
	}
}
