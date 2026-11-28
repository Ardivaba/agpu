using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker, first person: WASD, Shift to run, Space to jump, swimming in deep water; the mouse or the arrow keys to
/// look; V jumps between viewpoints (arrival, camp, lookout, lagoon, grove, trail, pier and the painted cave). Feet live in island
/// space (metres, y up). Leaves a footprint on sand at every stride, which <see cref="Sand"/> presses in.
/// </summary>
[Title( "Island Player" ), Category( "Island" ), Icon( "directions_walk" ), Order( -10 )]
public sealed class IslandPlayer : GpuComponent
{
	[State] public Vector3 Feet;
	[State] public Vector3 CanonicalFeet;
	/// <summary>The feet relative to the body's centre: the walker's true position. CanonicalFeet (for the observer and
	/// the solar frame) is derived from it; walking and the camera never add the body's solar-system position (at
	/// Earth's orbital distance that sum keeps centimetres at best, changing every tick: the walker shook).</summary>
	[State] public Vector3 RelativeFeet;
	[State] public bool CanonicalReady;
	[State] public int BodyId;
	[State] public Vector3 Heading;
	[State] public Vector3 CanonicalVelocity;
	[State] public Vector3 Vel;
	[State] public float Yaw;
	[State] public float Pitch;
	[State] public bool OnGround;
	[State] public float Stride;     // metres walked since the last footprint
	[State] public int Side;         // the next foot: 0 left, 1 right
	[State] public Vector4 Stamp;    // the last footprint: x, z, yaw, side
	[State] public int StampTick = -1;
	[State] public float Swim;       // 0..1 swimming
	[State] public float Bob;        // walk bob phase
	[State] public int View;
	[State] public bool Placed;
	[State] public int LastSolarTick = -1;
	[Local] public int LastLandingTick = -1;
	/// <summary>The solid placed props (Prop.CollisionRadius > 0) the walker is kept out of, gathered from the scene
	/// (GatherSolids): the base's chart position with the solid radius in w, and the prop's height beside. The step
	/// tested every Prop of the scene in the walker's one thread, 294 dependent loads in a row each tick (0.3 ms of GPU
	/// time); the props stand still, so the short list is read instead and refreshed every SolidRefresh ticks (every
	/// tick over the first second, while the props seat themselves on the ground).</summary>
	/// <summary>The walk-in start: a chart point, what it faces, and the least height of the feet there (a city's streets
	/// stand over the sea: the feet start on them, not in the water under them).</summary>
	[Property] public Vector2 StartXZ { get; set; } = new Vector2( 69f, 61f );
	[Property] public Vector2 StartTarget { get; set; } = new Vector2( 86f, 50f );
	[Property] public float StartHeight { get; set; } = -1.35f;
	/// <summary>The ray scene has answered under the feet once: until then (its first seconds, before the traced meshes are
	/// built) the feet rest at the start height instead of falling through a street that is not there yet.</summary>
	[State] public bool TracedSeen;
	public const int MaxSolids = 256;
	const int SolidRefresh = 32;
	[Local] int SolidCount;
	[Local] int SolidTick = -1;
	[Buffer( MaxSolids )] Vector4[] Solids;
	[Buffer( MaxSolids )] float[] SolidHeights;

	protected override void OnFixedUpdate()
	{
		ApplySolarFrame();
		float dt = Time.Delta;
		// Placement (view 0) and the V viewpoint switch share one GoTo expansion: pass 0 is the original sequence up
		// to the switch; a switch adds pass 1, which places the chosen view. GoTo has no other effect in between.
		bool placing = !Placed;
		int view = placing ? 0 : -1;
		int passes = 1;
		for ( int pass = 0; pass < passes; pass++ )
		{
			if ( view >= 0 ) GoTo( view );
			view = -1;
			if ( pass > 0 ) break;
			if ( placing ) { Placed = CanonicalReady; if ( !Placed ) return; }
			var ship = Scene.First<IslandShip>();
			if ( ship.IsValid() )
			{
				if ( ship.Piloting )
				{
					Feet = ship.ChartPosition();
					BodyId = ship.BodyId;
					CanonicalFeet = ship.FlightPosition;
					var flightBody = PlanetSpace.FindBody( ship.BodyId );
					RelativeFeet = flightBody.IsValid() ? flightBody.ToRelative( ship.FlightPosition ) : ship.FlightPosition;
					CanonicalVelocity = Vector3.Zero;
					CanonicalReady = true;
					Vel = Vector3.Zero;
					Swim = 0f;
					OnGround = false;
					return;
				}
				if ( ship.LandingTick > LastLandingTick )
				{
					LastLandingTick = ship.LandingTick;
					Feet = ship.LandedFeet;
					BodyId = ship.BodyId;
					CanonicalFeet = ship.LandedCanonicalFeet;
					var landedBody = PlanetSpace.FindBody( ship.BodyId );
					RelativeFeet = landedBody.IsValid() ? landedBody.ChartToRelative( ship.LandedFeet ) : ship.LandedCanonicalFeet;
					Heading = ship.LandedHeading;
					CanonicalVelocity = Vector3.Zero;
					CanonicalReady = true;
					Yaw = ship.LandedYaw;
					Pitch = 0f;
					Vel = Vector3.Zero;
					OnGround = true;
					Swim = 0f;
					return;
				}
			}
			// V: the next viewpoint
			if ( sgKeyPressed( 86 ) > 0.5f ) { View = (View + 1) % 9; view = View; passes = 2; }
		}

		// look: the mouse, or the arrow keys
		float turn = -iMouseDelta.x * 0.0022f - (Key( 39 ) - Key( 37 )) * 1.6f * dt;
		Yaw += turn;
		Pitch = Math.Clamp( Pitch + iMouseDelta.y * 0.0022f + (Key( 38 ) - Key( 40 )) * 1.2f * dt, -1.45f, 1.45f );
		var body = PlanetSpace.FindBody( BodyId );
		if ( !body.IsValid() )
		{
			body = PlanetSpace.NearestBody( CanonicalFeet );
			if ( !body.IsValid() ) { Vel = Vector3.Zero; CanonicalVelocity = Vector3.Zero; return; }
			BodyId = body.BodyId;
			RelativeFeet = body.ToRelative( CanonicalFeet );
			Feet = body.RelativeToChart( RelativeFeet );
			var localHeading = body.DirectionToChart( Feet, Heading );
			Yaw = atan( localHeading.x, localHeading.z );
		}
		Walk( body, dt, turn );
	}

	public void ApplySolarFrame()
	{
		if ( LastSolarTick == Time.Tick ) return;
		LastSolarTick = Time.Tick;
		if ( !CanonicalReady ) return;
		CanonicalFeet -= SolarWorld.Rebase();
		var body = PlanetSpace.FindBody( BodyId );
		if ( body.IsValid() ) CanonicalFeet = body.FromRelative( RelativeFeet );
	}

	// One walker for every land of every body. It moves on the body's sphere and parallel-transports heading and
	// velocity (the chart is a material address, not a movement boundary: crossing its antipode never reverses the
	// controls). The scene's placed entities (decks, caves, solid props) stand in its body's chart: there the walker
	// reads the decks' and caves' ground, is kept out of trunks, rocks and cave rock, and leaves footprints.
	void Walk( PlanetBody body, float dt, float turn )
	{
		var up = RelativeFeet.Normal;
		float altitude = RelativeFeet.Length - body.SafeRadius();
		var heading = Heading - up * dot( Heading, up );
		if ( heading.Length < 0.001f ) heading = body.DirectionToCanonical( Feet, new Vector3( 0f, 0f, 1f ) );
		heading = (heading * cos( turn ) + cross( up, heading ) * sin( turn )).Normal;
		var right = cross( heading, up ).Normal;
		var wish = heading * (Key( 87 ) - Key( 83 )) + right * (Key( 68 ) - Key( 65 ));
		if ( wish.Length > 1f ) wish = wish.Normal;
		bool placed = body.AuthoredLand;
		if ( placed ) GatherSolids();
		// The current and next ground heights share one ground expansion.
		float ground = 0f, g = 0f, vertical = 0f, moved = 0f, angle = 0f, nextAltitude = 0f;
		bool swim = false;
		bool onGround = OnGround;
		var horizontal = Vector3.Zero;
		var travel = heading;
		var nextUp = up;
		var next = RelativeFeet;
		for ( int probe = 0; probe < 2; probe++ )
		{
			var at = probe == 0 ? RelativeFeet : next;
			float height;
			if ( placed )
			{
				var atChart = body.RelativeToChart( at );
				height = WalkableDeck.GroundOn( body, new Vector2( atChart.x, atChart.z ), probe == 0 ? altitude : nextAltitude );
				// Every traced mesh is ground too (a city's streets, floors and roofs): the ray scene under the feet.
				float traced = TracedGround( atChart, probe == 0 ? altitude : nextAltitude );
				if ( traced > -1e8f ) TracedSeen = true;
				else if ( !TracedSeen && StartHeight > height ) traced = StartHeight;
				if ( traced > height ) height = traced;
			}
			else height = PlanetGeography.HeightOnRelative( body, at );
			if ( probe == 1 ) { g = height; break; }
			ground = height;
			swim = body.HasOcean && ground < -1.25f && altitude < 0.3f;
			float speed = swim ? 1.8f : (sgKeyDown( 16 ) ? 6f : 3f);
			vertical = dot( CanonicalVelocity, up );
			horizontal = CanonicalVelocity - up * vertical;
			horizontal += (wish * speed - horizontal) * (1f - exp( -(onGround || swim ? 10f : 1.5f) * dt ));
			if ( swim ) { vertical += ((-1.35f - altitude) * 6f - vertical * 2.5f) * dt; onGround = false; }
			else
			{
				vertical -= 9.81f * dt;
				if ( onGround && sgKeyPressed( 32 ) > 0.5f ) { vertical = 4.6f; onGround = false; }
			}
			moved = horizontal.Length * dt;
			angle = moved / MathF.Max( body.SafeRadius() + altitude, 1f );
			travel = horizontal.Length > 0.00001f ? horizontal.Normal : heading;
			nextUp = up * cos( angle ) + travel * sin( angle );
			nextAltitude = altitude + vertical * dt;
			next = nextUp * (body.SafeRadius() + nextAltitude);
			if ( placed )
			{
				// Placed trees and large rocks are solid (the same root pivots as the visible meshes); caves keep the
				// walker out of their rock.
				var c = body.RelativeToChart( next );
				for ( int k = 0; k < SolidCount; k++ )
				{
					var solid = Solids[k];
					if ( c.y > solid.y + SolidHeights[k] || c.y + Isl.EyeHeight < solid.y ) continue;
					var dlt = new Vector2( c.x - solid.x, c.z - solid.z );
					float dd = dlt.Length;
					float radius = solid.w + 0.22f;
					if ( dd < radius && dd > 1e-4f ) { c.x = solid.x + dlt.x / dd * radius; c.z = solid.z + dlt.y / dd * radius; }
				}
				var sheltered = CaveShelter.ResolveMovement( c, Feet );
				if ( MathF.Abs( sheltered.y - c.y ) > 1e-5f ) vertical = 0f;
				// Traced walls (a city's buildings, every traced mesh): the step stops at the wall and slides along it.
				sheltered = TracedWalls( body.RelativeToChart( RelativeFeet ), sheltered );
				next = body.ChartToRelative( sheltered );
				var relative = next;
				nextUp = relative.Normal;
				nextAltitude = relative.Length - body.SafeRadius();
				// atan2 of the cross and dot products, never acos of the dot: next to 1 a float acos is 3.5e-4 rad (0.45 m
				// on a 1300 m body) for any step at all, which pumped the walk bob and the stride every tick (the walker shook).
				angle = atan( cross( up, nextUp ).Length, dot( up, nextUp ) );
				moved = angle * MathF.Max( body.SafeRadius() + altitude, 1f );
				var tangent = nextUp - up * dot( nextUp, up );
				if ( tangent.Length > 1e-7f ) travel = tangent.Normal;
			}
		}
		if ( !swim && g > MathF.Max( altitude, nextAltitude ) + 0.45f )
		{
			nextUp = up; moved = 0f; angle = 0f; horizontal = Vector3.Zero;
			g = ground;
		}
		if ( !swim && nextAltitude <= g ) { nextAltitude = g; vertical = 0f; onGround = true; }
		else if ( !swim && nextAltitude > g + 0.08f ) onGround = false;
		if ( !swim && onGround ) nextAltitude = g;
		var axis = cross( up, travel ).Normal;
		Heading = (heading * cos( angle ) + cross( axis, heading ) * sin( angle ) + axis * dot( axis, heading ) * (1f - cos( angle ))).Normal;
		var tangentVelocity = horizontal * cos( angle ) + cross( axis, horizontal ) * sin( angle );
		RelativeFeet = nextUp * (body.SafeRadius() + nextAltitude);
		CanonicalFeet = body.FromRelative( RelativeFeet );
		CanonicalVelocity = tangentVelocity + nextUp * vertical;
		Feet = body.RelativeToChart( RelativeFeet );
		Vel = body.DirectionToChart( Feet, CanonicalVelocity );
		var localHeading = body.DirectionToChart( Feet, Heading );
		Yaw = atan( localHeading.x, localHeading.z );
		OnGround = onGround;
		Swim += ((swim ? 1f : 0f) - Swim) * (1f - exp( -dt * 3f ));
		// footprints and the walk bob
		if ( onGround ) Bob += moved * 2.4f;
		Stride += onGround ? moved : 0f;
		bool sand = g > -0.3f && g < 5.5f;
		if ( Stride > (sgKeyDown( 16 ) ? 1.05f : 0.72f) && onGround )
		{
			Stride = 0f;
			var side = new Vector2( -MathF.Cos( Yaw ), MathF.Sin( Yaw ) ) * (Side == 0 ? -0.12f : 0.12f);
			if ( sand )
			{
				Stamp = new Vector4( Feet.x + side.x, Feet.z + side.y, Yaw, Side );
				StampTick = Time.Tick;
			}
			Side = 1 - Side;
		}
	}

	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;

	/// <summary>The solid props, in the scene's order (the order their pushes resolve in), when the list is due.</summary>
	/// <summary>
	/// The ground the ray scene holds under a chart point: a ray from a step's height above the feet straight down
	/// the local up, 40 m at most (a roof's edge finds the street). The height of the hit in the chart, or far below
	/// everything when nothing traced is there (the terrain and the decks decide then).
	/// </summary>
	public static float TracedGround( Vector3 chart, float feet )
	{
		if ( !Scene.RayTracing ) return -1e9f;
		var top = new Vector3( chart.x, feet + 0.45f, chart.z );
		var origin = Isl.ToSbox( PlanetSpace.ToWorld( top ) );
		var down = Isl.DirToSbox( -PlanetSpace.NormalToWorld( top, new Vector3( 0f, 1f, 0f ) ) );
		var hit = Scene.Trace( origin, down, 40f / Isl.Inch );
		return hit.Hit ? top.y - hit.Distance * Isl.Inch : -1e9f;
	}

	/// <summary>
	/// A step from one chart point to the next against the ray scene's walls: a hip-height ray along the step keeps
	/// the walker's radius off the first wall it meets and slides the rest of the step along that wall, twice over.
	/// </summary>
	static Vector3 TracedWalls( Vector3 from, Vector3 to )
	{
		if ( !Scene.RayTracing ) return to;
		float radius = 0.3f;
		var hip = new Vector3( from.x, from.y + 0.9f, from.z );
		var ex = PlanetSpace.DirectionToWorld( hip, new Vector3( 1f, 0f, 0f ) );
		var ez = PlanetSpace.DirectionToWorld( hip, new Vector3( 0f, 0f, 1f ) );
		var origin = Isl.ToSbox( PlanetSpace.ToWorld( hip ) );
		var step = new Vector2( to.x - from.x, to.z - from.z );
		var reached = Vector2.Zero;
		for ( int bounce = 0; bounce < 2; bounce++ )
		{
			float len = step.Length;
			if ( len < 1e-5f ) break;
			var dir = step / len;
			var world = Isl.DirToSbox( (ex * dir.x + ez * dir.y).Normal );
			var start = Isl.ToSbox( PlanetSpace.ToWorld( new Vector3( hip.x + reached.x, hip.y, hip.z + reached.y ) ) );
			var hit = Scene.Trace( start, world, (len + radius) / Isl.Inch );
			if ( !hit.Hit ) { reached += step; break; }
			float free = MathF.Max( hit.Distance * Isl.Inch - radius, 0f );
			reached += dir * free;
			var n = Isl.DirFromSbox( hit.Normal );
			var wall = new Vector2( dot( n, ex ), dot( n, ez ) );
			float wl = wall.Length;
			if ( wl < 1e-4f ) break;
			wall /= wl;
			var rest = step - dir * free;
			step = rest - wall * MathF.Min( dot( rest, wall ), 0f );
		}
		return new Vector3( from.x + reached.x, to.y, from.z + reached.y );
	}

	void GatherSolids()
	{
		int tick = Time.Tick;
		if ( SolidTick >= 0 && tick - SolidTick < (tick < 60 ? 1 : SolidRefresh) ) return;
		SolidTick = tick;
		int n = 0;
		foreach ( var prop in Scene.All<Prop>() )
		{
			if ( prop.CollisionRadius <= 0f || n >= MaxSolids ) continue;
			var basePos = Isl.FromSbox( prop.WorldPosition );
			Solids[n] = new Vector4( basePos, prop.CollisionRadius );
			SolidHeights[n] = prop.Height;
			n++;
		}
		SolidCount = n;
	}

	void GoTo( int view )
	{
		var body = PlanetSpace.SceneBody();
		if ( !body.IsValid() ) return;
		// Fixed compositions for Tidewatch Landing and the former shelter's camp props on its inland ridge.
		var p = StartXZ;
		var target = StartTarget;
		float pitch = -0.04f;
		if ( view == 1 ) { p = new Vector2( 62f, 78f ); target = new Vector2( 55f, 65f ); }
		else if ( view == 2 ) { p = new Vector2( -19.5f, -3f ); target = new Vector2( 76f, 50f ); pitch = -0.16f; }
		else if ( view == 3 ) { p = new Vector2( 118f, 57f ); target = new Vector2( 76f, 54f ); pitch = 0.1f; }
		else if ( view == 4 ) { p = new Vector2( 33f, 57f ); target = new Vector2( 15f, 43f ); pitch = 0.06f; }
		else if ( view == 5 ) { p = new Vector2( 48f, 60f ); target = new Vector2( 24f, 43f ); pitch = 0.02f; }
		else if ( view == 6 ) { p = new Vector2( 91f, 50f ); target = new Vector2( 62f, 68f ); }
		else if ( view == 7 ) { p = new Vector2( 19f, 42f ); target = new Vector2( 18f, 29f ); pitch = 0.08f; }
		else if ( view == 8 ) { p = new Vector2( 18f, 32f ); target = new Vector2( 18f, 27f ); pitch = 0.02f; }
		// All viewpoints use the shared outer ground or pier deck.
		float spawnHeight = 100f;
		Feet = new Vector3( p.x, MathF.Max( WalkableDeck.GroundOn( body, p, spawnHeight ), view == 0 ? StartHeight : -1.35f ), p.y );
		Vel = Vector3.Zero;
		var look = target - p;
		Yaw = MathF.Atan2( look.x, look.y );
		Pitch = pitch;
		OnGround = view != 3;
		Swim = view == 3 ? 1f : 0f;
		BodyId = body.BodyId;
		RelativeFeet = body.ChartToRelative( Feet );
		CanonicalFeet = body.FromRelative( RelativeFeet );
		Heading = body.DirectionToCanonical( Feet, new Vector3( sin( Yaw ), 0f, cos( Yaw ) ) ).Normal;
		CanonicalVelocity = Vector3.Zero;
		CanonicalReady = true;
	}

	/// <summary>The eye: on the walker's head with a little walk bob, or riding the waves while swimming.</summary>
	public Vector3 Eye()
	{
		var e = Feet + new Vector3( 0f, Isl.EyeHeight + (1f - Swim) * 0.035f * MathF.Sin( Bob * 2f ), 0f );
		if ( Swim > 0.01f )
		{
			var ocean = Scene.First<Ocean>();
			if ( ocean.IsValid() ) e.y = mix( e.y, ocean.WaterHeight( new Vector2( e.x, e.z ) ) + 0.32f, Swim );
		}
		return e;
	}

	protected override void OnUpdate()
	{
		var ship = Scene.First<IslandShip>();
		if ( ship.IsValid() && ship.Piloting ) return;
		if ( !CanonicalReady ) return;
		var body = PlanetSpace.FindBody( BodyId );
		if ( !body.IsValid() ) return;
		var radial = RelativeFeet.Normal;
		var eye = RelativeFeet + radial * (Eye().y - Feet.y);
		var f = Heading * cos( Pitch ) + radial * sin( Pitch );
		// Body-relative into the render world (the frame bends around the observed body: the walker's).
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), body.BodyId );
		var forward = PlanetSpace.BodyRelativeDirectionToWorldIn( frame, eye, f );
		var up = PlanetSpace.BodyRelativeDirectionToWorldIn( frame, eye, radial );
		Camera.Set( Isl.ToSbox( PlanetSpace.BodyRelativeToWorldIn( frame, eye ) ), PlanetSpace.CameraRotation( forward, up ), 72f, 0.5f, 4e10f );
	}
}
