/// <summary>
/// The water's GPU block (Code/Rooms/flood_water.glsl), as GPU# sees it: every member is that file's GLSL function or
/// macro of the same name, reading or writing the same sg_state words the compute passes simulate in.
/// </summary>
[GlslBuiltins, Include( "Code/Rooms/flood_water.glsl" )]
public static class Fw
{
	public static int FW_H_POUR => 0;
	public static int FW_H_MAXS => 0;
	public static int FW_H_KE => 0;
	public static int FW_H_VOL => 0;
	public static int FW_H_LEVEL => 0;
	public static int FW_H_FOAM => 0;
	public static int FW_H_SPRAY => 0;
	public static float FW_HALF => 0;
	public static float FW_FLOOR => 0;
	public static bool fwReady() => false;
	public static int fwBodyCount() => 0;
	public static int fwBodyAt( int k ) => 0;
	public static float fwStat( int k ) => 0;
	public static float fwWorldSurface( Vector3 p ) => 0;
	public static Vector3 fwWorldVelocity( Vector3 p ) => default;
	public static Vector4 fwSample( Vector2 local ) => default;
	public static Vector4 fwSplatAt( Vector2 uv ) => default;
	public static Vector4 fwSplatSoft( Vector2 uv ) => default;
	public static float fwCaustic( Vector2 local ) => 0;
	public static Vector4 fwSplash( int k ) => default;
	public static int fwSplashCount() => 0;
	public static float fwTorrentRadius( float localZ ) => 0;
	public static float fwTorrentSpeed( float localZ ) => 0;
	public static Vector2 fwTorrentAxis( float localZ ) => default;
	public static Vector3 fwTorrentFoot() => default;
	public static void fwControlPuzzle( Vector2 jet, Vector2 pocket, float pocketHalf, float pocketCap ) { }
	public static void fwSleep() { }
	public static void fwReset() { }
	public static void fwControl( Vector3 centre, float pour, float drain, float clock, float gravity, float hatch, float stream ) { }
}

public enum FloodStage { Dry, Opening, Pouring, Full, Draining, Drained }

/// <summary>
/// Room 2, The Flood, the puzzle "Air" (PUZZLES.md 2): 2 s after you walk in the ceiling hatch opens on a torrent, and
/// it doesn't stop. The room fills to 335 in (49 in of air under the ceiling) in about 75 s, slowing above 150 in, then
/// tops up until the air is gone at about 95 s. The exit is locked. The RELEASE valve is high on the exit wall, 250 in up:
/// you can't climb to it, the water has to lift you. Float up beside it and punch it (within 60 in): the floor hatch
/// opens, the room drains in about 15 s, the exit unlocks. Wait too long and the ceiling holds your head under the last
/// of the air: Breath fills and you drown (DeathCause 1, or 2 under the torrent). Peril follows Breath from 0.3, the
/// screen's edge closes in blue from 0.4, and a death empties the room (OnReset) and starts the pour again.
/// Narrator: Tell() at 120 in of water (F-RISE; WaterLevel), Moment() when he first floats within 150 in of the valve
/// (F-VALVE), EvA on the first float, EvD on the solve, Progress = the water's climb to the valve.
/// Balls and crates float, bob or sink, and splash as they drop in. The water is a real simulation on the GPU, a 128 x 128
/// shallow water grid with 32k spray drops, run by the room's compute passes (Code/Rooms/fw_*.glsl) in one block of
/// GPU memory (Code/Rooms/flood_water.glsl). This component steers it and reads it in place:
///
///   OnShowTick       the pour and the drain (writes the block's controls)
///   OnPhysicsStep    buoyancy, drag and the torrent's weight on every body in the room, inside the GPU solver
///   [Draw] screen    the surface: refraction of the room behind, Fresnel reflection, deep water darker teal,
///                    foam, caustics on the floor, the torrent itself, the spray, and the view from under water
///   OnShowTick       the recorded torrent and underwater beds, the splashes by impact energy (from the GPU's ring)
///   (no OnAudio: the beds are looping recorded voices, the splashes recorded one-shots placed in the room)
///
/// The fluid, the physics bodies, the renderer and the audio all read the same sg_state words each frame: nothing is
/// read back to the CPU or copied between them.
/// </summary>
[Title( "The Flood" ), Category( "Hypercube" ), Icon( "water" ), Order( 20 )]   // after the Visitor: OnShowFrame moves his camera
public sealed class Flood : RoomShow
{
	public const float Water = 0.016387f;                                        // water density (kg per cubic inch)
	static readonly Vector3 Sigma = new Vector3( 0.034f, 0.0105f, 0.0125f );   // absorption per inch: deep = dark teal
	static readonly Vector3 Murk = new Vector3( 0.004f, 0.026f, 0.024f );      // what the water scatters back

	// ---- the puzzle (PUZZLES.md 2, "Air"): the room fills almost to the ceiling; float up with it and punch the RELEASE
	// valve high on the exit wall before the air runs out
	public const int CauseDrown = 1, CauseTorrent = 2;      // DeathCause: drowned in the last of the air / under the torrent
	public const float ValveUp = 250, ValveRadius = 20, Reach = 60;   // the valve's height over the floor, its wheel, a punch's reach
	public const float FillDepth = 335, TopDepth = 382;   // (mean over the room: the pocket's 72 in square stands lower; the rest is at the ceiling)
	/// <summary>Turn 1: the false stop at chest height, StopSeconds of drips, then the pour back at Harder times the rate.</summary>
	public const float StopLevel = 110, StopSeconds = 4, Harder = 1.5f;
	protected override float BuildBed => 0.85f;
	/// <summary>
	/// The fill rate (cubic inches per second): fast to the valve's height (about 30 s), slower to FillDepth (49 in of air,
	/// about 60 s), then a slow top-up that takes the last of the air by about 85 s. After a death it refills at 3x to 60
	/// in under where he died, so the moment that killed him is back within about 15 s (PUZZLE_RESEARCH.md).
	/// </summary>
	public const float FastPour = 1250000, MidPour = 400000, TopPour = 300000;
	/// <summary>The torrent leaves the hatch with this sideways speed towards the exit wall (in/s): its foot lands just in
	/// front of the valve, so floating straight up under the valve gets him driven down. Rise in the corner, swim across.</summary>
	public const float Jet = 300;
	/// <summary>The air pocket in the top corner by the exit wall: 72 in square, the water held 49 in under the ceiling.</summary>
	public const float PocketHalf = 36, PocketCap = 335;

	[State] public FloodStage Phase;
	[State] public float PhaseTime;
	[State] public float CeilingHatch, FloorHatch;           // 0..1, what the room's ceiling and floor hatches should do
	[State] public float Pour;                                // cubic inches per second through the ceiling hatch
	/// <summary>How deep the water stands (mean, inches over the floor): the narrator's F-RISE at 120 (also Tell()).</summary>
	[State] public float WaterLevel;
	[State] bool Floated;                                     // EvA raised for this flood
	[State] bool Risen;                                       // Tell() when the pour comes back after the false stop (F-RISE)
	[State] public float StopAt = -100;                       // turn 1 (PACING.md 4): the pour stopped at StopLevel ...
	[State] public bool Restarted;                            // ... and came back 4 s later, harder (Raise( EvB ) for F-RISE)
	[State] bool SawValve;                                    // Moment() when he first floats within 150 in of the valve (F-VALVE)
	[State] bool Topped;                                      // the room is full: the pour is over, the ceiling hatch shut
	[State] public float ValveTurn;                           // 0..1, the wheel turning open after the punch
	[State] public float ValveHitAt = -100;                   // when the punch reached it
	[State] int BreathTold;                                   // the breath tells already given (0.4, 0.6, 0.8)
	[State] int SplashSeen;                                   // splash events already played (the GPU ring's count)
	[State] public float DiedLevel;                           // how high the water stood when he last drowned here
	[State] float RefillTo;                                   // after a death: refill at 3x up to here
	[State] public int NudgeTier = -1;                        // OnNudge: 0 the valve glows harder, 2 a trail of bubbles to it
	[State] float ThudAt = -100, DrainSoundAt = -100, DripAt;
	// ---- the camera at the surface: it never sits in the band where the waves cross the lens (see OnShowFrame)
	const float Band = 4, Down = 4, Up = 2;                  // the view keeps Band in clear of the water; it goes under once the
	                                                          // eye is Down in under, back up once Up in over (a floating eye rides ~6 in over)
	[Local] public bool EyeBelow;                             // this machine's camera is under the water (with hysteresis)
	[Local] float EyeSurf;                                    // the surface round the camera, smoothed over ~0.1 s
	[Local] bool EyeSurfOk;
	[Local] public float CrossAt = -100;                      // the camera crossed the surface (Time.Now) ...
	[Local] public float CrossDir;
	[Local] float CrossSoundAt = -100;                            // ... going up (+1, surfacing) or down (-1)
	[Local] float SplashAt = -100;                            // the last splash played (at most one every 0.25 s)
	[Local] float Under;                                      // this machine's camera is under the water (0..1, eased)

	public float Gravity => Room.G;
	public float Volume => Fw.fwStat( Fw.FW_H_VOL );
	public float Level => Fw.fwStat( Fw.FW_H_LEVEL );
	int ExitFace => Room.Next >= 0 && Room.Next < 4 ? Room.Next : 1;
	/// <summary>Along the exit wall, to the pocket's side.</summary>
	Vector3 Across => Vector3.Up.Cross( Room.Faces[ExitFace] );
	/// <summary>The air pocket's centre (room xy): the top corner of the exit wall, on the Across side.</summary>
	public Vector2 Pocket => (Room.Faces[ExitFace] * (Half - PocketHalf) + Across * (Half - PocketHalf)).xy;
	/// <summary>The wall the valve is on faces into the room along this.</summary>
	public Vector3 ValveNormal => -Room.Faces[ExitFace];
	/// <summary>The valve's centre on the exit wall (world), ValveUp over the floor.</summary>
	public Vector3 ValveAt => WorldPosition + Room.Faces[ExitFace] * (Half - 1) + Vector3.Up * (ValveUp - Half);

	protected override void OnWake() => Restart();

	/// <summary>Put the room back: empty in one tick, the pour again 2 s after he is in (PUZZLES.md 2, Reset; nothing kept).</summary>
	void Restart()
	{
		Phase = FloodStage.Dry;
		PhaseTime = 0;
		Pour = 0;
		CeilingHatch = FloorHatch = 0;
		Floated = Risen = Topped = false;
		// the false stop is the first visit's lesson: after a death the room refills straight through it
		StopAt = -100;
		Restarted = DeathsHere > 0;
		BreathTold = 0;
		WaterLevel = 0;
		// (never past the valve's reach: above it the wheel can't be got at, and the retry would be lost before it began)
		RefillTo = DiedLevel > 0 ? MathX.Clamp( DiedLevel - 60, 0, ValveUp - 50 ) : 0;
		Fw.fwReset();                                         // the passes clear the block on their next tick
	}

	protected override void OnReset() => Restart();

	protected override void OnSleep()
	{
		Pour = 0;
		CeilingHatch = FloorHatch = 0;
		Fw.fwSleep();                                         // the passes stop: the room costs a dispatch per pass
	}

	protected override void OnShowTick()
	{
		float dt = Time.Delta;
		PhaseTime += dt;
		WaterLevel = Level;
		Peril = 0;
		foreach ( var v in Scene.All<Visitor>() )
		{
			if ( !v.Alive || !Inside( v.Centre ) ) continue;
			if ( !Floated && v.Swimming )
			{
				Floated = true;                                                                          // the first float
				Raise( EvA );
				Sfx.At( Sfx.SplashBig, (uint)EventCount[EvA], v.Centre, Sfx.Duck( Duck ) );
			}
			// the air runs out: Peril follows his breath from 0.3 (8 s before the end); the tells mark 0.4, 0.6 and 0.8
			if ( v.Breath > 0.3f ) Peril = MathF.Max( Peril, v.Breath );
			int tell = v.Breath > 0.8f ? 3 : v.Breath > 0.6f ? 2 : v.Breath > 0.4f ? 1 : 0;
			if ( tell > BreathTold )
			{
				BreathTold = tell;
				if ( tell == 1 ) Tell();
				Sfx.At( Sfx.Bubbles, (uint)(DeathsHere * 4 + tell), v.Eye, (0.4f + 0.2f * tell) * Sfx.Duck( Duck ) );   // air escaping
			}
			if ( v.Breath < 0.2f ) BreathTold = 0;
			if ( !Solved && !SawValve && v.Swimming && v.Eye.Distance( ValveAt ) < 150 ) { SawValve = true; Moment(); }
			// drowned: a moment before the visitor's own limit, so the room counts it (Deaths, DeathsHere, DeathCause)
			if ( v.Breath > 0.97f )
			{
				var l = Local( v.Centre );
				bool torrent = Fw.fwTorrentRadius( l.z ) + 20 > (l.WithZ( 0 ).xy - Fw.fwTorrentAxis( l.z )).Length;
				DiedLevel = WaterLevel;
				KillVisitor( v, Vector3.Up * 20 * Visitor.Mass, torrent ? CauseTorrent : CauseDrown );
			}
			// the valve: a punch that reaches the wheel (from within 60 in) releases the drain and the exit
			if ( !Solved && Players.Input( v.Slot ).Pressed( "Attack1" ) )
			{
				if ( Punches( v.Eye, v.Forward, Reach ) )
				{
					ValveHitAt = Time.Now;
					// the solve stack (PACING.md 6.3): the wheel turns, its clunk, Solved's chime (Solve), the drain's roar
					Sfx.At( Sfx.Valve, Sfx.Tick, ValveAt, 1 );
					Sfx.At( Sfx.ValveThud, Sfx.Tick + 2, ValveAt, 0.8f );
					Sfx.At( Sfx.Drain, Sfx.Tick + 1, Floor, 0.8f * Sfx.Duck( Duck ) );
					DrainSoundAt = Time.Now;
					Solve();
				}
				else if ( Punches( v.Eye, v.Forward, 400 ) && Time.Now > ThudAt + 0.4f )
				{
					ThudAt = Time.Now;                                                                   // aimed right, not close enough
					Sfx.At( Sfx.ValveThud, Sfx.Tick, ValveAt, 0.5f );
				}
			}
		}

		if ( Solved && Phase != FloodStage.Draining && Phase != FloodStage.Drained ) Next( WaterLevel > 0.3f ? FloodStage.Draining : FloodStage.Drained );
		else if ( Phase == FloodStage.Dry && Engaged && Time.Now > EngagedAt + 2 ) Next( FloodStage.Opening );   // E + 2 (PACING.md)
		else if ( Phase == FloodStage.Opening && PhaseTime > 0.7f ) Next( FloodStage.Pouring );
		else if ( Phase == FloodStage.Draining && PhaseTime > 2 && WaterLevel < 0.3f ) Next( FloodStage.Drained );

		// the pour: fast to 150 in, half that to 335 (time to think), then a slow top-up that closes the air gap by ~95 s
		// turn 1 (PACING.md 4): at chest height the pour sputters out over a second and the surface settles; 4 s of drips;
		// then the ceiling hatch slams wide and the pour comes back at 1.5x (F-RISE: "It's not stopping this time.")
		if ( Phase == FloodStage.Pouring && !Restarted && StopAt < 0 && WaterLevel >= StopLevel ) StopAt = Time.Now;
		bool stopped = StopAt > 0 && !Restarted;
		if ( stopped && Time.Now > StopAt + StopSeconds )
		{
			Restarted = true;
			if ( !Risen ) { Risen = true; Tell(); Raise( EvB ); }
			Sfx.At( Sfx.HatchOpen, Sfx.Tick, WorldPosition + Vector3.Up * Half, 1 );
			Sfx.At( Sfx.SplashBig, Sfx.Tick + 1, Floor + Vector3.Up * WaterLevel, Sfx.Duck( Duck ) );
		}
		if ( stopped && Time.Now > DripAt )
		{
			DripAt = Time.Now + 0.8f + 0.9f * Random.Float( Random.Hash( Sfx.Tick, 77u ) );            // the last of it dripping
			Sfx.At( Sfx.Splash, Sfx.Tick, WorldPosition + new Vector3( Random.Float( Sfx.Tick, -30, 30 ), Random.Float( Sfx.Tick + 3, -30, 30 ), WaterLevel - Half ), 0.12f );
		}
		float want = 0;
		if ( Phase == FloodStage.Pouring && WaterLevel < TopDepth && !stopped && !Topped )
		{
			float rate = WaterLevel < RefillTo ? FastPour * 3 : WaterLevel < ValveUp ? FastPour : WaterLevel < FillDepth ? MidPour : TopPour;
			if ( Restarted ) rate *= Harder;
			want = rate * MathX.SmoothStep( 0, 1.2f, PhaseTime );
		}
		if ( Phase == FloodStage.Draining && WaterLevel > 20 && Time.Now > DrainSoundAt + 3.5f )
		{
			DrainSoundAt = Time.Now;                                                                     // the drain keeps gulping
			Sfx.At( Sfx.Drain, Sfx.Tick, Floor, MathX.Clamp( WaterLevel / 200, 0.25f, 0.8f ) * Sfx.Duck( Duck ) );
		}
		Pour = Pour.LerpTo( want, 1 - MathF.Exp( -dt * (want > Pour ? 3 : 6) ) );
		if ( Pour < 50 ) Pour = want > 0 ? Pour : 0;
		// once the room is full the ceiling hatch shuts: its tunnel would otherwise be a breath of air above the lid
		if ( Phase == FloodStage.Pouring && WaterLevel >= TopDepth - 1 ) Topped = true;
		bool topped = Topped && Phase == FloodStage.Pouring;
		float hatchWant = (Phase == FloodStage.Opening || Phase == FloodStage.Pouring) && !topped ? (stopped ? 0.35f : 1) : 0;
		CeilingHatch = CeilingHatch.Approach( hatchWant, dt * (hatchWant > CeilingHatch && Restarted ? 6 : 1.5f) );
		FloorHatch = FloorHatch.Approach( Phase == FloodStage.Draining ? 1 : 0, dt * 0.8f );
		ValveTurn = ValveTurn.Approach( Solved ? 1 : 0, dt * 0.7f );
		Progress = Solved ? 1 : MathX.Clamp( WaterLevel / (ValveUp - 50), 0, 1 ) * 0.8f + (SawValve ? 0.1f : 0);
		// the shell opens the ceiling hatch (face 5) to pour and the floor hatch (face 4) to drain
		OpenHatch( 5, hatchWant );
		OpenHatch( 4, Phase == FloodStage.Draining ? 1 : 0 );
		float hatch = CeilingHatch;            // the pour waits for the doors (Opening: 0.7 s; they open in 0.4)
		float stream = MathF.Max( 40, Pour / (9216 * MathF.Max( hatch, 0.05f )) );
		Fw.fwControl( WorldPosition, Pour, FloorHatch, Time.Now, Gravity, hatch, stream );
		Fw.fwControlPuzzle( Room.Faces[ExitFace].xy * Jet, Pocket, PocketHalf, PocketCap );
		Sounds( FastPour * 0.6f );
	}

	/// <summary>A punch from eye along dir reaches the valve's wheel: the ray meets the wall within Reach, on the wheel.</summary>
	public bool Punches( Vector3 eye, Vector3 dir, float reach )
	{
		var n = ValveNormal;
		float into = -dir.Dot( n );
		if ( into <= 0.05f ) return false;
		float t = (eye - ValveAt).Dot( n ) / into;
		if ( t < 0 || t > reach ) return false;
		return (eye + dir * t - ValveAt).Length < ValveRadius + 10;      // a little slack round the wheel
	}

	void Next( FloodStage s ) { Phase = s; PhaseTime = 0; }

	/// <summary>
	/// Every frame, after the Visitor placed the camera: the camera's eye never sits in the band where the waves cross the
	/// lens. It rides at least Band in above the surface round it (sampled over a few columns, smoothed over ~0.1 s), or
	/// at least Band in under it, and it only changes side once it is Band in past the surface (hysteresis). Only the view
	/// moves; his body floats as it did. So a frame is wholly above or wholly below the water, never cut by a passing
	/// wave, and each crossing is covered by a short lens effect (the screen pass) and its sound.
	/// </summary>
	protected override void OnShowFrame()
	{
		var eye = Camera.Main.WorldPosition;
		var l = Local( eye );
		float floor = WorldPosition.z - Half, ceiling = WorldPosition.z + Half - 3;
		if ( !Fw.fwReady() || MathF.Abs( l.x ) > Half || MathF.Abs( l.y ) > Half || MathF.Abs( l.z ) > Half ) { EyeSurfOk = false; EyeBelow = false; return; }
		float s = 0;
		for ( int k = 0; k < 5; k++ )
		{
			var off = k == 0 ? Vector3.Zero : new Vector3( k == 1 ? 12 : k == 2 ? -12 : 0, k == 3 ? 12 : k == 4 ? -12 : 0, 0 );
			s += MathF.Max( Fw.fwWorldSurface( eye + off ), floor );
		}
		s /= 5;
		if ( s < floor + 2 ) { EyeSurfOk = false; EyeBelow = false; return; }     // dry: nothing to keep clear of
		bool first = !EyeSurfOk;
		EyeSurf = EyeSurfOk ? EyeSurf.LerpTo( s, 1 - MathF.Exp( -Time.Delta / 0.1f ) ) : s;
		EyeSurfOk = true;
		if ( first ) EyeBelow = eye.z < EyeSurf;                // (arriving: no crossing effect, just the side it is on)
		bool roomAbove = EyeSurf + Band < ceiling;                // the last of the air is too thin to hold the eye in
		bool was = EyeBelow;
		if ( !EyeBelow && (eye.z < EyeSurf - Down || !roomAbove) ) EyeBelow = true;
		else if ( EyeBelow && eye.z > EyeSurf + Up && roomAbove ) EyeBelow = false;
		if ( EyeBelow != was )
		{
			CrossAt = Time.Now;
			CrossDir = EyeBelow ? -1 : 1;
			// (bobbed under and up again in chop: the sounds at most every 1.5 s, the lens effect every time)
			if ( Time.Now > CrossSoundAt + 1.5f )
			{
				CrossSoundAt = Time.Now;
				if ( EyeBelow ) Sfx.Play2D( Sfx.Bubbles, Sfx.Tick, 0.55f * Sfx.Duck( Duck ) );
				else Sfx.Play2D( Sfx.Surface, Sfx.Tick, 0.6f * Sfx.Duck( Duck ) );
			}
		}
		float z = EyeBelow ? MathF.Min( eye.z, EyeSurf - Band ) : MathF.Min( MathF.Max( eye.z, EyeSurf + Band ), ceiling );
		if ( MathF.Abs( z - eye.z ) > 0.001f ) Camera.Main.WorldPosition = eye.WithZ( z );
	}

	/// <summary>The hint ladder's wordless nudge (PUZZLE_RESEARCH.md 6.3): 0 the valve glows harder and pulses with the
	/// pour; 2 a trail of bubbles rises from the air pocket along the exit wall to the valve (the way round the torrent).</summary>
	protected override void OnNudge( int tier ) { NudgeTier = Math.Max( NudgeTier, tier ); }

	/// <summary>
	/// The torrent on the visitor: where its column comes down, and in the plunge under its foot, it drives him down and a
	/// little outward (a pull hook, read-only). Floating straight up under the valve he is held under.
	/// </summary>
	public override Vector3 Pull( Vector3 p )
	{
		if ( !Awake || Fw.fwStat( Fw.FW_H_POUR ) <= 0 ) return Vector3.Zero;
		var l = Local( p );
		var foot = Fw.fwTorrentFoot();
		var axis = Fw.fwTorrentAxis( MathF.Max( l.z, foot.z ) );
		var off = l.WithZ( 0 ).xy - axis;
		float r = Fw.fwTorrentRadius( MathF.Max( l.z, foot.z ) ) + 14;
		if ( l.z < foot.z ) r *= 1.8f;                          // the plunge spreads under the surface
		float depth = foot.z - l.z;
		if ( off.Length > r || depth > 140 ) return Vector3.Zero;
		float k = (1 - off.Length / r) * (1 - MathX.Clamp( depth / 140, 0, 1 ));
		var outward = off.Length > 0.1f ? new Vector3( off.x, off.y, 0 ).Normal : Vector3.Zero;
		return (Vector3.Down * 2600 + outward * 500) * MathX.Clamp( k * 1.6f, 0, 1 );
	}

	/// <summary>
	/// The recorded sounds (SOUND.md 5.2): the torrent bed while it pours, crossfaded into the underwater bed as this
	/// machine's camera goes under, and the splashes the GPU wrote into its ring (fw_bodies), the 4 hardest new ones a
	/// tick, as loud as their impact.
	/// </summary>
	void Sounds( float peak )
	{
		bool under = EyeBelow;                                    // (OnShowFrame keeps the camera clear of the surface)
		Under = Under.LerpTo( under ? 1 : 0, 1 - MathF.Exp( -8 * Time.Delta ) );
		float pour = MathX.Clamp( Pour / peak, 0, 1 );
		float duck = Sfx.Duck( Duck );
		// the beds: the engine's looping voices (room 2 owns slots 20-29), refreshed every tick and faded out by the engine
		// ~0.1 s after the calls stop. No segment seams: one continuous loop each, crossfaded by Under
		float torrentBed = 0.9f * MathF.Sqrt( pour ) * duck * (1 - Under) * Bed;
		float underBed = Under * duck * MathF.Max( Bed, 0.5f );                  // the muffle stays audible at the peak
		if ( torrentBed > Sfx.Audible ) Sound.Loop2D( 20, Sfx.Variation( Sfx.Torrent, 0 ), Sfx.Master * torrentBed, 1 );
		if ( underBed > Sfx.Audible ) Sound.Loop2D( 21, Sfx.Variation( Sfx.Underwater, 0 ), Sfx.Master * underBed, 1 );
		// splashes: the hardest new entry of the GPU's ring of 8, at most one every 0.25 s, only real impacts (energy
		// 0.2 and up; while it pours, only the big ones: bobbing floaters stay quiet), placed in the room (PlayAt)
		int count = Fw.fwSplashCount();
		if ( count < SplashSeen ) SplashSeen = 0;                 // the block was reset (the room woke)
		int fresh = Math.Min( count - SplashSeen, 8 );
		if ( fresh > 0 && Time.Now >= SplashAt + 0.25f )
		{
			float least = Pour > 0 ? 0.6f : 0.2f;
			int best = -1;
			float loudest = 0;
			for ( int k = 0; k < 8; k++ )
			{
				if ( k >= fresh ) break;
				float e = Fw.fwSplash( k ).y;
				if ( e > loudest && e >= least ) { loudest = e; best = k; }
			}
			if ( best >= 0 )
			{
				var sp = Fw.fwSplash( best );
				var at = new Vector3( sp.z, sp.w, WorldPosition.z - Half + Level );
				int e = loudest > 0.6f ? Sfx.SplashBig : Sfx.Splash;
				uint seed = (uint)(count - best);
				Sound.PlayAt( Sfx.Pick( e, seed ), at, Sfx.Master * MathF.Sqrt( loudest ) * duck * Sfx.Gain( e, seed ), Sfx.Pitch( e, seed ), Sfx.Range );
				SplashAt = Time.Now;
			}
		}
		SplashSeen = count;
	}


	// ------------------------------------------------------------------------------------------------ buoyancy
	/// <summary>
	/// Inside the GPU physics solver, every substep: each body in the room floats by the volume it has under the
	/// water's surface (read from the simulation in place), is dragged towards the water's own flow, and is beaten down
	/// by the torrent where it falls. Light bodies float and bob, heavy ones sink slowly.
	/// </summary>
	protected override void OnPhysicsStep()
	{
		if ( !Awake || !Fw.fwReady() ) return;
		float h = PhysicsStep.Delta;
		// only the room's members: fw_bodies lists them every tick (one GPU thread per body slot, a box test against the
		// room), before the physics step, so this thread never walks the whole body range
		int members = Fw.fwBodyCount();
		for ( int k = 0; k < 256; k++ )
		{
			if ( k >= members ) break;
			int i = Fw.fwBodyAt( k );
			if ( i >= PhysicsStep.BodyCount ) continue;
			var body = PhysicsStep.Body( i );
			if ( !body.IsDynamic || body.Mass <= 0 ) continue;
			var q = body.Position;
			var l = q - WorldPosition;
			if ( MathF.Abs( l.x ) > Half || MathF.Abs( l.y ) > Half || MathF.Abs( l.z ) > Half + 24 ) continue;
			float m = body.Mass;
			var v = body.Velocity;
			float r, ext, vol;
			if ( body.Rigidbody.IsBox )
			{
				var e = body.Rigidbody.HalfExtents;
				var up = body.Rigidbody.Rotation.Inverse * Vector3.Up;
				ext = MathF.Abs( up.x ) * e.x + MathF.Abs( up.y ) * e.y + MathF.Abs( up.z ) * e.z;
				vol = 8 * e.x * e.y * e.z;
				r = MathF.Max( MathF.Max( e.x, e.y ), e.z );
			}
			else
			{
				r = body.Radius;
				ext = r;
				vol = 4.18879f * r * r * r;
			}
			var force = Vector3.Zero;
			float s = Fw.fwWorldSurface( q );
			float sub = MathX.Clamp( (s - (q.z - ext)) / (2 * ext), 0, 1 );
			if ( s > WorldPosition.z - Half + 0.3f && sub > 0 )
			{
				// submerged volume: a sphere's cap exactly, a box by its height under the surface
				if ( body.Rigidbody.IsBox ) force += Vector3.Up * Righting( body, h );
				else force += Vector3.Up * Water * 3.14159f * (sub * 2 * r) * (sub * 2 * r) * (3 * r - sub * 2 * r) / 3 * Gravity;
				var flow = Fw.fwWorldVelocity( q );
				var rel = v - flow;
				force -= rel * m * sub * (1.2f + 0.006f * rel.Length);
				force -= Vector3.Up * rel.z * m * sub * 1.5f;              // heave damping: the bob settles
				body.AngularVelocity = body.AngularVelocity * MathF.Exp( -2.5f * sub * h );
			}
			// the torrent: a column of water falling on whatever is under the hatch
			float rt = Fw.fwTorrentRadius( l.z );
			var off = l.WithZ( 0 ).xy - Fw.fwTorrentAxis( l.z );
			if ( rt > 0 && l.z > s - WorldPosition.z && off.Length < rt + r )
			{
				float hit = MathX.Clamp( (rt + r - off.Length) / r, 0, 1 );
				var push = new Vector3( off.x, off.y, 0 ).Normal * 900 - Vector3.Up * Fw.fwTorrentSpeed( l.z ) * 4;
				force += push * m * hit;
			}
			body.AddForce( force );
		}
	}

	/// <summary>
	/// A box's buoyancy, octant by octant: each eighth of the box floats by how deep it is under the surface above it,
	/// so a crate rolls level on the waves and a tipped one rights itself (the torque turns its angular velocity through
	/// its inertia). Returns the total upward force.
	/// </summary>
	float Righting( StepBody body, float h )
	{
		var e = body.Rigidbody.HalfExtents;
		var rot = body.Rigidbody.Rotation;
		var q = body.Position;
		float m = body.Mass, eighth = Water * e.x * e.y * e.z * Gravity;    // (8 e.x e.y e.z) / 8 of water's weight
		var up = rot.Inverse * Vector3.Up;
		float ext = (MathF.Abs( up.x ) * e.x + MathF.Abs( up.y ) * e.y + MathF.Abs( up.z ) * e.z) / 2;
		float lift = 0;
		var torque = Vector3.Zero;
		for ( int k = 0; k < 8; k++ )
		{
			var corner = new Vector3( (k & 1) == 0 ? -0.5f : 0.5f, (k & 2) == 0 ? -0.5f : 0.5f, (k & 4) == 0 ? -0.5f : 0.5f );
			var arm = rot * (corner * e * 2) * 0.5f;
			var at = q + arm;
			float under = MathX.Clamp( (Fw.fwWorldSurface( at ) - (at.z - ext)) / (2 * ext), 0, 1 );
			lift += eighth * under;
			torque += arm.Cross( Vector3.Up * eighth * under );
		}
		// inertia of a box about its centre, in its own axes (kg in²)
		var inertia = new Vector3( e.y * e.y + e.z * e.z, e.x * e.x + e.z * e.z, e.x * e.x + e.y * e.y ) * (m / 3);
		var spin = rot.Inverse * torque;
		body.AngularVelocity = body.AngularVelocity + rot * new Vector3( spin.x / inertia.x, spin.y / inertia.y, spin.z / inertia.z ) * h;
		return lift;
	}

	/// <summary>
	/// The water a body at p of the given height is standing in, for a player controller: (buoyant acceleration up,
	/// in/s², depth of the surface above the feet). The Prisoner can read it with GetComponent / Scene.First&lt;Flood&gt;().
	/// </summary>
	public Vector2 BuoyancyFor( Vector3 feet, float height )
	{
		// the water round him, not the column he stands in: his own body pushes that one aside (fw_occ), and pinned under
		// the ceiling it could read a hand's breadth low, letting him breathe in a room that is full
		float s = Fw.fwWorldSurface( feet );
		for ( int k = 0; k < 4; k++ )
			s = MathF.Max( s, Fw.fwWorldSurface( feet + new Vector3( k == 0 ? 24 : k == 1 ? -24 : 0, k == 2 ? 24 : k == 3 ? -24 : 0, 0 ) ) );
		float depth = s - feet.z;
		if ( depth <= 0 ) return Vector2.Zero;
		float sub = MathX.Clamp( depth / height, 0, 1 );
		// he floats with his eyes about 6 in clear of the water (58 of his 72 in under it): the lift balances his weight
		// there, so he breathes while afloat, until the ceiling holds his head down in the last of the air
		return new Vector2( Gravity * sub * 1.24f, depth );
	}

	/// <summary>The surface height (world z) above or below p, or a large negative number outside the water.</summary>
	public float SurfaceAt( Vector3 p ) => Fw.fwWorldSurface( p );
	public Vector3 FlowAt( Vector3 p ) => Fw.fwWorldVelocity( p );

	// ------------------------------------------------------------------------------------------------ rendering
	static float H21( Vector2 c ) => Random.Float( Random.Hash( (uint)(int)c.x * 73856093U, (uint)(int)c.y * 19349663U ) );

	static float Noise( Vector2 p )
	{
		var i = new Vector2( MathF.Floor( p.x ), MathF.Floor( p.y ) );
		var f = p - i;
		var u = f * f * (new Vector2( 3, 3 ) - f * 2);
		float a = H21( i ), b = H21( i + new Vector2( 1, 0 ) ), c = H21( i + new Vector2( 0, 1 ) ), d = H21( i + new Vector2( 1, 1 ) );
		return MathX.Lerp( MathX.Lerp( a, b, u.x ), MathX.Lerp( c, d, u.x ), u.y );
	}

	/// <summary>The small ripples the grid is too coarse for: two layers drifting with the flow, stronger where it runs.</summary>
	static Vector2 Ripple( Vector2 p, Vector2 flow, float t, float strength )
	{
		var a = p / 9 + flow * 0.004f + new Vector2( t * 0.31f, t * 0.17f );
		var b = p / 4.3f - flow * 0.002f + new Vector2( -t * 0.23f, t * 0.41f );
		float e = 0.05f;
		float n0 = Noise( a ) + 0.5f * Noise( b );
		float nx = Noise( a + new Vector2( e, 0 ) ) + 0.5f * Noise( b + new Vector2( e * 2.1f, 0 ) );
		float ny = Noise( a + new Vector2( 0, e ) ) + 0.5f * Noise( b + new Vector2( 0, e * 2.1f ) );
		return new Vector2( nx - n0, ny - n0 ) / e * strength;
	}

	/// <summary>Where a ray from o (room-local) leaves the room's inner box.</summary>
	static float BoxExit( Vector3 o, Vector3 d )
	{
		var inv = new Vector3( 1 / (MathF.Abs( d.x ) > 1e-5f ? d.x : 1e-5f), 1 / (MathF.Abs( d.y ) > 1e-5f ? d.y : 1e-5f), 1 / (MathF.Abs( d.z ) > 1e-5f ? d.z : 1e-5f) );
		var t1 = (Vector3.One * Half - o) * inv;
		var t0 = (Vector3.One * -Half - o) * inv;
		return MathF.Min( MathF.Min( MathF.Max( t0.x, t1.x ), MathF.Max( t0.y, t1.y ) ), MathF.Max( t0.z, t1.z ) );
	}

	/// <summary>What the room looks like along a ray from the surface: the screen where the hit is on it, else its glow.</summary>
	Vector3 RoomSeen( Vector3 local, Vector3 dir, Vector2 fallback, float far )
	{
		float t = MathF.Min( BoxExit( local, dir ), far );
		var at = WorldPosition + local + dir * t;
		var uv = Render.WorldToScreen( at );
		// (a wild ray can't fetch a far corner of the image: the lookup stays near the pixel it shades)
		uv = new Vector2( fallback.x + MathX.Clamp( uv.x - fallback.x, -0.12f, 0.12f ), fallback.y + MathX.Clamp( uv.y - fallback.y, -0.12f, 0.12f ) );
		var dim = Room.Tint.Rgb * 0.06f;
		bool on = uv.x > 0.002f && uv.x < 0.998f && uv.y > 0.002f && uv.y < 0.998f && (at - Render.CameraPosition).Dot( Camera.Main.WorldRotation.Forward ) > 1;
		if ( !on ) return Scene.Color.Sample( fallback ).Rgb * 0.5f + dim;
		float edge = MathX.SmoothStep( 0, 0.08f, MathF.Min( MathF.Min( uv.x, 1 - uv.x ), MathF.Min( uv.y, 1 - uv.y ) ) );
		return Vector3.Lerp( Scene.Color.Sample( fallback ).Rgb * 0.5f + dim, Scene.Color.Sample( uv ).Rgb, edge );
	}

	/// <summary>
	/// Light focused by the waves onto what lies below the surface: the simulation's own focusing (fw_post: where its
	/// slopes bunch the light up) shapes a finer net of caustic lines, which fades with depth and with foam above.
	/// </summary>
	static float Caustics( Vector3 local, float below, float t )
	{
		if ( below <= 0.5f ) return 1;
		// the sim's focusing, blurred over a few columns (its cells would show as squares)
		var q = local.WithZ( 0 ).xy;
		float sim = (Fw.fwCaustic( q + new Vector2( 3, 1 ) ) + Fw.fwCaustic( q - new Vector2( 3, 1 ) ) + Fw.fwCaustic( q + new Vector2( -1, 3 ) ) + Fw.fwCaustic( q - new Vector2( -1, 3 ) )) / 4;
		sim = MathX.Clamp( sim, 0.6f, 1.7f );
		// a tileable caustic net (after Dave Hoskins): a few warped sine sheets whose crossings are bright
		var p = new Vector2( Glsl.mod( local.x / 70, 1 ), Glsl.mod( local.y / 70, 1 ) ) * MathF.Tau - new Vector2( 250, 250 );
		var i = p;
		float c = 1;
		for ( int n = 0; n < 4; n++ )
		{
			float tt = t * 0.45f * (1 - 3.5f / (n + 1));
			i = p + new Vector2( MathF.Cos( tt - i.x ) + MathF.Sin( tt + i.y ), MathF.Sin( tt - i.y ) + MathF.Cos( tt + i.x ) );
			c += 1 / new Vector2( p.x / (MathF.Sin( i.x + tt ) / 0.005f), p.y / (MathF.Cos( i.y + tt ) / 0.005f) ).Length;
		}
		c = 1.17f - MathF.Pow( c / 4, 1.4f );
		float net = MathF.Pow( MathF.Abs( c ), 8 );
		float fade = MathX.SmoothStep( 0.5f, 6, below ) * MathF.Exp( -below / 90 );
		return 0.75f + fade * net * 1.5f * sim;
	}

	/// <summary>
	/// Foam over a lit water colour: streaks stretched along the local flow (value noise in the flow's frame, 9:1), cut
	/// thin by a threshold that the sim's foam amount lowers, plus sparse bubble clusters where it is thick. Bright, never
	/// grey: it is lit like the spray.
	/// </summary>
	Vector3 FoamOn( Vector3 water, Vector2 p, Vector2 flow, float amount, float t, float dist, float graze )
	{
		if ( amount < 0.03f ) return water;
		float sp = flow.Length;
		// the streaks lie along the flow; where it is slow they settle into a fixed drift (no flipping direction)
		var along = (flow + new Vector2( 16, 12 )).Normal;
		var across = new Vector2( -along.y, along.x );
		float u = p.Dot( along ), v = p.Dot( across );
		// ridges of two octaves of noise (where it crosses one half): thin curving lines, stretched along the flow
		float n1 = Noise( new Vector2( u / 30 - t * sp * 0.015f, v / 6 ) );
		float n2 = Noise( new Vector2( u / 13 + 3.1f, v / 2.6f + t * 0.15f ) );
		float ridge = MathF.Max( 1 - MathF.Abs( 2 * n1 - 1 ), 0.8f * (1 - MathF.Abs( 2 * n2 - 1 )) );
		float a = MathX.Clamp( amount, 0, 1 );
		float width = 0.05f + 0.16f * a;
		// seen edge-on (an eye a few inches over the water) a line is a hair across many pixels: soften its edge and thin it,
		// so it reads as a soft streak instead of a jagged white seam
		float edgeOn = 1 - MathX.SmoothStep( 0.04f, 0.3f, graze );
		float line = MathX.SmoothStep( 1 - width, 1 - width * MathX.Lerp( 0.2f, 0.85f, edgeOn ), ridge ) * (1 - 0.6f * edgeOn);
		// broken into dashes and lace, not unbroken ribbons
		line *= MathX.SmoothStep( 0.3f, 0.7f, Noise( new Vector2( u / 7 + t * 0.4f, v / 3.5f ) ) ) * (0.55f + 0.45f * Noise( p / 1.6f ));
		float bubbles = MathX.SmoothStep( 0.78f, 0.9f, Noise( p / 1.1f + new Vector2( t * 0.15f, 0 ) ) ) * MathX.SmoothStep( 0.5f, 0.95f, a ) * 0.6f;
		float cover = MathX.Clamp( MathF.Max( line, bubbles ) * MathX.SmoothStep( 0.03f, 0.3f, a ), 0, 0.8f );
		// far away the lines are thinner than a pixel: blend to their average instead of letting them shimmer
		cover = MathX.Lerp( cover, a * width * 0.9f, MathX.SmoothStep( 120, 420, dist ) );
		cover *= MathX.SmoothStep( 8, 40, dist );                // right under the eye the lines would be broad stripes
		var lit = new Vector3( 0.82f, 0.92f, 0.94f ) * (0.5f + 0.3f * LightColor.Length);
		return Vector3.Lerp( water, lit, cover );
	}

	/// <summary>The torrent's radius factor at an angle round its axis and a height: turbulent lumps that ride down with it.</summary>
	static float Lumps( Vector2 round, float z, float t )
	{
		float down = z + t * 420;
		float big = Noise( round * 1.3f + new Vector2( down / 55, 0 ) );
		float small = Noise( round * 4.2f + new Vector2( 17, down / 17 ) );
		return 0.8f + 0.32f * big + 0.12f * small;
	}

	/// <summary>Seamless noise round the torrent: over the unit direction from its axis (k = features round it / 2π) and height.</summary>
	static float RoundNoise( Vector2 round, float k, float h ) => Noise( round * k + new Vector2( h, h * 0.37f ) );

	// ------------------------------------------------------------------------------------------------ the valve and the air
	/// <summary>"RELEASE" in a 5 x 5 stencil (bit r * 5 + c = row r from the top, column c from the left).</summary>
	static readonly uint[] Stencil = { 9616943U, 32554047U, 32539681U, 32554047U, 18415150U, 16267326U, 32554047U };

	/// <summary>
	/// The RELEASE valve, painted on the exit wall where px lands on it: a dark plate with a hazard border, a 40 in wheel
	/// (rim, six spokes, hub) glowing red and pulsing with the pour while the room is locked, turning and green once
	/// punched, and RELEASE stencilled under it. Returns the wall's colour where it isn't.
	/// </summary>
	Vector3 PaintValve( Vector3 wall, Vector3 p )
	{
		var n = ValveNormal;
		var q = p - ValveAt;
		if ( MathF.Abs( q.Dot( n ) ) > 3 ) return wall;
		var side = Vector3.Up.Cross( n );
		float u = q.Dot( side ), v = q.z;
		if ( MathF.Abs( u ) > 30 || v > 30 || v < -40 ) return wall;
		float pour = MathX.Clamp( Pour / FastPour, 0, 1 );
		float pulse = 0.6f + 0.4f * MathF.Sin( Time.Now * MathF.Tau * (0.6f + 0.9f * pour) );
		var glow = Solved ? new Vector3( 0.2f, 1, 0.45f ) * 3 : new Vector3( 1, 0.12f, 0.05f ) * (2 + 3 * pulse) * (NudgeTier >= 0 ? 1.7f : 1);
		// the plate, its hazard border
		var col = wall * 0.25f + new Vector3( 0.02f, 0.02f, 0.025f );
		bool border = MathF.Abs( u ) > 27 || v > 27 || v < -37;
		if ( border && MathX.Fract( (u + v) / 8 ) < 0.5f ) col = new Vector3( 0.5f, 0.38f, 0.03f );
		// the wheel: rim, spokes (turned by ValveTurn) and hub
		float r = MathF.Sqrt( u * u + v * v );
		float a = MathF.Atan2( v, u ) - ValveTurn * MathF.PI * 0.5f - (Solved ? (Time.Now - SolvedAt) * 0.6f : 0);
		float spoke = MathF.Abs( MathF.Sin( a * 3 ) ) * r;
		bool wheel = r < ValveRadius && (r > ValveRadius - 3 || r < 4 || spoke < 1.4f);
		if ( wheel ) col = glow * (r > ValveRadius - 3 ? 1 : 0.7f);
		else if ( r < ValveRadius + 2 && r >= ValveRadius ) col = Vector3.Lerp( col, glow * 0.4f, 0.6f );
		// RELEASE: seven 5 x 5 letters, 4 in each, under the wheel
		float lu = (u + 27.5f) / 7.9f, lv = (-v - 26) / 0.8f;
		int k = (int)MathF.Floor( lu );
		if ( k >= 0 && k < 7 && lv >= 0 && lv < 5 )
		{
			int c = (int)MathF.Floor( (lu - k) * 6.5f ), row = (int)lv;
			if ( c < 5 && ((Stencil[k] >> (row * 5 + c)) & 1u) != 0 ) col = glow * 0.8f;
		}
		return col;
	}

	/// <summary>
	/// What the puzzle paints on the room: the valve; the air pocket's vent in the ceiling corner (a pale grille, the place
	/// to breathe); and after the second nudge, a trail of bubbles rising from under the pocket and along the top of the
	/// exit wall to the valve, the way round the torrent.
	/// </summary>
	Vector3 PaintRoom( Vector3 wall, Vector3 p )
	{
		var col = PaintValve( wall, p );
		var l = Local( p );
		var pk = l.WithZ( 0 ).xy - Pocket;
		if ( l.z > Half - 3 && MathF.Abs( pk.x ) < PocketHalf && MathF.Abs( pk.y ) < PocketHalf )
		{
			float edge = MathF.Max( MathF.Abs( pk.x ), MathF.Abs( pk.y ) );
			bool slat = MathX.Fract( (pk.x + pk.y) / 7 ) < 0.45f;
			var air = new Vector3( 0.35f, 0.85f, 1 ) * (edge > PocketHalf - 3 ? 2.2f : slat ? 1.1f : 0.25f);
			col = Vector3.Lerp( col, air, 0.85f );
		}
		if ( NudgeTier >= 2 && !Solved )
		{
			var n = ValveNormal;
			var q = p - ValveAt;
			if ( MathF.Abs( q.Dot( n ) ) < 3 )
			{
				// the trail in the wall's own axes: up the wall under the pocket, then across under the ceiling to the wheel
				float u = q.Dot( Across ), v = q.z, pu = Half - PocketHalf;
				float up = MathF.Abs( u - pu ), across = MathF.Abs( v - 60 );
				float sAlong, off;
				if ( v < 60 ) { sAlong = v; off = up; }
				else { sAlong = 60 + (pu - u); off = across; }
				if ( u < -4 || u > pu + 12 || v < -Half ) off = 99;
				float phase = (MathX.Fract( sAlong / 16 - Time.Now * 1.1f ) - 0.5f) * 16;
				float d2 = phase * phase + off * off;
				if ( d2 < 12 ) col = Vector3.Lerp( col, new Vector3( 0.7f, 0.95f, 1 ) * 2, MathX.SmoothStep( 12, 4, d2 ) * 0.8f );
			}
		}
		return col;
	}

	/// <summary>
	/// This machine's visitor's air, on the screen: from Breath 0.4 the edge closes in deep blue, tighter as it runs out,
	/// and the world under the water darkens with it.
	/// </summary>
	Vector3 AirMeter( Vector3 col, Vector2 uv )
	{
		float breath = 0;
		foreach ( var v in Scene.All<Visitor>() )
			if ( v.IsLocal && v.Alive && Inside( v.Centre ) ) breath = v.Breath;
		if ( breath <= 0.4f ) return col;
		float b = (breath - 0.4f) / 0.6f;
		var c = (uv - new Vector2( 0.5f, 0.5f )) * new Vector2( 1.6f, 1 );
		float inner = 0.85f - 0.65f * b;
		float edge = MathX.SmoothStep( inner, inner + 0.3f, c.Length );
		return Vector3.Lerp( col * (1 - 0.35f * b), new Vector3( 0.0f, 0.025f, 0.07f ), edge * (0.6f + 0.35f * b) );
	}

	/// <summary>The water's surface as the camera may see it: near the eye it is held at least 2 in clear of it (rising
	/// 0.25 in per inch away), on the camera's own side, so no crest ever reaches the near plane.</summary>
	static float Clear( Vector3 p, float surface, Vector3 eye, bool under )
	{
		float away = (p - eye).WithZ( 0 ).Length * 0.25f;
		return under ? MathF.Max( surface, eye.z + 2 + 0 - away ) : MathF.Min( surface, eye.z - 2 + away );
	}

	/// <summary>
	/// The 0.3 s after the camera crossed the surface: coming up, water runs off the lens (a blur that clears, droplets
	/// sliding down it); going under, a burst of bubbles rises past it and the view blurs into the murk.
	/// </summary>
	Vector3 Crossing( Vector3 col, Vector2 uv )
	{
		float age = Time.Now - CrossAt;
		if ( age < 0 || age > 0.35f ) return col;
		float k = 1 - age / 0.35f;
		k *= k;                                                   // quick to clear
		var blur = Scene.Color.SampleBlur( uv, 2 + 5 * k ).Rgb;
		if ( CrossDir > 0 )
		{
			// droplets: many small beads running down the lens, each bending the room a little; the film of water clears
			var g = new Vector2( uv.x * 26, uv.y * 15 + age * 9 );
			float bead = Noise( g ) * 0.75f + Noise( g * 2.7f + new Vector2( 4.1f, 0 ) ) * 0.25f;
			float drop = MathX.SmoothStep( 0.62f, 0.8f, bead ) * k * 0.35f;
			var through = Scene.Color.Sample( uv + new Vector2( bead - 0.5f, bead - 0.5f ) * 0.01f ).Rgb;
			col = Vector3.Lerp( col, blur, k * 0.4f );
			return Vector3.Lerp( col, Vector3.Max( through * 1.1f, col ) + new Vector3( 0.03f, 0.04f, 0.04f ), drop );   // (beads brighten, never blot)
		}
		// bubbles: a few small bright beads rising fast past the lens (the screen's v grows downwards), the view softened
		var bb = new Vector2( uv.x * 34, uv.y * 20 + age * 30 );
		float n = Noise( bb );
		float bead2 = MathX.SmoothStep( 0.8f, 0.86f, n ) * k;
		col = Vector3.Lerp( col, blur, k * 0.45f );
		return col + new Vector3( 0.35f, 0.45f, 0.45f ) * bead2 * 0.6f;
	}

	/// <summary>The room's light (a point at its centre, Cube.Glow) as the water's highlight.</summary>
	Vector3 LightColor => Room.Tint.Rgb * 2;

	[Draw( After = Stage.Lighting )]
	Color DrawWater( in ScreenPixel px )
	{
		if ( !Awake || !Fw.fwReady() ) return px.Color;
		// the RELEASE valve on the exit wall (under the water's own shading below, so the murk covers it when submerged)
		var wallCol = PaintRoom( px.Color.Rgb, px.WorldPosition );
		var dry = AirMeter( wallCol, px.Uv );
		var eye = Render.CameraPosition;
		var o = eye - WorldPosition;
		var dir = (px.WorldPosition - eye).Normal;
		float far = px.Depth;
		float maxS = Fw.fwStat( Fw.FW_H_MAXS );
		bool torrent = Fw.fwStat( Fw.FW_H_POUR ) > 0;
		if ( maxS < 0.2f && !torrent ) return new Color( dry.x, dry.y, dry.z, px.Color.a );
		if ( MathF.Abs( o.x ) > Half + 400 || MathF.Abs( o.y ) > Half + 400 || MathF.Abs( o.z ) > Half + 400 ) return new Color( dry.x, dry.y, dry.z, px.Color.a );

		// the slab the water can be in: the room's floor up to its highest wave
		float top = -Half + maxS + 0.5f;
		float t0 = 0, t1 = far;
		{
			var inv = new Vector3( 1 / (MathF.Abs( dir.x ) > 1e-6f ? dir.x : 1e-6f), 1 / (MathF.Abs( dir.y ) > 1e-6f ? dir.y : 1e-6f), 1 / (MathF.Abs( dir.z ) > 1e-6f ? dir.z : 1e-6f) );
			var a = (new Vector3( -Half, -Half, -Half ) - o) * inv;
			var b = (new Vector3( Half, Half, top ) - o) * inv;
			var tn = Vector3.Min( a, b );
			var tf = Vector3.Max( a, b );
			t0 = MathF.Max( MathF.Max( MathF.Max( tn.x, tn.y ), tn.z ), 0 );
			t1 = MathF.Min( MathF.Min( MathF.Min( tf.x, tf.y ), tf.z ), far );
		}
		// over or under: the camera's side (OnShowFrame keeps the eye at least Band in clear of the surface, with
		// hysteresis), so the whole frame is one or the other. The surface near the eye is held clear of it too (Clear),
		// so a passing crest can't reach the lens
		bool under = EyeBelow && MathF.Abs( o.x ) < Half && MathF.Abs( o.y ) < Half;

		// march to the surface: a heightfield bounded by its slope, refined by bisection
		float hit = -1;
		if ( t1 > t0 )
		{
			float t = t0, prevT = t0;
			float side = under ? -1 : 1;
			for ( int k = 0; k < 72 && t < t1; k++ )
			{
				var p = o + dir * t;
				var w = Fw.fwSample( p.WithZ( 0 ).xy );
				float f = (p.z - Clear( p, -Half + w.x, o, under )) * side;
				if ( f < 0 && w.x > 0.05f )
				{
					float lo = prevT, hi = t;
					for ( int j = 0; j < 6; j++ )
					{
						float mid = (lo + hi) / 2;
						var pm = o + dir * mid;
						float fm = (pm.z - Clear( pm, -Half + Fw.fwSample( pm.WithZ( 0 ).xy ).x, o, under )) * side;
						if ( fm < 0 ) hi = mid; else lo = mid;
					}
					hit = hi;
					break;
				}
				prevT = t;
				t += MathF.Max( MathF.Abs( f ) / (MathF.Abs( dir.z ) + 0.6f * dir.WithZ( 0 ).Length) * 0.8f, 0.6f );
			}
		}

		var col = wallCol;
		float now = Time.Now;
		if ( hit > 0 )
		{
			var p = o + dir * hit;
			var w = Fw.fwSample( p.WithZ( 0 ).xy );
			var flow = Fw.fwWorldVelocity( WorldPosition + p );
			float speed = flow.Length;
			var rip = Ripple( p.WithZ( 0 ).xy, flow.WithZ( 0 ).xy, now, 0.07f + 0.22f * MathX.SmoothStep( 20, 200, speed ) + 0.25f * MathF.Min( w.w, 1 ) );
			var n = new Vector3( -w.y - rip.x, -w.z - rip.y, 1 ).Normal;
			// seen from outside through an open hatch, the water stands in the doorway as a wall (the sim's walls are
			// closed): its face there is vertical
			if ( hit <= t0 + 0.01f && (MathF.Abs( o.x ) > Half || MathF.Abs( o.y ) > Half) )
				n = MathF.Abs( p.x ) > MathF.Abs( p.y ) ? new Vector3( MathF.Sign( p.x ), 0, 0 ) : new Vector3( 0, MathF.Sign( p.y ), 0 );
			float depthHere = w.x;
			if ( !under )
			{
				// seen at a grazing angle (an eye a few inches over the water) the slopes of the waves would throw the refracted
				// and reflected rays all over the image: flatten the normal towards up as the view grazes, so the mirror is calm
				float graze = 1 - MathX.SmoothStep( 0.03f, 0.3f, -dir.z );
				float low = 1 - MathX.SmoothStep( 4, 30, o.z - (-Half + Fw.fwSample( o.WithZ( 0 ).xy ).x) );   // the eye just over the water
				float chop = MathX.SmoothStep( 80, 320, speed ) * 0.6f;   // churned water: its reflections break up, not swing across the image
				var nV = Vector3.Lerp( n, Vector3.Up, MathF.Max( MathF.Max( graze, low ), chop ) * 0.85f ).Normal;
				float cosI = MathF.Max( -dir.Dot( nV ), 0 );
				float fres = 0.02f + 0.98f * MathF.Pow( 1 - cosI, 5 );
				// refraction: the room behind, through the water, bent at the surface
				var r = Glsl.refract( dir, nV, 1 / 1.33f );
				float through = MathF.Max( far - hit, 0 );
				var behind = WorldPosition + p + r * through;
				var uv = Render.WorldToScreen( behind );
				if ( uv.x < 0 || uv.x > 1 || uv.y < 0 || uv.y > 1 ) uv = px.Uv;
				var seen = Scene.Color.Sample( uv ).Rgb;
				var bl = behind - WorldPosition;
				float below = MathF.Max( -Half + Fw.fwSample( bl.WithZ( 0 ).xy ).x - bl.z, 0 );
				seen *= Caustics( bl, below, now );
				float path = through + below;
				var keep = new Vector3( MathF.Exp( -Sigma.x * path ), MathF.Exp( -Sigma.y * path ), MathF.Exp( -Sigma.z * path ) );
				var murk = Murk * LightColor * (Vector3.One - keep) * 1.4f;
				var refracted = seen * keep + murk;
				// reflection: the room, from the screen where it can be found
				var rr = Vector3.Reflect( dir, nV );
				var refl = RoomSeen( p + nV * 0.5f, rr, px.Uv, 2000 );
				var toLight = (-p).Normal;
				var half = (toLight - dir).Normal;
				float spec = MathF.Pow( MathF.Max( n.Dot( half ), 0 ), 260 ) * 6 + MathF.Pow( MathF.Max( n.Dot( half ), 0 ), 30 ) * 0.15f;
				col = Vector3.Lerp( refracted, refl, fres ) + LightColor * spec * (1 - MathF.Min( w.w, 1 ));
				// foam: thin bright streaks drawn out along the flow, not a blanket. The sim's foam amount widens the streaks
				// and lets a few bubbly patches through; where there is little of it only the thinnest lines survive.
				col = FoamOn( col, p.WithZ( 0 ).xy, flow.WithZ( 0 ).xy, w.w, now, hit, MathF.Abs( dir.z ) );
				// a soft shore: thin water and water just in front of what it meets fade out instead of stair-stepping
				float shore = MathX.SmoothStep( 0.05f, 1.6f, depthHere ) * MathX.SmoothStep( 0, 3.5f, through );
				col = Vector3.Lerp( wallCol, col, shore );
			}
			else
			{
				// from below. Inside Snell's window the room above shows through, bent a little by the ripples: just under the
				// surface it is very nearly the room behind this pixel, so the image itself is sampled (the old screen-space
				// projection of the refracted ray mapped it to the wrong place, a warped bowl). Outside the window the surface is
				// a mirror (total internal reflection) of the room under water, and the window's edge fades between the two
				var nn = -n;
				float cosI = MathF.Max( dir.Dot( n ), 0 );
				var r = Glsl.refract( dir, nn, 1.33f );
				float window = r.LengthSquared < 1e-4f ? 0 : (1 - (0.02f + 0.98f * MathF.Pow( 1 - cosI, 5 ))) * MathX.SmoothStep( 0, 0.2f, r.z );
				var keep = new Vector3( MathF.Exp( -Sigma.x * hit ), MathF.Exp( -Sigma.y * hit ), MathF.Exp( -Sigma.z * hit ) );
				var bend = new Vector2( n.x, -n.y ) * 0.012f;
				var above = Scene.Color.Sample( px.Uv + bend ).Rgb * 1.15f + LightColor * 0.03f;
				var mirrorDir = Vector3.Reflect( dir, nn );
				float back = MathF.Min( BoxExit( p + nn * 0.5f, mirrorDir ), 600 );
				var keep2 = new Vector3( MathF.Exp( -Sigma.x * back ), MathF.Exp( -Sigma.y * back ), MathF.Exp( -Sigma.z * back ) );
				// the mirror outside the window: the water below it, which is mostly murk; a soft sheen follows the ripples
				// (the mirrored image itself, projected through rippled normals, broke into smears)
				var murkCol = Murk * LightColor * 1.4f;
				float sheen = MathX.Clamp( 0.5f + 4 * (n.x * 0.6f + n.y * 0.4f), 0, 1 );
				var mirror = murkCol * (1.05f + 0.5f * sheen) + Scene.Color.SampleBlur( px.Uv, 10 ).Rgb * keep2 * 0.25f;
				col = Vector3.Lerp( mirror, above, window ) * keep + Murk * LightColor * (Vector3.One - keep) * 1.4f;
				col = Vector3.Lerp( col, new Vector3( 0.3f, 0.4f, 0.4f ), MathX.SmoothStep( 0.3f, 1.2f, w.w ) * 0.15f );   // foam above, a faint shadow
			}
		}
		else if ( under )
		{
			// all under water: the room through the murk, with the surface's caustics on whatever we look at
			var wp = px.WorldPosition - WorldPosition;
			float below = MathF.Max( -Half + Fw.fwSample( wp.WithZ( 0 ).xy ).x - wp.z, 0 );
			float dist = MathF.Min( far, 3000 );
			var keep = new Vector3( MathF.Exp( -Sigma.x * dist ), MathF.Exp( -Sigma.y * dist ), MathF.Exp( -Sigma.z * dist ) );
			col = col * Caustics( wp, below, now ) * keep + Murk * LightColor * (Vector3.One - keep) * 1.4f;
		}

		// the torrent: a necking column from the ceiling hatch to the water, white with air and streaming down
		float front = hit > 0 ? hit : far;
		if ( torrent && !under )                                      // (from below, the column is beyond the surface)
		{
			float limit = hit > 0 ? hit : far;
			var dxy = dir.WithZ( 0 );
			float a = dxy.Dot( dxy );
			if ( a > 1e-6f )
			{
				// the column arcs towards the exit wall: work relative to its axis at the height the ray passes it
				var oa = o;
				float tc = 0;
				for ( int pass = 0; pass < 2; pass++ )
				{
					tc = -oa.WithZ( 0 ).Dot( dxy ) / a;
					oa = o - new Vector3( Fw.fwTorrentAxis( (oa + dir * tc).z ).x, Fw.fwTorrentAxis( (oa + dir * tc).z ).y, 0 );
				}
				tc = -oa.WithZ( 0 ).Dot( dxy ) / a;                     // closest approach to the axis
				var pc = oa + dir * tc;
				float dist = pc.WithZ( 0 ).Length;
				// the column's surface is lumpy and churning: its radius swells and pinches with angle and height, the lumps
				// riding down at the water's speed (refined a few times, since where the ray meets it depends on the lump)
				float rr = Fw.fwTorrentRadius( pc.z ) * 1.15f;
				float tt = -1;
				for ( int k = 0; k < 5; k++ )
				{
					if ( rr <= 0 || dist >= rr ) break;
					tt = tc - MathF.Sqrt( (rr * rr - dist * dist) / a );
					var q = oa + dir * tt;
					rr = Fw.fwTorrentRadius( q.z ) * Lumps( q.WithZ( 0 ).xy.Normal, q.z, now );
				}
				var pt = oa + dir * tt;
				float foot = Fw.fwTorrentFoot().z;
				if ( tt > 0 && tt < limit && pt.z < Half + 14 && pt.z > foot - 4 )
				{
					var round = pt.WithZ( 0 ).xy.Normal;
					float vz = Fw.fwTorrentSpeed( pt.z );
					float flowZ = pt.z + now * vz * 0.5f;
					float streak = RoundNoise( round, 1.4f, flowZ / 70 ) * 0.6f + RoundNoise( round, 3.7f, flowZ / 25 ) * 0.4f;
					// thin bright filaments running down it
					streak = MathX.Clamp( streak + 0.6f * MathF.Pow( RoundNoise( round, 5, flowZ / 90 ), 4 ), 0, 1.4f );
					float edge = MathF.Abs( pt.WithZ( 0 ).Normal.Dot( dxy.Normal ) );
					var n = pt.WithZ( 0 ).Normal;
					var lit = new Vector3( 0.6f, 0.72f, 0.7f ) * (0.25f + 0.35f * MathF.Max( n.Dot( (-pt).Normal ), 0 ) + 0.2f * LightColor.Length * 0.5f);
					var glass = Scene.Color.Sample( px.Uv + new Vector2( streak - 0.5f, 0 ) * 0.03f ).Rgb * new Vector3( 0.5f, 0.75f, 0.72f );
					float white = MathX.SmoothStep( 0.35f, 0.95f, streak * 0.75f + 0.4f * (1 - (pt.z - foot) / (Half * 2)) + 0.1f );
					var tc2 = Vector3.Lerp( glass, lit * (0.8f + 0.5f * streak), white );
					// the rim tears: towards its silhouette the sheet breaks into ragged gaps you see the room through
					float tear = RoundNoise( round, 1.8f, (pt.z + now * vz * 0.8f) / 13 );
					float torn = MathX.SmoothStep( 0.28f, 0.5f, tear + edge * 0.9f );
					float alpha = MathX.Clamp( 0.55f + 0.45f * edge, 0, 1 ) * torn * MathX.SmoothStep( foot - 4, foot + 6, pt.z );
					col = Vector3.Lerp( col, tc2, alpha );
					front = tt;
				}
			}
		}
		// mist: the torrent's foot throws up a cloud of fine spray, thickest round the column where it lands
		if ( torrent && !under )
		{
			var footAt = Fw.fwTorrentFoot();
			var foot = new Vector3( footAt.x, footAt.y, footAt.z + 20 );
			float along = MathX.Clamp( (foot - o).Dot( dir ), 0, front );
			float miss = (o + dir * along - foot).Length;
			float pour = MathX.Clamp( Fw.fwStat( Fw.FW_H_POUR ) / 600000, 0, 1 );
			float haze = pour * 0.22f * MathF.Exp( -miss * miss / 3600 ) * (0.7f + 0.3f * Noise( new Vector2( miss / 12 - now * 2, along / 30 ) ));
			col = Vector3.Lerp( col, new Vector3( 0.7f, 0.82f, 0.85f ) * (0.3f + 0.25f * LightColor.Length), haze );
		}
		// spray: the drops fw_splat drew for this frame, in front of whatever is nearest so far
		var sp = Fw.fwSplatSoft( px.Uv );
		if ( sp.x < front && sp.y > 0.002f && !under )             // (under water the drops are all above the surface)
		{
			// filtered drops (fwSplatSoft): the cover ramps smoothly between texels, so a drop reads as a soft round
			// droplet at full resolution. Its slope across the screen bends the room seen through it and lights its rim.
			float cl = Fw.fwSplatSoft( px.Uv - new Vector2( sp.z, 0 ) ).y, cr = Fw.fwSplatSoft( px.Uv + new Vector2( sp.z, 0 ) ).y;
			float cd = Fw.fwSplatSoft( px.Uv - new Vector2( 0, sp.w ) ).y, cu = Fw.fwSplatSoft( px.Uv + new Vector2( 0, sp.w ) ).y;
			var slope = new Vector2( cr - cl, cu - cd );
			float rim = MathX.Clamp( slope.Length * 0.6f, 0, 1 );
			var bent = Scene.Color.Sample( px.Uv - slope * sp.z * 1.5f ).Rgb;
			var lit = new Vector3( 0.75f, 0.88f, 0.9f ) * (0.35f + 0.25f * LightColor.Length) * (0.75f + 0.6f * rim);
			var drop = Vector3.Max( bent * 0.6f + lit * 0.7f, col );
			float cover = (1 - MathF.Exp( -0.5f * sp.y )) * 0.55f * MathX.SmoothStep( 6, 18, sp.x );   // (not a drop on the lens)
			col = Vector3.Lerp( col, drop, cover );
		}
		col = AirMeter( col, px.Uv );
		col = Crossing( col, px.Uv );
		return new Color( col.x, col.y, col.z, px.Color.a );
	}

	// (no OnAudio: every sound of the room is a recorded one, Sounds() and the puzzle's; a type without OnAudio costs nothing)
}
