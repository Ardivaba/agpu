/// <summary>
/// A shard of the bus's glass. It waits below the world; when the bus breaks it takes its place on the tube (most of
/// them round the stuck packet, where the cracks started) and bursts outward as a GPU physics box. It glints, lands in
/// the big room and melts away.
/// </summary>
[Title( "Shard" ), Category( "Cube explainer" ), Icon( "diamond" )]
public sealed class Shard : GpuComponent
{
	[Property] public int Index { get; set; }
	[State] public float Clock = -Beats.Preroll;
	[State] public bool Burst;
	[Local] float now;

	protected override void OnFixedUpdate()
	{
		Clock += Time.Delta;
		if ( Burst || Clock < Beats.Break ) return;
		Burst = true;
		float k = Index;
		// along the bus, bunched round the stuck packet; round it, mostly on the side facing the camera and the top
		float along = Beats.StuckX + (Beats.Hash( k * 5 + 1 ) - 0.5f) * 2 * (60 + 300 * Beats.Hash( k * 5 + 2 ));
		along = MathX.Clamp( along, Beats.TubeFrom + 10, Beats.TubeTo - 10 );
		float ang = MathX.Lerp( -2.4f, 0.9f, Beats.Hash( k * 5 + 3 ) );   // radians from up, towards the camera (-Y)
		var radial = new Vector3( 0, -MathF.Sin( ang ), MathF.Cos( ang ) );
		var axis = new Vector3( along, 0, Beats.TubeZ );
		var pos = axis + radial * (Beats.TubeRadius + 0.6f);
		var rot = Rotation.LookAt( radial );   // local X along the radius: the shard's thin side
		float near = MathF.Exp( -MathF.Abs( along - Beats.StuckX ) / 140 );
		var vel = radial * (180 + 420 * near * Beats.Hash( k * 5 + 4 )) + Vector3.Up * 160 + new Vector3( (Beats.Hash( k * 7 ) - 0.5f) * 260, 0, 0 );
		var spin = new Vector3( Beats.Hash( k * 9 ) - 0.5f, Beats.Hash( k * 9 + 1 ) - 0.5f, Beats.Hash( k * 9 + 2 ) - 0.5f ) * 22;
		Rigidbody.SetTransform( pos, rot );
		Rigidbody.SetVelocity( vel, spin );
	}

	protected override void OnUpdate() => now = Clock + (Time.TickAlpha - 1) * Time.FixedDelta;

	[Draw]
	Color Glass( in Surface s )
	{
		float since = now - Beats.Break;
		// melt away after a while (a shard at a time)
		float melt = MathX.SmoothStep( 2.4f + Beats.Hash( Index ) * 1.6f, 4.2f + Beats.Hash( Index ) * 1.6f, since );
		var local = WorldRotation.Inverse * (s.Position - WorldPosition);
		float noise = MathX.Fract( MathF.Sin( local.y * 0.9f + local.z * 1.7f + Index ) * 437.5f );
		if ( noise < melt ) Render.Discard();
		float fres = MathF.Pow( 1 - MathF.Abs( s.Normal.Dot( s.ViewDir ) ), 3 );
		var edge = new Vector3( 0.6f, 1, 0.75f ) * (0.5f + 4 * fres) * (1 + 3 * MathF.Exp( -since * 3 ));
		var lit = s with { Albedo = new Vector3( 0.05f, 0.09f, 0.07f ), Roughness = 0.04f, Metalness = 0.6f, Emissive = edge * 0.6f };
		return Lighting.Standard( lit );
	}
}
