using static Sandbox.Gpu.Glsl;

/// <summary>
/// The cannons' shells (the APC's and the tank's). A shell leaves the muzzle at its gun's speed, flies under gravity
/// and drag, is cast tick by tick and drawn as a tracer, and bursts where it lands: a fireball, a smoke column, a dust
/// ring, sparks and debris (the scene's GPU particles), a spherical shockwave that bends the picture, the blast's
/// light, an impulse on every body and ragdoll in reach and a shove on the walker, the camera's shake and the sound,
/// both arriving at the speed of sound, a splash on water, a scorch or foam on the ground (SyntyTrails). The guns'
/// smoke: a burst at the muzzle and wisps from the barrel after. Switches in the effects panel (F1). SI inside
/// (metres, Newtons, +Y up); the engine's calls take s&amp;box space (inches, +Z up).
/// </summary>
[Title( "Synty shells" ), Category( "Synty" ), Icon( "flare" ), Order( 19 ), RenderOrder( 96 )]
public sealed class SyntyShells : GpuComponent
{
	public const int Shells = 32;
	public const int Blasts = 16;
	public const int Sources = 16;
	public const int Lamps = 48;
	const int Slot0 = 150;

	[Property] public ParticleEmitter Tracer { get; set; }
	[Property] public ParticleEmitter FireballBig { get; set; }
	[Property] public ParticleEmitter FireballSmall { get; set; }
	[Property] public ParticleEmitter SmokeBig { get; set; }
	[Property] public ParticleEmitter SmokeSmall { get; set; }
	[Property] public ParticleEmitter Dust { get; set; }
	[Property] public ParticleEmitter Sparks { get; set; }
	[Property] public ParticleEmitter Debris { get; set; }
	[Property] public ParticleEmitter GunSmoke { get; set; }
	[Property] public ParticleEmitter BarrelWisp { get; set; }
	[Property] public ParticleEmitter Splash { get; set; }
	[Property] public ParticleEmitter MuzzleFlash { get; set; }
	[Property] public ParticleEmitter DustSmall { get; set; }
	[Property] public ParticleEmitter Flames { get; set; }
	[Property] public ParticleEmitter BurnSmoke { get; set; }
	[Property] public ParticleEmitter BulletFlash { get; set; }
	[Property] public ParticleEmitter BulletDust { get; set; }
	[Property] public ParticleEmitter BulletSparks { get; set; }
	[Property] public ParticleEmitter Casing { get; set; }
	/// <summary>A bullet (SyntyGun, shell kind 2): seconds it flies, what it does to a craft, the push it gives a body (kg m/s).</summary>
	/// <summary>What a blast at arm's length takes from the walker's health (SyntyVitals).</summary>
	[Property] public float WalkerHurtSmall { get; set; } = 60f;
	[Property] public float WalkerHurtBig { get; set; } = 160f;
	[Property] public float BulletLife { get; set; } = 1.4f;
	[Property] public float BulletDamage { get; set; } = 9f;
	[Property] public float BulletImpulse { get; set; } = 45f;
	[Property] public float Gravity { get; set; } = 9.81f;
	[Property] public float ShellDrag { get; set; } = 0.0001f;
	[Property] public float ShellLife { get; set; } = 8f;
	/// <summary>Kind 0 (the APC's round) and kind 1 (the tank's): the blast's reach, its impulse at the centre (N s), the impulse on a ragdoll part, its light.</summary>
	[Property] public float RadiusSmall { get; set; } = 4.5f;
	[Property] public float RadiusBig { get; set; } = 9f;
	[Property] public float ImpulseSmall { get; set; } = 9000f;
	[Property] public float ImpulseBig { get; set; } = 40000f;
	[Property] public float RagdollImpulseSmall { get; set; } = 25f;
	[Property] public float RagdollImpulseBig { get; set; } = 80f;
	[Property] public float LightSmall { get; set; } = 2.5f;
	[Property] public float LightBig { get; set; } = 6f;
	[Property] public float WalkerMass { get; set; } = 80f;
	[Property] public float SoundSpeed { get; set; } = 340f;
	[Property] public int SoundSmall { get; set; } = 10;
	[Property] public int SoundBig { get; set; } = 11;
	[Property] public int Voice { get; set; } = 0;
	[Property] public float ShakeStrength { get; set; } = 0.6f;
	[Property] public float ShockwaveStrength { get; set; } = 0.03f;
	[Property] public float ShockwaveTime { get; set; } = 0.14f;
	[Property] public float WispSeconds { get; set; } = 2.5f;
	/// <summary>Damage to a craft: a shell striking its body, and a blast at its centre falling off to the blast's radius.</summary>
	[Property] public float DirectSmall { get; set; } = 70f;
	[Property] public float DirectBig { get; set; } = 600f;
	[Property] public float BlastDamageSmall { get; set; } = 45f;
	[Property] public float BlastDamageBig { get; set; } = 350f;

	[State, Size( Shells )] public int[] ShellOn;
	[State, Size( Shells )] public int[] ShellKind;
	[State, Size( Shells )] public float[] ShellAge;
	[State, Size( Shells )] public Vector3[] ShellPos;
	[State, Size( Shells )] public Vector3[] ShellPrev;
	[State, Size( Shells )] public Vector3[] ShellVel;
	[State, Size( Blasts )] public int[] BlastOn;
	[State, Size( Blasts )] public int[] BlastKind;
	[State, Size( Blasts )] public int[] BlastTick;
	[State, Size( Blasts )] public int[] BlastWater;
	[State, Size( Blasts )] public int[] BlastSounded;
	[State, Size( Blasts )] public float[] BlastRadius;
	[State, Size( Blasts )] public float[] BlastImpulse;
	[State, Size( Blasts )] public Vector3[] BlastAt;
	[State, Size( Blasts )] public Vector3[] BlastNormal;
	[State, Size( Sources )] public int[] SeenSeq;
	[State, Size( Sources )] public int[] WispUntil;
	[State, Size( Sources )] public int[] SeenDeath;
	[State, Size( Sources )] public int[] SeenDeathTank;
	[State, Size( Sources )] public int[] SeenDeathBike;
	[State, Size( Sources )] public int[] SeenDeathBoat;
	[State, Size( Sources )] public int[] SeenDeathJetSki;
	[State, Size( Sources )] public int[] SeenDeathHeli;
	[State, Size( Sources )] public int[] SeenDeathPlane;
	[State, Size( Sources )] public int[] SeenDeathJet;
	[State] public int SeenGun;
	/// <summary>The tick a bullet last struck a body (the HUD's hit marker).</summary>
	[State] public int HitTick = -1000;
	[State] public int Live;
	[State] public int KickTick;
	[State] public int ImpactNew;
	[State] public int ImpactWater;
	[State] public float ImpactRadius;
	[State] public Vector3 ImpactAt;
	[State] public int LampCount;
	[State, Size( Lamps )] public Vector3[] LampAt;
	[State, Size( Lamps )] public Vector4[] LampTint;
	[State, Size( Lamps )] public float[] LampRange;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		var fx = Scene.First<SyntyEffects>();
		bool panel = fx.IsValid();
		bool tracers = !panel || !fx.TracersOff;
		bool explosions = !panel || !fx.ExplosionsOff;
		bool gunSmoke = !panel || !fx.GunSmokeOff;
		bool fireOn = !panel || !fx.VehicleFireOff;
		bool impacts = !panel || !fx.BulletImpactsOff;
		bool flash = !panel || !fx.GunFlashOff;
		var sea = Scene.First<SyntySea>();
		float level = sea.IsValid() ? sea.Level : -1000f;
		var cam = Isl.FromSbox( Camera.Main.WorldPosition );
		ImpactNew = 0;

		int n = 0;
		for ( int i = 0; i < Shells; i++ ) Advance( i, tick, dt, level, tracers, explosions, impacts );
		var gun = Scene.First<SyntyGun>();
		if ( gun.IsValid() && gun.ShotSeq != SeenGun )
		{
			SeenGun = gun.ShotSeq;
			Fire( gun.MuzzleAt, gun.GunDir, Vector3.Zero, gun.BulletSpeed, 2, Rigidbody.None, 0, tick, dt, gunSmoke, false );
			if ( flash && Casing.IsValid() ) Casing.Emit( Isl.ToSbox( gun.EjectAt ), Isl.DirToSbox( gun.EjectVel ) * (1f / Isl.Inch) );
		}
		// the muzzle's light: two ticks of it on what is near, the weapon and the hands first
		if ( flash && gun.IsValid() && tick - gun.FireAt < 2 && n < Lamps )
		{
			LampAt[n] = gun.MuzzleAt + gun.GunDir * 0.25f;
			LampTint[n] = new Vector4( 1f, 0.74f, 0.42f, 2.6f - 1.2f * (float)(tick - gun.FireAt) );
			LampRange[n] = 9f;
			n++;
		}
		foreach ( var bk in Scene.All<SyntyBike>() )
		{
			int src = bk.Id & 15;
			if ( bk.DeathSeq != SeenDeathBike[src] ) { SeenDeathBike[src] = bk.DeathSeq; Blast( bk.HullPos, Vector3.Up, 0, 0, tick, explosions ); }
			n = Burn( bk.BurnPos, bk.Burning, 32 + src, tick, n, fireOn );
		}
		foreach ( var bt in Scene.All<SyntyBoat>() )
		{
			int src = bt.Id & 15;
			if ( bt.DeathSeq != SeenDeathBoat[src] ) { SeenDeathBoat[src] = bt.DeathSeq; Blast( bt.HullPos, Vector3.Up, bt.MaxHealth >= 500f ? 1 : 0, 0, tick, explosions ); }
			n = Burn( bt.BurnPos, bt.Burning, 48 + src, tick, n, fireOn );
		}
		foreach ( var js in Scene.All<SyntyJetSki>() )
		{
			int src = js.Id & 15;
			if ( js.DeathSeq != SeenDeathJetSki[src] ) { SeenDeathJetSki[src] = js.DeathSeq; Blast( js.HullPos, Vector3.Up, 0, 0, tick, explosions ); }
			n = Burn( js.BurnPos, js.Burning, 64 + src, tick, n, fireOn );
		}
		foreach ( var hl in Scene.All<SyntyHeli>() )
		{
			int src = hl.Id & 15;
			if ( hl.DeathSeq != SeenDeathHeli[src] ) { SeenDeathHeli[src] = hl.DeathSeq; Blast( hl.HullPos, Vector3.Up, 0, 0, tick, explosions ); }
			n = Burn( hl.BurnPos, hl.Burning, 80 + src, tick, n, fireOn );
		}
		foreach ( var jt in Scene.All<SyntyJet>() )
		{
			int src = jt.Id & 15;
			if ( jt.DeathSeq != SeenDeathJet[src] ) { SeenDeathJet[src] = jt.DeathSeq; Blast( jt.HullPos, Vector3.Up, 1, 0, tick, explosions ); }
			n = Burn( jt.BurnPos, jt.Burning, 112 + src, tick, n, fireOn );
			if ( jt.ShotSeq != SeenSeq[src] )
			{
				SeenSeq[src] = jt.ShotSeq;
				Fire( jt.MuzzleWorld, jt.GunDir, jt.HullVel, jt.ShellSpeed, jt.ShellKind, jt.GameObject.Rigidbody, src, tick, dt, false, jt.Mounted != 0 );
			}
		}
		foreach ( var pl in Scene.All<SyntyPlane>() )
		{
			int src = pl.Id & 15;
			if ( pl.DeathSeq != SeenDeathPlane[src] ) { SeenDeathPlane[src] = pl.DeathSeq; Blast( pl.HullPos, Vector3.Up, 0, 0, tick, explosions ); }
			n = Burn( pl.BurnPos, pl.Burning, 96 + src, tick, n, fireOn );
		}

		foreach ( var veh in Scene.All<SyntyVehicle>() )
		{
			int src = veh.Id & 15;
			if ( veh.DeathSeq != SeenDeath[src] ) { SeenDeath[src] = veh.DeathSeq; Blast( veh.HullPos, Vector3.Up, 0, 0, tick, explosions ); }
			n = Burn( veh.BurnPos, veh.Burning, src, tick, n, fireOn );
			if ( !veh.Turret ) continue;
			if ( veh.ShotSeq != SeenSeq[src] )
			{
				SeenSeq[src] = veh.ShotSeq;
				Fire( veh.MuzzleAt, veh.GunDir, veh.HullVel, veh.ShellSpeed, veh.ShellKind, veh.GameObject.Rigidbody, src, tick, dt, gunSmoke, veh.Mounted != 0 );
			}
			Wisps( src, veh.MuzzleAt, veh.GunDir, tick, gunSmoke );
		}
		foreach ( var tk in Scene.All<SyntyTank>() )
		{
			int src = tk.Id & 15;
			if ( tk.DeathSeq != SeenDeathTank[src] ) { SeenDeathTank[src] = tk.DeathSeq; Blast( tk.HullPos, Vector3.Up, 1, 0, tick, explosions ); }
			n = Burn( tk.BurnPos, tk.Burning, 16 + src, tick, n, fireOn );
			if ( tk.ShotSeq != SeenSeq[src] )
			{
				SeenSeq[src] = tk.ShotSeq;
				Fire( tk.MuzzleAt, tk.GunDir, tk.HullVel, tk.ShellSpeed, tk.ShellKind, tk.GameObject.Rigidbody, src, tick, dt, gunSmoke, tk.Mounted != 0 );
			}
			Wisps( src, tk.MuzzleAt, tk.GunDir, tick, gunSmoke );
		}

		Live = 0;
		for ( int b = 0; b < Blasts; b++ )
		{
			if ( BlastOn[b] == 0 ) continue;
			float age = (float)(tick - BlastTick[b]) * dt;
			if ( age > 6f ) { BlastOn[b] = 0; continue; }
			if ( age < 1.6f ) Live++;
			float dist = (BlastAt[b] - cam).Length;
			if ( BlastSounded[b] == 0 && age >= dist / SoundSpeed )
			{
				BlastSounded[b] = 1;
				float pitch = 0.9f + 0.2f * Random.Float( (uint)BlastTick[b] );
				Sound.PlayVoice( Voice + b % 3, BlastKind[b] == 1 ? SoundBig : SoundSmall, Isl.ToSbox( BlastAt[b] ), 1f, pitch, 12000f );
			}
			if ( age < 1.2f && n < Lamps )
			{
				float fade = MathF.Exp( -age * 5f ) * (1f - age / 1.2f);
				LampAt[n] = BlastAt[b] + BlastNormal[b] * 1.5f;
				LampTint[n] = new Vector4( 1f, 0.55f, 0.22f, (BlastKind[b] == 1 ? LightBig : LightSmall) * fade );
				LampRange[n] = BlastKind[b] == 1 ? 30f : 16f;
				n++;
			}
		}
		LampCount = n;
	}

	/// <summary>A burning craft: smoke from its engine bay (1), flames too (2), and the flames' light; returns the lamp count after it.</summary>
	int Burn( Vector3 at, int level, int seed, int tick, int n, bool fireOn )
	{
		if ( level == 0 || !fireOn ) return n;
		var p = Isl.ToSbox( at );
		var up = new Vector3( 0f, 1f, 0f );
		if ( (tick & 3) == 0 && BurnSmoke.IsValid() ) BurnSmoke.Emit( p, Isl.DirToSbox( up * 3f + Random.InSphere( (uint)(tick * 3 + seed) ) * 0.8f ) * (1f / Isl.Inch) );
		if ( level >= 2 && Flames.IsValid() ) Flames.Emit( p, Isl.DirToSbox( up * 1.2f + Random.InSphere( (uint)(tick * 11 + seed) ) * 0.5f ) * (1f / Isl.Inch) );
		if ( level >= 2 && n < Lamps )
		{
			LampAt[n] = at + up * 0.8f;
			LampTint[n] = new Vector4( 1f, 0.5f, 0.15f, 2.5f + 1.2f * MathF.Sin( Time.Now * 23f + (float)seed ) + 0.8f * MathF.Sin( Time.Now * 37f ) );
			LampRange[n] = 9f;
			n++;
		}
		return n;
	}

	void Fire( Vector3 muzzle, Vector3 dir, Vector3 hullVel, float speed, int kind, Rigidbody owner, int src, int tick, float dt, bool gunSmoke, bool mounted )
	{
		int i = -1;
		for ( int k = 0; k < Shells; k++ ) if ( ShellOn[k] == 0 ) { i = k; break; }
		if ( i < 0 ) return;
		ShellOn[i] = 1; ShellKind[i] = kind; ShellAge[i] = 0f;
		ShellVel[i] = dir * speed + hullVel;
		ShellPrev[i] = muzzle;
		ShellPos[i] = muzzle + ShellVel[i] * dt;
		var step = ShellPos[i] - ShellPrev[i];
		Physics.RaycastAt( (uint)(Slot0 + i), Isl.ToSbox( ShellPrev[i] ), Isl.DirToSbox( step ).Normal, step.Length / Isl.Inch, owner );
		if ( kind == 2 )
		{
			var carried = Scene.First<SyntyInventory>();
			if ( BulletFlash.IsValid() && !(carried.IsValid() && carried.Silenced) ) BulletFlash.Emit( Isl.ToSbox( muzzle + dir * 0.06f ), Isl.DirToSbox( dir * 2f ) * (1f / Isl.Inch) );
			if ( gunSmoke && BarrelWisp.IsValid() && (tick & 1) == 0 ) BarrelWisp.Emit( Isl.ToSbox( muzzle + dir * 0.1f ), Isl.DirToSbox( dir * 1.5f + Vector3.Up * 0.4f ) * (1f / Isl.Inch) );
			return;
		}
		WispUntil[src] = tick + (int)(WispSeconds * (kind == 1 ? 1f : 0.1f) / dt);
		if ( mounted ) KickTick = tick;
		if ( gunSmoke && kind == 1 ) GunSmoke.BurstAt( 36, Isl.ToSbox( muzzle + dir * 0.8f ), Isl.DirToSbox( dir ) );
		if ( gunSmoke && kind == 0 ) for ( int w = 0; w < 3; w++ ) BarrelWisp.Emit( Isl.ToSbox( muzzle + dir * 0.6f ), Isl.DirToSbox( dir * (4f + 2f * w) + Vector3.Up * 0.5f + Random.InSphere( (uint)(tick * 5 + w) ) * 0.8f ) * (1f / Isl.Inch) );
		for ( int f = 0; f < (kind == 1 ? 3 : 1); f++ ) MuzzleFlash.Emit( Isl.ToSbox( muzzle + dir * (0.5f + 0.5f * f) ), Isl.DirToSbox( dir * 6f ) * (1f / Isl.Inch) );
	}

	void Wisps( int src, Vector3 muzzle, Vector3 dir, int tick, bool gunSmoke )
	{
		if ( !gunSmoke || WispUntil[src] <= tick ) return;
		var drift = dir * 1.2f + Vector3.Up * 0.7f + Random.InSphere( (uint)(tick * 7 + src) ) * 0.4f;
		BarrelWisp.Emit( Isl.ToSbox( muzzle ), Isl.DirToSbox( drift ) * (1f / Isl.Inch) );
	}

	void Advance( int i, int tick, float dt, float level, bool tracers, bool explosions, bool impacts )
	{
		if ( ShellOn[i] == 0 ) return;
		uint slot = (uint)(Slot0 + i);
		var hit = Physics.Result( slot );
		var seg = ShellPos[i] - ShellPrev[i];
		if ( ShellKind[i] == 2 )
		{
			bool wet = !hit.Hit && ShellPrev[i].y > level && ShellPos[i].y <= level;
			if ( hit.Hit || wet )
			{
				var at = hit.Hit ? Isl.FromSbox( hit.HitPosition ) : ShellPrev[i] + seg * ((ShellPrev[i].y - level) / MathF.Max( ShellPrev[i].y - ShellPos[i].y, 1e-4f ));
				var n = hit.Hit ? Isl.DirFromSbox( hit.Normal ).Normal : Vector3.Up;
				Impact( at, n, ShellVel[i].Normal, hit.Hit ? 1 : 0, impacts );
				if ( hit.Hit && hit.Body.IsValid() )
				{
					Strike( hit.Body.GameObject, BulletDamage );
					HitTick = tick;
					hit.Body.ApplyImpulse( Isl.DirToSbox( ShellVel[i].Normal * BulletImpulse ) * (1f / Isl.Inch) );
				}
				ShellOn[i] = 0;
				return;
			}
			if ( ShellAge[i] > BulletLife ) { ShellOn[i] = 0; return; }
		}
		else if ( hit.Hit )
		{
			float direct = ShellKind[i] == 1 ? DirectBig : DirectSmall;
			if ( hit.Body.IsValid() ) Strike( hit.Body.GameObject, direct );
			Blast( Isl.FromSbox( hit.HitPosition ), Isl.DirFromSbox( hit.Normal ).Normal, ShellKind[i], 0, tick, explosions );
			ShellOn[i] = 0;
			return;
		}
		if ( ShellPrev[i].y > level && ShellPos[i].y <= level )
		{
			float f = (ShellPrev[i].y - level) / MathF.Max( ShellPrev[i].y - ShellPos[i].y, 1e-4f );
			Blast( ShellPrev[i] + seg * f, Vector3.Up, ShellKind[i], 1, tick, explosions );
			ShellOn[i] = 0;
			return;
		}
		if ( tracers ) Tracer.Emit( Isl.ToSbox( ShellPrev[i] + seg * 0.5f ), Isl.DirToSbox( ShellVel[i] ) * (1f / Isl.Inch) );
		ShellAge[i] += dt;
		if ( ShellAge[i] > ShellLife || ShellPos[i].y < level - 5f ) { ShellOn[i] = 0; return; }
		float speed = ShellVel[i].Length;
		ShellVel[i] += new Vector3( 0f, -Gravity * dt, 0f ) - ShellVel[i] * (ShellDrag * speed * dt);
		ShellPrev[i] = ShellPos[i];
		ShellPos[i] += ShellVel[i] * dt;
		var step = ShellPos[i] - ShellPrev[i];
		Physics.RaycastAt( slot, Isl.ToSbox( ShellPrev[i] ), Isl.DirToSbox( step ).Normal, step.Length / Isl.Inch, Rigidbody.None );
	}

	/// <summary>A bullet's strike: sparks and a puff of dust off a surface, a little spray off the sea.</summary>
	void Impact( Vector3 at, Vector3 n, Vector3 dir, int solid, bool impacts )
	{
		if ( !impacts ) return;
		var p = Isl.ToSbox( at + n * 0.03f );
		if ( solid == 0 ) { Splash.BurstAt( 5, p, Isl.DirToSbox( n ) ); return; }
		var off = (n * 1.4f + (dir - n * (2f * dot( dir, n ))) * 0.6f).Normal;
		if ( BulletSparks.IsValid() ) BulletSparks.BurstAt( 7, p, Isl.DirToSbox( off ) );
		if ( BulletDust.IsValid() ) BulletDust.BurstAt( 3, p, Isl.DirToSbox( n ) );
	}

	void Blast( Vector3 at, Vector3 n, int kind, int water, int tick, bool explosions )
	{
		int b = 0;
		for ( int k = 0; k < Blasts; k++ )
		{
			if ( BlastOn[k] == 0 ) { b = k; break; }
			if ( BlastTick[k] < BlastTick[b] ) b = k;
		}
		float radius = kind == 1 ? RadiusBig : RadiusSmall;
		float impulse = kind == 1 ? ImpulseBig : ImpulseSmall;
		BlastOn[b] = 1; BlastKind[b] = kind; BlastTick[b] = tick; BlastWater[b] = water; BlastSounded[b] = 0;
		BlastAt[b] = at; BlastNormal[b] = n; BlastRadius[b] = radius; BlastImpulse[b] = impulse;
		ImpactNew = 1; ImpactAt = at; ImpactRadius = radius * 0.15f; ImpactWater = water;
		if ( explosions )
		{
			var p = Isl.ToSbox( at + n * 0.3f );
			var d = Isl.DirToSbox( n );
			if ( water != 0 ) Splash.BurstAt( kind == 1 ? 90 : 40, p, d );
			else
			{
				if ( kind == 1 ) { FireballBig.BurstAt( 48, p, d ); SmokeBig.BurstAt( 56, p, d ); }
				else { FireballSmall.BurstAt( 14, p, d ); SmokeSmall.BurstAt( 10, p, d ); }
				if ( kind == 1 ) Dust.BurstAt( 64, p, d ); else DustSmall.BurstAt( 16, p, d );
				Debris.BurstAt( kind == 1 ? 80 : 16, p, d );
			}
			Sparks.BurstAt( kind == 1 ? 160 : 36, p, d );
		}
		float damage = kind == 1 ? BlastDamageBig : BlastDamageSmall;
		foreach ( var v in Scene.All<SyntyVehicle>() ) { Push( v.GameObject.Rigidbody, at, radius, impulse ); v.Hurt( damage * Fall( v.HullPos, at, radius ) ); }
		foreach ( var bk in Scene.All<SyntyBike>() ) { Push( bk.GameObject.Rigidbody, at, radius, impulse ); bk.Hurt( damage * Fall( bk.HullPos, at, radius ) ); }
		foreach ( var tk in Scene.All<SyntyTank>() ) { Push( tk.GameObject.Rigidbody, at, radius, impulse ); tk.Hurt( damage * Fall( tk.HullPos, at, radius ) ); }
		foreach ( var bt in Scene.All<SyntyBoat>() ) { Push( bt.GameObject.Rigidbody, at, radius, impulse ); bt.Hurt( damage * Fall( bt.HullPos, at, radius ) ); }
		foreach ( var js in Scene.All<SyntyJetSki>() ) { Push( js.GameObject.Rigidbody, at, radius, impulse ); js.Hurt( damage * Fall( js.HullPos, at, radius ) ); }
		foreach ( var hl in Scene.All<SyntyHeli>() ) { Push( hl.GameObject.Rigidbody, at, radius, impulse ); hl.Hurt( damage * Fall( hl.HullPos, at, radius ) ); }
		foreach ( var pl in Scene.All<SyntyPlane>() ) { Push( pl.GameObject.Rigidbody, at, radius, impulse ); pl.Hurt( damage * Fall( pl.HullPos, at, radius ) ); }
		foreach ( var jt in Scene.All<SyntyJet>() ) { Push( jt.GameObject.Rigidbody, at, radius, impulse ); jt.Hurt( damage * Fall( jt.HullPos, at, radius ) ); }
		var ragdolls = Scene.First<Ragdoll>();
		if ( ragdolls.IsValid() ) ragdolls.Blast( at, radius, kind == 1 ? RagdollImpulseBig : RagdollImpulseSmall );
		var walker = Scene.First<FlatWalker>();
		if ( walker.IsValid() && walker.Mounted == 0 )
		{
			var d = walker.Feet + new Vector3( 0f, 1f, 0f ) - at;
			float dist = d.Length;
			if ( dist < radius )
			{
				float fall = 1f - dist / radius;
				var dir = (d * (1f / MathF.Max( dist, 0.3f )) + Vector3.Up * 0.6f).Normal;
				walker.Shove( dir * MathF.Min( impulse * fall / WalkerMass, 14f ) );
				var vitals = Scene.First<SyntyVitals>();
				if ( vitals.IsValid() ) vitals.Hurt( (kind == 1 ? WalkerHurtBig : WalkerHurtSmall) * fall );
			}
		}
	}

	static void Strike( GameObject go, float direct )
	{
		var car = go.Get<SyntyVehicle>(); if ( car.IsValid() ) car.Hurt( direct );
		var tank = go.Get<SyntyTank>(); if ( tank.IsValid() ) tank.Hurt( direct );
		var bike = go.Get<SyntyBike>(); if ( bike.IsValid() ) bike.Hurt( direct );
		var boat = go.Get<SyntyBoat>(); if ( boat.IsValid() ) boat.Hurt( direct );
		var ski = go.Get<SyntyJetSki>(); if ( ski.IsValid() ) ski.Hurt( direct );
		var heli = go.Get<SyntyHeli>(); if ( heli.IsValid() ) heli.Hurt( direct );
		var plane = go.Get<SyntyPlane>(); if ( plane.IsValid() ) plane.Hurt( direct );
		var jet = go.Get<SyntyJet>(); if ( jet.IsValid() ) jet.Hurt( direct );
	}

	static float Fall( Vector3 p, Vector3 at, float radius )
	{
		float dist = (p - at).Length;
		return dist >= radius ? 0f : 1f - dist / radius;
	}

	static Vector3 BlastPush( Vector3 p, Vector3 at, float radius, float impulse )
	{
		var d = p - at;
		float dist = d.Length;
		if ( dist >= radius ) return Vector3.Zero;
		float fall = 1f - dist / radius;
		var dir = (d * (1f / MathF.Max( dist, 0.3f )) + new Vector3( 0f, 0.5f, 0f )).Normal;
		return dir * (impulse * fall);
	}

	/// <summary>A ridden craft takes its share as an impulse through its own body handle, which also wakes it where it is parked.</summary>
	static void Push( Rigidbody rb, Vector3 at, float radius, float impulse )
	{
		if ( !rb.IsValid() ) return;
		var p = Isl.FromSbox( rb.Position );
		var push = BlastPush( p, at, radius, impulse );
		if ( push.Length < 1e-3f ) return;
		rb.ApplyImpulse( Isl.DirToSbox( push ) * (1f / Isl.Inch) );
	}

	protected override void OnPhysicsBody( StepBody body )
	{
		if ( !body.IsDynamic || body.Index >= PhysicsStep.BodyCount || (body.Category & 16384u) != 0u ) return;
		int tick = (int)Time.Tick;
		var p = Isl.FromSbox( body.Position );
		var push = Vector3.Zero;
		for ( int b = 0; b < Blasts; b++ )
		{
			if ( BlastOn[b] == 0 ) continue;
			int age = tick - BlastTick[b];
			if ( age < 0 || age >= 3 ) continue;
			push += BlastPush( p, BlastAt[b], BlastRadius[b], BlastImpulse[b] );
		}
		if ( push.Length < 1e-3f ) return;
		body.AddForce( Isl.DirToSbox( push ) * (1f / (3f * Time.Delta * Isl.Inch)) );
	}

	/// <summary>The blasts' shake of an eye at this point (metres): added to every camera.</summary>
	public static Vector3 Shake( Vector3 eye )
	{
		var s = Scene.First<SyntyShells>();
		return s.IsValid() ? s.ShakeAt( eye ) : Vector3.Zero;
	}

	public Vector3 ShakeAt( Vector3 eye )
	{
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.ShakeOff ) return Vector3.Zero;
		float dt = Time.FixedDelta;
		float now = (float)Time.Tick + Time.TickAlpha;
		float amp = 0f;
		for ( int b = 0; b < Blasts; b++ )
		{
			if ( BlastOn[b] == 0 ) continue;
			float dist = (BlastAt[b] - eye).Length;
			float age = (now - (float)BlastTick[b]) * dt - dist / SoundSpeed;
			if ( age < 0f || age > 1.5f ) continue;
			float near = BlastRadius[b] / MathF.Max( dist, BlastRadius[b] );
			amp += ShakeStrength * near * near * MathF.Exp( -age * 4f ) * (1f - age / 1.5f);
		}
		if ( KickTick > 0 )
		{
			float kick = (now - (float)KickTick) * dt;
			if ( kick >= 0f && kick < 0.4f ) amp += 0.05f * MathF.Exp( -kick * 10f );
		}
		amp = MathF.Min( amp, 0.4f );
		if ( amp < 1e-4f ) return Vector3.Zero;
		float t = Time.Now;
		return new Vector3( MathF.Sin( t * 61f ), MathF.Sin( t * 47f + 1.3f ) * 0.7f, MathF.Sin( t * 53f + 2.1f ) ) * amp;
	}

	protected override bool ShouldDraw() => Live != 0;

	[Draw( After = Stage.Lighting )]
	Color Shockwave( in ScreenPixel px )
	{
		var fx = Scene.First<SyntyEffects>();
		if ( fx.IsValid() && fx.ShockwaveOff ) return px.Color;
		var cam = Isl.FromSbox( Render.CameraPosition );
		var rot = Camera.Main.WorldRotation;
		var rd = SyntySea.Ray( px.Uv, Isl.DirFromSbox( rot.Forward ).Normal, Isl.DirFromSbox( rot.Right ).Normal, Isl.DirFromSbox( rot.Up ).Normal );
		float depth = px.Depth > 1e29f ? 1e4f : px.Depth * Isl.Inch;
		float dt = Time.FixedDelta;
		float now = (float)Time.Tick + Time.TickAlpha;
		float aspect = Scene.Resolution.x / Scene.Resolution.y;
		var offset = Vector2.Zero;
		float glow = 0f, spray = 0f;
		var up = new Vector3( 0f, 1f, 0f );
		float tm = Time.Now;
		for ( int b = 0; b < Blasts; b++ )
		{
			if ( BlastOn[b] == 0 ) continue;
			float age = (now - (float)BlastTick[b]) * dt;
			if ( age < 0f || age > 1.6f ) continue;
			var c = BlastAt[b] - cam;
			float tc = dot( c, rd );
			if ( tc < 0.5f ) continue;
			float dc = (c - rd * tc).Length;
			var centre = Render.WorldToScreen( Isl.ToSbox( BlastAt[b] ) );
			var away = px.Uv - centre;
			away.x *= aspect;
			float len = away.Length;
			away = len > 1e-4f ? away * (1f / len) : new Vector2( 0f, 1f );
			if ( age < 0.7f )
			{
				float R = BlastRadius[b] * 2.4f * (1f - MathF.Exp( -age / ShockwaveTime ));
				float w = 0.6f + 2.5f * age;
				float entry = tc - MathF.Sqrt( MathF.Max( R * R - dc * dc, 0f ) );
				if ( depth > entry )
				{
					float g = MathF.Exp( -((dc - R) / w) * ((dc - R) / w) );
					float fade = MathF.Exp( -age * 3f );
					float amp = ShockwaveStrength * (R / tc) * g * fade;
					offset += away * (amp * (dc < R ? -1f : 1f));
					glow += g * fade * 0.12f;
				}
			}
			if ( BlastWater[b] != 0 ) spray += Spray( b, age, cam, rd, depth, up, tm );
			var hot = BlastAt[b] + BlastNormal[b] * (BlastRadius[b] * 0.45f);
			var h = hot - cam;
			float th = dot( h, rd );
			float dh = (h - rd * th).Length;
			float rh = BlastRadius[b] * 0.5f;
			if ( th > 0.5f && dh < rh && depth > th )
			{
				float haze = (1f - dh / rh) * (1f - age / 1.6f) * 0.006f * MathF.Min( rh / th, 1f );
				float t = Time.Now;
				offset += new Vector2( MathF.Sin( px.Uv.y * 310f + t * 9f ) * MathF.Sin( px.Uv.x * 230f - t * 7f ), MathF.Sin( px.Uv.y * 270f - t * 11f ) ) * haze;
			}
		}
		if ( MathF.Abs( offset.x ) + MathF.Abs( offset.y ) < 2e-4f && glow < 1e-3f && spray < 1e-3f ) return px.Color;
		offset.x /= aspect;
		var uv = clamp( px.Uv + offset, new Vector2( 0.001f, 0.001f ), new Vector2( 0.999f, 0.999f ) );
		var bent = px.Color.Rgb + (Scene.Color.Sample( uv ).Rgb - Scene.Color.Sample( px.Uv ).Rgb);
		bent = max( bent, Vector3.Zero ) * (1f + glow);
		if ( spray > 0f )
		{
			var white = Render.SunColor * 0.9f + new Vector3( 0.12f, 0.14f, 0.18f );
			bent = mix( bent, white, MathF.Min( spray, 1f ) );
		}
		return new Color( bent.x, bent.y, bent.z, px.Color.a );
	}

	/// <summary>A water blast's spray column at a pixel: how much of the pixel it covers (0..1).</summary>
	float Spray( int b, float age, Vector3 cam, Vector3 rd, float depth, Vector3 up, float tm )
	{
		bool big = BlastKind[b] == 1;
		float life = big ? 2.4f : 1.6f;
		float u = age / life;
		if ( u >= 1f ) return 0f;
		float h = (big ? 9.5f : 4.5f) * MathF.Sqrt( MathF.Sin( u * 3.14159f ) );
		float r0 = (big ? 2.4f : 1.2f) * (0.5f + u);
		var a = BlastAt[b];
		var w0 = cam - a;
		float bb = dot( rd, up ), d0 = dot( rd, w0 ), e = dot( up, w0 ), den = 1f - bb * bb;
		float t = den < 1e-4f ? e : (e - bb * d0) / den;
		t = clamp( t, 0f, MathF.Max( h, 0.01f ) );
		var q = a + up * t;
		float s = dot( q - cam, rd );
		if ( s < 0.5f || depth < s ) return 0f;
		var p = cam + rd * s;
		float dc = (p - q).Length;
		float rr = r0 * (1f - 0.3f * t / MathF.Max( h, 0.01f ));
		if ( dc >= rr ) return 0f;
		float noise = 0.55f + 0.45f * MathF.Sin( 13f * p.x + 9f * t + 7f * tm ) * MathF.Sin( 11f * p.z - 6f * tm + 5f * t );
		float cover = pow( 1f - dc / rr, 1.4f ) * noise * (1f - u) * MathF.Min( 1f, 4f * u + 0.3f );
		return cover * 1.3f;
	}
}
