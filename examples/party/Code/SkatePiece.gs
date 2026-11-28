using static Sandbox.Gpu.Glsl;

/// <summary>
/// A piece of the skatepark that stands on its floor: a length of quarter pipe with its coping and deck rail, half
/// the bank, the funbox, a ramp, the ledge, a rail. When the skatepark breaks, a wave runs out from the funbox and
/// throws every piece up and outward before the floor under it has gone; the heavy ones (Heavy: the concrete) leave
/// the ground late and low.
/// </summary>
[Title( "Skate piece" ), Category( "Party" ), Icon( "skateboarding" ), Order( 33 )]
public sealed class SkatePiece : GpuComponent
{
	public const float Wave = 0.9f, GoneAfter = 1.5f, Kick = 5.6f, Fling = 3.4f;
	/// <summary>A length of pipe or of the bank: thrown lower and turned slower.</summary>
	[Property] public bool Heavy { get; set; }
	/// <summary>For pictures: the piece is held this long after the wave threw it (0: off).</summary>
	[Property] public float TestThrown { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	/// <summary>When the wave reaches a spot on the floor, in seconds of the breaking.</summary>
	public static float Reaches( Vector2 at ) => Wave * clamp( length( at ) / 18f, 0f, 1f );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Skate && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Skate || (party.Floor == Party.Skate && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
		}
		float dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)ComponentIndex, 1013u );
		float starts = Reaches( new Vector2( Home.x, Home.z ) ) + Random.Float( h ) * 0.12f + (Heavy ? 0.15f : 0f);
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( TestThrown > 0f ) Loose = TestThrown;
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( party.Clock * 70f + Random.Float( h + 1u ) * 6f ) * 0.03f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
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
		float far = length( new Vector2( Home.x, Home.z ) ), spin = 6.2832f * Random.Float( h + 2u ), weight = Heavy ? 0.45f : 1f;
		float bearing = (far > 0.3f ? atan( Home.x, Home.z ) : spin) + (Random.Float( h + 3u ) - 0.5f) * 1.1f;
		var away = new Vector3( sin( bearing ), 0f, cos( bearing ) );
		float kick = Kick * weight * (0.7f + 0.6f * Random.Float( h + 4u )), fling = Fling * weight * (0.5f + Random.Float( h + 5u ));
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( Home + away * (fling * Loose) + new Vector3( 0f, kick * Loose - 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * weight * (70f + 120f * Random.Float( h + 6u )) ) * Rest;
		WorldScale = Size * (1f - smoothstep( 0.8f, GoneAfter, Loose ));
	}
}
