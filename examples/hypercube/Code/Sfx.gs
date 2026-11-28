// Generated from sounds/sfx/manifest.json (the SFX tools, SOUND.md): the constants are rewritten on every build of the
// library; the helper below them is the same every time.
/// <summary>
/// The recorded sound effects (sounds/sfx, SOUND.md). Each event is a pool of variations: consecutive entries of
/// project.json sgpu.events.sounds, after the narrator's block. An event constant packs where its variations are (its
/// first sound id, or for an event that grew after it was listed, an index into Pool with bit 19 set), its variation
/// count and its pitch and volume jitter, so one name is all a caller needs:
/// <c>Sfx.At( Sfx.Footstep, StepCount, Feet, 1 )</c>, <c>Sfx.Play2D( Sfx.Arrival, n, 0.9f )</c>.
/// <list type="bullet">
/// <item>The seed picks the variation (never the same one twice for consecutive seeds) and the jitter. Pass a counter
/// that goes up by one per play (a step count, EventCount[k]), or Sfx.Tick for one-offs.</item>
/// <item>At(): panned and attenuated here on the GPU from the main camera (full volume within Near, then Near / d,
/// gone at range). Quieter than Audible it isn't sent at all: the player has 96 voices.</item>
/// <item>Multiply loud sounds by Sfx.Duck( Duck ) and quiet ones (foley, UI) by Sfx.DuckLight( Duck ): the voice stays on top.</item>
/// <item>Loops: until GPU# can start a looping voice, play an event's Seg pool with Seg2D/SegAt every SegPeriod seconds
/// (a [State] float for the next time, an int for the segment count); volume and pitch follow per segment.</item>
/// </list>
/// </summary>
public static class Sfx
{
	/// <summary>The first sound id after the narrator's chime and lines.</summary>
	public const int First = Voice.First + Voice.Count;
	/// <summary>Seconds from one loop segment to the next (each lasts SegPeriod + SegFade and crossfades into the next).</summary>
	public const float SegPeriod = 2f, SegFade = 0.25f;
	/// <summary>Full volume within Near inches of the camera; positional sounds fade out by their range (default Range).</summary>
	public const float Near = 80, Range = 1600, Audible = 0.004f;
	/// <summary>Every recorded sound's volume: the one knob between the SFX and the narrator's voice (no mix bus yet).</summary>
	public const float Master = 0.75f;
	/// <summary>The variant lists: sound ids (minus First) of the events whose variations aren't one consecutive run (new
	/// takes are appended at the end of the sound list, so ids already listed never move).</summary>
	static readonly int[] Pool = { 0 };
	/// <summary>Every BallHitRev variation lasts this long and ends on the hit: start it this long before the impact's time.</summary>
	public const float BallHitRevLen = 0.5f;
	/// <summary>Every CrateHitRev variation lasts this long and ends on the hit: start it this long before the impact's time.</summary>
	public const float CrateHitRevLen = 0.5f;
	/// <summary>Every VentBlastRev variation lasts this long and ends on the hit: start it this long before the impact's time.</summary>
	public const float VentBlastRevLen = 0.8f;
	/// <summary>The pitch Marimba is tuned to.</summary>
	public const float MarimbaHz = 261.63f;
	/// <summary>The pitch Piano is tuned to.</summary>
	public const float PianoHz = 261.63f;
	/// <summary>The pitch PianoSoft is tuned to.</summary>
	public const float PianoSoftHz = 261.63f;
	/// <summary>The pitch GlassBall is tuned to.</summary>
	public const float GlassBallHz = 2093f;
	/// <summary>The pitch GlassTone is tuned to.</summary>
	public const float GlassToneHz = 1046.5f;
	/// <summary>The pitch HumPad is tuned to.</summary>
	public const float HumPadHz = 261.63f;

	// ---- global
	/// <summary>One-shot, positional (mono), foley, 10 variations: Slow walking footsteps.</summary>
	public const int Footstep = (First + 0) | (10 << 12) | (8 << 20) | (10 << 26);
	/// <summary>One-shot, positional (mono), water, 1 variation: One single wading footstep: a leg pushes forward through knee-deep water.</summary>
	public const int FootstepWade = (First + 220) | (1 << 12) | (8 << 20) | (10 << 26);
	/// <summary>One-shot, 2D (stereo), water, 1 variation: One single swimming stroke: an arm pulls through the water surface.</summary>
	public const int SwimStroke = (First + 221) | (1 << 12) | (10 << 20) | (10 << 26);
	/// <summary>One-shot, 2D (stereo), foley, 3 variations: A person pushes off to jump: one quick shoe scuff on a hard floor and a short cloth rustle.</summary>
	public const int Jump = (First + 10) | (3 << 12) | (6 << 20) | (8 << 26);
	/// <summary>One-shot, 2D (stereo), foley, 3 variations: A person lands lightly on a hard glass floor after a small hop: two shoes touch down.</summary>
	public const int LandSoft = (First + 13) | (3 << 12) | (6 << 20) | (8 << 26);
	/// <summary>One-shot, 2D (stereo), impact, 3 variations: A person lands hard on a thick metal and glass floor after a long fall: heavy body-weight boot impact.</summary>
	public const int LandHard = (First + 16) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A fist punches into a thick soft rubbery membrane wall: deep elastic wet thump.</summary>
	public const int PunchSoft = (First + 19) | (3 << 12) | (10 << 20) | (10 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: An open palm bangs twice on a thick heavy glass aquarium wall: dull low thuds with a deep glass resonance.</summary>
	public const int BangGlass = (First + 22) | (3 << 12) | (8 << 20) | (10 << 26);
	/// <summary>One-shot, positional (mono), mech, 3 variations: A heavy sci-fi blast door hatch unlocks with a clunk.</summary>
	public const int HatchOpen = (First + 25) | (3 << 12) | (4 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), mech, 2 variations: A heavy sci-fi blast door hatch slides shut on servo motors and seals with a deep metal clunk and a short air hiss.</summary>
	public const int HatchClose = (First + 28) | (2 << 12) | (4 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A limp human body collapses and hits a hard floor: heavy bodyfall with limbs flopping.</summary>
	public const int Bodyfall = (First + 30) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: Horror game death sting: a deep sub-bass drop and a dark reversed glass swell that fades into silence.</summary>
	public const int DeathSting = (First + 33) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: Sci-fi respawn: a soft reversed whoosh that resolves into a clean glassy shimmer and a low electric hum settling.</summary>
	public const int Respawn = (First + 35) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: Sci-fi horror title card hit: a scanning electronic sweep across the screen.</summary>
	public const int Arrival = (First + 38) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), ui, 8 variations: Soft digital UI typing clicks.</summary>
	public const int TypeTick = (First + 222) | (8 << 12) | (5 << 20) | (10 << 26);
	/// <summary>One-shot, 2D (stereo), ui, 3 variations: A soft warm two-note glass chime.</summary>
	public const int ChimeClose = (First + 41) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), ui, 3 variations: A small clear two-note electronic beacon chirp from a door panel.</summary>
	public const int WayOn = (First + 230) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), foley, 2 variations: A single deep heartbeat.</summary>
	public const int Heartbeat = (First + 233) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, 2D (stereo), amb, 2 variations: Room tone of a sealed dark glass laboratory cell: a very low electrical hum.</summary>
	public const int RoomTone = (First + 235) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>RoomTone as 5 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int RoomToneSeg = (First + 237) | (5 << 12) | (0 << 20) | (0 << 26);

	// ---- 1 The Cell
	/// <summary>One-shot, positional (mono), impact, 8 variations: A heavy rubber ball bouncing off soft rubbery padded walls.</summary>
	public const int BallBounce = (First + 44) | (8 << 12) | (12 << 20) | (20 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A thick rubber membrane is punched and stretches into a deep dent: a wet elastic pop and a low rubbery groan as it springs back slowly.</summary>
	public const int HolePunch = (First + 52) | (3 << 12) | (10 << 20) | (8 << 26);
	/// <summary>One-shot, positional (mono), creature, 3 variations: A soft living floor swallows a ball: a deep wet organic gulp.</summary>
	public const int FloorGulp = (First + 55) | (3 << 12) | (10 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), creature, 2 variations: Thick rubber walls slowly stretching and closing in: a long low creaking rubbery groan.</summary>
	public const int WallGroan = (First + 242) | (2 << 12) | (10 << 20) | (10 << 26);

	// ---- 2 The Flood
	/// <summary>Loop, 2D (stereo), amb, 2 variations: A heavy torrent of water pouring from a ceiling outlet into a deep indoor pool.</summary>
	public const int Torrent = (First + 58) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Torrent as 4 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int TorrentSeg = (First + 60) | (4 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, 2D (stereo), amb, 2 variations: Submerged underwater ambience in an indoor pool: muffled low rumble of water pouring above.</summary>
	public const int Underwater = (First + 64) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Underwater as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int UnderwaterSeg = (First + 66) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), water, 2 variations: A medium-sized object drops into deep water: one clean splash and plop with a short slosh after.</summary>
	public const int Splash = (First + 69) | (2 << 12) | (12 << 20) | (20 << 26);
	/// <summary>One-shot, positional (mono), water, 3 variations: A person falls into deep water: a big heavy body splash plunge.</summary>
	public const int SplashBig = (First + 71) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>One-shot, positional (mono), water, 2 variations: A huge floor drain opens: a deep sucking gurgle as a pool of water swirls down a pipe.</summary>
	public const int Drain = (First + 244) | (2 << 12) | (5 << 20) | (5 << 26);
	/// <summary>One-shot, 2D (stereo), water, 3 variations: A breath of air bubbles escaping underwater.</summary>
	public const int Bubbles = (First + 246) | (3 << 12) | (10 << 20) | (10 << 26);
	/// <summary>One-shot, 2D (stereo), water, 2 variations: Breaking through the water surface from below: a rushing water drip and splash as the head comes up.</summary>
	public const int Surface = (First + 249) | (2 << 12) | (5 << 20) | (5 << 26);

	// ---- 3 The Swarm
	/// <summary>Loop, 2D (stereo), drone, 1 variation: A vast swarm of thousands of moths fluttering overhead.</summary>
	public const int Wings = (First + 74) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Wings as 4 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int WingsSeg = (First + 75) | (4 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), creature, 2 variations: A huge flock of moths bursts apart at once: a sudden loud flurry of thousands of beating wings sweeping past and away.</summary>
	public const int Scatter = (First + 79) | (2 << 12) | (8 << 20) | (8 << 26);
	/// <summary>One-shot, 2D (stereo), creature, 2 variations: A swarm of moths slowly settling down around someone: the wing flutter softens and thins out into a few last wingbeats.</summary>
	public const int Settle = (First + 251) | (2 << 12) | (5 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), creature, 3 variations: A single large moth flutters right past the ear: a quick papery wing buzz flyby.</summary>
	public const int Flyby = (First + 253) | (3 << 12) | (15 << 20) | (15 << 26);

	// ---- 4 The Rewind
	/// <summary>One-shot, positional (mono), mech, 3 variations: A huge heavy steel sweeper arm swings past fast: a deep powerful whoosh with a low mechanical hum.</summary>
	public const int ArmSwing = (First + 81) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>ArmSwing reversed, variation for variation (the Rewind plays it while the tape runs back; it ends on the hit).</summary>
	public const int ArmSwingRev = (First + 84) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>Loop, positional (mono), drone, 1 variation: A large industrial rotating machine arm motor: steady low electric servo hum and gear whine.</summary>
	public const int ArmMotor = (First + 87) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>ArmMotor as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int ArmMotorSeg = (First + 88) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: A tape rewind starting: a reel-to-reel tape machine spins up in reverse with a rising warbling whirr and a reversed whoosh.</summary>
	public const int RewindStart = (First + 91) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, 2D (stereo), drone, 2 variations: Fast rewinding audio tape: chattering reversed garbled sound and a high warbling whirr of a reel-to-reel machine running backwards.</summary>
	public const int RewindLoop = (First + 94) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>RewindLoop as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int RewindLoopSeg = (First + 96) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: A tape machine stops abruptly: a pitch-down tape stop and a mechanical clunk.</summary>
	public const int RewindStop = (First + 98) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: A tape reel runs out: the tape end snaps off and flaps against the spinning reel.</summary>
	public const int TapeOut = (First + 101) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), impact, 6 variations: Heavy hard balls colliding and bouncing off metal surfaces.</summary>
	public const int BallHit = (First + 103) | (6 << 12) | (12 << 20) | (25 << 26);
	/// <summary>BallHit reversed, variation for variation (the Rewind plays it while the tape runs back; it ends on the hit).</summary>
	public const int BallHitRev = (First + 109) | (6 << 12) | (12 << 20) | (25 << 26);
	/// <summary>One-shot, positional (mono), impact, 8 variations: Hollow plastic crates and sharp glass shards knocked across a hard floor.</summary>
	public const int CrateHit = (First + 115) | (8 << 12) | (12 << 20) | (25 << 26);
	/// <summary>CrateHit reversed, variation for variation (the Rewind plays it while the tape runs back; it ends on the hit).</summary>
	public const int CrateHitRev = (First + 123) | (8 << 12) | (12 << 20) | (25 << 26);
	/// <summary>One-shot, positional (mono), mech, 3 variations: A floor vent fires a sudden blast of compressed air upward: a sharp pneumatic whoomp and a short rushing hiss.</summary>
	public const int VentBlast = (First + 131) | (3 << 12) | (8 << 20) | (10 << 26);
	/// <summary>VentBlast reversed, variation for variation (the Rewind plays it while the tape runs back; it ends on the hit).</summary>
	public const int VentBlastRev = (First + 134) | (3 << 12) | (8 << 20) | (10 << 26);

	// ---- 5 The Shatter
	/// <summary>One-shot, 2D (stereo), impact, 3 variations: A sci-fi concussive shockwave blast: a sharp energy crack.</summary>
	public const int Shockwave = (First + 137) | (3 << 12) | (5 << 20) | (3 << 26);
	/// <summary>One-shot, positional (mono), impact, 6 variations: Heavy clay bricks dropping one at a time onto a concrete floor.</summary>
	public const int BrickHit = (First + 140) | (6 << 12) | (15 << 20) | (25 << 26);
	/// <summary>One-shot, positional (mono), impact, 4 variations: A single heavy clay brick falls from height and slams onto a concrete floor: one dense low thud with a gritty crack and a puff of dust.</summary>
	public const int BrickThud = (First + 146) | (4 << 12) | (15 << 20) | (20 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A large brick wall collapses: a crack.</summary>
	public const int Collapse = (First + 150) | (3 << 12) | (8 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), impact, 2 variations: Small brick fragments and dust trickling and settling on a concrete floor after a collapse.</summary>
	public const int Debris = (First + 153) | (2 << 12) | (10 << 20) | (10 << 26);

	// ---- 6 The Infinite
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: Stepping through a portal: a phasing spatial whoosh with a glassy shimmer.</summary>
	public const int Portal = (First + 155) | (3 << 12) | (5 << 20) | (5 << 26);
	/// <summary>Loop, positional (mono), drone, 1 variation: A stable portal humming: a soft phasing electrical drone with a faint glassy shimmer.</summary>
	public const int PortalHum = (First + 158) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>PortalHum as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int PortalHumSeg = (First + 159) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: An uncanny realisation sting: a soft eerie bowed glass tone that swells and bends slightly out of tune.</summary>
	public const int WindowSting = (First + 162) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, positional (mono), drone, 1 variation: Old fluorescent corridor lamps: a steady electrical mains hum with a faint ballast buzz.</summary>
	public const int LampHum = (First + 164) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>LampHum as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int LampHumSeg = (First + 165) | (3 << 12) | (0 << 20) | (0 << 26);

	// ---- 7 The Fractal
	/// <summary>Loop, 2D (stereo), drone, 2 variations: A vast crystalline structure slowly morphing: a deep shifting harmonic drone with glassy grinding and resonant crystal tones.</summary>
	public const int FractalDrone = (First + 168) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>FractalDrone as 4 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int FractalDroneSeg = (First + 170) | (4 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, 2D (stereo), amb, 1 variation: Falling fast through an endless dark void: rushing wind past the ears.</summary>
	public const int FallWind = (First + 174) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>FallWind as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int FallWindSeg = (First + 175) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), foley, 8 variations: Footsteps on a hard crystal surface that rings faintly.</summary>
	public const int CrystalStep = (First + 177) | (8 << 12) | (10 << 20) | (10 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: Falling off an edge into a bottomless void: a deep descending whoosh that drops away into darkness.</summary>
	public const int VoidDrop = (First + 185) | (2 << 12) | (0 << 20) | (0 << 26);

	// ---- 8 The Instrument
	/// <summary>One-shot, positional (mono), music, 3 variations, tuned to C (play note f at pitch f / MarimbaHz): A single marimba note.</summary>
	public const int Marimba = (First + 187) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), music, 3 variations, tuned to C (play note f at pitch f / PianoHz): A single grand piano note.</summary>
	public const int Piano = (First + 190) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), music, 2 variations, tuned to C (play note f at pitch f / PianoSoftHz): A single very soft muted felt piano note.</summary>
	public const int PianoSoft = (First + 193) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), music, 3 variations, tuned to C (play note f at pitch f / GlassBallHz): A glass marble strikes a thick glass bowl: a bright clear bell-like ping that rings out.</summary>
	public const int GlassBall = (First + 195) | (3 << 12) | (0 << 20) | (15 << 26);
	/// <summary>One-shot, positional (mono), creature, 2 variations: A living coral wall growing: soft wet organic crackles and slow squelching creaks spreading outward.</summary>
	public const int WallGrow = (First + 198) | (2 << 12) | (10 << 20) | (10 << 26);
	/// <summary>One-shot, positional (mono), music, 2 variations, tuned to C (play note f at pitch f / GlassToneHz): A large crystal wine glass rubbed on its rim: a pure sustained singing tone.</summary>
	public const int GlassTone = (First + 200) | (2 << 12) | (0 << 20) | (0 << 26);

	// ---- 9 The Singularity
	/// <summary>Loop, 2D (stereo), drone, 2 variations: A black hole: an immense deep sub-bass gravitational rumble with a slow ominous pulsing and distant warped tones.</summary>
	public const int HoleDrone = (First + 202) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>HoleDrone as 5 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int HoleDroneSeg = (First + 204) | (5 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), creature, 3 variations: Debris sucked into a black hole: a long deep whoosh accelerating inward and pitching down into a crushing low rumble.</summary>
	public const int Pull = (First + 209) | (3 << 12) | (10 << 20) | (8 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A fist punches an energy membrane of a black hole: a deep resonant boom with a warped shimmering ring that bends in pitch.</summary>
	public const int HorizonHit = (First + 212) | (3 << 12) | (5 << 20) | (3 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: A massive cinematic unfolding: a long reversed swell rising into a huge deep braam.</summary>
	public const int Unfold = (First + 215) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), ui, 2 variations: A wall clock's digital display flickers: a short electrical buzz and crackle.</summary>
	public const int ClockFlicker = (First + 218) | (2 << 12) | (0 << 20) | (0 << 26);

	// ---- global
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: A puzzle solved in a sci-fi lab: a deep heavy mechanical lock releases with a satisfying low clunk and a hiss of pressure.</summary>
	public const int Solved = (First + 256) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), mech, 3 variations: Someone shoves a locked heavy steel blast door: it rattles hard in its frame with a short metallic clatter and a dull thunk.</summary>
	public const int Locked = (First + 259) | (3 << 12) | (6 << 20) | (10 << 26);
	/// <summary>Loop, positional (mono), drone, 1 variation: A red warning sign light: a low electrical neon buzz with a faint irregular flicker crackle.</summary>
	public const int SignHum = (First + 262) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>SignHum as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int SignHumSeg = (First + 263) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: The room resets itself: a reversed sucking whoosh that snaps everything back into place and lands on a soft low thud.</summary>
	public const int Reset = (First + 265) | (3 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: A low ominous warning riser: a dark sub-bass swell with a tense metallic scrape rising for a second and a half.</summary>
	public const int PerilTell = (First + 268) | (3 << 12) | (0 << 20) | (0 << 26);

	// ---- 1 The Cell
	/// <summary>Loop, 2D (stereo), foley, 1 variation: A fast racing heartbeat heard from inside the body.</summary>
	public const int HeartbeatFast = (First + 271) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>HeartbeatFast as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int HeartbeatFastSeg = (First + 272) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A body squeezed flat between two thick wet rubber membrane walls: a heavy wet slap and a squelching crunch.</summary>
	public const int Crush = (First + 274) | (3 << 12) | (8 << 20) | (8 << 26);

	// ---- 2 The Flood
	/// <summary>One-shot, positional (mono), mech, 2 variations: A heavy rusted iron valve wheel is wrenched round underwater: a grinding metal squeal as it turns.</summary>
	public const int Valve = (First + 277) | (2 << 12) | (3 << 20) | (5 << 26);

	// ---- 3 The Swarm
	/// <summary>Loop, 2D (stereo), drone, 2 variations: A dense swarm of fluttering moth wings that swells into an eerie breathy choir-like formant.</summary>
	public const int WingsChoir = (First + 279) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>WingsChoir as 4 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int WingsChoirSeg = (First + 281) | (4 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), impact, 2 variations: A dark glass pane in a door frame shatters and bursts into a flurry of thousands of fluttering moths: a big glass shatter.</summary>
	public const int GlassShatter = (First + 285) | (2 << 12) | (5 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), foley, 3 variations: Single soft deep flutter thumps.</summary>
	public const int WatchPulse = (First + 287) | (3 << 12) | (6 << 20) | (10 << 26);

	// ---- 4 The Rewind
	/// <summary>One-shot, positional (mono), mech, 2 variations: A floor vent building pressure: a sharp rising hiss of compressed air for one second before it fires.</summary>
	public const int VentHiss = (First + 290) | (2 << 12) | (5 << 20) | (5 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A heavy metal crate is hurled into a steel blast door and slams it shut: a huge metallic bang.</summary>
	public const int CrateSlam = (First + 292) | (3 << 12) | (5 << 20) | (5 << 26);

	// ---- 5 The Shatter
	/// <summary>One-shot, positional (mono), impact, 3 variations: A brick wall cracking under strain: sharp stony cracks.</summary>
	public const int Crack = (First + 295) | (3 << 12) | (10 << 20) | (15 << 26);
	/// <summary>One-shot, 2D (stereo), impact, 2 variations: An aftershock: a deep low earthquake rumble building for two seconds with rattling bricks and dust.</summary>
	public const int Rumble = (First + 298) | (2 << 12) | (5 << 20) | (5 << 26);

	// ---- 6 The Infinite
	/// <summary>One-shot, 2D (stereo), stinger, 3 variations: Dropping through a portal in the ceiling and falling out upside down: a rushing wind whoosh that flips and inverts in the stereo field.</summary>
	public const int PortalWhoosh = (First + 300) | (3 << 12) | (5 << 20) | (5 << 26);
	/// <summary>Loop, 2D (stereo), amb, 1 variation: Deep hollow wind rising out of a bottomless chasm below.</summary>
	public const int VoidWind = (First + 303) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>VoidWind as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int VoidWindSeg = (First + 304) | (3 << 12) | (0 << 20) | (0 << 26);

	// ---- 7 The Fractal
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: A crystalline harmonic hum swelling for one second.</summary>
	public const int FoldHum = (First + 307) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Loop, positional (mono), drone, 1 variation: Massive stone blocks slowly turning and grinding against each other.</summary>
	public const int StoneGrind = (First + 309) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>StoneGrind as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int StoneGrindSeg = (First + 310) | (2 << 12) | (0 << 20) | (0 << 26);

	// ---- 8 The Instrument
	/// <summary>One-shot, positional (mono), music, 2 variations, tuned to C (play note f at pitch f / HumPadHz): A soft female voice humming one sustained note.</summary>
	public const int HumPad = (First + 312) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), creature, 3 variations: A foot steps onto a burning electrified surface: a short sharp crackling sizzle and hiss.</summary>
	public const int Sizzle = (First + 314) | (3 << 12) | (8 << 20) | (8 << 26);

	// ---- 9 The Singularity
	/// <summary>One-shot, 2D (stereo), stinger, 2 variations: A black hole surge building: a deep drone dropping an octave and swelling for a second and a half into a heavy gravitational whoomp at the end.</summary>
	public const int SurgeRise = (First + 317) | (2 << 12) | (0 << 20) | (0 << 26);
	/// <summary>One-shot, positional (mono), impact, 3 variations: A punch blocked by a ring of electric sparks: a dull thud with a short fizz of crackling sparks.</summary>
	public const int SparkThud = (First + 319) | (3 << 12) | (8 << 20) | (8 << 26);
	/// <summary>Loop, 2D (stereo), amb, 1 variation: A huge gravitational roar heard muffled from behind a thick steel slab: low.</summary>
	public const int Shelter = (First + 322) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>Shelter as 3 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int ShelterSeg = (First + 323) | (3 << 12) | (0 << 20) | (0 << 26);

	// ---- 2 The Flood
	/// <summary>One-shot, positional (mono), mech, 3 variations: A heavy iron valve seats home: one deep short metal thud.</summary>
	public const int ValveThud = (First + 326) | (3 << 12) | (6 << 20) | (8 << 26);

	// ---- 4 The Rewind
	/// <summary>Loop, positional (mono), drone, 1 variation: A heavy machine arm's servo motor whining as it sweeps.</summary>
	public const int ArmWhine = (First + 329) | (1 << 12) | (0 << 20) | (0 << 26);
	/// <summary>ArmWhine as 2 back-to-back segments (Seg2D/SegAt every Sfx.SegPeriod s): the loop until the engine can loop from GPU#.</summary>
	public const int ArmWhineSeg = (First + 330) | (2 << 12) | (0 << 20) | (0 << 26);

	// ---- the helper

	public static int Count( int e ) => (e >> 12) & 127;
	/// <summary>The sound id of variation i of event e (0 &lt;= i &lt; Count).</summary>
	public static int Variation( int e, int i )
	{
		if ( ((e >> 19) & 1) != 0 ) return First + Pool[(e & 4095) + i];
		return (e & 4095) + i;
	}
	/// <summary>A seed for one-off sounds: the tick number (two plays in one tick get the same variation).</summary>
	public static uint Tick => (uint)(Time.Now * 60 + 0.5f);

	/// <summary>The variation of event e for seed s: a hash, moved on by one if it would repeat seed s - 1's.</summary>
	public static int Pick( int e, uint s )
	{
		int n = Count( e );
		if ( n <= 1 ) return Variation( e, 0 );
		int a = (int)(Random.Hash( s * 2654435761u + 17u ) % (uint)n);
		int b = (int)(Random.Hash( (s - 1u) * 2654435761u + 17u ) % (uint)n);
		return Variation( e, a == b ? (a + 1) % n : a );
	}

	/// <summary>The pitch for seed s within the event's jitter (± percent).</summary>
	public static float Pitch( int e, uint s ) => 1 + ((e >> 20) & 63) * 0.01f * (Random.Float( Random.Hash( s, 0x51u ) ) * 2 - 1);
	/// <summary>The volume factor for seed s within the event's jitter (1 down to 1 - 0.02 * jitter).</summary>
	public static float Gain( int e, uint s ) => 1 - ((e >> 26) & 31) * 0.02f * Random.Float( Random.Hash( s, 0xA7u ) );

	/// <summary>Narrator ducking for loud sounds (impacts, stingers, ambiences): -6 dB while she speaks.</summary>
	public static float Duck( float duck ) => 1 - 0.5f * duck;
	/// <summary>Narrator ducking for quiet sounds (footsteps, UI): -2 dB while she speaks.</summary>
	public static float DuckLight( float duck ) => 1 - 0.2f * duck;

	/// <summary>A 2D sound (UI, stingers, the player's own body, ambiences): a variation of e with its jitter, times volume and pitch.</summary>
	public static void Play2D( int e, uint seed, float volume, float pitch )
	{
		float g = Master * volume * Gain( e, seed );
		if ( g < Audible ) return;   // (the player reads a volume of 0 as full volume)
		Sound.Play2D( Pick( e, seed ), g, pitch * Pitch( e, seed ) );
	}
	public static void Play2D( int e, uint seed, float volume ) => Play2D( e, seed, volume, 1 );

	/// <summary>How loud a sound at world point p is at the main camera (0..1): Near / distance, faded out by range.</summary>
	public static float Falloff( Vector3 p, float range )
	{
		float d = p.Distance( Camera.Main.WorldPosition );
		return MathF.Min( 1, Near / MathF.Max( d, 1 ) ) * (1 - MathX.SmoothStep( range * 0.6f, range, d ));
	}

	/// <summary>A positional sound at world point p: a variation of e, panned and attenuated from the main camera.</summary>
	public static void At( int e, uint seed, Vector3 p, float volume, float pitch, float range )
	{
		float g = Master * volume * Gain( e, seed ) * Falloff( p, range );
		if ( g < Audible ) return;
		var rot = Camera.Main.WorldRotation;
		var d = p - Camera.Main.WorldPosition;
		// listener space for the player's mixer: x right, y up, z ahead (it pans by x / distance)
		Glsl.sgSound( Pick( e, seed ), new Vector3( d.Dot( rot.Right ), d.Dot( rot.Up ), d.Dot( rot.Forward ) ), g, pitch * Pitch( e, seed ) );
	}
	public static void At( int e, uint seed, Vector3 p, float volume ) => At( e, seed, p, volume, 1, Range );
	public static void At( int e, uint seed, Vector3 p, float volume, float pitch ) => At( e, seed, p, volume, pitch, Range );

	/// <summary>Segment k of a loop's Seg pool (2D), in order. Call when Time.Now passes your next time, then add SegPeriod / pitch.</summary>
	public static void Seg2D( int e, int k, float volume, float pitch )
	{
		if ( volume < Audible ) return;
		Sound.Play2D( Variation( e, k % Count( e ) ), Master * volume, pitch );
	}
	/// <summary>Segment k of a positional loop's Seg pool at world point p.</summary>
	public static void SegAt( int e, int k, Vector3 p, float volume, float pitch, float range )
	{
		float g = Master * volume * Falloff( p, range );
		if ( g < Audible ) return;
		var rot = Camera.Main.WorldRotation;
		var d = p - Camera.Main.WorldPosition;
		Glsl.sgSound( Variation( e, k % Count( e ) ), new Vector3( d.Dot( rot.Right ), d.Dot( rot.Up ), d.Dot( rot.Forward ) ), g, pitch );
	}
}
