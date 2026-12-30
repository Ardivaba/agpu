using System.Collections.Generic;
using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>s&amp;box's Time.</summary>
	public static class Time
	{
		/// <summary>The tick length in OnStart/OnFixedUpdate, the frame time in OnUpdate.</summary>
		[Glsl( "sgDeltaTime()" )] public static float Delta => 0;
		/// <summary>Seconds since the game started (advances in the editor's edit mode too).</summary>
		[Glsl( "iTime" )] public static float Now => 0;
		[Glsl( "iTickDelta" )] public static float FixedDelta => 0;
		[Glsl( "iTimeDelta" )] public static float FrameDelta => 0;
		/// <summary>How far the frame is between the last two ticks (0..1): what the renderer blends bodies by.</summary>
		[Glsl( "iTickAlpha" )] public static float TickAlpha => 0;
		[Glsl( "iTick" )] public static int Tick => 0;
		[Glsl( "iFrame" )] public static int Frame => 0;
		/// <summary>This PC's clock: minutes since 1 January 2020, local time. For screens and saves only: every machine has its own.</summary>
		[Include( "sgpu_date.glsl" ), Glsl( "sgMinutes()" )] public static int Minutes => 0;
	}

	/// <summary>
	/// Live web pages on textures (docs/gsharp.md "Web pages"): a Texture property whose value is
	/// "web:&lt;width&gt;x&lt;height&gt;:&lt;url&gt;" shows the page (Windows, with CEF), and these drive it. Each takes that
	/// property; the page hears of it two or three frames later.
	/// </summary>
	public static class Web
	{
		/// <summary>The page is being drawn: call it every frame you show it (it is made on the first call and stops painting 3 s after the last).</summary>
		[Glsl( "sgWebShow({0:texslot})" )] public static void Show( Texture page ) { }
		/// <summary>The pointer on the page: uv (0, 0) top left .. (1, 1); buttons held: 1 left, 2 right, 4 middle.</summary>
		[Glsl( "sgWebPointer({0:texslot}, {1}, uint({2}))" )] public static void Pointer( Texture page, Vector2 uv, int buttons ) { }
		/// <summary>The pointer went off the page.</summary>
		[Glsl( "sgWebLeave({0:texslot})" )] public static void Leave( Texture page ) { }
		/// <summary>The wheel turned over the page at uv (notches, positive scrolls up).</summary>
		[Glsl( "sgWebWheel({0:texslot}, {1}, {2})" )] public static void Wheel( Texture page, Vector2 uv, float notches ) { }
		/// <summary>The keyboard: while on, the keys go to the page and the game sees none.</summary>
		[Glsl( "sgWebFocus({0:texslot}, {1})" )] public static void Focus( Texture page, bool on ) { }
		[Glsl( "sgWebNav({0:texslot}, 0u)" )] public static void Home( Texture page ) { }
		[Glsl( "sgWebNav({0:texslot}, 1u)" )] public static void Back( Texture page ) { }
		[Glsl( "sgWebNav({0:texslot}, 2u)" )] public static void Forward( Texture page ) { }
		[Glsl( "sgWebNav({0:texslot}, 3u)" )] public static void Reload( Texture page ) { }
		[Glsl( "sgWebNav({0:texslot}, 4u)" )] public static void Stop( Texture page ) { }
		/// <summary>An address typed in the game, sent a character at a time: 0 begins it, then its characters (a few a frame
		/// keeps the event ring calm), then Go.</summary>
		[Glsl( "sgWebChar({0:texslot}, uint({1}))" )] public static void Char( Texture page, int c ) { }
		/// <summary>Go to what Char sent: a bare name gets https://, words (a space, or no dot) are searched for.</summary>
		[Glsl( "sgWebNav({0:texslot}, 5u)" )] public static void Go( Texture page ) { }
	}

	/// <summary>This machine's input (the local player): action names from ProjectSettings/Input.config.</summary>
	public static class Input
	{
		[Glsl( "sgKeyDown({0:key})" )] public static bool Down( string action ) => false;
		[Glsl( "(sgKeyPressed({0:key}) > 0.5)" )] public static bool Pressed( string action ) => false;
		[Glsl( "(sgKeyToggled({0:key}) > 0.5)" )] public static bool Toggled( string action ) => false;
		[Glsl( "iMouseDelta" )] public static Vector2 MouseDelta => default;
		[Glsl( "sgLookDelta(iPlayer)" )] public static Angles AnalogLook => default;
		[Glsl( "sgAnalogMove(iPlayer, {action:Forward}, {action:Backward}, {action:Left}, {action:Right})" )] public static Vector3 AnalogMove => default;

		// ---- touch and mobile (docs/touch.md). Positions are pixels with a bottom-left origin, like iMouse.
		/// <summary>The fingers on the screen (those the engine's on-screen controls didn't take), oldest first.</summary>
		[Glsl( "0" )] public static TouchList Touches => default;
		/// <summary>A tap this frame (a short touch that didn't move): its position and 1 or 2 (a double tap).</summary>
		[Glsl( "0" )] public static TapGesture Tap => default;
		/// <summary>A quick flick that ended this frame.</summary>
		[Glsl( "0" )] public static SwipeGesture Swipe => default;
		/// <summary>Two fingers: how far apart (scale), turned (rotation) and where.</summary>
		[Glsl( "0" )] public static PinchGesture Pinch => default;
		/// <summary>A drag with one finger, or the two fingers of a pinch moving together.</summary>
		[Glsl( "0" )] public static PanGesture Pan => default;
		/// <summary>A finger held still for half a second (this frame).</summary>
		[Glsl( "0" )] public static LongPressGesture LongPress => default;
		/// <summary>Gravity in g, screen axes (x right, y up, z out of the screen): (0, -1, 0) held upright, (0, 0, -1) flat on a table; zero without a sensor.</summary>
		[Glsl( "sgTilt()" )] public static Vector3 Tilt => default;
		/// <summary>The device's rotation rate in radians per second (screen axes); zero without a gyroscope.</summary>
		[Glsl( "sgRotationRate()" )] public static Vector3 RotationRate => default;
		/// <summary>User acceleration (gravity removed) in m/s², screen axes.</summary>
		[Glsl( "sgAcceleration()" )] public static Vector3 Acceleration => default;
		[Glsl( "sgHasMotion()" )] public static bool HasMotion => false;
		/// <summary>The engine's on-screen stick (project.json sgpu.touch.stick), -1..1 with y up: an analog move.</summary>
		[Glsl( "sgTouchStick()" )] public static Vector2 Stick => default;
		/// <summary>True on a device with a touch screen (a phone, a tablet, the editor's mobile preview).</summary>
		[Glsl( "sgTouchScreen()" )] public static bool HasTouchScreen => false;
		/// <summary>The engine's on-screen controls are showing.</summary>
		[Glsl( "sgTouchControls()" )] public static bool TouchControlsVisible => false;
		/// <summary>Asks for the on-screen keyboard (true) or puts it away; calling it every frame is fine.</summary>
		[Glsl( "sgShowKeyboard({0})" )] public static void ShowKeyboard( bool show ) { }
		[Glsl( "sgKeyboardShown()" )] public static bool KeyboardVisible => false;
		/// <summary>Shows or hides all of the engine's on-screen controls (they also step aside by themselves while a modal UI is up). Every frame is fine.</summary>
		[Glsl( "sgSetTouchControls(15, {0})" )] public static void SetTouchControls( bool visible ) { }
		/// <summary>Shows or hides one of them (or several, combined).</summary>
		[Glsl( "sgSetTouchControls(int({0}), {1})" )] public static void SetTouchControl( TouchControl which, bool visible ) { }
		/// <summary>The character typed this frame (on-screen or hardware keyboard through sg_input_text), 0 for none.</summary>
		[Glsl( "sgTypedChar()" )] public static int TypedChar => 0;
	}

	/// <summary>The fingers on the screen (GLSL: nothing, the list is the local player's).</summary>
	[GlslType( "int" )]
	public struct TouchList
	{
		[Glsl( "sgTouchCount()" )] public int Count => 0;
		/// <summary>Finger i (0 = the oldest), i &lt; Count.</summary>
		[Glsl( "{0}" )] public Touch Get( int index ) => default;
	}

	/// <summary>One finger (GLSL: its index in the list).</summary>
	[GlslType( "int" )]
	public struct Touch
	{
		/// <summary>Stays the same from the moment the finger lands until it lifts.</summary>
		[Glsl( "sgTouchId({this})" )] public int Id => 0;
		[Glsl( "sgTouchPos({this})" )] public Vector2 Position => default;
		[Glsl( "sgTouchStart({this})" )] public Vector2 StartPosition => default;
		/// <summary>How far it moved since the last frame (in OnFixedUpdate: since the last tick).</summary>
		[Glsl( "sgTouchDelta({this})" )] public Vector2 Delta => default;
		[Glsl( "sgTouchPhase({this})" )] public TouchPhase Phase => default;
		/// <summary>Down: began or moving (not ended or cancelled).</summary>
		[Glsl( "sgTouchDown({this})" )] public bool Down => false;
		[Glsl( "(sgTouchPhase({this}) == 0)" )] public bool Began => false;
		[Glsl( "(sgTouchPhase({this}) >= 2)" )] public bool Ended => false;
		/// <summary>Seconds since it landed.</summary>
		[Glsl( "sgTouchTime({this})" )] public float Time => 0;
		/// <summary>0..1 (1 where the device doesn't say).</summary>
		[Glsl( "sgTouchPressure({this})" )] public float Pressure => 0;
		[Glsl( "sgTouchRadius({this})" )] public float Radius => 0;
	}

	public enum TouchPhase { Began = 0, Moved = 1, Ended = 2, Cancelled = 3 }

	/// <summary>The engine's on-screen controls (project.json sgpu.touch), for <see cref="Input.SetTouchControl"/>.</summary>
	public enum TouchControl { Stick = 1, Buttons = 2, Menu = 4, Look = 8, All = 15 }

	[GlslType( "int" )]
	public struct TapGesture
	{
		[Glsl( "sgTapped()" )] public bool Happened => false;
		[Glsl( "sgTapPos()" )] public Vector2 Position => default;
		/// <summary>1 a single tap, 2 a double tap.</summary>
		[Glsl( "sgTapCount()" )] public int Count => 0;
	}

	[GlslType( "int" )]
	public struct SwipeGesture
	{
		[Glsl( "sgSwiped()" )] public bool Happened => false;
		/// <summary>A unit vector, y up.</summary>
		[Glsl( "sgSwipeDir()" )] public Vector2 Direction => default;
		/// <summary>Pixels per second.</summary>
		[Glsl( "sgSwipeSpeed()" )] public float Speed => 0;
	}

	[GlslType( "int" )]
	public struct PinchGesture
	{
		[Glsl( "sgPinching()" )] public bool Active => false;
		/// <summary>The scale factor since the last frame (1 = no change): multiply a zoom by it.</summary>
		[Glsl( "sgPinchDelta()" )] public float Delta => 1;
		/// <summary>The scale since the two fingers landed.</summary>
		[Glsl( "sgPinchScale()" )] public float Scale => 1;
		/// <summary>Degrees turned since the last frame, counter-clockwise.</summary>
		[Glsl( "sgPinchRotation()" )] public float Rotation => 0;
		[Glsl( "sgPinchCenter()" )] public Vector2 Center => default;
	}

	[GlslType( "int" )]
	public struct PanGesture
	{
		[Glsl( "sgPanning()" )] public bool Active => false;
		/// <summary>Pixels moved since the last frame, y up.</summary>
		[Glsl( "sgPanDelta()" )] public Vector2 Delta => default;
		[Glsl( "sgPanFingers()" )] public int Fingers => 0;
	}

	[GlslType( "int" )]
	public struct LongPressGesture
	{
		[Glsl( "sgLongPressed()" )] public bool Happened => false;
		[Glsl( "sgLongPressPos()" )] public Vector2 Position => default;
	}

	/// <summary>s&amp;box's Networking: host-authoritative, every machine runs the same gameplay.</summary>
	public static class Networking
	{
		[Glsl( "(iNetRole != 0)" )] public static bool IsActive => false;
		[Glsl( "(iNetRole != 2)" )] public static bool IsHost => false;
		[Glsl( "(iNetRole == 2)" )] public static bool IsClient => false;
	}

	/// <summary>Game state.</summary>
	public static class Game
	{
		/// <summary>True in the editor's Scene view while not playing.</summary>
		[Glsl( "(iEditor == 1)" )] public static bool IsEditor => false;
		/// <summary>True while a first load still creates programs: a component whose programs don't exist yet doesn't run,
		/// and nobody joins a rollback game or is let in. For screens only: it is this machine's, not the game's.</summary>
		[Glsl( "(iLoadTotal > 0.0)" )] public static bool IsLoading => false;
		/// <summary>The programs created so far, of <see cref="LoadTotal"/>; both 0 once everything runs.</summary>
		[Glsl( "int(iLoadDone)" )] public static int LoadDone => 0;
		[Glsl( "int(iLoadTotal)" )] public static int LoadTotal => 0;
	}
}

namespace Sandbox.Gpu
{
	/// <summary>Player slots and their networked input.</summary>
	public static class Players
	{
		/// <summary>This machine's player slot (0 = host or single player).</summary>
		[Glsl( "iPlayer" )] public static int Local => 0;
		[Glsl( "iPlayerCount" )] public static int Count => 0;
		[Glsl( "{0}" )] public static PlayerInput Input( int slot ) => default;
	}

	/// <summary>One player's input, as the host and that player's machine see it (GLSL: the slot, int).</summary>
	[GlslType( "int" )]
	public struct PlayerInput
	{
		[Glsl( "{this}" )] public int Slot => 0;
		[Glsl( "(sgPlayerKey({this}, {0:key}) > 0.5)" )] public bool Down( string action ) => false;
		[Glsl( "(sgPlayerKeyPressed({this}, {0:key}) > 0.5)" )] public bool Pressed( string action ) => false;
		[Glsl( "(sgPlayerKeyToggled({this}, {0:key}) > 0.5)" )] public bool Toggled( string action ) => false;
		/// <summary>A key by JavaScript key code (87 = W, 32 = space, 1/2/4 = mouse buttons).</summary>
		[Glsl( "(sgPlayerKey({this}, {0}) > 0.5)" )] public bool KeyDown( int code ) => false;
		[Glsl( "(sgPlayerKeyPressed({this}, {0}) > 0.5)" )] public bool KeyPressed( int code ) => false;
		[Glsl( "sgInput({this}).mouseDelta" )] public Vector2 MouseDelta => default;
		[Glsl( "sgInput({this}).mouse" )] public Vector4 Mouse => default;
		[Glsl( "sgInput({this}).buttons" )] public int Buttons => 0;
		[Glsl( "sgInput({this}).connected" )] public bool Connected => false;
		/// <summary>Mouse look as Angles (pitch positive = down), 0.15 degrees per count.</summary>
		[Glsl( "sgLookDelta({this})" )] public Angles LookDelta => default;
		/// <summary>-1..1 from the Forward/Backward/Left/Right actions: X forward, Y left.</summary>
		[Glsl( "sgAnalogMove({this}, {action:Forward}, {action:Backward}, {action:Left}, {action:Right})" )] public Vector3 AnalogMove => default;
	}

	/// <summary>JavaScript key codes of common keys.</summary>
	public static class Keys
	{
		public const int Space = 32, Shift = 16, Ctrl = 17, Alt = 18, Escape = 27, Enter = 13, Tab = 9;
		public const int Left = 37, Up = 38, Right = 39, Down = 40;
		public const int MouseLeft = 1, MouseRight = 2, MouseMiddle = 4;
		public const int A = 65, B = 66, C = 67, D = 68, E = 69, F = 70, G = 71, H = 72, I = 73, J = 74, K = 75, L = 76, M = 77;
		public const int N = 78, O = 79, P = 80, Q = 81, R = 82, S = 83, T = 84, U = 85, V = 86, W = 87, X = 88, Y = 89, Z = 90;
	}

	/// <summary>A physics query result (GLSL SgRayHit, s&amp;box space).</summary>
	[GlslType( "SgRayHit" )]
	public struct TraceResult
	{
		[Glsl( "{this}.hit", Lvalue = true )] public bool Hit;
		[Glsl( "{this}.body", Lvalue = true )] public Rigidbody Body;
		[Glsl( "{this}.point", Lvalue = true )] public Vector3 HitPosition;
		[Glsl( "{this}.normal", Lvalue = true )] public Vector3 Normal;
		[Glsl( "{this}.distance", Lvalue = true )] public float Distance;
		[Glsl( "{this}.fraction", Lvalue = true )] public float Fraction;
	}

	/// <summary>
	/// A contact between two bodies (GLSL SgCollision, s&amp;box space): what <c>OnCollisionStart</c> / <c>OnCollisionStop</c>
	/// receive and what <see cref="Physics.Contacts"/> lists. <see cref="Self"/> is the body the component's GameObject
	/// owns (or the body whose list is walked).
	/// </summary>
	[GlslType( "SgCollision" )]
	public struct Collision
	{
		[Glsl( "{this}.self" )] public CollisionSource Self;
		[Glsl( "{this}.other" )] public CollisionSource Other;
		[Glsl( "{this}.contact" )] public CollisionContact Contact;
	}

	/// <summary>One side of a <see cref="Collision"/>.</summary>
	[GlslType( "SgCollisionSource" )]
	public struct CollisionSource
	{
		/// <summary>The body's GameObject (an invalid reference for bodies spawned from the GPU): <c>c.Other.GameObject.Get&lt;Pin&gt;()</c>.</summary>
		[Glsl( "{this}.gameObject" )] public GameObject GameObject;
		[Glsl( "{this}.body" )] public Rigidbody Body;
	}

	/// <summary>Where and how hard two bodies touch (zero in OnCollisionStop).</summary>
	[GlslType( "SgCollisionContact" )]
	public struct CollisionContact
	{
		/// <summary>World position of the contact (the average of the contact points).</summary>
		[Glsl( "{this}.point" )] public Vector3 Point;
		/// <summary>Unit normal pointing from Self towards Other.</summary>
		[Glsl( "{this}.normal" )] public Vector3 Normal;
		/// <summary>Impact speed: how fast the bodies approached along the normal when the step began (inches per second, 0 or more).</summary>
		[Glsl( "{this}.speed" )] public float NormalSpeed;
		/// <summary>The normal impulse the step applied between the two (kg·in/s, about mass × impact speed for a hit): how hard they hit; for a resting pair, the weight of one on the other over the step.</summary>
		[Glsl( "{this}.impulse" )] public float Impulse;
	}

	/// <summary>
	/// GPU physics queries. They are answered before the next tick: send a query into a slot (one per thread and query:
	/// pick slots that don't collide between instances), read its result next tick.
	/// </summary>
	public static class Physics
	{
		[Glsl( "sgRaycastAtSbox({0}, {1}, {2}, {3}, {4})" )] public static void RaycastAt( uint slot, Vector3 origin, Vector3 direction, float distance, Rigidbody ignore ) { }
		[Glsl( "sgSphereCastAtSbox({0}, {1}, {2}, {3}, {4}, {5})" )] public static void SphereCastAt( uint slot, Vector3 origin, Vector3 direction, float distance, float radius, Rigidbody ignore ) { }
		[Glsl( "sgRaycastResultSbox({0})" )] public static TraceResult Result( uint slot ) => default;
		/// <summary>
		/// Spawn a box body from the GPU (applied at this tick's physics step). Returns the command slot: the body is
		/// <see cref="Spawned"/>( slot ) from the next tick on. Mass in kg (0 = water density); velocities in in/s and rad/s.
		/// </summary>
		[Glsl( "sgSpawnBoxSboxEx(int({0}), {1}, {2}, {3}, {4}, {5}, {6}, {7}, {8}, {9})" )]
		public static uint SpawnBox( BodyType type, Vector3 position, Rotation rotation, Vector3 halfExtents, Vector3 velocity, Vector3 angularVelocity,
			float mass, float friction = 0.6f, float restitution = 0, float gravityScale = 1 ) => 0;
		/// <summary>The body a <see cref="SpawnBox"/> command made (read it the tick after; <see cref="Rigidbody.None"/> if it failed).</summary>
		[Glsl( "sgPhysCmdResult({0}).x" )] public static Rigidbody Spawned( uint command ) => default;
		/// <summary>
		/// The bodies touching <paramref name="body"/> in the last physics step, one <see cref="Collision"/> per touching
		/// body (Self = this body): <c>foreach ( var c in Physics.Contacts( Rigidbody ) ) if ( c.Contact.NormalSpeed &gt; 100 ) ...</c>.
		/// Works in any gameplay code (OnFixedUpdate, OnPhysicsStep, messages). The project needs a listener for the
		/// contact list to exist: any use of Physics.Contacts or an OnCollisionStart / OnCollisionStop turns it on.
		/// </summary>
		[GlslIntrinsic( "Contacts" )] public static IEnumerable<Collision> Contacts( Rigidbody body ) => null;
		/// <summary>How many bodies touched <paramref name="body"/> in the last physics step.</summary>
		[Glsl( "sgContactCount({0})" )] public static int ContactCount( Rigidbody body ) => 0;
	}

	/// <summary>The body during OnPhysicsStep (s&amp;box units; in other code these are inert stubs).</summary>
	public static class PhysicsStep
	{
		/// <summary>The substep length (seconds).</summary>
		[Glsl( "sgStepDelta" )] public static float Delta => 0;
		[Glsl( "sgStepPosition()" )] public static Vector3 Position => default;
		[Glsl( "sgStepVelocity()" ), GlslSet( "sgStepSetVelocity({value})" )] public static Vector3 Velocity { get => default; set { } }
		/// <summary>Radians per second.</summary>
		[Glsl( "sgStepAngularVelocity()" ), GlslSet( "sgStepSetAngularVelocity({value})" )] public static Vector3 AngularVelocity { get => default; set { } }
		/// <summary>0 for static and kinematic bodies.</summary>
		[Glsl( "sgStepMass()" )] public static float Mass => 0;
		/// <summary>A force for this substep (kg·in/s²).</summary>
		[Glsl( "sgStepAddForce({0})" )] public static void AddForce( Vector3 force ) { }
		/// <summary>Body slots [0, BodyCount) of the physics world, for force fields: <c>PhysicsStep.Body( i ).AddForce( f )</c>.</summary>
		[Glsl( "int(sgStepBodyCount())" )] public static int BodyCount => 0;
		/// <summary>Any body by slot, inside the solver. Write only bodies no other instance writes in the same step (e.g. the ones inside this room).</summary>
		[Glsl( "uint({0})" )] public static StepBody Body( int index ) => default;
		/// <summary>
		/// Every body that may be alive, the ragdoll pool's parts included (they live above BodyCount):
		/// <c>for ( int t = 0; t &lt; PhysicsStep.BodyThreads; t++ ) { var b = PhysicsStep.BodyAt( t ); ... }</c>. OnPhysicsBody visits them this way.
		/// </summary>
		[Glsl( "int(sgStepAllBodyCount())" )] public static int BodyThreads => 0;
		[Glsl( "sgStepAllBody(uint({0}))" )] public static StepBody BodyAt( int thread ) => default;
	}

	/// <summary>A body inside OnPhysicsStep (GLSL: its slot), from <c>PhysicsStep.Body( i )</c>. s&amp;box units.</summary>
	[GlslType( "uint" )]
	public struct StepBody
	{
		[Glsl( "{this}" )] public Rigidbody Rigidbody => default;
		/// <summary>The body slot (an index into PhysicsStep.Body).</summary>
		[Glsl( "int({this})" )] public int Index => 0;
		/// <summary>The collision category bits (SetCollisionFilter's category).</summary>
		[Glsl( "sgStepBodyCategory({this})" )] public uint Category => 0;
		[Glsl( "sgStepBodyType({this})" )] public BodyType Type => default;
		[Glsl( "(sgStepBodyType({this}) == 2)" )] public bool IsDynamic => false;
		[Glsl( "sgStepBodyPosition({this})" )] public Vector3 Position => default;
		[Glsl( "sgStepBodyVelocity({this})" ), GlslSet( "sgStepBodySetVelocity({this}, {value})" )] public Vector3 Velocity { get => default; set { } }
		/// <summary>Radians per second.</summary>
		[Glsl( "sgStepBodyAngularVelocity({this})" ), GlslSet( "sgStepBodySetAngularVelocity({this}, {value})" )] public Vector3 AngularVelocity { get => default; set { } }
		/// <summary>Sphere or capsule radius, a box's largest half extent (inches).</summary>
		[Glsl( "sgStepBodyRadius({this})" )] public float Radius => 0;
		/// <summary>kg; 0 unless dynamic.</summary>
		[Glsl( "sgStepBodyMass({this})" )] public float Mass => 0;
		/// <summary>A force for this substep (kg·in/s²).</summary>
		[Glsl( "sgStepBodyAddForce({this}, {0})" )] public void AddForce( Vector3 force ) { }
	}

	/// <summary>
	/// Inside a <see cref="KernelAttribute"/> method: the thread's place in its workgroup, and the workgroup barrier
	/// that [Shared] fields need (kernel-only: other code can't use these).
	/// </summary>
	public static class Kernel
	{
		/// <summary>Every thread of the workgroup waits here; [Shared] and [Buffer] writes before it are visible after it. Call it where every thread of the workgroup gets.</summary>
		[Glsl( "sgBarrier()" )] public static void Barrier() { }
		/// <summary>This thread within its workgroup (0..GroupSize-1).</summary>
		[Glsl( "sgLocalIndex" )] public static uint LocalIndex => 0;
		/// <summary>The workgroup (id / GroupSize).</summary>
		[Glsl( "sgGroupIndex" )] public static uint GroupIndex => 0;
		/// <summary>Threads per workgroup (the kernel's Local).</summary>
		[Glsl( "sgGroupSize" )] public static uint GroupSize => 0;
		/// <summary>Workgroups of this dispatch (per instance).</summary>
		[Glsl( "sgGroupCount" )] public static uint GroupCount => 0;
		/// <summary>The threads that run for this instance this time (Threads, or the Count field's value).</summary>
		[Glsl( "sgKernelCount" )] public static uint Count => 0;
	}

	/// <summary>
	/// Loop unrolling. GPU drivers fully unroll loops with a constant trip count, copying the body (and everything it
	/// calls) once per iteration. A <c>for</c> bound wrapped in these asks otherwise:
	/// <c>for ( int axis = 0; axis &lt; Loop.Rolled( 3 ); axis++ )</c> keeps one copy of the body
	/// (<c>[[dont_unroll]]</c>, SPIR-V DontUnroll), <c>Loop.Unrolled( n )</c> asks for unrolling (<c>[[unroll]]</c>). The value
	/// is <c>count</c>; only the code changes. <see cref="RolledAttribute"/> does it for every loop of a method.
	/// </summary>
	public static class Loop
	{
		[GlslIntrinsic( "Rolled" )] public static int Rolled( int count ) => count;
		[GlslIntrinsic( "Rolled" )] public static uint Rolled( uint count ) => count;
		[GlslIntrinsic( "Unrolled" )] public static int Unrolled( int count ) => count;
		[GlslIntrinsic( "Unrolled" )] public static uint Unrolled( uint count ) => count;
	}

	/// <summary>
	/// GPU atomics on this component's int / uint storage: fields, [Buffer] and [Shared] elements. Each returns the
	/// value before the operation. <c>Atomic.Add( ref Hits[cell], 1 )</c>.
	/// </summary>
	public static class Atomic
	{
		[Glsl( "atomicAdd({0}, {1})" )] public static int Add( ref int target, int value ) => 0;
		[Glsl( "atomicAdd({0}, {1})" )] public static uint Add( ref uint target, uint value ) => 0;
		[Glsl( "atomicMin({0}, {1})" )] public static int Min( ref int target, int value ) => 0;
		[Glsl( "atomicMin({0}, {1})" )] public static uint Min( ref uint target, uint value ) => 0;
		[Glsl( "atomicMax({0}, {1})" )] public static int Max( ref int target, int value ) => 0;
		[Glsl( "atomicMax({0}, {1})" )] public static uint Max( ref uint target, uint value ) => 0;
		[Glsl( "atomicAnd({0}, {1})" )] public static uint And( ref uint target, uint value ) => 0;
		[Glsl( "atomicOr({0}, {1})" )] public static uint Or( ref uint target, uint value ) => 0;
		[Glsl( "atomicXor({0}, {1})" )] public static uint Xor( ref uint target, uint value ) => 0;
		[Glsl( "atomicExchange({0}, {1})" )] public static int Exchange( ref int target, int value ) => 0;
		[Glsl( "atomicExchange({0}, {1})" )] public static uint Exchange( ref uint target, uint value ) => 0;
		/// <summary>Writes value when target equals comparand; returns the old value.</summary>
		[Glsl( "atomicCompSwap({0}, {2}, {1})" )] public static int CompareExchange( ref int target, int value, int comparand ) => 0;
		[Glsl( "atomicCompSwap({0}, {2}, {1})" )] public static uint CompareExchange( ref uint target, uint value, uint comparand ) => 0;
	}

	/// <summary>Synthesis helpers for OnAudio (s&amp;box space; inert stubs in other code).</summary>
	public static class Audio
	{
		/// <summary>Phase in cycles (0..1) of this instance's oscillator k (0..3) at hz, continuous across blocks and frequency changes: <c>MathF.Sin( MathF.Tau * Audio.Oscillator( 0, 440 ) )</c>.</summary>
		[Glsl( "sgOsc({0}, {1})" )] public static float Oscillator( int k, float hz ) => 0;
		/// <summary>White noise in -1..1, deterministic per sample, instance and call.</summary>
		[Glsl( "sgAudioNoise()" )] public static float Noise() => 0;
		/// <summary>Equal-power (left, right) gains for a world position (0.707 each in front).</summary>
		[Glsl( "sgAudioPan({0})" )] public static Vector2 Pan( Vector3 worldPosition ) => default;
		/// <summary>(1 - distance / range)²</summary>
		[Glsl( "sgAudioFalloff({0}, {1})" )] public static float Falloff( Vector3 worldPosition, float range ) => 0;
		/// <summary>A positioned voice: mono × √2 × pan × falloff.</summary>
		[Glsl( "sgAudioAt({0}, {1}, {2})" )] public static Vector2 At( Vector3 worldPosition, float mono, float range ) => default;
		[Glsl( "sgAudioListenerPosition()" )] public static Vector3 ListenerPosition => default;
		[Glsl( "sgAudioListenerRotation()" )] public static Rotation ListenerRotation => default;
		/// <summary>Samples per second.</summary>
		[Glsl( "sgAudioRate()" )] public static float SampleRate => 0;
		[Glsl( "sgAudioFrame()" )] public static uint Frame => 0;
	}

	/// <summary>
	/// Deterministic randomness: integer hashes (GLSL sgHash, sgpu_components.glsl), bit for bit the same on every GPU,
	/// driver and API (native and web, every machine of a net game). A sin hash (<c>fract( sin( x ) * 43758.5f )</c>)
	/// is not: GPU sin of large arguments differs between drivers. Seed with what identifies the draw: the tick, the
	/// instance, a counter: <c>Random.Float( Random.Hash( (uint)Time.Tick, ComponentIndex ) )</c>.
	/// </summary>
	public static class Random
	{
		/// <summary>A well mixed 32-bit hash of x (lowbias32).</summary>
		[Glsl( "sgHash({0})" )] public static uint Hash( uint x ) => 0;
		[Glsl( "sgHash(uint({0}))" )] public static uint Hash( int x ) => 0;
		/// <summary>A hash of two values (order matters).</summary>
		[Glsl( "sgHash2({0}, {1})" )] public static uint Hash( uint a, uint b ) => 0;
		[Glsl( "sgHash2(uint({0}), uint({1}))" )] public static uint Hash( int a, int b ) => 0;
		/// <summary>In [0, 1), 24 bits.</summary>
		[Glsl( "sgRandom({0})" )] public static float Float( uint seed ) => 0;
		[Glsl( "sgRandom(uint({0}))" )] public static float Float( int seed ) => 0;
		/// <summary>In [min, max).</summary>
		[Glsl( "sgRandomRange({0}, {1}, {2})" )] public static float Float( uint seed, float min, float max ) => 0;
		[Glsl( "sgRandomRange(uint({0}), {1}, {2})" )] public static float Float( int seed, float min, float max ) => 0;
		/// <summary>In [min, maxExclusive).</summary>
		[Glsl( "sgRandomInt({0}, {1}, {2})" )] public static int Int( uint seed, int min, int maxExclusive ) => 0;
		[Glsl( "sgRandomInt(uint({0}), {1}, {2})" )] public static int Int( int seed, int min, int maxExclusive ) => 0;
		/// <summary>A unit vector, uniform over the sphere (through sin/cos of small angles: equal across GPUs to a few ulps, not bit for bit).</summary>
		[Glsl( "sgRandomDirection({0})" )] public static Vector3 Direction( uint seed ) => default;
		[Glsl( "sgRandomDirection(uint({0}))" )] public static Vector3 Direction( int seed ) => default;
		/// <summary>A point inside the unit sphere, uniform.</summary>
		[Glsl( "sgRandomInSphere({0})" )] public static Vector3 InSphere( uint seed ) => default;
		[Glsl( "sgRandomInSphere(uint({0}))" )] public static Vector3 InSphere( int seed ) => default;
	}

	/// <summary>Sounds of the project (sgpu.events.sounds in project.json).</summary>
	public static class Sound
	{
		/// <summary>A flat (UI) sound by its path in the project's sound list, or its index.</summary>
		[Glsl( "sgSound2D({0:sound}, {1}, {2})" )] public static void Play2D( string path, float volume = 1f, float pitch = 1f ) { }
		[Glsl( "sgSound2D({0}, {1}, {2})" )] public static void Play2D( int index, float volume = 1f, float pitch = 1f ) { }
		/// <summary>
		/// A flat one-shot on <paramref name="channel"/> (1..15): it cuts the channel's previous one-shot with a 60 ms fade
		/// (a narrator interrupting her own line). Channel 0 plays fire-and-forget like the overload without a channel.
		/// </summary>
		[Glsl( "sgSound2DChannel({0:sound}, {1}, {2}, {3})" )] public static void Play2D( string path, float volume, float pitch, int channel ) { }
		[Glsl( "sgSound2DChannel({0}, {1}, {2}, {3})" )] public static void Play2D( int index, float volume, float pitch, int channel ) { }

		/// <summary>
		/// A one-shot at a world position, heard from the main camera: panned, a little quieter behind, and attenuated by
		/// distance (full within <paramref name="range"/> / 20, then falling off, gone at range; 0 = no attenuation; a
		/// <c>.sound</c> file's own falloff curve wins). Sources beyond range aren't sent.
		/// </summary>
		[Glsl( "sgSoundAtSbox({0:sound}, {1}, {2}, {3}, {4})" )] public static void PlayAt( string path, Vector3 worldPosition, float volume = 1f, float pitch = 1f, float range = 1600f ) { }
		[Glsl( "sgSoundAtSbox({0}, {1}, {2}, {3}, {4})" )] public static void PlayAt( int index, Vector3 worldPosition, float volume = 1f, float pitch = 1f, float range = 1600f ) { }

		/// <summary>
		/// A looping voice in voice slot <paramref name="slot"/> (0 .. project.json <c>sgpu.events.voices</c> - 1, default
		/// 32) at a world position. Call it every tick (or frame) while the loop should sound: it starts on the first call,
		/// then follows the sound, position, volume and pitch, and fades out once the calls stop (about 0.1 s), on volume 0,
		/// out of range or on <see cref="Stop"/>.
		/// </summary>
		[Glsl( "sgSoundLoopSbox({0}, {1:sound}, {2}, {3}, {4}, {5})" )] public static void Loop( int slot, string path, Vector3 worldPosition, float volume = 1f, float pitch = 1f, float range = 1600f ) { }
		[Glsl( "sgSoundLoopSbox({0}, {1}, {2}, {3}, {4}, {5})" )] public static void Loop( int slot, int index, Vector3 worldPosition, float volume = 1f, float pitch = 1f, float range = 1600f ) { }
		/// <summary>A flat looping voice (ambience beds, music) in voice slot <paramref name="slot"/>: as <see cref="Loop(int, int, Vector3, float, float, float)"/>.</summary>
		[Glsl( "sgSoundLoop2D({0}, {1:sound}, {2}, {3})" )] public static void Loop2D( int slot, string path, float volume = 1f, float pitch = 1f ) { }
		[Glsl( "sgSoundLoop2D({0}, {1}, {2}, {3})" )] public static void Loop2D( int slot, int index, float volume = 1f, float pitch = 1f ) { }

		/// <summary>A one-shot owned by voice slot <paramref name="slot"/>: it replaces the slot's previous one-shot, and <see cref="Stop"/> cuts it.</summary>
		[Glsl( "sgSoundVoiceSbox({0}, {1}, {2}, {3}, {4}, {5})" )] public static void PlayVoice( int slot, int index, Vector3 worldPosition, float volume = 1f, float pitch = 1f, float range = 1600f ) { }
		[Glsl( "sgSoundVoice2D({0}, {1}, {2}, {3})" )] public static void PlayVoice2D( int slot, int index, float volume = 1f, float pitch = 1f ) { }

		/// <summary>Stops voice slot <paramref name="slot"/> (its loop and its one-shot), fading out over <paramref name="fade"/> seconds. Slot -1: everything that plays, also
		/// what has no slot; a loop that is still sent begins again.</summary>
		[Glsl( "sgSoundStop({0}, {1})" )] public static void Stop( int slot, float fade = 0.1f ) { }

		/// <summary>Voice slot <paramref name="slot"/>'s one-shot comes from <paramref name="worldPosition"/> now. Every positional
		/// sound is heard the way it reaches the camera (its level by distance, its pan, what hides it, what comes round by
		/// a bounce): a loop as it is re-sent, a one-shot as it begins. Call this every tick while a one-shot of some length
		/// sounds (a line being said) to have it follow its source and the camera; <paramref name="range"/> as it was played.</summary>
		[Glsl( "sgSoundFollowSbox({0}, {1}, {2})" )] public static void Follow( int slot, Vector3 worldPosition, float range = 1600f ) { }
		/// <summary>The same, and the one-shot's volume is <paramref name="volume"/> now (eased to over a few ticks): for a level
		/// that changes while a line is said, by where the listener looks or how near they have come.</summary>
		[Glsl( "sgSoundFollowSbox({0}, {1}, {2}, {3})" )] public static void Follow( int slot, Vector3 worldPosition, float range, float volume ) { }

		/// <summary>Shapes whatever sounds in voice slot <paramref name="slot"/> as given: a gain on it and a low-pass cutoff in Hz
		/// (0 = open). The slot eases to it, and back to open once the calls stop.</summary>
		[Glsl( "sgSoundShape({0}, {1}, {2})" )] public static void Shape( int slot, float gain, float cutoff = 0f ) { }

		/// <summary>
		/// How the acoustic simulation treats the source in voice slot <paramref name="slot"/> (docs/audio.md, "Sources");
		/// it stays until set again, so call it once (OnStart) or when it changes. <paramref name="radius"/>: the source's
		/// size in inches (0 = a point; a big source never gets closer than its radius and blurs its direction up close).
		/// <paramref name="directivity"/>: 0 = the same all round, 0.5 = cardioid (a voice, a loudspeaker), 1 = dipole;
		/// <paramref name="sharpness"/> narrows the pattern (its power, 1..15); it faces along <see cref="Orient"/>.
		/// <paramref name="simulate"/> false: direct sound only, no reflections or reverb (UI-like sources in the world).
		/// <paramref name="priority"/> 0..255: when there are more sources than the quality setting simulates, the lowest
		/// priority, quietest ones lose their reflections first. One-shots outside a slot are omni points at priority 0.
		/// </summary>
		[Glsl( "sgSoundSource({0}, {1}, {2}, {3}, {4}, {5})" )] public static void SetSource( int slot, float radius = 0f, float directivity = 0f, float sharpness = 1f, bool simulate = true, int priority = 0 ) { }
		/// <summary>Which way the source in voice slot <paramref name="slot"/> faces (its forward axis) for its directivity: set it every tick it turns.</summary>
		[Glsl( "sgSoundOrient({0}, {1})" )] public static void Orient( int slot, Rotation rotation ) { }
	}

	/// <summary>
	/// What a frame costs on this machine, for a page of the game itself (docs/gsharp.md). Display data: every machine has other
	/// numbers, so never let the simulation read them.
	/// </summary>
	public static class Perf
	{
		/// <summary>What is wanted: 0 nothing, 1 the frames and the line, 2 the parts of a frame too (every tenth frame is measured part by part, and is a little slower for it). It may be said every frame.</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfWatch({0})" )] public static void Watch( int what ) { }
		/// <summary>How many frames back one can look (up to 252).</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfFrames()" )] public static int Frames => 0;
		/// <summary>A frame, 0 the newest: which 0 its whole time, 1 what the graphics card worked in it, 2 what the processor worked, 3 how long the processor waited (for the card, the display, its turn), all in milliseconds; 4: 1 when it was measured part by part (leave it out of a curve).</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfFrame({0}, {1})" )] public static float Frame( int back, int which ) => 0;
		/// <summary>The parts on the graphics card, the dearest first, anew twice a second: how many are listed (up to 14: are there more, the last one is all the others together, without a name), how many there are, and the sum of all in milliseconds.</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfCount()" )] public static int Count => 0;
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfAll()" )] public static int All => 0;
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfTotal()" )] public static float Total => 0;
		/// <summary>A part as the engine calls it ("scene.shadows", "screen:Hud", "Sim.Act"; "frame": what has no name), its milliseconds a frame without the parts inside it, and the most in one frame.</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfName({0})" )] public static string Name( int part ) => null;
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfMs({0})" )] public static float Ms( int part ) => 0;
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfMost({0})" )] public static float Most( int part ) => 0;
		/// <summary>The line: which 0 KB in a second, 1 KB out, 2 the input delay in ticks, 3 what gets lost (0..1).</summary>
		[Include( "sgpu_perf.glsl" ), Glsl( "sgPerfNet({0})" )] public static float Net( int which ) => 0;
	}

	/// <summary>
	/// The acoustic simulation (docs/audio.md): what surfaces are made of, as sound hears them. A GameObject's acoustic
	/// material comes from its scene entry (<c>"acoustic": "carpet"</c>), else its render material's, else from the names
	/// of its material, mesh or GameObject (a "Concrete Wall" is concrete), else "generic".
	/// </summary>
	public static class Acoustics
	{
		/// <summary>
		/// Makes <paramref name="gameObject"/>'s surfaces <paramref name="material"/> from now on (the same frame): a built-in name
		/// (generic, concrete, brick, stone, plaster, wood, glass, metal, carpet, curtain, tile, grass, dirt, water, foliage,
		/// asphalt, fabric, foam, gravel, snow, sand, open) or a key of project.json <c>sgpu.audio.materials</c>; known at
		/// compile time. Curtains drawn, a room filled with furniture, a frozen lake.
		/// </summary>
		[Glsl( "sgAcousticMaterial({0}, {1:acoustic})" )] public static void SetMaterial( GameObject gameObject, string material ) { }
		/// <summary>The same by material index (the built-ins in the order above from 0, then the project's own).</summary>
		[Glsl( "sgAcousticMaterial({0}, {1})" )] public static void SetMaterial( GameObject gameObject, int material ) { }

		/// <summary>
		/// A/B while it plays: false keeps the simulation running but renders every positional sound free field (the
		/// direct sound panned and attenuated by distance: nothing in the way, no openings, echoes or room), true brings
		/// the simulation back. Takes effect at the next simulation update.
		/// </summary>
		[Glsl( "sgAcousticControl(({0}) ? 1 : 0, -1)" )] public static void SetEnabled( bool on ) { }
		/// <summary>The quality preset while it plays: 0 low, 1 medium, 2 high, 3 ultra (docs/audio.md); the project's own
		/// overrides of rays, bounces and so on are replaced by the preset's.</summary>
		[Glsl( "sgAcousticControl(-1, {0})" )] public static void SetQuality( int quality ) { }
		/// <summary>
		/// The simulation while it plays, for a settings menu: false puts it to sleep. Nothing is simulated, it costs nothing,
		/// and every new sound takes the plain path, exactly as with <c>"sgpu.audio.acoustics": false</c>; true wakes it. Say it
		/// as often as you like, only a change does something. A game that is to begin without it: <c>"acoustics": { "start": "off" }</c>.
		/// </summary>
		[Glsl( "sgAcousticActive({0})" )] public static void SetActive( bool on ) { }
		/// <summary>
		/// How strong the simulated room is while it plays, 0 to 1 as amplitude: 1 as simulated, 0.25 is 12 dB less of echoes and reverb, and what
		/// stands in the way muffles by a quarter of its decibels; 0 is the direct sound alone. Place and distance stay as they are. Eased, 0.1 s down
		/// and 0.4 s up; it may be another number each frame. To begin with: <c>"acoustics": { "strength": 0.25 }</c>.
		/// </summary>
		[Glsl( "sgAcousticStrength({0})" )] public static void SetStrength( float strength ) { }
		/// <summary>
		/// Where one hears from while the simulation is awake, instead of the camera: for a camera that looks from afar (from
		/// above, over a shoulder). The ear is upright and turned as the camera is; how loud a sound's range leaves it is still
		/// counted from the camera, so the mix keeps its balance. Call it every frame: half a second after the last it is the camera again.
		/// </summary>
		[Glsl( "sgAcousticEarSbox({0})" )] public static void SetEar( Vector3 position ) { }
		/// <summary>The simulation is on and not bypassed (a frame or two after <see cref="SetEnabled"/>).</summary>
		[Glsl( "sgAcousticsOn()" )] public static bool Enabled => false;
		/// <summary>The quality preset in use (0 low .. 3 ultra).</summary>
		[Glsl( "sgAcousticsQuality()" )] public static int Quality => 0;
		/// <summary>The simulation's reverberation time where the listener is, seconds (T60 at 500 Hz - 1 kHz, smoothed); 0 when off.</summary>
		[Glsl( "sgAcousticsReverbTime()" )] public static float ReverbTime => 0;
		/// <summary>The same per octave band 0..7 (62.5 Hz .. 8 kHz).</summary>
		[Glsl( "sgAcousticsT60({0})" )] public static float ReverbTimeBand( int band ) => 0;
		/// <summary>Sound sources the simulation heard in its last update.</summary>
		[Glsl( "sgAcousticsSources()" )] public static int ActiveSources => 0;
		/// <summary>The mean free path of the listener's surroundings, metres (about 4 V / S in a closed room).</summary>
		[Glsl( "sgAcousticsMeanFreePath()" )] public static float MeanFreePath => 0;
	}

	/// <summary>The game camera (driven from the GPU).</summary>
	public static class Camera
	{
		/// <summary>Radius in inches for spherical chart culling of GameObjects with CurvedBounds. Zero disables it; the editor's Unrolled view always uses flat bounds. Does not move vertices or the camera.</summary>
		[Glsl( "(sg_camera.params.w / SG_INCH)" ), GlslSet( "sg_camera.params.w = max({value} * SG_INCH, 0.0)" )] public static float CurvatureRadius { get => 0; set { } }
		[Glsl( "0" )] public static CameraComponent Main => default;
		/// <summary>Place the camera in one call (eye, rotation, vertical fov in degrees, near/far in inches).</summary>
		[Glsl( "sgSetCameraSbox({0}, {1}, {2}, {3}, {4})" )] public static void Set( Vector3 position, Rotation rotation, float fieldOfView, float znear, float zfar ) { }
		/// <summary>
		/// View camera <paramref name="index"/> (0..7): a second camera driven from the GPU. Surfaces show it directly
		/// (<c>return Render.ShowView( index );</c> in a mesh pixel draw: the scene drawn from it into those pixels, at screen
		/// resolution) or sample it as a texture (a <c>Texture</c> property set to <c>"view:index"</c>; size and update rate in
		/// project.json <c>sgpu.views</c>). Set it every frame (OnUpdate); setting any part enables it.
		/// </summary>
		[Glsl( "{0}" )] public static ViewCamera View( int index ) => default;
	}

	/// <summary>A view camera (<see cref="Camera.View"/>): monitors, security cameras, portals, picture-in-picture.</summary>
	[GlslType( "int" )]
	public sealed class ViewCamera
	{
		[Glsl( "sgViewPositionSbox({this})" ), GlslSet( "sgSetViewPositionSbox({this}, {value})" )] public Vector3 WorldPosition { get => default; set { } }
		[Glsl( "sgViewRotationSbox({this})" ), GlslSet( "sgSetViewRotationSbox({this}, {value})" )] public Rotation WorldRotation { get => default; set { } }
		/// <summary>Vertical, degrees.</summary>
		[Glsl( "sgViewFov({this})" ), GlslSet( "sgSetViewFovSbox({this}, {value})" )] public float FieldOfView { get => 0; set { } }
		[Glsl( "sgViewEnabled({this})" )] public bool Enabled => false;
		/// <summary>Place the view camera in one call (eye, rotation, vertical fov in degrees, near/far in inches; far 0 = infinite).</summary>
		[Glsl( "sgSetViewCameraSbox({this}, {0}, {1}, {2}, {3}, {4})" )] public void Set( Vector3 position, Rotation rotation, float fieldOfView, float znear = 2, float zfar = 0 ) { }
		/// <summary>Near/far planes in inches (far 0 = infinite).</summary>
		[Glsl( "sgSetViewRangeSbox({this}, {0}, {1})" )] public void SetRange( float znear, float zfar ) { }
		/// <summary>Portals: draw nothing between the eye and this plane (through <paramref name="point"/>, <paramref name="normal"/> towards what the view shows): an oblique near plane.</summary>
		[Glsl( "sgSetViewClipPlaneSbox({this}, {0}, {1})" )] public void SetClipPlane( Vector3 point, Vector3 normal ) { }
		[Glsl( "sgClearViewClipPlane({this})" )] public void ClearClipPlane() { }
		/// <summary>
		/// Monitors: a direct view fits its whole image to this world rectangle (<paramref name="center"/>, half extents towards the
		/// image's right and top, inches); the view's aspect follows the rectangle. Without it a direct view is a window: each
		/// pixel shows what the view camera sees through it (portals).
		/// </summary>
		[Glsl( "sgSetViewScreenSbox({this}, {0}, {1}, {2})" )] public void SetScreen( Vector3 center, Vector3 halfRight, Vector3 halfUp ) { }
		[Glsl( "sgClearViewScreen({this})" )] public void ClearScreen() { }
		/// <summary>Turn the view off (surfaces showing it stay black, its texture keeps the last image).</summary>
		[Glsl( "sgReleaseViewCamera({this})" )] public void Disable() { }
	}

	/// <summary>The main camera. Setting a part enables the GPU camera.</summary>
	[GlslType( "int" )]
	public sealed class CameraComponent
	{
		[Glsl( "sgCameraPositionSbox()" ), GlslSet( "sgSetCameraPositionSbox({value})" )] public Vector3 WorldPosition { get => default; set { } }
		[Glsl( "sgCameraRotationSbox()" ), GlslSet( "sgSetCameraRotationSbox({value})" )] public Rotation WorldRotation { get => default; set { } }
		[Glsl( "sgCameraFov()" ), GlslSet( "sgSetCameraFovSbox({value})" )] public float FieldOfView { get => 0; set { } }
	}

	/// <summary>The scene: other components and (in screen draws) the rendered image.</summary>
	public static class Scene
	{
		/// <summary>
		/// Loads another scene of the project (a name of project.json <c>sgpu.scenes</c>) and starts the game over in it:
		/// every component starts again, physics is rebuilt, Time restarts. It happens between frames, two or three frames
		/// after the call. Loading the current scene restarts it.
		/// </summary>
		[Glsl( "sgLoadScene({0:scene})" )] public static void Load( string name ) { }
		/// <summary>Loads a scene by its index in <c>sgpu.scenes</c>.</summary>
		[Glsl( "sgLoadScene({0})" )] public static void Load( int index ) { }
		/// <summary>The loaded scene's index in <c>sgpu.scenes</c> (0 when the project has one scene).</summary>
		[Glsl( "iScene" )] public static int Index => 0;
		/// <summary>Every instance of T (and of its subclasses): <c>foreach ( var p in Scene.All&lt;Player&gt;() )</c>.</summary>
		[GlslIntrinsic( "All" )] public static IEnumerable<T> All<T>() where T : GpuComponent => null;
		/// <summary>How many instances of T there are.</summary>
		[GlslIntrinsic( "Count" )] public static uint Count<T>() where T : GpuComponent => 0;
		/// <summary>The first instance of T, or an invalid reference.</summary>
		[GlslIntrinsic( "First" )] public static T First<T>() where T : GpuComponent => null;
		[Glsl( "0" )] public static SceneColor Color => default;

		// ---- the thin G-buffer and frame history: screen passes ([Draw( After = Stage.Lighting )]) and
		// [Kernel( Stage = KernelStage.AfterOpaque )]. Using any of them turns the scene's G-buffer mode on. uv = (0,0)
		// bottom left. Elsewhere they read as nothing (normal 0, albedo 0, velocity 0, previous depth 1e30).
		/// <summary>World normal (unit, s&amp;box) of the surface seen at a uv, 0 for the sky: the shading normal it was lit with.</summary>
		[Glsl( "0" )] public static SceneNormal Normal => default;
		[Glsl( "0" )] public static SceneRoughness Roughness => default;
		[Glsl( "0" )] public static SceneMetalness Metalness => default;
		/// <summary>Base colour (linear); A = 1 for a lit surface (receives indirect light), 0 for sky / unlit.</summary>
		[Glsl( "0" )] public static SceneAlbedo Albedo => default;
		/// <summary>Screen motion: uv now − uv of the same surface point in this view's previous render.</summary>
		[Glsl( "0" )] public static SceneVelocity Velocity => default;
		/// <summary>The previous render's final HDR colour (linear, after screen passes, before tone mapping).</summary>
		[Glsl( "0" )] public static ScenePreviousColor PreviousColor => default;
		/// <summary>The previous render's depth (distance from its camera) and world positions.</summary>
		[Glsl( "0" )] public static ScenePreviousDepth PreviousDepth => default;
		/// <summary>This view's previous render: valid, time since it, its camera.</summary>
		[Glsl( "0" )] public static SceneHistory History => default;
		/// <summary>The view's size in pixels (render programs and AfterOpaque kernels).</summary>
		[Glsl( "sgSceneResolution()" )] public static Vector2 Resolution => default;
		/// <summary>AfterOpaque per-pixel kernels: the centre uv of pixel <paramref name="id"/> (= y * width + x).</summary>
		[Glsl( "sgScenePixelUv({0})" )] public static Vector2 PixelUv( uint id ) => default;
		/// <summary>Screen uv of a world point with this render's camera (render programs, AfterOpaque kernels).</summary>
		[Glsl( "sgWorldToScreen({0})" )] public static Vector2 ToScreen( Vector3 position ) => default;

		// ---- the ray scene (hardware ray queries over the scene's meshes; scene README "Ray tracing"). Any program.
		// On devices without ray queries every trace misses (RayTracing is false). Distances in inches.
		/// <summary>The ray scene exists (the device has ray queries and it is built).</summary>
		[Glsl( "sgSceneRayTracing()" )] public static bool RayTracing => false;
		/// <summary>The closest mesh along a ray (Forward = direction) within maxDistance; check <see cref="SceneHit.Hit"/>.</summary>
		[Glsl( "sgSceneTraceRay({0}, {1})" )] public static SceneHit Trace( Ray ray, float maxDistance ) => default;
		[Glsl( "sgSceneTrace({0}, {1}, {2})" )] public static SceneHit Trace( Vector3 origin, Vector3 direction, float maxDistance ) => default;
		/// <summary>Any shadow-casting mesh between origin and origin + direction * maxDistance (an any-hit early out).</summary>
		[Glsl( "sgSceneOccluded({0}, {1}, {2})" )] public static bool Occluded( Vector3 origin, Vector3 direction, float maxDistance ) => false;
		/// <summary>The surface at a hit: uv, interpolated normal, material colour (texture where the program has it), roughness...</summary>
		[Glsl( "sgSceneHitSurface({0})" )] public static SceneSurface HitSurface( SceneHit hit ) => default;
		/// <summary>Moves and recolours the scene's light <paramref name="index"/> (the scene file's lights, in order): colour is linear, above 1 for brighter; range in inches. Stays until the scene file changes.</summary>
		[Glsl( "sgSetLightSbox({0}, {1}, {2}, {3})" )] public static void SetLight( int index, Vector3 position, Sandbox.Color color, float range ) { }
	}

	/// <summary>The lit scene image (screen-space draws).</summary>
	[GlslType( "int" )]
	public struct SceneColor
	{
		[Glsl( "sgSceneColor({0})" )] public Sandbox.Color Sample( Vector2 uv ) => default;
		[Glsl( "sgSceneColorBlur({0}, {1})" )] public Sandbox.Color SampleBlur( Vector2 uv, float radiusPixels ) => default;
		[Glsl( "sgSceneDepth({0})" )] public float Depth( Vector2 uv ) => 0;
		[Glsl( "sgScreenWorldPos({0})" )] public Vector3 WorldPosition( Vector2 uv ) => default;
	}

	[GlslType( "int" )]
	public struct SceneNormal { [Glsl( "sgSceneNormal({0})" )] public Vector3 Sample( Vector2 uv ) => default; }
	[GlslType( "int" )]
	public struct SceneRoughness { [Glsl( "sgSceneRoughness({0})" )] public float Sample( Vector2 uv ) => 0; }
	[GlslType( "int" )]
	public struct SceneMetalness { [Glsl( "sgSceneMetalness({0})" )] public float Sample( Vector2 uv ) => 0; }
	[GlslType( "int" )]
	public struct SceneAlbedo { [Glsl( "sgSceneAlbedo({0})" )] public Sandbox.Color Sample( Vector2 uv ) => default; }
	[GlslType( "int" )]
	public struct SceneVelocity
	{
		[Glsl( "sgSceneVelocity({0})" )] public Vector2 Sample( Vector2 uv ) => default;
		/// <summary>Where the surface seen at uv was on the previous render's screen (uv − velocity).</summary>
		[Glsl( "sgScenePreviousUv({0})" )] public Vector2 PreviousUv( Vector2 uv ) => default;
	}
	[GlslType( "int" )]
	public struct ScenePreviousColor { [Glsl( "sgScenePreviousColor({0})" )] public Sandbox.Color Sample( Vector2 uv ) => default; }
	[GlslType( "int" )]
	public struct ScenePreviousDepth
	{
		/// <summary>Distance (inches) from the previous camera of what the previous render saw at uv, 1e30 for the sky.</summary>
		[Glsl( "sgScenePreviousDepth({0})" )] public float Sample( Vector2 uv ) => 0;
		[Glsl( "sgScenePreviousWorldPos({0})" )] public Vector3 WorldPosition( Vector2 uv ) => default;
	}
	[GlslType( "int" )]
	public struct SceneHistory
	{
		/// <summary>The previous render of this view exists (false on the first render, after a resize or a mode change).</summary>
		[Glsl( "sgSceneHistoryValid()" )] public bool Valid => false;
		/// <summary>Seconds since the previous render of this view.</summary>
		[Glsl( "sgSceneHistoryDelta()" )] public float DeltaTime => 0;
		[Glsl( "sgPreviousCameraPosSbox()" )] public Vector3 PreviousCameraPosition => default;
		/// <summary>Screen uv of a world point as the previous render projected it (reprojection).</summary>
		[Glsl( "sgWorldToPreviousScreen({0})" )] public Vector2 ToPreviousScreen( Vector3 position ) => default;
	}

	/// <summary>A hit of <see cref="Scene.Trace(Ray, float)"/> (s&amp;box space).</summary>
	[GlslType( "SgSceneHit" )]
	public struct SceneHit
	{
		[Glsl( "{this}.hit" )] public bool Hit;
		/// <summary>Inches along the (unit) direction.</summary>
		[Glsl( "{this}.distance" )] public float Distance;
		[Glsl( "{this}.position" )] public Vector3 Position;
		/// <summary>Geometric normal, facing against the ray.</summary>
		[Glsl( "{this}.normal" )] public Vector3 Normal;
		/// <summary>Weights of the triangle's second and third vertex.</summary>
		[Glsl( "{this}.barycentrics" )] public Vector2 Barycentrics;
		[Glsl( "{this}.frontFace" )] public bool FrontFace;
		/// <summary>The entity id of the instance hit (0 = a GPU-created instance).</summary>
		[Glsl( "{this}.entity" )] public uint Entity;
		/// <summary>The scene instance slot.</summary>
		[Glsl( "{this}.instance" )] public uint Instance;
		/// <summary>The triangle within its geometry (submesh).</summary>
		[Glsl( "{this}.primitive" )] public uint Primitive;
		[Glsl( "{this}.geometry" )] public uint Geometry;
		/// <summary>The scene material index.</summary>
		[Glsl( "{this}.material" )] public uint Material;
	}

	/// <summary>The surface at a <see cref="SceneHit"/> (<see cref="Scene.HitSurface"/>).</summary>
	[GlslType( "SgSceneSurface" )]
	public struct SceneSurface
	{
		[Glsl( "{this}.uv" )] public Vector2 Uv;
		/// <summary>Interpolated shading normal (world, unit), on the ray's side.</summary>
		[Glsl( "{this}.normal" )] public Vector3 Normal;
		[Glsl( "{this}.albedo" )] public Vector3 Albedo;
		[Glsl( "{this}.alpha" )] public float Alpha;
		[Glsl( "{this}.roughness" )] public float Roughness;
		[Glsl( "{this}.metalness" )] public float Metalness;
		[Glsl( "{this}.emissive" )] public Vector3 Emissive;
	}

	/// <summary>A view ray (s&amp;box space; Forward is unit).</summary>
	[GlslType( "SgRay" )]
	public struct Ray
	{
		[Glsl( "{this}.position", Lvalue = true )] public Vector3 Position;
		[Glsl( "{this}.forward", Lvalue = true )] public Vector3 Forward;
		[Glsl( "SgRay({0}, {1})" )] public Ray( Vector3 position, Vector3 forward ) { Position = position; Forward = forward; }
		[Glsl( "({this}.position + {this}.forward * {0})" )] public Vector3 Project( float distance ) => default;
	}

	/// <summary>A ray/sphere intersection (sgIntersectSphere).</summary>
	[GlslType( "SgSphereHit" )]
	public struct SphereHit
	{
		[Glsl( "{this}.hit" )] public bool Hit;
		/// <summary>Distance to the entry point (negative when the ray starts inside).</summary>
		[Glsl( "{this}.near" )] public float Near;
		[Glsl( "{this}.far" )] public float Far;
		[Glsl( "{this}.point" )] public Vector3 Point;
		[Glsl( "{this}.normal" )] public Vector3 Normal;
	}

	public static class Intersect
	{
		[Glsl( "sgIntersectSphere({0}, {1}, {2}, {3})" )] public static SphereHit Sphere( Vector3 origin, Vector3 direction, Vector3 center, float radius ) => default;
		/// <summary>Distance along the ray to a plane, or -1.</summary>
		[Glsl( "sgIntersectPlane({0}, {1}, {2}, {3})" )] public static float Plane( Vector3 origin, Vector3 direction, Vector3 point, Vector3 normal ) => 0;
	}

	/// <summary>What ray traced draw methods (OnRenderPixel, [Draw] with in Ray) can use.</summary>
	public static class Render
	{
		/// <summary>Send the ray on (lenses, portals): the pixel becomes color + throughput * what that ray sees.</summary>
		[Glsl( "sgContinueRay({0}, {1}, {2})" )] public static void ContinueRay( Vector3 position, Vector3 direction, Vector3 throughput ) { }
		/// <summary>Dim a pending continuation behind this (non-blocking) surface.</summary>
		[Glsl( "sgAttenuateBehind({0})" )] public static void AttenuateBehind( Vector3 throughput ) { }
		[Glsl( "sgBehind" )] public static Vector3 Behind => default;
		/// <summary>ContinueRay is honoured (false at the deepest continuation level: draw a fallback).</summary>
		[Glsl( "sgCanContinue" )] public static bool CanContinue => false;
		/// <summary>0 = the camera ray, 1.. = continuation rays.</summary>
		[Glsl( "sgRayLevel" )] public static int RayLevel => 0;
		/// <summary>Angular size of a pixel (radians), for LOD.</summary>
		[Glsl( "sgPixelAngle" )] public static float PixelAngle => 0;
		/// <summary>Primary camera ray: distance in s&amp;box units to the nearest opaque mesh, including custom mesh draws and cutouts. 1e30 when absent or tracing a continuation. Use as an optional tracing limit; it does not change hitT.</summary>
		[Glsl( "sgOpaqueDistance" )] public static float OpaqueDistance => 0;
		/// <summary>The view asks curved layouts to draw unrolled (editor Scene view toggle).</summary>
		[Glsl( "sgViewUnrolled" )] public static bool Unrolled => false;
		[Glsl( "sgSunDirSbox()" )] public static Vector3 SunDirection => default;
		[Glsl( "sgSunColor()" )] public static Vector3 SunColor => default;
		[Glsl( "sgCameraPosSbox()" )] public static Vector3 CameraPosition => default;
		/// <summary>The scene's sky towards a direction.</summary>
		[Glsl( "sgSkyColorSbox({0})" )] public static Vector3 Background( Vector3 direction ) => default;
		/// <summary>Mesh vertex draws: put the vertex at a world position (normal and uv kept).</summary>
		[Glsl( "sgProject({0})" )] public static VertexOutput Project( Vector3 worldPosition ) => default;
		[Glsl( "sgProjectN({0}, {1})" )] public static VertexOutput Project( Vector3 worldPosition, Vector3 normal ) => default;
		/// <summary>Mesh pixel draws: the pixel shows the mesh's outer side (false on the back faces a TwoSided draw shows; true elsewhere).</summary>
		[Glsl( "sgFrontFacing" )] public static bool FrontFacing => true;
		/// <summary>Mesh shadow pixel pass: perform the same cutouts, then return before expensive colour shading. False in other programs.</summary>
		[Glsl( "sgIsShadowPass" )] public static bool IsShadowPass => false;
		/// <summary>True for depth-only camera and shadow passes. Preserve discard coverage before skipping colour work.</summary>
		[Glsl( "sgIsDepthPass" )] public static bool IsDepthPass => false;
		/// <summary>Mesh pixel draws: the surface position's screen gradient along x (sbox units, as Surface.Position). A Deferred
		/// draw's resolve gives the gradient its capture recorded along the pixel's own triangle, never across a 2x2 quad's
		/// other pixels (dFdx would): the frame for normal maps and leaf faces. Zero outside pixel programs.</summary>
		[Glsl( "sgSurfaceDx()" )] public static Vector3 SurfaceDx => default;
		/// <summary>The surface position's screen gradient along y (see SurfaceDx).</summary>
		[Glsl( "sgSurfaceDy()" )] public static Vector3 SurfaceDy => default;
		/// <summary>The surface uv's screen gradient along x (see SurfaceDx).</summary>
		[Glsl( "sgSurfaceUvDx()" )] public static Vector2 SurfaceUvDx => default;
		/// <summary>The surface uv's screen gradient along y (see SurfaceDx).</summary>
		[Glsl( "sgSurfaceUvDy()" )] public static Vector2 SurfaceUvDy => default;
		/// <summary>Mesh pixel draws: drop this pixel (no colour, no depth: a cutaway, a dissolve). Does nothing elsewhere.</summary>
		[Glsl( "sgDiscard()" )] public static void Discard() { }
		/// <summary>
		/// Mesh pixel draws: show view camera <paramref name="view"/> (<see cref="Camera.View"/>) through this pixel: <c>return Render.ShowView( 0 );</c>.
		/// The renderer draws the scene from that camera into exactly the pixels marked this way (screen resolution, no
		/// texture, cost by what is covered). Returns black: what is left where the view draws nothing, and what views see
		/// of such surfaces (no recursion). Elsewhere just black.
		/// </summary>
		[Glsl( "sgShowView({0})" )] public static Sandbox.Color ShowView( int view ) => default;
		/// <summary>Draws: a secondary view is rendering (a direct view's meshes, a texture view's whole render): skip a HUD or screen effect inside camera feeds.</summary>
		[Glsl( "sgInView()" )] public static bool InView => false;
		/// <summary>Screen draws: a world direction as a normalized screen direction.</summary>
		[Glsl( "sgWorldDirToScreen({0})" )] public static Vector2 WorldDirToScreen( Vector3 direction ) => default;
		[Glsl( "sgWorldToScreen({0})" )] public static Vector2 WorldToScreen( Vector3 position ) => default;
	}

	/// <summary>
	/// Conservative bounds for paged geometry, passed to a <c>[Draw] GeometryBounds F( in GeometryBounds bounds )</c>
	/// hook. Center, Radius and Error arrive after the instance transform, in s&amp;box world units, before the vertex
	/// hook's deformation. Return a sphere containing the complete deformed input region and an absolute upper bound
	/// on its LOD error. UV and original-source-index intervals include descendants. They identify procedural regions
	/// even when their stored vertices are placeholders. Never estimate conservative bounds from a few samples.
	/// </summary>
	[GlslType( "SgGeometryBounds" )]
	public struct GeometryBounds
	{
		[Glsl( "{this}.center", Lvalue = true )] public Vector3 Center;
		[Glsl( "{this}.radius", Lvalue = true )] public float Radius;
		[Glsl( "{this}.error", Lvalue = true )] public float Error;
		[Glsl( "{this}.uvMin" )] public Vector2 UvMin;
		[Glsl( "{this}.uvMax" )] public Vector2 UvMax;
		[Glsl( "{this}.geometryId" )] public uint GeometryId;
		[Glsl( "{this}.elementId" )] public uint ElementId;
		[Glsl( "{this}.isCluster" )] public bool IsCluster;
		[Glsl( "{this}.sourceMin" )] public uint SourceMin;
		[Glsl( "{this}.sourceMax" )] public uint SourceMax;
		/// <summary>Largest source UV edge length, including descendants, for conservative nonlinear interpolation error.</summary>
		[Glsl( "{this}.maxUvEdge" )] public float MaxUvEdge;
		/// <summary>False disables bounds-based rejection and requests the finest resident cut; it never hides geometry.</summary>
		[Glsl( "{this}.valid", Lvalue = true )] public bool Valid;
		/// <summary>With Valid true, false excludes the complete region, for example an unused procedural clipmap region.</summary>
		[Glsl( "{this}.visible", Lvalue = true )] public bool Visible;
		/// <summary>Culling only: how far animation (wind, draping, swaying) can move the region beyond Radius. Frustum and
		/// occlusion tests use Radius + CullPad; the LOD uses Center, Radius and Error alone, which must stay static (UE5:
		/// world position offset grows the bounds, never the LOD error, or the cut breathes with the motion).</summary>
		[Glsl( "{this}.cullPad", Lvalue = true )] public float CullPad;
	}

	/// <summary>A mesh vertex (s&amp;box space), input of a vertex [Draw] method.</summary>
	[GlslType( "SgVertex" )]
	public struct Vertex
	{
		[Glsl( "{this}.position" )] public Vector3 Position;
		[Glsl( "{this}.normal" )] public Vector3 Normal;
		[Glsl( "{this}.uv" )] public Vector2 Uv;
		/// <summary>The vertex's index in its mesh (0 = the mesh's first vertex).</summary>
		[Glsl( "{this}.vertexId" )] public uint Index;
	}

	/// <summary>A skinned mesh vertex after skinning (s&amp;box space).</summary>
	[GlslType( "SgVertex" )]
	public struct SkinnedVertex
	{
		[Glsl( "{this}.position" )] public Vector3 Position;
		[Glsl( "{this}.normal" )] public Vector3 Normal;
		[Glsl( "{this}.uv" )] public Vector2 Uv;
		[Glsl( "{this}.vertexId" )] public uint Index;
	}

	/// <summary>What a vertex [Draw] method returns: the world position, normal and uv (Render.Project).</summary>
	[GlslType( "SgVertexOut" )]
	public struct VertexOutput
	{
		[Glsl( "{this}.position", Lvalue = true )] public Vector3 Position;
		[Glsl( "{this}.normal", Lvalue = true )] public Vector3 Normal;
		[Glsl( "{this}.uv", Lvalue = true )] public Vector2 Uv;
	}

	/// <summary>
	/// A surface to light (s&amp;box space): the input of a mesh pixel [Draw] method, or built from a ray hit in a traced
	/// draw (<c>new Surface( hitPosition, normal, albedo, roughness, emissive )</c>) for <see cref="Lighting.Standard"/>.
	/// </summary>
	[GlslType( "SgSurface" )]
	public struct Surface
	{
		/// <summary>
		/// A surface at a point (a traced draw's hit): uv 0, alpha 1, metalness 0. ViewDir is against the ray being drawn in
		/// traced draws (continuation rays included), towards the camera elsewhere.
		/// </summary>
		[Glsl( "sgSurface({0}, {1}, {2}, {3}, {4})" )]
		public Surface( Vector3 position, Vector3 normal, Vector3 albedo, float roughness, Vector3 emissive ) : this() { }
		/// <summary>The same with a metalness (0..1).</summary>
		[Glsl( "sgSurfaceM({0}, {1}, {2}, {3}, {4}, {5})" )]
		public Surface( Vector3 position, Vector3 normal, Vector3 albedo, float roughness, float metalness, Vector3 emissive ) : this() { }
		[Glsl( "{this}.position", Lvalue = true )] public Vector3 Position;
		[Glsl( "{this}.normal", Lvalue = true )] public Vector3 Normal;
		[Glsl( "{this}.uv", Lvalue = true )] public Vector2 Uv;
		[Glsl( "{this}.albedo", Lvalue = true )] public Vector3 Albedo;
		[Glsl( "{this}.alpha", Lvalue = true )] public float Alpha;
		[Glsl( "{this}.roughness", Lvalue = true )] public float Roughness;
		[Glsl( "{this}.metalness", Lvalue = true )] public float Metalness;
		[Glsl( "{this}.emissive", Lvalue = true )] public Vector3 Emissive;
		/// <summary>Surface → camera, unit; towards the sun in mesh shadow pixel draws.</summary>
		[Glsl( "{this}.viewDir", Lvalue = true )] public Vector3 ViewDir;
	}

	/// <summary>A screen pixel after lighting, input of a screen [Draw] method.</summary>
	[GlslType( "SgScreenPixel" )]
	public struct ScreenPixel
	{
		[Glsl( "{this}.uv" )] public Vector2 Uv;
		[Glsl( "{this}.pixel" )] public Vector2 Pixel;
		[Glsl( "{this}.color" )] public Sandbox.Color Color;
		/// <summary>Distance to what the pixel shows (inches).</summary>
		[Glsl( "{this}.depth" )] public float Depth;
		[Glsl( "{this}.worldPos" )] public Vector3 WorldPosition;
		[Glsl( "{this}.viewDir" )] public Vector3 ViewDir;
	}

	/// <summary>The scene's own lighting, for mesh pixel draws and traced draws (the same code as meshes).</summary>
	public static class Lighting
	{
		/// <summary>
		/// Sun with its shadow map, point/spot lights, ambient, sky reflection, emissive and fog for a surface; alpha =
		/// s.Alpha. Traced surfaces receive meshes' shadows but cast none.
		/// </summary>
		[Glsl( "sgLightingStandard({0})" )] public static Sandbox.Color Standard( Surface s ) => default;
		/// <summary>
		/// G-buffer: the surface this pixel writes into the scene's thin G-buffer (normal, roughness, metalness, albedo) when
		/// it shades itself without <see cref="Standard"/> (which records its surface already). Mesh pixel and traced draws.
		/// </summary>
		[Glsl( "sgSetGBuffer({0})" )] public static void SetSurface( Surface s ) { }
	}

	/// <summary>A clip name chosen at run time (GLSL: its FNV-1a hash). A string literal converts to one.</summary>
	[GlslType( "uint" )]
	public struct ClipName
	{
		[Glsl( "{0:hash}" )] public static implicit operator ClipName( string name ) => default;
	}

	/// <summary>Animation helpers.</summary>
	public static class Anim
	{
		/// <summary>
		/// One of eight directional clips "&lt;prefix&gt;_n", "_ne", "_e", "_se", "_s", "_sw", "_w", "_nw" for a local move
		/// direction (X forward, Y left), as the citizen's locomotion clips are named.
		/// </summary>
		[Glsl( "uint[8]({0:hash:_n}, {0:hash:_ne}, {0:hash:_e}, {0:hash:_se}, {0:hash:_s}, {0:hash:_sw}, {0:hash:_w}, {0:hash:_nw})[int(mod(round(degrees(atan(-({1}).y, ({1}).x)) / 45.0), 8.0))]" )]
		public static ClipName EightWay( string prefix, Vector3 localDirection ) => default;
		/// <summary>A cross-fade weight moved towards 1 (on) or 0 (off) over <paramref name="seconds"/>: keep it in a [State] float.</summary>
		[Glsl( "saFade({0}, {1}, {2}, {3})" )] public static float Fade( float weight, bool on, float seconds, float dt ) => 0;
		/// <summary>The 8-way sector (0 n, 1 ne, 2 e, ... 7 nw) of a local move direction (X forward, Y left).</summary>
		[Glsl( "int(mod(round(degrees(atan(-({0}).y, ({0}).x)) / 45.0), 8.0))" )] public static int Sector8( Vector3 localDirection ) => 0;
		/// <summary>
		/// A clip's pose for one joint at a time (seconds; looping or clamped to the clip), relative to the joint's parent:
		/// what the GPU clip sampler computes, for gameplay that blends poses itself (ragdoll targets, procedural animation).
		/// Clip ids are SG_CLIP_&lt;mesh&gt;_&lt;clip&gt; constants or <see cref="SkinnedModelRenderer.FindClip"/>; joint ids
		/// SG_JOINT_&lt;mesh&gt;_&lt;joint&gt;. The identity for an unknown clip or joint. Any program, kernels included.
		/// </summary>
		[Glsl( "sgClipSampleSbox({0}, {1}, {2}, {3})" )] public static JointPose Sample( uint clip, uint joint, float time, bool loop = true ) => default;
		/// <summary>A clip's length in seconds (0 for an unknown clip).</summary>
		[Glsl( "sgClipDuration({0})" )] public static float Duration( uint clip ) => 0;
	}

	/// <summary>
	/// GPU particles (src/particles, GLSL sgpu_particles.glsl): spawn requests go to a GPU queue with one atomic and are
	/// spawned, simulated, sorted and drawn by the next render, nothing read back. Usable in any gameplay code
	/// (OnFixedUpdate, OnUpdate, OnCollisionStart, messages). s&amp;box units (inches, Z up). Emitters are GameObjects
	/// with a ParticleEmitter component (or s&amp;box's ParticleEffect in the editor); a <see cref="ParticleEmitter"/>
	/// [Property] points at one.
	/// </summary>
	public static class Particles
	{
		/// <summary>One particle of the default style (a soft dot, alpha blended, fading out): size = diameter in inches, lifetime in seconds.</summary>
		[Glsl( "sgParticlesEmitSbox({0}, {1}, {2}, {3}, {4})" )] public static void Emit( Vector3 position, Vector3 velocity, Sandbox.Color color, float size = 4f, float lifetime = 1f ) { }
		/// <summary>One particle of an emitter's style (its size, colour, texture, forces, collisions) at a point with a velocity.</summary>
		[Glsl( "sgParticlesEmitFromSbox({0}, {1}, {2})" )] public static void Emit( ParticleEmitter emitter, Vector3 position, Vector3 velocity ) { }
		/// <summary>count particles from each ParticleEmitter of a GameObject, from its shape and rules.</summary>
		[Glsl( "sgParticlesBurst({0}, uint(max({1}, 0)))" )] public static void Burst( GameObject emitter, int count ) { }
		[Glsl( "sgParticlesBurst({0}, uint(max({1}, 0)))" )] public static void Burst( ParticleEmitter emitter, int count ) { }
		/// <summary>count particles from an emitter at a world point, its direction turned to <paramref name="direction"/> (a contact normal: sparks off a hit).</summary>
		[Glsl( "sgParticlesBurstAtSbox({0}, uint(max({1}, 0)), {2}, {3})" )] public static void BurstAt( GameObject emitter, int count, Vector3 position, Vector3 direction ) { }
		[Glsl( "sgParticlesBurstAtSbox({0}, uint(max({1}, 0)), {2}, {3})" )] public static void BurstAt( ParticleEmitter emitter, int count, Vector3 position, Vector3 direction ) { }
		/// <summary>The particle emitter on a GameObject (invalid when it has none).</summary>
		[Glsl( "{0}" )] public static ParticleEmitter Emitter( GameObject gameObject ) => default;
		/// <summary>Spawn requests lost to a full queue since the game started (project.json sgpu.particles.requests sizes it).</summary>
		[Glsl( "sgParticlesDropped()" )] public static uint Dropped => 0;
		/// <summary>Kill every particle of a GameObject's emitters at the next simulation (a show going to sleep).</summary>
		[Glsl( "sgParticlesClear({0})" )] public static void Clear( GameObject emitter ) { }
		/// <summary>
		/// In OnParticle: the particles around a point (the emitters with a Neighbours radius, 3x3x3 cells of it): their
		/// average position and velocity, a separation push, and how many. Boids: steer towards Centre, match Velocity,
		/// and away from crowding with Away. Zero outside OnParticle.
		/// </summary>
		[Glsl( "sgParticleFlock({0})" )] public static Flock Flock( Vector3 position ) => default;
		/// <summary>In OnParticle: the simulation step (seconds).</summary>
		[Glsl( "sgParticleDeltaTime()" )] public static float Delta => 0;
	}

	/// <summary>One particle in OnParticle (s&amp;box units). Write Position, Velocity, Color, Scale, Rotation; Lifetime at or below Age kills it.</summary>
	[GlslType( "SgParticle" )]
	public struct Particle
	{
		[Glsl( "{this}.position", Lvalue = true )] public Vector3 Position;
		/// <summary>Inches per second.</summary>
		[Glsl( "{this}.velocity", Lvalue = true )] public Vector3 Velocity;
		/// <summary>Seconds since it spawned.</summary>
		[Glsl( "{this}.age" )] public float Age;
		/// <summary>Seconds it lives (huge for emitters with Lifetime 0: until killed).</summary>
		[Glsl( "{this}.lifetime", Lvalue = true )] public float Lifetime;
		/// <summary>Multiplies the emitter's colour gradient (HDR allowed).</summary>
		[Glsl( "{this}.color", Lvalue = true )] public Sandbox.Color Color;
		/// <summary>Multiplies the emitter's size curve.</summary>
		[Glsl( "{this}.scale", Lvalue = true )] public float Scale;
		/// <summary>Degrees.</summary>
		[Glsl( "{this}.rotation", Lvalue = true )] public float Rotation;
		/// <summary>Its pool slot (stable while it lives).</summary>
		[Glsl( "{this}.index" )] public uint Index;
		/// <summary>Random bits fixed at spawn: <c>Random.Float( p.Seed )</c>.</summary>
		[Glsl( "{this}.seed" )] public uint Seed;
		/// <summary>The GameObject of its emitter.</summary>
		[Glsl( "{this}.entity" )] public GameObject GameObject;
	}

	/// <summary>The neighbourhood of a point (<see cref="Particles.Flock"/>), s&amp;box units.</summary>
	[GlslType( "SgFlock" )]
	public struct Flock
	{
		/// <summary>Their average position (the point itself when alone).</summary>
		[Glsl( "{this}.centre" )] public Vector3 Centre;
		/// <summary>Their average velocity (in/s).</summary>
		[Glsl( "{this}.velocity" )] public Vector3 Velocity;
		/// <summary>Separation: a unit push away from their centre, scaled by the crowding (Count / 8, at most 4). Steer along it (× in/s²) to keep apart.</summary>
		[Glsl( "{this}.away" )] public Vector3 Away;
		/// <summary>How many particles are around (weighted by distance; the point's own included).</summary>
		[Glsl( "{this}.count" )] public float Count;
	}

	/// <summary>
	/// A GameObject's particle emitters (GLSL: its entity id). As a [Property] it is a GameObject reference. Setting
	/// Rate, Enabled or Tint changes every emitter of that GameObject on the GPU until it is set again (a scene reload
	/// resets them).
	/// </summary>
	[GlslType( "uint" ), GlslEntity]
	public sealed class ParticleEmitter
	{
		[Glsl( "{this}" )] public GameObject GameObject => default;
		/// <summary>The GameObject has a ParticleEmitter.</summary>
		[Glsl( "sgParticleHasEmitter({this})" )] public bool IsValid() => false;
		[Glsl( "sgEntityPosition({this})" )] public Vector3 WorldPosition => default;
		/// <summary>count particles from the emitter's shape and rules.</summary>
		[Glsl( "sgParticlesBurst({this}, uint(max({0}, 0)))" )] public void Burst( int count ) { }
		/// <summary>count particles at a world point, the emitter's direction turned to <paramref name="direction"/>.</summary>
		[Glsl( "sgParticlesBurstAtSbox({this}, uint(max({0}, 0)), {1}, {2})" )] public void BurstAt( int count, Vector3 position, Vector3 direction ) { }
		/// <summary>One particle of this emitter's style at a point with a velocity (inches, inches per second).</summary>
		[Glsl( "sgParticlesEmitFromSbox({this}, {0}, {1})" )] public void Emit( Vector3 position, Vector3 velocity ) { }
		/// <summary>Multiplier of the emitter's Rate (starts at 1).</summary>
		[Glsl( "sgParticlesRate({this})" ), GlslSet( "sgParticlesSetRate({this}, {value})" )] public float RateScale { get => 0; set { } }
		/// <summary>Stops (false) or resumes the emitter's rate and bursts; bursts from code still spawn.</summary>
		[Glsl( "sgParticlesEnabled({this})" ), GlslSet( "sgParticlesSetEnabled({this}, {value})" )] public bool Enabled { get => false; set { } }
		/// <summary>Multiplies new particles' colour (0..1 per channel).</summary>
		[GlslSet( "sgParticlesSetTint({this}, {value})" )] public Sandbox.Color Tint { set { } }
		/// <summary>Kill all of its particles at the next simulation.</summary>
		[Glsl( "sgParticlesClear({this})" )] public void Clear() { }
		// ---- statistics of the last simulation (every emitter of the GameObject; readable anywhere, OnAudio included)
		/// <summary>Particles alive.</summary>
		[Glsl( "sgParticlesCount({this})" )] public float Count => 0;
		/// <summary>Mean speed (in/s).</summary>
		[Glsl( "sgParticlesSpeedSbox({this})" )] public float AverageSpeed => 0;
		/// <summary>How many are near the camera: the sum of 1 / (1 + (distance / 100 in)²). Loudness for a swarm's sound.</summary>
		[Glsl( "sgParticlesNearby({this})" )] public float Nearby => 0;
		/// <summary>Mean speed (in/s) of the ones near the camera (weighted like Nearby): wing beat, rush.</summary>
		[Glsl( "sgParticlesNearbySpeedSbox({this})" )] public float NearbySpeed => 0;
		/// <summary>Their average position.</summary>
		[Glsl( "sgParticlesCentreSbox({this})" )] public Vector3 Centre => default;
	}

	/// <summary>Debug output: GPU → CPU log events.</summary>
	public static class Log
	{
		[Glsl( "sgLog({0}, {1}, {2})" )] public static void Info( uint a, uint b, Vector4 data ) { }
	}
}
