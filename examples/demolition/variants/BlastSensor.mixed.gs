using static Sandbox.Gpu.Glsl;

/// <summary>
/// What the explosions do to ONE piece of the structure, worked out every tick while charges are going off. There is
/// one of these on every brick, block, column, slab and beam. It only uses its own fields, the clock and the keys, so
/// it can run on the CPU. This is the MIXED build: the blast maths below runs on the CPU, and the GPU side at the end
/// reports the rigid body to it (so the blast is worked out where physics has the piece) and shades the piece.
///
/// It reads the keys itself (1-6 arm or disarm a charge group, - and = change the delay, J K L set the blast detail,
/// Space detonates), knows the level's charges from its own properties, and each tick writes Impulse and Twist (what
/// the blast does to this piece now), Damage and Broken. BlastBody, always on the GPU, applies them to the rigid body.
///
/// The blast loading. Each of the piece's six faces is cut into Detail x Detail patches. For every patch and every
/// charge that is sounding, twice (the charge itself and its mirror image under the ground, which is how a hard ground
/// reflects a blast), the pressure pulse on the patch is worked out: it arrives after distance / 340 m/s, follows the
/// Friedlander waveform p(t) = P (1 - t/T) exp(-2 t/T) (a push for T, then a weaker suction), acts along the face's
/// normal by how squarely the face looks at the charge, and is integrated exactly over the tick. The patches add up
/// to a net impulse and to a twist about the centre: a piece hit off-centre tumbles. Scale: a charge of W kg gives a
/// patch at d metres Gain * W / (d^3 + 0.125) kPa s over the push. A game model: T is stretched to 0.2 s so that 60
/// ticks a second resolve it, nothing shields anything, and the piece is taken where it stood when the level began (a
/// CPU component does not see where physics moved its GameObject).
/// </summary>
[Title( "Blast Sensor" ), Category( "Demolition" ), Icon( "sensors" ), Order( 0 )]
public sealed class BlastSensor : MixedComponent
{
	/// <summary>The level's charge points: xyz where (inches), w = group * 100 + kilograms.</summary>
	[Property] public Vector4[] Charges { get; set; } = new Vector4[16];
	[Property] public int ChargeCount { get; set; } = 0;
	/// <summary>The groups armed when the level starts (bit g = group g).</summary>
	[Property] public int Armed { get; set; } = 1;
	/// <summary>Half the piece's size (inches, its own axes).</summary>
	[Property] public Vector3 Half { get; set; } = new Vector3( 10, 10, 10 );
	/// <summary>The height of the ground under the level (inches): the mirror for the reflected blast.</summary>
	[Property] public float Ground { get; set; } = 0;
	/// <summary>How much blast (kPa s on its hardest-hit face) breaks the piece.</summary>
	[Property] public float Strength { get; set; } = 3;
	[Property] public float Gain { get; set; } = 0.3f;

	[Cpu] public Vector3 Home;          // where the piece stood at the start (inches)
	[Cpu] public Rotation HomeTurn;     // and how it was turned
	[Cpu] public int Ticks;             // ticks lived: the sensor's own clock
	[Cpu] public int KeysWere;          // the keys held last tick, to see presses
	[Cpu] public int ArmedNow;          // the groups armed (bits)
	[Cpu] public int DelayTicks;        // ticks between one armed group and the next
	[Cpu] public int Detail;            // patches along each edge of a face: 2, 4 or 8
	[Cpu] public int FiredAt;           // the tick Space was pressed, 0 = not yet
	[Cpu] public Vector3 Impulse;       // what the blast does to the piece this tick (kg in/s)
	[Cpu] public Vector3 Twist;         // and how it turns it: the angular impulse about its centre (N m s)
	[Cpu] public float Damage;          // blast taken so far by the hardest-hit face (kPa s)
	[Cpu] public float Heat;            // 0..1: how hard it is being hit now (for shading)
	[Cpu] public int Broken;            // 1 once Damage reached Strength
	[Cpu] public int Work;              // pressure pulses worked out this tick (patches x charges x 2)

	// the antiderivative of the waveform (1 - x) exp(-2 x), x = time since arrival / T
	static float Pulse( float x ) => MathF.Exp( -2f * x ) * ( 2f * x - 1f ) * 0.25f;

	protected override void OnCpuStart()
	{
		Home = WorldPosition;
		HomeTurn = WorldRotation;
		ArmedNow = Armed;
		DelayTicks = 15;
		Detail = 4;
	}

	protected override void OnCpuFixedUpdate()
	{
		Ticks++;

		// ---- the keys: every sensor reads them, so every piece agrees on what was armed and when it went off
		int keys = 0;
		for ( int g = 0; g < 6; g++ )
			if ( sgKeyDown( 49 + g ) ) keys |= 1 << g;                       // 1..6
		if ( sgKeyDown( 187 ) || sgKeyDown( 190 ) ) keys |= 64;             // = or .
		if ( sgKeyDown( 189 ) || sgKeyDown( 188 ) ) keys |= 128;            // - or ,
		if ( sgKeyDown( 32 ) ) keys |= 256;                                 // Space
		int pressed = keys & ~KeysWere;
		KeysWere = keys;
		if ( FiredAt == 0 )
		{
			ArmedNow ^= pressed & 63;
			if ( ( pressed & 64 ) != 0 && DelayTicks < 120 ) DelayTicks += 3;
			if ( ( pressed & 128 ) != 0 && DelayTicks > 0 ) DelayTicks -= 3;
			if ( ( pressed & 256 ) != 0 && ArmedNow != 0 ) FiredAt = Ticks;
			if ( sgKeyDown( 74 ) ) Detail = 2;                                // J K L: the blast detail (4, 16 or 64 patches a face)
			if ( sgKeyDown( 75 ) ) Detail = 4;
			if ( sgKeyDown( 76 ) ) Detail = 8;
		}

		// ---- the blast on this piece, this tick
		var from = Reported != 0 ? BodyAt : Home;                            // where physics has the piece (reported by the GPU side)
		var turn = Reported != 0 ? BodyTurn : HomeTurn;                      // and how physics has turned it
		var push = new Vector3( 0, 0, 0 );                                   // N s
		var twist = new Vector3( 0, 0, 0 );                                  // N m s
		float taken = 0;
		int work = 0;
		if ( FiredAt != 0 )
		{
			// which charges are sounding here now: from the first patch the wave can reach to the end of the suction
			int age = Ticks - FiredAt;
			float reach = Half.Length;
			int sounding = 0;
			for ( int k = 0; k < ChargeCount; k++ )
			{
				var c = Charges[k];
				int group = (int)( c.w / 100f );
				if ( ( ( ArmedNow >> group ) & 1 ) != 0 )
				{
					int order = 0;                                           // armed groups go off in order, DelayTicks apart
					for ( int g = 0; g < group; g++ ) order += ( ArmedNow >> g ) & 1;
					float since = age - order * DelayTicks;
					float near = MathF.Max( ( from - new Vector3( c.x, c.y, c.z ) ).Length - reach, 0f );
					if ( since - near * 0.004482f > 0f && since - 1f < 48f ) sounding |= 1 << k;   // 0.004482 ticks an inch: 340 m/s
				}
			}
			if ( sounding != 0 )
			{
				var ex = turn * new Vector3( 1, 0, 0 );
				var ey = turn * new Vector3( 0, 1, 0 );
				var ez = turn * new Vector3( 0, 0, 1 );
				int n = Detail;
				for ( int face = 0; face < 6; face++ )
				{
					// the face: its outward normal, its centre, the two half edges that span it, a patch's area (m2)
					float sign = face % 2 == 0 ? 1f : -1f;
					var normal = ex * sign; var u = ey * Half.y; var v = ez * Half.z; float depth = Half.x;
					if ( face / 2 == 1 ) { normal = ey * sign; u = ez * Half.z; v = ex * Half.x; depth = Half.y; }
					if ( face / 2 == 2 ) { normal = ez * sign; u = ex * Half.x; v = ey * Half.y; depth = Half.z; }
					var centre = from + normal * depth;
					float patch = u.Length * v.Length * 4f * 0.00064516f / ( n * n );
					float load = 0;
					for ( int i = 0; i < n; i++ )
					{
						for ( int j = 0; j < n; j++ )
						{
							var p = centre + u * ( ( 2 * i + 1 ) / (float)n - 1f ) + v * ( ( 2 * j + 1 ) / (float)n - 1f );
							float onPatch = 0;                               // kPa s on this patch this tick, along the normal
							for ( int k = 0; k < ChargeCount; k++ )
							{
								if ( ( ( sounding >> k ) & 1 ) != 0 )
								{
									var c = Charges[k];
									int group = (int)( c.w / 100f );
									int order = 0;
									for ( int g = 0; g < group; g++ ) order += ( ArmedNow >> g ) & 1;
									float since = age - order * DelayTicks;
									float kg = c.w - group * 100f;
									for ( int image = 0; image < 2; image++ )
									{
										// the charge, then its mirror image under the ground
										var source = new Vector3( c.x, c.y, image == 0 ? c.z : 2f * Ground - c.z );
										var ray = p - source;
										float inches = MathF.Max( ray.Length, 0.5f );
										float facing = -( ray.x * normal.x + ray.y * normal.y + ray.z * normal.z ) / inches;
										float x1 = ( since - inches * 0.004482f ) / 12f;          // T is 12 ticks
										if ( facing > 0f && x1 > 0f )
										{
											float x0 = MathF.Max( x1 - 1f / 12f, 0f );
											float d = inches * 0.0254f;
											float whole = Gain * kg / ( d * d * d + 0.125f );     // kPa s over the push
											onPatch += whole * facing * ( Pulse( MathF.Min( x1, 4f ) ) - Pulse( MathF.Min( x0, 4f ) ) ) * 3.5232f;   // 1 / the push's share
										}
										work++;
									}
								}
							}
							var force = normal * ( -onPatch * 1000f * patch );       // N s on the patch, into the face
							push += force;
							var arm = ( p - from ) * 0.0254f;
							twist += new Vector3( arm.y * force.z - arm.z * force.y, arm.z * force.x - arm.x * force.z, arm.x * force.y - arm.y * force.x );
							load += onPatch;
						}
					}
					taken = MathF.Max( taken, load / ( n * n ) );
				}
			}
		}
		Twist = twist;
		Work = work;
		push *= 39.37f;                                                      // N s -> kg in/s
		Impulse = push;

		// ---- what the CPU side makes of the body's state: the hardest stop it has had, and whether it has come to rest
		if ( Reported != 0 )
		{
			Impact = MathF.Max( Impact, SpeedWas - BodySpeed );
			SpeedWas = BodySpeed;
			float gone = ( BodyAt - Home ).Length * 0.0254f;
			Landed = gone > 1f && BodySpeed < 0.05f ? 1 : 0;
		}
		Damage += taken;
		Heat = MathF.Max( Heat * 0.96f, MathF.Min( taken * 0.5f, 1f ) );
		if ( Damage >= Strength ) Broken = 1;
	}

	// ---- the GPU side. Physics runs on the GPU; this reports the piece's rigid body into fields the CPU side reads
	// (they reach it a frame or two late), and shades the piece by what the CPU side decided.
	[State] public Vector3 BodyAt;        // the body's position (inches)
	[State] public Rotation BodyTurn;     // and its rotation
	[State] public float BodySpeed;       // metres per second
	[State] public int Reported;          // 1 once the two above are real
	[Cpu] public float SpeedWas;
	[Cpu] public float Impact;            // the most speed it lost between two reports (m/s): how hard it landed
	[Cpu] public int Landed;              // 1: it is more than a metre from home and at rest

	protected override void OnFixedUpdate()
	{
		var body = Rigidbody;
		if ( !body.IsValid() ) return;
		BodyAt = body.Position;
		BodyTurn = body.Rotation;
		BodySpeed = body.Velocity.Length * 0.0254f;
		Reported = 1;
	}

	[Draw]
	Color Shade( in Surface s )
	{
		// scorched by the blast it took, glowing while it is being hit, dusty once it has landed hard
		float burnt = MathX.Clamp( Damage / MathF.Max( Strength, 0.01f ), 0f, 1f );
		float dust = MathX.Clamp( Impact / 12f, 0f, 1f ) * 0.5f;
		var albedo = Vector3.Lerp( s.Albedo, new Vector3( 0.06f, 0.05f, 0.05f ), burnt * 0.8f );
		albedo = Vector3.Lerp( albedo, new Vector3( 0.7f, 0.68f, 0.64f ), dust );
		var lit = Lighting.Standard( s with { Albedo = albedo } );
		return lit + new Color( 1f, 0.45f, 0.08f, 0 ) * ( Heat * 3f );
	}
}
