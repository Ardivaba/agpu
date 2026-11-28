using static Sandbox.Gpu.Glsl;

[GlslBuiltins, Include( "revelers_data.glsl" ), Include( "revelers.glsl" )]
public static class RevGl
{
	public static int RV_IDLE => 0;
	public static int RV_WALK => 0;
	public static int RV_RUN => 0;
	public static int RV_SPRINT => 0;
	public static int RV_SLIDE => 0;
	public static int RV_SIT => 0;
	public static int RV_SIT_CHEER => 0;
	public static int RV_LUNGE => 0;
	public static int RV_STUN => 0;
	public static int RV_FLAIL => 0;
	public static int RV_LAND => 0;
	public static int RV_TAUNT_0 => 0;
	public static int RV_DANCE_0 => 0;
	public static int RV_CHEER_0 => 0;
	public static int RV_CLAP => 0;
	public static int RV_SLUMP => 0;
	public static int RV_CRY => 0;
	public static int RV_FALL => 0;
	public static int RV_HERO => 0;
	public static int RV_LAND_HERO => 0;
	public static int RV_SPRAWL_0 => 0;
	public static int RV_GETUP_0 => 0;
	public static int RV_SIT_GROUND => 0;
	public static int RV_LOOK_UP => 0;
	public static int RV_SLOWCLAP => 0;
	public static int RV_LAY => 0;
	public static int RV_PUMP => 0;
	public static int RV_LAY_RUN => 0;
	public static int RV_LAY_SPRINT => 0;
	public static int RV_PUMP_RUN => 0;
	public static int RV_PUMP_SPRINT => 0;
	public static int RV_PANIC_RUN => 0;
	public static int RV_PANIC_SPRINT => 0;
	public static int RV_LAMP_IDLE => 0;
	public static int RV_LAMP_WALK => 0;
	public static int RV_LAMP_RUN => 0;
	public static int RV_LAMP_SPRINT => 0;
	public static int RV_HIDE => 0;
	public static int RV_SNEAK => 0;
	public static int RV_PROWL => 0;
	public static int RV_IT_RUN => 0;
	public static int RV_IT_SPRINT => 0;
	public static int RV_SHOCK => 0;
	public static int RV_ROAR => 0;
	public static int RV_ROAR_RUN => 0;
	public static int RV_ROAR_SPRINT => 0;
	public static int RV_TAG => 0;
	public static int RV_TAG_RUN => 0;
	public static int RV_TAG_SPRINT => 0;
	public static int RV_GLEE_RUN => 0;
	public static int RV_GLEE_SPRINT => 0;
	public static int RV_DAZZLED => 0;
	public static int RV_SPLAT => 0;
	public static int RV_WINDMILL => 0;
	public static int RV_PHEW => 0;
	public static int RV_PHEW_RUN => 0;
	public static int RV_PHEW_SPRINT => 0;
	public static int RV_FLIP => 0;
	public static int RV_FLIP_LUNGE => 0;
	public static int RV_FLIP_RUN => 0;
	public static int RV_FLIP_SPRINT => 0;
	public static int RV_SKID => 0;
	public static int RV_ARM_IDLE => 0;
	public static int RV_ARM_WALK => 0;
	public static int RV_ARM_RUN => 0;
	public static int RV_ARM_SPRINT => 0;
	public static int RV_AIM => 0;
	public static int RV_AIM_RUN => 0;
	public static int RV_AIM_SPRINT => 0;
	public static int RV_LOCK => 0;
	public static int RV_LOCK_RUN => 0;
	public static int RV_LOCK_SPRINT => 0;
	public static int RV_SKATE_RIDE => 0;
	public static int RV_SKATE_PUSH => 0;
	public static int RV_SKATE_CROUCH => 0;
	public static int RV_SKATE_AIR => 0;
	public static int RV_SKATE_FLIP => 0;
	public static int RV_SKATE_GRAB => 0;
	public static int RV_SKATE_GRIND => 0;
	public static int RV_SKATE_LAND => 0;
	public static int RV_SKATE_BALANCE => 0;
	public static int RV_SKATE_CHEER => 0;
	public static int RV_MOTO_RIDE => 0;
	public static int RV_MOTO_OPEN => 0;
	public static int RV_MOTO_AIR_UP => 0;
	public static int RV_MOTO_AIR_DOWN => 0;
	public static int RV_MOTO_LAND => 0;
	public static int RV_MOTO_STALL => 0;
	public static int RV_MOTO_KICK_L => 0;
	public static int RV_MOTO_KICK_R => 0;
	public static int RV_MOTO_KICKED_L => 0;
	public static int RV_MOTO_KICKED_R => 0;
	public static int RV_MOTO_WOBBLE => 0;
	public static int RV_MOTO_PUMP => 0;
	public static int RV_MOTO_GATE => 0;
	public static int RV_MOTO_MOUNT => 0;
	public static int RV_LAVA_JUMP => 0;
	public static int RV_LAVA_STOMP => 0;
	public static int RV_LAVA_CLIMB => 0;
	public static int RV_LAVA_REEL => 0;
	public static uint RV_ARM_R => 0;
	public static uint RV_HAND_R => 0;
	public static uint RV_HEAD_TOP => 0;
	public static uint RV_EYE_L => 0;
	public static uint RV_EYE_R => 0;
	public static void rvPress( uint slot, Vector3 size ) { }
	public static uint RV_HAND_L => 0;
	public static uint RV_ELBOW_L => 0;
	public static Vector4 rvFacing( Vector3 ahead, Vector3 up ) => default;
	public static void rvHold( uint slot, Vector3 at, Vector4 turn, float size, bool shown ) { }
	public static int RV_CLIPS => 0;
	public static int RV_ROW_WINNER => 0;
	public static int RV_ROW_HEAP => 0;
	public static int RV_ROW_CROWNED => 0;
	public static int RV_ROWS_HEAP => 0;
	public static uint RV_HEAD => 0;
	public static int RV_SCARED_L => 0;
	public static int RV_SCARED_R => 0;
	public static int RV_ROW_WAITING => 0;
	public static int RV_ROW_WATCHING => 0;
	public static int RV_ROW_ERUPTS => 0;
	public static int RV_ROWS_WAITING => 0;
	public static int RV_ROWS_ERUPTS => 0;
	public static Vector3 rvAct( int row, float t ) => default;
	public static int rvCrowdFeminine( int who ) => 0;
	public static void rvStop( uint slot ) { }
	public static float rvSeconds( int clip ) => 0f;
	public static float rvPace( int clip ) => 0f;
	public static float rvHeight( int body ) => 0f;
	public static int rvFeminine( int body ) => 0;
	public static float rvNow() => 0f;
	public static bool rvRigged( uint slot ) => false;
	public static Vector4 rvTurnMul( Vector4 a, Vector4 b ) => default;
	public static Vector4 rvTurnAbout( Vector3 axis, float angle ) => default;
	public static Vector3 rvTurned( Vector4 turn, Vector3 v ) => default;
	public static Vector4 rvLeaning( Vector2 lean ) => default;
	public static Vector3 rvJoint( uint slot, uint joint ) => default;
	public static void rvPlay( uint slot, int clip, float rate, bool loop, float fade, float from ) { }
	public static void rvPlace( uint slot, Vector3 at, Vector4 turn, float size, bool shown ) { }
	public static Vector4 rvLight( int body ) => default;
	public static Vector4 rvSkull( int body ) => default;
	public static Vector4 rvHeadFit( int k ) => default;
	public static Vector4 rvFaceFit( int k ) => default;
	public static bool rvPlays( uint slot, int clip ) => false;
	public static bool rvWear( uint slot, uint rack ) => false;
}

public static class RevelerIds
{
	public const uint Bodies = 700000u, Lamps = 700100u, Launchers = 700200u, Rack = 700400u, HeadRack = 700500u, FaceRack = 700600u, Heads = 700700u, Faces = 700800u;
}

/// <summary>What a test line-up has every seat do in place of the match (Revelers.Show).</summary>
public static class RevelerShow
{
	public const int Match = -1, Idle = 0, Walk = 1, Run = 2, Sprint = 3, Slide = 4, Sit = 5, SitCheer = 6, Lunge = 7, Stun = 8, Fall = 9, Land = 10, Taunt = 11, Dance = 12, Results = 13, Down = 14, Clips = 15, Dig = 16, Dark = 17, Arcade = 18, War = 19, WarDrill = 20, Sky = 21, SkyDrill = 22, Race = 23, RaceDrill = 24, Skate = 25, SkateDrill = 26, Moto = 27, MotoSpill = 28, MotoDrill = 29, Lava = 30;
}

/// <summary>
/// One seat's body, painted as the seat's look says (Look; Revelers has worked it out for every seat). A body's swatch
/// map is its swatches eight times side by side, and the column a pixel is in says what it is part of
/// (tools/characters.mjs): the outfit's top, shades of grey painted in the seat's colour or the shirt colour the look chose; the skin, the hair, what is
/// worn below the waist and on the feet, each in its own colours or shaded in the colour chosen; the hat and what is on
/// the face that the body comes with, left out when the look has something else there or nothing; and the hair
/// above the brim of a hat that is worn is left out too. Revelers moves and animates it.
/// </summary>
[Title( "Reveler" ), Category( "Party" ), Icon( "accessibility_new" ), Order( 31 )]
public sealed class Reveler : GpuComponent
{
	public const int Columns = 8, Top = 1, Skin = 2, Hair = 3, Shoes = 5, Hat = 6, Mask = 7, HairSwatch = 11 * 16 + 6, TiedSwatch = 14 * 16 + 6;

	[Property] public int Seat { get; set; }
	[Property, Range( 0f, 1f )] public float Glow { get; set; } = 0.22f;

	[Draw]
	Color Dress( in Surface s )
	{
		var revelers = Scene.First<Revelers>();
		int seat = clamp( Seat, 0, Party.Max - 1 ), part = clamp( (int)floor( s.Uv.x * Columns ), 0, Columns - 1 );
		bool begun = revelers.IsValid() && revelers.Begun;
		if ( begun && part >= Hat && (part == Hat ? revelers.Shed[seat].x : revelers.Shed[seat].y) > 0.5f ) Render.Discard();
		int swatch = (int)floor( fract( s.Uv.x * Columns ) * 16f ) + 16 * (int)floor( s.Uv.y * 16f );
		if ( begun && part == Hair && (swatch == HairSwatch || swatch == TiedSwatch) )
		{
			var crown = revelers.Crown[seat];
			if ( dot( Isl.FromSbox( s.Position ), new Vector3( crown.x, crown.y, crown.z ) ) > crown.w ) Render.Discard();
		}
		if ( Render.IsDepthPass ) return Color.White;
		var party = Scene.First<Party>();
		float soot = begun ? revelers.Soot[seat] : 0f;
		float seen = begun ? revelers.Seen[seat].x : 1f;
		var charred = new Vector3( 0.035f, 0.03f, 0.028f );
		if ( part != Top )
		{
			var own = s.Albedo;
			if ( begun && part >= Skin && part <= Shoes )
			{
				var tone = revelers.Tone[seat * 4 + part - Skin];
				if ( tone.w > 0f ) own = new Vector3( tone.x, tone.y, tone.z ) * clamp( dot( s.Albedo, new Vector3( 0.2126f, 0.7152f, 0.0722f ) ) * tone.w, 0.4f, 1.5f );
			}
			return Lighting.Standard( s with { Albedo = mix( own, charred, soot ) } );
		}
		var tint = Party.Colour( seat );
		if ( party.IsValid() && party.Started ) tint = new Vector3( party.Tint[seat].x, party.Tint[seat].y, party.Tint[seat].z );
		if ( begun && revelers.Shirt[seat].w > 0f ) tint = new Vector3( revelers.Shirt[seat].x, revelers.Shirt[seat].y, revelers.Shirt[seat].z );
		float shade = s.Albedo.x;
		return Lighting.Standard( s with { Albedo = mix( tint * shade, charred, soot ), Emissive = tint * (shade * Glow * (1f - soot) * seen) } );
	}
}

/// <summary>
/// The players' bodies: every seat of Party as an animated Sidekick character (tools/characters.mjs makes them,
/// tools/scene-revelers.mjs lays out the bodies this drives), the clip of what the seat is doing crossfaded by the
/// engine, the body leant into its turns and tumbled as it falls here; in a boat it sits where Flood has its rider,
/// rocking with the hull. On the street it plays the finale where Party has each seat: hidden until its turn down the
/// shaft, the podium's three diving and landing on their steps, the rest tumbling into the heap, lying there, getting
/// up, and then each rank's own run of clips (revelers.glsl's rows), turned to whom it plays to. On the screen: a soft
/// shadow and a ring in the seat's colour on the ground under each, the seat's mark over each head (the shapes of the
/// HUD's badges), stars round a stunned one. In the office it stoops to set a bomb down and punches the air with a hop
/// over an item, both without breaking its stride, runs with its arms up from a cell a blast is coming to, cheers
/// when it has won, and when a blast takes it is thrown tumbling, lands sprawled and lies there black with soot
/// (Soot, which Reveler paints) until the floor goes. In the dark every seat carries a torch in its left hand (an
/// entity of its own held there; LampAt and LampDir say where its lens is and where it points): it crouches over the
/// cupped torch and peeks about when its lamp is down, creeps at a slow pace, runs from it with its arms up, and as
/// it itself shakes with the shock, roars, hunts with its free arm reaching, slaps the tag home and skips away from
/// it; when the lights come back everyone shields their eyes. There the rings, marks and the tops' glow obey the dark
/// (Seen): a hider shows none, the human's own and it's always show, it's red with a jagged burst that throbs.
/// In the arcade a ball that puts a seat out throws it tumbling, and where it lands it is pressed flat as a coin
/// (Pin: a size of its own along each axis), rings down like one and lies there, and falls flat down the shaft, to
/// spring back on the next storey. A flipper or a bumper that throws a body turns it once head over heels with its
/// arms going round; a fast ball closing on it has it run with its arms up, and one that passes close by leaves it
/// hopping aside and wiping its brow. It punches the air as it fires its flipper, over its stride or its dash, hops
/// as it lights a pad, dances where it stands through a frenzy, and goes down the tilted table on its backside.
/// In the war room the body is the seat while it is a soldier and is put away while it is a tank or a plane (WarUnit
/// draws those): it carries a launcher on its right shoulder (an entity of its own held there), takes it in both
/// hands while the fire key is held, tips it up at the plane it has locked, is kicked back as it fires, runs with its
/// arms up from a bomb or a shell about to land by it, drops out of its plane onto three points, is thrown out of
/// whatever it was when it is put out and lies sooted, and cheers when it has won. A tank's ring is wide, a plane's
/// wider and thin on the ground straight under it, and the seat's mark rides over the vehicle (Girth).
/// Over the skyline the body is put away while its seat flies (SkyUnit draws the helicopter) and comes back as the
/// storey breaks; the seat's mark rides over its helicopter and no ring is drawn here (SkyFx lays it on the city).
/// In the grand prix the body drives: it sits in its kart (RaceUnit draws that, RaceKart says how it stands) with its
/// hands at the wheel, a little smaller than it walks so that it fits, leans with the steering and into a drift, is
/// thrown from side to side with stars round its head while the kart spins out, throws its arms up as it uses an item,
/// as it crosses the line and for good once it is home, and hangs in the seat while a drone sets the kart back on the
/// road; the seat's mark rides over its head and no ring is drawn. When the storey breaks it falls out of the kart.
/// In the skatepark the body skates: it stands on its board (SkateUnit draws that, SkateDeck says how it stands) in
/// Mixamo's riding stance, its feet on the deck and the whole of it pitched, rolled and spun with the board; it kicks
/// the ground with its back foot at every push, sinks as the ollie is held, pops and tucks in the air, lifts its feet
/// off a flipping board, takes the board in its hand for a grab, rides a rail low with its arms out, soaks up a
/// landing, holds its arms out when the going is wild and punches the air as a combo is banked. In a bail it is thrown
/// head over heels the way it was going, lies sprawled with stars round its head and gets up as Skate lets it roll
/// again. The mark rides over the head, no ring.
/// On the dirt track the body rides: it is put on its bike's frame (MotoUnit draws the bike, MotoBike says how it
/// stands and how its springs are pressed), as large as the bike, its feet on the pegs and its hands on the grips: up
/// on the pegs with its elbows out, its weight back while the throttle is open and while the nose is up in the air,
/// forward over the bars while the nose is down, deep in its knees after a landing, sat down and fanning the engine
/// while it is stalled, astride with a foot down at the gate, looking at the lights and at whoever waits beside it.
/// It hangs into a lane change, throws a leg out and back to the side it kicks, is thrown across the bike with an arm
/// up when it is kicked, rides a wobble with its feet off the pegs, and puts a fist up when it takes the lead. In a
/// crash it leaves the bike: where Moto has it, it goes head over heels through the air, comes down on its face and
/// slides with stars round its head, springs up and sprints back to the bike, heaves it up and throws a leg over.
/// Every rider wears a motocross helmet there, whatever its look has on its head. The mark rides over the head, no ring.
/// When the storey breaks it falls off the bike.
/// On the floor that is lava the body is where Lava has its hopper: it springs off its toes, tucks and reaches for a
/// ledge as it jumps, falls with its arms up, lands a hard landing on both feet with its arms slammed out, hangs on
/// a ledge by its hands and pulls itself up and over as fast as Lava moves it, and staggers with its arms going
/// round and stars about its head when it is knocked. Burned, it is thrown up flailing and turning, black with soot,
/// and is gone once the lava has closed over it; squashed, it is pressed flat where it stood. While its feet are off
/// the ground its ring lies on whatever is under it. There the body is squashed and stretched along its own height
/// (Bounce): crouched as it takes off, long as it rises and as it falls, flattened by a landing as hard as that was
/// and springing back, snapped short by a knock; it leans into a jump, is bent back the way a knock throws it, totters
/// a moment once that has passed, sways on an edge over the lava, and turns to the stick at once.
/// Every seat is drawn as its look says (Look): its entity takes the mesh of the body it wears from the rack of them
/// (tools/scene-revelers.mjs) and plays that body's takes of the clips; Reveler is told the colours chosen for its skin,
/// hair, legs and shoes (Tone) and what the body comes with that the look takes off (Shed); what the look puts on its
/// head and its face are entities of their own, given the mesh of the thing worn and held on the head joint where it
/// fits a Sidekick head (the fit is the same for every body but for its skull's size), and a hat hides the hair above
/// its brim (Crown). In the skatepark three seats whose looks leave their heads as they come skate in a helmet, one of
/// the same hats. A body the engine has stopped animating (the scene's own writes can undo what was asked of it) is
/// asked again for its clip at once.
/// Show picks a test line-up in place of the match: Results runs the whole finale in a row, Clips has seat k loop
/// clip ShowClip + 2 k, Dig has the office's moves side by side, Dark the dark's, Arcade the arcade's, War the
/// soldier's (beside WarUnit's parade), WarDrill follows WarDrill's made-up round, Sky and SkyDrill put the marks
/// over SkyUnit's parade and SkyDrill's made-up round, Race and RaceDrill seat the drivers in RaceShow's parade and its
/// made-up race, Skate and SkateDrill stand the skaters on SkateShow's parade and its made-up session, Moto, MotoSpill
/// and MotoDrill put the riders on MotoShow's riding parade, its falling parade and its made-up race, Lava has the
/// floor that is lava's moves side by side: the jump, the fall, the stomp, the hang, the pull-up, the reel, burned, squashed.
/// </summary>
[Title( "Revelers" ), Category( "Party" ), Icon( "groups" ), Order( 93 )]
public sealed class Revelers : GpuComponent
{
	/// <summary>A test line-up in place of the match: every seat in a row doing one thing (RevelerShow), for pictures.</summary>
	[Property] public int Show { get; set; } = -1;
	/// <summary>The first clip of the Clips line-up (the RV_ numbers of revelers_data.glsl).</summary>
	[Property] public int ShowClip { get; set; }
	/// <summary>The Results line-up begins this far into the finale.</summary>
	[Property] public float ShowSeconds { get; set; }
	[Property, Range( 0.8f, 1.6f )] public float Size { get; set; } = 1.25f;
	/// <summary>In a boat At.y is the bench the body sits on, its feet a shin below; this raises the bench (metres).</summary>
	[Property] public float SeatLift { get; set; } = 0f;
	[Property] public float RingRadius { get; set; } = 0.62f;
	[Property] public float RingGlow { get; set; } = 1.1f;
	[Property] public float RingEdge { get; set; } = 0.012f;
	/// <summary>The mark over a head: its half height as a fraction of the screen's.</summary>
	[Property] public float MarkSize { get; set; } = 0.016f;
	/// <summary>How long a capsized rider takes to roll over and go under.</summary>
	[Property] public float DownSeconds { get; set; } = 1.25f;
	/// <summary>Seconds into the crowned finale at which the podium and half the heap fall into one dance together.</summary>
	[Property] public float ChorusAt { get; set; } = 9.05f;

	const float Pi = 3.14159265f, Tau = 6.2831853f, LungeSeconds = 0.5f, Band = 0.2f;
	const float HeroSeconds = 1.85f, LandSeconds = 1.4f, GetUpSeconds = 1.85f, LaySeconds = 0.36f, PumpSeconds = 0.46f, PanicSeconds = 1.7f, Sooty = 0.92f;
	const int Lays = 1, Pumps = 2, Panics = 3, Cheers = 4, Flips = 5, Phews = 6;
	const float TossSeconds = 0.7f, TossHeight = 1.25f, FlipSeconds = 0.42f, PhewSeconds = 0.9f, DangerReach = 5f, MissReach = 2.6f, Pressed = 0.12f, Spread = 0.25f;
	const float RoarSeconds = 0.6f, TagSeconds = 0.38f, GleeSeconds = 1.4f, ScareReach = 4f, TorchGrip = 0.08f, TorchTip = 0.225f;

	const float TouchSeconds = 0.6f;
	const float TossedSeconds = 0.5f, SpringSeconds = 0.25f, PumpedSeconds = 0.9f, LandedSeconds = 0.5f;
	const float StompSeconds = 0.5f, Engulfed = 2.2f;
	/// <summary>The floor that is lava's squash and stretch, as what a body's height is multiplied by: crouched at take-off for Spring seconds, longer by Rise for each metre a second it rises and by Plunge for each it falls, shorter by Squash at the hardest landing (ringing at SquashRing, gone at SquashFade a second), by Snap when a knock takes it; longer by Hung on a ledge and by Scorch as the lava throws it up. It leans Dive radians into a jump, Reel back from a knock, and totters for Stagger seconds after one.</summary>
	const float Spring = 0.09f, Crouch = 0.72f, Rise = 0.022f, Plunge = 0.014f, Squash = 0.42f, SquashRing = 24f, SquashFade = 11f, Snap = 0.3f, Hung = 0.07f, Scorch = 0.3f, Dive = 0.15f, Reel = 0.55f, Stagger = 0.28f, Brink = 0.55f;
	const float FlungSeconds = 0.55f, RiseSeconds = 0.45f, PushSeconds = 0.72f, PushFrom = 1f, PushRate = 1.6f, PushDone = 1.9f, SprawlSeconds = 0.9f, RiseRate = 1.35f;
	/// <summary>The launcher on a shoulder, as a multiple of its own size (1.44 m long).</summary>
	[Property] public float LauncherSize { get; set; } = 0.8f;
	/// <summary>The torch in a hand, as a multiple of its own size (0.45 m long).</summary>
	[Property] public float TorchSize { get; set; } = 1.3f;
	/// <summary>A driver in its kart, as a multiple of Size: the kart is smaller than life.</summary>
	[Property] public float DriverSize { get; set; } = 0.78f;

	/// <summary>What is worn on a head and a face, as a multiple of the size that fits it (revelers_data.glsl's RV_HEAD_FIT and RV_FACE_FIT).</summary>
	[Property] public float WornSize { get; set; } = 1f;

	[Local] public bool Begun;
	/// <summary>The body each seat wears (Look.Body, as far as there are bodies).</summary>
	[Buffer( Party.Max )] public int[] Wearing;
	/// <summary>A seat's colours, seat * 4 + skin, hair, legs, shoes: rgb the colour chosen (linear), w one over how light the body's own is (0: as the body comes).</summary>
	[Buffer( Party.Max * 4 )] public Vector4[] Tone;
	/// <summary>The hair a hat hides: what is further along xyz (up out of the head, a unit vector) than w metres is left out.</summary>
	[Buffer( Party.Max )] public Vector4[] Crown;
	/// <summary>What a seat's body comes with and does not wear: x 1 its hat, y 1 what is on its face.</summary>
	[Buffer( Party.Max )] public Vector4[] Shed;
	/// <summary>The colour chosen for a seat's shirt (rgb, linear); w 0: the seat's own colour.</summary>
	[Buffer( Party.Max )] public Vector4[] Shirt;
	/// <summary>How many of it's heartbeats have passed: the marks over it and under it throb to its fraction.</summary>
	[Local] public float Throb;
	/// <summary>Where each seat's lamp is, metres: the torch's lens in its left hand; w is 1 while it carries one.</summary>
	[Buffer( Party.Max )] public Vector4[] LampAt;
	/// <summary>Which way each seat's lamp points (a unit vector); w is how far it is lowered and cupped, 0 held out .. 1 hidden.</summary>
	[Buffer( Party.Max )] public Vector4[] LampDir;
	/// <summary>What the dark lets be seen of a seat: x how much of its ring, mark and glow shows (0..1), y how much it is it (0..1).</summary>
	[Buffer( Party.Max )] public Vector4[] Seen;
	[Buffer( Party.Max )] public Vector4[] Cue;     // Clock its shock let go of it (the roar begins), 1 while the shock had it, how far its lamp is lowered, Clock the lights last dazzled it
	/// <summary>How black with soot each seat's body is, 0..1: a blast's mark, worn until the next storey.</summary>
	[Buffer( Party.Max )] public float[] Soot;
	/// <summary>The arcade's mark on each seat: x how flat it is pressed (0..1), y the Clock it came to lie (-1: it does not), z the Clock a fast ball last passed it by, w 1 while one is that near.</summary>
	[Buffer( Party.Max )] public Vector4[] Pin;
	[Buffer( Party.Max )] public int[] Clip;
	[Buffer( Party.Max )] public float[] Rate;
	[Buffer( Party.Max )] public float[] Began;
	[Buffer( Party.Max )] public float[] From;
	[Buffer( Party.Max )] public float[] Settled;
	[Buffer( Party.Max )] public int[] Was;
	[Buffer( Party.Max )] public float[] Since;
	[Buffer( Party.Max )] public float[] Landed;
	[Buffer( Party.Max )] public float[] Moved;
	[Buffer( Party.Max )] public float[] Heard;
	[Buffer( Party.Max )] public float[] Facing;
	[Buffer( Party.Max )] public float[] Spin;
	[Buffer( Party.Max )] public float[] Dizzy;
	[Buffer( Party.Max )] public Vector4[] Sway;    // x, z: the lean, as what is added to straight up; y, w: the velocity it was last moving at
	[Buffer( Party.Max )] public Vector4[] Head;    // where the head is, metres; w: how much of the mark shows
	[Buffer( Party.Max )] public Vector4[] Foot;    // where the ring lies; w: how much of it shows
	[Buffer( Party.Max )] public Vector4[] Rode;    // the skatepark: what it was last doing on its board (Skate.Rolling ..), Clock it last got up from a bail, Clock its push clip last began
	[Buffer( Party.Max )] public Vector4[] Astride; // the dirt track: what it was last doing on its bike (Moto.Riding ..), Clock it last came down onto its wheels, Clock it last took the lead
	[Buffer( Party.Max )] public Vector4[] Bounce;  // the floor that is lava: 1 while its feet were off the ground, how fast it was last falling, Clock it came down, how hard that was 0..1
	[Buffer( Party.Max )] public Vector4[] Girth;   // the ring's radius and its line's width as multiples of a body's, how far the launcher is tipped up (radians)

	static float Wrapped( float t, float span ) => t - floor( t / span ) * span;
	/// <summary>Which stride a clip is: 0 a walk, 1 a run, 2 a sprint (the office's moves over one count as it), -1 none.</summary>
	static int Gait( int clip )
	{
		int act = clip - (clip & 1);
		if ( act == RevGl.RV_WALK || act == RevGl.RV_LAMP_WALK || act == RevGl.RV_SNEAK ) return 0;
		if ( act == RevGl.RV_RUN || act == RevGl.RV_LAY_RUN || act == RevGl.RV_PUMP_RUN || act == RevGl.RV_PANIC_RUN ) return 1;
		if ( act == RevGl.RV_SPRINT || act == RevGl.RV_LAY_SPRINT || act == RevGl.RV_PUMP_SPRINT || act == RevGl.RV_PANIC_SPRINT ) return 2;
		if ( act == RevGl.RV_LAMP_RUN || act == RevGl.RV_IT_RUN || act == RevGl.RV_ROAR_RUN || act == RevGl.RV_TAG_RUN || act == RevGl.RV_GLEE_RUN ) return 1;
		if ( act == RevGl.RV_LAMP_SPRINT || act == RevGl.RV_IT_SPRINT || act == RevGl.RV_ROAR_SPRINT || act == RevGl.RV_TAG_SPRINT || act == RevGl.RV_GLEE_SPRINT ) return 2;
		if ( act == RevGl.RV_FLIP_RUN || act == RevGl.RV_PHEW_RUN ) return 1;
		if ( act == RevGl.RV_FLIP_SPRINT || act == RevGl.RV_PHEW_SPRINT ) return 2;
		if ( act == RevGl.RV_ARM_WALK ) return 0;
		if ( act == RevGl.RV_ARM_RUN || act == RevGl.RV_AIM_RUN || act == RevGl.RV_LOCK_RUN ) return 1;
		if ( act == RevGl.RV_ARM_SPRINT || act == RevGl.RV_AIM_SPRINT || act == RevGl.RV_LOCK_SPRINT ) return 2;
		return -1;
	}
	static bool Strides( int clip ) => clip >= 0 && Gait( clip ) >= 0;
	float Reached( int k ) => From[k] + (RevGl.rvNow() - Began[k]) * Rate[k];

	/// <summary>A colour chosen for a part of a body whose own is this light: what Reveler shades it by (nothing where the body comes as it is, or has no such part).</summary>
	static Vector4 Toned( int slot, int body, int choice, float light )
	{
		if ( choice <= 0 || light <= 0f ) return Vector4.Zero;
		var shown = LookTable.Swatch( slot, body, choice );
		return new Vector4( pow( shown.x, 2.2f ), pow( shown.y, 2.2f ), pow( shown.z, 2.2f ), 1f / max( light, 0.003f ) );
	}
	/// <summary>The helmet a seat skates in when its look leaves its head as it comes (as LookTable's Heads; -1: none).</summary>
	static int Helmeted( int seat ) => seat == 1 || seat == 4 ? LookTable.SkateHelmets[0] : seat == 3 ? LookTable.SkateHelmets[1] : -1;

	void Play( int k, uint slot, int clip, float rate, bool loops, float fade, float from )
	{
		float blend = Clip[k] < 0 ? 0f : fade;
		RevGl.rvPlay( slot, clip, rate, loops, blend, from );
		Clip[k] = clip; Rate[k] = rate; Began[k] = RevGl.rvNow(); From[k] = from; Settled[k] = RevGl.rvNow() + blend;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		var fx = Scene.First<SyntyEffects>();
		bool off = fx.IsValid() && fx.FiguresOff;
		float dt = min( Time.Delta, 0.05f );
		if ( !Begun )
		{
			Begun = true;
			for ( int k = 0; k < Party.Max * 4; k++ ) Tone[k] = Vector4.Zero;
			for ( int k = 0; k < Party.Max; k++ ) { Wearing[k] = k % LookTable.Bodies; Crown[k] = new Vector4( 0f, 1f, 0f, 1e9f ); Shed[k] = Vector4.Zero; Shirt[k] = Vector4.Zero; Clip[k] = -1; Landed[k] = -10f; Moved[k] = -10f; Heard[k] = -10f; Dizzy[k] = 0f; Was[k] = Party.Absent; Sway[k] = Vector4.Zero; Head[k] = Vector4.Zero; Foot[k] = Vector4.Zero; Soot[k] = 0f; LampAt[k] = Vector4.Zero; LampDir[k] = new Vector4( 0f, 0f, 1f, 0f ); Seen[k] = new Vector4( 1f, 0f, 0f, 0f ); Cue[k] = new Vector4( -10f, 0f, 0f, -10f ); Pin[k] = new Vector4( 0f, -1f, -10f, 0f ); Girth[k] = new Vector4( 1f, 1f, 0f, 0f ); Rode[k] = new Vector4( 0f, -10f, -10f, 0f ); Astride[k] = new Vector4( 0f, -10f, -10f, 0f ); Bounce[k] = new Vector4( 0f, 0f, -10f, 0f ); }
		}
		bool last = party.Floor == Party.Dark && party.Phase == Party.Play && party.Left < Dark.Frantic;
		Throb += dt * (last ? mix( 2.6f, 1.25f, party.Left / Dark.Frantic ) : 1.25f);
		for ( int k = 0; k < Party.Max; k++ ) Drive( party, k, off, dt );
	}

	void Drive( Party party, int k, bool off, float dt )
	{
		uint slot = sgEntitySlot( RevelerIds.Bodies + (uint)k );
		var look = Scene.First<Look>();
		bool dressed = look.IsValid() && look.Started;
		int body = dressed ? clamp( look.Worn( k, Look.Body ), 0, LookTable.Bodies - 1 ) : k % LookTable.Bodies;
		int hat = dressed ? look.Worn( k, Look.Head ) : LookTable.AsItComes, mask = dressed ? look.Worn( k, Look.Face ) : LookTable.AsItComes;
		var light = RevGl.rvLight( body );
		RevGl.rvWear( slot, sgEntitySlot( RevelerIds.Rack + (uint)body ) );
		Wearing[k] = body;
		Tone[k * 4] = Toned( Look.Skin, body, dressed ? look.Worn( k, Look.Skin ) : 0, light.x );
		Tone[k * 4 + 1] = Toned( Look.Hair, body, dressed ? look.Worn( k, Look.Hair ) : 0, light.y );
		Tone[k * 4 + 2] = Toned( Look.Legs, body, dressed ? look.Worn( k, Look.Legs ) : 0, light.z );
		Tone[k * 4 + 3] = Toned( Look.Shoes, body, dressed ? look.Worn( k, Look.Shoes ) : 0, light.w );
		Shirt[k] = Toned( Look.Shirt, body, dressed ? look.Worn( k, Look.Shirt ) : 0, 1f );
		float now = party.Clock, size = Size;
		int state = party.State[k], mode = party.Mode, phase = party.Phase, rank = 0, stage = Party.Landed;
		var at = party.At[k];
		var go = party.Go[k];
		float stunned = party.Stunned[k], actedAt = party.ActedAt[k], results = party.Since, crownAt = party.CrownAt, lands = 0f;
		bool taunting = party.Wish[k].w > 0.5f, finale = false, scared = false, cheering = false;
		float laid = -10f, picked = -10f;
		bool lamped = false, it = false, dazzle = false, fled = false;
		float bright = 1f, steady = 1f, shockAt = -10f, tagAt = -10f;
		bool arc = false, frenzy = false;
		float tossAt = -10f, flipAt = -10f, tilt = 0f;
		var pin = Pin[k];
		if ( Show != RevelerShow.Match )
		{
			bool digs = Show == RevelerShow.Dig, darks = Show == RevelerShow.Dark, pins = Show == RevelerShow.Arcade;
			float along = (k - 3.5f) * 1.3f, pace = Show == RevelerShow.Walk ? 1.4f : Show == RevelerShow.Run ? 3f : Show == RevelerShow.Sprint || (digs && (k == 0 || k == 2 || k == 3)) ? 6.4f : Show == RevelerShow.Slide ? 4f : 0f;
			float sunk = max( Wrapped( now, 2.5f ) - 0.6f, 0f ), cycle = Wrapped( now, 4f );
			if ( darks ) pace = k == 2 ? 0.9f : k == 3 || k == 6 ? 6.4f : k == 4 || (k == 5 && cycle > 1.6f) ? 7f : 0f;
			if ( pins ) pace = k == 1 || k == 2 ? 6.4f : k == 4 ? 3f : 0f;
			state = Show == RevelerShow.Fall ? Party.Falling : Show == RevelerShow.Down && sunk > 0f ? Party.Down : Party.Alive;
			mode = Show == RevelerShow.Slide ? Party.Slide : Show == RevelerShow.Sit || Show == RevelerShow.SitCheer ? Party.Boat : Party.Walk;
			phase = Show == RevelerShow.Dance ? Party.Lobby : Show == RevelerShow.Results ? Party.Results : Party.Play;
			at = new Vector4( along * 0.7071f, party.Ground + (Show == RevelerShow.Fall ? 1.2f : mode == Party.Boat ? 0.42f : state == Party.Down ? -11f * sunk * sunk : 0f), -along * 0.7071f, 0.7854f );
			go = new Vector4( 0.7071f * pace, 0f, 0.7071f * pace, state == Party.Down ? sunk * 7f : now * 2.6f + k );
			stunned = Show == RevelerShow.Stun ? 1f : 0f;
			actedAt = Show == RevelerShow.Lunge ? floor( now / 1.3f ) * 1.3f : -10f;
			taunting = Show == RevelerShow.Taunt || Show == RevelerShow.SitCheer;
			rank = k;
			if ( Show == RevelerShow.Land && Wrapped( now, 2.6f ) < dt ) Landed[k] = now;
			if ( darks )
			{
				lamped = true;
				bright = k == 1 || k == 2 ? Dark.Ember : 1f; steady = bright;
				it = k == 4 || k == 5; dazzle = k == 7;
				if ( k == 5 ) { shockAt = now - cycle; stunned = cycle < 1f ? 1f : 0f; }
				if ( k == 6 ) tagAt = floor( now / 2.6f ) * 2.6f;
			}
			if ( pins )
			{
				float beat = floor( now / 1.3f ) * 1.3f, air = k == 5 ? Wrapped( now, 4.6f ) : 9f;
				bool flying = air < 1f;
				arc = true; scared = k == 2; frenzy = k == 6;
				if ( k < 2 ) flipAt = beat;
				if ( k == 1 ) actedAt = beat;
				if ( k == 3 && Wrapped( now, 2.4f ) < dt ) pin.z = now;
				if ( k == 4 ) { tossAt = floor( now / 2.2f ) * 2.2f; stunned = now - tossAt < 0.55f ? 1f : 0f; }
				if ( k == 5 )
				{
					state = Party.Down;
					at = new Vector4( at.x, party.Ground + (flying ? 10f * air * (1f - air) + 0.05f : 0f), at.z, 0.7854f );
					go = new Vector4( 0f, flying ? 1f : 0f, 0f, min( air, 1f ) * 9f );
				}
				if ( k == 7 ) { phase = Party.Break; tilt = 1f; }
			}
			if ( digs )
			{
				float beat = floor( now / 1.3f ) * 1.3f, air = k == 5 ? Wrapped( now, 3.2f ) : 9f;
				bool flying = air < 1f;
				mode = Party.Dig;
				scared = k == 2; cheering = k == 4;
				if ( k < 2 ) laid = beat;
				if ( k == 3 ) picked = beat;
				if ( k >= 5 )
				{
					state = Party.Down;
					at = new Vector4( at.x, party.Ground + (flying ? 10f * air * (1f - air) + 0.05f : 0f), at.z, 0.7854f + k * 1.9f );
					go = new Vector4( 0f, flying ? 1f : 0f, 0f, min( air, 1f ) * 9f );
				}
			}
			if ( Show == RevelerShow.Results )
			{
				results = Wrapped( now + ShowSeconds, 34f ); crownAt = Party.FinaleLands( 0, Party.Max ); lands = Party.FinaleLands( k, Party.Max );
				float u = clamp( (results - (lands - Party.FinaleDrop)) / Party.FinaleDrop, 0f, 1f );
				stage = u <= 0f ? Party.Waiting : u < 1f ? Party.Dropping : Party.Landed;
				state = stage == Party.Landed ? Party.Alive : Party.Falling;
				at.y = party.Ground + Party.FinaleHeight * (1f - u * u);
				go = new Vector4( 0f, 0f, 0f, k >= 3 && stage != Party.Landed ? results * (5f + k) : 0f );
				finale = true;
			}
		}
		else if ( phase == Party.Results && state != Party.Absent )
		{
			var f = party.Finale[k];
			rank = (int)f.x; lands = f.y; stage = (int)f.z;
			finale = true;
		}
		else if ( state == Party.Falling && party.Lean[k].z > 1.5f ) state = Party.Alive;
		var wardrobe = Scene.First<Wardrobe>();
		bool fitting = k == 0 && Show == RevelerShow.Match && !finale && wardrobe.IsValid() && wardrobe.Started && wardrobe.Open;
		if ( fitting ) { at.w = wardrobe.Facing; go = new Vector4( 0f, 0f, 0f, go.w ); taunting = false; }

		bool dig = mode == Party.Dig && !finale;
		if ( dig && Show == RevelerShow.Match )
		{
			var office = Scene.First<Office>();
			if ( office.IsValid() && office.Set )
			{
				var walks = office.Walks[k];
				if ( walks.y > 0f ) laid = walks.y;
				if ( walks.w > 0f ) picked = walks.w;
				float due = office.Danger[Office.CellOf( new Vector2( at.x, at.z ) )];
				scared = phase == Party.Play && due > 0f && due - now < PanicSeconds;
			}
			cheering = (phase == Party.Play && party.DecidedAt > 0f) || phase == Party.Break;
		}
		var dark = Scene.First<Dark>();
		bool surge = false;
		if ( Show == RevelerShow.Match && !finale && party.Floor == Party.Dark && dark.IsValid() && dark.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) )
		{
			var lamp = dark.Lamp[k];
			lamped = true; bright = lamp.x; steady = dark.Gait[k].w; it = dark.It == k; dazzle = phase == Party.Break; surge = phase != Party.Play || dark.SurgeUntil > now;
			if ( lamp.y > 0f ) shockAt = lamp.y;
			if ( lamp.z > 0f ) tagAt = lamp.z;
			if ( !it && dark.It >= 0 && phase == Party.Play )
			{
				var from = new Vector2( at.x - party.At[dark.It].x, at.z - party.At[dark.It].z );
				fled = length( from ) < ScareReach && dot( new Vector2( go.x, go.z ), from ) > 0f;
			}
		}
		var arcade = Scene.First<Arcade>();
		if ( Show == RevelerShow.Match && !finale && party.Floor == Party.Arcade && arcade.IsValid() && arcade.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) )
		{
			var hit = arcade.Hit[k]; var flip = arcade.Flip[k];
			var me = new Vector2( at.x, at.z );
			float nearest = 1e9f;
			arc = true; frenzy = arcade.FrenzyUntil > now; tilt = arcade.Tilt;
			cheering = phase == Party.Play && party.DecidedAt > 0f;
			if ( hit.z > 0f ) tossAt = hit.z;
			if ( hit.w > 0f ) picked = hit.w;
			if ( flip.z > 0.5f && flip.y > 0f ) flipAt = flip.y;
			for ( int i = 0; i < Loop.Rolled( Arcade.Balls ); i++ )
			{
				var ball = arcade.Ball[i]; var rolls = arcade.BallGo[i];
				if ( (int)ball.w != Arcade.Rolling || arcade.BallIs[i].x > 0.5f ) continue;
				var v = new Vector2( rolls.x, rolls.y ); var gap = me - new Vector2( ball.x, ball.y );
				float fast = length( v ), far = length( gap );
				if ( fast <= Arcade.KillSpeed ) continue;
				nearest = min( nearest, far );
				if ( far < DangerReach && dot( v, gap ) > 0.3f * fast * far ) scared = true;
			}
			scared = scared && phase == Party.Play;
			if ( nearest < MissReach ) pin.w = 1f;
			else if ( pin.w > 0.5f && nearest > MissReach + 0.5f )
			{
				pin.w = 0f;
				if ( state == Party.Alive && phase == Party.Play && now - tossAt > 0.8f && stunned <= 0.02f && now - pin.z > 2f ) pin.z = now;
			}
		}
		var war = Scene.First<War>();
		bool field = false, parading = Show == RevelerShow.War, drilling = Show == RevelerShow.WarDrill;
		var shape = Vector4.Zero; var sight = Vector4.Zero;
		if ( parading )
		{
			var post = WarDrill.Stand( k, War.Soldier );
			float march = k == 1 || k == 3 || k == 6 ? War.SoldierSpeed : 0f;
			field = true; scared = k == 6;
			at = new Vector4( post.x, party.Ground, post.z, post.w ); go = new Vector4( 0.7071f * march, 0f, 0.7071f * march, 0f );
			sight = new Vector4( k == 2 || k == 3 || k == 5 ? 1f : k == 4 ? 0.7f : 0f, k == 4 ? Party.Max + 1f : 0f, k == 5 ? floor( now / 1.6f ) * 1.6f : 0f, 0f );
			shape = new Vector4( War.Soldier, k == 7 ? floor( now / 2.2f ) * 2.2f + 0.001f : 0f, War.Plane, 0f );
		}
		else if ( drilling )
		{
			var unit = WarDrill.Unit( k, now );
			field = true; shape = WarDrill.Form( k, now ); sight = WarDrill.Aim( k, now );
			at = new Vector4( unit.x, party.Ground + unit.y, unit.z, unit.w ); go = WarDrill.Go( k, now );
			if ( WarDrill.Fate( k, now ).x > 0f ) { state = Party.Down; at.y = party.Ground; go = Vector4.Zero; }
		}
		else if ( Show == RevelerShow.Match && !finale && party.Floor == Party.War && war.IsValid() && war.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) )
		{
			field = true; shape = war.Form[k]; sight = war.Aim[k];
			cheering = phase == Party.Play && party.DecidedAt > 0f;
			if ( state == Party.Alive && phase == Party.Play && (int)floor( shape.x + 0.5f ) == War.Soldier )
				scared = WarWatch.Deadly( WarWatch.Threat( war, k, new Vector3( at.x, at.y - party.Ground, at.z ), now ) & (WarWatch.Bit( War.Bomb ) | WarWatch.Bit( War.Shell )), War.Soldier );
		}
		var sky = Scene.First<Sky>();
		bool aloft = false;
		if ( Show == RevelerShow.Sky || Show == RevelerShow.SkyDrill )
		{
			var craft = global::SkyDrill.Craft( Show == RevelerShow.Sky ? global::SkyDrill.Parade : global::SkyDrill.Drill, k, now, party.Floor == Party.Sky && party.Phase != Party.Results ? SkyTable.Altitude : SkyUnit.Parked );
			aloft = true; state = k < party.Players ? Party.Alive : Party.Absent;
			at = new Vector4( craft.x, party.Ground + craft.y, craft.z, craft.w ); go = Vector4.Zero;
		}
		else if ( Show == RevelerShow.Match && !finale && state == Party.Alive && party.Floor == Party.Sky && sky.IsValid() && sky.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) ) aloft = true;
		var race = Scene.First<Race>();
		bool karting = false;
		int raced = Show == RevelerShow.Race ? RaceShow.Parade : Show == RevelerShow.RaceDrill ? RaceShow.Drill : 0;
		if ( raced != 0 ) { karting = k < party.Players; state = karting ? Party.Alive : Party.Absent; }
		else if ( Show == RevelerShow.Match && !finale && state == Party.Alive && party.Floor == Party.Race && race.IsValid() && race.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) ) karting = true;
		if ( karting )
		{
			var crossed = RaceKart.Done( race, raced, k, now );
			stunned = RaceKart.Spinning( RaceKart.Push( race, raced, k, now ), now ) > 0f ? 1f : 0f;
			taunting = taunting || crossed.x > 0f || (crossed.z > 0f && now - crossed.z < 1.1f);
			actedAt = RaceKart.Item( race, raced, k, now ).w;
			go = Vector4.Zero;
		}
		var park = Scene.First<Skate>();
		bool boarding = false, bailed = false, rising = false;
		int skated = Show == RevelerShow.Skate ? SkateShow.Parade : Show == RevelerShow.SkateDrill ? SkateShow.Drill : 0, skAct = -1;
		float skFrom = 0f, skRate = 1f, skFade = 0.12f, skCue = -10f, fell = 0f;
		bool skLoops = true;
		var rider = Vector4.Zero; var ridden = Vector4.Zero; var trick = Vector4.Zero; var deck = Vector4.Zero; var slant = Vector4.Zero;
		if ( skated != 0 ) { boarding = k < party.Players; state = boarding ? Party.Alive : Party.Absent; }
		else if ( Show == RevelerShow.Match && !finale && state == Party.Alive && party.Floor == Party.Skate && park.IsValid() && park.Set && (phase == Party.Intro || phase == Party.Play) ) boarding = true;
		if ( boarding )
		{
			rider = SkateDeck.Rider( park, skated, k, now ); ridden = SkateDeck.Ride( park, skated, k, now ); trick = SkateDeck.Trick( park, skated, k, now );
			deck = SkateDeck.Board( park, skated, k, now ); slant = SkateDeck.Lean( park, skated, k, now );
			var rolls = SkateDeck.RiderGo( park, skated, k, now ); var rode = Rode[k];
			int doing = SkateDeck.Doing( ridden ), before = (int)floor( rode.x + 0.5f ), held = (int)floor( trick.x + 0.5f );
			float banked = now - SkateDeck.Score( park, skated, k, now ).w, pushed = now - slant.w, fast = length( new Vector3( rolls.x, rolls.y, rolls.z ) ), spent = max( now - ridden.y, 0f );
			if ( doing != before )
			{
				if ( doing == Skate.Rolling && (before == Skate.Flying || before == Skate.Grinding) ) Landed[k] = now;
				if ( doing == Skate.Bailed ) rode.y = ridden.y;
				rode.x = doing;
			}
			bailed = doing == Skate.Bailed; fell = bailed ? spent : now - rode.y; rising = !bailed && fell < Skate.BailSeconds + RiseSeconds;
			if ( bailed && spent < FlungSeconds ) { skAct = RevGl.RV_WINDMILL; skRate = 1.6f; skFade = 0.06f; }
			else if ( bailed && spent < SprawlSeconds ) { skAct = RevGl.RV_SPRAWL_0 + 2 * (k & 3); skFade = 0.1f; }
			else if ( bailed || rising ) { skAct = RevGl.RV_GETUP_0 + 2 * (k & 3); skLoops = false; skFrom = 0.65f + (fell - SprawlSeconds) * RiseRate; skRate = RiseRate; skFade = 0.2f; }
			else if ( doing == Skate.Grinding ) skAct = RevGl.RV_SKATE_GRIND;
			else if ( doing == Skate.Flying && held == Skate.Grab && trick.z < 1f ) skAct = RevGl.RV_SKATE_GRAB;
			else if ( doing == Skate.Flying && deck.w < 0.5f ) { skAct = RevGl.RV_SKATE_FLIP; skFade = 0.08f; }
			else if ( doing == Skate.Flying ) { skAct = RevGl.RV_SKATE_AIR; skLoops = false; skFrom = spent; skFade = 0.07f; }
			else if ( doing == Skate.Crouched ) { skAct = RevGl.RV_SKATE_CROUCH; skLoops = false; skFrom = 0.4f * clamp( ridden.w, 0f, 1f ) * clamp( 1f - spent / 0.2f, 0f, 1f ); }
			else if ( now - Landed[k] < 0.5f ) { skAct = RevGl.RV_SKATE_LAND; skLoops = false; skFrom = now - Landed[k]; skFade = 0.06f; }
			else if ( banked >= 0f && banked < 0.7f ) { skAct = RevGl.RV_SKATE_CHEER; skLoops = false; skFrom = banked; }
			else if ( slant.z > 0.5f || (pushed >= 0f && pushed < PushSeconds) ) { skAct = RevGl.RV_SKATE_PUSH; skLoops = false; skFrom = PushFrom + max( pushed, 0f ) * PushRate; skRate = PushRate; skCue = slant.w; }
			else if ( abs( rolls.w ) > 2.2f || abs( slant.x ) > 0.25f || now - Landed[k] < 1.1f ) skAct = RevGl.RV_SKATE_BALANCE;
			else { skAct = RevGl.RV_SKATE_RIDE; skRate = fast > 7f ? 1.3f : fast > 2.5f ? 1f : 0.7f; skFade = 0.2f; }
			Rode[k] = rode;
			at = new Vector4( rider.x, Party.Level( Party.Skate ) + rider.y, rider.z, rider.w ); go = Vector4.Zero;
			stunned = bailed && spent >= FlungSeconds ? 1f : 0f; taunting = false; actedAt = -10f;
		}
		var dirt = Scene.First<Moto>();
		bool biking = false;
		int motoed = Show == RevelerShow.Moto ? MotoShow.Parade : Show == RevelerShow.MotoSpill ? MotoShow.Spill : Show == RevelerShow.MotoDrill ? MotoShow.Drill : 0, mtAct = -1, mtDoing = Moto.Riding;
		float mtFrom = 0f, mtFade = 0.15f, mtSpent = 0f;
		bool mtLoops = true;
		var thrownTo = Vector4.Zero; var hang = Vector4.Zero;
		if ( motoed != 0 ) { biking = k < party.Players; state = biking ? Party.Alive : Party.Absent; }
		else if ( Show == RevelerShow.Match && !finale && state == Party.Alive && party.Floor == Party.Moto && dirt.IsValid() && dirt.Set && (phase == Party.Intro || phase == Party.Play || phase == Party.Break) ) biking = true;
		if ( biking )
		{
			var ride = MotoBike.Ride( dirt, motoed, k, now ); var bike = MotoBike.Bike( dirt, motoed, k, now ); var kick = MotoBike.Kick( dirt, motoed, k, now ); var astride = Astride[k];
			hang = MotoBike.Lean( dirt, motoed, k, now ); thrownTo = MotoBike.Rider( dirt, motoed, k, now );
			int before = (int)floor( astride.x + 0.5f );
			float lash = MotoBike.Kicking( hang, now ), reel = MotoBike.Reeling( kick, now ), led = motoed != 0 ? MotoShow.Passed( motoed, k, now ) : astride.z;
			mtDoing = MotoBike.Doing( ride ); mtSpent = max( now - ride.y, 0f );
			if ( motoed == 0 )
				for ( int i = 0; i < Loop.Rolled( Moto.Events ); i++ )
				{
					var told = dirt.Event[i];
					if ( (int)floor( told.w + 0.5f ) == Moto.Passed && (int)floor( dirt.EventIs[i].x + 0.5f ) == k && told.z > led ) led = told.z;
				}
			if ( mtDoing != before && mtDoing == Moto.Riding && (before == Moto.Flying || before == Moto.Mounting) ) astride.y = now;
			Astride[k] = new Vector4( mtDoing, astride.y, led, 0f );
			float down = now - astride.y, pumped = now - led;
			if ( mtDoing == Moto.Tumbling && mtSpent < TossedSeconds ) { mtAct = RevGl.RV_WINDMILL; mtFade = 0.05f; }
			else if ( mtDoing == Moto.Tumbling ) { mtAct = RevGl.RV_SPRAWL_0 + 2 * ((3 * k + 3) & 3); mtFade = 0.08f; }
			else if ( mtDoing == Moto.Running ) { mtAct = RevGl.RV_SPRINT; mtFade = 0.12f; }
			else if ( mtDoing == Moto.Mounting ) { mtAct = RevGl.RV_MOTO_MOUNT; mtLoops = false; mtFrom = mtSpent; mtFade = 0.07f; }
			else if ( mtDoing == Moto.Stalled ) { mtAct = RevGl.RV_MOTO_STALL; mtFade = 0.2f; }
			else if ( reel >= 0f ) { mtAct = MotoBike.Shoved( dirt, motoed, k, now ) > 0f ? RevGl.RV_MOTO_KICKED_R : RevGl.RV_MOTO_KICKED_L; mtLoops = false; mtFrom = reel; mtFade = 0.05f; }
			else if ( lash >= 0f ) { mtAct = kick.x > 0f ? RevGl.RV_MOTO_KICK_R : RevGl.RV_MOTO_KICK_L; mtLoops = false; mtFrom = lash * MotoBike.KickSeconds; mtFade = 0.04f; }
			else if ( mtDoing == Moto.Flying ) { mtAct = bike.w > 0.08f ? RevGl.RV_MOTO_AIR_UP : bike.w < -0.1f ? RevGl.RV_MOTO_AIR_DOWN : RevGl.RV_MOTO_RIDE; mtFade = 0.16f; }
			else if ( MotoBike.Gated( dirt, motoed, k ) ) { mtAct = RevGl.RV_MOTO_GATE; mtFade = 0.25f; }
			else if ( down < LandedSeconds ) { mtAct = RevGl.RV_MOTO_LAND; mtLoops = false; mtFrom = down; mtFade = 0.06f; }
			else if ( hang.y > 0.35f ) { mtAct = RevGl.RV_MOTO_WOBBLE; mtFade = 0.1f; }
			else if ( pumped >= 0f && pumped < PumpedSeconds ) { mtAct = RevGl.RV_MOTO_PUMP; mtLoops = false; mtFrom = pumped; mtFade = 0.1f; }
			else if ( hang.z > 0.5f ) { mtAct = RevGl.RV_MOTO_OPEN; mtFade = 0.2f; }
			else { mtAct = RevGl.RV_MOTO_RIDE; mtFade = 0.2f; }
			bool afoot = mtDoing == Moto.Running;
			at = new Vector4( thrownTo.x - MotoBike.Scroll( dirt, motoed ), Party.Level( Party.Moto ) + thrownTo.y, thrownTo.z, afoot ? thrownTo.w : 1.5707963f );
			go = afoot ? new Vector4( sin( thrownTo.w ) * Moto.RunSpeed, 0f, cos( thrownTo.w ) * Moto.RunSpeed, 0f ) : Vector4.Zero;
			stunned = mtDoing == Moto.Tumbling && mtSpent >= TossedSeconds ? 1f : 0f; taunting = false; actedAt = -10f;
		}
		var molten = Scene.First<Lava>();
		bool hopping = false, crushed = false, burned = false, engulfed = false, midair = false, lvLoops = true;
		int lvAct = -1;
		float lvFrom = 0f, lvRate = 1f, lvFade = 0.1f, lvCue = -10f, perch = 0f, lvStretch = 1f, lvTilt = 0f;
		bool brink = false;
		var lvOver = new Vector3( 1f, 0f, 0f );
		if ( Show == RevelerShow.Lava || (Show == RevelerShow.Match && !finale && party.Floor == Party.Lava && molten.IsValid() && molten.Set && (phase == Party.Intro || phase == Party.Play) && (state == Party.Alive || state == Party.Down)) )
		{
			bool drill = Show == RevelerShow.Lava;
			float foot = drill ? party.Ground : Party.Level( Party.Lava ), beat = Wrapped( now, 1.6f ), pulls = 1f, sunk = 0f, aloft2 = 0f, reels = 0f, below = 0f;
			bool flows = false;
			var hop = new Vector4( at.x, 0f, at.z, at.w ); var doing = Vector4.Zero; var slam = new Vector4( -10f, 0f, -10f, -1f ); var hopGo = Vector4.Zero;
			if ( drill )
			{
				float tossedUp = Wrapped( now, 2.4f ), u = clamp( beat, 0f, 1f );
				if ( k == 0 && beat < 0.63f ) { doing = new Vector4( Lava.Jumping, now - beat, 0f, 0f ); hop.y = 9.4f * beat - 15f * beat * beat; }
				if ( k == 1 ) { doing = new Vector4( Lava.Dropping, 1f, 0f, 0f ); hop.y = 1.2f; }
				if ( k == 2 ) slam = new Vector4( now - beat, 1f, -10f, -1f );
				if ( k == 3 ) doing = new Vector4( Lava.Hanging, 1f, 0f, 0f );
				if ( k == 4 ) { doing = new Vector4( beat < 1f ? Lava.Climbing : Lava.Standing, floor( now / 1.6f ) * 1.6f, 0f, u ); hop.y = 1.2f * smoothstep( 0f, 0.7f, u ); }
				if ( k == 5 ) doing = new Vector4( Lava.Reeling, 1f, 0f, 0f );
				if ( k == 6 ) { doing = new Vector4( Lava.Gone, now - tossedUp, 0f, 0f ); hop.y = 9f * tossedUp - 15f * tossedUp * tossedUp; }
				if ( k == 7 ) doing = new Vector4( Lava.Gone, 1f, 0f, 1f );
			}
			else
			{
				var pile = Scene.First<LavaDrop>();
				hop = molten.Hopper[k]; doing = molten.Act[k]; slam = molten.Stomp[k]; hopGo = molten.HopperGo[k]; pulls = molten.Pull[k].y; sunk = molten.Level;
				if ( pile.IsValid() && pile.Set ) perch = pile.High( new Vector2( hop.x, hop.z ) );
				aloft2 = molten.Air[k].x; reels = molten.Air[k].w; flows = molten.Rising; sunk = molten.Level;
				below = molten.Top( pile, new Vector2( hop.x + sin( hop.w ) * Brink, hop.z + cos( hop.w ) * Brink ) );
			}
			int lvDoing = (int)floor( doing.x + 0.5f );
			float spent = max( now - doing.y, 0f ), slammed = now - slam.x, struck = now - slam.z, glide = length( new Vector2( hopGo.x, hopGo.z ) );
			bool hung = lvDoing == Lava.Hanging || lvDoing == Lava.Climbing, flying = lvDoing != Lava.Gone && (hung || aloft2 > 0.5f);
			var bounce = Bounce[k];
			if ( flying ) bounce = new Vector4( 1f, hung ? 4f : max( -hopGo.y, 0f ), bounce.z, bounce.w );
			else if ( bounce.x > 0.5f ) bounce = new Vector4( 0f, 0f, now, lvDoing == Lava.Gone ? 0f : max( clamp( bounce.y / Lava.FallMost, 0.15f, 1f ), slammed < 0.1f ? 0.5f + 0.5f * slam.y : 0f ) );
			Bounce[k] = bounce;
			float came = now - bounce.z;
			if ( lvDoing == Lava.Gone ) lvStretch = doing.w > 0.5f ? 1f : 1f + Scorch * exp( -5f * spent );
			else if ( hung ) lvStretch = lvDoing == Lava.Hanging ? 1f + Hung : mix( 1f + Hung, 0.9f, smoothstep( 0.3f, 0.75f, doing.w ) );
			else if ( lvDoing == Lava.Reeling ) lvStretch = 1f - Snap * exp( -12f * max( struck, 0f ) );
			else if ( flying && hopGo.y > 0f ) lvStretch = mix( 1f + Rise * hopGo.y, Crouch, lvDoing == Lava.Jumping ? 1f - smoothstep( 0f, Spring, spent ) : 0f );
			else if ( flying ) lvStretch = 1f + Plunge * max( -hopGo.y, 0f );
			else lvStretch = 1f - Squash * bounce.w * exp( -SquashFade * came ) * cos( SquashRing * came );
			if ( glide > 0.5f && lvDoing == Lava.Reeling ) { lvOver = new Vector3( hopGo.z, 0f, -hopGo.x ) / glide; lvTilt = -Reel * exp( -2.5f * max( struck, 0f ) ); }
			else if ( glide > 0.5f && flying && !hung ) { lvOver = new Vector3( hopGo.z, 0f, -hopGo.x ) / glide; lvTilt = Dive * clamp( hopGo.y / 6f, -1f, 1f ) * min( glide / Party.WalkSpeed, 1f ); }
			if ( lvDoing == Lava.Standing && state == Party.Alive && struck > reels && struck - reels < Stagger ) stunned = 1f;
			brink = flows && lvDoing == Lava.Standing && below < hop.y - 0.6f && below < sunk + 0.05f;
			hopping = true; perch += foot;
			midair = lvDoing == Lava.Jumping || lvDoing == Lava.Dropping || lvDoing == Lava.Reeling || lvDoing == Lava.Hanging || lvDoing == Lava.Climbing;
			at = new Vector4( hop.x, foot + hop.y, hop.z, hop.w ); go = new Vector4( hopGo.x, 0f, hopGo.z, 0f );
			taunting = taunting && lvDoing == Lava.Standing; actedAt = -10f; lvCue = doing.y;
			if ( lvDoing == Lava.Gone )
			{
				crushed = doing.w > 0.5f; burned = !crushed; state = Party.Down;
				go = new Vector4( 0f, burned ? 1f : 0f, 0f, burned ? spent * 6f : 0f );
				engulfed = burned && hop.y < sunk - Engulfed;
			}
			else if ( state != Party.Alive ) engulfed = true;
			else if ( lvDoing == Lava.Hanging || lvDoing == Lava.Climbing ) { lvAct = RevGl.RV_LAVA_CLIMB; lvLoops = false; lvFrom = doing.w * RevGl.rvSeconds( RevGl.RV_LAVA_CLIMB ); lvRate = lvDoing == Lava.Hanging ? 0.02f : RevGl.rvSeconds( RevGl.RV_LAVA_CLIMB ) / max( pulls, 0.1f ); lvFade = 0.05f; go = Vector4.Zero; }
			else if ( lvDoing == Lava.Reeling ) { lvAct = RevGl.RV_LAVA_REEL; lvRate = 1.3f; lvFade = 0.06f; stunned = 1f; go = Vector4.Zero; }
			else if ( lvDoing == Lava.Jumping && (drill || hopGo.y > -2.5f) ) { lvAct = RevGl.RV_LAVA_JUMP; lvLoops = false; lvFrom = spent; lvFade = 0.05f; }
			else if ( lvDoing == Lava.Jumping || lvDoing == Lava.Dropping ) { lvAct = RevGl.RV_FALL; lvFade = 0.14f; }
			else if ( slammed >= 0f && slammed < (glide > 2.5f ? 0.24f : StompSeconds) && slam.y > 0.25f ) { lvAct = RevGl.RV_LAVA_STOMP; lvLoops = false; lvFrom = slammed; lvFade = 0.04f; lvCue = slam.x; }
		}
		int form = (int)floor( shape.x + 0.5f ), formerly = (int)floor( shape.z + 0.5f );
		float changed = field && shape.y > 0f ? now - shape.y : 99f, firedAt = field && sight.z > 0f ? sight.z : -10f;
		bool soldier = !field || form == War.Soldier, riding = field && state == Party.Alive && !soldier, armed = field && soldier && state == Party.Alive;
		bool aiming = armed && (sight.x > 0.02f || (Show == RevelerShow.Match && party.Wish[k].w > 0.5f)), locked = aiming && sight.y > 0.5f;
		bool touching = armed && formerly == War.Plane && changed < War.ChangeSeconds + TouchSeconds;
		float fit = !field || state != Party.Alive ? 1f : !soldier ? 1f - clamp( changed / 0.12f, 0f, 1f ) : formerly == War.Tank ? clamp( changed / 0.2f, 0f, 1f ) : 1f;
		if ( field ) { taunting = false; actedAt = -10f; mode = Party.Walk; }
		bool tossed = arc && state == Party.Alive && now - tossAt < TossSeconds;
		bool skidding = arc && phase == Party.Break && state == Party.Alive && tilt > 0.02f;
		bool flipping = arc && now - flipAt < FlipSeconds, relieved = arc && now - pin.z < PhewSeconds && !tossed;
		if ( skidding ) { at.w = 0f; stunned = 0f; }
		var note = Cue[k];
		bool shocked = lamped && it && stunned > 0.02f && now - shockAt < 1.4f;
		if ( !shocked && note.y > 0.5f && lamped && it ) note.x = now;
		if ( dazzle && lamped && note.w < -5f ) note.w = now;
		if ( !dazzle || !lamped ) note.w = -10f;
		if ( Show == RevelerShow.Dark && k == 7 && Wrapped( now, 3f ) < dt ) note.w = now;
		note.y = shocked ? 1f : 0f;
		float roared = lamped && it ? now - note.x : 10f, tagged = lamped ? now - tagAt : 10f;
		bool gleeful = lamped && !it && state == Party.Alive && tagged >= TagSeconds && tagged < GleeSeconds;
		bool mine = party.Bot[k] == 0, hidden = lamped && !it && steady < 0.5f;
		float see = !lamped || mine || it || surge ? 1f : smoothstep( 0.3f, 0.75f, bright );
		Seen[k] = new Vector4( mix( Seen[k].x, see, 1f - exp( -12f * dt ) ), mix( Seen[k].y, lamped && it ? 1f : 0f, 1f - exp( -10f * dt ) ), 0f, 0f );
		bool blown = party.Floor == Party.Dark && Show == RevelerShow.Match && !finale;
		bool thrown = (dig || arc || field || blown || burned || crushed) && state == Party.Down, lain = crushed || (thrown && !burned && at.y <= party.Ground + 0.02f && go.y <= 0f);
		bool flat = (arc && lain) || crushed, stays = Show == RevelerShow.Match && party.Floor == Party.Arcade && state == Party.Falling && pin.x > 0.4f;
		if ( !lain ) pin.y = -1f;
		else if ( pin.y < 0f ) pin.y = now;
		pin.x = mix( pin.x, flat || stays ? 1f : 0f, 1f - exp( -(flat ? 30f : 7f) * dt ) );
		Pin[k] = pin;
		bool marked = (dig || field || blown) && (party.State[k] == Party.Down || (party.State[k] == Party.Falling && Soot[k] > 0.4f));
		if ( Show != RevelerShow.Match ) marked = thrown && (dig || field);
		if ( burned ) marked = true;
		Soot[k] = mix( Soot[k], marked ? Sooty : 0f, 1f - exp( -(marked ? 14f : 3f) * dt ) );
		if ( dig ) actedAt = -10f;

		bool loser = rank >= 3, lying = lain;
		float landed = results - lands, crown = results - crownAt;
		uint luck = Random.Hash( (uint)(k * 53 + 7), (uint)party.Luck );
		int kind = (rank + party.Luck) & 3, act = -1;
		float lie = 1.5f + Random.Float( luck ), up = lie + GetUpSeconds, actFrom = 0f, actFade = 0.3f;
		bool actLoops = true, actNow = false;
		if ( finale && loser )
		{
			float way = Tau * Random.Float( luck + 1u ), far = 0.2f + 0.35f * Random.Float( luck + 2u );
			at = new Vector4( at.x + sin( way ) * far, at.y, at.z + cos( way ) * far, at.w );
		}
		if ( finale && stage == Party.Landed )
		{
			var step = Party.PodiumAt( 0 );
			float front = at.w, yaw = front, podium = atan( step.x - at.x, step.z - at.z ), told = 0f;
			int row = -1;
			if ( loser && landed < lie ) { act = RevGl.RV_SPRAWL_0 + 2 * kind; actFade = 0.08f; actNow = true; lying = true; yaw = front + (Random.Float( luck + 3u ) - 0.5f) * Tau; }
			else if ( loser && landed < up ) { act = RevGl.RV_GETUP_0 + 2 * kind; actLoops = false; actFade = 0.2f; actNow = true; actFrom = landed - lie; yaw = front + (Random.Float( luck + 4u ) - 0.5f) * 0.9f; }
			else if ( loser )
			{
				float turned = crown - 0.5f - 0.3f * (rank - 3);
				bool crowned = turned > 0f;
				row = (crowned ? RevGl.RV_ROW_CROWNED : RevGl.RV_ROW_HEAP) + (rank - 3 + party.Luck) % RevGl.RV_ROWS_HEAP;
				told = crowned ? turned : landed - up;
				yaw = crowned ? podium : front + (Random.Float( luck + 4u ) - 0.5f) * 0.9f;
			}
			else if ( landed < (rank == 0 ? HeroSeconds : LandSeconds) ) { act = rank == 0 ? RevGl.RV_LAND_HERO : RevGl.RV_LAND; actLoops = false; actFade = 0.07f; actNow = true; actFrom = landed; }
			else { row = RevGl.RV_ROW_WINNER + rank; told = landed - (rank == 0 ? HeroSeconds : LandSeconds); }
			if ( row >= 0 )
			{
				var beat = RevGl.rvAct( row, told );
				int plays = (int)beat.z & 3;
				act = (int)beat.x; actFrom = told - beat.y;
				if ( act == RevGl.RV_SIT_GROUND || Clip[k] - (Clip[k] & 1) == RevGl.RV_SIT_GROUND ) actFade = 0.6f;
				if ( rank == 0 ) yaw = front + (plays == 1 ? -0.7f : plays == 3 ? 0.7f : 0f);
				else if ( !loser ) yaw = act == RevGl.RV_LOOK_UP || act == RevGl.RV_SLOWCLAP ? podium : front + (plays == 2 ? (rank == 1 ? -0.5f : 0.5f) : 0f);
				float chorus = crown - ChorusAt;
				if ( chorus > 0f && chorus < RevGl.rvSeconds( RevGl.RV_DANCE_0 + 2 ) && act != RevGl.RV_SIT_GROUND && (!loser || (rank & 1) == 1) ) { act = RevGl.RV_DANCE_0 + 2; actFrom = chorus; if ( !loser ) yaw = front; }
				if ( taunting ) { act = RevGl.RV_TAUNT_0 + 2 * (k % 4); actFrom = 0f; actFade = 0.16f; }
			}
			at.w = yaw;
		}

		var hull = Vector2.Zero;
		float bench = 0f;
		bool afloat = mode == Party.Boat && (phase == Party.Intro || phase == Party.Play || phase == Party.Break);
		if ( Show == RevelerShow.Match && afloat && (state == Party.Alive || state == Party.Down) )
		{
			var flood = Scene.First<Flood>();
			if ( flood.IsValid() )
			{
				at = flood.Rider( k );
				go = new Vector4( flood.BoatGo[k].x, 0f, flood.BoatGo[k].y, 0f );
				bench = Flood.SeatHeight( Flood.HullOf( k ) );
				if ( state == Party.Alive ) hull = new Vector2( flood.BoatTilt[k].x, flood.BoatTilt[k].y );
			}
		}

		int was = Was[k];
		if ( state != was )
		{
			Was[k] = state; Since[k] = now;
			if ( was == Party.Falling && state == Party.Alive && !finale ) Landed[k] = now;
			if ( was == Party.Absent ) { Facing[k] = at.w; Spin[k] = 0f; Sway[k] = new Vector4( 0f, go.x, 0f, go.z ); }
		}
		float since = now - Since[k];
		bool capsized = state == Party.Down && mode == Party.Boat;
		bool pinned = Show == RevelerShow.Match && party.Floor == Party.Alley && (phase == Party.Intro || phase == Party.Play);
		bool gone = pinned || state == Party.Absent || (finale && stage == Party.Waiting) || (capsized && since > DownSeconds) || (state == Party.Down && !capsized && at.y < party.Ground - Party.Sink + 0.5f) || (riding && fit <= 0.01f) || aloft || engulfed;
		bool seated = (afloat && state == Party.Alive) || karting;
		bool upright = state == Party.Alive;

		var velocity = new Vector2( go.x, go.z );
		float speed = velocity.Length;
		if ( speed > 0.2f ) Moved[k] = now;
		var sway = Sway[k];
		var push = (velocity - new Vector2( sway.y, sway.w )) / max( dt, 0.004f );
		float give = mode == Party.Walk ? 0.014f : 0.03f, most = mode == Party.Walk ? 0.15f : 0.38f;
		var lean = upright ? push * give : Vector2.Zero;
		if ( lean.Length > most ) lean = lean.Normal * most;
		float acted = now - actedAt;
		var ahead = new Vector2( sin( Facing[k] ), cos( Facing[k] ) );
		if ( upright && stunned > 0.02f ) lean += new Vector2( cos( now * 6.5f + k ), sin( now * 6.5f + k ) ) * (seated ? 0.22f : 0.17f);
		if ( upright && !seated && acted < 0.3f ) lean += ahead * (0.2f * (1f - acted / 0.3f));
		if ( armed && now - firedAt < 0.3f ) lean -= ahead * (0.3f * (1f - (now - firedAt) / 0.3f));
		if ( brink && upright && speed < 0.6f ) lean += ahead * (0.1f + 0.12f * sin( now * 9f + k ));
		if ( finale ) lean = Vector2.Zero;
		var eased = mix( new Vector2( sway.x, sway.z ), lean, 1f - exp( -7f * dt ) );
		Sway[k] = new Vector4( eased.x, velocity.x, eased.y, velocity.y );

		float turn = Wrapped( at.w - Facing[k] + Pi, Tau ) - Pi;
		if ( !shocked ) Facing[k] += turn * (1f - exp( -(finale && upright && !lying ? 4.5f : hopping && upright ? 40f : 14f) * dt ));

		float spin = Spin[k];
		if ( capsized ) spin = min( spin + dt * 3.4f, Pi );
		else if ( lain ) { spin = Wrapped( spin + Pi, Tau ) - Pi; spin *= exp( -(arc ? 45f : 18f) * dt ); }
		else if ( !upright ) spin = go.w;
		else if ( tossed ) spin = Tau * smoothstep( 0f, 1f, (now - tossAt) / TossSeconds );
		else { spin = Wrapped( spin + Pi, Tau ) - Pi; spin *= exp( -(finale ? 40f : 11f) * dt ); }
		Spin[k] = spin;

		var feet = new Vector3( at.x, at.y, at.z );
		float tried = fitting ? wardrobe.Clock - wardrobe.ReactAt : -1f;
		if ( tried >= 0f && tried < 0.3f ) feet.y += 0.1f * size * sin( Pi * tried / 0.3f );
		int move = !(dig || arc || field) || !upright ? 0 : cheering ? Cheers : now - laid < LaySeconds ? Lays : now - picked < PumpSeconds ? Pumps : flipping ? Flips : relieved ? Phews : scared ? Panics : 0;
		if ( arc && (tossed || skidding || stunned > 0.02f) ) move = 0;
		if ( armed && formerly == War.Plane && changed < War.ChangeSeconds ) { float fall = changed / War.ChangeSeconds; feet.y = max( feet.y, party.Ground + War.Altitude * (1f - fall * fall) ); }
		if ( move == Pumps ) feet.y += 0.32f * size * sin( Pi * clamp( (now - picked) / PumpSeconds, 0f, 1f ) );
		if ( tossed ) { float u = (now - tossAt) / TossSeconds; feet.y += TossHeight * size * 4f * u * (1f - u); }
		if ( move == Phews )
		{
			float hop = sin( Pi * clamp( (now - pin.z) / 0.4f, 0f, 1f ) ), side = (k & 1) == 0 ? 0.32f : -0.32f;
			feet += new Vector3( cos( Facing[k] ) * side, 0.3f, -sin( Facing[k] ) * side ) * (hop * size);
		}
		if ( move == Cheers ) feet.y += 0.24f * size * abs( sin( now * 8f + k * 1.7f ) );
		if ( gleeful && speed > 0.2f ) feet.y += 0.22f * size * abs( sin( (tagged - TagSeconds) * 9.5f ) );
		if ( shocked ) feet += new Vector3( Random.Float( Random.Hash( (uint)(now * 30f), (uint)k ) ) - 0.5f, 0f, Random.Float( Random.Hash( (uint)(now * 30f), (uint)k + 9u ) ) - 0.5f ) * 0.08f;
		if ( seated ) feet.y += SeatLift;
		if ( capsized ) feet.y -= smoothstep( 0f, DownSeconds, since ) * 1.6f;
		var pivot = new Vector3( 0f, (seated ? 0.35f : 0.95f) * size, 0f );
		float bearing = k * 2.4f + 0.6f;
		var over = tossed && speed > 0.5f ? new Vector3( velocity.y, 0f, -velocity.x ) / speed : new Vector3( cos( bearing ), 0f, sin( bearing ) );
		var tumble = RevGl.rvTurnAbout( over, spin );
		if ( hopping && upright && lvTilt != 0f ) tumble = RevGl.rvTurnAbout( lvOver, lvTilt );
		var rocked = RevGl.rvTurnMul( RevGl.rvTurnAbout( new Vector3( 1f, 0f, 0f ), hull.y ), RevGl.rvTurnAbout( new Vector3( 0f, 0f, 1f ), hull.x ) );
		var aboard = RevGl.rvTurnMul( RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), Facing[k] ), rocked );
		var stood = RevGl.rvTurnMul( RevGl.rvLeaning( eased ), aboard );
		var above = new Vector3( 0f, bench, 0f );
		feet += RevGl.rvTurned( aboard, above ) - above;
		var place = feet + pivot - RevGl.rvTurned( tumble, pivot );
		bool rigged = RevGl.rvRigged( slot );
		bool shown = !gone && !off && rigged;
		float lay = flat && pin.y >= 0f ? now - pin.y : 9f, rings = exp( -7f * lay ) * cos( 34f * lay ), tip = crushed ? 0f : 0.42f * exp( -2.4f * lay ) * pin.x, round = lay * (7f + 8f * lay);
		float broad = size * (1f + Spread * pin.x * (1f - 0.6f * rings));
		var coin = RevGl.rvTurnAbout( new Vector3( cos( round ), 0f, sin( round ) ), tip );
		place.y += sin( tip ) * 0.9f * broad * pin.x;
		var posed = RevGl.rvTurnMul( coin, RevGl.rvTurnMul( tumble, stood ) );
		float grown = size * max( fit, 0.02f );
		if ( karting )
		{
			var stance = RaceKart.Stance( race, raced, k, now ); var rides = RaceKart.Pose( stance ); var jolt = RaceKart.Thrown( race, raced, k, now );
			float press = clamp( RaceKart.Tilt( race, raced, k, now ).z, 0f, 1f );
			place = RaceKart.Origin( race, raced, k, now, stance.w ) + RevGl.rvTurned( rides, RaceKart.Bench * new Vector3( 1f, 1f - 0.22f * press, 1f ) * RaceKart.Scale );
			posed = RevGl.rvTurnMul( rides, RevGl.rvTurnMul( RevGl.rvTurnAbout( new Vector3( 0f, 0f, 1f ), -jolt.x ), RevGl.rvTurnAbout( new Vector3( 1f, 0f, 0f ), jolt.y ) ) );
			grown = size * DriverSize;
		}
		if ( boarding )
		{
			var rides = SkateDeck.Stood( rider, ridden, slant );
			place = SkateDeck.Ground( k, rider, ridden, deck ) + RevGl.rvTurned( rides, new Vector3( 0f, SkateDeck.Top( k ), 0f ) );
			posed = rides;
			if ( bailed )
			{
				float flung = clamp( fell / FlungSeconds, 0f, 1f ), lies = (k & 1) == 0 ? 0.7f : -0.9f;
				var middle = new Vector3( 0f, 0.95f * size, 0f );
				var rolled = RevGl.rvTurnAbout( new Vector3( cos( Facing[k] ), 0f, -sin( Facing[k] ) ), Tau * smoothstep( 0f, 1f, flung ) );
				var fallen = new Vector3( rider.x, Party.Level( Party.Skate ) + rider.y + 0.5f * size * sin( Pi * flung ), rider.z );
				place = fallen + middle - RevGl.rvTurned( rolled, middle );
				posed = RevGl.rvTurnMul( rolled, RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), Facing[k] + lies * flung ) );
			}
		}
		if ( biking )
		{
			var heading = RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), 1.5707963f );
			var fallen = new Vector3( at.x, at.y, at.z );
			grown = MotoBike.Scale;
			place = MotoBike.At( dirt, motoed, k, now, Vector3.Zero );
			posed = RevGl.rvTurnMul( MotoBike.Sat( dirt, motoed, k, now ), RevGl.rvTurnAbout( new Vector3( 0f, 0f, 1f ), 0.35f * clamp( hang.x, -0.5f, 0.5f ) ) );
			if ( mtDoing == Moto.Tumbling )
			{
				float flung = clamp( mtSpent / TossedSeconds, 0f, 1f ), lies = (k & 1) == 0 ? 0.5f : -0.6f;
				var middle = new Vector3( 0f, 0.95f * grown, 0f );
				var rolled = RevGl.rvTurnAbout( new Vector3( 0f, 0f, -1f ), Tau * smoothstep( 0f, 1f, flung ) );
				place = fallen + middle - RevGl.rvTurned( rolled, middle );
				posed = RevGl.rvTurnMul( rolled, RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), 1.5707963f + lies * flung ) );
			}
			else if ( mtDoing == Moto.Running )
			{
				place = fallen + new Vector3( 0f, 0.35f * grown * sin( Pi * clamp( mtSpent / SpringSeconds, 0f, 1f ) ), 0f );
				posed = RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), Facing[k] );
			}
			else if ( mtDoing == Moto.Mounting )
			{
				var beside = MotoBike.Origin( dirt, motoed, k, now, 0f ) - new Vector3( MotoBike.Mid * MotoBike.Scale, 0f, 0f );
				place = mix( fallen, beside, smoothstep( 0f, 0.16f, mtSpent ) );
				posed = heading;
			}
		}
		RevGl.rvPlace( slot, shown ? place : new Vector3( 0f, -400f, 0f ), posed, grown, shown );
		if ( hopping && abs( lvStretch - 1f ) > 0.004f ) RevGl.rvPress( slot, new Vector3( grown / sqrt( lvStretch ), grown * lvStretch, grown / sqrt( lvStretch ) ) );
		if ( pin.x > 0.002f ) RevGl.rvPress( slot, new Vector3( broad, size * mix( 1f, Pressed * (1f + 0.9f * rings), pin.x ), broad ) );

		uint torch = sgEntitySlot( RevelerIds.Lamps + (uint)k );
		bool carries = lamped && shown && upright, sneaks = lamped && !it && speed > 0.2f && speed / size < 1.75f;
		var facing = new Vector3( sin( Facing[k] ), 0f, cos( Facing[k] ) );
		note.z = mix( note.z, carries && (hidden || sneaks) ? 1f : 0f, 1f - exp( -6f * dt ) );
		Cue[k] = note;
		if ( carries )
		{
			var hand = RevGl.rvJoint( slot, RevGl.RV_HAND_L ); var elbow = RevGl.rvJoint( slot, RevGl.RV_ELBOW_L );
			var fore = normalize( hand - elbow + facing * 1e-4f );
			var aim = normalize( fore * 0.55f + facing * 0.6f + new Vector3( 0f, -0.1f - 0.75f * note.z, 0f ) );
			float scale = size * TorchSize;
			var grip = hand + fore * (0.05f * size) + aim * (TorchGrip * scale);
			LampAt[k] = new Vector4( grip + aim * (TorchTip * scale), 1f );
			LampDir[k] = new Vector4( aim, note.z );
			RevGl.rvHold( torch, grip, RevGl.rvTurnMul( RevGl.rvFacing( aim, new Vector3( 0f, 1f, 0f ) ), RevGl.rvTurnAbout( new Vector3( 0f, 1f, 0f ), -Pi * 0.5f ) ), scale, true );
		}
		else
		{
			LampAt[k] = Vector4.Zero; LampDir[k] = new Vector4( facing, 0f );
			RevGl.rvHold( torch, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );
		}

		uint tube = sgEntitySlot( RevelerIds.Launchers + (uint)k );
		var girth = Girth[k];
		if ( armed && shown )
		{
			var shoulder = RevGl.rvJoint( slot, RevGl.RV_ARM_R ); var toward = facing;
			int prey = (int)floor( sight.y + 0.5f ) - 1;
			float raise = aiming ? 0.02f : 0.14f;
			if ( locked )
			{
				var quarry = new Vector3( feet.x + facing.x * 6f, feet.y + 7f, feet.z + facing.z * 6f );
				if ( prey >= 0 && prey < Party.Max && !parading )
				{
					var flies = drilling ? WarDrill.Unit( prey, now ) : new Vector4( party.At[prey].x, party.At[prey].y - party.Ground, party.At[prey].z, 0f );
					quarry = new Vector3( flies.x, party.Ground + flies.y, flies.z );
				}
				var sighted = quarry - shoulder;
				float level = length( new Vector2( sighted.x, sighted.z ) );
				raise = clamp( atan( sighted.y, max( level, 0.5f ) ), 0.1f, 1.2f );
				if ( level > 0.5f && sighted.x * facing.x + sighted.z * facing.z > 0.3f * level ) toward = new Vector3( sighted.x, 0f, sighted.z ) / level;
			}
			girth.z = mix( girth.z, raise, 1f - exp( -12f * dt ) );
			float kick = exp( -max( now - firedAt, 0f ) * 9f ), tipped = girth.z + 0.3f * kick;
			var bore = toward * cos( tipped ) + new Vector3( 0f, sin( tipped ), 0f );
			RevGl.rvHold( tube, shoulder + new Vector3( 0f, 0.15f * size, 0f ) + bore * ((0.1f - 0.22f * kick) * size), RevGl.rvFacing( bore, new Vector3( 0f, 1f, 0f ) ), size * LauncherSize * fit, true );
		}
		else RevGl.rvHold( tube, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );

		uint lid = sgEntitySlot( RevelerIds.Heads + (uint)k ), specs = sgEntitySlot( RevelerIds.Faces + (uint)k );
		int onHead = hat >= LookTable.Worn ? min( hat - LookTable.Worn, LookTable.Heads - 1 ) : -1, onFace = mask >= LookTable.Worn ? min( mask - LookTable.Worn, LookTable.Faces - 1 ) : -1;
		if ( hat == LookTable.AsItComes && boarding && (LookTable.BodyWears[body] & 1) == 0 ) onHead = Helmeted( k );
		if ( biking ) onHead = LookTable.MotoHelmets[k & 1];
		bool whole = shown && pin.x < 0.2f, hatted = onHead >= 0 && whole && RevGl.rvWear( lid, sgEntitySlot( RevelerIds.HeadRack + (uint)max( onHead, 0 ) ) );
		var headFit = RevGl.rvHeadFit( max( onHead, 0 ) );
		bool masked = onFace >= 0 && whole && !(hatted && headFit.w < 0f) && RevGl.rvWear( specs, sgEntitySlot( RevelerIds.FaceRack + (uint)max( onFace, 0 ) ) );
		Shed[k] = new Vector4( hat != LookTable.AsItComes || onHead >= 0 ? 1f : 0f, mask != LookTable.AsItComes ? 1f : 0f, 0f, 0f );
		Crown[k] = new Vector4( 0f, 1f, 0f, 1e9f );
		if ( hatted || masked )
		{
			var skull = RevGl.rvJoint( slot, RevGl.RV_HEAD ); var apex = RevGl.rvJoint( slot, RevGl.RV_HEAD_TOP );
			var across = normalize( RevGl.rvJoint( slot, RevGl.RV_EYE_L ) - RevGl.rvJoint( slot, RevGl.RV_EYE_R ) + new Vector3( 1e-5f, 0f, 0f ) );
			var brow = normalize( cross( across, apex - skull ) + new Vector3( 0f, 0f, 1e-5f ) ); var upward = cross( brow, across );
			var fits = RevGl.rvSkull( body ); var faceFit = RevGl.rvFaceFit( max( onFace, 0 ) );
			var faces = RevGl.rvFacing( brow, upward );
			if ( hatted )
			{
				RevGl.rvHold( lid, skull + upward * ((headFit.y * fits.x * WornSize + fits.y) * grown) + brow * ((headFit.z + fits.z) * grown), faces, grown * headFit.x * fits.x * WornSize, true );
				Crown[k] = new Vector4( upward, dot( skull, upward ) + headFit.w * grown );
			}
			if ( masked ) RevGl.rvHold( specs, skull + upward * ((faceFit.y + fits.y) * grown) + brow * ((faceFit.z + fits.z) * grown), faces, grown * faceFit.x * fits.x * WornSize, true );
		}
		if ( !hatted ) RevGl.rvHold( lid, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );
		if ( !masked ) RevGl.rvHold( specs, new Vector3( 0f, -400f, 0f ), new Vector4( 0f, 0f, 0f, 1f ), 1f, false );

		float ease = 1f - exp( -10f * dt );
		bool winged = riding && form == War.Plane;
		bool flown = aloft && state == Party.Alive;
		var kartTop = karting ? RaceKart.Origin( race, raced, k, now, RaceKart.Stance( race, raced, k, now ).w ) + new Vector3( 0f, RaceKart.Tall, 0f ) : Vector3.Zero;
		var top = pinned ? new Vector3( at.x, at.y + AlleyPiece.Tall, at.z ) : karting && !shown ? kartTop : flown ? new Vector3( at.x, at.y + SkyUnit.Tall, at.z ) : riding ? new Vector3( at.x, at.y + (winged ? WarUnit.JetTall : WarUnit.TankTall), at.z ) : shown ? RevGl.rvJoint( slot, RevGl.RV_HEAD ) : feet + new Vector3( 0f, (seated ? 0.9f : 1.7f) * size, 0f );
		Head[k] = new Vector4( top.x, top.y, top.z, finale && gone ? 0f : mix( Head[k].w, (gone && !riding && !flown && !karting && !pinned) || lain || pin.x > 0.5f ? 0f : 1f, ease ) );
		Foot[k] = new Vector4( at.x, field ? party.Ground : hopping && midair ? perch : at.y - bench, at.z, finale && !upright ? 0f : mix( Foot[k].w, upright && !aloft && !karting && !boarding && !biking ? (seated ? 1.6f : 1f) : 0f, ease ) );
		Girth[k] = new Vector4( mix( girth.x, !riding ? 1f : (winged ? WarUnit.PlaneRing : WarUnit.TankRing) / (RingRadius * Size), ease ), mix( girth.y, !riding ? 1f : winged ? 0.3f : 0.55f, ease ), girth.z, 0f );
		Dizzy[k] = mix( Dizzy[k], upright && stunned > 0.02f ? 1f : 0f, ease );
		if ( !shown ) { Clip[k] = -1; return; }

		int clip = RevGl.RV_IDLE;
		float rate = 1f, fade = 0.22f;
		bool loops = true, urgent = false, again = false;
		float stride = speed / size;
		int gait = Clip[k] < 0 ? -1 : Gait( Clip[k] );
		float cue = field ? max( shape.y, firedAt ) : dig ? max( laid, picked ) : arc ? max( max( actedAt, flipAt ), max( picked, pin.z ) ) : actedAt;
		if ( Show == RevelerShow.Clips ) clip = clamp( ShowClip - (ShowClip & 1) + 2 * k, 0, RevGl.RV_CLIPS - 2 );
		else if ( state != Party.Alive && finale && !loser ) { clip = rank == 0 ? RevGl.RV_HERO : RevGl.RV_FALL; fade = 0.12f; urgent = true; }
		else if ( lain ) { clip = arc || crushed ? RevGl.RV_SPLAT : RevGl.RV_SPRAWL_0 + 2 * ((k + (int)(Since[k] * 7f)) & 3); fade = arc ? 0.05f : 0.09f; urgent = true; }
		else if ( state != Party.Alive && pin.x > 0.4f ) { clip = RevGl.RV_SPLAT; fade = 0.1f; urgent = true; }
		else if ( state != Party.Alive ) { clip = RevGl.RV_FLAIL; rate = (thrown ? 1.7f : 1f) + 0.3f * Random.Float( (uint)k + 5u ); fade = thrown ? 0.05f : 0.12f; urgent = true; }
		else if ( boarding ) { clip = skAct; loops = skLoops; fade = skFade; urgent = true; rate = skRate; cue = skCue; again = skAct == RevGl.RV_SKATE_PUSH && skCue != Heard[k] && Clip[k] - (Clip[k] & 1) == RevGl.RV_SKATE_PUSH && Reached( k ) > PushDone; }
		else if ( biking ) { clip = mtAct; loops = mtLoops; fade = mtFade; urgent = true; }
		else if ( hopping && lvAct >= 0 ) { clip = lvAct; loops = lvLoops; fade = lvFade; urgent = true; rate = lvRate; cue = lvCue; again = cue != Heard[k] && Clip[k] - (Clip[k] & 1) == lvAct; }
		else if ( act >= 0 ) { clip = act; loops = actLoops; fade = actFade; urgent = actNow; }
		else if ( tossed ) { clip = RevGl.RV_WINDMILL; rate = 1.5f; fade = 0.06f; urgent = true; }
		else if ( skidding ) { clip = RevGl.RV_SKID; fade = 0.14f; urgent = true; }
		else if ( move != 0 && speed <= 0.2f )
		{
			clip = move == Cheers ? RevGl.RV_CHEER_0 + 2 * (k & 1) : move == Lays ? RevGl.RV_LAY : move == Pumps ? RevGl.RV_PUMP : move == Flips ? RevGl.RV_FLIP : move == Phews ? RevGl.RV_PHEW : (k & 1) == 0 ? RevGl.RV_SCARED_L : RevGl.RV_SCARED_R;
			loops = move == Cheers || move == Panics; fade = move == Panics ? 0.14f : 0.06f; urgent = true; again = !loops && cue != Heard[k];
		}
		else if ( seated ) { clip = taunting || acted < 0.6f ? RevGl.RV_SIT_CHEER : RevGl.RV_SIT; fade = 0.18f; }
		else if ( shocked ) { clip = RevGl.RV_SHOCK; fade = 0.05f; urgent = true; }
		else if ( stunned > 0.02f ) { clip = RevGl.RV_STUN; rate = 1.7f; fade = 0.14f; urgent = true; }
		else if ( acted < LungeSeconds ) { clip = flipping ? RevGl.RV_FLIP_LUNGE : RevGl.RV_LUNGE; loops = false; fade = 0.07f; urgent = true; again = actedAt > Heard[k]; }
		else if ( touching ) { clip = RevGl.RV_LAND_HERO; loops = false; fade = 0.05f; urgent = true; again = cue != Heard[k]; }
		else if ( now - Landed[k] < 1.1f && speed < 0.5f ) { clip = RevGl.RV_LAND; loops = false; fade = 0.1f; urgent = true; }
		else if ( lamped && dazzle ) { clip = RevGl.RV_DAZZLED; loops = false; fade = 0.1f; urgent = true; again = note.w == now; }
		else if ( taunting && move == 0 ) { clip = RevGl.RV_TAUNT_0 + 2 * (k % 4); fade = 0.16f; }
		else if ( mode == Party.Slide && speed > 0.6f ) { clip = RevGl.RV_SLIDE; rate = clamp( 0.7f + speed * 0.13f, 0.7f, 1.9f ); }
		else if ( speed > 0.2f )
		{
			bool running = gait == 1, sprinting = gait == 2;
			clip = stride > (sprinting ? 4.2f : 4.8f) ? RevGl.RV_SPRINT : stride > (running || sprinting ? 1.75f : 2.1f) ? RevGl.RV_RUN : RevGl.RV_WALK;
			fade = 0.18f;
			if ( move != 0 )
			{
				bool fast = clip == RevGl.RV_SPRINT;
				clip = move == Lays ? (fast ? RevGl.RV_LAY_SPRINT : RevGl.RV_LAY_RUN) : move == Panics ? (fast ? RevGl.RV_PANIC_SPRINT : RevGl.RV_PANIC_RUN) : move == Flips ? (fast ? RevGl.RV_FLIP_SPRINT : RevGl.RV_FLIP_RUN) : move == Phews ? (fast ? RevGl.RV_PHEW_SPRINT : RevGl.RV_PHEW_RUN) : fast ? RevGl.RV_PUMP_SPRINT : RevGl.RV_PUMP_RUN;
				fade = move == Panics ? 0.14f : 0.07f; urgent = true;
			}
			else if ( armed )
			{
				bool fast = clip == RevGl.RV_SPRINT, slow = clip == RevGl.RV_WALK;
				clip = locked ? (fast ? RevGl.RV_LOCK_SPRINT : RevGl.RV_LOCK_RUN) : aiming ? (fast ? RevGl.RV_AIM_SPRINT : RevGl.RV_AIM_RUN) : fast ? RevGl.RV_ARM_SPRINT : slow ? RevGl.RV_ARM_WALK : RevGl.RV_ARM_RUN;
				if ( aiming ) { fade = 0.1f; urgent = true; }
			}
			if ( lamped )
			{
				bool fast = clip == RevGl.RV_SPRINT, slow = clip == RevGl.RV_WALK;
				urgent = true; fade = 0.09f;
				if ( it && roared < RoarSeconds && !slow ) clip = fast ? RevGl.RV_ROAR_SPRINT : RevGl.RV_ROAR_RUN;
				else if ( tagged < TagSeconds && !slow ) clip = fast ? RevGl.RV_TAG_SPRINT : RevGl.RV_TAG_RUN;
				else if ( gleeful && !slow ) clip = fast ? RevGl.RV_GLEE_SPRINT : RevGl.RV_GLEE_RUN;
				else if ( fled && !slow ) { clip = fast ? RevGl.RV_PANIC_SPRINT : RevGl.RV_PANIC_RUN; fade = 0.14f; }
				else
				{
					urgent = false; fade = 0.18f;
					clip = slow ? (it ? RevGl.RV_LAMP_WALK : RevGl.RV_SNEAK) : it ? (fast ? RevGl.RV_IT_SPRINT : RevGl.RV_IT_RUN) : fast ? RevGl.RV_LAMP_SPRINT : RevGl.RV_LAMP_RUN;
				}
			}
		}
		else if ( armed ) { clip = locked ? RevGl.RV_LOCK : aiming ? RevGl.RV_AIM : RevGl.RV_ARM_IDLE; fade = aiming ? 0.1f : 0.2f; urgent = aiming; }
		else if ( lamped )
		{
			bool roars = it && roared < RoarSeconds, slaps = tagged < TagSeconds + 0.07f;
			clip = roars ? RevGl.RV_ROAR : slaps ? RevGl.RV_TAG : it ? RevGl.RV_PROWL : hidden ? RevGl.RV_HIDE : RevGl.RV_LAMP_IDLE;
			loops = !roars && !slaps; urgent = !loops; fade = urgent ? 0.06f : hidden ? 0.32f : 0.2f;
		}
		else if ( ((phase == Party.Title || phase == Party.Lobby) && now - Moved[k] > 0.5f && !fitting) || (arc && frenzy && now - Moved[k] > 0.3f) ) { clip = RevGl.RV_DANCE_0 + 2 * (k % 4); fade = 0.3f; }
		else if ( phase == Party.Break ) clip = RevGl.RV_SLIDE;
		Heard[k] = cue;

		bool dancing = clip >= RevGl.RV_DANCE_0 && clip < RevGl.RV_DANCE_0 + 8;
		clip += RevGl.rvFeminine( body );
		if ( Strides( clip ) ) rate = clamp( stride / max( RevGl.rvPace( clip ), 0.1f ), 0.55f, 1.7f ) * (move == Panics ? 1.2f : 1f);
		float span = RevGl.rvSeconds( clip ), clock = RevGl.rvNow();
		bool lost = Clip[k] >= 0 && !RevGl.rvPlays( slot, Clip[k] );
		if ( lost ) Clip[k] = -1;
		if ( clip != Clip[k] )
		{
			if ( !urgent && !lost && clock < Settled[k] ) return;
			float from = 0f;
			if ( Clip[k] >= 0 && Strides( Clip[k] ) && Strides( clip ) ) from = Wrapped( Reached( k ), RevGl.rvSeconds( Clip[k] ) ) / RevGl.rvSeconds( Clip[k] ) * span;
			else if ( boarding ) from = loops ? Wrapped( skFrom, span ) : min( skFrom, span );
			else if ( biking && !loops ) from = min( mtFrom, span );
			else if ( hopping && lvAct >= 0 ) from = loops ? Wrapped( lvFrom, span ) : min( lvFrom, span );
			else if ( act >= 0 && Show != RevelerShow.Clips ) from = loops ? Wrapped( actFrom, span ) : min( actFrom, span );
			else if ( dancing ) from = Wrapped( now, span );
			else if ( loops && move == 0 && !lain ) from = Random.Float( (uint)(k * 31) + (uint)clip ) * span;
			Play( k, slot, clip, rate, loops, fade, from );
		}
		else if ( again ) Play( k, slot, clip, rate, loops, boarding ? 0.1f : 0.05f, boarding ? min( skFrom, span ) : hopping ? min( lvFrom, span ) : 0f );
		else if ( loops && clock >= Settled[k] && abs( rate - Rate[k] ) > 0.1f * Rate[k] ) Play( k, slot, clip, rate, true, 0.15f, Wrapped( Reached( k ), span ) );
	}

	/// <summary>The red of whoever is it: its ring, the jagged burst behind its mark, and the HUD's.</summary>
	public static Vector3 ItRed => new Vector3( 1f, 0.03f, 0.02f );

	static float Shape( int kind, Vector2 p )
	{
		if ( kind == 0 ) return max( abs( p.x ) * 0.866f - p.y * 0.5f, p.y ) - 0.5f;
		if ( kind == 1 ) return p.Length - 0.78f;
		if ( kind == 2 ) return (abs( p.x ) + abs( p.y )) * 0.7071f - 0.62f;
		return max( abs( p.x ), abs( p.y ) ) - 0.66f;
	}

	/// <summary>Under every player a soft shadow and a ring in the seat's colour on the ground; over every head its mark.</summary>
	[Draw( After = Stage.Lighting )]
	Color Marks( in ScreenPixel px )
	{
		var party = Scene.First<Party>();
		if ( !Begun || !party.IsValid() ) return px.Color;
		var col = px.Color.Rgb;
		if ( px.Depth < 1e29f )
		{
			var p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
			for ( int k = 0; k < Party.Max; k++ )
			{
				var foot = Foot[k];
				float rise = abs( p.y - foot.y );
				if ( foot.w < 0.01f || rise > Band ) continue;
				float show = min( foot.w, 1f ) * (1f - smoothstep( Band * 0.5f, Band, rise )) * Seen[k].x, hot = Seen[k].y;
				float wide = RingRadius * Size * max( foot.w, 1f ) * Girth[k].x, line = wide * 0.085f * Girth[k].y, off = length( new Vector2( p.x - foot.x, p.z - foot.z ) );
				if ( off > wide * 1.6f || show < 0.004f ) continue;
				if ( hot > 0.01f )
				{
					float wave = fract( Throb ), swell = wide * (1.12f + 0.42f * wave);
					float pulse = 1f - smoothstep( wide * 0.06f - RingEdge, wide * 0.06f + RingEdge, abs( off - swell ) );
					col += ItRed * (0.22f * Motion.Heart( Throb ) * (1f - smoothstep( wide * 0.3f, wide * 1.5f, off )) * show * hot);
					col = mix( col, ItRed * RingGlow, pulse * show * hot * (1f - wave) );
				}
				var tint = new Vector3( party.Tint[k].x, party.Tint[k].y, party.Tint[k].z );
				float ring = 1f - smoothstep( line - RingEdge, line + RingEdge, abs( off - wide ) );
				col *= 1f - 0.45f * show * (1f - smoothstep( wide * 0.2f, wide * 0.85f, off ));
				col += tint * (0.16f * (1f - smoothstep( wide - RingEdge, wide + RingEdge, off )) * show * RingGlow);
				col = mix( col, tint * RingGlow, ring * show );
				if ( party.Bot[k] == 0 )
				{
					float beat = 0.5f + 0.5f * sin( party.Clock * 5f );
					float halo = 1f - smoothstep( wide * 0.045f - RingEdge, wide * 0.045f + RingEdge, abs( off - wide * (1.3f + 0.1f * beat) ) );
					col = mix( col, new Vector3( 1f, 0.97f, 0.86f ) * RingGlow, halo * show );
				}
			}
		}
		float aspect = Scene.Resolution.x / Scene.Resolution.y;
		for ( int k = 0; k < Party.Max; k++ )
		{
			var head = Head[k];
			float hot = Seen[k].y;
			head.w *= Seen[k].x;
			if ( head.w < 0.01f ) continue;
			float bob = 0.05f * sin( party.Clock * 3f + k * 1.3f ), reach = MarkSize * (k == 0 ? 1.4f : 1f);
			float dizzy = Dizzy[k] * head.w;
			if ( dizzy > 0.02f )
				for ( int i = 0; i < 3; i++ )
				{
					float round = party.Clock * 7f + i * 2.094f + k;
					var star = Render.WorldToScreen( Isl.ToSbox( new Vector3( head.x + cos( round ) * 0.36f * Size, head.y + 0.24f * Size, head.z + sin( round ) * 0.36f * Size ) ) );
					var to = abs( (px.Uv - star) * new Vector2( aspect, 1f ) / (MarkSize * 0.95f) );
					if ( to.x > 1.2f || to.y > 1.2f ) continue;
					float points = pow( to.x, 0.72f ) + pow( to.y, 0.72f ) - 1f;
					col = mix( col, new Vector3( 0.02f, 0.015f, 0.01f ), (1f - smoothstep( 0.1f, 0.3f, points )) * dizzy * 0.85f );
					col = mix( col, new Vector3( 1.9f, 1.6f, 0.3f ), (1f - smoothstep( -0.1f, 0.1f, points )) * dizzy );
				}
			var centre = Render.WorldToScreen( Isl.ToSbox( new Vector3( head.x, head.y + 0.5f * Size + bob, head.z ) ) );
			var from = (px.Uv - centre) * new Vector2( aspect, 1f ) / reach;
			bool mine = party.Bot[k] == 0;
			float span = hot > 0.01f ? 3.1f : 1.9f;
			if ( abs( from.x ) > span || from.y < -span || from.y > (mine ? 5.6f : span) ) continue;
			float d = Shape( k % 4, from ), soft = 1.5f / (Scene.Resolution.y * reach);
			var tint = new Vector3( party.Tint[k].x, party.Tint[k].y, party.Tint[k].z );
			if ( hot > 0.01f )
			{
				float spike = abs( fract( atan( from.y, from.x ) * 1.5915f + party.Clock * 0.1f ) * 2f - 1f );
				float jag = from.Length - mix( 1.25f, 2.45f, spike ) * (1f + 0.16f * Motion.Heart( Throb ));
				col = mix( col, new Vector3( 0.01f, 0.01f, 0.015f ), (1f - smoothstep( -soft, soft, jag - 0.24f )) * head.w * hot * 0.92f );
				col = mix( col, ItRed * 0.85f, (1f - smoothstep( -soft, soft, jag )) * head.w * hot );
			}
			if ( mine )
			{
				var cream = new Vector3( 1.7f, 1.6f, 1.3f );
				float burst = from.Length - (1.3f + 0.3f * abs( sin( atan( from.y, from.x ) * 6f + party.Clock * 1.4f ) ));
				col = mix( col, cream, (1f - smoothstep( -soft, soft, burst )) * head.w * (1f - hot) );
				var over = new Vector2( from.x, from.y - 3.7f - 0.35f * sin( party.Clock * 6f ) );
				float arrow = max( abs( over.x ) * 0.866f - over.y * 0.5f, over.y ) - 0.62f;
				col = mix( col, new Vector3( 0.01f, 0.01f, 0.015f ), (1f - smoothstep( -soft, soft, arrow - 0.26f )) * head.w * 0.92f );
				col = mix( col, cream, (1f - smoothstep( -soft, soft, arrow )) * head.w );
			}
			col = mix( col, new Vector3( 0.01f, 0.01f, 0.015f ), (1f - smoothstep( -soft, soft, d - 0.3f )) * head.w * 0.92f );
			col = mix( col, tint * 1.5f, (1f - smoothstep( -soft, soft, d )) * head.w );
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
