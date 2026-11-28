/// <summary>
/// Video pipeline helper (tools/video, copied into a recording's project copy only): logs the camera every frame,
/// and the laser sheet's gap of every firing Cube room, as GPU → CPU log events. render.mjs projects world points with
/// them, so overlay marks stay on 3D things while the camera moves.
/// </summary>
[Title( "Video Camera Log" ), Order( 10000 )]
public sealed class VideoCam : GpuComponent
{
	protected override void OnUpdate()
	{
		uint f = (uint)Time.Frame;
		var cam = Camera.Main;
		var r = cam.WorldRotation;
		Log.Info( 0xCA01u, f, new Vector4( cam.WorldPosition, cam.FieldOfView ) );
		Log.Info( 0xCA02u, f, new Vector4( r.Forward, 0 ) );
		Log.Info( 0xCA03u, f, new Vector4( r.Up, 0 ) );
		foreach ( var p in Scene.All<Prisoner>() )
			Log.Info( 0xCA20u, f, new Vector4( p.Centre, 0 ) );
		foreach ( var c in Scene.All<Cube>() )
		{
			if ( c.Laser < 0 ) continue;
			Log.Info( 0xCA10u, f, new Vector4( c.WorldPosition, c.Laser ) );
			Log.Info( 0xCA11u, f, new Vector4( c.Side, 0 ) );
			Log.Info( 0xCA12u, f, new Vector4( c.Gap.x, c.Gap.y, 0, 0 ) );
		}
	}
}
