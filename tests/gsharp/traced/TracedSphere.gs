/// <summary>A ray traced, textured sphere.</summary>
[Title( "Traced Sphere" ), Category( "Rendering" ), Icon( "circle" )]
public sealed class TracedSphere : GpuComponent
{
	[Property, Range( 1, 500 )] public float Radius { get; set; } = 30.0f;
	[Property, Range( 0, 360 )] public float Spin { get; set; } = 30;
	[Property, Wrap( "repeat" )] public Texture Pattern { get; set; } = "checker.png";
	[Property] public DataTexture Palette { get; set; } = "palette.bin";

	protected override void OnUpdate()
	{
		WorldRotation = Rotation.FromAxis( Vector3.Up, Spin * Time.FrameDelta ) * WorldRotation;
	}

	float WorldRadius => Radius * MathF.Max( WorldScale.x, MathF.Max( WorldScale.y, WorldScale.z ) );

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		float r = WorldRadius;
		var oc = ray.Position - WorldPosition;
		float b = Vector3.Dot( oc, ray.Forward );
		float h = b * b - (oc.Dot( oc ) - r * r);
		if ( h < 0 ) return false;
		float t = -b - MathF.Sqrt( h );
		if ( t <= 0 || t >= hitT ) return false;
		var n = (oc + ray.Forward * t).Normal;
		var local = WorldRotation.Inverse * n;
		var uv = new Vector2( MathF.Atan2( local.y, local.x ) / 6.2831853f + 0.5f, MathF.Acos( Math.Clamp( local.z, -1.0f, 1.0f ) ) / 3.1415927f );
		float lod = MathF.Log2( MathF.Max( Render.PixelAngle * t * 64.0f * 4.0f / (6.2831853f * r), 1e-6f ) );
		var albedo = Pattern.SampleLod( uv * new Vector2( 4, 2 ), MathF.Max( lod, 0 ) ).Rgb * Palette.Load( 0, 0 ).xyz;
		color = Lighting.Standard( new Surface( ray.Position + ray.Forward * t, n, albedo, 0.6f, Vector3.Zero ) ).Rgb;
		hitT = t;
		return true;
	}

	protected override Vector3 OnUpAt( Vector3 pos, out float weight )
	{
		float r = WorldRadius;
		var d = pos - WorldPosition;
		weight = 1 - MathX.SmoothStep( 2 * r, 6 * r, d.Length );
		return d;
	}
}
