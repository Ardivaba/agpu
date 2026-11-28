// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/nmbw.rs: bodyWrithe), a reconstruction of GTA IV's Euphoria,
// ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

/// <summary>nmbw::Writhe: the parameters and the behaviour's own state.</summary>
public struct BwState
{
	public float arm_stiffness, back_stiffness, leg_stiffness, arm_period, back_period, leg_period;
	public float arm_amplitude, back_amplitude, leg_amplitude, knee_amplitude, elbow_amplitude;
	public float arm_damping, back_damping, leg_damping;
	public bool roll_over;
	public int mask;
	public float t, t_noise, noise_at, roll_rate, roll_force, roll_timer;
	public bool active;
}

public sealed partial class RagdollBrain
{
	// Store layout: slots 0..3 the message layout (0 armStiffness, 1 backStiffness, 2 legStiffness, 3 armPeriod,
	// 4 backPeriod, 5 legPeriod, 6 armAmplitude, 7 backAmplitude, 8 legAmplitude, 9 kneeAmplitude, 10 elbowAmplitude,
	// 11 armDamping, 12 backDamping, 13 legDamping, 14 rollOverFlag, 15 mask), then t, t_noise, noise_at, roll_rate,
	// roll_force, roll_timer, active.
	const int BwSlots = 6;
	[Buffer( MaxRagdolls * BwSlots )] public Vector4[] BwStore;
	BwState LoadBw( int r )
	{
		BwState s;
		var a = BwStore[r * BwSlots]; s.arm_stiffness = a.x; s.back_stiffness = a.y; s.leg_stiffness = a.z; s.arm_period = a.w;
		a = BwStore[r * BwSlots + 1]; s.back_period = a.x; s.leg_period = a.y; s.arm_amplitude = a.z; s.back_amplitude = a.w;
		a = BwStore[r * BwSlots + 2]; s.leg_amplitude = a.x; s.knee_amplitude = a.y; s.elbow_amplitude = a.z; s.arm_damping = a.w;
		a = BwStore[r * BwSlots + 3]; s.back_damping = a.x; s.leg_damping = a.y; s.roll_over = On( a.z ); s.mask = (int)MathF.Round( a.w );
		a = BwStore[r * BwSlots + 4]; s.t = a.x; s.t_noise = a.y; s.noise_at = a.z; s.roll_rate = a.w;
		a = BwStore[r * BwSlots + 5]; s.roll_force = a.x; s.roll_timer = a.y; s.active = On( a.z );
		return s;
	}
	void StoreBw( int r, BwState s )
	{
		BwStore[r * BwSlots] = new Vector4( s.arm_stiffness, s.back_stiffness, s.leg_stiffness, s.arm_period );
		BwStore[r * BwSlots + 1] = new Vector4( s.back_period, s.leg_period, s.arm_amplitude, s.back_amplitude );
		BwStore[r * BwSlots + 2] = new Vector4( s.leg_amplitude, s.knee_amplitude, s.elbow_amplitude, s.arm_damping );
		BwStore[r * BwSlots + 3] = new Vector4( s.back_damping, s.leg_damping, B( s.roll_over ), (float)s.mask );
		BwStore[r * BwSlots + 4] = new Vector4( s.t, s.t_noise, s.noise_at, s.roll_rate );
		BwStore[r * BwSlots + 5] = new Vector4( s.roll_force, s.roll_timer, B( s.active ), 0f );
	}
	/// <summary>Writhe::new (draws noise_at from the character's random numbers).</summary>
	BwState BwNew( int r )
	{
		BwState s;
		s.arm_stiffness = Kv201; s.back_stiffness = Kv201; s.leg_stiffness = Kv201; s.arm_damping = 0.5f; s.back_damping = 0.5f;
		s.leg_damping = 0.5f; s.arm_period = 1f; s.back_period = 1f; s.leg_period = 1f; s.arm_amplitude = 1f; s.back_amplitude = 1f;
		s.leg_amplitude = 1f; s.elbow_amplitude = 1f; s.knee_amplitude = 1f; s.roll_over = false; s.mask = MaskFb; s.t = 0f; s.t_noise = 0f;
		s.noise_at = Kv244 * CharRandom( r ); s.roll_rate = Kv12; s.roll_force = 1f; s.roll_timer = Kv12; s.active = false;
		return s;
	}

	/// <summary>Writhe::stiffness.</summary>
	void BwStiffness( int r, BwState s )
	{
		SetStiffnessMask( r, s.arm_stiffness, s.arm_damping, MaskUa, -1f );
		SetStiffnessMask( r, s.back_stiffness, s.back_damping, MaskUk, -1f );
		SetStiffnessMask( r, s.leg_stiffness, s.leg_damping, MaskLb, -1f );
	}
	/// <summary>Writhe::activate (on the stored parameters).</summary>
	void BwActivate( int r )
	{
		var s = LoadBw( r );
		if ( s.active ) return;
		s.t = 0f; s.active = true;
		EffLock( r, s.mask );
		BwStart( r, ref s );
		EffUnlock( r, s.mask );
		StoreBw( r, s );
	}
	/// <summary>Writhe::start.</summary>
	void BwStart( int r, ref BwState s )
	{
		s.t_noise = Kv244 * CharRandom( r );
		int fb = MaskJoints( MaskFb );
		for ( int j = 0; j < Joints; j++ )
		{
			if ( ((fb >> j) & 1) == 0 ) continue;
			EffReset( r, j ); SetDesired( r, j, new Vector3( 0f, 0f, 0f ) );
		}
		for ( int q = 0; q < 4; q++ ) SetMuscleStiffness( r, SpineJ( q ), Kv18 );
		BwStiffness( r, s );
	}
	/// <summary>Writhe::deactivate: a fresh Writhe::new.</summary>
	void BwDeactivate( int r )
	{
		if ( On( BwStore[r * BwSlots + 5].z ) ) StoreBw( r, BwNew( r ) );
	}

	/// <summary>Writhe::tick.</summary>
	void BwTick( int r, NmCtx c, float dt )
	{
		var s = LoadBw( r );
		if ( !s.active ) return;
		EffLock( r, s.mask );
		BwStiffness( r, s );
		BwWrithe( r, c, ref s, dt );
		EffUnlock( r, s.mask );
		s.t_noise = dt * Kv74 + s.t_noise;
		s.t += (Noise01( s.t_noise, s.noise_at, Kv139 ) + Kv18) * dt;
		StoreBw( r, s );
	}

	static float BwPh( float n ) => n * 6.28318531f - 3.14159265f;
	static float BwCl( float x ) => Clamp( x, -1f, 1f );

	/// <summary>Writhe::writhe: noise-driven arm, neck, back and leg motion, and the optional roll over.</summary>
	void BwWrithe( int r, NmCtx c, ref BwState s, float dt )
	{
		const float Tau = 6.28318531f;
		float sx = s.t * Kv24;
		float agent = ChAgent;
		float p16 = BwPh( Noise01( sx, s.noise_at, agent ) );
		float p15 = BwPh( Noise01( sx, sx, agent ) );
		float p24 = BwPh( Noise01( sx, s.noise_at, sx ) );
		float p23 = BwPh( Noise01( sx, sx, s.noise_at ) );
		float p22 = BwPh( Noise01( sx, agent, sx ) );
		float a = s.t / s.arm_period * Tau;
		float amp = Noise01( s.noise_at, a, a ) * s.arm_amplitude;
		for ( int i = 0; i < 2; i++ )
		{
			Vector3 x; float elbow;
			if ( i == 0 ) { x = new Vector3( BwCl( MathF.Sin( a + p16 ) * amp * Kv20 ), BwCl( MathF.Cos( a + p15 ) * amp * 2f ), BwCl( -p24 ) ); elbow = MathF.Sin( a + p22 ); }
			else { x = new Vector3( BwCl( MathF.Sin( a + p24 ) * amp * Kv20 ), BwCl( MathF.Cos( a + p23 ) * amp * 2f ), BwCl( -p22 ) ); elbow = MathF.Cos( a + p23 ); }
			var l = LimbOf4( i );
			for ( int k = 0; k < Ki0; k++ ) SetRelative( r, l.e0, k, V4C( new Vector4( x, 0f ), k ) * Kv17 );
			EffBlendToZero( r, l.e0, 0.5f );
			for ( int k = 0; k < Ki0; k++ ) SetRelative( r, l.e1, k, V4C( new Vector4( x, 0f ), k ) );
			SetRelative( r, l.e2, 0, BwCl( elbow * amp * s.elbow_amplitude ) );
		}
		float sn = MathF.Sin( a + p16 ), cs = MathF.Cos( a + p23 );
		for ( int q = 0; q < 2; q++ )
		{
			int j = q == 0 ? Neck0 : Neck1;
			float k = q == 0 ? -1f : 1f;
			SetRelative( r, j, 0, sn * k );
			SetRelative( r, j, 1, cs * k );
			SetRelative( r, j, 2, sn * k );
		}
		float b = s.t / s.back_period * Tau;
		var back = new Vector3( s.back_amplitude * MathF.Sin( (b + p23) * Kv20 ) * Kv17, p24 * Kv9, s.back_amplitude * MathF.Sin( b + p16 ) * Kv245 );
		for ( int q = 0; q < 4; q++ ) SetDesired( r, SpineJ( q ), back * Kv17 );
		float g = s.t / s.leg_period * Kv246;
		float la = s.leg_amplitude;
		var ll = LimbOf4( 2 ); var rl = LimbOf4( Ki0 );
		SetDesiredK( r, ll.e1, 0, MathF.Sin( g + p22 + 2f ) * la * 0.5f );
		SetDesiredK( r, ll.e2, 0, (s.knee_amplitude * MathF.Cos( g + p15 )) * Kv28 - 0.5f );
		SetDesiredK( r, ll.e1, 1, -(MathF.Sin( g * Kv119 ) * la) * Kv60 - Kv78 );
		SetDesiredK( r, ll.e1, 2, MathF.Sin( g * Kv247 + 1f ) * la * Kv24 );
		SetDesiredK( r, rl.e1, 0, MathF.Cos( g + p23 ) * la * -0.5f );
		SetDesiredK( r, rl.e2, 0, -(s.knee_amplitude * MathF.Sin( g + p24 )) * Kv28 - 0.5f );
		SetDesiredK( r, rl.e1, 1, -(MathF.Cos( g * Kv119 ) * la) * Kv60 - Kv78 );
		SetDesiredK( r, rl.e1, 2, MathF.Sin( g * Kv248 - 1f ) * la * Kv24 );
		if ( !s.roll_over ) return;
		var up = VNorm( JointPos( r, SpineJ( Ki0 ) ) - JointPos( r, SpineJ( 0 ) ) );
		float kr = (MathF.Sin( s.roll_rate * s.t ) + 1f) * 0.5f - Kv74;
		var f = up * (Clamp( kr, 0f, 1f ) * s.roll_force * Kv249);
		bool down = DollCollided( r, rl.p3 ) || DollCollided( r, ll.p3 ) || DollCollided( r, Ki104 ) || DollCollided( r, 0 );
		if ( c.angvel.Length < Kv25 && down )
		{
			OutTorque( r, Ki81, f ); OutTorque( r, Ki104, f ); OutTorque( r, Ki23, f ); OutTorque( r, Ki22, f );
		}
		if ( s.roll_timer < 0f )
		{
			s.roll_force = -s.roll_force;
			s.roll_timer = CharRandom( r ) * Kv33 + 0.5f;
		}
		else s.roll_timer -= dt;
	}
}
