using Sandbox;
using Sandbox.Gpu;

[Title( "Black Hole" ), Category( "Space" ), Icon( "brightness_1" ), RenderOrder( 10 )]
public sealed class BlackHole : GpuComponent
{
	[Property, Range( 1, 10000 )] public float HorizonRadius { get; set; } = 500f;
	[Property, Range( 2, 30 )] public float LensRadius { get; set; } = 12f;
	[Property, Group( "Disk" ), Range( 1, 10 )] public float DiskInner { get; set; } = 2.6f;
	[Property, Group( "Disk" ), Range( 2, 30 )] public float DiskOuter { get; set; } = 9f;
	[Property, Group( "Disk" )] public Color DiskColor { get; set; } = new Color( 1f, 0.72f, 0.42f );
	[Property, Group( "Disk" ), Range( 0, 50 )] public float DiskBrightness { get; set; } = 6f;
	[Property, Group( "Disk" ), Range( 0, 2 )] public float DiskSpin { get; set; } = 0.35f;
	[Property, Group( "Disk" ), Wrap( "repeat" )] public Texture DiskNoise { get; set; } = "textures/noise_rgba.png";
	[Property, Group( "Quality" ), Range( 16, 256 )] public int Steps { get; set; } = 96;

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var rs = HorizonRadius * WorldScale.x;
		var lens = rs * LensRadius * 1;
		rs *= 1;

		var p = WorldTransform.PointToLocal( ray.Position );
		var d = WorldTransform.NormalToLocal( ray.Forward ).Normal;

		var enter = Intersect.Sphere( p, d, Vector3.Zero, lens );
		if ( !enter.Hit || enter.Near >= hitT ) return false;

		var entryT = MathF.Max( enter.Near, 0f );
		p += d * entryT;

		var h2 = Vector3.Cross( p, d ).LengthSquared;
		var step = lens * 1 * 2f / Steps;
		var glow = Vector3.Zero;
		var through = Vector3.One;

		for ( int i = 0; i < Steps; i++ )
		{
			if ( p.LengthSquared < rs * rs )
			{
				hitT = entryT;
				color = glow;
				return true;
			}

			var bend = -1.5f * rs * h2 * p / MathF.Pow( p.LengthSquared, 2.5f );
			var next = p + d * step;
			d = (d + bend * step).Normal;

			if ( MathF.Sign( p.z ) != MathF.Sign( next.z ) )
			{
				var crossing = Vector3.Lerp( p, next, p.z / (p.z - next.z) );
				var disk = DiskEmission( crossing, d, rs );
				glow += through * disk.Rgb;
				through *= 1f - disk.a;
			}

			p = next;
			if ( p.LengthSquared > lens * lens && Vector3.Dot( p, d ) > 0f ) break;
		}

		hitT = entryT;
		color = glow;
		Render.AttenuateBehind( through );
		Render.ContinueRay( WorldTransform.PointToWorld( p ), WorldTransform.NormalToWorld( d ), through );
		return true;
	}

	Color DiskEmission( Vector3 p, Vector3 rayDir, float rs )
	{
		var r = p.WithZ( 0f ).Length / rs;
		if ( r < DiskInner || r > DiskOuter ) return Color.Transparent;

		var angle = MathF.Atan2( p.y, p.x ) - Time.Now * DiskSpin / MathF.Pow( r, 1.5f );
		var swirl = DiskNoise.SampleLod( new Vector2( angle / MathF.Tau * 4f, r * 0.35f ), 0f ).r;

		var orbit = Vector3.Cross( Vector3.Up, p.WithZ( 0f ).Normal );
		var speed = MathF.Sqrt( 0.5f / r );
		var doppler = MathF.Pow( 1f / (1f - speed * Vector3.Dot( orbit, -rayDir )), 3f );

		var edge = MathX.SmoothStep( DiskInner, DiskInner + 0.6f, r ) * (1f - MathX.SmoothStep( DiskOuter * 0.7f, DiskOuter, r ));
		var alpha = edge * (0.55f + 0.45f * swirl);
		var heat = 40f / (r * r);

		return new Color( DiskColor.Rgb * heat * doppler * DiskBrightness * alpha, alpha );
	}
}
