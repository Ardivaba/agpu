using static Sandbox.Gpu.Glsl;

/// <summary>
/// An imported prop (prepared by tools/stylized-props.mjs or tools/props.mjs): a rock, a tree or a plant. It plants itself on the
/// terrain on its first tick, sways in the island's wind (trees from the trunk, plants from the ground, leaves flutter),
/// and is shaded like the rest of the island: full-resolution albedo, normal, roughness and ambient occlusion from its
/// set's atlas (one tile per material; the material slot rides in the uv: u + 1000 x slot), leaves and fronds cut out
/// by their alpha and lit through from behind, the sun, the clouds' and the hills' shadows, the sky, the haze.
/// </summary>
[Title( "Prop" ), Category( "Island" ), Icon( "forest" )]
public sealed class Prop : GpuComponent
{
	[Property, Filter( "mipmap" ), Wrap( "repeat" )] public Texture Albedo { get; set; } = "";
	[Property, Filter( "mipmap" ), Wrap( "repeat" )] public Texture Normal { get; set; } = "";
	/// <summary>0 rock, 1 tree, 2 plant.</summary>
	[Property] public int Kind { get; set; }
	/// <summary>The textures are a 2 x 2 atlas (a set with several materials) rather than one image.</summary>
	[Property] public bool Atlas { get; set; }
	/// <summary>Bit mask of foliage material slots; -1 keeps the legacy alpha-based classification.</summary>
	[Property] public int LeafMaterials { get; set; } = -1;
	[Property, Range( 0f, 1f )] public float AlphaCutoff { get; set; } = 0.5f;
	/// <summary>Material-slot mask for dedicated luminous geometry, such as a flame. Zero leaves ordinary props unlit.</summary>
	[Property] public int EmissiveMaterials { get; set; }
	/// <summary>Linear emitted radiance times the material's albedo in the moonlit preset; independent of occlusion.</summary>
	[Property] public Color Emissive { get; set; } = new Color( 0f, 0f, 0f );
	/// <summary>Art-directed leaf colour in linear light; alpha controls how strongly it replaces the source hue.</summary>
	[Property] public Color LeafPalette { get; set; } = new Color( 0f, 0f, 0f, 0f );
	/// <summary>How far it sinks into the ground (rocks bed in).</summary>
	[Property] public float Sink { get; set; }
	/// <summary>Plant on terrain on the first tick. Disable for manually positioned structures such as a pier.</summary>
	[Property] public bool SnapToTerrain { get; set; } = true;
	/// <summary>Ground contact radius in world metres, after scaling. Use the rock footprint or a tree's root radius.</summary>
	[Property, Range( 0f, 50f )] public float FootprintRadius { get; set; }
	/// <summary>Its height (metres, after scaling), for the sway.</summary>
	[Property] public float Height { get; set; } = 1f;
	[Property] public float Sway { get; set; } = 1f;
	/// <summary>Optional solid trunk/rock radius in metres for the island's walking controller.</summary>
	[Property] public float CollisionRadius { get; set; }
	/// <summary>Drape thin ground details, such as a rope coil, over the baked terrain instead of intersecting its slope.</summary>
	[Property] public bool TerrainDrape { get; set; }
	[State] public bool Planted;
	// ---- placed site parts (PlacedSites) ------------------------------------------------------------------------------
	/// <summary>-1: one placed entity. >= 0: this entity draws every placed site part of mesh ComposeMesh (BiomeKits) as
	/// copies of its copied virtual-geometry mesh ("virtualCopies" = Copies): the instances are PlacedSites' seated
	/// list, so this is the island's set-piece path with many placements, the same shading, GI, shadows and wetness.</summary>
	[Property] public int ComposeMesh { get; set; } = -1;
	[Property] public int Copies { get; set; } = 1024;
	[Property] public int VerticesPerCopy { get; set; } = 1;
	[Property] public int TriplanarMaterials { get; set; }
	/// <summary>The mesh's largest dimension (m, before scaling): an instance draws while that covers a pixel.</summary>
	[Property] public float Extent { get; set; }
	/// <summary>Pixels of geometric error before a copy's clusters refine.</summary>
	[Property] public float LodBias { get; set; } = 1f;
	/// <summary>The most copies a placed mesh draws at once (only the live ones cost anything: GameObject.VirtualCopies).</summary>
	public const int MaxCopies = 1024;
	[Local] public int Live;
	[Local] public int CopyCount;
	[Local] public int InstanceCount;
	[Local] public int Overflow;
	[Local] int PublishThreads;
	[Local] int RunStart;
	[Local] Vector3 CameraWorld;
	[Local] Vector3 CameraRelative;
	[Local] Vector3 CameraForward;
	[Local] Vector3 CameraRight;
	[Local] Vector3 CameraUp;
	[Local] float TanX;
	[Local] float TanY;
	[Local] float PixelAngle;
	[Buffer( MaxCopies )] public Vector4[] WorldRoots;
	[Buffer( MaxCopies )] public Vector4[] WorldRight;
	[Buffer( MaxCopies )] public Vector4[] WorldUp;
	[Buffer( MaxCopies )] public Vector4[] WorldForward;

	protected override void OnUpdate()
	{
		if ( ComposeMesh < 0 ) { GameObject.Visible = OnObservedBody(); return; }
		GameObject.CurvedBounds = true;
		var sites = Scene.First<PlacedSites>();
		CopyCount = 0; InstanceCount = 0; Live = 0; Overflow = 0; PublishThreads = 1;
		if ( !sites.IsValid() || !sites.Ready || VerticesPerCopy <= 0 ) { GameObject.Visible = false; GameObject.VirtualCopies = 0; return; }
		CopyCount = min( Copies, MaxCopies );
		var run = sites.MeshRun( ComposeMesh );
		RunStart = run.x; InstanceCount = run.y;
		GameObject.Visible = true;
		var frame = PlanetSpace.Frame();
		CameraWorld = Isl.FromSbox( Camera.Main.WorldPosition );
		// Body-relative throughout: the body's solar-system position is never added to a part (it cost centimetres of
		// precision that changed every tick and shook every part).
		CameraRelative = PlanetSpace.WorldToBodyRelativeIn( frame, CameraWorld );
		CameraForward = Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ).Normal;
		CameraRight = Isl.DirFromSbox( Camera.Main.WorldRotation.Right ).Normal;
		CameraUp = Isl.DirFromSbox( Camera.Main.WorldRotation.Up ).Normal;
		float fov = Camera.Main.FieldOfView;
		float rows = iResolution.y > 1f ? iResolution.y : 1080f, columns = iResolution.x > 1f ? iResolution.x : 1920f;
		TanY = tan( radians( fov > 1f ? fov : 60f ) * 0.5f );
		TanX = TanY * columns / rows;
		PixelAngle = 2f * TanY / rows;
		// The entity stands at the camera's ground point: its mesh bounds then always cover the copies.
		WorldPosition = Isl.ToSbox( PlanetSpace.BodyRelativeToWorldIn( frame, CameraRelative.Normal * sites.SitesRadius ) );
	}

	/// <summary>An authored entity draws while the camera is on the body its scene chart belongs to (from orbit the body's
	/// own far view draws the land).</summary>
	bool OnObservedBody() => PlanetSpace.OnSceneBody() && !PlanetSky.UseOrbitalBody();

	/// <summary>SelectCopies' threads: each strides over its mesh's run of parts. The dispatch is sized by the kernel's
	/// Threads for every Prop entity whenever any has parts (the engine's one dispatch per kernel), so a thread per
	/// possible part (PlacedSites.MaxInstances) launched 19 million threads a frame over the 294 entities for a few
	/// thousand parts of work; a run longer than this loops.</summary>
	public const int SelectThreads = 2048;

	/// <summary>Every instance of this mesh that covers a pixel in view gets a copy (dithered out from 2 to 1 px, like
	/// FieldInstances): the list is persistent, so nothing is chosen by distance.</summary>
	[Kernel( Threads = SelectThreads, Local = 64, Stage = KernelStage.Frame, Count = nameof( InstanceCount ) )]
	void SelectCopies( uint id )
	{
		for ( int part = (int)id; part < InstanceCount; part += SelectThreads ) SelectCopy( part );
	}

	/// <summary>One part of the run: its copy, when it covers a pixel in view.</summary>
	void SelectCopy( int part )
	{
		var sites = Scene.First<PlacedSites>();
		int e = RunStart + part;
		var root = sites.EntryRoot[e];
		var relative = new Vector3( root.x, root.y, root.z );
		var frame = PlanetSpace.Frame();
		var world = PlanetSpace.BodyRelativeToWorldIn( frame, relative );
		float size = max( Extent > 0f ? Extent : Height, 0.1f ) * root.w;
		float distance = (relative - CameraRelative).Length;
		float pixels = size / max( distance * PixelAngle, 1e-6f );
		if ( pixels < VegetationField.MinPixels ) return;
		// Its bounding sphere against the view's four side planes (the ones near the camera stay: their shadows reach in).
		if ( distance > size * 2f + 40f )
		{
			var d = world - CameraWorld;
			float z = dot( d, CameraForward ), slack = size + 2f;
			if ( z < -slack ) return;
			if ( abs( dot( d, CameraRight ) ) > z * TanX + slack * sqrt( 1f + TanX * TanX ) ) return;
			if ( abs( dot( d, CameraUp ) ) > z * TanY + slack * sqrt( 1f + TanY * TanY ) ) return;
		}
		int copy = Atomic.Add( ref Live, 1 );
		if ( copy >= CopyCount ) { Atomic.Add( ref Overflow, 1 ); return; }
		var up4 = sites.EntryUp[e];
		var f4 = sites.EntryForward[e];
		var up = new Vector3( up4.x, up4.y, up4.z );
		var forward = new Vector3( f4.x, f4.y, f4.z );
		var right = cross( up, forward );
		WorldRoots[copy] = new Vector4( world, root.w );
		WorldRight[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, right ), VegetationField.ScreenWeight( pixels ) );
		WorldUp[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, up ), 0f );
		WorldForward[copy] = new Vector4( PlanetSpace.BodyRelativeDirectionToWorldIn( frame, relative, forward ), 0f );
	}

	/// <summary>Publishes the live copies to the engine, which seeds and draws only those.</summary>
	[Kernel( Threads = 1, Local = 32, Stage = KernelStage.Frame, Count = nameof( PublishThreads ) )]
	void PublishCopies( uint id )
	{
		if ( id != 0u ) return;
		GameObject.VirtualCopies = min( Live, CopyCount );
	}
	int CopyOf( uint index ) => (int)(index / (uint)Math.Max( VerticesPerCopy, 1 ));
	bool CopyLive( int copy ) => copy < min( Live, min( Copies, MaxCopies ) );

	protected override void OnFixedUpdate()
	{
		GameObject.CurvedBounds = true;
		if ( Planted || ComposeMesh >= 0 ) return;
		Planted = true;
		if ( !SnapToTerrain ) return;
		var p = Isl.FromSbox( WorldPosition );
		var xz = new Vector2( p.x, p.z );
		// Placed props stand in the scene body's chart: seat on that body's ground (the authored land's own heights
		// where they stand on it, the geography anywhere else).
		var body = PlanetSpace.SceneBody();
		// Imported meshes have a ground/root pivot. A single centre sample leaves the downhill side of a large
		// rock in the air; seat its base at the lowest contact instead. Two rings also catch a hollow under its middle.
		// One ground expansion for every tap.
		float radius = MathF.Max( FootprintRadius, 0f );
		int taps = radius > 0f ? (Kind == 0 ? 33 : 17) : 1;
		float ground = 1e9f;
		for ( int i = 0; i < Loop.Rolled( 33 ); i++ )
		{
			if ( i >= taps ) break;
			var at = xz;
			if ( i > 0 )
			{
				float angle = ((i - 1) % 16) * (6.2831853f / 16f);
				at = xz + new Vector2( MathF.Cos( angle ), MathF.Sin( angle ) ) * (radius * (i <= 16 ? 1f : 0.5f));
			}
			float h = body.IsValid() ? PlanetGeography.HeightOn( body, body.ToCanonical( new Vector3( at.x, 0f, at.y ) ) ) : Isl.Height( at );
			ground = MathF.Min( ground, h );
		}
		p.y = ground - Sink;
		WorldPosition = Isl.ToSbox( p );
	}

	[Draw( TwoSided = true )]
	GeometryBounds GeometryEnvelope( in GeometryBounds bounds )
	{
		if ( ComposeMesh < 0 ) return PlanetVirtualBounds.Prop( this, bounds );
		// A composed copy's clusters, placed where its part stands: unused copies are excluded whole.
		var b = bounds;
		int copy = CopyOf( bounds.SourceMin );
		if ( !CopyLive( copy ) ) { b.Valid = true; b.Visible = false; return b; }
		var root = WorldRoots[copy];
		var r = WorldRight[copy]; var u = WorldUp[copy]; var f = WorldForward[copy];
		var local = Isl.FromSbox( bounds.Center ) - Isl.FromSbox( WorldPosition );
		var world = new Vector3( root.x, root.y, root.z )
			+ (new Vector3( r.x, r.y, r.z ) * local.x + new Vector3( u.x, u.y, u.z ) * local.y + new Vector3( f.x, f.y, f.z ) * local.z) * root.w;
		b.Center = Isl.ToSbox( world );
		b.Radius = bounds.Radius * root.w * 1.01f;
		b.Error = bounds.Error * root.w * 1.01f / max( LodBias, 0.25f );
		b.Valid = true;
		return b;
	}

	// Traced: wind-bent props are in the ray scene with the shape they are drawn with.
	[Draw( TwoSided = true, Trace = true )]
	VertexOutput Bend( in Vertex v )
	{
		var p = Isl.FromSbox( v.Position );
		if ( ComposeMesh >= 0 )
		{
			int copy = CopyOf( v.Index );
			if ( !CopyLive( copy ) ) return Render.Project( WorldPosition, v.Normal );   // collapsed: no area
			var root = WorldRoots[copy];
			var q0 = p - Isl.FromSbox( WorldPosition );
			var n0 = Isl.DirFromSbox( v.Normal );
			var r = WorldRight[copy]; var u = WorldUp[copy]; var f = WorldForward[copy];
			var world = new Vector3( root.x, root.y, root.z )
				+ (new Vector3( r.x, r.y, r.z ) * q0.x + new Vector3( u.x, u.y, u.z ) * q0.y + new Vector3( f.x, f.y, f.z ) * q0.z) * root.w;
			var normal = new Vector3( r.x, r.y, r.z ) * n0.x + new Vector3( u.x, u.y, u.z ) * n0.y + new Vector3( f.x, f.y, f.z ) * n0.z;
			var o = Render.Project( Isl.ToSbox( world ), Isl.DirToSbox( normal ) );
			// The fade weight rides in the uv's integer part (64 per step), as FieldInstances carries its screen weight.
			o.Uv = new Vector2( v.Uv.x, v.Uv.y + 64f * round( VegetationField.QuantizeWeight( r.w ) * VegetationField.WeightSteps ) );
			return o;
		}
		if ( TerrainDrape )
		{
			var terrain = Scene.First<Terrain>();
			if ( terrain.IsValid() )
			{
				var tt = terrain.At( new Vector2( p.x, p.z ) );
				p.y = tt.x + MathF.Max( p.y - Isl.FromSbox( WorldPosition ).y, 0f ) + 0.012f;
				return Render.Project( Isl.ToSbox( PlanetSpace.ToWorld( p ) ), Isl.DirToSbox( PlanetSpace.NormalToWorld( p, new Vector3( -tt.z, 1f, -tt.w ).Normal ) ) );
			}
		}
		if ( Kind == 0 || Sway <= 0f ) return Render.Project( Isl.ToSbox( PlanetSpace.ToWorld( p ) ), Isl.DirToSbox( PlanetSpace.NormalToWorld( p, Isl.DirFromSbox( v.Normal ) ) ) );
		var e = Weather.Read();
		var b = Isl.FromSbox( WorldPosition );
		float h = MathF.Max( p.y - b.y, 0f ) / MathF.Max( Height, 0.1f );
		float wave;
		var W = Light.Wind( e, new Vector2( b.x, b.z ), out wave );
		// the whole crown leans downwind with the gusts; leaves and fronds flutter on their own
		var lean = W * (Kind == 1 ? 1.4f : 0.8f) * h * h * Sway * MathF.Max( Height, 0.3f );
		float ph = dot( p, new Vector3( 3.1f, 1.7f, 2.3f ) );
		float flut = MathF.Sin( e.Now * (6f + 3f * fract( ph * 0.13f )) + ph ) * (0.004f + 0.0015f * e.WindStrength) * h * Sway;
		var q = p + new Vector3( lean.x, -0.25f * (lean.x * lean.x + lean.y * lean.y) / MathF.Max( Height, 0.3f ), lean.y ) + new Vector3( flut, flut * 0.6f, -flut );
		return Render.Project( Isl.ToSbox( PlanetSpace.ToWorld( q ) ), Isl.DirToSbox( PlanetSpace.NormalToWorld( q, Isl.DirFromSbox( v.Normal ) ) ) );
	}

	// Forward (not Deferred): props are mostly large triangles (boats, piers, site parts), where the capture of a deferred
	// draw costs more than the overdraw it saves (measured: 0.79 capture + 1.26 resolve against 1.76 ms forward).
	[Draw( TwoSided = true )]
	Color Shade( in Surface s )
	{
		var world = Isl.FromSbox( s.Position );
		var p = PlanetSpace.ToLocal( world );
		// This surface's own night (PlacedLight.WeatherAt): the lamps' and windows' glow comes on with its dusk, not the camera's.
		var e = PlacedLight.WeatherAt( Weather.Read(), p );
		var N = Isl.DirFromSbox( s.Normal ).Normal;
		var v = Isl.DirFromSbox( s.ViewDir ).Normal;
		// which material, and where in its tile
		float slot = MathF.Floor( (s.Uv.x + 500f) / 1000f );
		var uv = new Vector2( s.Uv.x - 1000f * slot, s.Uv.y );
		if ( ComposeMesh >= 0 )
		{
			// A composed copy fades by its weight against a world-space dither (the uv's integer part).
			float level = floor( (s.Uv.y + 32f) / 64f );
			uv.y -= level * 64f;
			var w0 = Isl.FromSbox( s.Position );
			float footprint = max( length( dFdx( w0 ) ), length( dFdy( w0 ) ) );
			if ( level < VegetationField.WeightSteps - 0.5f && VegetationField.DitherAt( w0, footprint ) >= level / VegetationField.WeightSteps ) Render.Discard();
		}
		var duvx = dFdx( uv );
		var duvy = dFdy( uv );
		// The albedo (its alpha is the cutout) first; the normal map only for the fragments that survive the cutout and
		// the depth passes (a frond's discarded fragments, in the prepass and the shadow map too, paid a second fetch).
		Vector4 A;
		bool triplanar = (TriplanarMaterials & (1 << (int)slot)) != 0;
		var sampleUv = uv;
		var sampleDx = duvx;
		var sampleDy = duvy;
		if ( triplanar )
		{
			// The packs' triplanar rock and ice: projected in body space, 4 m per repeat (stable under the floating origin).
			var w0 = Isl.FromSbox( s.Position );
			var q = PlanetSpace.WorldToBodyRelativeIn( PlanetSpace.Frame(), w0 ) * 0.25f;
			var n3 = abs( PlanetSpace.WorldDirectionToCanonical( w0, Isl.DirFromSbox( s.Normal ) ).Normal );
			var tw = n3 * n3 * n3; tw /= max( tw.x + tw.y + tw.z, 1e-4f );
			var org = Atlas ? new Vector2( (int)slot & 1, (int)slot >> 1 ) * 0.5f : Vector2.Zero;
			float tile = Atlas ? 0.5f : 1f, m = Atlas ? 1.5f / (Albedo.Size.x * 0.5f) : 0f;
			var ux = org + clamp( fract( new Vector2( q.y, q.z ) ), new Vector2( m ), new Vector2( 1f - m ) ) * tile;
			var uy = org + clamp( fract( new Vector2( q.x, q.z ) ), new Vector2( m ), new Vector2( 1f - m ) ) * tile;
			var uz = org + clamp( fract( new Vector2( q.x, q.y ) ), new Vector2( m ), new Vector2( 1f - m ) ) * tile;
			A = Albedo.SampleLod( ux, 0f ) * tw.x + Albedo.SampleLod( uy, 0f ) * tw.y + Albedo.SampleLod( uz, 0f ) * tw.z;
			A.w = 1f;
		}
		else
		{
			if ( Atlas )
			{
				var org = new Vector2( (int)slot & 1, (int)slot >> 1 ) * 0.5f;
				float px = Albedo.Size.x * 0.5f;
				float m = 1.5f / px;
				var f = clamp( fract( uv ), new Vector2( m ), new Vector2( 1f - m ) );
				sampleUv = org + f * 0.5f; sampleDx = duvx * 0.5f; sampleDy = duvy * 0.5f;
			}
			A = Albedo.SampleGrad( sampleUv, sampleDx, sampleDy );
		}
		float detail = PlacedLight.MaterialDetail( duvx, duvy, Atlas ? Albedo.Size.x * 0.5f : Albedo.Size.x );
		if ( A.w < PlacedLight.Cutoff( AlphaCutoff, detail ) ) Render.Discard();
		if ( Render.IsShadowPass || Render.IsDepthPass ) return new Color( 0f, 0f, 0f, 1f );
		Vector4 M = new Vector4( 0.5f, 0.5f, 0.9f, 1f );
		if ( !triplanar ) M = Normal.SampleGrad( sampleUv, sampleDx, sampleDy );
		// leaves are seen from both sides
		if ( dot( N, v ) < 0f ) N = -N;
		bool leafy = LeafMaterials >= 0 ? (LeafMaterials & (1 << (int)slot)) != 0 : Kind != 0 && A.w < 0.995f || Kind == 2;
		// A leaf keeps its texture normal on its own side (PlacedLight.MapNormal's facing clamp against N, not the view):
		// Lit turns it to the sky side, and both faces then light alike.
		var n = PlacedLight.FarNormal( N, PlacedLight.MapNormal( world, N, leafy ? N : v, duvx, duvy, M ), detail );
		var albedo = Isl.ToLinear( PlacedLight.FarAlbedo( A, detail ) );
		float rough = PlacedLight.FarRough( M, detail );
		if ( leafy ) albedo = mix( albedo, LeafPalette.Rgb * Math.Clamp( Isl.Luma( albedo ) / 0.2f, 0.45f, 1.5f ), LeafPalette.a );
		// sky light is shut out low down in a crown
		float crown = Kind == 1 && ComposeMesh < 0 ? mix( 0.6f, 1f, smoothstep( 0f, 1f, (p.y - Isl.FromSbox( WorldPosition ).y) / MathF.Max( Height, 0.1f ) ) ) : 1f;
		var col = PlacedLight.Lit( e, world, N, n, v, albedo, rough, PlacedLight.FarAo( M, detail ), leafy, crown );
		if ( (EmissiveMaterials & (1 << (int)slot)) != 0 ) col += Emissive.Rgb * albedo * e.Night;
		col = PlacedLight.Haze( e, col, world );
		return new Color( col.x, col.y, col.z, 1f );
	}
}
