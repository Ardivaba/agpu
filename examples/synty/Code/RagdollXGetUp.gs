// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium-data/src/getup.rs: PointSet, wrap, fit, After / made, stick_length,
// get_up_rate, best_fit), a reconstruction of GTA IV's Euphoria, ported to the GPU.

/// <summary>getup::PointSet: up to 21 weighted points (the ragdoll's parts, or a clip pose's bones).</summary>
public struct GuPointSet
{
	public int n;
	public float total;
}

/// <summary>getup::Fit: where a get-up clip's pose sits against the lying body (offset, yaw).</summary>
public struct GuFit
{
	public Vector3 at;
	public float yaw;
}

/// <summary>
/// The get-up choice of delirium-data's getup.rs: which get-up clip fits how he lies (fit: a weighted 2D Procrustes
/// of the body's points against a clip pose's), which get-up the situation wants (made: injured, slow, fast, the
/// delay), and the blend rate. The points live in GuPoints (set a: [r*42 + k], set b: [r*42 + 21 + k], xyz the point,
/// w its weight). getup.rs works in Delirium's world (x, y the ground plane, z up); GuPush takes chart points and
/// stores them in those axes (x, -z, y).
/// The anim side (Blender, BlendFromNm, SimpleGetUp's process) drives GTA's anim player and clip dictionary
/// (animblend::Player). It needs a clip player that plays a get-up clip on the ragdoll's skeleton and blends it in.
/// </summary>
public sealed partial class RagdollBrain
{
	[Buffer( MaxRagdolls * 42 )] public Vector4[] GuPoints;
	/// <summary>x total weight a, y count a, z total weight b, w count b.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] GuSets;
	static Vector3 GuAxes( Vector3 chart ) => new Vector3( chart.x, -chart.z, chart.y );

	void GuClear( int r ) { GuSets[r] = new Vector4( 0f, 0f, 0f, 0f ); }
	/// <summary>PointSet::push into set s (0 a, 1 b): a point counts only with a weight above 0.</summary>
	void GuPush( int r, int s, Vector3 chartAt, float w )
	{
		if ( !(w > 0f) ) return;
		var st = GuSets[r];
		int n = (int)(s == 0 ? st.y : st.w);
		if ( n >= 21 ) return;
		GuPoints[r * 42 + s * 21 + n] = new Vector4( GuAxes( chartAt ), w );
		if ( s == 0 ) { st.x += w; st.y = n + 1; } else { st.z += w; st.w = n + 1; }
		GuSets[r] = st;
	}
	/// <summary>PointSet::centroid.</summary>
	Vector3 GuCentroid( int r, int s )
	{
		var st = GuSets[r];
		int n = (int)(s == 0 ? st.y : st.w);
		float total = s == 0 ? st.x : st.z;
		var o = new Vector3( 0f, 0f, 0f );
		if ( n == 0 ) return o;
		float inv = 1f / total;
		for ( int k = 0; k < 21; k++ )
		{
			if ( k >= n ) break;
			var p = GuPoints[r * 42 + s * 21 + k];
			o += p.xyz * (p.w * inv);
		}
		return o;
	}
	/// <summary>getup::wrap: into [-PI, PI) by whole turns (the reference's loops, as one floor).</summary>
	static float GuWrap( float x )
	{
		float range = Kv774 - -Kv774;
		if ( x < -Kv774 ) x += range * MathF.Ceiling( (-Kv774 - x) / range );
		if ( x >= Kv774 ) x -= range * MathF.Floor( (x - Kv774) / range + 1f );
		return x;
	}
	/// <summary>getup::fit: the yaw and offset that best lay set b onto set a (weighted, about up), and the weighted
	/// mean squared distance left.</summary>
	float GuFitSets( int r, out GuFit fit )
	{
		var ca = GuCentroid( r, 0 ); var cb = GuCentroid( r, 1 );
		var st = GuSets[r];
		int n = (int)st.y;
		float inv = 1f / st.x;
		float cross = 0f, dot = 0f;
		for ( int i = 0; i < 21; i++ )
		{
			if ( i >= n ) break;
			var a = GuPoints[r * 42 + i]; var b = GuPoints[r * 42 + 21 + i];
			float c = b.y * a.x - b.x * a.y;
			float w = a.w * inv;
			float d = b.x * a.x + b.y * a.y;
			cross = c * w + cross; dot = d * w + dot;
		}
		float c0 = cb.y * ca.x - cb.x * ca.y;
		float d0 = cb.x * ca.x + cb.y * ca.y;
		float theta = MathF.Atan2( cross - c0, dot - d0 );
		float yaw = -theta;
		float cs = MathF.Cos( theta ), sn = MathF.Sin( theta );
		float x = (ca.x - cs * cb.x) - sn * cb.y;
		float y = -(cs * cb.y - (sn * cb.x + ca.y));
		float z = ca.z - cb.z;
		fit.at = new Vector3( x, y, z ); fit.yaw = yaw;
		bool identity = GuWrap( yaw ) == 0f && x == 0f && z == 0f;
		float t = GuWrap( yaw );
		float s2 = MathF.Sin( t ), c2 = MathF.Cos( t );
		float acc = 0f;
		for ( int i = 0; i < 21; i++ )
		{
			if ( i >= n ) break;
			var a = GuPoints[r * 42 + i];
			var p = GuPoints[r * 42 + 21 + i].xyz;
			if ( !identity )
			{
				float px = p.x, py = p.y;
				p.x = c2 * px - s2 * py;
				p.y = s2 * px + c2 * py;
				p += new Vector3( x, y, z );
			}
			var g = a.xyz - p;
			acc = (Vector3.Dot( g, g ) * a.w) * inv + acc;
		}
		return acc;
	}

	/// <summary>getup::made: the get-up the situation wants. prev: the task it follows (0x83B shot, 0x83C high fall,
	/// kv797 balance, 0x83E explosion, 0 none); wish (byte, packed) from the script, 0 none. Out: state, group, id,
	/// want, delay (ms).</summary>
	void GuMade( ref uint seed, uint prev, int wishByte, int wishPacked, bool player, float health, float severity, int agility, bool wanted, bool network,
		out int state, out int group, out int id, out int want, out int delay )
	{
		state = 2; group = -1; id = -1;
		if ( wishByte != 0 )
		{
			state = wishByte;
			if ( wishByte == 1 ) { id = wishPacked >> Ki54; group = ((wishPacked & 0xFFFF) ^ 0x8000) - 0x8000; }
		}
		int GetUpFast = 0x64, GetUpInjured = 0x65, GetUpSlow = 0x67;
		want = Ki359;
		if ( player )
		{
			want = GetUpFast;
			if ( wanted && !network && health < Kv586 && (prev == 0x83Eu || prev == 0x83Cu) ) want = Ki359;
		}
		else if ( prev != 0u )
		{
			if ( health < Kv26 ) want = GetUpInjured;
			else if ( prev == 0x83Bu || prev == 0x83Eu || health < Kv249 || severity > Kv25 ) want = GetUpSlow;
			else if ( agility > Ki0 && prev == (uint)Ki797 && GbRandFloatInRange( ref seed, 0f, 1f ) > 0.5f ) want = GetUpFast;
		}
		delay = 0;
		if ( severity > Kv25 && !player )
			delay = agility < Ki0 ? XRandIntInRange( ref seed, Ki798, Ki799 ) : XRandIntInRange( ref seed, Ki43, Ki798 );
	}
	/// <summary>getup::stick_length.</summary>
	static float GuStickLength( float up, float side ) { float a = -up; return MathF.Sqrt( side * side + a * a ); }
	/// <summary>getup::get_up_rate: the clip's play rate from a Rand draw.</summary>
	static float GuGetUpRate( uint draw ) => ((float)(int)draw * Kv100) * Kv805 + Kv745;
}
