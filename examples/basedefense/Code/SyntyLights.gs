using static Sandbox.Gpu.Glsl;

/// <summary>
/// A lamp of the Synty world: a point light with a range, or a spot with an axis and a cone, standing where its
/// GameObject stands. SyntyLights bins every lamp near the camera into a grid each frame and lights the whole
/// screen by cell, with a ray-traced shadow per lamp: hundreds of real lights at night for a few lamp evaluations a
/// pixel. A flame flickers.
/// </summary>
[Title( "Synty lamp" ), Category( "Synty" ), Icon( "light" ), Order( 61 )]
public sealed class SyntyLamp : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	[Property] public bool Sweep { get; set; }
	[Property] public float SweepPhase { get; set; }
	/// <summary>Radius of the luminous surface, in metres, for stable soft shadows.</summary>
	[Property] public float SourceRadius { get; set; } = .16f;
	[Property] public Color Tint { get; set; } = new Color( 1f, 0.85f, 0.6f );
	/// <summary>Radiance scale: 1 lights a facing white surface at the lamp fully (as the scene's own lights).</summary>
	[Property, Range( 0f, 80f )] public float Intensity { get; set; } = 6f;
	[Property, Range( 0.1f, 80f )] public float Range { get; set; } = 10f;
	/// <summary>A spot's axis (world metres, +Y up); zero for a point light.</summary>
	[Property] public Vector3 Direction { get; set; }
	/// <summary>The cosine of a spot's outer half-angle (0 = a point light); the inner cone is 0.7 of the outer.</summary>
	[Property, Range( 0f, 1f )] public float Cone { get; set; }
	/// <summary>A flame's flicker (0 steady, 1 wild).</summary>
	[Property, Range( 0f, 1f )] public float Flicker { get; set; }
	/// <summary>A ray-traced shadow from the ray scene per lit pixel.</summary>
	[Property] public bool Shadows { get; set; } = true;
}

/// <summary>
/// The night's lighting: every SyntyLamp binned by world cell round the island (a 512 m square of 8 m cells, 64
/// lamps a cell) each frame, then one screen pass after the scene's lighting adds the cell's lamps to every lit
/// pixel from the thin G-buffer (albedo, normal, roughness, position): a smooth-window falloff, a GGX highlight and
/// a ray query to the lamp for the shadow. The scene's own sun and ambient stay the engine's.
/// </summary>
[Title( "Synty lights" ), Category( "Synty" ), Icon( "grid_on" ), Order( 92 )]
public sealed class SyntyLights : GpuComponent
{
	public const int Cells = 64, Slots = 64, MaxLamps = 2048;
	public const float Cell = 8f;
	[Property] public bool Active { get; set; } = true;
	/// <summary>A pixel's shadow ray starts this far off its surface along the normal (metres).</summary>
	[Property, Range( 0.005f, 0.2f )] public float ShadowBias { get; set; } = 0.03f;
	/// <summary>The shadow ray stops this far short of the lamp (metres): a lamp inside its fixture (a neon tube, a bulb in a
	/// shade, a flame in a barrel) or flush with a wall is not shadowed by it.</summary>
	[Property, Range( 0f, 1f )] public float LampClearance { get; set; } = 0.3f;
	[Local] public bool GridReady;
	[Local] public Vector2 GridOrigin;   // the world (x, z) of the grid's corner
	[Local] public int ClearCount;
	[Local] public int BinCount;
	[Local] public int LampTotal;
	[Local] public int RegularLamps;
	[Local] public int FortLamps;
	[Buffer( Cells * Cells )] public int[] CellCount;
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellLamp;    // world x, y, z, range
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellTint;    // rgb, intensity
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellCone;    // spot axis xyz, cos outer (0: a point light)
	[Buffer( Cells * Cells * Slots )] public Vector4[] CellExtra;   // shadows, flicker, seed, source radius

	protected override void OnUpdate()
	{
		ClearCount = 0; BinCount = 0; GridReady = false;
		if ( !Active ) return;
		int lamps = 0;
		foreach ( var lamp in Scene.All<SyntyLamp>() ) if ( lamp.Active ) lamps++;
		RegularLamps = lamps;
		int flashes = 0;
		foreach ( var fort in Scene.All<Stronghold>() ) flashes += fort.FlashCount;
		FortLamps = flashes;
		lamps += flashes;
		var fx = Scene.First<SyntyEffects>();
		if ( Scene.First<Ordnance>().IsValid() && !(fx.IsValid() && fx.OrdnanceLightOff) ) lamps += Ordnance.Lamps;
		LampTotal = min( lamps, MaxLamps );
		if ( LampTotal == 0 ) return;
		var camera = Isl.FromSbox( Camera.Main.WorldPosition );
		var focus = new Vector2( camera.x, camera.z );
		GridOrigin = floor( focus / Cell - Cells * 0.5f ) * Cell;
		ClearCount = Cells * Cells;
		BinCount = LampTotal;
		GridReady = true;
	}

	[Kernel( Threads = Cells * Cells, Local = 64, Stage = KernelStage.Frame, Count = nameof( ClearCount ) )]
	void Clear( uint id )
	{
		CellCount[(int)id] = 0;
	}

	/// <summary>Each thread takes one lamp and drops it into every cell its range reaches.</summary>
	[Kernel( Threads = MaxLamps, Local = 64, Stage = KernelStage.Frame, Count = nameof( BinCount ) )]
	void Bin( uint id )
	{
		int index = 0;
		var at = Vector3.Zero; var tint = Vector3.Zero; var axis = Vector3.Zero;
		float intensity = 0f, range = 0f, cone = 0f, flicker = 0f, shadows = 0f, sourceRadius = .08f;
		bool found = false;
		if ( (int)id < RegularLamps )
		{
			foreach ( var lamp in Scene.All<SyntyLamp>() )
			{
				if ( !lamp.Active ) continue;
				if ( index == (int)id )
				{
					at = Isl.FromSbox( lamp.WorldPosition ); tint = lamp.Tint.Rgb; intensity = lamp.Intensity; range = lamp.Range;
					axis = lamp.Direction; cone = lamp.Cone; flicker = lamp.Flicker; shadows = lamp.Shadows ? 1f : 0f; found = true;
					sourceRadius = lamp.SourceRadius;
					if ( lamp.Sweep )
					{
						float angle = Time.Now * .25f + lamp.SweepPhase;
						axis = new Vector3( cos( angle ), -.015f, sin( angle ) ).Normal;
						at += axis * 2.85f;
					}
					break;
				}
				index++;
			}
		}
		else
		{
			int want = (int)id - RegularLamps;
			if ( want < FortLamps )
			{
				foreach ( var fort in Scene.All<Stronghold>() )
				{
					if ( want >= fort.FlashCount ) continue;
					var fa = fort.FlashAt[want]; var ft = fort.FlashTint[want];
					at = new Vector3( fa.x, fa.y, fa.z ); range = fa.w; tint = new Vector3( ft.x, ft.y, ft.z ); intensity = ft.w; shadows = 1f; sourceRadius = 0.2f; found = true;
				}
			}
			else
			{
				var ordnance = Scene.First<Ordnance>();
				int slot = want - FortLamps;
				if ( ordnance.IsValid() && slot < Ordnance.Lamps )
				{
					var la = ordnance.LampAt[slot]; var lt = ordnance.LampTint[slot];
					float source = ordnance.LampSource[slot];
					at = new Vector3( la.x, la.y, la.z ); range = la.w; tint = new Vector3( lt.x, lt.y, lt.z ); intensity = lt.w; shadows = source > 0f ? 1f : 0f; sourceRadius = max( source, 0.05f ); found = true;
				}
			}
		}
		if ( !found || intensity <= 0f || at.y + range < -0.5f ) return;
		var lo = floor( (new Vector2( at.x, at.z ) - range - GridOrigin) / Cell );
		var hi = floor( (new Vector2( at.x, at.z ) + range - GridOrigin) / Cell );
		if ( hi.x < 0f || hi.y < 0f || lo.x >= Cells || lo.y >= Cells ) return;
		int x0 = Math.Clamp( (int)lo.x, 0, Cells - 1 ), x1 = Math.Clamp( (int)hi.x, 0, Cells - 1 );
		int z0 = Math.Clamp( (int)lo.y, 0, Cells - 1 ), z1 = Math.Clamp( (int)hi.y, 0, Cells - 1 );
		var direction = axis.Length > 1e-4f ? axis.Normal : Vector3.Zero;
		for ( int z = z0; z <= z1; z++ )
		{
			for ( int x = x0; x <= x1; x++ )
			{
				int cell = z * Cells + x;
				int slot = Atomic.Add( ref CellCount[cell], 1 );
				if ( slot >= Slots ) continue;
				int k = cell * Slots + slot;
				CellLamp[k] = new Vector4( at, range );
				CellTint[k] = new Vector4( tint, intensity );
				CellCone[k] = new Vector4( direction, cone );
				CellExtra[k] = new Vector4( shadows, flicker, (float)id * 7.31f, sourceRadius );
			}
		}
	}

	static float D_GGX( float NoH, float a ) { float a2 = a * a; float d = NoH * NoH * (a2 - 1f) + 1f; return a2 / (3.14159f * d * d); }
	static float V_SmithGGX( float NoV, float NoL, float a )
	{
		float a2 = a * a;
		float gv = NoL * MathF.Sqrt( NoV * NoV * (1f - a2) + a2 );
		float gl = NoV * MathF.Sqrt( NoL * NoL * (1f - a2) + a2 );
		return 0.5f / MathF.Max( gv + gl, 1e-4f );
	}
	static float F_Schlick( float f0, float VoH ) => f0 + (1f - f0) * MathF.Pow( 1f - VoH, 5f );

	/// <summary>The lamps' light on every lit pixel, after the scene's own lighting (sun, ambient).</summary>
	[Draw( After = Stage.Lighting )]
	Color Lamps( in ScreenPixel px )
	{
		if ( !Active || !GridReady ) return px.Color;
		var fx = Scene.First<SyntyEffects>();   // the effects panel's switches (F1): the lamps, their shadows
		if ( fx.IsValid() && fx.LampsOff ) return px.Color;
		bool shadowsOn = !fx.IsValid() || !fx.LampShadowsOff;
		var albedo = Scene.Albedo.Sample( px.Uv );
		if ( albedo.a < 0.5f || Scene.Color.Depth( px.Uv ) > 1e29f ) return px.Color;   // the sky, unlit surfaces
		var p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
		var c = floor( (new Vector2( p.x, p.z ) - GridOrigin) / Cell );
		if ( c.x < 0f || c.y < 0f || c.x >= Cells || c.y >= Cells ) return px.Color;
		int cell = (int)c.y * Cells + (int)c.x;
		int count = min( CellCount[cell], Slots );
		if ( count == 0 ) return px.Color;
		var n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
		if ( n.Length < 0.5f ) return px.Color;
		n = n.Normal;
		var v = (Isl.FromSbox( Render.CameraPosition ) - p).Normal;
		float rough = Math.Clamp( Scene.Roughness.Sample( px.Uv ), 0.05f, 1f ), metal = Scene.Metalness.Sample( px.Uv );
		float a = MathF.Max( rough * rough, 0.08f ), f0 = mix( 0.04f, 1f, metal );
		float NoV = MathF.Max( dot( n, v ), 0.001f );
		var diffuse = albedo.Rgb * (1f - metal);
		var col = Vector3.Zero;
		int first = cell * Slots;
		for ( int i = 0; i < Loop.Rolled( Slots ); i++ )
		{
			if ( i >= count ) break;
			var lamp = CellLamp[first + i];
			var delta = new Vector3( lamp.x, lamp.y, lamp.z ) - p;
			float d2 = dot( delta, delta ), radius = MathF.Max( lamp.w, 0.1f );
			if ( d2 >= radius * radius ) continue;
			float dist = MathF.Sqrt( MathF.Max( d2, 1e-6f ) );
			var l = delta / dist;
			float NoL = dot( n, l );
			if ( NoL <= 0.001f ) continue;
			var cone = CellCone[first + i];
			float spot = 1f;
			if ( cone.w > 0f ) spot = smoothstep( cone.w, mix( cone.w, 1f, 0.3f ), dot( -l, new Vector3( cone.x, cone.y, cone.z ) ) );
			if ( spot < 0.001f ) continue;
			float window = 1f - d2 / (radius * radius);
			float attenuation = window * window * spot;
			var tint = CellTint[first + i];
			// Cutting at one percent makes a visible circular edge on dark ground.
			// Fade the negligible tail before skipping its shadow rays instead.
			float contribution = attenuation * tint.w * NoL;
			if ( contribution < .0001f ) continue;
			attenuation *= smoothstep( .0001f, .002f, contribution );
			var extra = CellExtra[first + i];
			float visible = 1f;
			if ( shadowsOn && extra.x > .5f && dist > LampClearance + ShadowBias )
			{
				var tangent = normalize( cross( l, abs( l.y ) < .95f ? new Vector3( 0f, 1f, 0f ) : new Vector3( 1f, 0f, 0f ) ) );
				var bitangent = cross( l, tangent );
				visible = 0f;
				// Three fixed samples on the physical source: no frame-varying noise
				// or temporal smearing on handrails and furniture silhouettes.
				for ( int sample = 0; sample < 3; sample++ )
				{
					float angle = sample * 2.0943951f;
					var ray = delta + (tangent * cos( angle ) + bitangent * sin( angle )) * extra.w;
					float run = ray.Length;
					if ( !Scene.Occluded( Isl.ToSbox( p + n * ShadowBias + l * .01f ), Isl.DirToSbox( ray / run ), (run-LampClearance) / Isl.Inch ) ) visible += 1f/3f;
				}
				if ( visible <= 0f ) continue;
			}
			float intensity = tint.w;
			if ( extra.y > 0f )
			{
				float t = Time.Now * 9f + extra.z;
				intensity *= 1f + extra.y * (0.3f * MathF.Sin( t * 1.7f ) * MathF.Sin( t * 0.63f + 1.3f ) + 0.2f * MathF.Sin( t * 3.9f + 0.7f ));
			}
			var h = (v + l).Normal;
			float F = F_Schlick( f0, MathF.Max( dot( v, h ), 0f ) );
			float spec = D_GGX( MathF.Max( dot( n, h ), 0f ), a ) * V_SmithGGX( NoV, NoL, a ) * F;
			// x PI: intensity 1 lights a facing white surface at the lamp fully (the scene's own lights' convention)
			var radiance = new Vector3( tint.x, tint.y, tint.z ) * intensity * attenuation * 3.14159f;
			col += radiance * (NoL * visible) * (diffuse / 3.14159f * (1f - F) + new Vector3( spec, spec, spec ));
		}
		return new Color( px.Color.r + col.x, px.Color.g + col.y, px.Color.b + col.z, px.Color.a );
	}
}
