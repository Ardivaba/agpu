// Weapons: bolts, missiles and flares flying, what they hit, the seeker (see Weapons.gs).

using static Sandbox.Gpu.Glsl;

public sealed partial class Weapons
{
	// ---------------------------------------------------------------- moving through space and the throat

	/// <summary>A body at a scene point with scene vectors: in a mouth's sphere, in that wormhole's coordinates.</summary>
	static Flyer Launch( Vector3 pos, Vector3 vel, Vector3 fwd, Vector3 up )
	{
		var b = new Flyer();
		b.State = 1;
		b.P = pos;
		b.V = vel;
		b.F = fwd.Normal;
		b.U = (up - b.F * up.Dot( b.F )).Normal;
		return Enter( b );
	}

	/// <summary>Into a mouth's sphere: measured from it from now on, in its coordinates.</summary>
	static Flyer Enter( Flyer b )
	{
		uint th, ex;
		float l;
		Vector3 n;
		if ( b.State == 1 && Rg.rgEnterThroat( b.P, out th, out ex, out l, out n ) )
		{
			b.Th = th;
			b.Ex = ex;
			b.L = l;
			b.N = n;
			b.V = Rg.rgWorldToRep( th, ex, b.V, l, n );
			b.F = Rg.rgWorldToRep( th, ex, b.F, l, n );
			b.U = Rg.rgWorldToRep( th, ex, b.U, l, n );
			b.State = 2;
		}
		return b;
	}

	/// <summary>On for dt: straight in space, along the throat's curved space through a mouth (carrying its frame and
	/// velocity, in steps of at most 3 units), and out of the other mouth back into the scene there.</summary>
	static Flyer Fly( Flyer b, float dt )
	{
		float left = dt;
		for ( int pass = 0; pass < 24 && left > 0 && b.State > 0 && b.State < 3; pass++ )
		{
			if ( b.State == 1 )
			{
				b.P += b.V * (left * UNIT);
				left = 0;
				b = Enter( b );
			}
			else
			{
				float h = MathF.Min( left, 3 / MathF.Max( b.V.Length, 1e-3f ) );
				left -= h;
				Rg.wMoveThrough( ref b.L, ref b.N, ref b.F, ref b.U, ref b.V, b.V * h, 8 );
				b.F = b.F.Normal;
				b.U = (b.U - b.F * b.U.Dot( b.F )).Normal;
				b.P = Rg.rgThroatPoint( b.Th, b.Ex, b.L, b.N );
				if ( MathF.Abs( b.L ) > Rg.L_ESC )
				{
					// out of a mouth: on in the scene there
					b = ToWorld( b );
					b.State = 1;
				}
			}
		}
		return b;
	}

	/// <summary>The body's velocity and frame as scene vectors (where it is in a throat too).</summary>
	static Flyer ToWorld( Flyer b )
	{
		if ( b.State != 2 ) return b;
		b.V = Rg.rgRepToWorld( b.Th, b.Ex, b.V, b.L, b.N );
		b.F = Rg.rgRepToWorld( b.Th, b.Ex, b.F, b.L, b.N );
		b.U = Rg.rgRepToWorld( b.Th, b.Ex, b.U, b.L, b.N );
		b.P = Rg.rgThroatPoint( b.Th, b.Ex, b.L, b.N );
		return b;
	}

	Flyer LoadBolt( int k )
	{
		var b = new Flyer();
		b.P = BoltP[k].xyz;
		b.L = BoltP[k].w;
		b.N = BoltN[k].xyz;
		b.V = BoltV[k].xyz;
		b.State = (int)(BoltV[k].w + 0.5f);
		b.F = BoltF[k].xyz;
		b.U = b.F.Perpendicular;
		b.Th = BoltTh[k];
		b.Ex = BoltEx[k];
		return b;
	}

	void StoreBolt( int k, Flyer b, float born )
	{
		BoltP[k] = new Vector4( b.P, b.L );
		BoltN[k] = new Vector4( b.N, born );
		BoltV[k] = new Vector4( b.V, b.State );
		BoltF[k] = new Vector4( b.F, 0 );
		BoltTh[k] = b.Th;
		BoltEx[k] = b.Ex;
	}

	void SpawnBolt( int k, Vector3 pos, Vector3 vel, Vector3 dir, float born )
	{
		StoreBolt( k, Launch( pos, vel, dir, dir.Perpendicular ), born );
	}

	Flyer LoadMissile( int k )
	{
		var b = new Flyer();
		b.P = MisP[k].xyz;
		b.L = MisP[k].w;
		b.N = MisN[k].xyz;
		b.V = MisV[k].xyz;
		b.State = (int)(MisV[k].w + 0.5f);
		b.F = MisF[k].xyz;
		b.U = MisU[k].xyz;
		b.Th = MisTh[k];
		b.Ex = MisEx[k];
		return b;
	}

	void StoreMissile( int k, Flyer b )
	{
		MisP[k] = new Vector4( b.P, b.L );
		MisN[k] = new Vector4( b.N, MisN[k].w );
		MisV[k] = new Vector4( b.V, b.State );
		MisF[k] = new Vector4( b.F, 0 );
		MisU[k] = new Vector4( b.U, 0 );
		MisTh[k] = b.Th;
		MisEx[k] = b.Ex;
	}

	void NewMissile( int k, float launched, int target, float lockQ )
	{
		MisN[k].w = launched;
		MisT[k] = new Vector4( target, lockQ, launched, -100 );
		for ( int i = 0; i < TRAIL; i++ ) SetTrail( k, i, Vector4.Zero );
	}

	/// <summary>Point i of missile k's smoke trail.</summary>
	Vector4 TrailAt( int k, int i ) => k == 0 ? Trail0[i] : (k == 1 ? Trail1[i] : (k == 2 ? Trail2[i] : Trail3[i]));

	void SetTrail( int k, int i, Vector4 v )
	{
		if ( k == 0 ) Trail0[i] = v;
		else if ( k == 1 ) Trail1[i] = v;
		else if ( k == 2 ) Trail2[i] = v;
		else Trail3[i] = v;
	}

	// ---------------------------------------------------------------- bolts

	/// <summary>Which ship (slot) a bolt from p moving at v passes within reach of this step, or -1: the motion relative
	/// to each ship, in space only, never its own shooter's ship.</summary>
	int BoltHits( Vector3 p, Vector3 v, float dt )
	{
		int found = -1;
		float best = 1e9f;
		for ( int j = 0; j < 8; j++ )
		{
			if ( j == Slot || ShipP[j].w < 0.5f || ShipP[j].w > 1.5f ) continue;
			Vector3 vs = ShipV[j].xyz;
			Vector3 w = (ShipP[j].xyz - p) / UNIT - vs * dt;
			Vector3 rel = (v - vs) * dt;
			if ( w.Length > rel.Length + HIT_RADIUS ) continue;
			float s = MathX.Clamp( w.Dot( rel ) / MathF.Max( rel.Dot( rel ), 1e-8f ), 0, 1 );
			float miss = (w - rel * s).Length;
			if ( miss < HIT_RADIUS && s < best )
			{
				best = s;
				found = j;
			}
		}
		return found;
	}

	/// <summary>Every machine flies every bolt it knows; the shooter's machine decides what they hit.</summary>
	void FlyBolts( float dt, float now, bool mine )
	{
		for ( int k = 0; k < BOLTS; k++ )
		{
			if ( BoltV[k].w < 0.5f ) continue;
			float born = BoltN[k].w;
			if ( now - born > BOLT_LIFE ) { BoltV[k].w = 0; continue; }
			Flyer b = LoadBolt( k );
			if ( b.State == 1 )
			{
				int victim = BoltHits( b.P, b.V, dt );
				if ( victim >= 0 )
				{
					BoltV[k].w = 0;
					if ( mine )
					{
						Hit( victim, BOLT_DAMAGE, 0, born, now );
						BoltGone( k );
					}
					continue;
				}
			}
			StoreBolt( k, Fly( b, dt ), born );
		}
	}

	// ---------------------------------------------------------------- missiles

	/// <summary>How hard a missile can turn (radians a second) for the lock it was fired with.</summary>
	static float TurnRate( float q ) => mix( 0.4f, 2.6f, q * q );

	/// <summary>When something flying at speed s from here meets a target at P moving at V: the smallest t &gt; 0 with
	/// |P + V t| = s t (0 if it never can).</summary>
	static float InterceptTime( Vector3 P, Vector3 V, float s )
	{
		float a = V.Dot( V ) - s * s;
		float b = 2 * P.Dot( V );
		float c = P.Dot( P );
		if ( MathF.Abs( a ) < 1e-4f ) return b < 0 ? c / MathF.Max( -b, 1e-4f ) : 0;
		float disc = b * b - 4 * a * c;
		if ( disc < 0 ) return 0;
		float q = MathF.Sqrt( disc );
		float t1 = (-b - q) / (2 * a);
		float t2 = (-b + q) / (2 * a);
		float t = MathF.Min( t1, t2 ) > 0 ? MathF.Min( t1, t2 ) : MathF.Max( t1, t2 );
		return MathF.Max( t, 0 );
	}

	static Vector3 RotateAbout( Vector3 v, Vector3 k, float a )
	{
		return v * MathF.Cos( a ) + k.Cross( v ) * MathF.Sin( a ) + k * (k.Dot( v ) * (1 - MathF.Cos( a )));
	}

	/// <summary>What a missile goes for (target slot, or 100 + a slot for that player's flares): where (inches) and
	/// how fast (units/s), if it can still find it here, out in space.</summary>
	bool Aim( int target, float now, out Vector3 T, out Vector3 Vt )
	{
		T = Vector3.Zero;
		Vt = Vector3.Zero;
		if ( target < 0 ) return false;
		if ( target < 100 )
		{
			if ( target > 7 || ShipP[target].w < 0.5f || ShipP[target].w > 1.5f ) return false;
			T = ShipP[target].xyz;
			Vt = ShipV[target].xyz;
			return true;
		}
		foreach ( var w in Scene.All<Weapons>() )
		{
			if ( w.Slot != target - 100 ) continue;
			float age = now - w.LastFlare();
			if ( age > FLARE_LIFE || age < 0 ) return false;
			T = w.FlareCentre( now );
			Vt = (w.FlareCentre( now + 0.05f ) - T) / (0.05f * UNIT);
			return true;
		}
		return false;
	}

	/// <summary>Every machine flies every missile it knows (the owner's steers it; the others carry it on between its
	/// owner's updates); the owner's machine decides when it goes off and whom it hurts.</summary>
	void FlyMissiles( float dt, float now, bool mine )
	{
		for ( int k = 0; k < MISSILES; k++ )
		{
			int st = (int)(MisV[k].w + 0.5f);
			if ( st == 0 ) continue;
			if ( st == 3 )
			{
				if ( now - MisT[k].w > SMOKE_LIFE + 1.5f ) MisV[k].w = 0;
				continue;
			}
			float launched = MisN[k].w;
			float age = now - launched;
			Flyer b = LoadMissile( k );
			if ( mine )
			{
				if ( age > MISSILE_LIFE )
				{
					Detonate( k, ToWorld( b ).P, now, launched );
					continue;
				}
				// flares let go by the ship it chases after it was fired break its lock: it goes for them instead
				int tg = (int)MathF.Round( MisT[k].x );
				if ( tg >= 0 && tg < 100 )
				{
					float fl = FlaresOf( tg );
					if ( fl > MisT[k].z )
					{
						MisT[k].z = fl;
						if ( fl > launched ) MisT[k].x = 100 + tg;
					}
					tg = (int)MathF.Round( MisT[k].x );
				}
				Vector3 T, Vt;
				if ( age > MISSILE_DROP && b.State == 1 && Aim( tg, now, out T, out Vt ) )
				{
					// the seeker: towards where the target will be when the missile gets there, as hard as the lock
					// allows, and only what it can see (within about 70 degrees of its nose)
					Vector3 rel = (T - b.P) / UNIT;
					Vector3 aim = rel + Vt * InterceptTime( rel, Vt, MathF.Max( b.V.Length, 60 ) );
					Vector3 want = aim.Normal;
					float off = MathF.Acos( MathX.Clamp( b.F.Dot( want ), -1, 1 ) );
					if ( off < 1.2f && off > 1e-4f )
						b.F = RotateAbout( b.F, b.F.Cross( want ).Normal, MathF.Min( off, TurnRate( MisT[k].y ) * dt ) ).Normal;
					// the proximity fuse, as both move this step
					Vector3 w = rel;
					Vector3 relv = (b.V - Vt) * dt;
					if ( w.Length < relv.Length + MISSILE_FUSE )
					{
						float s = MathX.Clamp( w.Dot( relv ) / MathF.Max( relv.Dot( relv ), 1e-8f ), 0, 1 );
						if ( (w - relv * s).Length < MISSILE_FUSE )
						{
							Detonate( k, b.P + b.V * (dt * s * UNIT), now, launched );
							continue;
						}
					}
				}
			}
			// into a planet's ground: it goes off there (a buster breaks the planet)
			if ( mine && b.State == 1 && age > MISSILE_DROP )
			{
				GameObject pe;
				Vector3 q;
				if ( Rg.rgwOverPlanet( b.P, out pe, out q ) < 4 )
				{
					if ( MisKind[k] > 0.5f ) BreakPlanet( pe, q, 1.5f );
					Detonate( k, b.P, now, launched );
					continue;
				}
			}
			if ( age > MISSILE_DROP )
			{
				// the motor pushes it up to speed along its nose, and its fins keep its path close to the nose (a missile flies
				// where it points: a looser path would drift wide of what the seeker aims at and slip past the fuse)
				b.V += b.F * ((MISSILE_SPEED - b.V.Dot( b.F )) * (1 - MathF.Exp( -dt * 2.5f )));
				b.V = mix( b.V, b.F * b.V.Length, 1 - MathF.Exp( -dt * 12 ) );
			}
			b.U = (b.U - b.F * b.U.Dot( b.F )).Normal;
			b = Fly( b, dt );
			StoreMissile( k, b );
			// its smoke: every TRAIL_DT the next point in turn takes where its motor is now
			if ( b.State == 1 && age > MISSILE_DROP )
			{
				int i = (int)MathF.Floor( (age - MISSILE_DROP) / TRAIL_DT ) % TRAIL;
				SetTrail( k, i, new Vector4( b.P - b.F * (MISSILE_LENGTH * 0.5f * UNIT), now ) );
			}
			if ( mine && Time.Tick % 3 == 0 )
			{
				Flyer wb = ToWorld( b );
				MissileSync( k | (((int)MathF.Round( MisT[k].x ) + 1) << 4), wb.P, wb.V, wb.F, now );
			}
		}
	}

	/// <summary>The owner's missile k goes off at P: it hurts every other flying ship within the blast (the full blow
	/// within the fuse's reach, less further out), unless flares fooled it (then it bursts among them harmlessly).</summary>
	void Detonate( int k, Vector3 P, float now, float launched )
	{
		MisV[k].w = 3;
		MisP[k] = new Vector4( P, 0 );
		MisT[k].w = now;
		MissileBoom( k, P, now );
		if ( MisT[k].x > 99.5f ) return;
		for ( int j = 0; j < 8; j++ )
		{
			if ( j == Slot || ShipP[j].w < 0.5f || ShipP[j].w > 1.5f ) continue;
			float d = (ShipP[j].xyz - P).Length / UNIT;
			if ( d > MISSILE_BLAST ) continue;
			float reach = MISSILE_FUSE + 0.5f;
			float dmg = MISSILE_DAMAGE * (d < reach ? 1 : 1 - 0.6f * (d - reach) / (MISSILE_BLAST - reach));
			Hit( j, dmg, 1, k, now );
		}
	}

	// ---------------------------------------------------------------- flares

	void SetBurst( int b, Vector3 pos, Vector3 vel, Vector3 fwd, float when, float seed )
	{
		FlP[b] = new Vector4( pos, when );
		FlV[b] = new Vector4( vel, seed );
		FlF[b] = new Vector4( fwd.Normal, 0 );
	}

	/// <summary>When missile k of the player in slot j was launched, as this machine has it.</summary>
	float LaunchedHere( int j, int k )
	{
		float t = -100;
		foreach ( var w in Scene.All<Weapons>() )
			if ( w.Slot == j && k >= 0 && k < MISSILES ) t = w.MisN[k].w;
		return t;
	}

	/// <summary>When this player last let flares go (-100 never).</summary>
	public float LastFlare()
	{
		float t = -100;
		for ( int b = 0; b < BURSTS; b++ ) t = MathF.Max( t, FlP[b].w );
		return t;
	}

	/// <summary>The last burst of the player in slot j, as this machine knows it.</summary>
	float FlaresOf( int j )
	{
		float t = -100;
		foreach ( var w in Scene.All<Weapons>() )
			if ( w.Slot == j ) t = w.LastFlare();
		return t;
	}

	static Vector3 Hash33( Vector3 p3 )
	{
		p3 = fract( p3 * new Vector3( 0.1031f, 0.1030f, 0.0973f ) );
		p3 += p3.Dot( p3.yxz + 33.33f );
		return fract( (p3.xxy + p3.yxx) * p3.zyx );
	}

	/// <summary>Flare i of burst b, age seconds after it began (inches): they leave one after another from where the
	/// ship has got to, out past either wing in turn, a little up or down and back, keeping the ship's velocity.</summary>
	public Vector3 FlarePos( int b, int i, float age )
	{
		Vector3 F0 = FlF[b].xyz;
		Vector3 U0 = MathF.Abs( F0.z ) < 0.95f ? (Vector3.Up - F0 * F0.z).Normal : (Vector3.Forward - F0 * F0.x).Normal;
		Vector3 R0 = F0.Cross( U0 );
		float a = MathF.Max( age - i * FLARE_STAGGER, 0 );
		Vector3 h = Hash33( new Vector3( i * 3.7f + 1.3f, fract( FlV[b].w * 0.173f ) * 97, 5.1f ) );
		float lr = i % 2 == 0 ? 1 : -1;
		Vector3 kick = R0 * (lr * (1.6f + 1.0f * h.x)) + U0 * ((h.y - 0.6f) * 1.4f) - F0 * (2 + 1.5f * h.z);
		return FlP[b].xyz + (FlV[b].xyz * age + kick * a) * UNIT;
	}

	/// <summary>The middle of this player's last burst, at a time (inches).</summary>
	public Vector3 FlareCentre( float now )
	{
		int last = 0;
		for ( int b = 1; b < BURSTS; b++ )
			if ( FlP[b].w > FlP[last].w ) last = b;
		Vector3 c = Vector3.Zero;
		for ( int i = 0; i < FLARES_PER_BURST; i++ ) c += FlarePos( last, i, now - FlP[last].w );
		return c / FLARES_PER_BURST;
	}

	// ---------------------------------------------------------------- the seeker

	/// <summary>Ship j as the seeker sees it from P (frame right, up, fwd): x / z, y / z in ship space, its range.</summary>
	bool Sees( int j, Vector3 P, Vector3 right, Vector3 up, Vector3 fwd, out Vector2 q, out float range )
	{
		q = Vector2.Zero;
		range = 1e9f;
		if ( j < 0 || j > 7 || j == Slot || ShipP[j].w < 0.5f || ShipP[j].w > 1.5f ) return false;
		Vector3 rel = (ShipP[j].xyz - P) / UNIT;
		Vector3 rs = new Vector3( rel.Dot( right ), rel.Dot( up ), rel.Dot( fwd ) );
		range = rs.Length;
		if ( rs.z < 1 || range > LOCK_RANGE ) return false;
		q = new Vector2( rs.x, rs.y ) / rs.z;
		return q.Length < SEEKER_GIMBAL;
	}

	/// <summary>The seeker for a step, while right mouse is held with the missiles picked: it takes the ship nearest
	/// the ring's middle inside the ring, slews the ring after it no faster than SEEKER_SLEW and builds the lock while
	/// the ship stays inside, the ring shrinking as it does; out of the ring the lock falls back, and at nothing it lets
	/// go.</summary>
	void SeekerStep( float dt, bool want, Vector3 P, Vector3 fwd, Vector3 up )
	{
		Vector3 right = fwd.Cross( up ).Normal;
		Vector2 c = new Vector2( Seeker.z, Seeker.w );
		float p = Seeker.y;
		int tgt = Seeker.x > -0.5f ? (int)(Seeker.x + 0.5f) : -1;
		Vector2 q;
		float range;
		if ( !want )
		{
			p = MathF.Max( p - dt * 2.5f, 0 );
			c = c * MathF.Exp( -dt * 6 );
			Seeker = new Vector4( p > 0 ? tgt : -1, p, c.x, c.y );
			return;
		}
		if ( tgt < 0 )
		{
			float best = SEEKER_R0;
			for ( int j = 0; j < 8; j++ )
			{
				if ( Sees( j, P, right, up, fwd, out q, out range ) && (q - c).Length < best )
				{
					best = (q - c).Length;
					tgt = j;
				}
			}
			p = 0;
			if ( tgt < 0 )
			{
				c = c * MathF.Exp( -dt * 6 );
				Seeker = new Vector4( -1, 0, c.x, c.y );
				return;
			}
		}
		if ( !Sees( tgt, P, right, up, fwd, out q, out range ) )
		{
			c = c * MathF.Exp( -dt * 6 );
			Seeker = new Vector4( -1, 0, c.x, c.y );
			return;
		}
		Vector2 to = q - c;
		float slew = SEEKER_SLEW * dt;
		c += to.Length > slew ? to / to.Length * slew : to;
		float r = mix( SEEKER_R0, SEEKER_R1, smoothstep( 0, 1, p ) );
		if ( (q - c).Length < r ) p = MathF.Min( p + dt / LOCK_TIME, 1 );
		else
		{
			p -= dt / (LOCK_TIME * 0.6f);
			if ( p <= 0 )
			{
				Seeker = new Vector4( -1, 0, c.x, c.y );
				return;
			}
		}
		Seeker = new Vector4( tgt, p, c.x, c.y );
	}

	// ---------------------------------------------------------------- for drawing

	/// <summary>A sphere round everything of this player's to draw this frame (the draw skips the rest of the screen).</summary>
	void UpdateBounds()
	{
		float now = Rg.rgFrameClock();
		Vector3 lo = new Vector3( 1e30f );
		Vector3 hi = new Vector3( -1e30f );
		bool any = false;
		int inThroat = 0;
		for ( int k = 0; k < BOLTS; k++ )
		{
			if ( BoltV[k].w > 1.5f && BoltV[k].w < 2.5f ) inThroat++;
			if ( BoltV[k].w < 0.5f || BoltV[k].w > 1.5f ) continue;
			Vector3 p = BoltP[k].xyz;
			lo = Vector3.Min( lo, p - 20 * UNIT );
			hi = Vector3.Max( hi, p + 20 * UNIT );
			any = true;
		}
		for ( int k = 0; k < MISSILES; k++ )
		{
			int st = (int)(MisV[k].w + 0.5f);
			if ( st == 0 ) continue;
			if ( st == 2 ) inThroat++;
			Vector3 p = MisP[k].xyz;
			float reach = st == 3 ? 12 : 4;
			if ( st != 2 )
			{
				lo = Vector3.Min( lo, p - reach * UNIT );
				hi = Vector3.Max( hi, p + reach * UNIT );
				any = true;
			}
			// its smoke
			Vector3 tlo = new Vector3( 1e30f );
			Vector3 thi = new Vector3( -1e30f );
			bool smoke = false;
			for ( int i = 0; i < TRAIL; i++ )
			{
				Vector4 t = TrailAt( k, i );
				if ( t.w < MisN[k].w || now - t.w > SMOKE_LIFE ) continue;
				tlo = Vector3.Min( tlo, t.xyz );
				thi = Vector3.Max( thi, t.xyz );
				smoke = true;
			}
			if ( st == 1 )
			{
				tlo = Vector3.Min( tlo, p );
				thi = Vector3.Max( thi, p );
			}
			if ( smoke )
			{
				TrailB[k] = new Vector4( (tlo + thi) * 0.5f, (thi - tlo).Length * 0.5f + 3 * UNIT );
				lo = Vector3.Min( lo, tlo - 3 * UNIT );
				hi = Vector3.Max( hi, thi + 3 * UNIT );
				any = true;
			}
			else TrailB[k] = Vector4.Zero;
		}
		for ( int b = 0; b < BURSTS; b++ )
		{
			float age = now - FlP[b].w;
			if ( age < 0 || age > FLARE_LIFE ) continue;
			Vector3 c = FlP[b].xyz + FlV[b].xyz * (age * UNIT);
			lo = Vector3.Min( lo, c - 30 * UNIT );
			hi = Vector3.Max( hi, c + 30 * UNIT );
			any = true;
		}
		if ( now - BoomP.w < 3.5f && now >= BoomP.w )
		{
			Vector3 c = BoomP.xyz + BoomV.xyz * ((now - BoomP.w) * UNIT);
			lo = Vector3.Min( lo, c - 30 * UNIT );
			hi = Vector3.Max( hi, c + 30 * UNIT );
			any = true;
		}
		Bounds = any ? new Vector4( (lo + hi) * 0.5f, (hi - lo).Length * 0.5f ) : Vector4.Zero;
		ThroatCount = inThroat;
	}
}
