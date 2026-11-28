using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the seesaw's models, put where Seesaw's ledgers have it. The plate (its mesh, from tools/scene-seesaw.mjs,
/// is about the middle of its top) leans as Seesaw.Tilt has it. A crate (Index is its row in Seesaw.Crate; its foot
/// is its origin) is out of sight while Away, comes down from Seesaw.FallFrom while Falling, and Lying stands on the
/// plate, leaning with it; one that has just gone over the rim is seen dropping away. When the storey breaks
/// everything goes with the floor.
/// </summary>
[Title( "Seesaw piece" ), Category( "Party" ), Icon( "balance" ), Order( 33 )]
public sealed class SeesawPiece : GpuComponent
{
	public const int Plate = 0, Crate = 1;
	public const float DropsFor = 1.4f, Gravity = 18f;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Seesaw ) - 600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var seesaw = Scene.First<Seesaw>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started )
		{
			Started = true; Rest = WorldRotation; Size = WorldScale;
			Home = Kind == Plate ? Isl.FromSbox( WorldPosition ) : new Vector3( 0f, Party.Level( Party.Seesaw ), 0f );
		}
		bool breaking = party.Floor == Party.Seesaw && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Seesaw || (party.Floor == Party.Seesaw && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		bool told = seesaw.IsValid() && seesaw.Set;
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)Index, 733u + (uint)Kind );
		var lean = told ? new Vector2( seesaw.Tilt.x, seesaw.Tilt.y ) : Vector2.Zero;
		float steep = length( lean );
		var axis = steep > 1e-4f ? normalize( Isl.DirToSbox( new Vector3( lean.y, 0f, -lean.x ) / steep ) ) : normalize( Isl.DirToSbox( new Vector3( 1f, 0f, 0f ) ) );
		var leaning = Rotation.FromAxis( axis, degrees( atan( steep ) ) );
		var at = Home; var turn = leaning * Rest; var size = Size;
		bool shown = true;
		if ( Kind == Crate )
		{
			int i = clamp( Index, 0, Seesaw.Crates - 1 );
			var c = told ? seesaw.Crate[i] : Vector4.Zero; var go = told ? seesaw.CrateGo[i] : Vector4.Zero; var its = told ? seesaw.CrateIs[i] : Vector4.Zero;
			int state = (int)c.w;
			var p = new Vector2( c.x, c.y );
			float high = c.z - dot( lean, p ), since = now - its.y;
			if ( state == Seesaw.Away )
			{
				shown = told && its.y > 0f && since < DropsFor;
				p += new Vector2( go.x, go.y ) * since;
				high -= 0.5f * Gravity * since * since;
			}
			var yaw = Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) ), degrees( go.z ) + (state == Seesaw.Away ? since * 140f : 0f) );
			at = new Vector3( p.x, Home.y + high, p.y );
			turn = (state == Seesaw.Falling ? yaw : leaning * yaw) * Rest;
		}
		float starts = Party.Loosens( new Vector2( at.x, at.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( Loose <= 0f )
		{
			WorldPosition = Isl.ToSbox( at );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float spin = 6.2832f * Random.Float( h + 1u );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (Kind == Plate ? 25f : 80f + 150f * Random.Float( h + 4u )) ) * turn;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
