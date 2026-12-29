using System;

// Multiplayer: docs/multiplayer.md. Rollback (default when project.json "sgpu.net.mode" is "rollback") and state sync
// mixed per component; input declared once as a [NetInput] struct; lobby state readable from GSX.

namespace Sandbox
{
	/// <summary>How a [Sync] field travels (combine with |).</summary>
	[Flags]
	public enum SyncFlags
	{
		None = 0,
		/// <summary>Remote machines show the value blended between the last two snapshots (sgpu.net.interpolation seconds behind).</summary>
		Interpolate = 1,
		/// <summary>The instance's [Owner] machine is the authority for this field (its value goes to the host and on to the others); default: the host.</summary>
		FromOwner = 2,
		/// <summary>The host is the authority (the default; s&amp;box's name).</summary>
		FromHost = 4,
		/// <summary>Every change reaches every machine, in order (reliable channel), instead of the newest value in the next snapshot.</summary>
		Reliable = 8,
	}

	/// <summary>s&amp;box's [Sync]: a replicated per-instance field. Same as <see cref="Sandbox.Gpu.StateAttribute"/>, plus <see cref="SyncFlags"/>.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class SyncAttribute : Attribute
	{
		public SyncAttribute() { }
		public SyncAttribute( SyncFlags flags ) { }
		/// <summary>Snapshots per second for this field at most (0 = the type's / project's rate).</summary>
		public float Rate { get; set; }
	}
}

namespace Sandbox.Gpu
{
	/// <summary>How a component type takes part in a networked game.</summary>
	public enum NetMode
	{
		/// <summary>The project's mode (sgpu.net.mode).</summary>
		Default = 0,
		/// <summary>Every machine simulates it from everyone's inputs; late inputs rewind and re-simulate; the host's hash heals it.</summary>
		Rollback = 1,
		/// <summary>The host (or the owner, for FromOwner fields) simulates it and sends its [Sync] fields; others show them.</summary>
		Sync = 2,
		/// <summary>This machine's only: presentation (HUD, camera, effects). Never hashed, corrected or rewound.</summary>
		Local = 3,
	}

	/// <summary>
	/// A component type's network mode and replication settings: <c>[Network( NetMode.Local )]</c>. Without it the type
	/// follows the project's sgpu.net.mode.
	/// </summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class NetworkAttribute : Attribute
	{
		public NetworkAttribute() { }
		public NetworkAttribute( NetMode mode ) { }
		/// <summary>Rollback: keep this machine's [Local] fields when the engine rewinds (they are restored by default).</summary>
		public bool KeepLocal { get; set; }
		/// <summary>State sync: snapshots per second for this type at most (0 = sgpu.net.snapshotRate).</summary>
		public float Rate { get; set; }
		/// <summary>State sync relevancy: only clients whose viewer (<see cref="Network.SetViewer"/>) is within this many inches get it (0 = everyone).</summary>
		public float Radius { get; set; }
		/// <summary>State sync relevancy: the name of a <c>bool M( int slot )</c> method of the type; false = that client doesn't get this instance.</summary>
		public string Relevance { get; set; }
	}

	/// <summary>
	/// The game's per-player input, declared once: <c>[NetInput] public struct Cmd { [Bits( 5 )] public int Keys; public static Cmd Capture() =&gt; ...; }</c>.
	/// Capture() runs on this machine's CPU once per tick (never during a re-simulation) and may read <see cref="Input"/>
	/// and <see cref="Network.InputWord"/>; the engine packs the fields (bool 1 bit, [Bits( n )] ints, [Quantize] floats,
	/// 32 bits otherwise), exchanges them and every machine reads them with <see cref="Network.Input{T}"/>.
	/// </summary>
	[AttributeUsage( AttributeTargets.Struct )]
	public sealed class NetInputAttribute : Attribute { }

	/// <summary>An int / uint field of a [NetInput] struct sent in n bits (ints are sign-extended).</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property )]
	public sealed class BitsAttribute : Attribute { public BitsAttribute( int bits ) { } }

	/// <summary>A float / vector field of a [NetInput] struct sent as n bits per component over [min, max].</summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property )]
	public sealed class QuantizeAttribute : Attribute { public QuantizeAttribute( float min, float max, int bits ) { } }

	/// <summary>
	/// <c>[State, NetHash] public uint Hash;</c> — a uint field the type keeps as its own state hash: the engine compares
	/// it across machines (rollback) in place of hashing the type's records. Update it in OnFixedUpdate.
	/// </summary>
	[AttributeUsage( AttributeTargets.Field | AttributeTargets.Property )]
	public sealed class NetHashAttribute : Attribute { }

	/// <summary>Where a networked session stands.</summary>
	public enum NetState { Offline = 0, Connecting = 1, Connected = 2, Failed = 3 }

	/// <summary>Why the last session failed or ended.</summary>
	public enum NetFailReason { None = 0, Full = 1, Version = 2, NotFound = 3, HostLeft = 4, Timeout = 5, Kicked = 6, Refused = 7, /* the same player came in with another window */ Replaced = 8, /* the room is only on Steam, and Steam isn't running here */ NoSteam = 9 }

	/// <summary>What a room tells LAN lists and joiners.</summary>
	public enum RoomState { Lobby = 0, Match = 1, Closed = 2 }

	/// <summary>The platform a player runs on.</summary>
	public enum NetPlatform { Mac = 0, Web = 1, Android = 2, Ios = 3, Windows = 4, Headless = 5, Linux = 6 }

	/// <summary>What <see cref="Network.Measured"/> counts: ticks played; how often the game was set back, and by how many ticks in all; corrections; pictures that showed an older tick than the one before;
	/// frames held; the farthest it was set back (ticks); jitter (ms).</summary>
	public enum NetMeasure { Ticks = 0, SetBack = 1, SetBackTicks = 2, Corrections = 3, PicturesBack = 4, Held = 5, Deepest = 6, Jitter = 7 }

	/// <summary>One player slot (GLSL: the slot, int). Display data: not part of the simulation.</summary>
	[GlslType( "int" )]
	public struct NetPlayer
	{
		[Glsl( "{this}" )] public int Slot => 0;
		/// <summary>Connected at this tick (deterministic: from the input stream).</summary>
		[Glsl( "sgNetConnected({this})" )] public bool Connected => false;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetPlayerName({this})" )] public string Name => null;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetPlayerPlatform({this})" )] public NetPlatform Platform => default;
		/// <summary>Round trip to the host in milliseconds (0 for the host itself).</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetPlayerRtt({this})" )] public int Rtt => 0;
		/// <summary>Packet loss 0..1.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetPlayerLoss({this})" )] public float Loss => 0;
		/// <summary>0 bad .. 3 good, from rtt and loss: connection bars.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetPlayerQuality({this})" )] public int Quality => 0;
		[Glsl( "({this} == iPlayer)" )] public bool IsLocal => false;
		[Glsl( "({this} == 0)" )] public bool IsHost => false;
		/// <summary>This tick's input of this player is a guess (not confirmed yet).</summary>
		[Glsl( "sgNetIsPredicted({this})" )] public bool IsPredicted => false;
	}

	/// <summary>A game found on the local network (GLSL: its index).</summary>
	[GlslType( "int" )]
	public struct LanGame
	{
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanName({this})" )] public string Name => null;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanPlayers({this})" )] public int Players => 0;
		/// <summary>0: somebody one has played with, who doesn't answer now.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanMaxPlayers({this})" )] public int MaxPlayers => 0;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanPlatform({this})" )] public NetPlatform Platform => default;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanState({this})" )] public RoomState State => default;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanCode({this})" )] public string Code => null;
	}

	/// <summary>
	/// The networked session: roles, players, prediction state, rooms. Everything here works offline too (one local
	/// player in slot 0), so a game has one code path.
	/// </summary>
	[Include( "sgpu_net.glsl" )]
	public static class Network
	{
		// ---- roles
		/// <summary>Hosting or connected.</summary>
		[Glsl( "(iNetRole != 0)" )] public static bool IsActive => false;
		/// <summary>The authority: hosting, or offline.</summary>
		[Glsl( "(iNetRole != 2)" )] public static bool IsHost => false;
		[Glsl( "(iNetRole == 2)" )] public static bool IsClient => false;
		/// <summary>This machine's player slot (0 = host or offline).</summary>
		[Glsl( "iPlayer" )] public static int LocalSlot => 0;
		/// <summary>Player slots of the session (connected or not): loop bound for per-player code.</summary>
		[Glsl( "sgNetMaxPlayers()" )] public static int MaxPlayers => 0;
		[Glsl( "sgNetPlayerCount()" )] public static int PlayerCount => 0;
		[Glsl( "{0}" )] public static NetPlayer Player( int slot ) => default;
		/// <summary>True on the machine that controls an instance owned by <paramref name="ownerSlot"/> (s&amp;box's !IsProxy): its owner, or the host for -1 / disconnected owners.</summary>
		[Glsl( "(sgControllingSlot({0}) == iPlayer)" )] public static bool Controls( int ownerSlot ) => false;

		// ---- input (rollback and state sync)
		/// <summary>The [NetInput] struct of a slot at the tick being simulated (zero for an empty slot). Offline, slot 0 is this machine's Capture().</summary>
		[GlslIntrinsic( "NetInput" )] public static T Input<T>( int slot ) where T : struct => default;
		/// <summary>This tick's input of the slot is predicted (repeated from its last confirmed one).</summary>
		[Glsl( "sgNetIsPredicted({0})" )] public static bool IsPredicted( int slot ) => false;
		/// <summary>From GPU code (a GSX handler, OnUpdate): word <paramref name="word"/> (0..7) that Capture() reads with <see cref="InputWord"/>; it reaches the CPU a few frames later.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetSetInputWord({0}, uint({1}))" )] public static void SetInputWord( int word, int value ) { }
		/// <summary>In Capture() (CPU): the newest value GPU code gave <see cref="SetInputWord"/>.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "int(sgNetPendingWord({0}))" )] public static int InputWord( int word ) => 0;
		/// <summary>Engine use (the generated capture component): packs a [NetInput] value for sending.</summary>
		[GlslIntrinsic( "NetPack" ), System.ComponentModel.EditorBrowsable( System.ComponentModel.EditorBrowsableState.Never )]
		public static void SgPack<T>( T value ) where T : struct { }

		// ---- prediction / rollback state
		/// <summary>Inside a tick the engine is re-simulating after a late input: skip one-off effects yourself if you emit them by hand.</summary>
		[Glsl( "sgNetResimulating()" )] public static bool IsResimulating => false;
		/// <summary>Ticks this machine runs ahead of the newest tick whose inputs are all confirmed.</summary>
		[Glsl( "sgNetPredictedTicks()" )] public static int PredictedTicks => 0;
		[Glsl( "sgNetConfirmedTick()" )] public static int ConfirmedTick => 0;
		/// <summary>Input delay in ticks (adaptive unless sgpu.net.inputDelay is a number).</summary>
		[Glsl( "sgNetInputDelay()" )] public static int InputDelay => 0;
		/// <summary>State hash mismatches healed so far.</summary>
		[Glsl( "sgNetDesyncs()" )] public static int DesyncCount => 0;
		[Glsl( "sgNetRollbackActive()" )] public static bool IsRollback => false;

		// ---- relevancy (state sync)
		/// <summary>Host: where a client's view is, for [Network( Radius = ... )] relevancy (call each tick for each slot you track).</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetSetViewer({0}, {1})" )] public static void SetViewer( int slot, Vector3 position ) { }

		// ---- session and rooms (from OnUpdate / GSX handlers; requests reach the engine a frame later)
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetState()" )] public static NetState State => default;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetFailReason()" )] public static NetFailReason FailReason => default;
		/// <summary>The room is reachable only on the local network (say "same Wi-Fi").</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanOnly()" )] public static bool IsLanOnly => false;
		/// <summary>The room code to show (the host's address in letters and digits): "" offline.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetRoomCodeText()" )] public static string RoomCode => null;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetRoomCodeLength()" )] public static int RoomCodeLength => 0;
		/// <summary>Character i of the room code as an index into ABCDEFGHJKLMNPQRSTUVWXYZ23456789 (an on-screen keypad's keys).</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetRoomCodeChar({0})" )] public static int RoomCodeChar( int index ) => 0;
		/// <summary>Character i of any code text as an alphabet index (0..31; -1 for a space, a dash or a character codes don't use): pack what a text field holds for <see cref="Join(int, int, int)"/>.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetCodeIndex({0}, {1})" )] public static int CodeChar( string code, int index ) => 0;
		/// <summary>The share link (sgpu.net.joinUrl + code): for a QR code or a "copy link" button.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetJoinLinkText()" )] public static string JoinLink => null;
		/// <summary>The join link as a QR code, drawn with the UI kit inside <c>Ui.Begin()</c> .. <c>Ui.End()</c> (a phone's camera joins with it). Nothing while there's no link.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetDrawQr({0})" )] public static void DrawQr( Rect rect ) { }
		/// <summary>The QR code's size in modules (0 = none) and whether module (x, y) is dark: draw it your own way.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetQrSize()" )] public static int QrSize => 0;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetQrDark({0}, {1})" )] public static bool QrDark( int x, int y ) => false;
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetLanCount()" )] public static int LanCount => 0;
		[Glsl( "{0}" )] public static LanGame Lan( int index ) => default;

		/// <summary>Host a room on this machine (any platform). maxPlayers 0 = sgpu.net.maxPlayers.</summary>
		[Glsl( "sgEmit(1120u, uint(max({0}, 0)), 0u, 0u, vec4(0.0))" )] public static void Host( int maxPlayers = 0 ) { }
		/// <summary>Join by room code text.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetJoinText({0})" )] public static void Join( string code ) { }
		/// <summary>Join by a code typed on a keypad: 5 bits per character (alphabet index), characters 0..5 in lo, 6..9 in hi.</summary>
		[Glsl( "sgEmit(1121u, uint({0}), uint({1}), uint({2}), vec4(0.0))" )] public static void Join( int lo, int hi, int length ) { }
		[Glsl( "sgEmit(1124u, uint({0}), 0u, 0u, vec4(0.0))" )] public static void JoinLan( int index ) { }
		[Glsl( "sgEmit(1125u, 0u, 0u, 0u, vec4(0.0))" )] public static void RefreshLan() { }
		/// <summary>Join an open room on the local network, or host one when there is none.</summary>
		[Glsl( "sgEmit(1123u, 0u, 0u, 0u, vec4(0.0))" )] public static void QuickMatch() { }
		[Glsl( "sgEmit(1122u, 0u, 0u, 0u, vec4(0.0))" )] public static void Leave() { }
		/// <summary>A worse line than there is, to try a game with, while it runs: what this machine sends to that player (slot below 0: to everybody; a guest only sends to the host) comes so many milliseconds later,
		/// up to jitter more by chance, and loss (0..1) of it never. For a whole ping of 100 more in both directions alike each side takes 50. All 0: as the line is. It stays until it is set anew, through a new session as well.</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetSimulate({0}, {1}, {2}, {3})" )] public static void SimulateLag( int slot, int milliseconds, int jitter = 0, float loss = 0f ) { }
		/// <summary>How the line does, counted since the session began (display data; 0 while nobody is connected).</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetMeasured(int({0}))" )] public static int Measured( NetMeasure what ) => 0;
		[Glsl( "sgEmit(1126u, uint({0}), 0u, 0u, vec4(0.0))" )] public static void SetRoomState( RoomState state ) { }
		/// <summary>This player's name (up to 12 characters from GPU code; the host app can set longer ones).</summary>
		[Include( "sgpu_net_ui.glsl" ), Glsl( "sgNetSetNameText({0})" )] public static void SetName( string name ) { }
	}
}
