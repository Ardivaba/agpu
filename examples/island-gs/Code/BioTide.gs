using static Sandbox.Gpu.Glsl;

/// <summary>
/// A living tide: excitation and its fading memory drift in a world-fixed GPU field around the island.
/// The ocean shades the submerged glow; a bounded pool of surface motes adds individual flashes nearby.
/// No particle readback, neighbour grid, full-screen glow pass or per-particle terrain marching is needed.
/// </summary>
[Title( "Bioluminescent Tide" ), Category( "Island" ), Icon( "water" ), Order( 10 )]
public sealed class BioTide : GpuComponent
{
	public const int N = 512;
	public const float Span = 384f;
	public const float Cell = Span / N;
	[Property] public bool Active { get; set; } = true;
	[Property] public bool NaturalExcitation { get; set; } = true;
	[Property, Range( 0f, 5f )] public float Gain { get; set; } = 2.2f;
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture GlowA { get; set; } = "image:biotide-a:512x512";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture GlowB { get; set; } = "image:biotide-b:512x512";
	[State] public int Phase;
	[State] public int Steps;
	[State] public bool Tracking;
	[State] public Vector3 PreviousFeet;
	[State] public Vector2 WakeFrom;
	[State] public Vector2 WakeTo;
	[State] public float WakeStrength;
	[State] public int WorkCount;
	/// <summary>The land tile moved: its field held the old tile's water, so this step starts from calm water.</summary>
	[Local] bool FreshField;
	[Local] int SeenTileGeneration = -1;
	// Particle hooks use PlanetSpace's previous frame to preserve physical positions across rebases.
	[Local] GameObject LandObject;

	/// <summary>A slow coastal current, with a broad lagoon eddy. Metres per second, shared by field and motes.</summary>
	public Vector2 Current( Vector2 p )
	{
		var d = (p - new Vector2( 104f, 48f )) * 0.035f;
		float eddy = 0.19f / (1f + dot( d, d ));
		return new Vector2( 0.12f + 0.055f * MathF.Sin( p.y * 0.075f ), -0.045f + 0.045f * MathF.Sin( p.x * 0.061f ) )
			+ new Vector2( -d.y, d.x ) * eddy;
	}

	static bool Inside( Vector2 uv ) => uv.x > 0f && uv.y > 0f && uv.x < 1f && uv.y < 1f;
	Vector4 PreviousCell( Vector2Int cell )
	{
		if ( cell.x < 0 || cell.y < 0 || cell.x >= N || cell.y >= N ) return Vector4.Zero;
		return Phase == 0 ? GlowB.Load( cell ) : GlowA.Load( cell );
	}
	Vector4 PreviousAt( Vector2 p )
	{
		// Submillimetre frame travel is smaller than hardware bilinear's fractional weight precision.
		// FP32 interpolation preserves the slow current instead of silently pinning the wake to its texels.
		var texel = p / Cell + N * 0.5f - 0.5f;
		var baseCell = floor( texel );
		var f = texel - baseCell;
		var cell = new Vector2Int( (int)baseCell.x, (int)baseCell.y );
		var a = PreviousCell( cell );
		var b = PreviousCell( cell + new Vector2Int( 1, 0 ) );
		var c = PreviousCell( cell + new Vector2Int( 0, 1 ) );
		var d = PreviousCell( cell + new Vector2Int( 1, 1 ) );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	/// <summary>r: short flash, g: longer disturbed-water memory, b: habitat, a: seabed. Available to GPU gameplay.</summary>
	/// <summary>The field at a body-chart point (it lives in the land tile's chart: one-world.md).</summary>
	public Vector4 FieldAt( Vector2 p )
	{
		var uv = Scene.First<Terrain>().ToTile( p ) / Span + 0.5f;
		if ( !Active || !Terrain.CameraOnTile() || !Inside( uv ) ) return Vector4.Zero;
		return Phase == 0 ? GlowA.SampleLinear( uv ) : GlowB.SampleLinear( uv );
	}
	public float GlowAt( Vector2 p )
	{
		var f = FieldAt( p );
		return f.x + f.y * 0.45f;
	}

	protected override void OnUpdate()
	{
		var land = Scene.First<Terrain>();
		var landBody = land.IsValid() ? PlanetSpace.FindBody( land.TileBodyId ) : PlanetSpace.SceneBody();
		LandObject = landBody.GameObject;
		WorkCount = Active && Terrain.CameraOnTile() ? N * N : 0;
		FreshField = land.IsValid() && land.TileGeneration != SeenTileGeneration;
		if ( land.IsValid() ) SeenTileGeneration = land.TileGeneration;
		WakeStrength = 0f;
		var player = Scene.First<IslandPlayer>();
		var ocean = Scene.First<Ocean>();
		var terrain = Scene.First<Terrain>();
		if ( Terrain.CameraOnTile() && player.IsValid() && ocean.IsValid() && terrain.IsValid() )
		{
			var feet = player.Feet;
			var xz = new Vector2( feet.x, feet.z );
			var old = new Vector2( PreviousFeet.x, PreviousFeet.z );
			float travel = (xz - old).Length;
			float water = ocean.SurfaceHeight( xz );
			// Walking on the pier cannot excite the water beneath it. Viewpoint jumps never draw connecting streaks.
			bool touching = feet.y < water + 0.12f && feet.y + 1.8f > water - 0.35f && terrain.HeightAt( xz ) < water - 0.025f;
			if ( Active && Tracking && touching && travel < 3f && Time.FrameDelta > 0f )
			{
				WakeStrength = Math.Clamp( travel / Time.FrameDelta / 2.2f, 0f, 1f );
				WakeFrom = terrain.ToTile( old );
				WakeTo = terrain.ToTile( xz );
			}
			PreviousFeet = feet;
			Tracking = true;
		}
		else Tracking = false;
		if ( WorkCount > 0 ) { Phase = 1 - Phase; Steps++; }
	}

	[Kernel( Threads = N * N, Local = 256, Stage = KernelStage.Frame, Count = nameof( WorkCount ) )]
	void Step( uint id )
	{
		var cell = new Vector2Int( (int)(id % N), (int)(id / N) );
		var p = (new Vector2( cell.x + 0.5f, cell.y + 0.5f ) / N - 0.5f) * Span;
		var terrain = Scene.First<Terrain>();
		var ocean = Scene.First<Ocean>();
		if ( !terrain.IsValid() || !ocean.IsValid() ) return;
		float ground = terrain.HeightAtTile( p );
		var value = new Vector4( 0f, 0f, 0f, ground );
		var chart = terrain.FromTile( p );
		var flow = terrain.DirToTile( chart, new Vector3( Current( chart ).x, 0f, Current( chart ).y ) );
		var current = new Vector2( flow.x, flow.z );
		// Deep offshore water and dry land have no bloom. Baked height costs a single texture read.
		if ( ground < 0.55f && ground > -22f )
		{
			float dt = Math.Clamp( Time.FrameDelta, 0f, 0.05f );
			var previous = FreshField ? Vector4.Zero : PreviousAt( p - current * dt );
			float water = ocean.SurfaceHeight( chart );
			float depth = water - ground;
			float wet = smoothstep( 0.015f, 0.13f, depth );
			float habitat = smoothstep( -22f, -12f, ground ) * mix( 0.45f, 1f, terrain.FastNoise( p * 0.047f + 19f ) );
			float flash = previous.x * MathF.Exp( -dt * 0.6f );
			float memory = previous.y * MathF.Exp( -dt * 0.19f );
			float source = 0f;
			if ( NaturalExcitation )
			{
				// Wave fronts stimulate patches, not a permanently illuminated outline of the whole island.
				float patch = terrain.FastNoise( p * 0.19f - current * Time.Now * 0.04f );
				float front = MathF.Sin( depth * 5.5f - Time.Now * 1.45f + patch * 2.2f );
				float breaker = smoothstep( 0.48f, 0.93f, front ) * smoothstep( 0.06f, 0.25f, depth ) * (1f - smoothstep( 0.7f, 1.9f, depth ));
				source = breaker * smoothstep( 0.36f, 0.72f, patch ) * 0.7f;
			}
			if ( WakeStrength > 0.001f )
			{
				var segment = WakeTo - WakeFrom;
				float along = Math.Clamp( dot( p - WakeFrom, segment ) / MathF.Max( dot( segment, segment ), 0.00001f ), 0f, 1f );
				float distance = (p - WakeFrom - segment * along).Length;
				float wake = (1f - smoothstep( 0.15f, 1.7f, distance )) * WakeStrength;
				source += wake * 3.8f;
			}
			flash = MathF.Min( 1.5f, flash + source * dt * 2.4f * habitat );
			memory = MathF.Min( 1f, memory + source * dt * 0.75f * habitat );
			// Fade out before the finite field boundary. Its position never follows the camera.
			float edge = 1f - smoothstep( Span * 0.5f - 6f, Span * 0.5f - 1f, MathF.Max( MathF.Abs( p.x ), MathF.Abs( p.y ) ) );
			value = new Vector4( flash * wet * edge, memory * wet * edge, habitat * wet * edge, ground );
		}
		if ( Phase == 0 ) GlowA.Store( cell, value );
		else GlowB.Store( cell, value );
	}

	/// <summary>Subsurface light, added by the actual ocean material before fog and tone mapping.</summary>
	public Vector3 Emission( Env e, Vector2 p, float depth, float distance )
	{
		if ( !Active || distance > 150f || depth < 0.01f ) return Vector3.Zero;
		var field = FieldAt( p );
		float activity = field.x + field.y * 0.45f;
		if ( activity < 0.001f ) return Vector3.Zero;
		var terrain = Scene.First<Terrain>();
		var q = p - Current( p ) * e.Now;
		float strands = terrain.FastNoise( q * 2.1f ) * terrain.FastNoise( q * 0.73f + 8f );
		float veins = smoothstep( 0.18f, 0.48f, strands );
		float grain = mix( 0.5f, terrain.FastNoise( q * 18f + 5f ), 1f - smoothstep( 8f, 22f, distance ) );
		// Filter tiny scintillation into a soft glow at distance instead of allowing subpixel sparkle noise.
		float detail = mix( 0.22f, 0.045f + 1.1f * veins * (0.18f + 0.82f * grain), 1f - smoothstep( 18f, 65f, distance ) );
		float visible = mix( 0.035f, 1f, e.Night );
		float fade = (1f - smoothstep( 90f, 150f, distance )) * smoothstep( 0.01f, 0.09f, depth );
		var color = mix( new Vector3( 0.035f, 0.18f, 0.72f ), new Vector3( 0.015f, 0.88f, 0.72f ), Math.Clamp( field.x * 0.8f, 0f, 1f ) );
		return color * activity * detail * Gain * visible * fade;
	}

	protected override void OnParticle( ref Particle p )
	{
		p.Velocity = Vector3.Zero;
		p.Scale = 0f;
		var landBody = LandObject.Get<PlanetBody>();
		int landId = landBody.IsValid() ? landBody.BodyId : 0;
		var canonical = PlanetSpace.PreviousWorldToBodyCanonical( landId, Isl.FromSbox( p.Position ) );
		if ( landBody.IsValid() ) canonical += landBody.RenderCenterDelta;
		var saved = landBody.IsValid() ? landBody.ToChart( canonical ) : PlanetSpace.ChartFromCanonical( canonical );
		// Hidden particles still follow a fold/unfold, so returning from altitude cannot interpret
		// a position left in an old projection as one from the immediately preceding frame.
		p.Position = Isl.ToSbox( PlanetSpace.BodyToWorld( landId, canonical ) );
		if ( !Active || !Terrain.CameraOnTile() ) return;
		var cam = PlanetSpace.CameraLocal();
		if ( cam.y > 65f || cam.y < -10f || Scene.First<Terrain>().ToTile( new Vector2( cam.x, cam.z ) ).Length > Span * 0.75f ) return;
		var e = Weather.Read();
		var centre = new Vector2( cam.x, cam.z );
		var q = new Vector2( saved.x, saved.z );
		float dt = MathF.Min( Particles.Delta, 0.05f );
		if ( p.Age <= Particles.Delta )
			q = centre + (new Vector2( Random.Float( p.Seed ), Random.Float( p.Seed + 17u ) ) - 0.5f) * 88f;
		else q += Current( q ) * dt;
		// Recycle only far-away motes. The persistent water memory remains untouched when the viewer moves.
		q = centre + (fract( (q - centre) / 88f + 0.5f ) - 0.5f) * 88f;
		var field = FieldAt( q );
		float activity = field.x + field.y * 0.45f;
		float range = (q - centre).Length;
		var ocean = Scene.First<Ocean>();
		if ( !ocean.IsValid() ) return;
		float water = ocean.SurfaceHeight( q );
		p.Position = Isl.ToSbox( PlanetSpace.ToWorld( new Vector3( q.x, water + 0.045f, q.y ) ) );
		if ( activity < 0.015f || field.w >= water - 0.04f || range > 44f ) return;
		float pulse = 0.6f + 0.4f * MathF.Sin( e.Now * (1.5f + Random.Float( p.Seed + 31u )) + Random.Float( p.Seed + 7u ) * 6.2831853f );
		float light = activity * pulse * mix( 0.025f, 1f, e.Night ) * (1f - smoothstep( 28f, 44f, range ));
		p.Scale = (0.45f + Random.Float( p.Seed + 9u ) * 0.8f) * smoothstep( 0.005f, 0.08f, light );
		p.Color = new Color( 0.035f * light, 1.3f * light, 1.7f * light, 1f );
	}
}
