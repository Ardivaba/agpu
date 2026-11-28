// Weapons: the fight's sound (see Weapons.gs), procedural, rendered on the GPU (OnAudio) by this machine's player's
// Weapons for everyone's: your cannons (flat, a falling zap per shot), the others' where they fired, the missiles'
// motors (a roar following each one), explosions (a missile going off, a ship blowing up: a crack and a rumble),
// flares popping, your hits (a tick; a deeper one for a kill), being hit (a thump), your seeker (beeping quicker and
// higher as the lock builds, a trill once locked) and the warning tone (someone locking on to you; a missile coming,
// faster the closer it gets). Positioned from this machine's camera. The clock (AudioClock, ramped across each block)
// times the shots and blasts, which carry the shared clock they happened at. The sources are gathered once a frame
// (GatherAudio, WeaponsHud.gs), so each sample reads only this instance's fields.

using static Sandbox.Gpu.Glsl;

public sealed partial class Weapons
{
	static float Hash1( float n ) => fract( MathF.Sin( n * 12.9898f ) * 43758.5453f );

	/// <summary>Smooth value noise, -1..1 (x in cycles): noise low-passed at about its rate.</summary>
	static float VNoise( float x )
	{
		float i = MathF.Floor( x );
		float f = x - i;
		f = f * f * (3 - 2 * f);
		return mix( Hash1( i ), Hash1( i + 1 ), f ) * 2 - 1;
	}

	static float Tau => 6.2831853f;

	protected override Vector2 OnAudio( float t )
	{
		if ( Slot != Players.Local ) return Vector2.Zero;
		float now = AudioClock;
		Vector2 sound = Vector2.Zero;
		const float range = 2500 * UNIT;

		// your cannons: the latest shot, a zap falling in pitch (flat: they are on your ship)
		{
			float shot = -100;
			for ( int k = 0; k < BOLTS; k++ )
				if ( BoltN[k].w <= now + 0.01f ) shot = MathF.Max( shot, BoltN[k].w );
			float age = now - shot;
			float f = 380 + 1500 * MathF.Exp( -MathF.Max( age, 0 ) * 22 );
			float ph = Audio.Oscillator( 0, f );
			if ( age >= 0 && age < 0.3f )
			{
				float s = MathF.Sin( Tau * ph );
				float env = MathF.Exp( -age * 16 ) * (1 - smoothstep( 0.2f, 0.3f, age ));
				float m = (s * 0.6f + MathF.Sign( s ) * 0.22f + Audio.Noise() * 0.3f * MathF.Exp( -age * 60 )) * env * 0.32f;
				sound += new Vector2( m, m );
			}
		}

		// the others' cannons: the loudest shot here, where it was fired
		{
			float bestGain = 0;
			float bestAge = 1;
			Vector3 bestPos = Vector3.Zero;
			for ( int j = 0; j < 8; j++ )
			{
				float age = now - AudShot[j].w;
				if ( age < 0 || age > 0.3f ) continue;
				float g = Audio.Falloff( AudShot[j].xyz, range ) * MathF.Exp( -age * 16 );
				if ( g > bestGain ) { bestGain = g; bestAge = age; bestPos = AudShot[j].xyz; }
			}
			float f = 330 + 1300 * MathF.Exp( -bestAge * 22 );
			float ph = Audio.Oscillator( 1, f );
			if ( bestGain > 0 )
			{
				float s = MathF.Sin( Tau * ph );
				float env = MathF.Exp( -bestAge * 16 ) * (1 - smoothstep( 0.2f, 0.3f, bestAge ));
				sound += Audio.At( bestPos, (s * 0.6f + MathF.Sign( s ) * 0.2f) * env * 0.3f, range );
			}
		}

		// the missiles' motors: a roar following each one
		for ( int i = 0; i < 8; i++ )
		{
			float burn = AudMis[i].w;
			if ( burn <= 0 ) continue;
			float roar = VNoise( t * 160 + i * 31 ) * 0.55f + VNoise( t * 430 + i * 17 ) * 0.3f + Audio.Noise() * 0.12f;
			sound += Audio.At( AudMis[i].xyz, roar * burn * 0.22f, 3000 * UNIT );
		}

		// explosions: a crack and a rumble (your own ship's heard flat, louder)
		for ( int i = 0; i < 8; i++ )
		{
			float age = now - AudBoom[i].w;
			if ( age < 0 || age > 3.5f ) continue;
			int kind = (int)(AudBoomK[i] + 0.5f);
			float seed = i * 13.1f + fract( AudBoom[i].w * 0.37f ) * 50;
			float boom;
			float mono;
			if ( kind == 0 )
			{
				boom = VNoise( age * 70 + seed ) * 0.7f + VNoise( age * 300 + seed ) * 0.35f * MathF.Exp( -age * 5 ) + Audio.Noise() * 0.5f * MathF.Exp( -age * 22 );
				mono = boom * MathF.Exp( -age * 1.8f ) * smoothstep( 0, 0.004f, age ) * 0.4f;
			}
			else
			{
				boom = VNoise( age * 55 + seed ) * 0.75f + VNoise( age * 240 + seed ) * 0.4f * MathF.Exp( -age * 3 ) + Audio.Noise() * 0.6f * MathF.Exp( -age * 14 );
				mono = boom * MathF.Exp( -age * 1.3f ) * smoothstep( 0, 0.004f, age ) * 0.5f;
			}
			if ( kind == 2 ) sound += new Vector2( mono, mono ) * 0.7f;
			else sound += Audio.At( AudBoom[i].xyz, mono, (kind == 0 ? 6000 : 8000) * UNIT );
		}

		// flares: each pops as it leaves, then they hiss
		for ( int i = 0; i < 8; i++ )
		{
			float age = now - AudFlare[i].w;
			if ( age < 0 || age > 0.8f ) continue;
			float pops = 0;
			for ( int k = 0; k < FLARES_PER_BURST; k++ )
			{
				float a = age - k * FLARE_STAGGER;
				if ( a >= 0 ) pops += MathF.Exp( -a * 45 );
			}
			sound += Audio.At( AudFlare[i].xyz, Audio.Noise() * (pops * 0.35f + 0.08f * (1 - age / 0.8f)), 2000 * UNIT );
		}

		// your hits (a tick; a deeper double one for a kill) or else your seeker's tone: oscillator 2
		{
			float hage = now - HitMark.x;
			int kind = (int)(HitMark.z + 0.5f);
			bool hit = hage >= 0 && hage < (kind == 2 ? 0.3f : 0.09f);
			bool seeking = Arms.x > 0.5f && Seeker.x > -0.5f && Life.y < 0;
			float p = Seeker.y;
			float f = hit ? (kind == 2 ? 880 : 2300) : (p >= 0.999f ? 1500 + 140 * MathF.Sign( MathF.Sin( Tau * fract( now * 14 ) ) ) : 900 + 420 * p);
			float ph = Audio.Oscillator( 2, f );
			float s = MathF.Sin( Tau * ph );
			if ( hit )
			{
				float env = kind == 2 ? MathF.Exp( -(hage % 0.15f) * 30 ) : MathF.Exp( -hage * 45 );
				sound += new Vector2( s, s ) * env * 0.22f;
			}
			else if ( seeking )
			{
				float rate = 3 + 9 * p;
				float gate = p >= 0.999f ? 1 : (fract( now * rate ) < 0.35f ? 1 : 0);
				sound += new Vector2( s, s ) * gate * 0.07f;
			}
		}

		// being hit: a thump
		{
			float age = now - Hurt.x;
			if ( age >= 0 && age < 0.4f )
			{
				float m = (VNoise( age * 110 + 3.3f ) * 0.8f + Audio.Noise() * 0.4f * MathF.Exp( -age * 40 )) * MathF.Exp( -age * 9 ) * 0.5f;
				sound += new Vector2( m, m );
			}
		}

		// the warning: someone's seeker on you (quickening as it builds, steady once locked), a missile coming (fast
		// and high, faster the closer): oscillator 3
		{
			float lockOn = HudWarn.x;
			float missileD = HudWarn.y;
			bool missile = missileD < 1e29f;
			float close = 1 - MathX.Clamp( missileD / 1200, 0, 1 );
			float f = missile ? 1900 + 500 * close : (lockOn >= 0.999f ? 1150 : 760 + 200 * lockOn);
			float ph = Audio.Oscillator( 3, f );
			float sq = MathF.Sin( Tau * ph ) * 0.7f + MathF.Sign( MathF.Sin( Tau * ph ) ) * 0.3f;
			float gate = 0;
			if ( missile ) gate = fract( now * (6 + 14 * close) ) < 0.5f ? 1 : 0;
			else if ( lockOn >= 0.999f ) gate = fract( now * 4 ) < 0.75f ? 1 : 0;
			else if ( lockOn > 0 ) gate = fract( now * (1.5f + 6 * lockOn) ) < 0.3f ? 1 : 0;
			sound += new Vector2( sq, sq ) * gate * (missile ? 0.09f : 0.06f);
		}
		return sound;
	}
}
