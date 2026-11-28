using static Sandbox.Gpu.Glsl;

/// <summary>
/// A plate of a storey's floor. When its storey breaks it trembles, cracks loose (the middle of the floor first),
/// tumbles down and away, and stays gone until the match is back above it.
/// </summary>
[Title( "Floor piece" ), Category( "Party" ), Icon( "broken_image" ), Order( 12 )]
public sealed class FloorPiece : GpuComponent
{
	public const float Gravity = 14f, GoneAfter = 1.15f;
	[Property] public int Storey { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Storey && party.Phase == Party.Break;
		bool gone = party.Floor > Storey || (party.Floor == Storey && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
		}
		float dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)ComponentIndex, 77u );
		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( party.Clock * 70f + Random.Float( h + 1u ) * 6f ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = Rest; WorldScale = Size;
			return;
		}
		if ( Loose >= GoneAfter )
		{
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
			WorldScale = Size * 0.004f;
			return;
		}
		float turn = 6.2832f * Random.Float( h + 2u ), far = length( new Vector2( Home.x, Home.z ) );
		var away = far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( turn ), 0f, cos( turn ) );
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( turn ), 0.3f, -sin( turn ) ) ) );
		WorldPosition = Isl.ToSbox( Home + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * (80f + 150f * Random.Float( h + 3u )) ) * Rest;
		WorldScale = Size * (1f - smoothstep( 0.45f, GoneAfter, Loose ));
	}
}
