using static Sandbox.Gpu.Glsl;

/// <summary>
/// Traced glossy reflections (global-illumination plan, phase 3). One reflection ray per half-resolution pixel on every
/// lit surface smoother than MaxRoughness, its direction drawn from the surface's GGX lobe and rotated each frame. The
/// ray goes to whichever scene knows the answer: the hardware ray scene for meshes (props, the pier, the boat, wind-bent
/// trees), then the island's 2.5D scene for ground, crowns and rocks (TerrainRadiance), then the sky through the cloud
/// deck. Hits are shaded with the sun, the world probes and their emission, so reflections carry every bounce the probes
/// hold. Results accumulate over frames with velocity reprojection and a depth check, and a screen pass swaps them in
/// for the probes' broad reflection lobe that the materials used, weighted by the split-sum Fresnel of the G-buffer.
/// </summary>
[Title( "Screen Reflections" ), Category( "Island" ), Icon( "flare" ), Order( 108 ), RenderOrder( 96 )]
public sealed class ScreenReflections : GpuComponent
{
	const int HalfW = 1280, HalfH = 720;

	[Property] public bool Active { get; set; } = true;
	[Property, Range( 0f, 2f )] public float Strength { get; set; } = 1f;
	/// <summary>Surfaces rougher than this keep the probes' reflection.</summary>
	[Property, Range( 0.05f, 1f )] public float MaxRoughness { get; set; } = 0.5f;
	/// <summary>Hardware ray length (metres) before handing the ray to the island scene and the sky.</summary>
	[Property] public float RayDistance { get; set; } = 160f;
	[Property, Range( 0.02f, 1f )] public float TemporalBlend { get; set; } = 0.15f;

	/// <summary>Reflected radiance (rgb) and history length (a), ping-ponged across frames.</summary>
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ReflectionA { get; set; } = "image:sr-refl-a:1280x720";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture ReflectionB { get; set; } = "image:sr-refl-b:1280x720";

	[Local] public int HalfCount;
	[Local] public int HalfX;
	[Local] public int HalfY;
	[Local] public int Frame;
	[Local] public int Phase;

	protected override void OnUpdate()
	{
		HalfCount = 0;
		if ( !Active || !(Terrain.CameraOnTile() || ChartMesh.CameraNear()) ) return;
		HalfX = Math.Min( ((int)iResolution.x + 1) / 2, HalfW );
		HalfY = Math.Min( ((int)iResolution.y + 1) / 2, HalfH );
		HalfCount = HalfX * HalfY;
		Frame++;
		Phase = 1 - Phase;
	}

	/// <summary>A GGX-distributed microfacet normal around n (roughness r), from two uniform numbers.</summary>
	static Vector3 SampleGgx( Vector3 n, float rough, Vector2 u )
	{
		float a = MathF.Max( rough * rough, 0.001f );
		float cosTheta = MathF.Sqrt( (1f - u.y) / (1f + (a * a - 1f) * u.y) );
		float sinTheta = MathF.Sqrt( MathF.Max( 1f - cosTheta * cosTheta, 0f ) );
		float phi = u.x * 6.2831853f;
		var t = (MathF.Abs( n.y ) < 0.9f ? cross( n, new Vector3( 0f, 1f, 0f ) ) : cross( n, new Vector3( 1f, 0f, 0f ) )).Normal;
		var b = cross( n, t );
		return (t * (sinTheta * MathF.Cos( phi )) + b * (sinTheta * MathF.Sin( phi )) + n * cosTheta).Normal;
	}

	/// <summary>Light arriving along r at chart point p: meshes, then the island's ground and crowns, then the sky.</summary>
	Vector3 TraceReflection( Env e, Vector3 p, Vector3 n, Vector3 r )
	{
		if ( Scene.RayTracing )
		{
			SceneHit hit = Scene.Trace( ScreenRadiance.WorldPoint( p + n * 0.03f ), ScreenRadiance.WorldDirection( p, r ), RayDistance / Isl.Inch );
			if ( hit.Hit ) return ScreenRadiance.ShadeHit( e, hit, new Vector3( 0.3f, 0.26f, 0.22f ) );
		}
		var sky = Gi.ThroughClouds( e, p, r, Light.SkyEnvironmentAt( e, p, r ) );
		Vector3 scene;
		float transmittance;
		if ( Gi.Reflection( e, p + n * 0.03f, r, 240f, out scene, out transmittance ) ) return scene + sky * transmittance;
		return sky;
	}

	/// <summary>The images hold HalfX x HalfY texels in their lower-left corner: screen uv to their uv.</summary>
	Vector2 HalfUv( Vector2 uv ) => uv * new Vector2( HalfX, HalfY ) / new Vector2( HalfW, HalfH );

	[Kernel( Stage = KernelStage.AfterOpaque, Threads = HalfW * HalfH, Local = 64, Count = nameof( HalfCount ) )]
	void Trace( uint id )
	{
		var half = new Vector2Int( (int)(id % (uint)HalfX), (int)(id / (uint)HalfX) );
		var uv = (new Vector2( half.x, half.y ) * 2f + 1f) / Scene.Resolution;
		Color albedo = Scene.Albedo.Sample( uv );
		float rough = Scene.Roughness.Sample( uv );
		if ( albedo.a < 0.5f || rough > MaxRoughness || Scene.Color.Depth( uv ) > 1e29f )
		{
			if ( Phase == 0 ) ReflectionA.Store( half, Vector4.Zero ); else ReflectionB.Store( half, Vector4.Zero );
			return;
		}
		var e = ScreenRadiance.Calm();
		var world = Scene.Color.WorldPosition( uv );
		var p = ScreenRadiance.ChartPoint( world );
		var n = ScreenRadiance.ChartDirection( p, Scene.Normal.Sample( uv ) );
		var eye = ScreenRadiance.ChartPoint( Render.CameraPosition );
		var v = (eye - p).Normal;
		var u = Isl.Hash22( new Vector2( half.x, half.y ) + Frame * 0.618f );
		var h = SampleGgx( n, rough, u );
		var r = reflect( -v, h );
		if ( dot( r, n ) <= 0f ) r = reflect( -v, n );   // below the surface: fall back to the mirror direction
		var current = min( TraceReflection( e, p, n, r ), new Vector3( 40f ) );
		// Temporal accumulation (rougher surfaces average more frames), reprojected with velocity, depth-checked.
		float confidence = 0f;
		var result = current;
		if ( Scene.History.Valid )
		{
			var previousUv = Scene.Velocity.PreviousUv( uv );
			if ( previousUv.x > 0f && previousUv.y > 0f && previousUv.x < 1f && previousUv.y < 1f )
			{
				float expected = (world - Scene.History.PreviousCameraPosition).Length;
				float previous = Scene.PreviousDepth.Sample( previousUv );
				if ( MathF.Abs( previous - expected ) < expected * 0.03f + 4f )
				{
					Vector4 history = Phase == 0 ? ReflectionB.SampleLinear( HalfUv( previousUv ) ) : ReflectionA.SampleLinear( HalfUv( previousUv ) );
					// Mirrors keep little history (they move with the view); rough lobes keep the most.
					float frames = mix( 2f, 1f / TemporalBlend, smoothstep( 0.05f, 0.35f, rough ) );
					confidence = MathF.Min( history.w + 1f, frames );
					result = mix( new Vector3( history.x, history.y, history.z ), current, 1f / confidence );
				}
			}
		}
		var stored = new Vector4( result, MathF.Max( confidence, 1f ) );
		if ( Phase == 0 ) ReflectionA.Store( half, stored ); else ReflectionB.Store( half, stored );
	}

	/// <summary>Swap the traced reflection in for the probes' broad lobe the materials used.</summary>
	[Draw( After = Stage.Lighting )]
	Color Apply( in ScreenPixel px )
	{
		if ( !Active || !(Terrain.CameraOnTile() || ChartMesh.CameraNear()) || Strength <= 0f ) return px.Color;
		Color albedo = Scene.Albedo.Sample( px.Uv );
		float rough = Scene.Roughness.Sample( px.Uv );
		if ( albedo.a < 0.5f || px.Depth > 1e29f || rough > MaxRoughness ) return px.Color;
		Vector4 traced = Phase == 0 ? ReflectionA.SampleLinear( HalfUv( px.Uv ) ) : ReflectionB.SampleLinear( HalfUv( px.Uv ) );
		if ( traced.w <= 0f ) return px.Color;
		var p = ScreenRadiance.ChartPoint( px.WorldPosition );
		var n = ScreenRadiance.ChartDirection( p, Scene.Normal.Sample( px.Uv ) );
		var v = (ScreenRadiance.ChartPoint( Render.CameraPosition ) - p).Normal;
		float NoV = Math.Clamp( dot( n, v ), 1e-4f, 1f );
		float metal = Scene.Metalness.Sample( px.Uv );
		// Split-sum Fresnel: dielectrics at F0 = 0.04, metals tinted by their base colour.
		var specular = mix( new Vector3( Light.EnvBRDF( 0.04f, rough, NoV ) ), albedo.Rgb * Light.EnvBRDF( 1f, rough, NoV ), metal );
		var baseline = Gi.RoughReflection( ScreenRadiance.Calm(), p, reflect( -v, n ) );
		float weight = Strength * (1f - smoothstep( MaxRoughness * 0.6f, MaxRoughness, rough ));
		// It can take away at most the probes' reflection the material added, never its direct light (lamps, sun).
		var correction = specular * max( new Vector3( traced.x, traced.y, traced.z ) - baseline, -baseline ) * weight;
		var c = max( px.Color.Rgb + correction, Vector3.Zero );
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
