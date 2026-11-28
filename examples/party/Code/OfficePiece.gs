using static Sandbox.Gpu.Glsl;

/// <summary>
/// What stands in one cell of the office's grid. A pillar is always there. A furnishing shows while its cell is Soft
/// and the cell's roll falls in From..To (a cell has several, the roll picks one), and is thrown apart when a blast
/// takes it. A slab of ceiling drops on its cell, landing at Office.Warned, and stays as rubble over whatever stood
/// there. When the storey breaks, everything goes with the floor.
/// </summary>
[Title( "Office piece" ), Category( "Party" ), Icon( "chair" ), Order( 25 )]
public sealed class OfficePiece : GpuComponent
{
	public const int Furnishing = 0, Pillar = 1, Slab = 2;
	public const float Blown = 0.5f, Drop = 0.8f, DropFrom = 11f;
	[Property] public int Cell { get; set; }
	[Property] public int Kind { get; set; }
	[Property] public float From { get; set; }
	[Property] public float To { get; set; } = 1f;
	/// <summary>For pictures: every furnishing is blown apart again and again, this many seconds apart.</summary>
	[Property] public float TestBlast { get; set; }
	/// <summary>For pictures: the ceiling comes down from the walls inward, a ring of cells every so many seconds.</summary>
	[Property] public float TestCeiling { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	void Hide()
	{
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var office = Scene.First<Office>();
		bool live = party.IsValid() && party.Started && office.IsValid();
		bool breaking = live && party.Floor == Party.Office && party.Phase == Party.Break;
		bool gone = live && (party.Floor > Party.Office || (party.Floor == Party.Office && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results)));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
		}
		if ( !live ) { if ( Kind != Pillar ) Hide(); return; }

		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		bool set = office.Set;
		var cell = office.Grid[Cell];
		int kind = set ? (int)cell.x : Kind == Pillar ? Office.Hard : Office.Empty;
		float changed = set ? cell.y : 0f, lands = set ? office.Warned[Cell] : 0f, roll = cell.w;
		uint h = Random.Hash( (uint)Cell, 131u + (uint)Kind );
		if ( TestBlast > 0f && kind == Office.Soft )
		{
			float at0 = TestBlast * (floor( now / TestBlast ) + 0.3f + 0.4f * Random.Float( h + 9u ));
			if ( now >= at0 ) { kind = Office.Empty; changed = at0; }
		}
		if ( TestCeiling > 0f )
		{
			int x = Cell % Office.N, z = Cell / Office.N;
			int ring = min( min( x, z ), min( Office.N - 1 - x, Office.N - 1 - z ) );
			lands = 1.5f + TestCeiling * (ring + Random.Float( h + 10u ));
		}
		bool landed = lands > 0f && now >= lands;

		bool shown = false;
		var at = Home; var turn = Rest; var size = Size;
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( Kind == Slab )
		{
			float left = lands - now;
			var axis = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0f, sin( spin ) ) ) );
			if ( landed || kind == Office.Fallen )
			{
				float since = landed ? now - lands : 9f;
				shown = true;
				size = Size * (1f + 0.07f * exp( -since * 9f ) * cos( since * 30f ));
				at.y -= 0.12f * exp( -since * 12f );
			}
			else if ( lands > 0f && left <= Drop )
			{
				float u = left / Drop;
				shown = true;
				at.y += DropFrom * u * (2f - u);
				turn = Rotation.FromAxis( axis, 55f * u ) * Rest;
			}
		}
		else if ( Kind == Pillar ) shown = !landed && kind != Office.Fallen;
		else if ( set && !landed && roll >= From && roll < To )
		{
			if ( kind == Office.Soft ) shown = true;
			else if ( kind == Office.Empty && changed > 0f && now - changed < Blown )
			{
				float u = (now - changed) / Blown;
				var away = new Vector2( cos( spin ), sin( spin ) );
				float nearest = 1e9f;
				for ( int i = 0; i < Office.Blasts; i++ )
				{
					var blast = office.Blast[i];
					var off = new Vector2( Home.x - blast.x, Home.z - blast.y );
					float far = length( off );
					if ( blast.z <= 0f || abs( changed - blast.z ) > 0.7f || far >= nearest || far < 0.1f ) continue;
					nearest = far; away = off / far;
				}
				var axis = normalize( Isl.DirToSbox( new Vector3( away.y, 0.25f, -away.x ) ) );
				shown = true;
				at += new Vector3( away.x * 1.6f * u, 2.6f * u - 2.2f * u * u, away.y * 1.6f * u );
				turn = Rotation.FromAxis( axis, u * (150f + 220f * Random.Float( h + 2u )) ) * Rest;
				size = Size * ((1f + 0.2f * smoothstep( 0f, 0.15f, u )) * (1f - smoothstep( 0.3f, 1f, u )));
			}
		}

		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float far0 = length( new Vector2( Home.x, Home.z ) );
		var out0 = far0 > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far0 : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( Home + out0 * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * Rest;
		WorldScale = Size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
