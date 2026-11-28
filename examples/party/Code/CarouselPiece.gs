using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the carousel's models that moves (tools/scene-carousel.mjs places them), put where Carousel's ledgers have
/// it. A part of the deck (a wedge of its boards, the hub with its mast and crown) goes round the middle by
/// Carousel.Turn. The others are parts of arm Arm, built along the line the arm points: a bar's beam and a gate's
/// boom lie from the middle outward; a gate's wall is two lengths a metre long, stretched to reach from the post to
/// the gap and from the gap to the rim, and its doorway stands about the gap's middle. An arm that has not come is out
/// of sight; one that has come hangs Raised metres up and comes down through Carousel.ArmWarns, and is down at the
/// second it can touch anyone. When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Carousel piece" ), Category( "Party" ), Icon( "attractions" ), Order( 39 )]
public sealed class CarouselPiece : GpuComponent
{
	public const int Deck = 0, Beam = 1, Boom = 2, Inner = 3, Outer = 4, Door = 5;
	public const float Raised = 3.6f;
	[Property] public int Kind { get; set; }
	[Property] public int Arm { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public Vector4 Shown;    // where it is (metres) and how far it is turned (radians)
	[Local] public float Long;       // a wall: how long it is (metres)

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Carousel ) - 600f, Home.z ) );
		WorldScale = Size * 0.004f;
		Shown = Vector4.Zero; Long = 0f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var carousel = Scene.First<Carousel>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Carousel && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Carousel || (party.Floor == Party.Carousel && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
		}
		bool told = carousel.IsValid() && carousel.Set;
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		var at = Home; var size = Size;
		float turned = told ? carousel.Turn : 0f;
		Long = 1f;
		if ( Kind == Deck )
		{
			float c = cos( turned ), s = sin( turned );
			at = new Vector3( Home.x * c + Home.z * s, Home.y, Home.z * c - Home.x * s );
		}
		else
		{
			int i = clamp( Arm, 0, Carousel.Arms - 1 );
			if ( !told || carousel.Arm[i].z < 0.5f ) { Hide(); return; }
			turned = carousel.Arm[i].x;
			float gap = carousel.Gap[i].x, lift = Raised * clamp( (carousel.Arm[i].w - carousel.Elapsed) / Carousel.ArmWarns, 0f, 1f );
			float out0 = Kind == Inner ? Carousel.Hub : Kind == Outer ? gap + Carousel.GapHalf : Kind == Door ? gap : 0f;
			if ( Kind == Inner ) Long = max( gap - Carousel.GapHalf - Carousel.Hub, 0.02f );
			if ( Kind == Outer ) Long = max( Carousel.Radius - gap - Carousel.GapHalf, 0.02f );
			at = new Vector3( sin( turned ) * out0, Home.y + lift, cos( turned ) * out0 );
			size = new Vector3( Size.x * Long, Size.y, Size.z );
		}
		var facing = Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) ), degrees( turned ) ) * Rest;
		Shown = new Vector4( at.x, at.y, at.z, turned );

		uint h = Random.Hash( (uint)ComponentIndex, 613u );
		float spin = 6.2832f * Random.Float( h + 1u ), far = length( new Vector2( at.x, at.z ) );
		var outward = far > 0.3f ? new Vector3( at.x, 0f, at.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		float starts = Party.Loosens( new Vector2( at.x, at.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = facing; WorldScale = size;
			return;
		}
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + outward * (Loose * 0.7f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (60f + 120f * Random.Float( h + 4u )) ) * facing;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
