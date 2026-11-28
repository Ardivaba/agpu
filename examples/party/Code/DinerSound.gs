using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the diner sounds like, heard from Diner's ledgers and never written into its rules. Every event of the ring
/// is a sound: a layer landing as what it is (a bun's padded thump, a patty's slap, a cheese's flap, a lettuce's
/// rustle), taken up, let go, put on a plate a note higher for every layer under it, pried away with a snap, and the
/// order-up bell with a cheer for the first whole burger. A falling layer whistles down to its landing. Whoever plays
/// hears their own whole and dry and a rival's in the world, raised for how far off the camera stands and still lower.
/// Four voices go round: the scrape of the layer whoever plays drags, the strain of a pry that rises with it, the
/// timer alarm while somebody pries the plate of whoever plays, and the kitchen behind it all.
/// </summary>
[Title( "Diner Sound" ), Category( "Party" ), Icon( "campaign" ), Order( 30 )]
public sealed class DinerSound : GpuComponent
{
	public const int DragVoice = 16, StrainVoice = 17, AlarmVoice = 6, KitchenVoice = 7;
	/// <summary>Metres from the camera within which a sound in the world is whole (Sfx.Carries), metres from whoever plays within which a landing is loud, and how long before a layer lands its whistle starts.</summary>
	public const float Whole = Sfx.Carries * 0.05f * Isl.Inch, Hears = 9f, WhistleAhead = 0.95f;
	/// <summary>The rehearsal: seconds before its first sound, how many places a pass has, and the places at which the scrape, the strain, the alarm and the bare kitchen begin.</summary>
	public const float TestLead = 2f;
	public const int TestPass = 18, TestDrag = 36, TestStrain = 38, TestAlarm = 41, TestBare = 44;
	/// <summary>What a layer put on a plate is pitched by, bottom bun first: up a pentatonic scale to the octave.</summary>
	public static readonly float[] Rise = { 0.8f, 0.9f, 1f, 1.2f, 1.6f };

	/// <summary>For pictures: instead of the round's events, every sound in turn, one each this many seconds (0: off): a whistle, the five landings, a layer taken up, let go, the five placings, a pry won, a pry lost, the bell, first as whoever plays and then as a rival; then the scrape, the strain as it rises, the alarm as it rises, and the kitchen alone.</summary>
	[Property] public float TestEvery { get; set; }

	[Local] public int Round;
	[Local] public int Handled;     // events of the ring already heard
	[Local] public int Cue;         // the rehearsal's place + 1
	[Local] public float Then;      // Clock a frame ago
	[Local] public float Away;      // what a rival's sound is raised by, for how far off the camera stands
	[Local] public float Drag;      // how much of the scrape is up
	[Local] public float Strain;    // how much of the strain is up
	[Local] public float Taut;      // how far the pry it is heard for has come
	[Local] public float Alarm;     // how much of the alarm is up
	[Local] public float Kitchen;   // how much of the kitchen is up

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	static int LandOf( int kind ) => kind == Diner.Patty ? Sounds.DinerPatty : kind == Diner.Cheese ? Sounds.DinerCheese : kind == Diner.Lettuce ? Sounds.DinerLettuce : Sounds.DinerBun;
	static float LandPitch( int kind ) => kind == Diner.BunBottom ? 0.92f : kind == Diner.BunTop ? 1.1f : 1f;
	/// <summary>A little way up or down, -1..1, another at every moment and for every seat: so that no sound is twice the same.</summary>
	static float Vary( int k, float now ) => Random.Float( Random.Hash( (uint)(now * 60f), (uint)(k * 31 + 7) ) ) * 2f - 1f;
	static bool Plays( Party party, int k ) => k >= 0 && k < party.Players && party.Bot[k] == 0;
	Vector3 World( Party party, Vector2 at, float up ) => new Vector3( at.x, party.Ground + up, at.y );
	/// <summary>How near whoever plays stands to a spot, 0..1.</summary>
	static float Near( Party party, Vector2 at )
	{
		float near = 0f;
		for ( int k = 0; k < party.Players; k++ )
			if ( party.Bot[k] == 0 && party.State[k] == Party.Alive ) near = max( near, 1f - length( Flat( party.At[k] ) - at ) / Hears );
		return clamp( near, 0f, 1f );
	}
	/// <summary>A sound of seat k's: whole and dry for whoever plays (`mine`), in the world and lower for a rival (`theirs`, 0: not at all), as loud however far off the camera stands.</summary>
	void Says( Party party, int k, int sound, Vector2 at, float mine, float theirs, float pitch )
	{
		if ( Plays( party, k ) ) Sfx.Flat( sound, mine, pitch );
		else if ( theirs > 0f ) Sfx.At( sound, World( party, at, 1f ), theirs * Away, pitch );
	}

	void Whistles( Party party, int kind, Vector2 at, float now )
	{
		Sfx.At( Sounds.DinerFall, World( party, at, 3f ), (0.15f + 0.2f * Near( party, at )) * Away, 1.12f - 0.05f * kind + 0.03f * Vary( kind, now ) );
	}

	void Heard( Party party, int what, int seat, int other, int kind, Vector2 at, float now )
	{
		float vary = Vary( seat + kind * 3, now );
		bool rival = !Plays( party, seat );
		if ( what == Diner.Landed )
		{
			float near = Near( party, at ), pitch = LandPitch( kind ) + 0.04f * vary;
			bool struck = near > 1f - (Diner.Wide * 0.5f + Party.Reach) / Hears, bun = kind == Diner.BunBottom || kind == Diner.BunTop;
			if ( struck ) Sfx.Flat( LandOf( kind ), 1f, pitch );
			else Sfx.At( LandOf( kind ), World( party, at, 0.5f ), (0.5f + 0.5f * near) * Away, pitch );
			if ( !bun && struck ) Sfx.Flat( Sounds.DinerBun, 0.45f, 0.8f );
			else if ( !bun ) Sfx.At( Sounds.DinerBun, World( party, at, 0.5f ), (0.2f + 0.2f * near) * Away, 0.8f );
		}
		else if ( what == Diner.Grabbed ) Says( party, seat, Sounds.DinerGrab, at, 1f, 0.6f, (rival ? 0.92f + 0.03f * seat : 1f) + 0.05f * vary );
		else if ( what == Diner.Dropped ) Says( party, seat, LandOf( kind ), at, 0.5f, 0.22f, LandPitch( kind ) * 1.3f + 0.05f * vary );
		else if ( what == Diner.Placed )
		{
			Says( party, seat, Sounds.DinerPlace, at, 1.3f, kind >= Diner.Lettuce ? 1.4f : 0.9f, Rise[clamp( kind, 0, Diner.Layers - 1 )] );
			Says( party, seat, LandOf( kind ), at, 0.5f, 0.3f, LandPitch( kind ) * 1.15f );
		}
		else if ( what == Diner.Prying )
		{
			if ( Plays( party, other ) ) Sfx.Flat( Sounds.TileWarn, 0.7f, 1.2f );
		}
		else if ( what == Diner.Pried )
		{
			if ( Plays( party, other ) ) { Sfx.Flat( Sounds.DinerSnap, 0.9f, 0.88f ); Sfx.Flat( Sounds.CrowdOoh, 0.45f, 1.1f ); }
			else Says( party, seat, Sounds.DinerSnap, at, 0.85f, 0.9f, 1.05f + 0.04f * vary );
			if ( !rival ) Sfx.Flat( Sounds.DinerGrab, 0.5f, 1.1f );
		}
		else if ( what == Diner.Finished )
		{
			Sfx.Flat( Sounds.DinerBell, rival ? 0.65f : 0.9f, 1f );
			Sfx.Flat( Sounds.DinerCheer, rival ? 0.35f : 0.7f, rival ? 0.94f : 1f );
		}
	}

	void Rehearse( Party party, float now )
	{
		int cue = (int)floor( (party.Since - TestLead) / max( TestEvery, 0.1f ) );
		if ( party.Since < TestLead || cue == Cue - 1 ) return;
		Cue = cue + 1;
		int pass = cue / TestPass, c = cue % TestPass;
		if ( pass > 1 ) return;
		int me = 0, bot = 1;
		for ( int k = party.Players - 1; k >= 0; k-- ) { if ( party.Bot[k] == 0 ) me = k; else bot = k; }
		int seat = pass == 0 ? me : bot, other = pass == 0 ? bot : (bot + 1) % party.Players;
		var at = pass == 0 ? Flat( party.At[me] ) : Diner.Plate( bot );
		if ( c == 0 ) Whistles( party, 0, at, now );
		else if ( c <= 5 ) Heard( party, Diner.Landed, -1, -1, c - 1, at, now );
		else if ( c == 6 ) Heard( party, Diner.Grabbed, seat, -1, Diner.Patty, at, now );
		else if ( c == 7 ) Heard( party, Diner.Dropped, seat, -1, Diner.Patty, at, now );
		else if ( c <= 12 ) Heard( party, Diner.Placed, seat, -1, c - 8, at, now );
		else if ( c == 13 ) Heard( party, Diner.Pried, seat, other, Diner.Cheese, at, now );
		else if ( c == 14 ) Heard( party, Diner.Pried, other, seat, Diner.Cheese, at, now );
		else if ( c == 15 ) Heard( party, Diner.Finished, seat, -1, Diner.BunTop, at, now );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var diner = Scene.First<Diner>();
		if ( !party.IsValid() || !party.Started || !diner.IsValid() || party.Floor != Party.Diner ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		var camera = Scene.First<PartyCamera>();
		Away = camera.IsValid() ? clamp( camera.Distance / Whole, 1f, 6f ) : 3f;
		bool testing = TestEvery > 0f, live = party.Phase == Party.Play && !diner.Ended;
		float drag = 0f, strain = 0f, taut = 0f, alarm = 0f;
		if ( testing )
		{
			Rehearse( party, now );
			float place = (party.Since - TestLead) / max( TestEvery, 0.1f );
			if ( place >= TestDrag && place < TestStrain ) drag = 0.6f;
			if ( place >= TestStrain && place < TestAlarm ) { taut = (place - TestStrain) / (TestAlarm - TestStrain); strain = 0.6f + 0.6f * taut; }
			if ( place >= TestAlarm && place < TestBare ) { taut = (place - TestAlarm) / (TestBare - TestAlarm); strain = 0.4f + 0.4f * taut; alarm = 0.8f + 0.4f * taut; }
		}
		else
		{
			int next = diner.EventNext;
			if ( diner.Round != Round || next < Handled ) { Round = diner.Round; Handled = 0; }
			int from = max( Handled, next - Diner.Events );
			for ( int e = 0; e < Diner.Events; e++ )
			{
				int n = from + e;
				if ( n >= next ) continue;
				var was = diner.Event[n % Diner.Events]; var its = diner.EventIs[n % Diner.Events];
				Heard( party, (int)was.w, (int)its.x, (int)its.z, (int)its.w, new Vector2( was.x, was.y ), now );
			}
			Handled = next;
			for ( int i = 0; i < Diner.Pieces; i++ )
			{
				if ( (int)diner.Piece[i].w != Diner.Falling ) continue;
				float left = diner.PieceIs[i].z - now;
				if ( left <= WhistleAhead && left + (now - Then) > WhistleAhead ) Whistles( party, Diner.KindOf( i ), new Vector2( diner.Piece[i].x, diner.Piece[i].y ), now );
			}
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( !live || party.State[k] != Party.Alive ) continue;
				bool mine = party.Bot[k] == 0;
				int robs = (int)diner.Pry[k].x - 1;
				float come = diner.Pry[k].y;
				if ( mine && diner.Holds[k] != 0 ) drag = max( drag, 0.1f + 0.5f * clamp( length( Flat( party.Go[k] ) ) / 2.5f, 0f, 1f ) );
				if ( robs < 0 ) continue;
				if ( Plays( party, robs ) ) { alarm = max( alarm, 0.8f + 0.4f * come ); strain = max( strain, 0.4f + 0.4f * come ); taut = max( taut, come ); }
				else if ( mine ) { strain = max( strain, 0.6f + 0.6f * come ); taut = max( taut, come ); }
				else if ( strain < 0.2f ) { strain = 0.12f + 0.1f * come; taut = come; }
			}
		}
		Then = now;
		var audio = Scene.First<Audio>();
		bool open = party.Phase == Party.Intro || party.Phase == Party.Play;
		float gain = Profile.Gain( Profile.Effects ), air = (audio.IsValid() ? audio.Air : 0.5f) * Profile.Gain( Profile.Ambience );
		Drag = mix( Drag, drag, 1f - exp( -(drag > Drag ? 14f : 9f) * dt ) );
		Strain = mix( Strain, strain, 1f - exp( -(strain > Strain ? 10f : 14f) * dt ) );
		Alarm = mix( Alarm, alarm, 1f - exp( -(alarm > Alarm ? 24f : 14f) * dt ) );
		Taut = strain > 0f ? taut : Taut;
		Kitchen = mix( Kitchen, open ? 1f : 0f, 1f - exp( -(open ? 1.5f : 4f) * dt ) );
		Vol.Loop2D( DragVoice, Sounds.DinerDrag, max( Drag * gain, 0.002f ), 0.85f + 0.4f * Drag );
		Vol.Loop2D( StrainVoice, Sounds.DinerStrain, max( Strain * gain, 0.002f ), 0.85f + 0.5f * Taut );
		Vol.Loop2D( AlarmVoice, Sounds.DinerAlarm, max( Alarm * gain, 0.002f ), 1f + 0.25f * Taut );
		Vol.Loop2D( KitchenVoice, Sounds.DinerKitchen, max( Kitchen * air * 0.5f, 0.002f ), 1f );
	}
}
