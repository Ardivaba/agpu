using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the lifts' models that moves (tools/scene-lift.mjs places them), put where Lift's ledgers have it. A lift
/// is Idle (not called), Coming (called, not yet open), Open, Closing (the last Lift.CloseSeconds it is open) or Shut
/// (it has shut this lap). A gate stands in the scene as it is when shut and is kept Sinks metres lower, in the
/// floor, while its lift is not shutting; it rises as Lift.Doors[Car].x closes, exactly (the gate is the clock),
/// jolts when it is up, and sinks back over Drops seconds when the lap is over. A lamp is the lit twin of a fitting,
/// in sight only in the states its Shows has a bit for: one shown while Coming blinks, faster as the lift nears, and
/// one shown while Shut only if somebody rides. A floor row is a plate of the lobby's floor that the round takes away:
/// once Lift.Edge has come in past its middle it trembles for a moment (each plate its own) and falls, and stays gone
/// until the round is set again; while a lap runs, the plates of the strip that goes next hang Sags lower, askew.
/// When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Lift piece" ), Category( "Party" ), Icon( "elevator" ), Order( 37 )]
public sealed class LiftPiece : GpuComponent
{
	public const int Gate = 0, Lamp = 1, Row = 2;
	public const int Idle = 0, Coming = 1, Open = 2, Closing = 3, Shut = 4;
	public const float Sinks = 0.9f, Drops = 0.3f, Jolts = 0.5f, Nears = 4f, Sags = 0.05f;
	[Property] public int Kind { get; set; }
	[Property] public int Car { get; set; }
	[Property] public int Shows { get; set; }   // a lamp: the states it is lit in, bit 1 << state
	/// <summary>For pictures: the floor is as if the lobby's edge had come in to here (100: as the round has it).</summary>
	[Property] public float TestEdge { get; set; } = 100f;
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public float Up;                    // how far the gate is raised, 0..1
	[Local] public float Fell;                  // a floor row: seconds since the edge passed it
	[Local] public float Sag;                   // a floor row: how far it hangs as part of the next strip, 0..1

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Lift ) - 600f, Home.z ) );
		WorldScale = Size * 0.004f;
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var lift = Scene.First<Lift>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Lift && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Lift || (party.Floor == Party.Lift && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !Started )
		{
			Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = gone && !breaking ? FloorPiece.GoneAfter + 1f : 0f;
		}
		int car = clamp( Car, 0, Lift.Cars - 1 );
		bool told = lift.IsValid() && lift.Set;
		var doors = told ? lift.Doors[car] : Vector4.Zero; var load = told ? lift.Load[car] : Vector4.Zero;
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		int state = doors.y < 0.5f ? Idle : load.y > 0.5f ? Shut : doors.x <= 0f ? Coming : doors.x < 1f && now >= doors.w - Lift.CloseSeconds ? Closing : Open;
		uint h = Random.Hash( (uint)ComponentIndex, 517u );
		var at = Home; var size = Size; var turn = Rest;
		bool shown = true, dropped = false;
		if ( Kind == Gate )
		{
			float raised = state == Shut ? 1f : state == Closing ? 1f - clamp( doors.x, 0f, 1f ) : 0f, since = now - doors.w;
			Up = raised > Up ? raised : max( raised, Up - dt / Drops );
			float jolt = state == Shut && since >= 0f && since < Jolts ? exp( -since * 9f ) * abs( cos( since * 26f ) ) : 0f;
			at = Home + new Vector3( 0f, -Sinks * (1f - Up) + 0.05f * jolt, 0f );
		}
		else if ( Kind == Row )
		{
			float edge = TestEdge < 50f ? TestEdge : told ? lift.Edge : 100f;
			dropped = Home.z > edge;
			Fell = dropped ? Fell + dt : 0f;
			bool next = told && lift.Stage == Lift.Lap && edge > Lift.EdgeLeast && Home.z > edge - Lift.Strip && !dropped;
			Sag = clamp( Sag + (next ? dt : -dt) / 0.4f, 0f, 1f );
			float lean = 6.2832f * Random.Float( h + 6u );
			at = Home + new Vector3( 0f, -Sags * Sag * (0.5f + Random.Float( h + 7u )), 0f );
			turn = Rotation.FromAxis( normalize( Isl.DirToSbox( new Vector3( cos( lean ), 0f, sin( lean ) ) ) ), 1.8f * Sag ) * Rest;
		}
		else
		{
			float near = max( Nears - max( doors.z - now, 0f ), 0f ), beat = fract( near * near * 0.9f );
			shown = ((Shows >> state) & 1) != 0 && (state != Shut || load.z > 0.5f) && (state != Coming || beat < 0.55f);
			size = Size * (state == Coming ? 1.12f - 0.12f * clamp( beat / 0.55f, 0f, 1f ) : 1f);
		}

		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		float hangs = 0.15f + 0.4f * Random.Float( h + 5u );
		if ( !gone && !dropped ) Loose = 0f;
		else if ( !gone ) { if ( Fell >= hangs ) Loose += dt; }
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( !shown || Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		float spin = 6.2832f * Random.Float( h + 1u );
		if ( Loose <= 0f )
		{
			float tremble = dropped ? sin( now * 70f + spin ) * 0.03f : breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = size;
			return;
		}
		float far = length( new Vector2( Home.x, Home.z ) );
		var away = dropped && !gone ? new Vector3( 0f, 0f, 0.5f ) : far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + away * (Loose * 0.9f) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (80f + 150f * Random.Float( h + 4u )) ) * turn;
		WorldScale = size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
