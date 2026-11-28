using static Sandbox.Gpu.Glsl;

/// <summary>
/// The mixing desk (F2): every sound the game has by name, lit while it is heard, with how loud it was sent.
/// Sfx and Vol tell it of each sound as they send it.
/// </summary>
[Title( "Sound desk" ), Category( "Party" ), Icon( "graphic_eq" ), Order( 61 )]
public sealed class SoundDesk : GpuComponent
{
	public const int Columns = 3;
	public const int Rows = (Sounds.Count + Columns - 1) / Columns;
	public const float Silent = 0.004f, LoopHeld = 0.2f, Shortest = 0.45f;
	[Property] public bool TestOpen { get; set; }
	[Local] public bool Open;
	[Local, Size( Sounds.Count )] public float[] Since;
	[Local, Size( Sounds.Count )] public float[] Level;
	[Local, Size( Sounds.Count )] public int[] Looped;
	[Local] public float Now;
	[Local] public float Tall;
	[Local] public int Sounding;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	[Message] public void Heard( int sound, float volume, int looped )
	{
		if ( sound < 0 || sound >= Sounds.Count ) return;
		Since[sound] = Now; Level[sound] = volume; Looped[sound] = looped;
	}

	bool Playing( int k )
	{
		float ago = Now - Since[k];
		if ( Since[k] <= 0f || Level[k] < Silent ) return false;
		return Looped[k] != 0 ? ago < LoopHeld : ago < max( Sounds.Seconds[k], Shortest );
	}

	Element Row( int k )
	{
		bool on = Playing( k ), loop = on && Looped[k] != 0;
		return
			<row class="sd-row">
				<div class={loop ? "sd-lamp sd-lamp-loop" : on ? "sd-lamp sd-lamp-on" : "sd-lamp"} />
				<span class={on ? "sd-name" : "sd-name sd-dim"}>{Sounds.Names[k]}</span>
				<div class="sd-meter">
					{on && <div class={loop ? "sd-fill sd-fill-loop" : "sd-fill"} style={{ Width = 70f * clamp( Level[k], 0.06f, 1f ) }} />}
				</div>
			</row>;
	}

	Element Cell( int k ) => <div class="sd-cell">{k < Sounds.Count && <Row k={k} />}</div>;

	Element Column( int c ) =>
		<div class="sd-column">{for ( int r = 0; r < Rows; r++ ) <Cell k={c * Rows + r} />}</div>;

	Element Root() =>
		<div class="sd-hud">
			<div class="sd-root" style={{ Left = 34f, Top = Tall - 34f * Rows - 268f }}>
				<row class="sd-head">
					<span class="sd-title">SOUNDS</span>
					<span class="sd-count">{Sounding} OF {Sounds.Count}</span>
				</row>
				<div class="sd-rule" />
				<row class="sd-columns">{for ( int c = 0; c < Columns; c++ ) <Column c={c} />}</row>
			</div>
		</div>;

	protected override void OnUpdate()
	{
		Now += min( Time.Delta, 0.1f );
		if ( sgKeyPressed( 113 ) > 0.5f || (TestOpen && Now < 0.2f && !Open) ) Open = !Open;
		if ( !Open ) return;
		int sounding = 0;
		for ( int k = 0; k < Sounds.Count; k++ ) if ( Playing( k ) ) sounding++;
		Sounding = sounding;
		Ui.Begin();
		Tall = 1080f;
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
