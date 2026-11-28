// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/taskctor.rs: the GTA task-image writers; ragstart.rs: start_part,
// probe_parts, primitive, seg_capsule, seg_box; ragdoll.rs: orthonormalise, start_motion, clamp_len), a reconstruction
// of GTA IV's Euphoria, ported to the GPU. The ragdoll code of this branch is GPL-3.0-only: see docs/ragdoll-port.md.

using static Sandbox.Gpu.Glsl;

/// <summary>ragstart::ProbeHit: the part k, the hit point and normal (world), t along the segment, the depth, and the
/// primitive's face id (capsule 0 / 1 caps, 2 side; box 2 * axis + (0 +, 1 -)).</summary>
public struct TxProbeHit
{
	public int k, id;
	public Vector3 at, n;
	public float t, depth;
}

/// <summary>
/// taskctor.rs: the task images. A GTA task image is a byte array the reference writes big-endian words into; here an
/// image is a section of TxImg (uint words, word w holding bytes 4w..4w+3 with byte 4w the most significant), starting
/// at word `img`, so every byte offset of the reference lands where its big-endian bytes would. Callers own the
/// section; TxImgWords words per ragdoll are reserved (TxImgSection(r)).
///
/// ragstart.rs: start_part and the segment probe of the parts. Frames are M34 (a, b, c the axes, d the origin), the
/// reference's [Vec3; 4] = [x_axis, y_axis, z_axis, translation]. ragdoll::start_motion is ported here on the frames
/// (TxStartMotionM) rather than reusing XStartMotion (RagdollXAnim.gs): start_part hands it matrices (the previous frame
/// is not orthonormalised, the relative turn is nmhf::quat_of of the rows' products and nmhf::axis_angle, which does not
/// fold to the short way), while XStartMotion takes quaternions and XRotvec's short way.
/// </summary>
public sealed partial class RagdollBrain
{
	// =================================================================================================================
	// taskctor.rs
	// =================================================================================================================

	public const int TxImgWords = 64;
	[Buffer( MaxRagdolls * TxImgWords )] public uint[] TxImg;
	/// <summary>The image section reserved for ragdoll r (its first word).</summary>
	static int TxImgSection( int r ) => r * TxImgWords;

	/// <summary>One byte of the image at byte offset `at`.</summary>
	void TxImgByte( int img, int at, uint b )
	{
		int w = img + at / 4;
		int sh = (3 - (at & 3)) * 8;
		TxImg[w] = (TxImg[w] & ~(0xFFu << sh)) | ((b & 0xFFu) << sh);
	}
	uint TxImgReadByte( int img, int at ) => (TxImg[img + at / 4] >> ((3 - (at & 3)) * 8)) & 0xFFu;
	/// <summary>taskctor::put: img[at..at + kv1] = w.to_be_bytes().</summary>
	void TxImgPut( int img, int at, uint w )
	{
		for ( int i = 0; i < Ki1; i++ ) TxImgByte( img, at + i, w >> ((Ki1 - 1 - i) * 8) );
	}
	/// <summary>taskctor::base: (min as u16) at kv7..kv443, (max as u16) at kv443..kv94, a zero word at kv94.</summary>
	void TxImgBase( int img, uint min, uint max )
	{
		uint lo = min & 0xFFFFu, hi = max & 0xFFFFu;
		TxImgByte( img, Ki7, lo >> 8 ); TxImgByte( img, Ki7 + 1, lo );
		TxImgByte( img, Ki443, hi >> 8 ); TxImgByte( img, Ki443 + 1, hi );
		TxImgPut( img, Ki94, 0u );
	}
	/// <summary>taskctor::balance(img, min, max, entity, r7, dir, lean, helper, set); dir None is hasDir false (zeros).</summary>
	void TxImgBalance( int img, uint min, uint max, uint entity, uint r7, bool hasDir, uint d0, uint d1, uint d2, uint d3, uint lean, bool helper, uint set )
	{
		TxImgBase( img, min, max );
		TxImgPut( img, Ki95, entity );
		if ( !helper ) TxImgPut( img, Ki460, r7 );
		TxImgPut( img, Ki93, hasDir ? d0 : 0u );
		TxImgPut( img, Ki93 + Ki1, hasDir ? d1 : 0u );
		TxImgPut( img, Ki93 + Ki1 * 2, hasDir ? d2 : 0u );
		TxImgPut( img, Ki93 + Ki1 * 3, hasDir ? d3 : 0u );
		TxImgPut( img, Ki364, lean );
		TxImgPut( img, Ki468, 0u );
		TxImgPut( img, Ki434, set );
	}
	/// <summary>taskctor::flinch(img, min, max, at, entity, state).</summary>
	void TxImgFlinch( int img, uint min, uint max, uint a0, uint a1, uint a2, uint a3, uint entity, uint state )
	{
		TxImgBase( img, min, max );
		TxImgPut( img, Ki95, state );
		TxImgPut( img, Ki415, entity );
		TxImgPut( img, Ki93, a0 );
		TxImgPut( img, Ki93 + Ki1, a1 );
		TxImgPut( img, Ki93 + Ki1 * 2, a2 );
		TxImgPut( img, Ki93 + Ki1 * 3, a3 );
		TxImgByte( img, Ki188, 0u );
		TxImgByte( img, Ki361, 0u );
		TxImgPut( img, Ki330, 0u );
	}
	/// <summary>taskctor::flinch_at: the three big-endian f32 at kv93 + kv1 * i .. kv385 + kv1 * i.</summary>
	Vector3 TxImgFlinchAt( int img )
	{
		var v = new Vector3( 0f, 0f, 0f );
		for ( int i = 0; i < 3; i++ )
		{
			uint w = 0u;
			for ( int b = Ki93 + Ki1 * i; b < Ki385 + Ki1 * i; b++ ) w = (w << 8) | TxImgReadByte( img, b );
			float f = uintBitsToFloat( w );
			if ( i == 0 ) v.x = f; else if ( i == 1 ) v.y = f; else v.z = f;
		}
		return v;
	}
	/// <summary>taskctor::script_start: a flag sets bit kv481 of the ped's flags.</summary>
	static void TxScriptStart( uint flag, ref uint pedFlags )
	{
		if ( flag != 0u ) pedFlags |= 1u << Ki481;
	}

	// =================================================================================================================
	// ragstart.rs
	// =================================================================================================================

	/// <summary>ragdoll::orthonormalise on the frame's axes (a normalised, b made perpendicular, c = a x b).</summary>
	static void TxOrthonormalise( ref M34 m )
	{
		var a = TxNormX( m.a );
		var b0 = m.b;
		float d = -(a.x * b0.x + (b0.y * a.y + b0.z * a.z));
		var b = TxNormX( new Vector3( a.x * d + b0.x, a.y * d + b0.y, d * a.z + b0.z ) );
		m.c = new Vector3( a.y * b.z - b.y * a.z, b.x * a.z - b.z * a.x, b.y * a.x - a.y * b.x );
		m.a = a; m.b = b;
	}
	/// <summary>orthonormalise's norm: v / |v|, or X when |v|^2 is not above 0.</summary>
	static Vector3 TxNormX( Vector3 v )
	{
		float l = v.z * v.z + (v.x * v.x + v.y * v.y);
		return l > 0f ? v * (1f / MathF.Sqrt( l )) : new Vector3( 1f, 0f, 0f );
	}
	/// <summary>A frame column: (a[i], b[i], c[i]).</summary>
	static Vector3 TxCol( M34 m, int i ) => i == 0 ? new Vector3( m.a.x, m.b.x, m.c.x ) : (i == 1 ? new Vector3( m.a.y, m.b.y, m.c.y ) : new Vector3( m.a.z, m.b.z, m.c.z ));
	/// <summary>ragdoll::start_motion(a, b, c, inv_dt, scale, max_v, max_w, v_ref) on frames.</summary>
	static void TxStartMotionM( M34 fa, M34 fb, Vector3 c, float invDt, float scale, float maxV, float maxW, Vector3 vRef, out Vector3 v, out Vector3 w )
	{
		var dp = fb.d - fa.d;
		var mv = new Vector3( Vector3.Dot( c, fb.a - fa.a ) + dp.x, Vector3.Dot( c, fb.b - fa.b ) + dp.y, Vector3.Dot( c, fb.c - fa.c ) + dp.z );
		var row0 = new Vector3( Vector3.Dot( TxCol( fb, 0 ), TxCol( fa, 0 ) ), Vector3.Dot( TxCol( fb, 0 ), TxCol( fa, 1 ) ), Vector3.Dot( TxCol( fb, 0 ), TxCol( fa, 2 ) ) );
		var row1 = new Vector3( Vector3.Dot( TxCol( fb, 1 ), TxCol( fa, 0 ) ), Vector3.Dot( TxCol( fb, 1 ), TxCol( fa, 1 ) ), Vector3.Dot( TxCol( fb, 1 ), TxCol( fa, 2 ) ) );
		var row2 = new Vector3( Vector3.Dot( TxCol( fb, 2 ), TxCol( fa, 0 ) ), Vector3.Dot( TxCol( fb, 2 ), TxCol( fa, 1 ) ), Vector3.Dot( TxCol( fb, 2 ), TxCol( fa, 2 ) ) );
		float angle;
		var axis = HfAxisAngle( HfQuatOf( row0, row1, row2 ), out angle );
		var vv = mv * invDt * scale - vRef;
		v = XClampLen( vv, maxV ) + vRef;
		w = XClampLen( axis * angle * -invDt * scale, maxW );
	}
	/// <summary>ragstart::start_part(now, prev, cen, dt, e, v_ref): now with orthonormal axes, and the velocity and spin
	/// from prev to it (zero without prev). e = (scale, max_v, max_w).</summary>
	static void TxStartPart( M34 now, bool hasPrev, M34 prev, Vector3 cen, float dt, Vector3 e, Vector3 vRef, out M34 m, out Vector3 v, out Vector3 w )
	{
		m = now;
		TxOrthonormalise( ref m );
		if ( hasPrev ) TxStartMotionM( prev, m, cen, 1f / dt, e.x, e.y, e.z, vRef, out v, out w );
		else { v = new Vector3( 0f, 0f, 0f ); w = new Vector3( 0f, 0f, 0f ); }
	}

	// ---- probe_parts --------------------------------------------------------------------------------------------------
	/// <summary>The parts a probe tests (ragstart::ProbePart), per ragdoll up to Parts of them, 5 texels each: (a, kind
	/// 0 capsule / 1 box), (b, len or size.x), (c, radius or size.y), (d, size.z), (cen, 0).</summary>
	const int TxProbeN = 5;
	[Buffer( MaxRagdolls * Parts * TxProbeN )] public Vector4[] TxProbeBuf;
	void TxProbeSetCapsule( int r, int k, M34 m, Vector3 cen, float len, float radius )
	{
		int o = (r * Parts + k) * TxProbeN;
		TxProbeBuf[o] = new Vector4( m.a, 0f ); TxProbeBuf[o + 1] = new Vector4( m.b, len ); TxProbeBuf[o + 2] = new Vector4( m.c, radius );
		TxProbeBuf[o + 3] = new Vector4( m.d, 0f ); TxProbeBuf[o + 4] = new Vector4( cen, 0f );
	}
	void TxProbeSetBox( int r, int k, M34 m, Vector3 cen, Vector3 size )
	{
		int o = (r * Parts + k) * TxProbeN;
		TxProbeBuf[o] = new Vector4( m.a, 1f ); TxProbeBuf[o + 1] = new Vector4( m.b, size.x ); TxProbeBuf[o + 2] = new Vector4( m.c, size.y );
		TxProbeBuf[o + 3] = new Vector4( m.d, size.z ); TxProbeBuf[o + 4] = new Vector4( cen, 0f );
	}
	M34 TxProbeFrame( int r, int k )
	{
		int o = (r * Parts + k) * TxProbeN;
		M34 m;
		m.a = TxProbeBuf[o].xyz; m.b = TxProbeBuf[o + 1].xyz; m.c = TxProbeBuf[o + 2].xyz; m.d = TxProbeBuf[o + 3].xyz;
		return m;
	}
	/// <summary>ragstart::into: p in the frame's coordinates.</summary>
	static Vector3 TxInto( M34 m, Vector3 p )
	{
		var q = p - m.d;
		return new Vector3( Vector3.Dot( m.a, q ), Vector3.Dot( m.b, q ), Vector3.Dot( m.c, q ) );
	}
	/// <summary>ragstart::out_of (vm4): a p.x + c p.z + b p.y + d.</summary>
	static Vector3 TxOutOf( M34 m, Vector3 p ) => ((m.a * p.x + m.c * p.z) + (m.b * p.y + m.d));
	/// <summary>ragstart::turn_out: a direction out of the frame.</summary>
	static Vector3 TxTurnOut( M34 m, Vector3 n ) => new Vector3( Vector3.Dot( TxCol( m, 0 ), n ), Vector3.Dot( TxCol( m, 1 ), n ), Vector3.Dot( TxCol( m, 2 ), n ) );

	/// <summary>ragstart::probe_parts(inst, parts[0..count], a, b): the segment a-b against every part (each in the
	/// previous part's coordinates in turn, as the reference chains them), the deepest hit with depth &gt; 0, in the world.</summary>
	bool TxProbeParts( int r, int count, M34 inst, Vector3 a, Vector3 b, out TxProbeHit best )
	{
		var sa = TxInto( inst, a ); var sb = TxInto( inst, b );
		bool found = false;
		best.k = 0; best.id = -1; best.at = new Vector3( 0f, 0f, 0f ); best.n = new Vector3( 0f, 0f, 0f ); best.t = 0f; best.depth = 0f;
		for ( int k = 0; k < Parts; k++ )
		{
			if ( k >= count ) break;
			var pm = TxProbeFrame( r, k );
			sa = TxInto( pm, sa ); sb = TxInto( pm, sb );
			TxProbeHit h;
			int o = (r * Parts + k) * TxProbeN;
			bool box = TxProbeBuf[o].w > 0.5f;
			var size = new Vector3( TxProbeBuf[o + 1].w, TxProbeBuf[o + 2].w, TxProbeBuf[o + 3].w );
			if ( TxPrimitive( box, TxProbeBuf[o + 4].xyz, TxProbeBuf[o + 1].w, TxProbeBuf[o + 2].w, size, sa, sb, out h ) && h.depth > 0f && (!found || h.depth > best.depth) )
			{
				best = h;
				best.k = k; best.at = TxOutOf( pm, h.at ); best.n = TxTurnOut( pm, h.n );
				found = true;
			}
			sa = TxOutOf( pm, sa ); sb = TxOutOf( pm, sb );
		}
		if ( found ) { best.at = TxOutOf( inst, best.at ); best.n = TxTurnOut( inst, best.n ); }
		return found;
	}
	/// <summary>ragstart::primitive: the segment a-b (part coordinates) against a capsule (along Y, len, radius) or a box
	/// (size) centred on cen; a hit from inside-out (n . d &gt; 0) is none.</summary>
	static bool TxPrimitive( bool box, Vector3 cen, float len, float radius, Vector3 size, Vector3 a, Vector3 b, out TxProbeHit hit )
	{
		hit.k = 0; hit.id = -1; hit.at = new Vector3( 0f, 0f, 0f ); hit.n = new Vector3( 0f, 0f, 0f ); hit.t = 0f; hit.depth = 0f;
		var s = a - cen; var d = b - a;
		float t; int id; Vector3 n;
		if ( !box )
		{
			if ( !TxSegCapsule( s, b - cen, len, radius, out t, out id ) ) return false;
			var q = d * t + a - cen;
			if ( id == 2 ) q.y = 0f;
			else if ( id == 1 ) q.y = -len * 0.5f + q.y;
			else q.y = len * 0.5f + q.y;
			n = VNorm( q );
		}
		else
		{
			if ( !TxSegBox( s, d, size * 0.5f, out t, out id ) ) return false;
			n = TxSetC( new Vector3( 0f, 0f, 0f ), id / 2, id % 2 == 0 ? 1f : -1f );
		}
		if ( n.x * d.x + (n.y * d.y + d.z * n.z) > 0f ) return false;
		var at = d * t + a;
		var e = at - b;
		hit.at = at; hit.n = n; hit.t = t; hit.id = id;
		hit.depth = MathF.Sqrt( e.x * e.x + (e.z * e.z + e.y * e.y) );
		return true;
	}
	/// <summary>seg_capsule's cap closure: the end sphere at offset o (id), for the ends beyond it.</summary>
	static void TxCapEnd( Vector3 s, Vector3 d, float o, int id, bool below, float h, float r2, float dd, float idd, float y1, float y2,
		ref int id1, ref float t1, ref int id2, ref float t2 )
	{
		float bb = s.x * d.x + (o * d.y + s.z * d.z);
		float cc = (s.x * s.x + (s.z * s.z + o * o) - r2) * dd;
		float disc = bb * bb - cc;
		if ( disc > 0f )
		{
			float q = MathF.Sqrt( disc );
			bool out1 = below ? y1 < -h : y1 > h;
			bool out2 = below ? y2 < -h : y2 > h;
			if ( out1 ) { id1 = id; t1 = (-bb - q) * idd; }
			if ( out2 ) { id2 = id; t2 = (q - bb) * idd; }
		}
	}
	/// <summary>ragstart::seg_capsule(s, e, len, r): the first entry of the segment s-e into the capsule along Y.</summary>
	static bool TxSegCapsule( Vector3 s, Vector3 e, float len, float r, out float tOut, out int idOut )
	{
		tOut = 0f; idOut = -1;
		float eps = Kv50;
		float r2 = r * r, h = len * 0.5f;
		var d = e - s;
		float t1 = 0f, t2 = 0f;
		int id1 = -1, id2 = -1;
		float a = d.x * d.x + d.z * d.z;
		if ( a > eps )
		{
			float cr = s.z * d.x - s.x * d.z;
			if ( cr * cr > r2 * a ) return false;
			float b = s.z * d.z + s.x * d.x;
			float c = (s.z * s.z + s.x * s.x - r2) * a;
			float disc0 = b * b - c;
			float q0 = disc0 > 0f ? MathF.Sqrt( disc0 ) : 0f;
			float ia = 1f / a;
			t1 = (-b - q0) * ia; t2 = (q0 - b) * ia;
			float y1 = t1 * d.y + s.y, y2 = t2 * d.y + s.y;
			if ( !(y1 < -h) && !(y1 > h) ) id1 = 2;
			bool both = false;
			if ( !(y2 < -h) && !(y2 > h) ) { id2 = 2; both = id1 == 2; }
			if ( !both )
			{
				float dd = d.y * d.y + a;
				float idd = 1f / dd;
				if ( y1 < -h || y2 < -h ) TxCapEnd( s, d, s.y + h, 0, true, h, r2, dd, idd, y1, y2, ref id1, ref t1, ref id2, ref t2 );
				if ( y1 > h || y2 > h ) TxCapEnd( s, d, s.y - h, 1, false, h, r2, dd, idd, y1, y2, ref id1, ref t1, ref id2, ref t2 );
			}
		}
		else
		{
			if ( !(MathF.Abs( d.y ) > eps) ) return false;
			float rr = r2 - (e.x * e.x + e.z * e.z);
			if ( !(rr > 0f) ) return false;
			float top = MathF.Sqrt( rr ) + h;
			float lo, hi;
			if ( s.y > e.y ) { lo = top; hi = -top; id1 = 1; id2 = 0; }
			else { lo = -top; hi = top; id1 = 0; id2 = 1; }
			float k = 1f / d.y;
			t1 = (lo - s.y) * k; t2 = (hi - s.y) * k;
		}
		bool in1 = !(t1 < 0f) && !(t1 > 1f);
		bool in2 = !(t2 < 0f) && !(t2 > 1f);
		if ( id1 != -1 && in1 )
		{
			if ( id2 != -1 && in2 && t1 > t2 ) { tOut = t2; idOut = id2; }
			else { tOut = t1; idOut = id1; }
			return true;
		}
		if ( id2 != -1 && in2 ) { tOut = t2; idOut = id2; return true; }
		return false;
	}
	/// <summary>ragstart::seg_box(s, d, ext): the segment s + d t against the box of half extents ext (slabs, kv0 axes).</summary>
	static bool TxSegBox( Vector3 s, Vector3 d, Vector3 ext, out float tOut, out int idOut )
	{
		tOut = 0f; idOut = -1;
		float tIn = -1f, tOutS = 2f;
		int fIn = -1, fOut = -1;
		for ( int i = 0; i < Ki0; i++ )
		{
			float p = TxC( s, i ), v = TxC( d, i ), x = TxC( ext, i );
			int f = 2 * i;
			bool away = !(v * p < 0f);
			float av = MathF.Abs( v );
			float m = x - MathF.Abs( p );
			if ( m < 0f )
			{
				if ( away || m < -av ) return false;
				float k = 1f / av;
				float ta = -(k * m);
				if ( ta > tIn ) { fIn = p > 0f ? f : f + 1; tIn = ta; }
				float tb = (x * 2f - m) * k;
				if ( tb < tOutS && tb < 1f ) { fOut = p > 0f ? f + 1 : f; tOutS = tb; }
			}
			else
			{
				float far = away ? m : x * 2f - m;
				if ( far < av && far < av * tOutS )
				{
					if ( p > 0f ) fOut = away ? f : f + 1;
					else if ( p < 0f ) fOut = away ? f + 1 : f;
					else if ( v > 0f ) fOut = f;
					else fOut = f + 1;
					tOutS = far / av;
				}
			}
			if ( tIn > tOutS ) return false;
		}
		if ( fIn >= 0 ) { tOut = tIn; idOut = fIn; return true; }
		if ( fOut >= 0 ) { tOut = tOutS; idOut = fOut; return true; }
		return false;
	}
}
