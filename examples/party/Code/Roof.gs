using static Sandbox.Gpu.Glsl;

/// <summary>
/// The roof: the lobby's rule and its hatch. Standing on the hatch (or waiting long enough) starts a countdown;
/// when it runs out the hatch drops and the roof goes with it. Every tick of the countdown sends a ring of light
/// out across the floor from the hatch.
/// </summary>
[Title( "Roof" ), Category( "Party" ), Icon( "roofing" ), Order( 20 )]
public sealed class Roof : GpuComponent
{
	public const float HatchHalf = Party.Half / 6f, RingFrom = HatchHalf + 0.12f;
	[Property] public float WaitSeconds { get; set; } = 12f;
	[Property] public float CountSeconds { get; set; } = 3f;
	[Local] public bool Counting;
	[Local] public float CountAt;
	[Local] public int Ticked;
	[Local] public bool Showing;
	[Local] public float Beat;
	[Local] public float Hot;

	/// <summary>Seconds of the countdown left (0 while it is not running).</summary>
	public float Remaining( float clock ) => Counting ? max( CountSeconds - (clock - CountAt), 0f ) : 0f;

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		var fx = Scene.First<SyntyEffects>();
		if ( !party.IsValid() || !party.Started ) return;
		float dt = min( Time.Delta, 0.05f );
		bool here = party.Floor == Party.Roof, lobby = here && party.Phase == Party.Lobby;
		Showing = lobby && Counting && !(fx.IsValid() && fx.PartyLightsOff);
		if ( !lobby ) { Counting = false; Ticked = 0; Beat = 0f; Hot = max( Hot - dt * 2f, 0f ); return; }
		if ( !Counting )
		{
			var at = party.At[0];
			bool stands = party.State[0] == Party.Alive && party.Bot[0] == 0 && max( abs( at.x ), abs( at.z ) ) < HatchHalf;
			if ( stands || party.Since >= WaitSeconds ) { Counting = true; CountAt = party.Clock; Ticked = 0; }
		}
		if ( !Counting ) { Hot = max( Hot - dt * 2f, 0f ); return; }
		float run = party.Clock - CountAt, each = CountSeconds / 3f;
		if ( Ticked < 3 && run >= Ticked * each )
		{
			Sfx.Flat( Sounds.RoofCountdown, 0.9f, 1f + 0.12f * Ticked );
			Ticked++;
		}
		Beat = clamp( (run - (Ticked - 1) * each) / each, 0f, 1f );
		Hot = 1f;
		if ( run >= CountSeconds && party.TestPhase < 0 )
		{
			Sfx.Flat( Sounds.HatchDrop, 1f, 1f );
			party.Finish();
			Counting = false;
		}
	}

	protected override bool ShouldDraw() => Showing;

	[Draw( After = Stage.Lighting )]
	Color Pulse( in ScreenPixel px )
	{
		if ( !Showing || px.Depth > 1e29f ) return px.Color;
		var p = Isl.FromSbox( Render.CameraPosition ) + Isl.DirFromSbox( px.ViewDir ).Normal * (px.Depth * Isl.Inch);
		float reach = max( abs( p.x ), abs( p.z ) ), ring = RingFrom + Beat * 4.5f;
		if ( abs( p.y - Party.Level( Party.Roof ) ) > 0.12f || reach < RingFrom || abs( reach - ring ) > 0.4f ) return px.Color;
		float lit = (1f - smoothstep( 0.04f, 0.3f, abs( reach - ring ) )) * (1f - Beat) * (1f - Beat) * Hot;
		var col = px.Color.Rgb + new Vector3( 1.6f, 0.5f, 0.12f ) * lit;
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
