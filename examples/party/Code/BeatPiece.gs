using static Sandbox.Gpu.Glsl;

/// <summary>
/// A built thing of the nightclub that moves. A tile of the dance floor follows Beat.Tile: flush with the floor at
/// rest, trembling while it is warned, tipping and falling down its shaft as it drops (Depth metres under the floor
/// at a drop of 1), out of sight while it is gone, back up level as it rises and settling softly when it is there;
/// when the storey breaks, whatever is left of the floor goes with it. A dancer is a cut-out of the crowd, hopping on
/// the song's beat and changing its pose with it. The mirror ball turns.
/// </summary>
[Title( "Beat piece" ), Category( "Party" ), Icon( "grid_view" ), Order( 33 )]
public sealed class BeatPiece : GpuComponent
{
	public const int Tile = 0, Dancer = 1, Ball = 2;
	public const float Depth = 6.5f, Tumble = 16f, Settle = 0.7f;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	/// <summary>A dancer is two cut-outs, a pose each: which of the two this one is.</summary>
	[Property] public int Frame { get; set; }
	/// <summary>For pictures: without the rules, six tiles in ten are warned, drop, stay gone and rise again, each in its own time, a round of it every so many seconds.</summary>
	[Property] public float TestDrop { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public int Was;               // what the tile was a moment ago (Beat.Dark .. Rising)
	[Local] public float SettledAt;       // Clock it came back up to the floor

	/// <summary>How far under the floor a tile's top is when it has dropped this much (Beat.Tile[i].z, 0..1).</summary>
	public static float Sunk( float dropped ) => Depth * dropped;
	/// <summary>How many degrees a dropping tile has tipped by then.</summary>
	public static float Tipped( float dropped ) => Tumble * smoothstep( 0f, 0.25f, dropped );

	void Hide()
	{
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, -600f, 0f ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Beat && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Beat || (party.Floor == Party.Beat && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true;
			Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
			Was = Beat.Lit; SettledAt = -10f;
		}
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		uint h = Random.Hash( (uint)Index, 977u + (uint)Kind );
		var beat = Scene.First<Beat>();
		bool here = beat.IsValid() && beat.Set && party.Floor == Party.Beat;

		if ( Kind == Ball )
		{
			float turned = now * 14f;
			WorldRotation = Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ) ), turned - 360f * floor( turned / 360f ) ) * Rest;
			return;
		}
		if ( Kind == Dancer )
		{
			float beats = here && party.Phase == Party.Play ? beat.Count + beat.Part : now / Beat.BeatSeconds;
			float pace = Random.Float( h + 1u ) < 0.3f ? 0.5f : 1f, step = beats * pace + Random.Float( h ) * 0.16f, hop = abs( sin( 3.14159f * step ) );
			float sway = sin( 1.5708f * beats + 6.2832f * Random.Float( h + 3u ) ) * 0.045f, pose = floor( step + 0.5f * Random.Float( h + 4u ) );
			if ( (int)(pose - 2f * floor( pose * 0.5f )) != Frame ) { Hide(); return; }
			WorldPosition = Isl.ToSbox( Home + new Vector3( sway * 0.7f, (0.05f + 0.1f * Random.Float( h + 2u )) * hop, -sway * 0.7f ) );
			WorldScale = Size;
			return;
		}

		int state = Beat.Lit;
		float dropped = 0f, since = 100f, warn = 0f;
		if ( here )
		{
			var tile = beat.Tile[Index];
			state = (int)tile.x; since = now - tile.y; dropped = clamp( tile.z, 0f, 1f ); warn = beat.TileIs[Index].w;
		}
		if ( TestDrop > 0f )
		{
			float u = fract( now / TestDrop + Random.Float( h + 5u ) );
			state = Beat.Lit; dropped = 0f; since = 100f; warn = 0f;
			if ( Random.Float( h + 6u ) < 0.6f )
			{
				if ( u >= 0.92f ) since = (u - 0.92f) * TestDrop;
				else if ( u >= 0.8f ) { state = Beat.Rising; dropped = 1f - (u - 0.8f) / 0.12f; }
				else if ( u >= 0.62f ) { state = Beat.Gone; dropped = 1f; }
				else if ( u >= 0.5f ) { state = Beat.Dropping; dropped = (u - 0.5f) / 0.12f; }
				else if ( u >= 0.3f ) { state = Beat.Warned; since = (u - 0.3f) * TestDrop; warn = (u - 0.3f) / 0.2f; }
			}
		}
		if ( state != Was )
		{
			if ( Was == Beat.Rising && state != Beat.Dropping && state != Beat.Gone ) SettledAt = now;
			Was = state;
		}

		bool shown = state != Beat.Gone;
		var at = Home; var turn = Rest;
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( state == Beat.Warned )
		{
			float shake = (0.45f + 0.55f * clamp( warn, 0f, 1f )) * smoothstep( 0f, 0.12f, since );
			var rock = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0f, sin( spin ) ) ) );
			at.y += sin( now * 58f + spin ) * 0.014f * shake;
			turn = Rotation.FromAxis( rock, sin( now * 41f + spin * 2f ) * 0.7f * shake ) * Rest;
		}
		else if ( state == Beat.Dropping || state == Beat.Rising )
		{
			at.y -= Sunk( dropped );
			if ( state == Beat.Dropping )
			{
				float quarter = 1.5708f * floor( Random.Float( h + 2u ) * 4f );
				var hinge = normalize( Isl.DirToSbox( new Vector3( cos( quarter ), 0f, sin( quarter ) ) ) );
				turn = Rotation.FromAxis( hinge, Tipped( dropped ) ) * Rest;
			}
		}
		else if ( now - SettledAt < Settle )
		{
			float t = now - SettledAt;
			at.y += 0.05f * exp( -7f * t ) * sin( 20f * t );
		}

		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone ) Loose = 0f;
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = Size;
			return;
		}
		float far = length( new Vector2( Home.x, Home.z ) );
		var away = far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * turn;
		WorldScale = Size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
