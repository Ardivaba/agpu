using Sandbox;
using Sandbox.Gpu;

/// <summary>
/// One mouth of a traversable wormhole (the Dneg metric of James, von Tunzelmann, Franklin and Thorne, 2015). Rays that
/// enter its sphere follow the throat's geodesics and come out of the Exit mouth, or back out of this one.
/// </summary>
[Title( "Wormhole Mouth" ), Category( "Space" ), Icon( "blur_circular" ), RenderOrder( 5 )]
public sealed class WormholeMouth : GpuComponent
{
	[Property] public WormholeMouth Exit { get; set; }
	[Property, Range( 10, 100000 )] public float ThroatRadius { get; set; } = 2400f;
	[Property, Range( 1.5f, 20 )] public float MouthRadius { get; set; } = 6f;
	[Property, Range( 16, 512 )] public int Steps { get; set; } = 300;
	[Property] public Color ThroatTint { get; set; } = new Color( 0.92f, 0.96f, 1f );

	const float HalfLength = 0.01f;
	const float EdgeX = 200f / MathF.PI;

	float Mass => (MouthRadius - 1f) / Shape( EdgeX );
	float Edge => HalfLength + 100f * Mass;

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		var size = ThroatRadius * WorldScale.x;
		var enter = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition, size * MouthRadius );
		if ( !enter.Hit || enter.Near >= hitT || hitT < enter.Far ) return false;

		var m = Mass;
		var edge = Edge;
		var entryT = MathF.Max( enter.Near, 0f );
		var x = WorldTransform.PointToLocal( ray.Position + ray.Forward * entryT ) / ThroatRadius;
		var d = WorldTransform.NormalToLocal( ray.Forward ).Normal;

		var e1 = x.Normal;
		var p = d.Dot( e1 );
		var across = d - e1 * p;
		var e2 = across.LengthSquared > 1e-12f ? across.Normal : e1.Perpendicular;
		var l = enter.Near > 0f ? edge : Inverse( MathF.Max( x.Length, 1f ), m );
		var b = Radius( l, m ) * across.Length;
		var phi = 0f;
		var deepest = l;
		var escaped = false;

		for ( int i = 0; i < Steps; i++ )
		{
			if ( MathF.Abs( l ) > edge && p * l > 0f )
			{
				escaped = true;
				break;
			}

			var h = 0.075f * MathF.Max( MathF.Abs( l ) - HalfLength, 0f ) + 0.3f * m;

			var b1 = Bend( l, b, m );
			var l2 = l + 0.5f * h * p;
			var p2 = p + 0.5f * h * b1;
			var b2 = Bend( l2, b, m );
			var l3 = l + 0.5f * h * p2;
			var p3 = p + 0.5f * h * b2;
			var b3 = Bend( l3, b, m );
			var l4 = l + h * p3;
			var p4 = p + h * b3;

			phi += h * (Turn( l, b, m ) + 2f * Turn( l2, b, m ) + 2f * Turn( l3, b, m ) + Turn( l4, b, m )) / 6f;
			l += h * (p + 2f * p2 + 2f * p3 + p4) / 6f;
			p += h * (b1 + 2f * b2 + 2f * b3 + Bend( l4, b, m )) / 6f;
			deepest = MathF.Min( deepest, MathF.Abs( l ) );
		}

		if ( !escaped )
		{
			hitT = enter.Far;
			color = Vector3.Zero;
			return true;
		}

		var r = Radius( l, m );
		var n = e1 * MathF.Cos( phi ) + e2 * MathF.Sin( phi );
		var along = e2 * MathF.Cos( phi ) - e1 * MathF.Sin( phi );
		var v = (n * p + along * (b / r)).Normal;
		var through = l < 0f && Exit.IsValid();

		var mouth = through ? Exit.WorldTransform : WorldTransform;
		var scale = through ? Exit.ThroatRadius : ThroatRadius;
		var dir = mouth.NormalToWorld( through ? Glue( v, n ) : v );
		var origin = mouth.PointToWorld( (through ? -n : n) * (r * scale) ) + dir * (0.01f * size);

		if ( !through && dir.Dot( ray.Forward ) > 0.99995f ) return false;

		hitT = enter.Far;
		color = Vector3.Zero;
		var tint = Vector3.Lerp( Vector3.One, ThroatTint.Rgb, 1f - MathX.SmoothStep( 0f, edge, deepest ) );

		if ( !Render.CanContinue )
		{
			color = Render.Background( dir ) * tint;
			return true;
		}

		Render.ContinueRay( origin, dir, tint );
		return true;
	}

	static Vector3 Glue( Vector3 v, Vector3 n ) => 2f * v.Dot( n ) * n - v;

	static float Shape( float x ) => x * MathF.Atan( x ) - 0.5f * MathF.Log( 1f + x * x );

	static float Stretch( float l, float m ) => MathF.Max( MathF.Abs( l ) - HalfLength, 0f ) * 2f / (MathF.PI * m);

	static float Radius( float l, float m ) => 1f + m * Shape( Stretch( l, m ) );

	static float Slope( float l, float m ) => (l < 0f ? -1f : 1f) * 2f / MathF.PI * MathF.Atan( Stretch( l, m ) );

	static float Turn( float l, float b, float m )
	{
		var r = Radius( l, m );
		return b / (r * r);
	}

	static float Bend( float l, float b, float m )
	{
		var r = Radius( l, m );
		return b * b * Slope( l, m ) / (r * r * r);
	}

	static float Inverse( float r, float m )
	{
		var l = HalfLength + (r - 1f) + m;
		for ( int i = 0; i < 12; i++ )
			l = MathF.Max( l - (Radius( l, m ) - r) / MathF.Max( Slope( l, m ), 0.05f ), HalfLength );
		return l;
	}
}
