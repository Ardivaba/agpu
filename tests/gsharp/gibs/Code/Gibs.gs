/// <summary>
/// The engine pieces the Cube's laser death is made of: compile-time joint ids (SG_JOINT_fox_*), JointPosition,
/// CopyPose (freeze one skinned renderer in another's pose), and boxes spawned from the GPU (Physics.SpawnBox /
/// Spawned, SetCollisionFilter, HalfExtents, IsBox, Destroy).
/// </summary>
public sealed class Gibs : GpuComponent
{
	[Property] public SkinnedModelRenderer From { get; set; }

	[State] public uint Head, Hip, JointCount;
	[State] public Vector3 HeadAbove;         // the source's head relative to its hip (world inches)
	[State] public Vector3 SourceHead, CopyHead;   // heads relative to their GameObjects after the copy
	[State] public Vector3 RestHead;              // the copy's head before (its rest pose)
	[State] public uint Command;
	[State] public uint BoxIndex = 0xFFFFFFFF;
	[State] public Vector3 BoxAt, BoxExtent;
	[State] public bool BoxIsBox, AliveBeforeDestroy, AliveAfterDestroy = true;

	[Glsl( "SG_JOINT_fox_b_Head_05" )] static uint HeadJoint => 0;
	[Glsl( "SG_JOINT_fox_b_Hip_01" )] static uint HipJoint => 0;
	[Glsl( "SG_JOINT_COUNT_fox" )] static uint Joints => 0;
	[Glsl( "{0}" )] static Rigidbody Body( uint index ) => default;
	[Glsl( "{0}" )] static uint IndexOf( Rigidbody body ) => 0;
	[Glsl( "sgBodyAlive({0})" )] static bool Alive( Rigidbody body ) => false;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	protected override void OnFixedUpdate()
	{
		int tick = Time.Tick;
		Head = HeadJoint;
		Hip = HipJoint;
		JointCount = Joints;
		if ( tick == 10 ) RestHead = Model.JointPosition( Head ) - WorldPosition;
		if ( tick == 10 ) HeadAbove = From.JointPosition( Head ) - From.JointPosition( Hip );
		if ( tick == 20 ) { From.Stop(); Model.CopyPose( From ); }
		if ( tick == 40 )
		{
			SourceHead = From.JointPosition( Head ) - From.WorldPosition;
			CopyHead = Model.JointPosition( Head ) - WorldPosition;
		}
		if ( tick == 5 ) Command = Physics.SpawnBox( BodyType.Dynamic, new Vector3( 80, 0, 40 ), Rotation.Identity, new Vector3( 5, 5, 5 ), Vector3.Zero, Vector3.Zero, 2 );
		if ( tick == 6 )
		{
			BoxIndex = IndexOf( Physics.Spawned( Command ) );
			Body( BoxIndex ).SetCollisionFilter( 8, 0xFFFF );
		}
		if ( tick == 80 )
		{
			var b = Body( BoxIndex );
			BoxAt = b.Position;
			BoxExtent = b.HalfExtents;
			BoxIsBox = b.IsBox;
			AliveBeforeDestroy = Alive( b );
			b.Destroy();
		}
		if ( tick == 83 ) AliveAfterDestroy = Alive( Body( BoxIndex ) );
	}
}

/// <summary>A two-sided mesh draw: the outer side green, the back red (Render.FrontFacing), the upper half dropped (Render.Discard), blue if Vertex.Index isn't the index in its own mesh.</summary>
public sealed class Sheet : GpuComponent
{
	[Draw( TwoSided = true )]
	VertexOutput Vertex( in Vertex v )
	{
		var o = Render.Project( v.Position );
		o.Uv = new Vector2( v.Index, 0 );
		return o;
	}

	[Draw( TwoSided = true )]
	Color Pixel( in Surface s )
	{
		if ( s.Position.z > WorldPosition.z ) Render.Discard();
		float foreign = s.Uv.x > 3.5f ? 1 : 0;
		return Render.FrontFacing ? new Color( 0, 1, foreign ) : new Color( 1, 0, foreign );
	}
}
