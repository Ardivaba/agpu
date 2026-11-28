using static Sandbox.Gpu.Glsl;

/// <summary>
/// The starfighter's cockpit charm: a Synty skull on a short chain under a suction cup on the canopy glass
/// (tools/cockpit-charm.mjs bakes Assets/ship/charm.bin). It swings to the gravity the pilot feels, g_app = g_local - a_ship,
/// in the ship's own frame: it hangs to the floor parked or hovering, swings against boost, braking and turns, rests on the
/// canopy roof upside down and drifts weightless in deep space. The ship's turn is carried by re-expressing the particles
/// in the new frame every tick (centrifugal, Euler and Coriolis effects come out of that for free).
/// XPBD in 6 small sub-steps a tick, all in registers: the chain's pivots (stiff, slightly compliant links) and a rigid
/// four-particle skull whose box corners meet the canopy glass's face planes as rigid-body contacts. The felt load is
/// bounded (2.5 g) and builds over 0.1 s, so boosts swing it like a weight, never flick it.
/// Metres in the ship frame: x right, y up, z forward, origin at the hull's origin. Lives on the starfighter's GameObject.
/// </summary>
[Title( "Cockpit Charm" ), Category( "Island" ), Icon( "toys" ), Order( -19 )]
public sealed class CockpitCharm : GpuComponent
{
	[Property] public DataTexture Data { get; set; } = "Assets/ship/charm.bin";
	/// <summary>Show the felt gravity (the charm's input) on screen: verification runs.</summary>
	[Property] public bool ShowDebug { get; set; }
	/// <summary>Off: no simulation, no draw (A/B cost runs).</summary>
	[Property] public bool Active { get; set; } = true;

	const int Links = 8;                  // matches charm.bin texel 3 (the chain's link count)
	const int Particles = Links + 4;      // pivots 0..Links (0 = the cup's knob), skull centre, face, side
	const int Substeps = 6;
	const int Iterations = 1;

	[Local, Size( 12 )] public Vector3[] Pos;       // this tick
	[Local, Size( 12 )] public Vector3[] Old;       // the last sub-step (Verlet)
	[Local, Size( 12 )] public Vector3[] TickPos;   // the last tick (render interpolation)
	[Local] public bool Ready;
	[Local] public int Calm;                        // ticks the charm has stayed still (asleep after 20)
	[Local] public Vector3 ShipVelocity;            // the ship's velocity last tick, canonical
	[Local] public Vector3 BaseVelocity;            // the same under the B/N multiplier
	[Local] public float Boost = 1f;                // the B/N multiplier last tick
	[Local] public Vector3 Accel;                   // the ship's acceleration, canonical, filtered
	[Local] public Vector3 Felt;                    // apparent gravity in the ship frame
	[Local] public float ClinkTime = -100f;
	[Local] public float ClinkGain;
	[Local] public float ClinkPitch = 1f;
	[Local] public float AudioClock;
	[Local] public float AudioLevel;

	// what the draw reads, interpolated in OnUpdate: per link its centre and loop axes, the skull's pivot and axes
	[Local, Size( 8 )] public Vector3[] LinkC;
	[Local, Size( 8 )] public Vector3[] LinkX;
	[Local, Size( 8 )] public Vector3[] LinkY;
	[Local] public Vector3 SkullP;
	[Local] public Vector3 SkullX;
	[Local] public Vector3 SkullY;
	[Local] public Vector3 SkullC;
	[Local] public Vector3 BoundC;
	[Local] public float BoundR;
	[Local] public bool Visible;
	// the draw's per-frame constants (OnUpdate): the pilot's eye and hull axes, the cup's frame, each mesh's base and root box
	[Local] public Vector3 Eye;
	[Local] public Vector3 EyeLocal;
	[Local] public Vector3 PoseForward;
	[Local] public Vector3 PoseUp;
	[Local] public Vector3 CupX;
	[Local] public Vector3 CupY;
	[Local] public Vector3 AnchorAt;
	[Local] public Vector3Int MeshStart;             // skull, link, cup
	[Local, Size( 3 )] public Vector3[] BoxLo;
	[Local, Size( 3 )] public Vector3[] BoxHi;
	[Local] public Vector4 LinkShape;                // half straight, bend radius, wire radius
	[Local] public Vector4 CupShape;                 // disc radius, height, stem radius, eyelet radius
	[Local] public Vector3 LinkColor;
	[Local] public Vector3 CupColor;
	// the cockpit's light on the charm, gathered once a frame (OnUpdate): sun in the ship frame, its colour, the sky fill, and
	// the radiance probes and flashes along the six ship axes (+x, -x, +y, -y, +z, -z), blended by the normal per pixel
	[Local] public Vector3 LightSun;
	[Local] public Vector3 LightColor;
	[Local] public Vector3 LightFill;
	[Local, Size( 6 )] public Vector4[] LightProbe;   // rgb probe, w how near the ground the probes take over
	[Local, Size( 6 )] public Vector3[] LightFlash;

	Vector4 Texel( int index ) => Data.Load( index & 2047, index >> 11 );
	Vector3 Anchor() => Texel( 1 ).yzw;
	Vector3 Knob() => Anchor() + Texel( 2 ).xyz * Texel( 4 ).w;

	/// <summary>The cup's frame: y along the glass normal (into the cockpit); x the ship's right made tangent to the glass.</summary>
	void CupFrame( out Vector3 x, out Vector3 y, out Vector3 z )
	{
		y = Texel( 2 ).xyz;
		x = (new Vector3( 1f, 0f, 0f ) - y * y.x).Normal;
		z = cross( x, y );
	}

	/// <summary>Turn r by the shortest rotation taking unit a to unit b (parallel transport: no twist added).</summary>
	static Vector3 Carry( Vector3 r, Vector3 a, Vector3 b )
	{
		float c = dot( a, b );
		if ( c < -0.999f ) return r;
		var v = cross( a, b );
		return r * c + cross( v, r ) + v * (dot( v, r ) / (1f + c));
	}

	static float InverseMass( int i ) => i == 0 ? 0f : i < Links ? 1f : i == Links + 1 ? 0.25f : 0.5f;

	/// <summary>XPBD distance constraint between two particles: compliance alpha (0 = rigid), its accumulated lambda, a bounded
	/// correction per pass.</summary>
	static float Xpbd( ref Vector3 a, ref Vector3 b, float wa, float wb, float rest, float lambda, float alpha )
	{
		var d = b - a;
		float len = d.Length;
		if ( len < 1e-7f || wa + wb <= 0f ) return lambda;
		var n = d / len;
		float delta = clamp( (-(len - rest) - alpha * lambda) / (wa + wb + alpha), -0.004f, 0.004f );
		a -= n * (delta * wa);
		b += n * (delta * wb);
		return lambda + delta;
	}

	/// <summary>A link pivot against one glass plane: pushed out (inelastic), with a little sliding friction.</summary>
	static void Contact( ref Vector3 p, ref Vector3 old, Vector4 plane, float radius, float h, ref float impact )
	{
		float depth = plane.w + radius - dot( plane.xyz, p );
		if ( depth <= 0f ) return;
		float vn = dot( p - old, plane.xyz );
		if ( vn < 0f ) impact = MathF.Max( impact, -vn / h );
		p += plane.xyz * depth;
		var v = p - old;
		old += (v - plane.xyz * dot( v, plane.xyz )) * MathF.Min( 8f * h, 1f );
	}

	/// <summary>The skull is a rigid tetrahedron (pivot, centre, face, side): any point of it is a fixed affine mix of the four.
	/// A corner in the glass is a contact on that mix, so the push turns the skull as a rigid body would, never spins it.</summary>
	static void SkullContact( ref Vector3 p, ref Vector3 po, ref Vector3 c, ref Vector3 co, ref Vector3 f, ref Vector3 fo, ref Vector3 s, ref Vector3 so,
		Vector4 plane, Vector3 corner, float hang, float face, float h, ref float impact )
	{
		float bs = corner.x / face, bp = 1f + corner.y / hang, bf = corner.z / face;
		float bc = 1f - bs - bp - bf;
		float depth = plane.w + 0.003f - dot( plane.xyz, p * bp + c * bc + f * bf + s * bs );
		if ( depth <= 0f ) return;
		const float wp = 0.5f, wc = 0.25f, wf = 0.5f, ws = 0.5f;
		float denominator = wp * bp * bp + wc * bc * bc + wf * bf * bf + ws * bs * bs;
		if ( denominator < 1e-6f ) return;
		var velocity = (p - po) * bp + (c - co) * bc + (f - fo) * bf + (s - so) * bs;
		float vn = dot( velocity, plane.xyz );
		if ( vn < 0f ) impact = MathF.Max( impact, -vn / h );
		var push = plane.xyz * (depth / denominator);
		p += push * (wp * bp);
		c += push * (wc * bc);
		f += push * (wf * bf);
		s += push * (ws * bs);
		// sliding friction at the corner, through the same weights
		var slow = (velocity - plane.xyz * vn) * (MathF.Min( 4f * h, 1f ) / denominator);
		po += slow * (wp * bp);
		co += slow * (wc * bc);
		fo += slow * (wf * bf);
		so += slow * (ws * bs);
	}

	/// <summary>Where the skull's face rests: the cup's back (towards the pilot) carried down the chain without twist and across
	/// the skull's hang. It follows the chain smoothly whichever way the load pulls (there is no direction to flip about).</summary>
	Vector3 FaceRest()
	{
		Vector3 cupX, cupY, cupZ;
		CupFrame( out cupX, out cupY, out cupZ );
		var reference = cupZ;
		var down = cupY;
		for ( int k = 0; k < Links; k++ )
		{
			var d = (Pos[k + 1] - Pos[k]).Normal;
			reference = Carry( reference, down, d );
			down = d;
		}
		var axis = (Pos[Links + 1] - Pos[Links]).Normal;
		reference = Carry( reference, down, axis );
		return (reference - axis * dot( reference, axis )).Normal;
	}

	void Reset( IslandShip ship )
	{
		var header = Texel( 3 );
		float pitch = header.x, hang = header.z, face = Texel( 4 ).x;
		var knob = Knob();
		for ( int i = 0; i <= Links; i++ ) Pos[i] = knob - new Vector3( 0f, pitch * i, 0f );
		Pos[Links + 1] = Pos[Links] - new Vector3( 0f, hang, 0f );
		Pos[Links + 2] = Pos[Links + 1] + FaceRest() * face;
		Pos[Links + 3] = Pos[Links + 1] + cross( new Vector3( 0f, 1f, 0f ), (Pos[Links + 2] - Pos[Links + 1]).Normal ) * face;
		for ( int i = 0; i < Particles; i++ )
		{
			Old[i] = Pos[i];
			TickPos[i] = Pos[i];
		}
		ShipVelocity = ship.Velocity;
		Boost = MathF.Max( ship.FastBoost, 1f );
		BaseVelocity = ship.Velocity / Boost;
		Accel = Vector3.Zero;
		Felt = new Vector3( 0f, -9.81f, 0f );
		Ready = true;
	}

	/// <summary>The felt gravity in the ship frame: the body's pull (the Sun's is cancelled by the orbit the ship is carried
	/// on) minus the ship's own acceleration from its velocity change this tick, bounded and built up over 0.1 s.</summary>
	Vector3 FeltGravity( IslandShip ship, float dt )
	{
		var gravity = Vector3.Zero;
		var body = ship.BodyObject.Get<PlanetBody>();
		if ( body.IsValid() )
		{
			var r = ship.FlightPosition - body.Center;
			float distance = MathF.Max( r.Length, body.SafeRadius() );
			gravity = -r.Normal * (9.81f * pow( body.SafeRadius() / distance, 2f ));
		}
		// Low over a world the flight carries its velocity round the (miniature) globe with the surface: that turn is the flat
		// presentation's, not a felt one, so last tick's velocities are carried the same way before differencing.
		var before = ShipVelocity;
		var baseBefore = BaseVelocity;
		if ( ship.Piloting && body.IsValid() && body.HasSurface )
		{
			var autopilot = GameObject.Get<WorldZShipAutopilot>();
			float flatAltitude = 160f, globeAltitude = 1000f;
			var planet = Scene.First<IslandPlanet>();
			if ( planet.IsValid() ) { flatAltitude = planet.FlatAltitude; globeAltitude = planet.GlobeAltitude; }
			float scale = SolarWorld.AltitudeScale( body );
			float assist = autopilot.IsValid() && autopilot.Engaged ? 0f
				: 1f - smoothstep( flatAltitude * scale, MathF.Max( globeAltitude, flatAltitude + 1f ) * scale, body.AltitudeAt( ship.FlightPosition ) );
			var n0 = (ship.PreviousPosition - body.Center).Normal;
			var n1 = (ship.FlightPosition - body.Center).Normal;
			var axis = cross( n0, n1 );
			float sine = axis.Length;
			if ( assist > 0f && sine > 1e-9f )
			{
				float angle = atan( sine, clamp( dot( n0, n1 ), -1f, 1f ) ) * assist;
				before = IslandShip.TransportFlightVector( before, axis / sine, cos( angle ), sin( angle ) );
				baseBefore = IslandShip.TransportFlightVector( baseBefore, axis / sine, cos( angle ), sin( angle ) );
			}
		}
		// B/N fast travel multiplies the velocity: the felt part is the thrust under it (the base velocity), plus one bounded
		// punch when the multiplier switches. A jump no hull could fly (a rebase, a body handover) is not felt at all.
		var velocity = ship.Velocity;
		float boost = MathF.Max( ship.FastBoost, 1f );
		var baseVelocity = velocity / boost;
		var accel = (baseVelocity - baseBefore) / dt;
		bool switched = abs( boost - Boost ) > 0.001f;
		if ( switched )
		{
			var punch = (velocity - before) / dt;
			if ( punch.Length > 1.2f * 9.81f ) punch *= 1.2f * 9.81f / punch.Length;
			accel += punch;
		}
		if ( !switched && (velocity - before).Length > 500f ) accel = Vector3.Zero;
		ShipVelocity = velocity;
		BaseVelocity = baseVelocity;
		Boost = boost;
		if ( accel.Length > 2.5f * 9.81f ) accel *= 2.5f * 9.81f / accel.Length;
		// a hull and a seat are not rigid: the felt load builds over a tenth of a second
		Accel = mix( Accel, accel, 1f - exp( -dt / 0.1f ) );
		return IslandShip.InFrame( gravity - Accel, ship.FlightForward, ship.FlightUp );
	}

	protected override void OnFixedUpdate()
	{
		var ship = GameObject.Get<IslandShip>();
		if ( !Active || !ship.IsValid() || !ship.Ready || Texel( 0 ).x < 3f ) return;
		if ( !Ready ) Reset( ship );
		float dt = MathF.Min( Time.Delta, 0.05f );
		if ( dt <= 0f ) return;
		for ( int i = 0; i < Particles; i++ ) TickPos[i] = Pos[i];

		// The ship turned from the previous frame to this one: a particle at rest in inertial space appears turned back. The same
		// Previous/Flight frames interpolate the cockpit's draw, so the charm and the canopy never disagree. A snap (landing
		// levels the ship) is a teleport, not a turn: the charm keeps its own pose then.
		var f0 = ship.PreviousForward;
		var u0 = ship.PreviousUp;
		var f1 = ship.FlightForward;
		var u1 = ship.FlightUp;
		float turn = MathF.Min( dot( f0, f1 ), dot( u0, u1 ) );
		bool turning = turn < 0.9999999f && turn > 0.98f;
		var felt = FeltGravity( ship, dt );
		var feltBefore = Felt;
		Felt = felt;
		float weight = felt.Length / 9.81f;
		// At rest (no turn, a steady load, nothing moving) the charm sleeps, as rigid bodies do: parked costs next to nothing.
		if ( !turning && (felt - feltBefore).Length < 0.002f && weight > 0.3f && Calm > 20 ) return;

		// The state works in registers for the tick: one read and one write of the component's arrays.
		var p = new Vector3[12];
		var o = new Vector3[12];
		for ( int i = 0; i < Particles; i++ )
		{
			p[i] = Pos[i];
			o[i] = Old[i];
		}
		if ( turning )
		{
			for ( int i = 1; i < Particles; i++ )
			{
				p[i] = IslandShip.InFrame( IslandShip.Frame( p[i], f0, u0 ), f1, u1 );
				o[i] = IslandShip.InFrame( IslandShip.Frame( o[i], f0, u0 ), f1, u1 );
			}
		}
		float twist = clamp( weight, 0f, 1.5f );
		// The cabin's ventilation: a slow, smooth draught of a few hundredths of a m/s^2, felt only when weightless (under gravity it
		// would move the charm a millimetre): it keeps the charm drifting and turning instead of freezing in mid-air.
		float now = Time.Now;
		var draught = new Vector3( sin( now * 0.31f ) + 0.6f * sin( now * 0.83f + 1.3f ), sin( now * 0.47f + 2.1f ) + 0.5f * sin( now * 1.07f ),
			sin( now * 0.23f + 0.7f ) + 0.6f * sin( now * 0.71f + 4.2f ) ) * (0.025f * (1f - smoothstep( 0.05f, 0.3f, weight )));

		// charm.bin's header and the glass planes: fetched once, all at once
		var t0 = Texel( 0 );
		var t1 = Texel( 1 );
		var t2 = Texel( 2 );
		var t3 = Texel( 3 );
		var t4 = Texel( 4 );
		float pitch = t3.x, hang = t3.z, face = t4.x, skullRadius = t3.w;
		float diagonal = sqrt( hang * hang + face * face );
		int planes = min( (int)(t1.x + 0.5f), 32 );
		int planeBase = (int)(t2.w + 0.5f);
		int root = (int)(t0.y + 0.5f);
		var lo = Texel( root + 1 ).xyz;
		var hi = Texel( root + 2 ).xyz;
		float linkRadius = t4.y * 0.75f;
		var knob = t1.yzw + t2.xyz * t4.w;
		var plane = new Vector4[32];
		for ( int k = 0; k < 32; k++ ) plane[k] = k < planes ? Texel( planeBase + k ) : new Vector4( 0f, 1f, 0f, -100f );

		// The skull's face rests towards the pilot: the cup's back carried down the chain without twist (as FaceRest).
		Vector3 cupX, cupY, cupZ;
		CupFrame( out cupX, out cupY, out cupZ );
		var reference = cupZ;
		var down = cupY;
		for ( int k = 0; k < Links; k++ )
		{
			var d = (p[k + 1] - p[k]).Normal;
			reference = Carry( reference, down, d );
			down = d;
		}
		var hangAxis = (p[Links + 1] - p[Links]).Normal;
		reference = Carry( reference, down, hangAxis );
		var restDirection = (reference - hangAxis * dot( reference, hangAxis )).Normal;

		// Broad phase: only the glass planes some particle can reach this tick (its clearance against its radius and travel).
		float travel = 0f;
		for ( int i = 1; i < Particles; i++ ) travel = MathF.Max( travel, (p[i] - o[i]).Length );
		float margin = 0.015f + travel * Substeps * 2f;
		int planeMask = 0;
		for ( int k = 0; k < 32; k++ )
		{
			float clearance = dot( plane[k].xyz, p[Links + 1] ) - plane[k].w - skullRadius;
			for ( int i = 1; i <= Links; i++ ) clearance = MathF.Min( clearance, dot( plane[k].xyz, p[i] ) - plane[k].w - linkRadius );
			if ( k < planes && clearance < margin ) planeMask |= 1 << k;
		}

		float h = dt / Substeps;
		float impact = 0f;
		float chainAlpha = 1e-8f / (h * h);
		for ( int s = 0; s < Loop.Rolled( Substeps ); s++ )
		{
			var g = mix( feltBefore, felt, (s + 1f) / Substeps );
			p[0] = knob;
			o[0] = knob;
			for ( int i = 1; i < Particles; i++ )
			{
				// the cabin's air (it moves with the ship) and the chain's own friction
				float keep = 1f - (i < Links ? 1.2f : 0.5f) * h;
				var v = (p[i] - o[i]) * keep;
				o[i] = p[i];
				p[i] += v + (g + (i > Links ? draught * 2f : draught)) * (h * h);
			}
			// the skull turning about its pivot loses a little to the air and the strap's hinge
			var pivotStep = p[Links] - o[Links];
			p[Links + 1] -= (p[Links + 1] - o[Links + 1] - pivotStep) * (4f * h);
			p[Links + 2] -= (p[Links + 2] - o[Links + 2] - pivotStep) * (8f * h);
			p[Links + 3] -= (p[Links + 3] - o[Links + 3] - pivotStep) * (8f * h);
			// the chain's twist turns the face back towards the pilot, as strongly as the skull is pulled down
			var rest = p[Links + 1] + restDirection * face;
			p[Links + 2] += (rest - p[Links + 2]) * (1.2f * twist * h);

			var lambda = new float[14];
			for ( int it = 0; it < Iterations; it++ )
			{
				for ( int i = 1; i <= Links; i++ ) lambda[i - 1] = Xpbd( ref p[i - 1], ref p[i], InverseMass( i - 1 ), InverseMass( i ), pitch, lambda[i - 1], chainAlpha );
				// the rigid skull: its tetrahedron's six edges
				lambda[8] = Xpbd( ref p[Links], ref p[Links + 1], 0.5f, 0.25f, hang, lambda[8], 0f );
				lambda[9] = Xpbd( ref p[Links + 1], ref p[Links + 2], 0.25f, 0.5f, face, lambda[9], 0f );
				lambda[10] = Xpbd( ref p[Links + 1], ref p[Links + 3], 0.25f, 0.5f, face, lambda[10], 0f );
				lambda[11] = Xpbd( ref p[Links], ref p[Links + 2], 0.5f, 0.5f, diagonal, lambda[11], 0f );
				lambda[12] = Xpbd( ref p[Links], ref p[Links + 3], 0.5f, 0.5f, diagonal, lambda[12], 0f );
				lambda[13] = Xpbd( ref p[Links + 2], ref p[Links + 3], 0.5f, 0.5f, face * 1.41421356f, lambda[13], 0f );
			}

			if ( planeMask != 0 )
			{
				var y = (p[Links] - p[Links + 1]).Normal;
				var z = p[Links + 2] - p[Links + 1];
				z = (z - y * dot( z, y )).Normal;
				var x = cross( y, z );
				for ( int k = 0; k < Loop.Rolled( 32 ); k++ )
				{
					if ( ((planeMask >> k) & 1) == 0 ) continue;
					var glass = plane[k];
					for ( int i = 1; i <= Links; i++ ) Contact( ref p[i], ref o[i], glass, linkRadius, h, ref impact );
					var n = new Vector3( dot( glass.xyz, x ), dot( glass.xyz, y ), dot( glass.xyz, z ) );
					var corner = new Vector3( n.x > 0f ? lo.x : hi.x, n.y > 0f ? lo.y : hi.y, n.z > 0f ? lo.z : hi.z );
					SkullContact( ref p[Links], ref o[Links], ref p[Links + 1], ref o[Links + 1], ref p[Links + 2], ref o[Links + 2], ref p[Links + 3], ref o[Links + 3],
						glass, corner, hang, face, h, ref impact );
				}
			}
		}
		float moved = 0f;
		for ( int i = 0; i < Particles; i++ )
		{
			moved = MathF.Max( moved, (p[i] - Pos[i]).Length );
			Pos[i] = p[i];
			Old[i] = o[i];
		}
		Calm = moved < 2e-5f ? Calm + 1 : 0;
		if ( impact > 0.25f && Time.Now - ClinkTime > 0.07f )
		{
			ClinkTime = Time.Now;
			ClinkGain = clamp( (impact - 0.25f) * 0.8f, 0.05f, 1f );
			ClinkPitch = 0.85f + 0.3f * Random.Float( Random.Hash( (uint)Time.Tick, 21u ) );
		}
	}

	/// <summary>The frame's pose of every link and of the skull, between the last two ticks (the cockpit's own interpolation).</summary>
	protected override void OnUpdate()
	{
		var ship = GameObject.Get<IslandShip>();
		Visible = Active && Ready && ship.IsValid() && ship.Piloting && ship.Blend < 0.5f;
		AudioClock = Time.Now;
		AudioLevel = ship.IsValid() && ship.Piloting ? 1f - ship.Blend : 0f;
		if ( !Ready ) return;
		float a = Math.Clamp( Time.TickAlpha, 0f, 1f );
		Vector3 cupX, cupY, cupZ;
		CupFrame( out cupX, out cupY, out cupZ );
		var pivot = mix( TickPos[Links], Pos[Links], a );
		var centre = mix( TickPos[Links + 1], Pos[Links + 1], a );
		var facePoint = mix( TickPos[Links + 2], Pos[Links + 2], a );
		var y = (pivot - centre).Normal;
		var z = facePoint - centre;
		z = (z - y * dot( z, y )).Normal;
		SkullP = pivot;
		SkullY = y;
		SkullX = cross( y, z );
		SkullC = centre;
		var lo = pivot;
		var hi = pivot;
		var previous = mix( TickPos[0], Pos[0], a );
		var reference = cupX;
		var down = cupY;
		for ( int k = 0; k < Links; k++ )
		{
			var next = mix( TickPos[k + 1], Pos[k + 1], a );
			var axis = (previous - next).Normal;
			// the cup's plane carried down the chain without twist (never flips), every other link a quarter turn
			reference = Carry( reference, down, -axis );
			down = -axis;
			var x = (reference - axis * dot( reference, axis )).Normal;
			if ( (k & 1) == 1 ) x = cross( axis, x );
			LinkC[k] = (previous + next) * 0.5f;
			LinkX[k] = x;
			LinkY[k] = axis;
			lo = min( lo, LinkC[k] );
			hi = max( hi, LinkC[k] );
			previous = next;
		}
		lo = min( min( lo, centre ), Anchor() );
		hi = max( max( hi, centre ), Anchor() );
		BoundC = (lo + hi) * 0.5f;
		BoundR = (hi - lo).Length * 0.5f + Texel( 3 ).w + 0.03f;
		if ( Visible )
		{
			GatherLight( ship );
			var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), ship.RenderBodyId );
			PoseForward = PlanetSpace.CanonicalDirectionToWorldIn( frame, ship.DisplayPosition, ship.DisplayForward ).Normal;
			PoseUp = PlanetSpace.CanonicalDirectionToWorldIn( frame, ship.DisplayPosition, ship.DisplayUp ).Normal;
			Eye = ship.CameraEye;
			EyeLocal = ship.CameraLocal * IslandShip.ModelMetres;
			CupX = cupX;
			CupY = cupY;
			AnchorAt = Anchor();
			var directory = Texel( 0 );
			MeshStart = new Vector3Int( (int)(directory.y + 0.5f), (int)(directory.z + 0.5f), (int)(directory.w + 0.5f) );
			for ( int m = 0; m < 3; m++ )
			{
				int start = m == 0 ? MeshStart.x : m == 1 ? MeshStart.y : MeshStart.z;
				BoxLo[m] = Texel( start + 1 ).xyz;
				BoxHi[m] = Texel( start + 2 ).xyz;
			}
			LinkShape = Texel( 5 );
			CupShape = Texel( 6 );
			int linkTri = MeshStart.y + (int)(Texel( MeshStart.y ).y + 0.5f);
			LinkColor = new Vector3( Texel( linkTri ).w, Texel( linkTri + 1 ).w, Texel( linkTri + 2 ).w );
			int cupTri = MeshStart.z + (int)(Texel( MeshStart.z ).y + 0.5f);
			CupColor = new Vector3( Texel( cupTri ).w, Texel( cupTri + 1 ).w, Texel( cupTri + 2 ).w );
		}
		if ( ShowDebug && ship.IsValid() )
		{
			Ui.Begin();
			var style = UiStyle.Text with { FontSize = 26f, FontColor = new Color( 0.75f, 0.95f, 0.87f ), TextAlign = TextAlign.MiddleLeft };
			Ui.Text( new Rect( 20f, 20f, Ui.Screen.Width - 40f, 30f ), $"felt {Felt.Length / 9.81f:0.000} g  ({Felt.x:0.00}, {Felt.y:0.00}, {Felt.z:0.00})   altitude {ship.Altitude:0} m   {ship.Velocity.Length:0} m/s", style );
			Ui.End();
		}
	}

	/// <summary>The cockpit's light at the charm, once a frame: what ShipMesh.gs's ShadeSurface reads per pixel.</summary>
	void GatherLight( IslandShip ship )
	{
		var e = Weather.Read();
		var frame = PlanetSpace.FrameForBody( PlanetSpace.Frame(), ship.RenderBodyId );
		var position = PlanetSpace.CanonicalToWorldIn( frame, ship.DisplayPosition );
		var forward = PlanetSpace.CanonicalDirectionToWorldIn( frame, ship.DisplayPosition, ship.DisplayForward ).Normal;
		var up = PlanetSpace.CanonicalDirectionToWorldIn( frame, ship.DisplayPosition, ship.DisplayUp ).Normal;
		var body = ship.BodyObject.Get<PlanetBody>();
		var chart = body.ToChart( ship.DisplayPosition );
		LightSun = IslandShip.InFrame( PlanetSpace.CanonicalDirectionToWorldIn( frame, ship.DisplayPosition, PlanetSpace.CanonicalSunDirection ), forward, up );
		LightColor = Light.SunColor( e ) * (0.7f * ship.SolarVisibility);
		float atmosphere = 1f - smoothstep( 120f, 650f, chart.y );
		LightFill = mix( new Vector3( 0.006f, 0.009f, 0.016f ),
			mix( new Vector3( 0.14f, 0.18f, 0.24f ), new Vector3( 0.018f, 0.029f, 0.05f ), MathF.Max( e.Night, 1f - ship.SolarVisibility ) ), atmosphere );
		var world = position + IslandShip.Frame( SkullC, forward, up );
		for ( int k = 0; k < 6; k++ )
		{
			float sign = (k & 1) == 0 ? 1f : -1f;
			var axis = k < 2 ? new Vector3( sign, 0f, 0f ) : k < 4 ? new Vector3( 0f, sign, 0f ) : new Vector3( 0f, 0f, sign );
			var worldNormal = IslandShip.Frame( axis, forward, up ).Normal;
			Vector3 probe;
			// a few metres out along the normal, as the hull does: the probes inside the island's proxy of the hull are dark
			float near = Gi.AmbientOnBody( e, body, PlanetSpace.WorldToCanonicalIn( frame, world + worldNormal * 3f ),
				PlanetSpace.WorldDirectionToCanonicalIn( frame, world, worldNormal ).Normal, out probe );
			near = MathF.Max( near, 0f );
			LightProbe[k] = new Vector4( probe * near, near );
			LightFlash[k] = NuclearWarhead.IrradianceOn( ship.RenderBodyId, world, worldNormal );
		}
	}

	// ---- drawing: the pilot's own view traces the cup, the links and the skull (BVHs in charm.bin, each in its own frame)

	/// <summary>The nearest triangle of one charm.bin mesh before limit (metres, the mesh's frame): ShipMesh.gs's MeshHit.</summary>
	float MeshHit( int start, Vector3 origin, Vector3 direction, float limit, out int triangle )
	{
		triangle = -1;
		var header = Texel( start );
		float b = dot( origin, direction );
		float h = b * b - (dot( origin, origin ) - header.z * header.z);
		if ( h < 0f ) return -1f;
		h = sqrt( h );
		if ( -b + h < 0f || -b - h >= limit ) return -1f;
		int nodes = (int)(header.x + 0.5f);
		int triangles = start + (int)(header.y + 0.5f);
		var inverse = 1f / new Vector3( abs( direction.x ) > 1e-8f ? direction.x : 1e-8f, abs( direction.y ) > 1e-8f ? direction.y : 1e-8f, abs( direction.z ) > 1e-8f ? direction.z : 1e-8f );
		float best = limit;
		int node = 0;
		int nodeTrips = 1;   // raised by the first step: a runtime trip count, never unrolled
		for ( int step = 0; step < nodeTrips; step++ )
		{
			nodeTrips = 1024;
			if ( node >= nodes ) break;
			var a = Texel( start + 1 + 2 * node );
			var c = Texel( start + 2 + 2 * node );
			var ta = (a.xyz - origin) * inverse;
			var tb = (c.xyz - origin) * inverse;
			var near = min( ta, tb );
			var far = max( ta, tb );
			float tn = MathF.Max( MathF.Max( near.x, near.y ), MathF.Max( near.z, 0f ) );
			float tf = MathF.Min( MathF.Min( far.x, far.y ), far.z );
			if ( tf < tn || tn > best ) { node = (int)(a.w + 0.5f); continue; }
			if ( c.w >= 0f )
			{
				int packed = (int)(c.w + 0.5f);
				int first = packed / 16;
				int count = min( packed - first * 16, 8 );
				for ( int k = 0; k < count; k++ )
				{
					int ti = triangles + 3 * (first + k);
					var v0 = Texel( ti ).xyz;
					var e1 = Texel( ti + 1 ).xyz;
					var e2 = Texel( ti + 2 ).xyz;
					var pv = cross( direction, e2 );
					float det = dot( e1, pv );
					if ( abs( det ) < 1e-14f ) continue;
					var tv = origin - v0;
					float u = dot( tv, pv ) / det;
					if ( u < 0f || u > 1f ) continue;
					var q = cross( tv, e1 );
					float v = dot( direction, q ) / det;
					if ( v < 0f || u + v > 1f ) continue;
					float t = dot( e2, q ) / det;
					if ( t > 1e-6f && t < best ) { best = t; triangle = ti; }
				}
			}
			node++;
		}
		return triangle < 0 ? -1f : best;
	}

	/// <summary>A link: a smooth oval ring in its own frame (loop in xy, long axis y), exact distance.</summary>
	static float LinkDistance( Vector3 p, Vector4 shape )
	{
		float y = MathF.Max( abs( p.y ) - shape.x, 0f );
		float r = sqrt( p.x * p.x + y * y ) - shape.y;
		return sqrt( r * r + p.z * p.z ) - shape.z;
	}

	/// <summary>The suction cup in its frame (axis y off the glass): a rubber disc tapering into a stem, an eyelet on top.</summary>
	static float CupDistance( Vector3 p, Vector4 shape )
	{
		float radial = sqrt( p.x * p.x + p.z * p.z );
		// the disc: a capped cone from the full radius on the glass to the stem's foot (iq's capped cone)
		float h = shape.y * 0.18f, r1 = shape.x, r2 = shape.z * 1.35f;
		var q = new Vector2( radial, p.y - h );
		var k1 = new Vector2( r2, h );
		var k2 = new Vector2( r2 - r1, 2f * h );
		var ca = new Vector2( q.x - MathF.Min( q.x, q.y < 0f ? r1 : r2 ), abs( q.y ) - h );
		var cb = q - k1 + k2 * clamp( dot( k1 - q, k2 ) / dot( k2, k2 ), 0f, 1f );
		float disc = (cb.x < 0f && ca.y < 0f ? -1f : 1f) * sqrt( MathF.Min( dot( ca, ca ), dot( cb, cb ) ) );
		// the stem and its eyelet
		float stem = MathF.Max( radial - shape.z, abs( p.y - shape.y * 0.55f ) - shape.y * 0.4f );
		float eyelet = (p - new Vector3( 0f, shape.y - shape.w, 0f )).Length - shape.w;
		return MathF.Min( disc - 0.0006f, MathF.Min( stem, eyelet ) );
	}

	/// <summary>The charm along a ray (ship metres): distance or -1, with the hit's albedo, normal (ship frame) and shine.</summary>
	float Trace( Vector3 o, Vector3 d, float limit, out Vector3 albedo, out Vector3 normal, out float shine )
	{
		albedo = Vector3.Zero;
		normal = Vector3.Zero;
		shine = 0f;
		var oc = o - BoundC;
		float b = dot( oc, d );
		float disc = b * b - (dot( oc, oc ) - BoundR * BoundR);
		if ( disc < 0f || -b + sqrt( disc ) < 0f || -b - sqrt( disc ) >= limit ) return -1f;
		float best = limit;
		int triangle = -1;
		int kind = -1;                  // 0 the skull's triangle, 1 a link, 2 the cup
		var smooth = Vector3.Zero;
		var bx = Vector3.Zero;
		var by = Vector3.Zero;
		// One traversal call site for all ten parts (the cup, the links, the skull): a small shader, many pixels in flight. Each
		// part's ray first meets its mesh's root box in arithmetic alone; only a ray into that box reads the BVH.
		for ( int part = 0; part < Loop.Rolled( Links + 2 ); part++ )
		{
			bool cup = part == 0, skull = part > Links;
			int m = cup ? 2 : skull ? 0 : 1;
			int k = clamp( part - 1, 0, Links - 1 );
			var at = cup ? AnchorAt : skull ? SkullP : LinkC[k];
			var x = cup ? CupX : skull ? SkullX : LinkX[k];
			var y = cup ? CupY : skull ? SkullY : LinkY[k];
			var z = cross( x, y );
			var r = o - at;
			var lo = new Vector3( dot( r, x ), dot( r, y ), dot( r, z ) );
			var ld = new Vector3( dot( d, x ), dot( d, y ), dot( d, z ) );
			var inverse = 1f / new Vector3( abs( ld.x ) > 1e-8f ? ld.x : 1e-8f, abs( ld.y ) > 1e-8f ? ld.y : 1e-8f, abs( ld.z ) > 1e-8f ? ld.z : 1e-8f );
			var ta = (BoxLo[m] - lo) * inverse;
			var tb = (BoxHi[m] - lo) * inverse;
			var near = min( ta, tb );
			var far = max( ta, tb );
			float enter = MathF.Max( MathF.Max( near.x, near.y ), MathF.Max( near.z, 0f ) );
			if ( MathF.Min( MathF.Min( far.x, far.y ), far.z ) < enter || enter > best ) continue;
			if ( skull )
			{
				int tri;
				float t = MeshHit( MeshStart.x, lo, ld, best, out tri );
				if ( t < 0f ) continue;
				best = t;
				triangle = tri;
				bx = x;
				by = y;
				shine = 0.25f;
				kind = 0;
				continue;
			}
			// the chain's links and the cup are smooth solids: sphere-traced through their box, arithmetic only
			float exit = MathF.Min( MathF.Min( MathF.Min( far.x, far.y ), far.z ), best );
			float march = enter;
			for ( int step = 0; step < Loop.Rolled( 20 ); step++ )
			{
				var at3 = lo + ld * march;
				float dist = cup ? CupDistance( at3, CupShape ) : LinkDistance( at3, LinkShape );
				if ( dist < 0.0002f )
				{
					// the surface normal from the field's gradient, back in the ship frame
					var ex = new Vector3( 0.0002f, 0f, 0f );
					var ey = new Vector3( 0f, 0.0002f, 0f );
					var ez = new Vector3( 0f, 0f, 0.0002f );
					var g = cup
						? new Vector3( CupDistance( at3 + ex, CupShape ) - CupDistance( at3 - ex, CupShape ), CupDistance( at3 + ey, CupShape ) - CupDistance( at3 - ey, CupShape ), CupDistance( at3 + ez, CupShape ) - CupDistance( at3 - ez, CupShape ) )
						: new Vector3( LinkDistance( at3 + ex, LinkShape ) - LinkDistance( at3 - ex, LinkShape ), LinkDistance( at3 + ey, LinkShape ) - LinkDistance( at3 - ey, LinkShape ), LinkDistance( at3 + ez, LinkShape ) - LinkDistance( at3 - ez, LinkShape ) );
					smooth = (x * g.x + y * g.y + z * g.z).Normal;
					best = march;
					kind = cup ? 2 : 1;
					shine = cup ? 0.15f : 1f;
					break;
				}
				march += dist;
				if ( march > exit ) break;
			}
		}
		if ( kind < 0 ) return -1f;
		if ( kind > 0 )
		{
			albedo = kind == 1 ? LinkColor : CupColor;
			normal = dot( smooth, d ) > 0f ? -smooth : smooth;
			return best;
		}
		var t0 = Texel( triangle );
		var t1 = Texel( triangle + 1 );
		var t2 = Texel( triangle + 2 );
		albedo = new Vector3( t0.w, t1.w, t2.w );
		var n = cross( t1.xyz, t2.xyz ).Normal;
		normal = (bx * n.x + by * n.y + cross( bx, by ) * n.z).Normal;
		if ( dot( normal, d ) > 0f ) normal = -normal;
		return best;
	}

	// Ten boxes about the pilot's eye: the cup, each link, the skull. Every other view and pixel skips the charm entirely.
	protected override bool TraceBounds( int part, out Vector3 mins, out Vector3 maxs )
	{
		mins = Vector3.Zero;
		maxs = Vector3.Zero;
		if ( part > Links + 1 || !Visible ) return false;
		var centre = part == 0 ? AnchorAt : part <= Links ? LinkC[part - 1] : SkullC;
		float radius = part == 0 ? Texel( 4 ).w * 1.5f : part <= Links ? Texel( MeshStart.y ).z : Texel( 3 ).w;
		// the hull where the pilot's own view traces it from: placed where the camera puts it
		var position = Isl.FromSbox( Render.CameraPosition ) - IslandShip.Frame( EyeLocal, PoseForward, PoseUp );
		var world = position + IslandShip.Frame( centre, PoseForward, PoseUp );
		var reach = new Vector3( radius + 0.003f, radius + 0.003f, radius + 0.003f );
		var lo = Isl.ToSbox( world - reach );
		var hi = Isl.ToSbox( world + reach );
		mins = min( lo, hi );
		maxs = max( lo, hi );
		return true;
	}

	protected override bool OnRenderPixel( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( !Visible || Render.Unrolled || Render.RayLevel != 0 ) return false;
		var ro = Isl.FromSbox( ray.Position );
		if ( (ro - Eye).Length >= 0.5f ) return false;
		var direction = IslandShip.InFrame( Isl.DirFromSbox( ray.Forward ), PoseForward, PoseUp );
		var origin = EyeLocal;
		Vector3 albedo, normal;
		float shine;
		float t = Trace( origin, direction, hitT * Isl.Inch, out albedo, out normal, out shine );
		if ( t < 0f ) return false;
		// the cockpit's own lighting (ShipMesh.gs ShadeSurface), its probes and flashes gathered along the six axes
		var w = normal * normal;
		int ix = normal.x > 0f ? 0 : 1, iy = normal.y > 0f ? 2 : 3, iz = normal.z > 0f ? 4 : 5;
		var probe = LightProbe[ix] * w.x + LightProbe[iy] * w.y + LightProbe[iz] * w.z;
		var flash = LightFlash[ix] * w.x + LightFlash[iy] * w.y + LightFlash[iz] * w.z;
		float diffuse = MathF.Max( dot( normal, LightSun ), 0f );
		float specular = pow( MathF.Max( dot( normal, (LightSun - direction).Normal ), 0f ), mix( 30f, 90f, shine ) ) * mix( 0.12f, 1.6f, shine );
		var fill = LightFill * (0.65f + 0.35f * normal.y) + LightFill * 0.5f * MathF.Max( dot( normal, -direction ), 0f );
		if ( probe.w > 0f ) fill = mix( fill, probe.xyz / probe.w, probe.w );
		color = albedo * (diffuse * LightColor + fill + flash / 3.14159265f) + specular * LightColor;
		hitT = t / Isl.Inch;
		return true;
	}

	// ---- sound: a hit on the glass rings the chain and knocks the skull (procedural, this machine's cockpit only)
	protected override Vector2 OnAudio( float t )
	{
		if ( AudioLevel <= 0f ) return Vector2.Zero;
		float age = AudioClock - ClinkTime;
		if ( age < 0f || age > 0.6f ) return Vector2.Zero;
		float pitch = ClinkPitch;
		const float tau = 6.2831853f;
		float ring = MathF.Sin( tau * 2350f * pitch * age ) * MathF.Exp( -age * 38f )
			+ 0.6f * MathF.Sin( tau * 3710f * pitch * age ) * MathF.Exp( -age * 52f )
			+ 0.35f * MathF.Sin( tau * 5930f * pitch * age ) * MathF.Exp( -age * 70f );
		float knock = MathF.Sin( tau * 820f * pitch * age ) * MathF.Exp( -age * 45f );
		float click = Audio.Noise() * MathF.Exp( -age * 400f );
		float s = (ring * 0.45f + knock * 0.8f + click * 0.5f) * ClinkGain * 0.3f * AudioLevel;
		// it hangs a little right of the pilot
		return new Vector2( s * 0.8f, s );
	}
}
