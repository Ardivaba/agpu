using static Sandbox.Gpu.Glsl;

/// <summary>
/// The casino's seats, to the eye (PalmCasino has the seats). A seat the walker could take has the key that takes
/// it floating over it, in the room; a seat taken that has nothing of its own to show (not a machine's, not a
/// table's) has the key that leaves it at the foot of the view, red while there is no room to stand up into.
/// A key and no words: what it does is where it is.
/// </summary>
[Title( "Palm seat keys" ), Category( "Palm Island" ), Icon( "chair" ), Order( 27 )]
public sealed class PalmSeat : GpuComponent
{
	[Property] public Texture Kit { get; set; } = "textures/ui-kit.png";
	[Local] public float Shown;

	Element Key( string letter, Color tint, float see ) =>
		<div class="seat-key" style={{ Opacity = see }}>
			<img class="kit-under" src={Kit} uv={SyntyKit.At( SyntyKit.Box )} style={{ Left = 0f, Top = 0f, Width = 96f, Height = 96f, Tint = tint }} />
			<span class="seat-key-text">{letter}</span>
		</div>;

	protected override void OnUpdate()
	{
		var seats = Scene.First<PalmCasino>();
		var fx = Scene.First<SyntyEffects>();
		if ( !seats.IsValid() || (fx.IsValid() && fx.Open) ) return;
		bool offered = seats.ActiveStation == 0 && seats.Candidate != 0;
		Shown = clamp( Shown + (offered ? 1f : -1f) * Time.Delta * 7f, 0f, 1f );
		if ( offered )
		{
			foreach ( var seat in Scene.All<PalmCasinoStation>() )
			{
				if ( (int)seat.GameObject.Id != seats.Candidate ) continue;
				var there = Isl.ToSbox( seat.Eye() - new Vector3( 0f, 0.03f, 0f ) );
				Ui.BeginWorld( there, Rotation.LookAt( Camera.Main.WorldPosition - there ), new Vector2( 96f, 96f ), 0.11f / (96f * Isl.Inch), 11 );
				if ( Gsx.Begin() ) Gsx.Mount( <Key letter="E" tint={Ui.Hex( "#ffe9a8" )} see={Shown} /> );
				Ui.End();
			}
			return;
		}
		if ( seats.ActiveStation == 0 || (seats.Kind != 0 && seats.ExitBlocked == 0) ) return;
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( <div class="seat-foot"><Key letter="Q" tint={seats.ExitBlocked != 0 ? Ui.Hex( "#ff8a7a" ) : Ui.Hex( "#f2f6fa" )} see={0.9f} /></div> );
		Ui.End();
	}
}
