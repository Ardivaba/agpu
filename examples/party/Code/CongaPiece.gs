using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the conga's models that moves (tools/scene-conga.mjs places them). A mirror ball turns about its rod
/// while the storey is in play (Which: 1 turns the other way); when the floor breaks it drops with the beam it
/// hangs from. A balloon (Which is its number) sways on its string about its foot in a time of its own; when the
/// floor under it breaks it comes loose and drifts up and away, unless it Holds (it is tied to something off the
/// play square). Both are back when the match is back above the storey.
/// </summary>
[Title( "Conga piece" ), Category( "Party" ), Icon( "celebration" ), Order( 47 )]
public sealed class CongaPiece : GpuComponent
{
	public const int Ball = 0, Balloon = 1;
	/// <summary>The mirror ball turns Turns radians a second. A balloon leans up to Sways radians either way; loose, it rises Lifts metres a second, faster by Hastens a second, and is gone Gone metres up.</summary>
	public const float Turns = 0.5f, Sways = 0.075f, Lifts = 1.6f, Hastens = 0.9f, Gone = 90f;
	[Property] public int Kind { get; set; }
	[Property] public int Which { get; set; }
	[Property] public bool Holds { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;

	static Rotation About( Vector3 axis, float angle ) => Rotation.FromAxis( normalize( Isl.DirToSbox( axis ) ), degrees( angle ) );

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		if ( !Started ) { Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale; }
		bool here = party.Floor == Party.Conga || (party.Floor == Party.Conga - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall));
		bool gone = party.Floor > Party.Conga || (party.Floor == Party.Conga && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		if ( !here && !gone && Loose <= 0f ) return;
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		if ( !gone || Holds ) Loose = 0f;
		else if ( Loose > 0f || party.Phase != Party.Break || party.Since >= Party.Loosens( new Vector2( Home.x, Home.z ) ) ) Loose += dt;
		if ( Kind == Ball )
		{
			bool away = Loose >= FloorPiece.GoneAfter;
			WorldPosition = Isl.ToSbox( Home - new Vector3( 0f, away ? 600f : 0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
			WorldRotation = About( new Vector3( 0f, 1f, 0f ), now * (Which == 1 ? -Turns : Turns) ) * Rest;
			WorldScale = away ? Size * 0.004f : Size;
			return;
		}
		float own = Which * 1.7f, free = 1f + min( Loose, 1.5f );
		float lean = Sways * free * sin( now * 0.9f + own ), tip = Sways * free * sin( now * 0.63f + own * 2.3f + 1f );
		float risen = min( Lifts * Loose + 0.5f * Hastens * Loose * Loose, Gone );
		var drift = new Vector3( sin( own ), 0f, cos( own ) ) * (0.25f * risen);
		WorldPosition = Isl.ToSbox( Home + new Vector3( 0f, risen, 0f ) + drift );
		WorldRotation = About( new Vector3( 1f, 0f, 0f ), lean ) * About( new Vector3( 0f, 0f, 1f ), tip ) * Rest;
	}
}
