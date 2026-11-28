using static Sandbox.Gpu.Glsl;

/// <summary>
/// A piece of the model city: a block of houses, a spire, a seat's tower or a crate of what that seat has brought
/// home. A tower wears its seat's colour while the seat plays and stands grey otherwise; a crate shows once the seat
/// has brought home what it needs. When the skyline breaks, a wave runs out from the middle of the table and throws
/// every piece up and outward before the floor under it has gone.
/// </summary>
[Title( "Sky piece" ), Category( "Party" ), Icon( "location_city" ), Order( 28 )]
public sealed class SkyPiece : GpuComponent
{
	public const int Block = 0, Tower = 1, Tally = 2;
	public const float Wave = 0.9f, GoneAfter = 1.5f, Kick = 5.6f, Fling = 3.2f;
	[Property] public int Kind { get; set; }
	[Property] public int Seat { get; set; }
	/// <summary>A crate shows once its seat has brought this much home.</summary>
	[Property] public float Needs { get; set; }
	/// <summary>For pictures: the piece is held this long after the wave threw it (0: off).</summary>
	[Property] public float TestThrown { get; set; }
	/// <summary>For pictures: every seat as if it had brought this much home.</summary>
	[Property] public float TestLoad { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector3 Paint;
	[Local] public float Worn;
	[Local] public float Shown;

	/// <summary>When the wave reaches a spot on the table, in seconds of the breaking.</summary>
	public static float Reaches( Vector2 at ) => Wave * clamp( length( at ) / 18f, 0f, 1f );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Sky && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Sky || (party.Floor == Party.Sky && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? GoneAfter + 1f : 0f;
			Shown = 0f;
		}
		float dt = min( Time.Delta, 0.05f );
		bool plays = Seat < party.Players;
		Paint = Party.Colour( Seat );
		Worn = Kind == Tower && plays ? 1f : 0f;
		float show = 1f;
		if ( Kind == Tally )
		{
			var sky = Scene.First<Sky>();
			float home = sky.IsValid() && sky.Set ? sky.Load[Seat].z : 0f;
			bool has = plays && max( home, TestLoad ) >= Needs;
			Shown = clamp( Shown + (has ? dt : -dt) * 5f, 0f, 1f );
			show = Shown * (1f + 0.35f * sin( Shown * 3.1416f ));
		}
		uint h = Random.Hash( (uint)ComponentIndex, 733u );
		float starts = Reaches( new Vector2( Home.x, Home.z ) ) + Random.Float( h ) * 0.12f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( TestThrown > 0f ) Loose = TestThrown;
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( party.Clock * 70f + Random.Float( h + 1u ) * 6f ) * 0.03f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = Rest; WorldScale = Size * max( show, 0.001f );
			return;
		}
		if ( Loose >= GoneAfter )
		{
			WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
			WorldScale = Size * 0.004f;
			return;
		}
		float far = length( new Vector2( Home.x, Home.z ) ), spin = 6.2832f * Random.Float( h + 2u );
		float bearing = (far > 0.3f ? atan( Home.x, Home.z ) : spin) + (Random.Float( h + 3u ) - 0.5f) * 1.1f;
		var away = new Vector3( sin( bearing ), 0f, cos( bearing ) );
		float kick = Kick * (0.7f + 0.6f * Random.Float( h + 4u )), fling = Fling * (0.5f + Random.Float( h + 5u ));
		var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( Home + away * (fling * Loose) + new Vector3( 0f, kick * Loose - 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( axis, Loose * (70f + 120f * Random.Float( h + 6u )) ) * Rest;
		WorldScale = Size * (max( show, 0.001f ) * (1f - smoothstep( 0.8f, GoneAfter, Loose )));
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Kind != Tower ) return Lighting.Standard( s );
		float light = dot( s.Albedo, new Vector3( 0.3f, 0.5f, 0.2f ) );
		var grey = new Vector3( light, light, light ) * 0.55f + 0.06f;
		var worn = Paint * (0.16f + light * 1.15f);
		return Lighting.Standard( s with { Albedo = mix( grey, worn, Worn ) } );
	}
}
