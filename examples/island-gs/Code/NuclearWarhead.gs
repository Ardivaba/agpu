using static Sandbox.Gpu.Glsl;

/// <summary>
/// GPU-only fictional warhead and environment-aware blast. Distances use the miniature world's metres;
/// visual scale is artistic, not a weapon yield or a damage/radiation prediction.
/// Left mouse launches while piloting; R detonates in flight. Terrain and water impacts detonate automatically.
/// </summary>
[Title( "Thermonuclear Warhead" ), Category( "Island" ), Icon( "flare" ), Order( 80 ), RenderOrder( 95 )]
public sealed partial class NuclearWarhead : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	[Property] public int Slot { get; set; }
	[Property] public float VisualScale { get; set; } = 1f;
	[Property] public float Lifetime { get; set; } = 120f;
	[State] public int Stage;
	[State] public float Age;
	[State] public Vector3 FlightPoint;
	[State] public Vector3 Velocity;
	[State] public Vector3 BlastChart;
	[State] public int BodyId;
	[State] public GameObject BodyObject;
	[State] public float LastRadius;
	[State] public float BurstAltitude;
	[State] public float WaterFraction;
	[State] public float SurfaceCoupling;
	[State] public float AirDensity = 1f;
	[State] public int Shots;
	[State] public int Detonations;
	[State] public int LaunchSequence;
	[Local] public Vector3 RenderCenter;
	[Local] public Vector3 RenderUp;
	[Local] public Vector3 RenderRight;
	[Local] public Vector3 RenderForward;
	[Local] public float RenderAge;
	[Local] public bool VolumeHidden;
	[Local] public Vector3 FlashLight;   // this frame's FlashIntensity, read per pixel by every material
	[Local] int OccluderMask;            // the bodies a sight line to this blast could cross (PrepareLight)
	[Local] public int SurfaceWorkCount;
	[Local] public int WetSamples;
	[Local] public bool SurfaceReady;
	[Local] float SampleRadius;
	[Local] float SoundAge;
	[Local] float SoundGain;
	[Local] Vector3 SoundPosition;
	[Buffer( 64 )] public Vector4[] SurfaceSamples;
	protected override bool ShouldDraw() => Stage != 0 && !VolumeHidden;

	public float FireballRadius() => MathF.Max( FireballGrowth( RenderAge, MathF.Max( VisualScale, 0.1f ) * 55f ), MathF.Max( VisualScale, 0.1f ) * 0.5f );
	public float ShockRadius() => MathF.Max( VisualScale, 0.1f ) * (343f * MathF.Max( RenderAge, 0f ) + 105f * (pow( 1f + 4f * MathF.Max( RenderAge, 0f ), 0.45f ) - 1f));

	void Launch( IslandShip ship )
	{
		Stage = 1; Age = 0f; Shots++;
		var arsenal = Scene.First<NuclearArsenal>();
		LaunchSequence = arsenal.IsValid() ? arsenal.Fired : Shots;
		LastRadius = ship.LastRadius;
		BodyId = ship.BodyId;
		BodyObject = ship.BodyObject;
		FlightPoint = ship.FlightPosition + ship.FlightForward * 24f - ship.FlightUp * 0.7f;
		// Air-relative: the air (the body's spin and orbit) carries the missile every tick, as it carries the ship.
		Velocity = ship.Velocity + ship.FlightForward * 180f;
		SurfaceReady = false; WetSamples = 0; WaterFraction = 0f; SurfaceCoupling = 0f;
	}

	void Detonate()
	{
		Stage = 2; Age = 0f; Detonations++;
		var body = PlanetSpace.NearestBody( FlightPoint );
		if ( !body.IsValid() ) { Stage = 0; return; }
		BodyId = body.BodyId; BodyObject = body.GameObject; LastRadius = body.SafeRadius();
		BlastChart = body.ToChart( FlightPoint );
		// The blast wave on the ragdolls: every part within the wave's reach takes an impulse by distance (the solver's
		// Blast), the brain's reaction follows from the impulses (a fall, a catch, writhing on the ground).
		var ragdolls = Scene.First<Ragdoll>();
		if ( ragdolls.IsValid() ) ragdolls.Blast( BlastChart, MathF.Max( VisualScale, 0.1f ) * 400f, MathF.Max( VisualScale, 0.1f ) * 40000f );
		float ground = PlanetGeography.HeightOn( body, FlightPoint );
		BurstAltitude = MathF.Max( BlastChart.y - (body.HasOcean ? max( ground, 0f ) : ground), 0f );
		WaterFraction = body.HasOcean && ground < 0f ? 1f : 0f;
		// Folding changes the presentation, not the atmosphere of the authored base globe.
		float atmosphereRadius = body.SafeRadius();
		// Earth-like air (the marine layer) is shallow; other atmospheres scale with their own height.
		float scaleHeight = body.Kind == 0 ? min( 260f, atmosphereRadius * 0.035f ) : atmosphereRadius * body.AtmosphereHeight * 0.15f;
		AirDensity = max( body.AtmosphereDensity, 0f ) * exp( -max( BlastChart.y, 0f ) / max( scaleHeight, 0.01f ) );
		SurfaceReady = false; SampleRadius = 1f;
		Particles.BurstAt( GameObject, BurstAltitude < 60f ? 640 : 96, Isl.ToSbox( PlanetSpace.BodyToWorld( BodyId, FlightPoint ) ),
			Isl.DirToSbox( PlanetSpace.BodyDirectionToWorld( BodyId, FlightPoint, body.UpAt( FlightPoint ) ) ) );
	}

	protected override void OnFixedUpdate()
	{
		if ( Stage != 0 )
		{
			FlightPoint -= SolarWorld.Rebase();
			var carriedBody = BodyObject.Get<PlanetBody>();
			if ( Stage == 2 && carriedBody.IsValid() ) FlightPoint += carriedBody.CenterDelta;
			if ( Stage == 1 && carriedBody.IsValid() && carriedBody.Active ) FlightPoint += carriedBody.SurfaceCarry( FlightPoint );
		}
		SurfaceWorkCount = 0;
		if ( !Active ) { Stage = 0; return; }
		var ship = Scene.First<IslandShip>();
		var arsenal = Scene.First<NuclearArsenal>();
		if ( Stage == 0 )
		{
			bool launch = arsenal.IsValid() ? arsenal.FireTick == Time.Tick && arsenal.SelectedSlot == Slot : sgKeyPressed( Keys.MouseLeft ) > 0.5f;
			if ( ship.IsValid() && ship.Piloting && launch ) Launch( ship );
			return;
		}
		float dt = MathF.Min( Time.Delta, 0.05f );
		Age += dt;
		if ( Stage == 2 && Age > Lifetime ) { Stage = 0; return; }
		if ( Stage == 1 )
		{
			var body = PlanetSpace.NearestBody( FlightPoint );
			if ( !body.IsValid() ) { if ( Age > 12f ) Stage = 0; return; }
			BodyId = body.BodyId; BodyObject = body.GameObject; LastRadius = body.SafeRadius();
			var chart = body.ToChart( FlightPoint );
			var up = body.UpAt( FlightPoint );
			float gravity = pow( body.SafeRadius() / MathF.Max( body.SafeRadius() + chart.y, body.SafeRadius() ), 2f );
			Velocity -= up * (9.81f * gravity * dt);
			int steps = (int)Math.Clamp( MathF.Ceiling( Velocity.Length * dt / 1.5f ), 1f, 32f );
			// A runtime trip count (1..32): the loop body, with its terrain query, is never unrolled 32 times.
			bool impact = false;
			for ( int i = 0; i < steps; i++ )
			{
				// A winged missile: its lift holds the heading along the small world's curve (180 m/s exceeds this
				// world's orbital speed), so the climb is measured against the local up, never an inertial line.
				var upBefore = body.UpAt( FlightPoint );
				float climb = dot( Velocity, upBefore );
				var level = Velocity - upBefore * climb;
				FlightPoint += Velocity * (dt / steps);
				var upAfter = body.UpAt( FlightPoint );
				var levelAfter = level - upAfter * dot( level, upAfter );
				if ( levelAfter.Length > 0.001f ) Velocity = levelAfter.Normal * level.Length + upAfter * climb;
				chart = body.ToChart( FlightPoint );
				float surface = body.HasSurface ? PlanetGeography.HeightOn( body, FlightPoint ) : 0f;
				if ( body.HasOcean ) surface = max( surface, 0f );
				if ( chart.y <= surface + 0.5f )
				{
					chart.y = surface + 0.5f;
					FlightPoint = body.Center + body.UpAt( FlightPoint ) * (body.SafeRadius() + surface + 0.5f);
					impact = true; break;
				}
			}
			// Impact and command share one Detonate expansion (an impact leaves Stage 2, so it never detonates twice).
			bool fire = impact;
			if ( !fire )
			{
				bool commanded = arsenal.IsValid() ? arsenal.DetonateTick == Time.Tick && arsenal.DetonateSlot == Slot : sgKeyPressed( 82 ) > 0.5f;
				fire = Stage == 1 && ((ship.IsValid() && ship.Piloting && commanded) || Age > 12f);
			}
			if ( fire ) Detonate();
		}
		if ( Stage != 2 ) return;
		// The blast belongs to its physical body even after the observer visits a different planet.
		var blastBody = BodyObject.Get<PlanetBody>();
		if ( !blastBody.IsValid() || !blastBody.Active ) return;
		FlightPoint = blastBody.ToCanonical( BlastChart );
		RenderAge = Age;
		SurfaceCoupling = Math.Clamp( (FireballRadius() - BurstAltitude) / MathF.Max( FireballRadius() * 0.35f, 1f ), 0f, 1f ) * MathF.Sqrt( AirDensity );
		if ( !blastBody.HasSurface ) { SurfaceCoupling = 0f; SurfaceReady = true; WaterFraction = 0f; return; }
		if ( SurfaceReady ) WaterFraction = WetSamples / 64f;
		if ( !SurfaceReady || (Time.Tick % 12 == 0 && Age < 6f) )
		{
			SampleRadius = MathF.Max( 8f, FireballRadius() * 1.5f );
			SurfaceWorkCount = 64; WetSamples = 0; SurfaceReady = false;
		}
		if ( Age > Lifetime ) Stage = 0;
	}

	[Kernel( Threads = 64, Local = 64, Count = nameof( SurfaceWorkCount ) )]
	void SampleSurface( uint id )
	{
		float angle = ((id % 16u) + 0.5f) * (6.2831853f / 16f);
		float distance = MathF.Sqrt( ((id / 16u) + 0.5f) / 4f ) * SampleRadius;
		var offset = new Vector3( cos( angle ) * distance, 0f, sin( angle ) * distance );
		var body = BodyObject.Get<PlanetBody>();
		if ( !body.IsValid() ) return;
		var world = FlightPoint + body.DirectionToCanonical( BlastChart, offset );
		float ground = PlanetGeography.HeightOn( body, world );
		float wet = body.HasOcean && ground < 0f ? 1f : 0f;
		var surface = body.Center + body.UpAt( world ) * (body.SafeRadius() + (body.HasOcean ? max( ground, 0f ) : ground));
		var up = body.UpAt( FlightPoint );
		SurfaceSamples[(int)id] = new Vector4( dot( surface - FlightPoint, up ), wet, ground, 0f );
		if ( wet > 0.5f ) Atomic.Add( ref WetSamples, 1 );
		if ( id == 0 ) SurfaceReady = true;
	}

	Vector4 SurfaceAt( Vector3 world )
	{
		if ( !SurfaceReady ) return new Vector4( -BurstAltitude, WaterFraction, 0f, 0f );
		var d = world - RenderCenter;
		var q = new Vector2( dot( d, RenderRight ), dot( d, RenderForward ) );
		float angle = (atan( q.y, q.x ) / 6.2831853f + 1f) * 16f - 0.5f;
		int a = (int)floor( angle ), b = (a + 1) & 15;
		a &= 15;
		float row = Math.Clamp( dot( q, q ) / MathF.Max( SampleRadius * SampleRadius, 1f ) * 4f - 0.5f, 0f, 3f );
		int lo = (int)floor( row ), hi = Math.Min( lo + 1, 3 );
		return mix( mix( SurfaceSamples[lo * 16 + a], SurfaceSamples[lo * 16 + b], fract( angle ) ),
			mix( SurfaceSamples[hi * 16 + a], SurfaceSamples[hi * 16 + b], fract( angle ) ), fract( row ) );
	}
	public float SurfaceWaterAt( Vector3 world ) => SurfaceAt( world ).y;
	public float SurfaceLevelAt( Vector3 world ) => SurfaceAt( world ).x;

	protected override void OnUpdate()
	{
		RenderAge = Age + Math.Clamp( Time.TickAlpha, 0f, 1f ) * Time.FixedDelta;
		PrepareLight();
		var body = BodyObject.Get<PlanetBody>();
		VolumeHidden = Stage != 0 && (!body.IsValid() || !body.Active);
		if ( VolumeHidden ) { PrepareVolume(); return; }
		if ( !body.IsValid() ) body = PlanetSpace.ActiveBody();
		if ( !body.IsValid() ) { PrepareVolume(); return; }
		var chart = Stage == 2 ? BlastChart : body.ToChart( FlightPoint );
		RenderCenter = PlanetSpace.BodyToWorld( BodyId, FlightPoint );
		RenderUp = PlanetSpace.BodyDirectionToWorld( BodyId, FlightPoint, body.UpAt( FlightPoint ) );
		RenderRight = PlanetSpace.BodyDirectionToWorld( BodyId, FlightPoint, body.DirectionToCanonical( chart, new Vector3( 1f, 0f, 0f ) ) );
		RenderForward = PlanetSpace.BodyDirectionToWorld( BodyId, FlightPoint, body.DirectionToCanonical( chart, new Vector3( 0f, 0f, 1f ) ) );
		var camera = Isl.FromSbox( Camera.Main.WorldPosition );
		float distance = (camera - RenderCenter).Length;
		SoundAge = Stage == 2 ? RenderAge - distance / 343f : -1f;
		SoundGain = MathF.Sqrt( AirDensity ) / (1f + distance * distance / 500000f);
		SoundPosition = Isl.ToSbox( RenderCenter );
		if ( Stage == 2 && SoundAge >= 0f && SoundAge < 1.5f && SoundGain > 0.01f )
		{
			float impulse = exp( -SoundAge * 5f ) * (1f - exp( -SoundAge * 60f )) * SoundGain * 0.16f;
			var shake = new Vector3( sin( Time.Now * 73f ), sin( Time.Now * 59f + 2f ), sin( Time.Now * 89f + 4f ) ) * impulse;
			Camera.Main.WorldPosition += Isl.ToSbox( shake );
		}
		PrepareVolume();
		if ( Scene.First<NuclearArsenal>().IsValid() ) return;
		var ship = Scene.First<IslandShip>();
		if ( !ship.IsValid() || !ship.Piloting ) return;
		Ui.Begin();
		var style = UiStyle.Text with { FontSize = 17f, FontColor = new Color( 1f, 0.78f, 0.42f ), TextAlign = TextAlign.MiddleCenter };
		var screen = Ui.Screen;
		if ( Stage == 0 ) Ui.Text( new Rect( 20f, screen.Height - 101f, screen.Width - 40f, 24f ), "THERMONUCLEAR WARHEAD READY   Left mouse launch   R airburst", style );
		else if ( Stage == 1 ) Ui.Text( new Rect( 20f, screen.Height - 101f, screen.Width - 40f, 24f ), "WARHEAD IN FLIGHT   R detonate   Automatic surface impact", style );
		else Ui.Text( new Rect( 20f, screen.Height - 101f, screen.Width - 40f, 24f ), $"BLAST   Rearm {MathF.Max( Lifetime - Age, 0f ):0}s", style );
		Ui.End();
	}

	/// <summary>Shared HDR point irradiance for terrain, ocean, foliage and ship; no work while inactive.</summary>
	public static Vector3 Irradiance( Vector3 world, Vector3 normal )
	{
		return IrradianceOn( PlanetSpace.Frame().ObserverBodyId, world, normal );
	}
	public static Vector3 IrradianceOn( int targetBody, Vector3 world, Vector3 normal )
	{
		var arsenal = Scene.First<NuclearArsenal>();
		if ( arsenal.IsValid() && arsenal.ActiveBlasts == 0 ) return Vector3.Zero;
		var light = Vector3.Zero;
		foreach ( var blast in Scene.All<NuclearWarhead>() )
			if ( blast.Active && blast.Stage == 2 && blast.RenderAge <= 20f ) light += blast.IrradianceFromBody( targetBody, world, normal );
		return light;
	}
	public Vector3 IrradianceFrom( Vector3 world, Vector3 normal )
	{
		return IrradianceFromBody( PlanetSpace.Frame().ObserverBodyId, world, normal );
	}
	public Vector3 IrradianceFromBody( int targetBody, Vector3 world, Vector3 normal )
	{
		if ( Stage != 2 || VolumeHidden || RenderAge > 20f ) return Vector3.Zero;
		return IrradianceCanonical( PlanetSpace.WorldToBodyCanonical( targetBody, world ), PlanetSpace.WorldDirectionToBodyCanonical( targetBody, world, normal ) );
	}
	/// <summary>Every blast's irradiance at a canonical (physical) point: the globe's own shading from orbit.</summary>
	public static Vector3 IrradianceAtCanonical( Vector3 canonical, Vector3 canonicalNormal )
	{
		var arsenal = Scene.First<NuclearArsenal>();
		if ( arsenal.IsValid() && arsenal.ActiveBlasts == 0 ) return Vector3.Zero;
		var light = Vector3.Zero;
		foreach ( var blast in Scene.All<NuclearWarhead>() )
			if ( blast.Active && blast.Stage == 2 && !blast.VolumeHidden && blast.RenderAge <= 20f ) light += blast.IrradianceCanonical( canonical, canonicalNormal );
		return light;
	}
	public Vector3 IrradianceCanonical( Vector3 canonical, Vector3 canonicalNormal )
	{
		var delta = FlightPoint - canonical;
		float distance2 = dot( delta, delta );
		// Every physical globe blocks light, independently of the selected presentation frame: the bodies that can
		// reach a sight line to this blast at all were flagged this frame (OccluderMask), the rest are skipped.
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active || (OccluderMask & (1 << (body.OrbitIndex & 31))) == 0 ) continue;
			var offset = canonical + canonicalNormal * 0.2f - body.Center;
			float along = dot( offset, delta.Normal );
			float discriminant = along * along - dot( offset, offset ) + (body.SafeRadius() - 0.5f) * (body.SafeRadius() - 0.5f);
			if ( discriminant > 0f )
			{
				float entry = -along - sqrt( discriminant );
				if ( entry > 0f && entry * entry < distance2 ) return Vector3.Zero;
			}
		}
		float facing = MathF.Max( dot( canonicalNormal, delta.Normal ), 0f );
		return FlashLight * (facing / MathF.Max( distance2, 900f ));
	}
	/// <summary>Once a frame, before the render: the flash's intensity (every material reads it per pixel) and the
	/// mask of bodies a sight line from this blast to any point within the lit reach could cross (a body's sphere
	/// nearer than the reach plus its radius), so the per-pixel occlusion loop skips the rest. Conservative: exact.</summary>
	void PrepareLight()
	{
		FlashLight = FlashIntensity();
		OccluderMask = 0;
		if ( Stage != 2 ) return;
		// The lit reach: where the irradiance still matters (above 1e-4), or the observer body's far side, whichever is longer.
		float reach = MathF.Sqrt( MathF.Max( Isl.Luma( FlashLight ), 1f ) / 1e-4f );
		var blastBody = BodyObject.Get<PlanetBody>();
		if ( blastBody.IsValid() ) reach = MathF.Max( reach, (FlightPoint - blastBody.Center).Length + blastBody.SafeRadius() * 2f );
		foreach ( var body in Scene.All<PlanetBody>() )
		{
			if ( !body.Active ) continue;
			if ( (body.Center - FlightPoint).Length <= reach + body.SafeRadius() ) OccluderMask |= 1 << (body.OrbitIndex & 31);
		}
	}
	/// <summary>The fireball as a point light: irradiance x distance squared, following the thermal pulse (the first
	/// flash, the dip, the second maximum at 0.87 s, the decline) in the fireball's blackbody colour.</summary>
	public Vector3 FlashIntensity()
	{
		float light = 300000f * ThermalPulse( RenderAge ) * VisualScale * VisualScale;
		return Blackbody( CoreTemperature( RenderAge ) ) * light;
	}
	public static Vector3 SurfaceLight( Vector3 chart, Vector3 normal, Vector3 view, Vector3 albedo, float rough, float f0 )
	{
		var arsenal = Scene.First<NuclearArsenal>();
		if ( arsenal.IsValid() && arsenal.ActiveBlasts == 0 ) return Vector3.Zero;
		var world = PlanetSpace.ToWorld( chart );
		var n = PlanetSpace.DirectionToWorld( chart, normal ).Normal;
		var light = Vector3.Zero;
		foreach ( var blast in Scene.All<NuclearWarhead>() )
			if ( blast.Active && blast.Stage == 2 && blast.RenderAge <= 20f ) light += blast.SurfaceLightFrom( world, n, chart, normal, view, albedo, rough, f0 );
		return light;
	}
	public Vector3 SurfaceLightFrom( Vector3 world, Vector3 worldNormal, Vector3 chart, Vector3 normal, Vector3 view, Vector3 albedo, float rough, float f0 )
	{
		var irradiance = IrradianceFrom( world, worldNormal );
		var canonical = PlanetSpace.WorldToCanonical( world );
		var delta = FlightPoint - canonical;
		var l = PlanetSpace.DirectionToLocal( chart, PlanetSpace.CanonicalDirectionToWorld( canonical, delta.Normal ) );
		var h = (view + l).Normal;
		float nl = MathF.Max( dot( normal, l ), 0.001f );
		float nv = MathF.Max( dot( normal, view ), 0.001f );
		float a = MathF.Max( rough * rough, MathF.Min( FireballRadius() / MathF.Max( delta.Length, 1f ), 0.4f ) );
		float fresnel = Light.F_Schlick( f0, MathF.Max( dot( view, h ), 0f ) );
		float spec = Light.D_GGX( MathF.Max( dot( normal, h ), 0f ), MathF.Max( a, 0.02f ) ) * Light.V_SmithGGX( nv, nl, MathF.Max( a, 0.02f ) ) * fresnel;
		return irradiance * (albedo * ((1f - fresnel) / 3.14159265f) + new Vector3( spec ));
	}

	[Draw]
	bool DrawMissile( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Stage != 1 ) return false;
		var ro = Isl.FromSbox( ray.Position ); var rd = Isl.DirFromSbox( ray.Forward );
		var forward = PlanetSpace.BodyDirectionToWorld( BodyId, FlightPoint, Velocity ).Normal;
		var delta = RenderCenter - ro;
		float t = dot( delta, rd );
		if ( t < 0f || t >= hitT * Isl.Inch ) return false;
		var q = ro + rd * t - RenderCenter;
		float along = dot( q, forward );
		float miss = (q - forward * Math.Clamp( along, -2.5f, 2f )).Length;
		float pixel = MathF.Max( Render.PixelAngle * t, 0.025f );
		if ( miss > 1.2f + pixel * 2f ) return false;
		float body = 1f - smoothstep( 0.42f, 0.42f + pixel, miss );
		float exhaust = exp( -miss * miss / (0.15f + pixel * pixel) ) * 5f;
		color = mix( color, new Vector3( 0.12f, 0.16f, 0.19f ), body ) + new Vector3( 1f, 0.3f, 0.045f ) * exhaust;
		if ( body > 0.98f ) hitT = t / Isl.Inch;
		return true;
	}

	[Draw]
	bool DrawSurfaceBlast( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Stage != 2 || RenderAge > 6f || hitT > 1e28f ) return false;
		var ro = Isl.FromSbox( ray.Position ); var rd = Isl.DirFromSbox( ray.Forward );
		var world = ro + rd * (hitT * Isl.Inch);
		var body = BodyObject.Get<PlanetBody>();
		if ( !body.IsValid() || !body.HasSurface ) return false;
		var canonical = PlanetSpace.WorldToBodyCanonical( BodyId, world );
		var up = body.UpAt( canonical );
		var blastUp = body.UpAt( FlightPoint );
		float arc = atan( cross( blastUp, up ).Length, dot( blastUp, up ) ) * body.SafeRadius();
		float range = MathF.Sqrt( arc * arc + BurstAltitude * BurstAltitude );
		float width = 2.5f + RenderAge * 5f;
		float front = exp( -pow( (range - ShockRadius()) / width, 2f ) ) * exp( -RenderAge * 0.65f ) * AirDensity;
		var chart = body.ToChart( canonical );
		float ground = PlanetGeography.HeightOn( body, canonical );
		if ( chart.y > (body.HasOcean ? max( ground, 0f ) : ground) + 6f ) return false;
		var tint = body.HasOcean && ground < 0f ? new Vector3( 0.68f, 0.92f, 1.05f ) : new Vector3( 0.38f, 0.28f, 0.18f );
		color = mix( color, tint, Math.Clamp( front * 0.7f, 0f, 0.8f ) );
		return front > 0.001f;
	}

	protected override void OnParticle( ref Particle particle )
	{
		float dt = MathF.Min( Particles.Delta, 0.05f );
		var body = BodyObject.Get<PlanetBody>();
		if ( !body.IsValid() || !body.Active ) { particle.Lifetime = MathF.Max( particle.Age, 0.00001f ); return; }
		var previousWorld = Isl.FromSbox( particle.Position );
		var world = PlanetSpace.PreviousWorldToBodyCanonical( BodyId, previousWorld );
		world += body.RenderCenterDelta;
		var velocity = PlanetSpace.PreviousWorldVelocityToBodyCanonical( BodyId, previousWorld, Isl.FromSbox( particle.Velocity ) );
		if ( particle.Age == 0f )
		{
			float angle = Random.Float( particle.Seed ) * 6.2831853f;
			float rise = mix( 0.2f, 0.95f, Random.Float( particle.Seed + 1u ) );
			var localDirection = new Vector3( cos( angle ) * sqrt( 1f - rise * rise ), rise, sin( angle ) * sqrt( 1f - rise * rise ) );
			var direction = body.DirectionToCanonical( BlastChart, localDirection );
			world = FlightPoint + direction * 3f;
			velocity = direction * mix( 35f, 115f, Random.Float( particle.Seed + 2u ) ) * MathF.Sqrt( MathF.Max( AirDensity, 0.02f ) );
			particle.Scale = mix( 0.5f, 1.8f, Random.Float( particle.Seed + 3u ) );
		}
		var chart = body.ToChart( world );
		var up = body.UpAt( world );
		velocity -= up * (9.81f * dt);
		velocity *= exp( -dt * mix( 0.14f, 0.55f, WaterFraction ) );
		float ground = PlanetGeography.HeightOn( body, world );
		if ( body.HasSurface && particle.Age > 0.1f && chart.y < (body.HasOcean ? max( ground, 0f ) : ground) + 0.08f )
		{
			if ( body.HasOcean && ground < 0f ) { particle.Lifetime = particle.Age; return; }
			world = body.Center + up * (body.SafeRadius() + ground + 0.08f);
			velocity -= up * MathF.Min( dot( velocity, up ), 0f ) * 1.25f;
			velocity *= 0.65f;
		}
		float hot = exp( -particle.Age * 1.5f );
		var tint = mix( new Vector3( 0.24f, 0.15f, 0.075f ), new Vector3( 0.75f, 0.9f, 1f ), WaterFraction );
		tint += new Vector3( 5f, 1.1f, 0.12f ) * hot;
		particle.Color = new Color( tint.x, tint.y, tint.z, 1f - smoothstep( 5f, 9f, particle.Age ) );
		particle.Position = Isl.ToSbox( PlanetSpace.BodyToWorld( BodyId, world ) );
		particle.Velocity = Isl.ToSbox( PlanetSpace.BodyVelocityToWorld( BodyId, world, velocity ) );
	}
}
