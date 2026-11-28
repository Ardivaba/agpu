using static Sandbox.Gpu.Glsl;

/// <summary>
/// A mesh authored flat, laid onto the planet: every vertex's local (x, height, z) is a body-chart offset from Origin,
/// mapped onto the sphere by the chart projection (the non-planar projection), so a whole city bends with the world and
/// its towers stand along the local up. The mesh's own materials shade it (base colour and texture), lit like the
/// island's props: the same sun, sky, weather, lamps and blasts.
/// </summary>
[Title( "Chart mesh" ), Category( "Island" ), Icon( "location_city" ), Order( 60 )]
public sealed class ChartMesh : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>The body-chart point (x, height, z) where the mesh's local origin lands.</summary>
	[Property] public Vector3 Origin { get; set; }
	/// <summary>Degrees about the local up (the mesh's +z turns toward +x).</summary>
	[Property] public float Yaw { get; set; }
	[Property] public float Magnify { get; set; } = 1f;
	/// <summary>Scales the materials' roughness (their roughness maps and factors are the source).</summary>
	[Property, Range( 0.25f, 2f )] public float Roughness { get; set; } = 1f;
	/// <summary>Scales the materials' emission (signs, lit windows), which is full at night and a quarter by day.</summary>
	[Property, Range( 0f, 20f )] public float Emission { get; set; } = 4f;
	/// <summary>How far from this mesh's origin the near-field lighting (screen radiance, reflections) is worth running.</summary>
	[Property] public float NearReach { get; set; } = 900f;

	protected override bool ShouldDraw() => Active;

	/// <summary>The camera is within some active chart mesh's near reach: the screen-space lighting passes that the
	/// island's land tile gates (ScreenRadiance, ScreenReflections) run over a city too, wherever it stands.</summary>
	public static bool CameraNear()
	{
		if ( !PlanetSpace.OnSceneBody() ) return false;
		var camera = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		bool near = false;
		foreach ( var mesh in Scene.All<ChartMesh>() )
		{
			if ( !mesh.Active ) continue;
			var d = new Vector2( camera.x - mesh.Origin.x, camera.z - mesh.Origin.z );
			if ( d.Length < mesh.NearReach && camera.y - mesh.Origin.y < mesh.NearReach ) near = true;
		}
		return near;
	}

	Vector3 Chart( Vector3 local )
	{
		float c = cos( radians( Yaw ) ), s = sin( radians( Yaw ) );
		return new Vector3( Origin.x + (local.x * c + local.z * s) * Magnify, Origin.y + local.y * Magnify, Origin.z + (local.z * c - local.x * s) * Magnify );
	}
	Vector3 ChartDirection( Vector3 d )
	{
		float c = cos( radians( Yaw ) ), s = sin( radians( Yaw ) );
		return new Vector3( d.x * c + d.z * s, d.y, d.z * c - d.x * s );
	}

	/// <summary>Each cluster's bounds where the fold lands it: the chart projection stretches lengths by a few per
	/// mille within a cluster, so the radius and the error widen by that, never more.</summary>
	[Draw( TwoSided = true )]
	GeometryBounds Envelope( in GeometryBounds bounds )
	{
		var b = bounds;
		var local = Isl.FromSbox( bounds.Center ) - Isl.FromSbox( WorldPosition );
		b.Center = Isl.ToSbox( PlanetSpace.ToWorld( Chart( local ) ) );
		b.Radius = bounds.Radius * Magnify * 1.02f;
		b.Error = bounds.Error * Magnify * 1.02f;
		b.Valid = true;
		return b;
	}

	// Traced: the city is in the ray scene with the shape it is drawn with (mesh shadows, radiance, the walker's ground).
	[Draw( TwoSided = true, Trace = true )]
	VertexOutput Place( in Vertex v )
	{
		var local = Isl.FromSbox( v.Position ) - Isl.FromSbox( WorldPosition );
		var chart = Chart( local );
		var n = ChartDirection( Isl.DirFromSbox( v.Normal ) );
		return Render.Project( Isl.ToSbox( PlanetSpace.ToWorld( chart ) ), Isl.DirToSbox( PlanetSpace.NormalToWorld( chart, n ) ) );
	}

	/// <summary>Deferred: the city is dense with small triangles; its lighting runs once per visible pixel.</summary>
	[Draw( TwoSided = true, Deferred = true )]
	Color Shade( in Surface s )
	{
		if ( Render.IsShadowPass || Render.IsDepthPass ) return new Color( 0f, 0f, 0f, 1f );
		var world = Isl.FromSbox( s.Position );
		// This surface's own night: the lamps come on with its dusk, not the camera's.
		var e = PlacedLight.WeatherAt( Weather.Read(), PlanetSpace.ToLocal( world ) );
		var N = Isl.DirFromSbox( s.Normal ).Normal;
		var v = Isl.DirFromSbox( s.ViewDir ).Normal;
		if ( dot( N, v ) < 0f ) N = -N;
		// The material's own roughness (its map and factor, scaled); open sky over a city (no crown); its emission, full
		// at night; then the haze between the camera and the surface, as every placed surface gets it.
		float rough = Math.Clamp( s.Roughness * Roughness, 0.04f, 1f );
		// A sprayed mirror (MirrorSpray): no diffuse, a mirror's roughness; its reflection comes from ScreenReflections.
		var albedo = s.Albedo;
		float mirror = MirrorSpray.Coverage( s.Position );
		if ( mirror > 0f ) { albedo = mix( albedo, new Vector3( 0.02f, 0.02f, 0.02f ), mirror ); rough = mix( rough, 0.03f, mirror ); }
		var lit = PlacedLight.Lit( e, world, N, N, v, albedo, rough, 1f, false, 1f );
		lit += s.Emissive * Emission * mix( 0.25f, 1f, e.Night );
		lit = PlacedLight.Haze( e, lit, world );
		return new Color( lit.x, lit.y, lit.z, 1f );
	}
}
