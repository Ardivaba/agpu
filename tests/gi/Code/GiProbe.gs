/// <summary>GI phase 0 probe: ray scene hits (Frame kernel), G-buffer coverage and the centre pixel (AfterOpaque per-pixel kernel).</summary>
public sealed class GiProbe : GpuComponent
{
	[State] public bool RayOn, Occluded, HistoryValid;
	[State] public float HitBlock = -2, HitBent = -2, HitFloor = -2;
	[State] public uint HitBlockEntity, HitBentEntity;
	[State] public Vector3 HitBlockNormal;
	[State] public uint LitPixels, SkyPixels, Frames;
	[State] public Vector3 CenterNormal;
	[State] public float CenterRough, CenterVelocity, CenterDepth, CenterPrevDepth;
	[State] public Vector3 CenterAlbedo;
	[State] public Vector2 Resolution;
	[State] public float ReprojError = -1, CameraMove;
	/// <summary>Orbit the camera (reprojection check: a static scene seen from a moving camera).</summary>
	[Property] public bool Orbit { get; set; }

	protected override void OnUpdate()
	{
		LitPixels = 0;
		SkyPixels = 0;
		if ( !Orbit ) return;
		var target = new Vector3( 0, 0, 19.685f );
		float a = Time.Now * 0.8f;
		var eye = target + new Vector3( MathF.Cos( a ) * 275.6f, MathF.Sin( a ) * 275.6f, 100f );
		Camera.Set( eye, Rotation.LookAt( target - eye ), 50, 4, 4000 );
	}

	static float Dist( SceneHit h ) => h.Hit ? h.Distance : -1f;

	[Kernel( Threads = 1, Stage = KernelStage.Frame )]
	void TraceRays( uint id )
	{
		RayOn = Scene.RayTracing;
		var down = new Vector3( 0, 0, -1 );
		var a = Scene.Trace( new Vector3( 0, 0, 118.1102f ), down, 1000 );
		HitBlock = Dist( a ); HitBlockEntity = a.Entity; HitBlockNormal = a.Normal;
		var b = Scene.Trace( new Ray( new Vector3( 0, -118.1102f, 118.1102f ), down ), 1000 );
		HitBent = Dist( b ); HitBentEntity = b.Entity;
		HitFloor = Dist( Scene.Trace( new Vector3( 0, 118.1102f, 118.1102f ), down, 1000 ) );
		Occluded = Scene.Occluded( new Vector3( 0, 0, 118.1102f ), down, 1000 );
	}

	[Kernel( Stage = KernelStage.AfterOpaque, Local = 64 )]
	void Pixels( uint id )
	{
		var uv = Scene.PixelUv( id );
		if ( Scene.Albedo.Sample( uv ).a > 0.5f ) Atomic.Add( ref LitPixels, 1u ); else Atomic.Add( ref SkyPixels, 1u );
		var res = Scene.Resolution;
		uint centre = (uint)(res.y * 0.5f) * (uint)res.x + (uint)(res.x * 0.5f);
		if ( id != centre ) return;
		Resolution = res;
		CenterNormal = Scene.Normal.Sample( uv );
		CenterRough = Scene.Roughness.Sample( uv );
		var c = Scene.Albedo.Sample( uv );
		CenterAlbedo = new Vector3( c.r, c.g, c.b );
		CenterVelocity = Scene.Velocity.Sample( uv ).Length;
		CenterDepth = Scene.Color.Depth( uv );
		CenterPrevDepth = Scene.PreviousDepth.Sample( Scene.Velocity.PreviousUv( uv ) );
		HistoryValid = Scene.History.Valid;
		/* a static scene reprojects exactly: the point the previous render saw at the reprojected uv is this one */
		if ( Scene.History.Valid && Scene.Color.Depth( uv ) < 1e29f )
			ReprojError = (Scene.PreviousDepth.WorldPosition( Scene.Velocity.PreviousUv( uv ) ) - Scene.Color.WorldPosition( uv )).Length;
		CameraMove = (Scene.History.PreviousCameraPosition - Camera.Main.WorldPosition).Length;
		Frames = Frames + 1;
	}
}
