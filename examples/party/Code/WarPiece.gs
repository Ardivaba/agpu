using static Sandbox.Gpu.Glsl;

/// <summary>
/// A piece of the sand table's cover. It stands until the war room breaks: then the last salvo walks out from the
/// middle of the table and throws every piece up and outward, tumbling, before the floor under it has gone.
/// </summary>
[Title( "War piece" ), Category( "Party" ), Icon( "fort" ), Order( 28 )]
public sealed class WarPiece : GpuComponent
{
	public const float Salvo = 0.85f, GoneAfter = 1.5f, Kick = 6.2f, Fling = 3.4f;
	/// <summary>For pictures: the piece is held this long after the salvo threw it (0: off).</summary>
	[Property] public float TestThrown { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	/// <summary>When the last salvo reaches a spot on the table, in seconds of the breaking.</summary>
	public static float Reaches( Vector2 at ) => Salvo * clamp( length( at ) / 18f, 0f, 1f );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.War && party.Phase == Party.Break;
		bool gone = party.Floor > Party.War || (party.Floor == Party.War && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
		}
		float dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)ComponentIndex, 611u );
		float starts = Reaches( new Vector2( Home.x, Home.z ) ) + Random.Float( h ) * 0.12f;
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
		float far = length( new Vector2( Home.x, Home.z ) ), spin = 6.2832f * Random.Float( h + 2u );
		float bearing = (far > 0.3f ? atan( Home.x, Home.z ) : spin) + (Random.Float( h + 3u ) - 0.5f) * 1.3f;
		var away = new Vector3( sin( bearing ), 0f, cos( bearing ) );
		float kick = Kick * (0.7f + 0.6f * Random.Float( h + 4u )), fling = Fling * (0.5f + Random.Float( h + 5u ));
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( Home + away * (fling * Loose) + new Vector3( 0f, kick * Loose - 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * (160f + 260f * Random.Float( h + 6u )) ) * Rest;
		WorldScale = Size * (1f - smoothstep( 0.8f, GoneAfter, Loose ));
	}
}
