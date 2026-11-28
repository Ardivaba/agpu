/// <summary>
/// The partial-ragdoll seam (tests/animation/run.mjs ragdoll; contract "D" with the ragdoll physics): the humanoid
/// fixture holds its rest pose; at 0.5 s its ragdoll starts and Animate hands the LEFT ARM to physics at full weight,
/// the rest of the body stays animated (its parts follow the animation kinematically); from 2.0 s the weight fades to
/// 0 over 0.5 s and the arm blends home. Bones are recorded before, during and after.
/// </summary>
[Title( "Arm Ragdoll" ), Category( "Animation tests" )]
public sealed class ArmRagdoll : GpuComponent
{
	[Property] public float Drive { get; set; } = 0f;
	[State] public float Clock;
	[State] public int Started;
	[State] public float Weight;
	[State] public Vector3 HandRest;
	[State] public Vector3 HeadRest;
	[State] public Vector3 HandHanging;
	[State] public Vector3 HeadHanging;
	[State] public Vector3 HandBack;
	[State] public Vector3 HeadBack;
	[State] public Vector3 PelvisRest;
	[State] public Vector3 PelvisHanging;

	protected override void OnFixedUpdate()
	{
		if ( Started == 0 && Clock > 0.5f )
		{
			GetComponent<SkinnedModelRenderer>().Ragdoll( Vector3.Zero );
			Started = 1;
		}
	}

	protected override Pose Animate( Skeleton sk, float dt )
	{
		Clock += dt;
		Weight = Clock < 2f ? 1f : Math.Max( 0f, 1f - (Clock - 2f) / 0.5f );
		var pose = sk.Rest();
		if ( Started == 1 ) pose = pose.Ragdoll( sk.Mask( "upperarm_l" ), Weight, Drive );
		return pose;
	}

	protected override void OnUpdate()
	{
		var hand = Bones.World( GameObject, "hand_l" ).Position;
		var head = Bones.World( GameObject, "head" ).Position;
		var pelvis = Bones.World( GameObject, "pelvis" ).Position;
		if ( Clock < 0.4f ) { HandRest = hand; HeadRest = head; PelvisRest = pelvis; }
		if ( Clock > 1.8f && Clock < 1.95f ) { HandHanging = hand; HeadHanging = head; PelvisHanging = pelvis; }
		if ( Clock > 3f ) { HandBack = hand; HeadBack = head; }
	}
}
