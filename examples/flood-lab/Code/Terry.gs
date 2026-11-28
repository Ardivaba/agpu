/// <summary>
/// Terry, the s&amp;box citizen (models/citizen.glb): his skeleton as 21 capsules (a signed distance field, in inches,
/// fitted to the mesh), how his skin and jumpsuit look, and what he looks like inside. Prisoner.gs wears him, Gib.gs
/// dices him.
/// </summary>
public static class Terry
{
	public const int Joints = 22, Bones = 21;

	/// <summary>The joints the capsules hang on (SG_JOINT_citizen_* ids come from the scene's citizen mesh).</summary>
	[Glsl( "uint[](SG_JOINT_citizen_pelvis, SG_JOINT_citizen_spine_0, SG_JOINT_citizen_spine_1, SG_JOINT_citizen_spine_2, SG_JOINT_citizen_neck_0, SG_JOINT_citizen_head, " +
		"SG_JOINT_citizen_clavicle_L, SG_JOINT_citizen_arm_upper_L, SG_JOINT_citizen_arm_lower_L, SG_JOINT_citizen_hand_L, " +
		"SG_JOINT_citizen_clavicle_R, SG_JOINT_citizen_arm_upper_R, SG_JOINT_citizen_arm_lower_R, SG_JOINT_citizen_hand_R, " +
		"SG_JOINT_citizen_leg_upper_L, SG_JOINT_citizen_leg_lower_L, SG_JOINT_citizen_ankle_L, SG_JOINT_citizen_ball_L, " +
		"SG_JOINT_citizen_leg_upper_R, SG_JOINT_citizen_leg_lower_R, SG_JOINT_citizen_ankle_R, SG_JOINT_citizen_ball_R)[{0}]" )]
	public static uint Joint( int k ) => 0;

	// bone k hangs from joint BoneA[k] to joint BoneB[k] (-1: an extension of A: the skull, the hands, the toes), radius BoneR[k]
	public static readonly int[] BoneA = { 0, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 14 };
	public static readonly int[] BoneB = { 2, 4, 5, -1, 7, 8, 9, -1, 11, 12, 13, -1, 15, 16, 17, -1, 19, 20, 21, -1, 18 };
	public static readonly float[] BoneR = { 6.8f, 7, 3.5f, 7, 3.2f, 2.3f, 2.1f, 3.4f, 3.2f, 2.3f, 2.1f, 3.4f, 3.4f, 2.4f, 2.6f, 1.8f, 3.4f, 2.4f, 2.6f, 1.8f, 4.6f };

	/// <summary>
	/// The far end of an extension bone k (BoneB[k] = -1) from its joint a, the joint before it and the body's up:
	/// the skull above the head joint, the hand past the wrist, the toes level with the floor.
	/// </summary>
	public static Vector3 Extend( int k, Vector3 a, Vector3 before, Vector3 up )
	{
		var d = a - before;
		if ( k == 3 ) return a + d.Normal * 9;
		if ( k == 7 || k == 11 ) return a + d * 0.6f;
		return a + (d - up * d.Dot( up )).Normal * 3.5f;
	}
	/// <summary>Where an extension bone starts (the skull starts 5 in above the head joint).</summary>
	public static Vector3 ExtendFrom( int k, Vector3 a, Vector3 before ) => k == 3 ? a + (a - before).Normal * 5 : a;

	/// <summary>Distance from p to the segment a-b.</summary>
	public static float Segment( Vector3 p, Vector3 a, Vector3 b )
	{
		var ab = b - a;
		float t = MathX.Clamp( (p - a).Dot( ab ) / MathF.Max( ab.Dot( ab ), 1e-6f ), 0, 1 );
		return (p - (a + ab * t)).Length;
	}

	/// <summary>Which part of the mesh a vertex belongs to (its primitive in citizen.glb): the vertex hooks pass it in uv.y.</summary>
	public static float Part( uint vertex ) =>
		vertex < 780 ? 0 : vertex < 2502 ? 1 : vertex < 3045 ? 2 : vertex < 3893 ? 3 : vertex < 6829 ? 4 : 5;

	/// <summary>Terry's outside: an orange jumpsuit, boots, skin, eyes.</summary>
	public static Surface Dress( in Surface s, float part, float height )
	{
		int k = (int)(part + 0.5f);
		var suit = new Vector3( 0.95f, 0.24f, 0.02f );
		var skin = new Vector3( 0.8f, 0.56f, 0.42f );
		// the jumpsuit's reflective tape: a band round the shins and one round the chest, catching every light
		float tape = Band( height, 12, 1.6f ) + Band( height, 47, 1.8f );
		if ( k == 0 || k == 2 ) return s with { Albedo = Vector3.Lerp( suit, new Vector3( 0.75f, 0.78f, 0.8f ), tape ), Roughness = 0.85f - 0.6f * tape, Metalness = 0, Emissive = Vector3.One * 0.06f * tape };
		if ( k == 3 ) return s with { Albedo = new Vector3( 0.05f, 0.045f, 0.04f ), Roughness = 0.5f, Metalness = 0 };
		if ( k == 5 ) return s with { Albedo = new Vector3( 0.02f, 0.02f, 0.025f ), Roughness = 0.08f, Metalness = 0 };
		return s with { Albedo = skin, Roughness = 0.6f, Metalness = 0 };
	}

	static float Band( float h, float at, float half ) => 1 - MathX.SmoothStep( half - 0.2f, half + 0.2f, MathF.Abs( h - at ) );


	/// <summary>
	/// Terry's inside at p, on a cut through bone `bone` at depth `depth` (0 = its axis, 1 = the skin): marrow, bone,
	/// meat with a grain, fat under the skin; the skull and brain in the head.
	/// </summary>
	public static Vector3 Flesh( Vector3 p, int bone, float depth )
	{
		var meat = new Vector3( 0.45f, 0.035f, 0.03f ) * (0.8f + 0.2f * MathF.Sin( p.x * 2.3f + MathF.Sin( p.y * 1.7f + p.z * 2.9f ) * 2 ));
		meat *= 0.92f + 0.12f * MathF.Sin( (p.x + p.y * 0.7f + p.z * 1.3f) * 3 );
		var fat = new Vector3( 0.8f, 0.55f, 0.3f );
		var boneWhite = new Vector3( 0.86f, 0.82f, 0.7f );
		var marrow = new Vector3( 0.3f, 0.02f, 0.02f );
		if ( bone == 3 )
		{
			if ( depth > 0.8f && depth < 0.93f ) return boneWhite;
			if ( depth <= 0.8f ) return new Vector3( 0.72f, 0.45f, 0.45f ) * (0.8f + 0.3f * MathF.Sin( p.x * 5 + MathF.Sin( p.z * 4 ) * 2 ));
			return fat;
		}
		float boneR = bone == 0 || bone == 1 || bone == 20 ? 0.16f : 0.26f;
		if ( depth < boneR * 0.45f ) return marrow;
		if ( depth < boneR ) return boneWhite;
		if ( depth > 0.94f ) return fat;
		return meat;
	}
}
