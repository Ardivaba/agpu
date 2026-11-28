using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the board's tiles (its mesh, from tools/scene-tictac.mjs, stands on the dark sheet where its cell is), put
/// where Tictac's ledgers have it. A cell that is not open has no tile: it is out of sight under the sheet. When the
/// cell opens (Tictac.OpenAt) the tile comes up through the sheet over Rises seconds, a little too far and back.
/// When a shape is put on it (Tictac.PutAt) it dips under the stamp and springs back. Before the round is set the
/// three by three in the middle stand. When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Tictac piece" ), Category( "Party" ), Icon( "grid_on" ), Order( 36 )]
public sealed class TictacPiece : GpuComponent
{
	public const float Rises = 0.35f, Sunk = 0.4f, Dips = 0.045f, Narrow = 0.82f;
	[Property] public int Cell { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	/// <summary>0 to 1 over t = 0..1, past 1 on the way and back.</summary>
	public static float Sprung( float t ) { float u = clamp( t, 0f, 1f ) - 1f; return 1f + u * u * (3.6f * u + 2.6f); }

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Tictac ) - 600f, Home.z ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var tictac = Scene.First<Tictac>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Tictac && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Tictac || (party.Floor == Party.Tictac && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
		}
		int cell = clamp( Cell, 0, Tictac.Cells - 1 );
		bool told = tictac.IsValid() && tictac.Set;
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)cell, 911u );
		bool middle = abs( cell % Tictac.N - Tictac.Middle ) <= 1 && abs( cell / Tictac.N - Tictac.Middle ) <= 1;
		float openAt = told ? tictac.OpenAt[cell] : middle ? -1f : 0f;
		bool shown = openAt != 0f && now >= openAt;
		float up = openAt < 0f ? 1f : (now - openAt) / Rises;
		float lift = (Sprung( up ) - 1f) * Sunk, wide = mix( Narrow, 1f, clamp( up * 1.6f, 0f, 1f ) );
		if ( told && tictac.Owner[cell] != 0 )
		{
			float since = now - tictac.PutAt[cell];
			if ( since >= 0f && since < 0.9f ) lift -= Dips * clamp( since / 0.04f, 0f, 1f ) * exp( -since * 8f ) * cos( since * 21f );
		}
		var at = Home + new Vector3( 0f, lift, 0f );
		var size = new Vector3( Size.x * wide, Size.y * wide, Size.z );

		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = Rest; WorldScale = size;
			return;
		}
		float far = length( new Vector2( Home.x, Home.z ) );
		var away = far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * Rest;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
