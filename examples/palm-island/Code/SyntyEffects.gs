using static Sandbox.Gpu.Glsl;

/// <summary>
/// The effects panel: F1 opens a list of every screen effect with a switch (the sea and its waterline and caustics,
/// the lamps and their shadows, the volumetric light, ambient occlusion, reflections) and the frame time. Every pass
/// reads its switch here (Scene.First&lt;SyntyEffects&gt;()) before doing anything, so a comparison is one key away;
/// a new effect gets a switch here the day it lands. The mouse clicks the switches (the player frees the cursor while the
/// panel is open and takes it back after), arrows or Tab move, Enter or Space flip a switch, F1 or Escape close; the
/// walker stands still while the panel is open. The switches are stored as "off" flags so that a fresh
/// instance (every field zero) has everything on.
/// </summary>
[Title( "Synty effects" ), Category( "Synty" ), Icon( "tune" ), Order( 60 )]
public sealed class SyntyEffects : GpuComponent
{
	[Local] public bool Open;
	[Local] public bool SeaOff;
	[Local] public bool WaterlineOff;
	[Local] public bool CausticsOff;
	[Local] public bool LampsOff;
	[Local] public bool LampShadowsOff;
	[Local] public bool VolumetricsOff;
	[Local] public bool AmbientOcclusionOff;
	[Local] public bool ReflectionsOff;
	[Local] public bool TrailsOff;
	[Local] public bool TracersOff;
	[Local] public bool ExplosionsOff;
	[Local] public bool ShockwaveOff;
	[Local] public bool GunSmokeOff;
	[Local] public bool ShakeOff;
	[Local] public bool VehicleFireOff;
	[Local] public bool BulletImpactsOff;
	[Local] public bool GunFlashOff;
	[Local] public bool HudOff;
	[Local] public bool MusicOff;
	[Local] public bool FishOff;
	[Local] public float FrameMs;

	protected override void OnUpdate()
	{
		if ( sgKeyPressed( 112 ) > 0.5f ) Open = !Open;   // F1 (virtual key 112; Keys names only the letters and a few more)
		FrameMs = mix( FrameMs, Time.Delta * 1000f, 0.08f );
		if ( !Open ) return;
		Ui.Begin();
		Ui.BeginModal();
		var card = Ui.Screen.Place( new Vector2( 1f, 0f ), new Vector2( 460, 1160 ), new Vector2( -40f, 10f ) );
		Ui.BeginPanel( card, UiStyle.Panel with { Padding = new Vector4( 30f, 24f, 30f, 24f ) }, 8 );
		Ui.Text( Ui.Next( 50 ), "Effects", UiStyle.Text with { FontSize = 38, FontWeight = 1 } );
		Ui.Text( Ui.Next( 32 ), $"{FrameMs:F1} ms a frame", UiStyle.Text with { FontSize = 22, FontColor = Ui.Hex( "#9fb0cc" ) } );
		Ui.Space( 6 );
		var islandNight = Scene.First<PalmNight>();
		if ( islandNight.IsValid() )
		{
			bool nightOn = Ui.Toggle( "Night (N)", islandNight.Night == 1 );
			if ( nightOn != (islandNight.Night == 1) ) islandNight.SetNight( nightOn ? 1 : 0 );
		}
		SeaOff = !Ui.Toggle( "Sea", !SeaOff );
		WaterlineOff = !Ui.Toggle( "Waterline", !WaterlineOff );
		CausticsOff = !Ui.Toggle( "Caustics", !CausticsOff );
		LampsOff = !Ui.Toggle( "Lamps", !LampsOff );
		LampShadowsOff = !Ui.Toggle( "Lamp shadows", !LampShadowsOff );
		VolumetricsOff = !Ui.Toggle( "Volumetric light", !VolumetricsOff );
		AmbientOcclusionOff = !Ui.Toggle( "Ambient occlusion", !AmbientOcclusionOff );
		ReflectionsOff = !Ui.Toggle( "Reflections", !ReflectionsOff );
		TrailsOff = !Ui.Toggle( "Trails", !TrailsOff );
		TracersOff = !Ui.Toggle( "Shell tracers", !TracersOff );
		ExplosionsOff = !Ui.Toggle( "Explosions", !ExplosionsOff );
		ShockwaveOff = !Ui.Toggle( "Shockwave", !ShockwaveOff );
		GunSmokeOff = !Ui.Toggle( "Gun smoke", !GunSmokeOff );
		ShakeOff = !Ui.Toggle( "Blast shake", !ShakeOff );
		VehicleFireOff = !Ui.Toggle( "Vehicle fire", !VehicleFireOff );
		BulletImpactsOff = !Ui.Toggle( "Bullet impacts", !BulletImpactsOff );
		GunFlashOff = !Ui.Toggle( "Gun flash and casings", !GunFlashOff );
		FishOff = !Ui.Toggle( "Aquarium fish", !FishOff );
		MusicOff = !Ui.Toggle( "Jukebox music", !MusicOff );
		HudOff = !Ui.Toggle( "HUD", !HudOff );
		Ui.Space( 6 );
		if ( Ui.Button( "Close (F1)" ) || Ui.Back ) Open = false;
		Ui.EndPanel();
		Ui.End();
	}
}
