using static Sandbox.Gpu.Glsl;

/// <summary>
/// The dead, picked out of the dark. Each one's place on the screen is written to a small image, and the pixels that
/// show its body are brightened in their own colours, most along its outline; a struck one flashes.
/// </summary>
[Title( "Dread" ), Category( "Base Defense" ), Icon( "visibility" ), Order( 31 )]
public sealed class Dread : GpuComponent
{
	public const int Wide = 480, Tall = 270;
	[Property] public float Lift { get; set; } = 0.9f;
	[Property] public float Rim { get; set; } = 1.1f;
	[Property, Filter( "point" ), Wrap( "clamp" )] public Texture Seen { get; set; } = "image:horde-seen:480x270:rgba16f";
	[Local] public bool Off;
	[Local] public int Showing;
	[Local] public int Frame;
	[Local] public int Boss;
	[Local] public int BossFound;
	[Local] public Vector3 Eye;
	[Local] public Vector3 Ahead;
	[Local] public Vector3 Right;
	[Local] public Vector3 Up;
	[Local] public float Lens;

	protected override void OnUpdate()
	{
		var horde = Scene.First<Horde>();
		var fx = Scene.First<SyntyEffects>();
		Off = fx.IsValid() && fx.HordeGlowOff;
		Boss = BossFound - 1; BossFound = 0;
		Frame++;
		var rot = Camera.Main.WorldRotation;
		Eye = Isl.FromSbox( Camera.Main.WorldPosition );
		Ahead = Isl.DirFromSbox( rot.Forward ).Normal; Right = Isl.DirFromSbox( rot.Right ).Normal; Up = Isl.DirFromSbox( rot.Up ).Normal;
		Lens = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		Showing = horde.IsValid() ? horde.Used : 0;
	}

	[Kernel( Threads = Horde.Max, Local = 64, Stage = KernelStage.Frame, Count = nameof( Showing ) )]
	void Show( uint id )
	{
		var horde = Scene.First<Horde>();
		if ( !horde.IsValid() ) return;
		int who = (int)id, state = horde.State[who], kind = horde.Kind[who];
		if ( state == Horde.Free ) return;
		if ( kind == Horde.Boss && state != Horde.Dying ) BossFound = who + 1;
		var at = horde.At[who];
		float tall = Horde.Height( kind ), wide = Horde.Radius( kind ) * 1.7f;
		var off = new Vector3( at.x, at.y + tall * 0.5f, at.z ) - Eye;
		float deep = dot( off, Ahead );
		if ( deep < 0.5f ) return;
		float scale = Tall / (2f * deep * Lens);
		float x = (0.5f + 0.5f * dot( off, Right ) / (deep * Lens * (16f / 9f))) * Wide, y = (0.5f - 0.5f * dot( off, Up ) / (deep * Lens)) * Tall;
		int across = clamp( (int)(wide * scale) + 1, 1, 16 ), down = clamp( (int)(tall * 0.62f * scale) + 1, 2, 28 );
		for ( int v = -down; v <= down; v++ )
			for ( int u = -across; u <= across; u++ )
			{
				int px = (int)x + u, py = (int)y + v;
				if ( px < 0 || py < 0 || px >= Wide || py >= Tall ) continue;
				Seen.Store( new Vector2Int( px, py ), new Vector4( who + 1f, deep, (float)(Frame & 1023), 0f ) );
			}
	}

	[Draw( After = Stage.Lighting )]
	Color Moon( in ScreenPixel px )
	{
		if ( Off || Showing == 0 ) return px.Color;
		var seen = Seen.Load( new Vector2Int( (int)(px.Uv.x * Wide), (int)((1f - px.Uv.y) * Tall) ) );
		if ( seen.r < 0.5f || abs( seen.b - (float)(Frame & 1023) ) > 0.5f ) return px.Color;
		var horde = Scene.First<Horde>();
		int i = (int)(seen.r - 0.5f), state = horde.State[i], kind = horde.Kind[i];
		if ( state == Horde.Free ) return px.Color;
		var at = horde.At[i];
		float tall = Horde.Height( kind ), wide = Horde.Radius( kind ) * 1.7f;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var o = eye - new Vector3( at.x, at.y, at.z );
		float flat = rd.x * rd.x + rd.z * rd.z;
		if ( flat < 1e-6f ) return px.Color;
		float t = -(o.x * rd.x + o.z * rd.z) / flat;
		float away = length( new Vector2( o.x + rd.x * t, o.z + rd.z * t ) ), high = o.y + rd.y * t;
		if ( away > wide || high < 0.1f || high > tall + 0.25f || depth - t > 0.18f || depth - t < -(wide + 0.35f) ) return px.Color;
		bool boss = kind == Horde.Boss;
		float edge = smoothstep( 0.35f, 1f, away / wide ), crown = smoothstep( 0.45f, 1f, high / tall );
		float gone = state == Horde.Dying ? 1f - clamp( horde.Clock[i] / 0.45f, 0f, 1f ) : 1f;
		var own = px.Color.Rgb;
		var col = own * (1f + (Lift + Rim * edge + Lift * 0.5f * crown) * gone * (boss ? 1.4f : 1f)) + new Vector3( 0.012f, 0.013f, 0.016f ) * (edge * gone);
		if ( horde.Stun[i] > 0.02f ) col += own * (1.5f * gone) + new Vector3( 0.03f, 0.027f, 0.022f ) * gone;
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
